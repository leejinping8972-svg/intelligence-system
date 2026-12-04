import {
  BATCH_SETTINGS,
  batchRecord,
  canonicalBatch,
} from './collection-batch-domain.mjs';
import { conceptMemberKey } from './concept-members.mjs';
import { CONCEPT_TASKS, conceptTaskRows } from './concept-monitor-tasks.mjs';
import { keywordIdentity } from './keyword-identity.mjs';
import { conceptMonitorRows } from './concept-monitor-domain.mjs';
import {
  conceptKeywordField,
  conceptKeywordProjection,
  conceptKeywordSearch,
  createConceptReadGate,
} from './concept-keyword-queries.mjs';
import {
  conceptMonitorProjection,
  compactConceptRecord,
} from './concept-monitor-records.mjs';

export function matchConceptSeeds(keywords, records) {
  if (
    !Array.isArray(keywords) ||
    keywords.some((word) => typeof word !== 'string' || word.length > 255)
  )
    throw Error('种子关键词格式无效，请每行填写一个关键词');
  const existing = new Set(
    records.map((record) => keywordIdentity(record.term)),
  );
  const seen = new Set();
  const output = { keywords: [], existingKeywords: [] };
  for (const value of keywords) {
    const word = value.normalize('NFKC').replaceAll(/\s+/g, ' ').trim();
    const identity = keywordIdentity(word);
    if (!identity || seen.has(identity)) continue;
    seen.add(identity);
    output[existing.has(identity) ? 'existingKeywords' : 'keywords'].push(word);
  }
  return output;
}

// Overrides are durable: late source writes cannot restore a deliberately removed association.
export function conceptKeywordMembership(settings = {}) {
  const result = new Map();
  for (const [name, value] of Object.entries(
    settings.keywordMembership || {},
  )) {
    const batch = canonicalBatch(name, settings.aliases);
    const item = result.get(batch) || {
      addIds: new Set(),
      removeIds: new Set(),
    };
    for (const id of value.addIds || []) item.addIds.add(id);
    for (const id of value.removeIds || []) item.removeIds.add(id);
    result.set(batch, item);
  }
  for (const item of result.values())
    for (const id of item.addIds) item.removeIds.delete(id);
  return result;
}

export async function mergeConceptKeywordSettings(
  connection,
  settings,
  sources,
  target,
  aliases,
  sql = (postgres) => postgres,
) {
  if (!Object.keys(settings.keywordMembership || {}).length)
    return settings.keywordMembership;
  const selected = new Set([
    ...sources,
    canonicalBatch(target, settings.aliases),
  ]);
  const savedRows = [];
  for (const kind of ['keywords', 'ads']) {
    const result = await connection.query(
      `SELECT ${conceptMonitorProjection(sql, kind)} AS payload FROM workspace_read_rows WHERE collection=$1 ORDER BY id`,
      [kind],
    );
    for (const row of result.rows)
      savedRows.push({
        collection: kind,
        payload: compactConceptRecord(kind, row.payload),
      });
  }
  const rawKeywords = (
    await connection.query(
      `SELECT ${conceptMonitorProjection(sql, 'keywords', 'data')} AS payload FROM research_keywords ORDER BY natural_key`,
    )
  ).rows.map((row) => compactConceptRecord('keywords', row.payload));
  const keywords = new Map(
    savedRows
      .filter((row) => row.collection === 'keywords')
      .map((row) => [row.payload.id, row.payload]),
  );
  for (const record of rawKeywords) keywords.set(record.id, record);
  const state = {
    keywords: [...keywords.values()].map((record) =>
      batchRecord('keywords', record, settings.aliases),
    ),
    ads: savedRows
      .filter((row) => row.collection === 'ads')
      .map((row) => batchRecord('ads', row.payload, settings.aliases)),
  };
  const visible = new Set();
  conceptMonitorRows(
    state,
    Date.now(),
    (batch, members) => {
      if (selected.has(batch))
        for (const id of members.keywords.ids) visible.add(id);
    },
    conceptKeywordMembership(settings),
  );
  const base = new Set();
  conceptMonitorRows(
    {
      keywords: state.keywords.map((record) =>
        batchRecord('keywords', record, aliases),
      ),
      ads: state.ads.map((record) => batchRecord('ads', record, aliases)),
    },
    Date.now(),
    (batch, members) => {
      if (batch === target) for (const id of members.keywords.ids) base.add(id);
    },
  );
  const membership = { ...settings.keywordMembership };
  const removed = new Set();
  for (const [name, value] of Object.entries(membership)) {
    if (!selected.has(canonicalBatch(name, settings.aliases))) continue;
    for (const id of value.removeIds || []) removed.add(id);
    delete membership[name];
  }
  for (const id of base) if (!visible.has(id)) removed.add(id);
  for (const id of visible) removed.delete(id);
  Object.defineProperty(membership, target, {
    value: { addIds: [...visible], removeIds: [...removed] },
    enumerable: true,
    configurable: true,
    writable: true,
  });
  return membership;
}

