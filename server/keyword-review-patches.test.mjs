/* oxlint-disable vitest/no-import-node-test -- Standalone server tests. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createKeywordReviewPatches, reconcileKeywordReviews } from './keyword-review-patches.mjs';
import { migrateWorkspaceReads } from './workspace-read-schema.mjs';
import { createWorkspaceReads, projectRecord } from './workspace-reads.mjs';

const pgSql = (postgres) => postgres;
async function fixture() {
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
    async lock() { assert.fail('saving must not acquire the global index lock'); },
    async unlock() { assert.fail('saving must not release the global index lock'); },
  });
  const reads = createWorkspaceReads({ pool, sql: pgSql });
  return {
    db, pool, connection, query, calls, patch, add, reads,
    failProjection() { failProjection = true; },
    async raw(id) { return (await query('SELECT data FROM research_keywords WHERE natural_key=$1', [id])).rows[0]?.data; },
  };
}

test('remove clears every selected spelling in its market and the immediate paged list without draining unrelated dirty rows', async () => {
  const h = await fixture();
  try {
    const original = new Map();
    for (const value of [
      { id: 'visible', term: 'Copper Peptide', siteCollection: { status: 'completed' } },
      { id: 'hidden', term: 'copper-peptides', siteCollection: { status: 'completed' } },
      { id: 'unindexed', term: ' COPPER--PEPTIDES ', indexed: false },
      { id: 'pending', term: 'copper peptides', reviewStatus: 'pending' },
      { id: 'excluded', term: 'copper peptide', reviewStatus: 'excluded' },
      { id: 'foreign', term: 'copper peptides', market: 'MX' },
      { id: 'distinct', term: 'copper tripeptide 1', siteCollection: { status: 'queued' } },
    ]) original.set(value.id, await h.add(value, value.indexed !== false));
    const input = { collection: 'keywords', market: 'US', review: 'selected' };
    const before = await h.reads.list(input);
    assert.equal(before.total, 2);
    assert.equal(before.marketSummary.completed, 1);
    assert.equal(before.marketSummary.active, 1);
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
    assert.equal(after.marketSummary.completed, 0);
    assert.equal(after.marketSummary.active, 1);
    assert.equal(after.revisions.published, before.revisions.published);
    assert.notEqual(after.revisions.keywords, before.revisions.keywords);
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
    assert.match(h.calls[0], /SELECT natural_key,data FROM research_keywords r/);
    assert.equal(h.calls[1], 'BEGIN');
    assert.ok(h.calls.findIndex((call) => call.includes('workspace_documents WHERE name=$1 FOR UPDATE')) < h.calls.findIndex((call) => call.includes('research_keywords WHERE natural_key IN')));
    assert.deepEqual(h.calls.slice(-2), ['COMMIT', 'release']);
    assert.equal(h.calls.filter((call) => call.includes('research_keywords WHERE natural_key IN') && call.endsWith('FOR UPDATE')).length, 1);
    assert.equal(h.calls.some((call) => call.includes("='selected' AND") && call.includes('FOR UPDATE')), false);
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

test('selecting ten pending keywords immediately changes 13 to 23 with unchanged published revision and scoped filters', async () => {
  const h = await fixture();
  try {
    for (let i = 0; i < 23; i++)
      await h.add({ id: `word-${i}`, term: `synthetic ingredient ${i}`, reviewStatus: i < 13 ? 'selected' : 'pending' });
    await h.add({ id: 'foreign', term: 'synthetic ingredient 13', market: 'MX' });
    const input = { collection: 'keywords', market: 'US', review: 'selected', pageSize: 100 };
    const before = await h.reads.list(input);
    assert.equal(before.total, 13);
    const result = await h.patch(Array.from({ length: 10 }, (_, i) => ({ id: `word-${13 + i}`, patch: { reviewStatus: 'selected' } })));
    assert.equal(result.savedIds.length, 10);
    assert.equal(result.reviewUpdates.length, 10);
    const after = await h.reads.list(input);
    assert.equal(after.total, 23);
    assert.equal(after.marketSummary.selected, 23);
    assert.equal(after.revisions.published, before.revisions.published);
    assert.notEqual(after.revisions.keywords, before.revisions.keywords);
    for (let i = 13; i < 23; i++) {
      assert.equal((await h.raw(`word-${i}`)).reviewStatus, 'selected');
      assert.equal(after.rows.find((row) => row.id === `word-${i}`).reviewStatus, 'selected');
    }
    const filtered = await h.reads.list({ ...input, search: 'ingredient 22' });
    assert.equal(filtered.total, 1);
    assert.equal(filtered.marketSummary.selected, 23);
    assert.equal((await h.reads.list({ ...input, market: 'MX' })).total, 1);
    assert.equal((await h.reads.list({ ...input, market: 'ALL' })).total, 24);
    await h.patch([{ id: 'word-22', patch: { reviewStatus: 'pending' } }]);
    assert.equal((await h.reads.list(input)).total, 22);
    assert.equal((await h.reads.list(input)).marketSummary.selected, 22);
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
    assert.deepEqual(h.calls.slice(-2), ['ROLLBACK', 'release']);
    assert.equal((await h.reads.list({ collection: 'keywords', market: 'US', review: 'selected' })).total, 1);
  } finally { await h.db.close(); }
});

test('an index batch computed from an old source snapshot retains a later saved review state', async () => {
  const h = await fixture();
  try {
    await h.add({ id: 'a', term: 'copper peptide' });
    // The indexer already read the old selected source before the save began.
    const old = await h.raw('a');
    const stale = { collection: 'keywords', sourceKey: 'a', projection: projectRecord('keywords', old) };
    await h.patch([{ id: 'a', patch: { reviewStatus: 'pending' } }]);
    assert.equal(stale.projection.data.reviewStatus, 'selected');
    await h.connection.query('BEGIN');
    const reviewed = await reconcileKeywordReviews(h.connection, [stale]);
    assert.equal(reviewed[0].projection.data.reviewStatus, 'pending');
    assert.equal(reviewed[0].projection.columns[5], 'pending');
    await h.connection.query("UPDATE workspace_read_rows SET review_status=$1::text,payload=$2 WHERE id='a'", [reviewed[0].projection.columns[5], reviewed[0].projection.data]);
    await h.connection.query('COMMIT');
    assert.equal((await h.raw('a')).reviewStatus, 'pending');
    assert.equal((await h.reads.list({ collection: 'keywords', market: 'US', review: 'selected' })).total, 0);
    assert.equal((await h.query("SELECT payload->>'reviewStatus' AS status FROM workspace_read_rows WHERE id='a'")).rows[0].status, 'pending');
  } finally { await h.db.close(); }
});

test('reconciliation locks one ordered PK batch, discards deleted sources and never queries unrelated business rows', async () => {
  const calls = [];
  const connection = {
    async query(statement, values) {
      calls.push({ statement, values });
      return { rows: [{ natural_key: 'a', data: { id: 'a', reviewStatus: 'excluded' } }] };
    },
  };
  const entries = [
    { collection: 'keywords', sourceKey: 'z', projection: { data: { id: 'deleted' }, columns: [] } },
    { collection: 'products', sourceKey: 'business:products:p', projection: {} },
    { collection: 'keywords', sourceKey: 'a', projection: { data: { id: 'a', reviewStatus: 'selected' }, columns: [] } },
  ];
  const result = await reconcileKeywordReviews(connection, entries);
  assert.equal(calls.length, 1);
  assert.match(calls[0].statement, /WHERE natural_key IN \(\$1,\$2\) ORDER BY natural_key FOR UPDATE$/);
  assert.deepEqual(calls[0].values, ['a', 'z']);
  assert.deepEqual(result.map((entry) => entry.sourceKey), ['business:products:p', 'a']);
  assert.equal(result[1].projection.data.reviewStatus, 'excluded');
  await reconcileKeywordReviews(connection, [entries[1]]);
  assert.equal(calls.length, 1);
});

test('MySQL save succeeds while the global index lock is unavailable and keeps JSON bindings safe', async () => {
  const statements = [];
  let globalLockAttempts = 0;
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
    lock: async () => { globalLockAttempts += 1; return false; }, unlock: async () => assert.fail('global unlock'),
  });
  await patch([{ id: 'a', patch: { reviewStatus: 'pending' } }]);
  assert.equal(globalLockAttempts, 0, 'an unavailable index lock cannot block or reject the save');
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
  assert.equal(statements.findIndex(({ statement }) => statement === 'BEGIN'), 1, 'initial ID read runs before the transaction');
  assert.equal(statements.filter(({ statement }) => statement.includes('FOR UPDATE') && statement.includes('research_keywords')).length, 1);
  assert.equal(statements.some(({ statement }) => statement.includes("='selected' AND") && statement.includes('FOR UPDATE')), false);
  assert.equal(statements.some(({ statement }) => statement.includes("collection='published'")), false);
  assert.match(statements.find(({ statement }) => statement.startsWith('INSERT INTO workspace_documents')).statement, /ON DUPLICATE KEY UPDATE name=name/);
});
