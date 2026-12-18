import { applyTranslations, planTranslations } from './collection-translation-domain.mjs';
import { cleanKeyword, naturalKey } from './domain.mjs';
import { mergeKeyword } from './keyword-data.mjs';
import { expansionKeywordId, keywordIdentityLock } from './keyword-expansion-identity.mjs';
import { keywordIdentity, keywordIdentitySql } from './keyword-identity.mjs';
import { keywordFirstCollectionTime } from './keyword-first-seen.mjs';

export function createKeywordSaver({ pool, sql, prepare = async (record) => record }) {
  // The same normalizer serves the library list, seed matching and final write.
  // research_keywords stores its JSON in data, while read projections use payload.
  const identityField = keywordIdentitySql(sql, 'r', { cached: false }).replaceAll('r.payload', 'r.data');
  const matching = async (c, record, forUpdate = false) => (await c.query(
    `SELECT natural_key,data FROM research_keywords r WHERE ${identityField}=$1${forUpdate ? ' FOR UPDATE' : ''}`,
    [keywordIdentity(record.term)],
  )).rows;
  const owned = (saved, record, options) => options.expansionJobId
    ? saved.id === expansionKeywordId(options.expansionJobId, saved.market, saved.term)
    : saved.id === record.id;
  return async function saveKeyword(value, importOnly = false, connection, options = {}) {
    let record = cleanKeyword(value);
    if (options.skipExisting) {
      const saved = (await matching(connection || pool, record)).map((row) => row.data);
      if (saved.some((item) => !owned(item, record, options))) return { skippedExisting: true };
      const sameMarket = saved.find((item) => item.market === record.market);
      if (sameMarket) record = { ...record, id: sameMarket.id, term: sameMarket.term };
    }
    // Collection callers with an open transaction prepare their batch first.
    // Network requests never run while a keyword row is locked.
    if (!connection || (connection === pool && !options.transactional)) record = await prepare(record);
    const ownTransaction = !connection || (connection === pool && !options.transactional);
    const c = ownTransaction ? await pool.connect() : connection;
    try {
      if (ownTransaction) await c.query('BEGIN');
      // Serialize equivalent terms even when their spelling or market differs.
      // All saver paths take this row lock; model preparation stays outside it.
      const lockName = keywordIdentityLock(record.term);
      await c.query(sql(
        'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO NOTHING',
        'INSERT IGNORE INTO workspace_documents(name,value) VALUES($1,$2)',
      ), [lockName, {}]);
      await c.query('SELECT value FROM workspace_documents WHERE name=$1 FOR UPDATE', [lockName]);
      const matches = await matching(c, record, true);
      if (options.skipExisting) {
        const saved = matches.map((row) => row.data);
        if (saved.some((item) => !owned(item, record, options))) {
          if (ownTransaction) await c.query('COMMIT');
          return { skippedExisting: true };
        }
        const sameMarket = saved.find((item) => item.market === record.market);
        if (sameMarket) record = { ...record, id: sameMarket.id, term: sameMarket.term };
      }
      // Every path, including old jobs and imports, reuses the persisted row
      // and storage key for this market's equivalent spelling. Existing
      // historical duplicates stay in place so their saved references survive.
      const sameMarket = matches.filter((row) => row.data.market === record.market)
        .sort((a, b) => a.natural_key < b.natural_key ? -1 : a.natural_key > b.natural_key ? 1 : 0);
      const previous = sameMarket.find((row) => row.data.id === record.id) || sameMarket[0];
      if (options.expectedId && previous?.data.id !== options.expectedId)
        throw new Error('关联关键词已变化，请重新匹配词库');
      if (options.preserveAssignment && previous) {
        // A verification may link an existing term to a second concept without
        // replacing the term's original research task or operator description.
        delete record.batch;
        delete record.directionDescription;
      }
      const key = previous?.natural_key || naturalKey(record);
      if (previous) record = { ...record, id: previous.data.id, term: previous.data.term };
      else record = { ...record, firstSeenAt: keywordFirstCollectionTime(record) };
      // The unique natural key serializes both first inserts and concurrent reruns.
      await c.query(
        sql(
          'INSERT INTO research_keywords(natural_key,data) VALUES($1,$2) ON CONFLICT(natural_key) DO NOTHING',
          'INSERT INTO research_keywords(natural_key,data) VALUES($1,$2) ON DUPLICATE KEY UPDATE natural_key=natural_key',
        ),
        [key, record],
      );
      const current = (
        await c.query(
          'SELECT data FROM research_keywords WHERE natural_key=$1 FOR UPDATE',
          [key],
        )
      ).rows[0].data;
      if (options.skipExisting && current.id !== record.id) {
        if (ownTransaction) await c.query('COMMIT');
        return { skippedExisting: true };
      }
      const merged = mergeKeyword(current, record, importOnly);
      if (record.collectionTranslation) {
        merged.collectionTranslation = record.collectionTranslation;
        // A retained/manual Chinese name can satisfy a field that failed in
        // this incoming patch. Reconcile the warning with the values we save.
        const plan = planTranslations('keywords', [merged]);
        const issues = new Map(plan.items.map((item) => [item.key, record.collectionTranslation.message]));
        Object.assign(merged, applyTranslations([merged], plan, new Map(), issues)[0]);
      }
      await c.query(
        'UPDATE research_keywords SET data=$2,updated_at=now() WHERE natural_key=$1',
        [key, merged],
      );
      if (ownTransaction) await c.query('COMMIT');
      return merged;
    } catch (error) {
      if (ownTransaction) await c.query('ROLLBACK');
      throw error;
    } finally {
      if (ownTransaction) c.release();
    }
  };
}
