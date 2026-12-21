import { createHash, randomUUID } from 'node:crypto';

import {
  BATCH_SETTINGS,
  batchName,
  canonicalBatch,
} from './collection-batch-domain.mjs';
import { conceptKeywordField } from './concept-keyword-queries.mjs';
import { validateJob } from './domain.mjs';
import { keywordIdentity, keywordIdentitySql } from './keyword-identity.mjs';
import { submitKeywordJob } from './keyword-submit.mjs';
import { classifyKeyword } from './model.js';
import { createBoard } from './selection-board.mjs';
import { selectionCatalog } from './selection-catalog.mjs';
import { historicalGroups } from './selection-history.mjs';
import { selectionOriginKey as originKey } from './selection-links.mjs';
import {
  combineMatches,
  jobKind,
  marketOf,
  matchingMetrics,
  probeInput,
  probePlan,
  termsOf,
} from './selection-probe.mjs';
import {
  freshSemrushCache,
  semrushCacheName,
} from './semrush-keyword-cache.mjs';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const requestId = (input) => {
  if (!uuid.test(input.requestId)) throw new Error('缺少本次操作编号');
  return input.requestId.toLowerCase();
};
const names = (input) => {
  if (
    !Array.isArray(input) ||
    input.length > 64 ||
    input.some((x) => typeof x !== 'string' || !x || x.length > 160)
  )
    throw new Error('关联记录过多或编号无效');
  return [...new Set(input)];
};
const digest = (value) => createHash('sha256').update(value).digest('hex');
const sourceLabel = (record) =>
  record.batch ? `历史研究 · ${record.batch}` : '已保存关键词';
function compact(record) {
  const {
    id,
    term,
    termZh,
    market,
    source,
    seedTerm,
    collectedAt,
    metrics,
    batch,
    productIds,
    dataNature,
  } = record;
  return {
    id,
    term,
    termZh,
    market,
    source,
    seedTerm,
    collectedAt,
    metrics,
    batch,
    productIds,
    dataNature,
    paths: [
      sourceLabel(record),
      [seedTerm, source].filter(Boolean).join(' → '),
    ].filter(Boolean),
  };
}
function inspectJob(job, owner, market) {
  if (
    !job ||
    job.input.kind !== jobKind ||
    job.input.owner !== owner ||
    job.input.market !== market
  )
    throw new Error('未找到当前账号和市场的验证任务');
  const cp = job.checkpoint || {};
  return {
    id: job.id,
    market,
    status: job.cancelled ? 'cancelled' : job.status,
    operation: job.input.operation,
    terms: job.input.seeds,
    total: probePlan(job.input).length,
    done: cp.index || 0,
    records: cp.records || [],
    failures: cp.failures || [],
    cached: cp.cached || 0,
    units: cp.units || 0,
    unknown: cp.unknown || 0,
    blocked: !!cp.blocked,
    createdAt: cp.submittedAt,
  };
}
const terminal = (status) =>
  ['cancelled', 'completed', 'failed', 'partial'].includes(status);