export function createConceptKeywordManagement({
  pool,
  sql = (postgres) => postgres,
}) {
  const reads = createConceptReadGate();
  const scopeReads = createConceptReadGate();
  let scopeSequence = 0;
  async function readScope(action) {
    const versions = await pool.query(
      "SELECT collection,revision FROM workspace_read_versions WHERE collection IN ('keywords','published') ORDER BY collection",
    );
    if (action === 'server_concept_seed_match')
      return JSON.stringify(versions.rows);
    const revisions = await pool.query(
      `SELECT name,revision AS document_revision,${sql("value->>'revision'", "JSON_UNQUOTE(JSON_EXTRACT(value,'$.revision'))")} AS value_revision FROM workspace_documents WHERE name IN ($1,$2) ORDER BY name`,
      [BATCH_SETTINGS, CONCEPT_TASKS],
    );
    return JSON.stringify([versions.rows, revisions.rows]);
  }
  const document = async (connection, name) =>
    (
      await connection.query(
        'SELECT value FROM workspace_documents WHERE name=$1',
        [name],
      )
    ).rows[0]?.value;
  async function tasks(connection = pool) {
    const settings = (await document(connection, BATCH_SETTINGS)) || {
      revision: 0,
      aliases: {},
    };
    const registry = await document(connection, CONCEPT_TASKS);
    const saved = await connection.query(
      "SELECT payload FROM workspace_statistic_rows WHERE kind='concept-monitor' AND market='ALL' AND variant='all' ORDER BY position",
    );
    const canonicalTasks = new Map();
    for (const row of conceptTaskRows(
      saved.rows.map((row) => row.payload),
      registry,
      settings,
      'ALL',
    )) {
      const batch = canonicalBatch(row.batch, settings.aliases);
      const previous = canonicalTasks.get(batch);
      canonicalTasks.set(batch, {
        ...row,
        batch,
        markets: [
          ...new Set([...(previous?.markets || []), ...(row.markets || [])]),
        ],
      });
    }
    return { settings, tasks: [...canonicalTasks.values()] };
  }
  async function records(connection = pool) {
    return (
      await connection.query(
        `SELECT ${conceptKeywordField(sql, 'term')} AS term FROM research_keywords r ORDER BY natural_key`,
      )
    ).rows;
  }
  async function match(keywords, connection = pool) {
    return matchConceptSeeds(keywords, await records(connection));
  }
  async function resolve(value, connection = pool) {
    if (!value.conceptTask) return value;
    const available = await tasks(connection);
    const batch = canonicalBatch(value.conceptTask, available.settings.aliases);
    if (!available.tasks.some((task) => task.batch === batch))
      throw Error('所选概念任务已被移除或不存在，请刷新后重新选择');
    return { ...value, batch, conceptTask: batch };
  }
  async function prepare(value, connection = pool) {
    const resolved = await resolve(value, connection);
    const filtered = await match(resolved.seeds, connection);
    if (!filtered.keywords.length)
      throw Error(
        `种子关键词均已存在关键词库：${filtered.existingKeywords.join('、')}。可通过编辑概念任务关联关键词。`,
      );
    return {
      ...resolved,
      seeds: filtered.keywords,
      filteredKeywords: filtered.existingKeywords,
      filterExistingKeywords: true,
    };
  }
  async function readKeywords(input) {
    if (input.action === 'server_concept_seed_match')
      return match(input.keywords);
    const available = await tasks();
    if (input.action === 'server_concept_tasks_list')
      return {
        tasks: available.tasks.map(({ batch, markets }) => ({
          batch,
          markets,
        })),
        revision: available.settings.revision || 0,
      };
    if (input.action !== 'server_concept_task_keywords')
      throw Error('概念关键词请求无效');
    const batch = canonicalBatch(input.batch, available.settings.aliases);
    if (!available.tasks.some((task) => task.batch === batch))
      throw Error('概念任务已不存在，请刷新看板');
    const search = String(input.search || '')
      .normalize('NFKC')
      .trim()
      .toLowerCase()
      .slice(0, 100);
    const query = conceptKeywordSearch(sql, search);
    const counted = await pool.query(
      `SELECT COUNT(*) AS total FROM research_keywords r WHERE ${query.where}`,
      query.values,
    );
    const total = Number(counted.rows[0]?.total) || 0;
    const pageSize = Math.max(
      1,
      Math.min(100, Math.floor(Number(input.pageSize) || 20)),
    );
    const page = Math.max(
      1,
      Math.min(
        Math.ceil(total / pageSize) || 1,
        Math.floor(Number(input.page) || 1),
      ),
    );
    const rows = (
      await pool.query(
        `SELECT ${conceptKeywordProjection(sql)} FROM research_keywords r WHERE ${query.where} ORDER BY natural_key LIMIT $${query.values.length + 1} OFFSET $${query.values.length + 2}`,
        [...query.values, pageSize, (page - 1) * pageSize],
      )
    ).rows.map((row) => row.keyword);
    const result = {
      rows,
      total,
      page,
      pageSize,
      revision: available.settings.revision || 0,
    };
    if (input.includeSelected !== true) return result;
    const ids = new Set();
    for (const name of new Set([
      batch,
      ...Object.keys(available.settings.aliases || {}).filter(
        (name) => canonicalBatch(name, available.settings.aliases) === batch,
      ),
    ])) {
      const members = await document(
        pool,
        conceptMemberKey('ALL', name, 'keywords'),
      );
      for (const id of members?.ids || []) ids.add(id);
    }
    const override = conceptKeywordMembership(available.settings).get(batch);
    for (const id of override?.addIds || []) ids.add(id);
    for (const id of override?.removeIds || []) ids.delete(id);
    // Read only distinct short batch labels to preserve JS canonicalization,
    // including historical NFKC/whitespace spellings that SQL cannot normalize.
    const batches = (
      await pool.query(
        `SELECT DISTINCT ${conceptKeywordField(sql, 'batch')} AS batch FROM research_keywords r`,
      )
    ).rows
      .map((row) => row.batch)
      .filter(
        (name) => canonicalBatch(name, available.settings.aliases) === batch,
      );
    const values = [];
    const bind = (value) => `$${values.push(value)}`;
    const conditions = [];
    if (ids.size)
      conditions.push(
        `${conceptKeywordField(sql, 'id')} IN (${[...ids].map(bind).join(',')})`,
      );
    if (batches.length)
      conditions.push(
        `${conceptKeywordField(sql, 'batch')} IN (${batches.map(bind).join(',')})`,
      );
    const removed = [...(override?.removeIds || [])];
    const where = `(${conditions.join(' OR ') || '1=0'})${removed.length ? ` AND ${conceptKeywordField(sql, 'id')} NOT IN (${removed.map(bind).join(',')})` : ''}`;
    result.selectedKeywords = (
      await pool.query(
        `SELECT ${conceptKeywordProjection(sql)} FROM research_keywords r WHERE ${where} ORDER BY natural_key`,
        values,
      )
    ).rows.map((row) => row.keyword);
    return result;
  }
  async function action(input) {
    const request = {
      action: input.action,
      batch: input.batch,
      search: String(input.search || '')
        .normalize('NFKC')
        .trim()
        .toLowerCase()
        .slice(0, 100),
      page: Math.max(1, Math.floor(Number(input.page) || 1)),
      pageSize: Math.max(
        1,
        Math.min(100, Math.floor(Number(input.pageSize) || 20)),
      ),
      // Already-open clients predate this flag and require the initial list.
      // Updated clients explicitly send false for searches and later pages.
      includeSelected: input.includeSelected !== false,
      ...(input.action === 'server_concept_seed_match'
        ? { keywords: input.keywords }
        : {}),
    };
    // Read current scalar revisions for every caller before sharing heavy work.
    // Metadata reads have their own bounded queue and are never deduplicated:
    // a new caller after a write must not inherit an older in-flight scope.
    const scope = await scopeReads.run(++scopeSequence, () =>
      readScope(request.action),
    );
    return reads.run(JSON.stringify([scope, request]), () =>
      readKeywords(request),
    );
  }
  return { action, match, resolve, prepare, records };
}
