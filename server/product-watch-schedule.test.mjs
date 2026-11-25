import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';

import { PGlite } from '@electric-sql/pglite';

test('product watch schedule changes use one daily slot per saved plan, with legacy and request safety', async (t) => {
  process.env.DATABASE_CONFIG_FILE = resolve(
    '.artifacts/watch-schedule-no-config.json',
  );
  process.env.DATABASE_URL =
    'postgres://synthetic:synthetic@127.0.0.1:1/synthetic';
  const { pool, putDocument } = await import('./database.mjs');
  const { migrate } = await import('./store.mjs');
  const { productWatchAction, tickProductWatch, runProductWatch } =
    await import('./product-watch-store.mjs');
  const { stableId } = await import('./discovery-monitor-domain.mjs');
  const db = new PGlite();
  const original = {
    query: pool.query,
    connect: pool.connect,
    fetch: globalThis.fetch,
    now: Date.now,
  };
  let now;
  const at = (time) => {
    now = Date.parse(`2026-11-25T${time}+08:00`);
  };
  Date.now = () => now;
  globalThis.fetch = async () =>
    assert.fail('Schedule tests must not call any provider');
  pool.query = async (statement, params = []) => {
    if (statement.startsWith('SELECT pg_try_advisory_lock'))
      return { rows: [{ locked: true }] };
    if (statement.startsWith('SELECT pg_advisory_unlock')) return { rows: [] };
    if (
      !params.length &&
      statement.split(';').filter((part) => part.trim()).length > 1
    )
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
  pool.connect = async () => ({
    query: (...args) => pool.query(...args),
    release() {},
  });
  const action = (name, input = {}) =>
    productWatchAction(
      { action: `server_product_watch_${name}`, market: 'US', ...input },
      { id: 'synthetic-admin', role: 'admin' },
    );
  const readConfig = async (market = 'US') =>
    (await action('config', { market })).config;
  const writeConfig = (value, market = 'US') =>
    putDocument(
      'workspace_documents',
      `product-watch:config:${market}`,
      { market, ...value },
      false,
    );
  const save = async (time, enabled = true, extra = {}) =>
    (await action('save', { time, enabled, ...extra })).config;
  const jobs = async () =>
    (await pool.query('SELECT * FROM research_jobs ORDER BY created_at,id'))
      .rows;
  const end = (id, status = 'completed') =>
    pool.query('UPDATE research_jobs SET status=$2,cancelled=$3 WHERE id=$1', [
      id,
      status,
      status === 'cancelled',
    ]);
  const reset = async () => {
    await db.exec(
      'DELETE FROM research_requests; DELETE FROM research_jobs; DELETE FROM workspace_documents;',
    );
    at('00:30:00');
  };
  const oldDailyTask = async (status = 'cancelled') => {
    await writeConfig({
      enabled: true,
      time: '01:00',
      updatedAt: new Date(now).toISOString(),
    });
    at('01:00:00');
    await tickProductWatch(now);
    const old = (await jobs())[0];
    await end(old.id, status);
    return old;
  };

  try {
    at('00:30:00');
    await migrate();
    for (const status of ['cancelled', 'completed']) {
      await t.test(
        `changing time after an old ${status} task runs once at the new time`,
        async () => {
          await reset();
          const old = await oldDailyTask(status);
          const oldBefore = (await jobs())[0];
          at('15:36:40');
          const saved = await save('15:40');
          assert.ok(saved.scheduleRevision);
          assert.equal(saved.lastScheduledDay, '2026-11-25');
          at('15:39:59');
          await tickProductWatch(now);
          assert.equal((await jobs()).length, 1);
          at('15:40:00');
          await tickProductWatch(now);
          const next = (await jobs()).find((job) => job.id !== old.id);
          assert.ok(next);
          assert.equal(next.input.scheduleRevision, saved.scheduleRevision);
          assert.equal(next.input.scheduleTime, '15:40');
          assert.equal(next.input.day, '2026-11-25');
          assert.deepEqual(
            (await jobs()).find((job) => job.id === old.id),
            oldBefore,
          );
          await end(next.id);
          await tickProductWatch(now);
          // Simulate lost configuration write / process restart after INSERT.
          await writeConfig(saved);
          await tickProductWatch(now);
          assert.equal((await jobs()).length, 2);
          at('15:45:00');
          const unchanged = await save('15:40', true, {
            scheduleRevision: 'untrusted-client-revision',
            lastScheduledDay: '',
          });
          assert.equal(unchanged.scheduleRevision, saved.scheduleRevision);
          assert.equal(unchanged.scheduleChangedAt, saved.scheduleChangedAt);
          await tickProductWatch(now);
          assert.equal((await jobs()).length, 2);
          assert.equal((await readConfig()).lastJobId, next.id);
        },
      );
    }

    await t.test(
      'manual execution before the due time satisfies that plan and repeated saves do not re-arm it',
      async () => {
        await reset();
        const saved = await save('15:40');
        at('15:00:00');
        const manual = await action('run');
        await end(manual.jobId);
        at('15:40:00');
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 1);
        assert.equal((await readConfig()).lastJobId, manual.jobId);
        assert.equal(
          (await save('15:40')).scheduleRevision,
          saved.scheduleRevision,
        );
        assert.equal((await action('run')).created, false);
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 1);
      },
    );

    await t.test(
      'an active previous plan delays the new slot, which runs after completion',
      async () => {
        await reset();
        const old = await oldDailyTask('running');
        at('15:36:40');
        await save('15:40');
        at('15:40:00');
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 1);
        assert.match((await readConfig()).scheduleError, /尚未完成/);
        await end(old.id);
        at('15:41:00');
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 2);
        assert.equal((await readConfig()).scheduleError, '');
      },
    );

    await t.test(
      'an unchanged cancelled slot is never automatically replaced; manual successor stays idempotent',
      async () => {
        await reset();
        await save('01:00');
        at('01:00:00');
        await tickProductWatch(now);
        const old = (await jobs())[0];
        await end(old.id, 'cancelled');
        await save('01:00');
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 1);
        const next = await action('run');
        assert.equal(next.replacesJobId, old.id);
        assert.equal((await action('run')).jobId, next.jobId);
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 2);
      },
    );

    await t.test(
      'unknown requests block creation across revisions without preventing another market scheduling',
      async () => {
        await reset();
        const old = await oldDailyTask();
        await pool.query(
          'INSERT INTO research_requests(job_id,step,status,paid_allowance,response) VALUES($1,$2,$3,$4,$5)',
          [old.id, 'watch:detail:unknown', 'started', 1, { synthetic: true }],
        );
        const journal = (await pool.query('SELECT * FROM research_requests'))
          .rows;
        at('15:36:40');
        await save('15:40');
        await save('15:40', true, { market: 'VN' });
        at('15:40:00');
        await tickProductWatch(now);
        assert.match((await readConfig()).scheduleError, /请求结果待确认/);
        assert.equal(
          (await jobs()).filter((job) => job.input.market === 'US').length,
          1,
        );
        assert.equal(
          (await jobs()).filter((job) => job.input.market === 'VN').length,
          1,
        );
        await assert.rejects(action('run'), /请求结果待确认/);
        assert.deepEqual(
          (await pool.query('SELECT * FROM research_requests')).rows,
          journal,
        );
        await pool.query(
          "UPDATE research_requests SET status='failed' WHERE job_id=$1",
          [old.id],
        );
        await tickProductWatch(now);
        assert.equal(
          (await jobs()).filter((job) => job.input.market === 'US').length,
          2,
        );
        assert.equal((await readConfig()).scheduleError, '');
      },
    );

    await t.test(
      'the reported legacy cancellation and pre-due time change recover exactly once',
      async () => {
        await reset();
        const old = await oldDailyTask();
        const legacy = {
          ...(await readConfig()),
          time: '15:40',
          updatedAt: '2026-11-25T07:36:40.463Z',
        };
        await writeConfig(legacy);
        at('15:39:59');
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 1);
        at('15:40:00');
        await tickProductWatch(now);
        const next = (await jobs()).find((job) => job.id !== old.id);
        assert.ok(next.input.scheduleRevision);
        await end(next.id);
        // Recovery identity is stable even if its config write was lost.
        await writeConfig(legacy);
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 2);
        assert.equal((await readConfig()).lastJobId, next.id);
      },
    );

    await t.test(
      'manual legacy recovery before the new time shares the later scheduled slot',
      async () => {
        await reset();
        await oldDailyTask();
        await writeConfig({
          ...(await readConfig()),
          time: '15:40',
          updatedAt: '2026-11-25T07:36:40.463Z',
        });
        at('15:37:00');
        const next = await action('run');
        assert.equal(next.created, true);
        await end(next.jobId);
        at('15:40:00');
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 2);
        assert.equal((await readConfig()).lastJobId, next.jobId);
      },
    );

    await t.test(
      'no-op legacy saves freeze the original timestamp and cannot fabricate a new round',
      async () => {
        await reset();
        await oldDailyTask();
        const originalConfig = await readConfig();
        at('15:36:00');
        const saved = await save('01:00');
        assert.equal(saved.scheduleRevision, undefined);
        assert.equal(saved.scheduleChangedAt, originalConfig.updatedAt);
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 1);
        // A genuine pre-due legacy change survives a later no-op save.
        await writeConfig({
          ...originalConfig,
          time: '15:40',
          updatedAt: '2026-11-25T07:36:40.463Z',
        });
        at('16:00:00');
        assert.equal(
          (await save('15:40')).scheduleChangedAt,
          '2026-11-25T07:36:40.463Z',
        );
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 2);
      },
    );

    await t.test(
      'legacy recovery is bounded to a same-day cancelled task and a change saved before due',
      async () => {
        for (const sample of [
          { status: 'completed', updatedAt: '2026-11-25T07:36:00Z' },
          { status: 'cancelled', updatedAt: '2026-11-25T07:41:00Z' },
          { status: 'cancelled', updatedAt: '2026-11-24T16:30:00Z' },
          { status: 'cancelled', updatedAt: '2026-11-24T15:59:00Z' },
        ]) {
          await reset();
          await oldDailyTask(sample.status);
          await writeConfig({
            ...(await readConfig()),
            time: '15:40',
            updatedAt: sample.updatedAt,
          });
          at('16:00:00');
          await tickProductWatch(now);
          assert.equal((await jobs()).length, 1, JSON.stringify(sample));
          assert.equal((await readConfig()).scheduleRevision, undefined);
        }
      },
    );

    await t.test(
      'disabling prevents scheduling and re-enabling arms one new slot',
      async () => {
        await reset();
        const first = await save('01:00');
        at('01:00:00');
        await tickProductWatch(now);
        await end((await jobs())[0].id);
        at('02:00:00');
        await save('01:00', false);
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 1);
        const enabled = await save('01:00');
        assert.notEqual(enabled.scheduleRevision, first.scheduleRevision);
        await tickProductWatch(now);
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 2);
      },
    );

    await t.test(
      'Beijing midnight and the next day use the correct date without backfilling old days',
      async () => {
        await reset();
        await save('00:00');
        now = Date.parse('2026-11-25T15:59:59Z');
        await tickProductWatch(now);
        const first = (await jobs())[0];
        assert.equal(first.input.day, '2026-11-25');
        await end(first.id);
        now = Date.parse('2026-11-25T16:00:00Z');
        await tickProductWatch(now);
        const next = (await jobs()).find((job) => job.id !== first.id);
        assert.equal(next.input.day, '2026-11-26');
        await tickProductWatch(now);
        assert.equal((await jobs()).length, 2);
        await end(next.id);
        now = Date.parse('2026-11-28T16:00:00Z');
        await tickProductWatch(now);
        assert.deepEqual((await jobs()).map((job) => job.input.day).sort(), [
          '2026-11-25',
          '2026-11-26',
          '2026-11-29',
        ]);
      },
    );

    await t.test(
      'a new plan retries failed observations but reuses successes and preserves the old journal',
      async () => {
        await reset();
        const old = await oldDailyTask();
        const product = {
          id: 'US-schedule-synthetic',
          market: 'US',
          sourcePlatform: 'Temu',
          sourceProvider: 'Sorftime',
          sourceProductId: 'SYNTHETIC',
          title: 'Synthetic product',
          price: 10,
          currency: 'USD',
          collectionFields: ['title', 'price'],
          newProductClassifications: [{ type: 'regular_new' }],
        };
        const observed = { ...product, id: 'US-schedule-success' };
        for (const p of [product, observed])
          await putDocument(
            'workspace_documents',
            `business:products:${p.id}`,
            p,
            false,
          );
        const observationKey = (id) =>
          `product-watch:observation:${stableId(id)}:2026-11-25`;
        await putDocument(
          'workspace_documents',
          observationKey(product.id),
          {
            productId: product.id,
            status: 'failed',
            reason: 'synthetic quota failure',
            day: '2026-11-25',
          },
          false,
        );
        const successful = {
          productId: observed.id,
          status: 'completed',
          at: '2026-11-24T17:00:00Z',
          day: '2026-11-25',
          price: 10,
        };
        await putDocument(
          'workspace_documents',
          observationKey(observed.id),
          successful,
          false,
        );
        await pool.query(
          'INSERT INTO research_requests(job_id,step,status,paid_allowance,response) VALUES($1,$2,$3,$4,$5)',
          [
            old.id,
            'watch:detail:failed',
            'failed',
            1,
            { error: 'synthetic quota failure' },
          ],
        );
        const journal = (await pool.query('SELECT * FROM research_requests'))
          .rows;
        at('15:36:40');
        await save('15:40');
        at('15:40:00');
        await tickProductWatch(now);
        const next = (await jobs()).find((job) => job.id !== old.id);
        const reload = async () =>
          (await jobs()).find((job) => job.id === next.id);
        let calls = 0;
        const overrides = {
          collect: async () => {
            calls++;
            return { product: { ...product, price: 12 } };
          },
          now: () => now,
        };
        for (let i = 0; i < 5; i++) {
          const job = await reload();
          if (job.status === 'completed') break;
          await runProductWatch(job, overrides);
        }
        const complete = await reload();
        assert.equal(complete.status, 'completed');
        assert.equal(complete.checkpoint.succeeded, 2);
        assert.equal(calls, 1);
        const saved = (
          await pool.query(
            'SELECT value FROM workspace_documents WHERE name=$1',
            [observationKey(product.id)],
          )
        ).rows[0].value;
        assert.equal(saved.status, 'completed');
        assert.equal(saved.jobId, next.id);
        assert.equal(saved.price, 12);
        assert.deepEqual(
          (
            await pool.query(
              'SELECT value FROM workspace_documents WHERE name=$1',
              [observationKey(observed.id)],
            )
          ).rows[0].value,
          successful,
        );
        await runProductWatch(
          {
            ...complete,
            checkpoint: { ...complete.checkpoint, pending: [product.id] },
          },
          overrides,
        );
        assert.equal(calls, 1);
        assert.deepEqual(
          (await pool.query('SELECT * FROM research_requests')).rows,
          journal,
        );
      },
    );

    await t.test(
      'a restarted task reuses its own failed observation instead of retrying a paid request',
      async () => {
        await reset();
        const product = {
          id: 'US-failed-synthetic',
          market: 'US',
          sourcePlatform: 'Temu',
          sourceProductId: 'SYNTHETIC',
          newProductClassifications: [{ type: 'regular_new' }],
        };
        await putDocument(
          'workspace_documents',
          `business:products:${product.id}`,
          product,
          false,
        );
        const task = await action('run');
        const reload = async () =>
          (await jobs()).find((job) => job.id === task.jobId);
        let calls = 0;
        const overrides = {
          collect: async () => {
            calls++;
            throw Error('synthetic source failure');
          },
          now: () => now,
        };
        await runProductWatch(await reload(), overrides);
        const before = await reload();
        await runProductWatch(before, overrides);
        await runProductWatch(before, overrides);
        assert.equal(calls, 1);
        const saved = (
          await pool.query(
            'SELECT value FROM workspace_documents WHERE name=$1',
            [`product-watch:observation:${stableId(product.id)}:2026-11-25`],
          )
        ).rows[0].value;
        assert.equal(saved.jobId, task.jobId);
        assert.equal(saved.status, 'failed');
      },
    );
  } finally {
    pool.query = original.query;
    pool.connect = original.connect;
    globalThis.fetch = original.fetch;
    Date.now = original.now;
    await pool.end();
    await db.close();
  }
});
