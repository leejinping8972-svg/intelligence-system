/* oxlint-disable vitest/no-import-node-test -- Standalone server tests. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createKeywordReviewPatches } from './keyword-review-patches.mjs';
import { migrateWorkspaceReads } from './workspace-read-schema.mjs';
import { createWorkspaceReads, projectRecord } from './workspace-reads.mjs';

const pgSql = (postgres) => postgres;
async function fixture({ onLock } = {}) {
  const db = new PGlite();
  const calls = [];
  const query = (statement, values = []) => db.query(statement, values.map(
    (value) => value && typeof value === 'object' ? JSON.stringify(value) : value,
  ));
  let failProjection = false;
  const connection = {
    async query(statement, values) {
      calls.push(statement);
      if (failProjection && statement.startsWith('UPDATE workspace_read_rows'))
        throw new Error('synthetic projection failure');
      return query(statement, values);
    },
    release() { calls.push('release'); },
  };
  const pool = { query, async connect() { return connection; } };
  await db.exec(`CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL,revision integer DEFAULT 1);
    CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz DEFAULT now());
    CREATE TABLE research_jobs(id text PRIMARY KEY,status text,cancelled boolean DEFAULT false);`);
  await migrateWorkspaceReads(pool, 'postgres');
  const add = async (value, indexed = true) => {
    const record = {
      market: 'US', source: 'synthetic', series: [], reviewStatus: 'selected',
      dataNature: 'collected', favorite: true, reviewNote: 'keep note',
      productIds: ['p1'], siteIds: ['s1'], ...value,
    };
    await query('INSERT INTO research_keywords(natural_key,data) VALUES($1,$2)', [record.id, record]);
    if (indexed) {
      const projection = projectRecord('keywords', record);
      const fields = 'collection id source_key market category score grade rating_status review_status collection_status favorite collected_at source_label platform ownership site_id newness recent_discovery search_text payload'.split(' ');
      await query(`INSERT INTO workspace_read_rows(${fields.join(',')}) VALUES (${fields.map((_, i) => `$${i + 1}`).join(',')})`, ['keywords', record.id, record.id, ...projection.columns, projection.data]);
    }
    return record;
  };
  const patch = createKeywordReviewPatches({
    pool, sql: pgSql,
    async lock(_connection, name, options) {
      assert.equal(name, 'workspace-reads');
      assert.equal(options.waitMs, 5000);
      calls.push('lock');
      return onLock ? onLock() : true;
    },
    async unlock(_connection, name) {
      assert.equal(name, 'workspace-reads');
      calls.push('unlock');
    },
  });
  const reads = createWorkspaceReads({ pool, sql: pgSql });
  return {
    db, pool, query, calls, patch, add, reads,
    failProjection() { failProjection = true; },
    async raw(id) { return (await query('SELECT data FROM research_keywords WHERE natural_key=$1', [id])).rows[0]?.data; },
  };
}

test('remove clears every selected spelling in its market and the immediate paged list without draining unrelated dirty rows', async () => {
  const h = await fixture();
  try {
    const original = new Map();
    for (const value of [
      { id: 'visible', term: 'Copper Peptide' },
      { id: 'hidden', term: 'copper-peptides' },
      { id: 'unindexed', term: ' COPPER--PEPTIDES ', indexed: false },
      { id: 'pending', term: 'copper peptides', reviewStatus: 'pending' },
      { id: 'excluded', term: 'copper peptide', reviewStatus: 'excluded' },
      { id: 'foreign', term: 'copper peptides', market: 'MX' },
      { id: 'distinct', term: 'copper tripeptide 1' },
    ]) original.set(value.id, await h.add(value, value.indexed !== false));
    const input = { collection: 'keywords', market: 'US', review: 'selected' };
    const before = await h.reads.list(input);
    assert.equal(before.total, 2);
    const queue = (await h.query('SELECT * FROM workspace_read_dirty ORDER BY kind,source_key')).rows;
    const result = await h.patch([{ id: 'visible', patch: {
      reviewStatus: 'pending', reviewNote: 'updated only on target', favorite: false,
    } }]);
    assert.equal(result.saved, true);
    assert.deepEqual(result.savedIds, ['visible']);
    assert.deepEqual(result.reviewUpdates.map((row) => row.id).sort(), ['hidden', 'unindexed', 'visible']);
    for (const [id, previous] of original) {
      const expected = id === 'visible'
        ? { ...previous, reviewStatus: 'pending', reviewNote: 'updated only on target', favorite: false }
        : ['hidden', 'unindexed'].includes(id) ? { ...previous, reviewStatus: 'pending' } : previous;
      assert.deepEqual(await h.raw(id), expected, id);
    }
    // The actual list and its cached market summary must change immediately;
    // no timer, index refresh or queue processing runs in this test.
    const after = await h.reads.list(input);
    assert.equal(after.total, 1);
    assert.deepEqual(after.rows.map((row) => row.id), ['distinct']);
    assert.equal(after.marketSummary.selected, 1);
    assert.notEqual(after.revisions.published, before.revisions.published);
    assert.equal(after.indexing, true);
    assert.equal((await h.reads.list({ ...input, market: 'MX' })).total, 1);
    assert.equal((await h.query("SELECT payload->>'reviewStatus' AS status FROM workspace_read_rows WHERE id='visible'")).rows[0].status, 'pending');
    assert.equal((await h.query("SELECT id FROM workspace_read_rows WHERE id='unindexed'")).rows.length, 0);
    const afterQueue = (await h.query('SELECT * FROM workspace_read_dirty ORDER BY kind,source_key')).rows;
    assert.equal(afterQueue.length, queue.length);
    for (const item of queue) {
      const next = afterQueue.find((row) => row.kind === item.kind && row.source_key === item.source_key);
      assert.equal(next.revision, item.revision + (['visible', 'hidden', 'unindexed'].includes(item.source_key) ? 1 : 0));
    }
    assert.equal(h.calls[0], 'lock');
    assert.equal(h.calls[1], 'BEGIN');
    assert.ok(h.calls.findIndex((call) => call.includes('workspace_documents WHERE name=$1 FOR UPDATE')) < h.calls.findIndex((call) => call.includes('research_keywords WHERE natural_key IN')));
    assert.deepEqual(h.calls.slice(-3), ['COMMIT', 'unlock', 'release']);
  } finally { await h.db.close(); }
});

test('selection, exclusion and other editable fields stay scoped to the requested ID', async () => {
  const h = await fixture();
  try {
    await h.add({ id: 'a', term: 'vitamin supplements', reviewStatus: 'pending' });
    const other = await h.add({ id: 'b', term: 'vitamins-supplement', reviewStatus: 'pending' });
    await h.patch([{ id: 'a', patch: { reviewStatus: 'selected', termZh: '维生素', metrics: null, arbitrary: 'discard' } }]);
    const selected = await h.raw('a');
    assert.equal(selected.reviewStatus, 'selected');
    assert.equal(selected.termZh, '维生素');
    assert.equal(selected.metrics, null);
    assert.equal(selected.arbitrary, undefined);
    assert.deepEqual(await h.raw('b'), other);
    await h.patch([{ id: 'a', patch: { reviewStatus: 'excluded' } }]);
    assert.equal((await h.raw('a')).reviewStatus, 'excluded');
    assert.deepEqual(await h.raw('b'), other);
    await h.patch([{ id: 'a', patch: { favorite: false } }]);
    assert.equal((await h.raw('a')).favorite, false);
    assert.deepEqual(await h.raw('b'), other);
  } finally { await h.db.close(); }
});

test('missing requested IDs reject the entire batch and projection failures roll back source, revisions and queue', async () => {
  const h = await fixture();
  try {
    const a = await h.add({ id: 'a', term: 'copper peptide' });
    const b = await h.add({ id: 'b', term: 'copper peptides' });
    const before = (await h.query('SELECT * FROM workspace_read_versions ORDER BY collection')).rows;
    const dirty = (await h.query('SELECT * FROM workspace_read_dirty ORDER BY kind,source_key')).rows;
    await assert.rejects(h.patch([
      { id: 'a', patch: { reviewStatus: 'pending' } },
      { id: 'missing', patch: { reviewStatus: 'pending' } },
    ]), /部分关键词已变化/);
    assert.deepEqual(await h.raw('a'), a);
    h.failProjection();
    await assert.rejects(h.patch([{ id: 'a', patch: { reviewStatus: 'pending' } }]), /synthetic projection failure/);
    assert.deepEqual(await h.raw('a'), a);
    assert.deepEqual(await h.raw('b'), b);
    assert.deepEqual((await h.query('SELECT * FROM workspace_read_versions ORDER BY collection')).rows, before);
    assert.deepEqual((await h.query('SELECT * FROM workspace_read_dirty ORDER BY kind,source_key')).rows, dirty);
    assert.deepEqual(h.calls.slice(-3), ['ROLLBACK', 'unlock', 'release']);
    assert.equal((await h.reads.list({ collection: 'keywords', market: 'US', review: 'selected' })).total, 1);
  } finally { await h.db.close(); }
});

test('an in-flight index batch completes before the successful targeted update', async () => {
  let entered;
  const waiting = new Promise((resolve) => { entered = resolve; });
  let finishIndex;
  const indexFinished = new Promise((resolve) => { finishIndex = resolve; });
  const h = await fixture({ onLock: async () => { entered(); await indexFinished; return true; } });
  try {
    await h.add({ id: 'a', term: 'copper peptide' });
    // The indexer already read the old selected source before the save began.
    const old = await h.raw('a');
    const saving = h.patch([{ id: 'a', patch: { reviewStatus: 'pending' } }]);
    await waiting;
    assert.deepEqual(h.calls, ['lock']);
    // Its stale projection write must finish before the patch gets the lock.
    await h.query("UPDATE workspace_read_rows SET review_status=$1::text,payload=jsonb_set(payload,'{reviewStatus}',to_jsonb($1::text)) WHERE id='a'", [old.reviewStatus]);
    finishIndex();
    await saving;
    assert.equal((await h.raw('a')).reviewStatus, 'pending');
    assert.equal((await h.reads.list({ collection: 'keywords', market: 'US', review: 'selected' })).total, 0);
    assert.equal((await h.query("SELECT payload->>'reviewStatus' AS status FROM workspace_read_rows WHERE id='a'")).rows[0].status, 'pending');
  } finally { await h.db.close(); }
});

test('index lock timeout never acknowledges a save or touches transaction rows', async () => {
  const calls = [];
  let releaseIndex;
  const indexing = new Promise((resolve) => { releaseIndex = resolve; });
  const connection = {
    async query(statement) { calls.push(statement); return { rows: [] }; },
    release() { calls.push('release'); },
  };
  let entered;
  const waiting = new Promise((resolve) => { entered = resolve; });
  const patch = createKeywordReviewPatches({
    pool: { async connect() { return connection; } }, sql: pgSql,
    async lock() { entered(); await indexing; return false; },
    async unlock() { calls.push('unexpected unlock'); },
  });
  const result = patch([{ id: 'a', patch: { reviewStatus: 'pending' } }]);
  await waiting;
  assert.deepEqual(calls, []);
  releaseIndex();
  await assert.rejects(result, /列表正在更新/);
  assert.deepEqual(calls, ['release']);
  await assert.rejects(patch(Array.from({ length: 101 }, () => ({ id: 'a', patch: {} }))), /100/);
  await assert.rejects(patch([{ patch: {} }]), /关键词编号无效/);
});

test('MySQL patch statements preserve JSON fields and repeat adapter placeholders safely', async () => {
  const statements = [];
  const row = { natural_key: 'US|copper peptide', data: { id: 'a', market: 'US', term: 'copper peptide', reviewStatus: 'selected' } };
  const connection = {
    async query(statement, values = []) {
      statements.push({ statement, values });
      return { rows: statement.startsWith('SELECT natural_key,data FROM research_keywords') ? [row] : [] };
    },
    release() {},
  };
  const patch = createKeywordReviewPatches({
    pool: { async connect() { return connection; } },
    sql: (_postgres, mysql) => mysql,
    lock: async () => true, unlock: async () => {},
  });
  await patch([{ id: 'a', patch: { reviewStatus: 'pending' } }]);
  const source = statements.find(({ statement }) => statement.startsWith('UPDATE research_keywords'));
  assert.match(source.statement, /JSON_MERGE_PATCH/);
  const projection = statements.find(({ statement }) => statement.startsWith('UPDATE workspace_read_rows'));
  assert.match(projection.statement, /JSON_SET/);
  const bound = [];
  const adapted = projection.statement.replaceAll(/\$(\d+)/g, (_match, slot) => {
    bound.push(projection.values[Number(slot) - 1]);
    return '?';
  });
  assert.deepEqual(bound, ['pending', 'pending', 'a']);
  assert.doesNotMatch(adapted, /::|->>|jsonb/);
  assert.match(statements.find(({ statement }) => statement.includes("='selected' AND")).statement, /JSON_UNQUOTE\(JSON_EXTRACT\(r.data,'\$\.market'\)\)=\$1/);
});
