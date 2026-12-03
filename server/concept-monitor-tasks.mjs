import {
  BATCH_SETTINGS,
  batchName,
  canonicalBatch,
  mergeBatchAliases,
} from './collection-batch-domain.mjs';
import { conceptMemberKey } from './concept-members.mjs';

export const CONCEPT_TASKS = 'settings:concept-monitor-tasks';
const kinds = ['keywords', 'ads', 'sites', 'products'];
const markets = ['ALL', 'US', 'MX', 'VN'];
const emptyCounts = Object.fromEntries(
  kinds.flatMap((kind) => [
    [kind, 0],
    [`${kind}Today`, 0],
    [`${kind}Week`, 0],
  ]),
);

export function conceptTaskRows(rows, registry, settings, market) {
  const entries = new Map();
  for (const task of registry?.tasks || []) {
    const name = canonicalBatch(task.batch, settings?.aliases);
    const previous = entries.get(name);
    entries.set(
      name,
      previous
        ? {
            ...task,
            batch: name,
            markets: [...new Set([...previous.markets, ...task.markets])],
            hidden: previous.hidden && task.hidden,
            createdAt:
              previous.createdAt > task.createdAt
                ? previous.createdAt
                : task.createdAt,
          }
        : { ...task, batch: name },
    );
  }
  const output = rows.filter(
    (row) => !entries.get(canonicalBatch(row.batch, settings?.aliases))?.hidden,
  );
  const existing = new Set(
    output.map((row) => canonicalBatch(row.batch, settings?.aliases)),
  );
  for (const task of entries.values()) {
    if (
      task.hidden ||
      existing.has(task.batch) ||
      (market !== 'ALL' && !task.markets.includes(market))
    )
      continue;
    output.push({
      id: task.batch,
      batch: task.batch,
      markets: market === 'ALL' ? task.markets : [market],
      ...emptyCounts,
      collectedAt: '',
      createdAt: task.createdAt,
    });
  }
  return output;
}