export function createSelectionStore({
  pool,
  sql,
  lock,
  unlock,
  putDocument,
  saveKeyword,
  conceptTaskManagement,
  conceptKeywordManagement,
}) {
  const board = createBoard({ pool, sql, putDocument });
  async function read(c, key, locking = false) {
    const { rows } = await c.query(
      `SELECT value FROM workspace_documents WHERE name=$1${locking ? ' FOR UPDATE' : ''}`,
      [key],
    );
    return rows[0]?.value;
  }
  async function configured() {
    const { rows } = await pool.query(
      'SELECT name FROM provider_configs WHERE name=$1',
      ['provider:semrush:mcp:v1'],
    );
    return rows.length > 0;
  }
  const tasks = () =>
    conceptKeywordManagement.action({ action: 'server_concept_tasks_list' });
  const fetchJob = async (c, id, owner, market) => {
    if (!uuid.test(id)) throw new Error('验证任务编号无效');
    const { rows } = await c.query('SELECT * FROM research_jobs WHERE id=$1', [
      id,
    ]);
    return inspectJob(rows[0], owner, market);
  };

  // Cache lookups never initialize an external client or read credentials.
  async function cachedMatches(c, market, terms) {
    if (terms.length === 0) return [];
    const names = new Map(
      terms.map((term) => [semrushCacheName(term, market), term]),
    );
    const slots = [...names.keys()].map((_, i) => `$${i + 1}`).join(',');
    const { rows } = await c.query(
      `SELECT name,value FROM provider_configs WHERE name IN (${slots})`,
      [...names.keys()],
    );
    return rows.flatMap(({ name, value }) => {
      const term = names.get(name);
      const metrics = matchingMetrics(value?.result?.metrics, market);
      if (!term || !metrics || !freshSemrushCache(value)) return [];
      return [
        {
          term,
          market,
          metrics,
          seedTerm: term,
          collectedAt: metrics.collectedAt,
          source: metrics.source,
          paths: ['同市场 Semrush 查询缓存'],
        },
      ];
    });
  }

  // Use the existing projection, scoped to one marketplace. No server-side
  // loading of the whole keyword library or third-party calls on navigation.
  async function lookup(input, market) {
    const seeds = termsOf(input.terms || [], 3, true);
    const ids = names(input.keywordIds || []);
    const params = [market];
    const bind = (v) => `$${params.push(v)}`;
    const conditions = [];
    const exact = [];
    const field = 'r.term_key';
    if (ids.length > 0) {
      const clause = `r.id IN (${ids.map((id) => bind(id)).join(',')})`;
      conditions.push(clause);
      exact.push(clause);
    }
    for (const seed of seeds) {
      const key = keywordIdentity(seed);
      const words = key.split(' ').filter(Boolean).slice(0, 8);
      if (words.length === 0) continue;
      exact.push(`${field}=${bind(key)}`);
      conditions.push(
        `(${words
          .map((word) => {
            const param = bind(
              `%${word
                .replaceAll('!', '!!')
                .replaceAll('%', '!%')
                .replaceAll('_', '!_')}%`,
            );
            return `${field} LIKE ${param} ESCAPE '!'`;
          })
          .join(' AND ')})`,
      );
    }
    const query =
      conditions.length > 0
        ? pool.query(
            `SELECT r.payload FROM (
         SELECT q.id,q.payload,q.collected_at,${keywordIdentitySql(sql, 'q')} AS term_key
         FROM workspace_read_rows q WHERE q.collection='keywords' AND q.market=$1
       ) r WHERE (${conditions.join(' OR ')})
       ORDER BY CASE WHEN ${exact.join(' OR ')} THEN 0 ELSE 1 END, r.collected_at DESC, r.id LIMIT 81`,
            params,
          )
        : { rows: [] };
    const [saved, semrush, cached] = await Promise.all([
      query,
      configured(),
      cachedMatches(pool, market, seeds),
    ]);
    const records = combineMatches(
      [
        ...saved.rows.slice(0, 80).map((row) => compact(row.payload)),
        ...cached,
      ],
      market,
    );
    return { market, records, semrush, truncated: saved.rows.length > 80 };
  }

  // Read only the fields needed for the demand index and record links, never
  // deserialize every keyword's entire historical/social-data payload.
  async function keywordsById(c, market, ids) {
    const rows = [];
    const keys = [
      'id',
      'term',
      'termZh',
      'market',
      'metrics',
      'source',
      'seedTerm',
      'batch',
      'collectedAt',
      'productIds',
      'dataNature',
    ];
    const projection = `${sql('jsonb_build_object', 'JSON_OBJECT')}(${keys
      .flatMap((k) => [
        `'${k}'`,
        sql(`r.data->'${k}'`, `JSON_EXTRACT(r.data,'$.${k}')`),
      ])
      .join(',')})`;
    const id = conceptKeywordField(sql, 'id');
    const site = conceptKeywordField(sql, 'market');
    for (let i = 0; i < ids.length; i += 400) {
      const block = ids.slice(i, i + 400);
      const slots = (values) => values.map((_, j) => `$${j + 2}`).join(',');
      // Use the indexed link for existing rows, still reading canonical data.
      // A newly saved keyword can predate publication of its read projection.
      const found = await c.query(
        `SELECT ${projection} AS keyword
        FROM workspace_read_rows w JOIN research_keywords r ON r.natural_key=w.source_key
        WHERE w.collection='keywords' AND w.id IN (${slots(block)}) AND ${id}=w.id AND ${site}=$1
        ORDER BY r.natural_key`,
        [market, ...block],
      );
      const missing = new Set(block);
      for (const { keyword } of found.rows) {
        missing.delete(keyword.id);
        rows.push(compact(keyword));
      }
      if (missing.size === 0) continue;
      const pending = [...missing];
      const result = await c.query(
        `SELECT ${projection} AS keyword FROM research_keywords r WHERE ${site}=$1 AND ${id} IN (${slots(pending)}) ORDER BY natural_key`,
        [market, ...pending],
      );
      for (const { keyword } of result.rows) rows.push(compact(keyword));
    }
    return rows;
  }

  async function submit(input, owner, market) {
    const id = requestId(input);
    const value = probeInput(input, owner);
    if (value.sources.includes('semrush') && input.budgetAcknowledged !== true)
      throw new Error('请确认本次 Semrush 查询可能消耗额度');
    const { rows } = await pool.query(
      'SELECT * FROM research_jobs WHERE request_id=$1',
      [id],
    );
    const existing = rows[0];
    if (!existing && value.sources.includes('semrush') && !(await configured()))
      throw new Error(
        '未配置 Semrush，请先在设置中连接。仍可查词库或用联想词拓展。',
      );
    const { job, reused } = existing
      ? { job: existing, reused: true }
      : await submitKeywordJob(value, id, {
          pool,
          lock,
          unlock,
          reuseActive: (row) =>
            row.input?.kind === jobKind && row.input.key === value.key,
        });
    const data = inspectJob(job, owner, market);
    if (job.input.key !== value.key)
      throw new Error('本次操作编号已用于其他验证');
    return { ...data, reused };
  }

  async function concept(input, market) {
    const batch = batchName(input.batch);
    if (!batch || batch.length > 100) throw new Error('概念名称无效');
    const current = await tasks();
    if (
      !current.tasks.some(
        (t) => t.batch === batch && t.markets.includes(market),
      )
    ) {
      const history = await historicalGroups(
        pool,
        sql,
        market,
        new Set([batch]),
      );
      const group = history.get(batch);
      if (!group) throw new Error('概念已变更或不属于当前市场，请刷新后选择');
      const records = await keywordsById(pool, market, group.ids);
      return {
        batch,
        market,
        historical: true,
        records: combineMatches(records, market),
      };
    }
    const selection = await conceptKeywordManagement.action({
      action: 'server_concept_task_keywords',
      batch,
      pageSize: 1,
      includeSelected: true,
    });
    const ids = selection.selectedKeywords
      .filter((row) => row.market === market)
      .map((row) => row.id);
    const [records, origin] = await Promise.all([
      keywordsById(pool, market, ids),
      read(pool, originKey(market, batch)),
    ]);
    // The original lead is historical. It cannot re-pin a product after the
    // operator removes its linked term from the concept.
    const currentIds = new Set(records.map((r) => r.id));
    const source = origin && {
      at: origin.at,
      description: origin.description,
      productId: currentIds.has(origin.linkedId) ? origin.productId : '',
      evidence: (origin.evidence || []).filter((row) => currentIds.has(row.id)),
    };
    return {
      batch,
      market,
      records: combineMatches(records, market),
      origin: source || null,
      revision: selection.revision,
    };
  }

  async function promote(input, owner, market) {
    const batch = batchName(input.batch);
    if (
      !batch ||
      batch.length > 100 ||
      /[\p{Cc}]/u.test(batch) ||
      Object.hasOwn(Object.prototype, batch)
    )
      throw new Error('请填写 1 至 100 字的有效概念名称');
    const terms = termsOf(input.terms, 32);
    // Only explicitly confirmed seed text can be imported without evidence.
    // The client never supplies the source, timestamps or metrics.
    const direct = input.directSeeds === true;
    if (direct && (input.productId || input.jobs?.length || input.expansionSources))
      throw new Error('直接保存种子词不能同时提交验证任务或拓词');
    const manual = new Set(
      termsOf(input.manualTerms ?? [], direct ? 32 : 3, true).map((term) =>
        keywordIdentity(term),
      ),
    );
    const selected = new Set(terms.map((term) => keywordIdentity(term)));
    if ([...manual].some((key) => !selected.has(key)))
      throw new Error('待验证短语必须在确认清单内');
    const ids = names(input.keywordIds || []);
    const jobs = names(input.jobs || []);
    if (jobs.length > 12) throw new Error('当前验证任务过多，请缩小范围');
    const receipt = digest(`${owner}|${requestId(input)}`);
    const description = String(input.origin || '')
      .trim()
      .slice(0, 300);
    const productId =
      typeof input.productId === 'string' ? input.productId.trim() : '';
    if (productId.length > 160) throw new Error('商品编号无效');
    const key = originKey(market, batch);
    let expansion;
    if (input.expansionSources !== undefined) {
      const sources = input.expansionSources;
      if (!Array.isArray(sources) || sources.length === 0 || sources.some((source) =>
        source !== 'google_autocomplete' && !(source === 'amazon_autocomplete' && market !== 'VN')
      )) throw new Error('请选择当前市场支持的联想渠道');
      expansion = validateJob({
        batch, markets: [market], seeds: terms, sources, depth: 1,
        directionDescription: description,
      });
      // The linked seeds remain inputs to discovery. Only new results are written.
      expansion.filterExistingKeywords = true;
    }
    const c = await pool.connect();
    let held = false;
    let started = false;
    try {
      held = await lock(c, 'keyword-submit', { waitMs: 5000 });
      if (!held) throw new Error('另一个概念任务正在保存，请稍后重试');
      const previous = await read(c, key);
      if (previous?.receipt === receipt)
        return { batch, market, count: previous.count, jobId: previous.jobId, reused: true };
      // Never accept a search volume, curve, source or product snapshot from the browser.
      const verified = await keywordsById(c, market, ids);
      if (verified.length !== ids.length)
        throw new Error('关键词已变化，请重新匹配本市场词库');
      for (const id of jobs) {
        const job = await fetchJob(c, id, owner, market);
        if (!terminal(job.status)) throw new Error('请等待验证任务结束');
        verified.push(...job.records);
      }
      verified.push(...(await cachedMatches(c, market, terms)));
      const matches = new Map(
        combineMatches(verified, market).map((row) => [row.key, row]),
      );
      const records = terms.map((term) => {
        const key = keywordIdentity(term);
        const match = matches.get(key);
        if (match || !manual.has(key)) return match;
        return {
          key,
          term,
          market,
          dataNature: 'imported',
          source: '人工确认短语',
          paths: ['人工确认短语 · 建立时未查量'],
        };
      });
      if (records.some((r) => !r))
        throw new Error('请选择已有记录的关键词，或明确确认要保存的待验证短语');
      await c.query('BEGIN');
      started = true;
      const at = new Date().toISOString();
      // Use the same submission lock, queue limit and transaction as concept creation.
      let jobId;
      if (expansion) {
        const active = await c.query(
          "SELECT id FROM research_jobs WHERE status IN ('queued','running') AND cancelled=false LIMIT 20",
        );
        if (active.rows.length >= 20) throw new Error('后台已有20个待完成任务，请稍后提交或仅保存概念');
        jobId = randomUUID();
        await c.query(
          'INSERT INTO research_jobs(id,request_id,input,checkpoint) VALUES($1,$2,$3,$4)',
          [jobId, randomUUID(), expansion, { submittedAt: at }],
        );
      }
      await conceptTaskManagement.register(
        { batch, markets: [market] },
        { checkpoint: { submittedAt: at } },
        c,
        { createOnly: true },
      );
      const settings = await read(c, BATCH_SETTINGS, true);
      if (canonicalBatch(batch, settings.aliases) !== batch)
        throw new Error('这个名称已合并至其他概念');
      // A historical group can be visible before either the monitor or the
      // registry knows it. A new concept must never take over its name.
      const labels = await c.query(
        `SELECT DISTINCT ${conceptKeywordField(sql, 'batch')} AS batch FROM research_keywords r`,
      );
      if (labels.rows.some((row) => canonicalBatch(row.batch, settings.aliases) === batch))
        throw new Error('历史任务已使用此名称，请在概念库打开原任务或换一个名称');
      if (productId) {
        const product = await read(c, `business:products:${productId}`, true);
        if (
          !product ||
          product.id !== productId ||
          product.market !== market ||
          product.dataNature === 'demo'
        )
          throw new Error('来源商品已变更，请重新选择当前市场的商品');
      }
      const addIds = [];
      const evidence = [];
      // Deterministic order across saves avoids lock-order inversion on shared terms.
      const first = records[0].key;
      let linkedId;
      for (const record of records.toSorted((a, b) =>
        a.key.localeCompare(b.key),
      )) {
        const linked = !!productId && record.key === first;
        const saved = await saveKeyword(
          {
            id: record.id || randomUUID(),
            market,
            batch,
            term: record.term,
            termZh: record.termZh,
            seedTerm: record.seedTerm || record.term,
            source: record.source || '快速验证',
            collectedAt: record.collectedAt || at,
            metrics: record.metrics,
            category: classifyKeyword(
              record.term,
              record.seedTerm || record.term,
            ),
            productIds: linked ? [productId] : [],
            updatedAt: at,
            dataNature: record.dataNature || 'collected',
            directionDescription: description,
          },
          false,
          c,
          {
            transactional: true,
            preserveAssignment: true,
            expectedId: record.id,
          },
        );
        if (linked) linkedId = saved.id;
        addIds.push(saved.id);
        evidence.push({ id: saved.id, term: saved.term, paths: record.paths });
      }
      const revision = (settings.revision || 0) + 1;
      await putDocument(
        'workspace_documents',
        BATCH_SETTINGS,
        {
          ...settings,
          revision,
          keywordMembership: {
            ...settings.keywordMembership,
            [batch]: { addIds, removeIds: [] },
          },
          history: [
            ...(settings.history || []),
            {
              at,
              actor: owner,
              operation: 'edit-keywords',
              batches: [batch],
              target: batch,
              addKeywordIds: addIds,
              removeKeywordIds: [],
            },
          ],
        },
        false,
        c,
      );
      await putDocument(
        'workspace_documents',
        key,
        {
          receipt,
          jobId,
          batch,
          market,
          description,
          productId,
          linkedId,
          at,
          count: addIds.length,
          evidence,
        },
        false,
        c,
      );
      await c.query('COMMIT');
      started = false;
      return { batch, market, count: addIds.length, jobId, reused: false };
    } catch (error) {
      if (started) await c.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      try {
        if (held) await unlock(c, 'keyword-submit');
      } finally {
        c.release();
      }
    }
  }
  return async function selectionAction(input, user) {
    if (!user?.id) throw new Error('请先登录后操作');
    const owner = String(user.id);
    const market = marketOf(input.market);
    switch (input.action) {
      case 'server_selection_board':
      case 'server_selection_choice': {
        return board(input, user);
      }
      case 'server_selection_lookup': {
        return lookup(input, market);
      }
      case 'server_selection_submit': {
        return submit(input, owner, market);
      }
      case 'server_selection_result': {
        return fetchJob(pool, input.jobId, owner, market);
      }
      case 'server_selection_promote': {
        return promote(input, owner, market);
      }
      case 'server_selection_concept': {
        return concept(input, market);
      }
      case 'server_selection_catalog': {
        return selectionCatalog({
          pool,
          sql,
          market,
          input,
          tasks,
          read,
          keywordsById,
        });
      }
      default: {
        throw new Error('未知的选品操作');
      }
    }
  };
}
