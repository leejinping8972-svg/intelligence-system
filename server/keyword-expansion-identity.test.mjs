import assert from 'node:assert/strict';
import test from 'node:test';

import { PGlite } from '@electric-sql/pglite';

import { validateJob } from './domain.mjs';
import { expansionKeywordId } from './keyword-expansion-identity.mjs';
import { createKeywordSaver } from './keyword-store.mjs';
import { runJob } from './runner.mjs';

async function fixture(prepare) {
  const db = new PGlite();
  await db.exec(`CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL);
    CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz DEFAULT now());`);
  // PGlite exposes one connection. Serialize leases so outside reads cannot
  // accidentally participate in another writer's open transaction.
  let available = Promise.resolve();
  const execute = (statement, values = []) => db.query(statement, values.map((value) => value && typeof value === 'object' ? JSON.stringify(value) : value));
  const pool = {
    async connect() {
      const previous = available;
      let release;
      available = new Promise((resolve) => { release = resolve; });
      await previous;
      return { query: execute, release };
    },
    async query(...args) {
      const connection = await pool.connect();
      try { return await connection.query(...args); }
      finally { connection.release(); }
    },
  };
  const save = createKeywordSaver({ pool, sql: (pg) => pg, prepare });
  return { db, pool, save };
}

test('equivalent concurrent expansions from different jobs keep only the first affiliation across markets', async () => {
  let releasePreparation;
  const prepared = new Promise((resolve) => { releasePreparation = resolve; });
  let arrivals = 0;
  const f = await fixture(async (record) => {
    if (++arrivals === 2) releasePreparation();
    await prepared;
    return record;
  });
  try {
    const values = [
      { term: 'CREATINE--GUMMIES', market: 'US', batch: 'Task A', job: 'job-a' },
      { term: 'creatine gummy', market: 'VN', batch: 'Task B', job: 'job-b' },
    ];
    const results = await Promise.all(values.map(({ job, ...record }) => f.save({ ...record, id: expansionKeywordId(job, record.market, record.term) }, false, undefined, { skipExisting: true, expansionJobId: job })));
    assert.equal(results.filter((result) => result.skippedExisting).length, 1);
    const saved = (await f.pool.query('SELECT data FROM research_keywords')).rows.map((row) => row.data);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].batch, results.find((result) => !result.skippedExisting).batch);
  } finally { await f.db.close(); }
});

test('one expansion owns distinct market rows and reuses the first spelling within a market', async () => {
  const f = await fixture();
  const job = 'same-job';
  const save = (term, market) => f.save({ term, market, batch: 'Target', id: expansionKeywordId(job, market, term) }, false, undefined, { skipExisting: true, expansionJobId: job });
  try {
    const first = await save('copper peptides', 'US');
    const second = await save('copper peptide', 'VN');
    const replay = await save('COPPER--PEPTIDE', 'US');
    assert.equal(replay.id, first.id);
    assert.equal(replay.term, 'copper peptides');
    assert.notEqual(second.id, first.id);
    assert.equal((await f.pool.query('SELECT count(*)::integer AS count FROM research_keywords')).rows[0].count, 2);
  } finally { await f.db.close(); }
});

test('restart from a checkpoint before saved rows recovers its own results and reuses saved source responses', async () => {
  const f = await fixture();
  const job = {
    id: 'recover-job',
    input: { ...validateJob({ batch: 'Target', seeds: ['new seed'], markets: ['US', 'VN'], sources: ['google_autocomplete'], limit: 0 }), filterExistingKeywords: true },
    checkpoint: {}, status: 'running',
  };
  let staleCheckpoint;
  let sourceCalls = 0;
  const responses = new Map();
  const io = {
    loadExistingKeywords: async () => (await f.pool.query('SELECT data FROM research_keywords')).rows.map((row) => row.data),
    collect: async (_job, step) => {
      if (!responses.has(step)) {
        sourceCalls++;
        responses.set(step, { generatedAt: '2026-12-03T00:00:00Z', suggestions: [{ items: [{ term: 'copper peptides', source: 'synthetic' }, { term: 'copper peptide', source: 'synthetic alias' }], sources: [{ source: 'synthetic', status: 'ok', count: 2 }] }] });
      }
      return responses.get(step);
    },
    saveKeyword: f.save,
    saveCheckpoint: async (current, checkpoint, status) => {
      staleCheckpoint ||= structuredClone(checkpoint);
      current.checkpoint = structuredClone(checkpoint);
      if (status) current.status = status;
    },
    patchCollection: async () => {}, checkCancelled: async () => {}, usage: async () => ({ confirmed: 0, reserved: 0 }),
    now: () => Date.parse('2026-12-03T01:00:00Z'),
  };
  try {
    await runJob(job, io);
    const firstIds = job.checkpoint.keywords.map((record) => record.id).sort();
    assert.equal(firstIds.length, 4);
    assert.equal(sourceCalls, 2);
    // The persisted source responses and rows survive a crash; the checkpoint
    // can still be the one saved before initialization/result writes.
    const resumed = { ...job, checkpoint: staleCheckpoint, status: 'running' };
    await runJob(resumed, io);
    assert.deepEqual(resumed.checkpoint.keywords.map((record) => record.id).sort(), firstIds);
    assert.equal((await f.pool.query('SELECT count(*)::integer AS count FROM research_keywords')).rows[0].count, 4);
    assert.equal(sourceCalls, 2, 'no new source call when reprocessing saved responses');
    assert.ok(resumed.checkpoint.keywords.every((record) => record.batch === 'Target'));
  } finally { await f.db.close(); }
});
