import { BATCH_SETTINGS, canonicalBatch } from './collection-batch-domain.mjs';
import { conceptKeywordMembership } from './concept-keyword-management.mjs';
import { CONCEPT_TASKS, conceptTaskRows } from './concept-monitor-tasks.mjs';

// During an index rebuild the published monitor can be empty even though
// keyword rows already have a task. Read only scalar assignments, never full
// keyword payloads. These are provisional links, not daily/weekly statistics.
export async function historicalGroups(c, sql, market, requested, context) {
  const { settings = {}, registry } = context || (await historyContext(c));
  const overrides = conceptKeywordMembership(settings);
  const field = sql(
    "payload->>'batch'",
    "JSON_UNQUOTE(JSON_EXTRACT(payload,'$.batch'))",
  );
  const country = sql(
    "payload->>'market'",
    "JSON_UNQUOTE(JSON_EXTRACT(payload,'$.market'))",
  );
  const nature = sql(
    "payload->>'dataNature'",
    "JSON_UNQUOTE(JSON_EXTRACT(payload,'$.dataNature'))",
  );
  const groups = new Map();
  const markets = new Map();
  function add(batch, id) {
    if (!batch || batch.length > 100 || (requested && !requested.has(batch)))
      return;
    if (overrides.get(batch)?.removeIds.has(id)) return;
    if (!groups.has(batch)) groups.set(batch, new Set());
    groups.get(batch).add(id);
  }
  let cursor = '';
  for (;;) {
    const { rows } = await c.query(
      `SELECT id,${country} AS market,${field} AS batch
         FROM workspace_read_rows WHERE collection='keywords' AND id>$1
         AND COALESCE(${nature},'') <> 'demo'${market === 'ALL' ? '' : ` AND ${country}=$2`}
         ORDER BY id LIMIT 500`,
      market === 'ALL' ? [cursor] : [cursor, market],
    );
    for (const row of rows) {
      if (!['MX', 'US', 'VN'].includes(row.market)) continue;
      markets.set(row.id, row.market);
      if (row.batch !== 'null')
        add(canonicalBatch(row.batch, settings.aliases), row.id);
    }
    if (rows.length < 500) break;
    cursor = rows.at(-1).id;
  }
  // The monitor and the keyword read index can both be empty during a rebuild.
  // Recover only explicit assignments, with the same visibility rules as above.
  if (groups.size === 0) {
    const scalar = (key) => sql(
      `data->>'${key}'`,
      `JSON_UNQUOTE(JSON_EXTRACT(data,'$.${key}'))`,
    );
    let after = '';
    for (;;) {
      const { rows } = await c.query(
        `SELECT natural_key,${scalar('id')} AS id,${scalar('market')} AS market,${scalar('batch')} AS batch
         FROM research_keywords WHERE natural_key>$1
         AND COALESCE(${scalar('dataNature')},'') <> 'demo'
         ${market === 'ALL' ? '' : `AND ${scalar('market')}=$2`}
         ORDER BY natural_key LIMIT 500`,
        market === 'ALL' ? [after] : [after, market],
      );
      for (const row of rows) {
        if (!row.id || !['MX', 'US', 'VN'].includes(row.market)) continue;
        markets.set(row.id, row.market);
        if (row.batch !== 'null') add(canonicalBatch(row.batch, settings.aliases), row.id);
      }
      if (rows.length < 500) break;
      after = rows.at(-1).natural_key;
    }
  }
  const registered = new Map(
    conceptTaskRows([], registry, settings, market).map((row) => [
      row.batch,
      row,
    ]),
  );
  for (const [name, membership] of overrides) {
    // A saved membership can be the only assignment for an imported keyword.
    for (const id of membership.addIds) if (markets.has(id)) add(name, id);
  }
  const rows = [...groups].map(([batch, ids]) => ({
    id: batch,
    batch,
    markets: [...new Set([...ids].map((id) => markets.get(id)))],
    keywords: ids.size,
    historical: true,
    registered: registered.has(batch),
    createdAt: registered.get(batch)?.createdAt,
  }));
  // Respect aliases and hidden tasks. Never write these historical labels to
  // the registry or imply that a collection or monitoring task was created.
  const visible = conceptTaskRows(rows, registry, settings, market).filter(
    (row) => row.historical,
  );
  return new Map(
    visible.map((row) => [row.batch, { row, ids: [...groups.get(row.batch)] }]),
  );
}

async function historyContext(c) {
  const docs = await c.query(
    'SELECT name,value FROM workspace_documents WHERE name IN ($1,$2)',
    [BATCH_SETTINGS, CONCEPT_TASKS],
  );
  const values = new Map(docs.rows.map((row) => [row.name, row.value]));
  return {
    settings: values.get(BATCH_SETTINGS) || {},
    registry: values.get(CONCEPT_TASKS),
  };
}
