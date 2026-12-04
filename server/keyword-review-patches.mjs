import { editableKeywordPatch } from './domain.mjs';
import { keywordIdentity, keywordIdentitySql } from './keyword-identity.mjs';
import { keywordIdentityLock } from './keyword-expansion-identity.mjs';

export function createKeywordReviewPatches({ pool, sql, lock, unlock }) {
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
    let locked = false;
    let transaction = false;
    try {
      // The indexer reads source records before replacing projections. Hold its
      // existing lock before any row lock so an older batch cannot overwrite
      // this immediate projection update after the successful response.
      locked = await lock(connection, 'workspace-reads', { waitMs: 5000 });
      if (!locked) throw new Error('列表正在更新，请稍后重试移出或保存');
      await connection.query('BEGIN');
      transaction = true;
      const ids = [...requested.keys()];
      const targets = (await connection.query(
        `SELECT natural_key,data FROM research_keywords r WHERE ${field('id')} IN (${ids.map((_, i) => `$${i + 1}`).join(',')}) ORDER BY natural_key`,
        ids,
      )).rows;
      const targetIds = new Set(targets.map(({ data }) => data.id));
      if (ids.some((id) => !targetIds.has(id)))
        throw new Error('部分关键词已变化，请刷新后重新选择');
      // Use the same identity locks and lock order as the normal keyword saver.
      // Acquire them before source rows; collectors cannot insert a new spelling
      // between finding the group and removing its selected variants.
      const identityLocks = [...new Set(targets.map(({ data }) => keywordIdentityLock(data.term)))].sort();
      for (const name of identityLocks) {
        await connection.query(sql(
          'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO NOTHING',
          'INSERT IGNORE INTO workspace_documents(name,value) VALUES($1,$2)',
        ), [name, {}]);
        await connection.query('SELECT value FROM workspace_documents WHERE name=$1 FOR UPDATE', [name]);
      }
      const keys = targets.map(({ natural_key }) => natural_key);
      const current = (await connection.query(
        `SELECT natural_key,data FROM research_keywords WHERE natural_key IN (${keys.map((_, i) => `$${i + 1}`).join(',')}) ORDER BY natural_key FOR UPDATE`,
        keys,
      )).rows;
      const byId = new Map(current.map((row) => [row.data.id, row]));
      if (ids.some((id) => !byId.has(id)))
        throw new Error('部分关键词已变化，请刷新后重新选择');
      const patches = new Map();
      const affected = new Map(current.map((row) => [row.natural_key, row.data]));
      const groups = new Map();
      for (const [id, patch] of requested) {
        if (patch.reviewStatus !== 'pending') continue;
        const { data } = byId.get(id);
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
        // Match all groups in one query instead of rescanning for each target.
        const variants = (await connection.query(
          `SELECT natural_key,data FROM research_keywords r WHERE ${field('reviewStatus')}='selected' AND (${scopes.join(' OR ')}) ORDER BY natural_key FOR UPDATE`,
          values,
        )).rows;
        for (const row of variants) {
          patches.set(row.natural_key, { reviewStatus: 'pending' });
          affected.set(row.natural_key, row.data);
        }
      }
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
      // Invalidate cached list summaries now; keep dirty entries for the full
      // background projection, overview and derived statistics refresh.
      if (reviewUpdates.length) await connection.query(
        "UPDATE workspace_read_versions SET revision=revision+1 WHERE collection='published'",
      );
      await connection.query('COMMIT');
      transaction = false;
      return { saved: true, savedIds: ids, reviewUpdates };
    } catch (error) {
      if (transaction) await connection.query('ROLLBACK');
      throw error;
    } finally {
      try {
        if (locked) await unlock(connection, 'workspace-reads');
      } finally {
        connection.release();
      }
    }
  };
}
