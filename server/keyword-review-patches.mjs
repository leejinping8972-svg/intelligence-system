import { editableKeywordPatch } from './domain.mjs';
import { keywordIdentity, keywordIdentitySql } from './keyword-identity.mjs';
import { keywordIdentityLock } from './keyword-expansion-identity.mjs';

export function createKeywordReviewPatches({ pool, sql }) {
  const field = (name) => sql(
    `r.data->>'${name}'`,
    `JSON_UNQUOTE(JSON_EXTRACT(r.data,'$.${name}'))`,
  );
  const identity = keywordIdentitySql(sql, 'r', { cached: false })
    .replaceAll('r.payload', 'r.data');
  return async function patchKeywords(updates) {
    if (!Array.isArray(updates) || updates.length > 100)
      throw new Error('每次最多更新100个关键词');
    const requested = new Map();
    for (const update of updates) {
      const id = String(update?.id || '');
      if (!id) throw new Error('关键词编号无效');
      requested.set(id, {
        ...requested.get(id),
        ...editableKeywordPatch(update.patch || {}),
      });
    }
    if (!requested.size) return { saved: true, savedIds: [], reviewUpdates: [] };
    const connection = await pool.connect();
    let transaction = false;
    try {
      const ids = [...requested.keys()];
      // Locate immutable IDs outside the transaction. In MySQL repeatable-read,
      // this must not establish a snapshot before waiting for identity locks.
      const targets = (await connection.query(
        `SELECT natural_key,data FROM research_keywords r WHERE ${field('id')} IN (${ids.map((_, i) => `$${i + 1}`).join(',')}) ORDER BY natural_key`,
        ids,
      )).rows;
      const targetIds = new Set(targets.map(({ data }) => data.id));
      if (ids.some((id) => !targetIds.has(id)))
        throw new Error('部分关键词已变化，请刷新后重新选择');
      await connection.query('BEGIN');
      transaction = true;
      // Use the same identity locks and lock order as the normal keyword saver.
      // Acquire them before source rows; collectors cannot insert a new spelling
      // between finding the group and removing its selected variants.
      const identityLocks = [...new Set(targets.map(({ data }) => keywordIdentityLock(data.term)))].sort();
      for (const name of identityLocks) {
        await connection.query(sql(
          'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO NOTHING',
          'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON DUPLICATE KEY UPDATE name=name',
        ), [name, {}]);
        await connection.query('SELECT value FROM workspace_documents WHERE name=$1 FOR UPDATE', [name]);
      }
      const targetById = new Map(targets.map((row) => [row.data.id, row]));
      const keys = new Set(targets.map(({ natural_key }) => natural_key));
      const groups = new Map();
      for (const [id, patch] of requested) {
        if (patch.reviewStatus !== 'pending') continue;
        const { data } = targetById.get(id);
        if (!groups.has(data.market)) groups.set(data.market, new Set());
        groups.get(data.market).add(keywordIdentity(data.term));
      }
      if (groups.size) {
        const values = [];
        const bind = (value) => { values.push(value); return `$${values.length}`; };
        const scopes = [...groups].map(([market, terms]) =>
          `(${field('market')}=${bind(market)} AND ${identity} IN (${[...terms].map(bind).join(',')}))`,
        );
        // Existing imports can contain hidden selected spellings. Query only
        // the requested markets/identities, including rows not indexed yet.
        // This first consistent read occurs after the identity locks. Do not
        // add FOR UPDATE to JSON predicates: without an identity index MySQL
        // can lock unrelated scanned rows. Only the following PK read locks.
        const variants = (await connection.query(
          `SELECT natural_key,data FROM research_keywords r WHERE ${field('reviewStatus')}='selected' AND (${scopes.join(' OR ')}) ORDER BY natural_key`,
          values,
        )).rows;
        for (const row of variants) keys.add(row.natural_key);
      }
      const orderedKeys = [...keys].sort();
      const current = (await connection.query(
        `SELECT natural_key,data FROM research_keywords WHERE natural_key IN (${orderedKeys.map((_, i) => `$${i + 1}`).join(',')}) ORDER BY natural_key FOR UPDATE`,
        orderedKeys,
      )).rows;
      const byId = new Map(current.map((row) => [row.data.id, row]));
      if (ids.some((id) => !byId.has(id)))
        throw new Error('部分关键词已变化，请刷新后重新选择');
      const affected = new Map(current.map((row) => [row.natural_key, row.data]));
      const patches = new Map();
      for (const row of current)
        if (row.data.reviewStatus === 'selected' && groups.get(row.data.market)?.has(keywordIdentity(row.data.term)))
          patches.set(row.natural_key, { reviewStatus: 'pending' });
      // Notes, names, favorites and metrics remain edits of the requested ID.
      for (const [id, patch] of requested) {
        const { natural_key } = byId.get(id);
        patches.set(natural_key, { ...patches.get(natural_key), ...patch });
      }
      const reviewUpdates = [];
      for (const [key, patch] of [...patches].sort(([a], [b]) => a.localeCompare(b))) {
        await connection.query(sql(
          'UPDATE research_keywords SET data=data || $2::jsonb,updated_at=now() WHERE natural_key=$1',
          'UPDATE research_keywords SET data=JSON_MERGE_PATCH(data,CAST($2 AS JSON)),updated_at=now() WHERE natural_key=$1',
        ), [key, patch]);
        if (patch.reviewStatus) {
          const id = affected.get(key).id;
          await connection.query(sql(
            "UPDATE workspace_read_rows SET review_status=$2::text,payload=jsonb_set(payload,'{reviewStatus}',to_jsonb($2::text)) WHERE collection='keywords' AND id=$1",
            "UPDATE workspace_read_rows SET review_status=$2,payload=JSON_SET(payload,'$.reviewStatus',$2) WHERE collection='keywords' AND id=$1",
          ), [id, patch.reviewStatus]);
          reviewUpdates.push({ id, reviewStatus: patch.reviewStatus });
        }
      }
      // The source trigger advances the keywords revision in this transaction.
      // Summary caches include it; no global published-row lock is needed.
      // Keep dirty entries for the full background projection and summaries.
      await connection.query('COMMIT');
      transaction = false;
      return { saved: true, savedIds: ids, reviewUpdates };
    } catch (error) {
      if (transaction) await connection.query('ROLLBACK');
      throw error;
    } finally {
      connection.release();
    }
  };
}

// Index computation can use an earlier MySQL repeatable-read snapshot. Before
// replacing keyword rows, use one current locking read of this batch's source
// keys, in the same source-before-projection order as patchKeywords. A save
// that commits first is retained; a save that follows waits only for these rows.
export async function reconcileKeywordReviews(connection, projected) {
  const keys = [...new Set(projected.filter((entry) => entry.collection === 'keywords').map((entry) => entry.sourceKey))].sort();
  if (!keys.length) return projected;
  const rows = (await connection.query(
    `SELECT natural_key,data FROM research_keywords WHERE natural_key IN (${keys.map((_, i) => `$${i + 1}`).join(',')}) ORDER BY natural_key FOR UPDATE`,
    keys,
  )).rows;
  const current = new Map(rows.map((row) => [row.natural_key, row.data]));
  return projected.filter((entry) => {
    if (entry.collection !== 'keywords') return true;
    const source = current.get(entry.sourceKey);
    if (!source || source.id !== entry.projection.data.id) return false;
    const review = ['selected', 'excluded'].includes(source.reviewStatus) ? source.reviewStatus : 'pending';
    entry.projection.data.reviewStatus = review;
    // projectRecord's fixed column order puts review_status at position 5.
    entry.projection.columns[5] = review;
    return true;
  });
}
