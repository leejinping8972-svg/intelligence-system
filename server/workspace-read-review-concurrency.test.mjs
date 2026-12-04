import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createWorkspaceReads } from './workspace-reads.mjs';
import { migrateWorkspaceReads } from './workspace-read-schema.mjs';
import { createKeywordReviewPatches } from './keyword-review-patches.mjs';

async function fixture() {
  const db = new PGlite();
  const log = [];
  let sourceLocked = false;
  let publishedLocked = false;
  let overviewHook;
  let staleSource;
  const pool = {
    async query(statement, values = []) {
      log.push(statement);
      if (['COMMIT', 'ROLLBACK'].includes(statement)) { sourceLocked = false; publishedLocked = false; }
      if (statement.startsWith('UPDATE workspace_read_versions') && statement.includes("collection='published'")) publishedLocked = true;
      if (statement.includes('FROM research_keywords WHERE natural_key IN') && statement.endsWith('FOR UPDATE')) sourceLocked = true;
      if (statement.startsWith('SELECT collection,market,review_status')) {
        assert.equal(sourceLocked, false, 'slow overview must not retain source locks');
        assert.equal(publishedLocked, false, 'slow overview must not retain published-version locks');
        if (overviewHook) await overviewHook();
      }
      const result = await db.query(statement, values.map((value) => value && typeof value === 'object' ? JSON.stringify(value) : value));
      if (staleSource && statement.startsWith('SELECT natural_key AS source_key,data AS data'))
        return { ...result, rows: result.rows.map((row) => row.source_key === staleSource.id ? { ...row, data: staleSource } : row) };
      return result;
    },
    async connect() { return { query: (...args) => pool.query(...args), release() {} }; },
  };
  await db.exec(`CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL,revision integer DEFAULT 1);
    CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz DEFAULT now());
    CREATE TABLE research_jobs(id text PRIMARY KEY,status text,cancelled boolean DEFAULT false);`);
  await migrateWorkspaceReads(pool, 'postgres');
  const putDocument = async (_table, name, value, _importOnly, connection = pool) => connection.query(
    'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=EXCLUDED.value,revision=workspace_documents.revision+1', [name, value],
  );
  const reads = createWorkspaceReads({ pool, sql: (pg) => pg, lock: async () => true, unlock: async () => {}, putDocument, isWorkspaceSyncKey: () => true, loadPublic: async () => ({ collector: null, free: null }) });
  await reads.refresh();
  const add = async (id) => {
    const record = { id, term: `synthetic peptide ${id}`, market: 'US', reviewStatus: 'selected', source: 'synthetic', dataNature: 'collected', series: [], productIds: [], siteIds: [] };
    await pool.query('INSERT INTO research_keywords(natural_key,data) VALUES($1,$2)', [id, record]);
    return record;
  };
  return {
    db, pool, log, reads, add, putDocument,
    patch: createKeywordReviewPatches({ pool, sql: (pg) => pg }),
    hookOverview(value) { overviewHook = value; },
    stale(value) { staleSource = value; },
    async document(name) { return (await pool.query('SELECT value FROM workspace_documents WHERE name=$1', [name])).rows[0]?.value; },
  };
}

test('real index refresh reconciles an old source snapshot and commits source locks before slow summaries; failed summary retries', async () => {
  const h = await fixture();
  try {
    const original = await h.add('a');
    await h.patch([{ id: 'a', patch: { reviewStatus: 'pending' } }]);
    h.stale(original);
    let fail = true;
    h.hookOverview(async () => { if (fail) throw new Error('synthetic slow-summary failure'); });
    await h.reads.refresh();
    assert.equal((await h.reads.list({ collection: 'keywords', market: 'US', review: 'selected' })).total, 0);
    const projection = (await h.pool.query("SELECT review_status,payload FROM workspace_read_rows WHERE id='a'")).rows[0];
    assert.equal(projection.review_status, 'pending');
    assert.equal(projection.payload.reviewStatus, 'pending');
    assert.ok(await h.document('read:overview-dirty'), 'committed retry marker survives derived rollback');
    assert.equal((await h.reads.status()).indexing, false, 'projection queue commits independently of failed summaries');
    fail = false;
    await h.reads.refresh();
    assert.equal(await h.document('read:overview-dirty'), undefined);
    assert.equal((await h.reads.overview({ market: 'US' })).snapshot.keywords.total, 1);
    assert.equal((await h.reads.status()).indexingProgress.phase, 'idle');
    assert.equal((await h.reads.status()).error, '');
  } finally { await h.db.close(); }
});

test('hourly calibration waits for the current dirty pass while incompatible model versions still seed immediately', async () => {
  const h = await fixture();
  try {
    const marker = await h.document('read:model-version');
    const expired = { ...marker, at: Date.now() - 3_600_001 };
    await h.putDocument('workspace_documents', 'read:model-version', expired);
    await h.add('a');
    h.log.length = 0;
    await h.reads.refresh();
    assert.equal(h.log.some((query) => query.startsWith('INSERT INTO workspace_read_dirty')), false);
    assert.equal((await h.document('read:model-version')).at, expired.at);
    assert.equal((await h.reads.status()).indexingProgress.seedDeferred, true);
    await h.reads.refresh();
    assert.ok((await h.document('read:model-version')).at > expired.at, 'once the pass drains, calibration is not indefinitely postponed');
    await h.putDocument('workspace_documents', 'read:model-version', { ...marker, version: 'incompatible-model' });
    await h.add('b');
    h.log.length = 0;
    await h.reads.refresh();
    assert.equal(h.log.filter((query) => query.startsWith('INSERT INTO workspace_read_dirty')).length, 2);
    assert.equal((await h.document('read:model-version')).version, marker.version);
  } finally { await h.db.close(); }
});

test('a continuously nonempty dirty queue publishes overview progress at most every 30 seconds without rebuilding advertisers', async () => {
  let now = Date.parse('2026-12-04T10:00:00Z');
  const clock = mock.method(Date, 'now', () => now);
  const h = await fixture();
  try {
    for (let i = 0; i < 303; i++) await h.add(`progress-${String(i).padStart(3, '0')}`);
    await h.putDocument('workspace_documents', 'read:advertiser-dirty', { dirty: true });
    now += 31_000;
    h.log.length = 0;
    assert.equal(await h.reads.refresh(), true);
    assert.equal((await h.reads.overview({ market: 'US' })).snapshot.keywords.total, 100);
    assert.equal((await h.reads.status()).indexing, true);
    assert.ok(await h.document('read:advertiser-dirty'));
    assert.ok(await h.document('read:overview-dirty'));
    assert.equal(h.log.some((query) => query.includes("DELETE FROM workspace_read_rows WHERE collection='advertisers'")), false);
    now += 1000;
    h.log.length = 0;
    assert.equal(await h.reads.refresh(), true);
    assert.equal((await h.reads.overview({ market: 'US' })).snapshot.keywords.total, 100, 'a second batch within 30 seconds does not repeat the aggregate');
    assert.equal(h.log.some((query) => query.startsWith('SELECT collection,market,review_status')), false);
    now += 30_000;
    h.log.length = 0;
    assert.equal(await h.reads.refresh(), true);
    assert.equal((await h.reads.overview({ market: 'US' })).snapshot.keywords.total, 300);
    assert.ok(await h.document('read:advertiser-dirty'), 'partial progress leaves full advertiser work pending');
    assert.ok(await h.document('read:overview-dirty'));
    assert.equal(h.log.some((query) => query.includes("DELETE FROM workspace_read_rows WHERE collection='advertisers'")), false);
  } finally { clock.mock.restore(); await h.db.close(); }
});