export function createConceptTaskManagement({
  pool,
  sql,
  putDocument,
  lock,
  unlock,
  requireAdmin,
}) {
  const read = async (c, name) =>
    (
      await c.query('SELECT value FROM workspace_documents WHERE name=$1', [
        name,
      ])
    ).rows[0]?.value;
  async function settingsForUpdate(c) {
    await c.query(
      sql(
        'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO NOTHING',
        'INSERT IGNORE INTO workspace_documents(name,value) VALUES($1,$2)',
      ),
      [BATCH_SETTINGS, { revision: 0, aliases: {}, history: [] }],
    );
    return (
      await c.query(
        'SELECT value FROM workspace_documents WHERE name=$1 FOR UPDATE',
        [BATCH_SETTINGS],
      )
    ).rows[0].value;
  }

  // Invoked in the keyword submission transaction: registration and queue acceptance commit together.
  async function register(input, job, c) {
    if (!batchName(input.batch) || input.existingRecords) return;
    const settings = await settingsForUpdate(c);
    const registry = (await read(c, CONCEPT_TASKS)) || { tasks: [] };
    const batch = canonicalBatch(input.batch, settings.aliases);
    const old = (registry.tasks || []).filter(
      (task) => canonicalBatch(task.batch, settings.aliases) === batch,
    );
    const task = {
      batch,
      markets: [
        ...new Set([...old.flatMap((item) => item.markets), ...input.markets]),
      ].sort(),
      createdAt:
        job.checkpoint?.submittedAt ||
        new Date(job.created_at || Date.now()).toISOString(),
      hidden: false,
    };
    await putDocument(
      'workspace_documents',
      CONCEPT_TASKS,
      {
        ...registry,
        updatedAt: new Date().toISOString(),
        tasks: [
          ...registry.tasks.filter(
            (item) => canonicalBatch(item.batch, settings.aliases) !== batch,
          ),
          task,
        ],
      },
      false,
      c,
    );
  }

  async function action(input, user) {
    requireAdmin(user);
    const updating = input.action === 'server_concept_task_update';
    if (!updating && input.action !== 'server_concept_task_delete')
      throw Error('概念任务操作无效');
    const batch = batchName(input.batch);
    const target = updating ? batchName(input.target) : '';
    if (
      !batch ||
      batch.length > 100 ||
      (updating && (!target || target.length > 100)) ||
      !Number.isSafeInteger(input.expectedRevision) ||
      input.expectedRevision < 0
    )
      throw Error('请填写不超过100字的任务名称并刷新看板后重试');
    const c = await pool.connect();
    let held = false;
    let started = false;
    try {
      held = await lock(c, 'workspace-reads', { waitMs: 5000 });
      if (!held) throw Error('后台索引正在更新，请稍后重试');
      await c.query('BEGIN');
      started = true;
      const settings = await settingsForUpdate(c);
      if (input.expectedRevision !== settings.revision)
        throw Error('任务已发生变化，请刷新看板后重试');
      const registry = (await read(c, CONCEPT_TASKS)) || { tasks: [] };
      const stored = (
        await c.query(
          "SELECT market,payload FROM workspace_statistic_rows WHERE kind='concept-monitor' AND variant='all' ORDER BY position",
        )
      ).rows;
      const allRows = conceptTaskRows(
        stored.filter((row) => row.market === 'ALL').map((row) => row.payload),
        registry,
        settings,
        'ALL',
      );
      const source = canonicalBatch(batch, settings.aliases);
      const current = allRows.find(
        (row) => canonicalBatch(row.batch, settings.aliases) === source,
      );
      if (!current) throw Error('任务已不存在，请刷新看板');
      if (
        updating &&
        allRows.filter(
          (row) => canonicalBatch(row.batch, settings.aliases) === source,
        ).length > 1
      )
        throw Error('任务正在合并汇总，请稍后刷新看板再编辑');
      if (
        updating &&
        target !== source &&
        (allRows.some(
          (row) =>
            canonicalBatch(row.batch, settings.aliases) ===
            canonicalBatch(target, settings.aliases),
        ) ||
          canonicalBatch(target, settings.aliases) !== target)
      )
        throw Error(
          '目标任务名称已存在或曾被合并，请使用合并任务或填写其他名称',
        );
      const aliases =
        updating && target !== source
          ? mergeBatchAliases(settings.aliases, [source], target).aliases
          : settings.aliases;
      const tasks = registry.tasks.filter(
        (task) => canonicalBatch(task.batch, settings.aliases) !== source,
      );
      tasks.push({
        batch: updating ? target : source,
        markets: current.markets,
        createdAt:
          current.createdAt || current.collectedAt || new Date().toISOString(),
        hidden: !updating,
      });
      const revision = settings.revision + 1;
      await putDocument(
        'workspace_documents',
        BATCH_SETTINGS,
        {
          ...settings,
          revision,
          aliases,
          history: [
            ...(settings.history || []),
            {
              at: new Date().toISOString(),
              actor: user.id,
              operation: updating ? 'rename' : 'hide',
              batches: [source],
              target: updating ? target : source,
            },
          ],
        },
        false,
        c,
      );
      await putDocument(
        'workspace_documents',
        CONCEPT_TASKS,
        { ...registry, tasks, updatedAt: new Date().toISOString() },
        false,
        c,
      );
      if (updating && target !== source) {
        // Rename only the materialized label and member keys. Source records and queued jobs stay intact;
        // canonical aliases cover late writes from existing research checkpoints.
        for (const market of markets) {
          const memberRows = [];
          for (const kind of kinds) {
            const value = await read(c, conceptMemberKey(market, source, kind));
            if (value)
              memberRows.push([conceptMemberKey(market, target, kind), value]);
          }
          for (const [key, value] of memberRows)
            await putDocument('workspace_documents', key, value, false, c);
        }
        const batchField = sql(
          "payload->>'batch'",
          "JSON_UNQUOTE(JSON_EXTRACT(payload,'$.batch'))",
        );
        for (const row of stored.filter(
          (row) =>
            canonicalBatch(row.payload.batch, settings.aliases) === source,
        ))
          await c.query(
            `UPDATE workspace_statistic_rows SET payload=$1 WHERE kind='concept-monitor' AND variant='all' AND market=$2 AND ${batchField}=$3`,
            [
              { ...row.payload, id: target, batch: target },
              row.market,
              row.payload.batch,
            ],
          );
      }
      await putDocument(
        'workspace_documents',
        'read:concept-monitor-version',
        { version: 0 },
        false,
        c,
      );
      await c.query('COMMIT');
      return { batch: updating ? target : source, revision };
    } catch (error) {
      if (started) await c.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      try {
        if (held) await unlock(c, 'workspace-reads');
      } finally {
        c.release();
      }
    }
  }
  return { register, action };
}
