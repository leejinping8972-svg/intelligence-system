import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import test from 'node:test';

import { PGlite } from '@electric-sql/pglite';

test('manual watch replaces a cancelled daily task once, preserves its journal, and never overlaps or replays pending requests', async () => {
  process.env.DATABASE_CONFIG_FILE = resolve('.artifacts/watch-cancelled-test-no-config.json');
  process.env.DATABASE_URL = 'postgres://synthetic:synthetic@127.0.0.1:1/synthetic';
  const { pool, putDocument } = await import('./database.mjs');
  const { migrate } = await import('./store.mjs');
  const { productWatchAction, tickProductWatch } = await import('./product-watch-store.mjs');
  const { discoveryDay } = await import('./discovery-monitor-domain.mjs');
  const db = new PGlite();
  const original = { query: pool.query, connect: pool.connect, fetch: globalThis.fetch };
  globalThis.fetch = async () => assert.fail('Submitting a task must not call a provider');
  pool.query = async (statement, params = []) => {
    if (statement.startsWith('SELECT pg_try_advisory_lock')) return { rows: [{ locked: true }] };
    if (statement.startsWith('SELECT pg_advisory_unlock')) return { rows: [] };
    if (!params.length && statement.split(';').filter((part) => part.trim()).length > 1)
      return (await db.exec(statement)).at(-1);
    return db.query(
      statement,
      params.map((value) =>
        value && typeof value === 'object' && !(value instanceof Date)
          ? JSON.stringify(value)
          : value,
      ),
    );
  };
  pool.connect = async () => ({ query: (...args) => pool.query(...args), release() {} });
  const run = (market = 'US') =>
    productWatchAction(
      { action: 'server_product_watch_run', market },
      { id: 'synthetic-admin', role: 'admin' },
    );
  const row = async (id) =>
    (await pool.query('SELECT * FROM research_jobs WHERE id=$1', [id])).rows[0];
  const config = async () =>
    (
      await pool.query('SELECT value FROM workspace_documents WHERE name=$1', [
        'product-watch:config:US',
      ])
    ).rows[0].value;
  try {
    await migrate();
    await putDocument(
      'workspace_documents',
      'product-watch:config:US',
      { market: 'US', enabled: true, time: '00:00', monthlyHistory: true },
      false,
    );
    const first = await run();
    assert.equal(first.created, true);
    assert.equal(first.status, 'queued');
    const duplicate = await run();
    assert.equal(duplicate.jobId, first.jobId);
    assert.equal(duplicate.created, false);
    await pool.query("UPDATE research_jobs SET status='running' WHERE id=$1", [first.jobId]);
    assert.equal((await run()).status, 'running');
    await pool.query("UPDATE research_jobs SET status='cancelled',cancelled=true WHERE id=$1", [
      first.jobId,
    ]);
    await pool.query(
      'INSERT INTO research_requests(job_id,step,status,paid_allowance,response) VALUES($1,$2,$3,$4,$5)',
      [
        first.jobId,
        'watch:detail:p',
        'failed',
        1,
        { requestUsage: { startedAt: '2026-11-25T01:00:00Z' }, error: 'quota exhausted' },
      ],
    );
    const cancelled = await row(first.jobId);
    const journal = (
      await pool.query('SELECT * FROM research_requests WHERE job_id=$1', [first.jobId])
    ).rows;
    const replacement = await run();
    assert.notEqual(replacement.jobId, first.jobId);
    assert.equal(replacement.created, true);
    assert.equal(replacement.replacesJobId, first.jobId);
    assert.equal((await row(replacement.jobId)).input.day, discoveryDay(Date.now()));
    assert.deepEqual(await row(first.jobId), cancelled);
    assert.deepEqual(
      (await pool.query('SELECT * FROM research_requests WHERE job_id=$1', [first.jobId])).rows,
      journal,
    );
    assert.equal((await run()).jobId, replacement.jobId);
    assert.equal((await config()).lastJobId, replacement.jobId);
    // Lost response/config save must still discover the deterministic successor.
    await putDocument(
      'workspace_documents',
      'product-watch:config:US',
      { ...(await config()), lastJobId: first.jobId },
      false,
    );
    assert.equal((await run()).jobId, replacement.jobId);
    await pool.query("UPDATE research_jobs SET status='completed' WHERE id=$1", [
      replacement.jobId,
    ]);
    assert.equal((await run()).created, false);
    await tickProductWatch(Date.now());
    assert.equal((await config()).lastJobId, replacement.jobId);
    assert.equal((await pool.query('SELECT id FROM research_jobs')).rows.length, 2);
    await pool.query("UPDATE research_jobs SET status='cancelled',cancelled=true WHERE id=$1", [
      replacement.jobId,
    ]);
    await pool.query(
      'INSERT INTO research_requests(job_id,step,status,paid_allowance,response) VALUES($1,$2,$3,$4,$5)',
      [
        replacement.jobId,
        'watch:detail:p',
        'started',
        1,
        { requestUsage: { startedAt: '2026-11-25T02:00:00Z' } },
      ],
    );
    await assert.rejects(run(), /请求结果待确认/);
    assert.equal((await pool.query('SELECT id FROM research_jobs')).rows.length, 2);
    await pool.query("UPDATE research_requests SET status='failed' WHERE job_id=$1", [
      replacement.jobId,
    ]);
    const third = await run();
    assert.equal(third.created, true);
    assert.equal(third.replacesJobId, replacement.jobId);
    assert.equal((await run()).jobId, third.jobId);
    const active = randomUUID();
    await pool.query(
      "INSERT INTO research_jobs(id,request_id,input,checkpoint,status) VALUES($1,$2,$3,$4,'running')",
      [active, randomUUID(), { kind: 'product_watch', market: 'MX', day: '2026-11-24' }, {}],
    );
    await assert.rejects(run('MX'), /未创建重叠任务/);
    // Automatic scheduling never replaces a cancelled daily task on its own.
    await putDocument(
      'workspace_documents',
      'product-watch:config:VN',
      { market: 'VN', enabled: true, time: '00:00' },
      false,
    );
    const vn = await run('VN');
    await pool.query("UPDATE research_jobs SET status='cancelled',cancelled=true WHERE id=$1", [
      vn.jobId,
    ]);
    const beforeSchedule = (await pool.query('SELECT id FROM research_jobs')).rows.length;
    await tickProductWatch(Date.now());
    assert.equal((await pool.query('SELECT id FROM research_jobs')).rows.length, beforeSchedule);
    await assert.rejects(
      productWatchAction(
        { action: 'server_product_watch_run', market: 'US' },
        { role: 'researcher' },
      ),
    );
  } finally {
    pool.query = original.query;
    pool.connect = original.connect;
    globalThis.fetch = original.fetch;
    await pool.end();
    await db.close();
  }
});
