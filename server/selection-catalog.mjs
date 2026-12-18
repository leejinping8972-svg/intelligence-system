import { BATCH_SETTINGS, batchName } from './collection-batch-domain.mjs';
import { conceptKeywordMembership } from './concept-keyword-management.mjs';
import { conceptMemberKey } from './concept-members.mjs';
import { historicalGroups } from './selection-history.mjs';
import { matchingMetrics } from './selection-probe.mjs';

const budget = 2048;
const slots = (rows) => rows.map((_, i) => `$${i + 1}`).join(',');
function summaryWord({ term, market, metrics }) {
  const m = matchingMetrics(metrics, market);
  return {
    term,
    market,
    metrics: m
      ? {
          source: m.source,
          market: m.market,
          database: m.database,
          collectedAt: m.collectedAt,
          monthlySearchVolume: m.monthlySearchVolume,
          searchTrend: m.searchTrend,
        }
      : undefined,
  };
}

// Batch a single visible page. The table can use the published word set and
// explicitly approved additions. Never show an arbitrary prefix of a concept.
export async function selectionCatalog({
  pool,
  sql,
  market,
  input,
  tasks,
  read,
  keywordsById,
}) {
  if (!Array.isArray(input.batches) || input.batches.length > 20)
    throw new Error('请按页查看概念');
  const requested = [
    ...new Set(
      input.batches.map(batchName).filter((v) => v && v.length <= 100),
    ),
  ];
  if (requested.length === 0) return { groups: [] };
  const current = await tasks();
  const available = new Set(
    current.tasks.filter((t) => t.markets.includes(market)).map((t) => t.batch),
  );
  const entries = requested.map((batch) => ({
    batch,
    key: conceptMemberKey(market, batch, 'keywords'),
  }));
  const keys = entries.map((t) => t.key);
  const ids = sql("value->'ids'", "JSON_EXTRACT(value,'$.ids')");
  const length = sql('jsonb_array_length', 'JSON_LENGTH');
  const [saved, settings] = await Promise.all([
    pool.query(
      `SELECT name,CASE WHEN ${length}(${ids})<=${budget} THEN ${ids} ELSE NULL END AS ids FROM workspace_documents WHERE name IN (${slots(keys)})`,
      keys,
    ),
    read(pool, BATCH_SETTINGS),
  ]);
  const snapshot = new Map(
    saved.rows.map((row) => {
      const ids = typeof row.ids === 'string' ? JSON.parse(row.ids) : row.ids;
      return [row.name, Array.isArray(ids) ? ids : null];
    }),
  );
  const overrides = conceptKeywordMembership(settings || {});
  const missing = new Set(
    entries.filter(({ key }) => !snapshot.has(key)).map(({ batch }) => batch),
  );
  const history =
    missing.size > 0
      ? await historicalGroups(pool, sql, market, missing)
      : new Map();
  const needed = new Set();
  const plans = entries
    .filter(({ batch }) => available.has(batch) || history.has(batch))
    .map(({ batch, key }) => {
      const projected = snapshot.get(key);
      const override = overrides.get(batch);
      const previous = history.get(batch);
      if (projected === null || (!projected && !override && !previous))
        return { batch, reason: projected === null ? '请打开详情' : '待汇总' };
      const members = new Set(projected || previous?.ids || []);
      for (const id of override?.addIds || []) members.add(id);
      for (const id of override?.removeIds || []) members.delete(id);
      const add = [...members].filter((id) => !needed.has(id));
      if (needed.size + add.length > budget)
        return { batch, reason: '请打开详情' };
      for (const id of add) needed.add(id);
      return { batch, ids: [...members], published: !!projected };
    });
  const idsNeeded = [...needed];
  const records = new Map();
  // One compact indexed query per block, independent of the number of concepts.
  const fields = ['market', 'id', 'term', 'dataNature', 'metrics'];
  const selection = `${sql('jsonb_build_object', 'JSON_OBJECT')}(${fields
    .flatMap((k) => [
      `'${k}'`,
      sql(`r.payload->'${k}'`, `JSON_EXTRACT(r.payload,'$.${k}')`),
    ])
    .join(',')})`;
  for (let i = 0; i < idsNeeded.length; i += 400) {
    const block = idsNeeded.slice(i, i + 400);
    const result = await pool.query(
      `SELECT ${selection} AS keyword FROM workspace_read_rows r WHERE r.collection='keywords' AND r.id IN (${slots(block)})`,
      block,
    );
    for (const { keyword } of result.rows) records.set(keyword.id, keyword);
  }
  const pending = idsNeeded.filter((id) => !records.has(id));
  if (pending.length > 0 && pending.length <= 20 * 32) {
    for (const r of await keywordsById(pool, market, pending))
      records.set(r.id, r);
  }
  const groups = plans.map(({ batch, ids, reason, published }) => {
    if (!ids || ids.some((id) => !records.has(id)))
      return { batch, reason: reason || '索引更新中' };
    const words = ids
      .map((id) => records.get(id))
      .filter((w) => w.market === market && w.dataNature !== 'demo')
      .map((word) => summaryWord(word));
    return { batch, words, published };
  });
  return { groups };
}
