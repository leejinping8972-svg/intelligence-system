/* oxlint-disable vitest/no-import-node-test -- Server integration tests use the Node test runner. */
/* oxlint-disable unicorn/no-await-expression-member -- Keep asynchronous read assertions together. */
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { conceptMemberKey } from './concept-members.mjs';
import { conceptMonitorRows } from './concept-monitor-domain.mjs';
import { createConceptMonitor } from './concept-monitor.mjs';

const now = Date.parse('2026-11-13T01:00:00Z');
const today = '2026-11-12T16:00:00Z';
const yesterday = '2026-11-12T15:59:59.999Z';

test('all traceable batches use saved links in both directions, deduplicate, and isolate markets', () => {
  const rows = conceptMonitorRows(
    {
      keywords: [
        {
          id: 'k1',
          market: 'US',
          batch: ' A ',
          collectedAt: today,
          productIds: ['p1', 'deleted'],
          siteIds: ['s1'],
        },
        { id: 'k2', market: 'US', batch: 'A', collectedAt: yesterday },
        { id: 'k3', market: 'MX', batch: 'A', collectedAt: today },
        { id: 'unrelated', market: 'US', batch: 'B', siteIds: ['s1'] },
        { id: 'demo', market: 'US', batch: 'demo-batch', dataNature: 'demo' },
      ],
      products: [
        {
          id: 'p1',
          market: 'US',
          keywordIds: ['k1'],
          siteId: 's1',
          firstSeenAt: yesterday,
          lastCollectedAt: today,
        },
        {
          id: 'p2',
          market: 'US',
          siteId: 's1',
          firstSeenAt: today,
          lastCollectedAt: today,
        },
        {
          id: 'foreign',
          market: 'VN',
          keywordIds: ['k1'],
          lastCollectedAt: today,
        },
      ],
      sites: [
        {
          id: 's1',
          market: 'US',
          keywordIds: ['k1', 'unrelated'],
          sourceEvidence: [{ collectedAt: yesterday }],
          lastCollectedAt: today,
        },
      ],
      ads: [
        {
          id: 'a1',
          market: 'US',
          keywordIds: ['k1', 'k2'],
          siteIds: ['s1'],
          collectionBatches: ['A', 'A', 'ad-only'],
          firstSeenAt: yesterday,
          lastCollectedAt: today,
        },
        {
          id: 'a2',
          market: 'US',
          siteIds: ['s1'],
          firstSeenAt: today,
          lastCollectedAt: today,
        },
        {
          id: 'solo',
          market: 'VN',
          collectionBatches: ['standalone'],
          lastCollectedAt: today,
        },
      ],
    },
    now,
  );
  assert.deepEqual(rows.map((row) => row.batch).toSorted((a, b) => a < b ? -1 : Number(a > b)), [
    'A',
    'B',
    'ad-only',
    'standalone',
  ]);
  const a = rows.find((row) => row.batch === 'A');
  assert.deepEqual([a.keywords, a.ads, a.sites, a.products], [3, 1, 1, 1]);
  assert.deepEqual(
    [a.keywordsToday, a.adsToday, a.sitesToday, a.productsToday],
    [2, 0, 0, 0],
  );
  assert.deepEqual(a.markets, ['MX', 'US']);
  assert.equal(a.collectedAt, '2026-11-12T16:00:00.000Z');
  const standalone = rows.find((row) => row.batch === 'standalone');
  assert.deepEqual(
    [
      standalone.keywords,
      standalone.ads,
      standalone.sites,
      standalone.products,
    ],
    [0, 1, 0, 0],
  );
  assert.equal(rows.find((row) => row.batch === 'ad-only').keywords, 2);
});

test('unknown dates stay missing; Shanghai boundaries, future dates and empty batch labels are handled', () => {
  const rows = conceptMonitorRows(
    {
      keywords: [
        { id: 'empty', batch: ' ' },
        { id: 'missing', batch: 'missing', collectedAt: 'invalid' },
        { id: 'old', batch: 'old', collectedAt: yesterday },
        { id: 'new', batch: 'new', collectedAt: today },
        {
          id: 'tomorrow',
          batch: 'future',
          collectedAt: '2026-11-13T16:00:00Z',
        },
      ],
    },
    now,
  );
  assert.equal(rows.length, 4);
  assert.equal(rows.at(-1).batch, 'missing');
  assert.equal(rows.at(-1).collectedAt, '');
  assert.deepEqual(
    Object.fromEntries(rows.map((row) => [row.batch, row.keywordsToday])),
    { future: 0, new: 1, old: 0, missing: 0 },
  );
});

test('version 6 snapshots replace expanded site members immediately and publish version 7 atomically', async () => {
  const clock = mock.method(Date, 'now', () => now);
  const db = new PGlite();
  let failMarker = false;
  const pool = {
    async query(statement, params = []) {
      if (failMarker && statement.includes('INSERT INTO workspace_documents') && params[0] === 'read:concept-monitor-version')
        throw new Error('synthetic upgrade publish failure');
      return db.query(statement, params.map((value) => value && typeof value === 'object' ? JSON.stringify(value) : value));
    },
    async connect() {
      return { query: (...args) => pool.query(...args), release() {} };
    },
  };
  const putDocument = (_table, name, value, _only, connection) => connection.query(
    'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=EXCLUDED.value',
    [name, value],
  );
  const monitor = createConceptMonitor({ pool, sql: (pg) => pg, putDocument });
  const publish = async () => {
    await pool.query('BEGIN');
    try {
      await monitor.rebuild(pool, 'unchanged-revision', false);
      await pool.query('COMMIT');
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  };
  try {
    await db.exec(`CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL);
      CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL);
      CREATE TABLE workspace_read_rows(collection text,id text,payload jsonb,PRIMARY KEY(collection,id));
      CREATE TABLE workspace_statistic_rows(kind text,market text,variant text,position integer,subtype text,payload jsonb,PRIMARY KEY(kind,market,variant,position));`);
    for (const [kind, record] of [
      ['keywords', { id: 'k', batch: 'Task', market: 'US', siteIds: ['shared'] }],
      ['sites', { id: 'shared', market: 'US', keywordIds: ['k'] }],
      ['products', { id: 'direct', market: 'US', keywordIds: ['k'], siteId: 'shared' }],
    ]) await pool.query('INSERT INTO workspace_read_rows VALUES($1,$2,$3)', [kind, record.id, record]);
    await db.exec(`INSERT INTO workspace_read_rows SELECT 'products','sibling-'||n,
      jsonb_build_object('id','sibling-'||n,'market','US','siteId','shared') FROM generate_series(0,154) n`);
    const oldProducts = ['direct', ...Array.from({ length: 155 }, (_, index) => `sibling-${index}`)];
    const oldMembers = { ids: oldProducts, todayIds: [], weekIds: [], day: '2026-11-13', weekStart: '2026-11-09' };
    const metadata = { version: 6, at: now, weekStart: '2026-11-09', day: '2026-11-13', revision: 'unchanged-revision', indexing: false };
    await putDocument('', 'read:concept-monitor-version', metadata, false, pool);
    for (const market of ['ALL', 'US']) {
      await putDocument('', `read:statistics:concept-monitor:${market}:all`, metadata, false, pool);
      await putDocument('', conceptMemberKey(market, 'Task', 'products'), oldMembers, false, pool);
      await pool.query('INSERT INTO workspace_statistic_rows VALUES($1,$2,$3,$4,$5,$6)', [
        'concept-monitor', market, 'all', 0, '',
        { id: 'Task', batch: 'Task', markets: ['US'], keywords: 1, products: 156, sites: 1, ads: 0 },
      ]);
    }
    failMarker = true;
    await assert.rejects(publish(), /synthetic upgrade publish failure/);
    assert.equal((await monitor.read({})).rows[0].products, 156, 'failure retains the previous summary');
    const savedMembers = async (market) => (await pool.query(
      'SELECT value FROM workspace_documents WHERE name=$1', [conceptMemberKey(market, 'Task', 'products')],
    )).rows[0].value;
    assert.deepEqual((await savedMembers('ALL')).ids, oldProducts, 'failure retains the previous members');
    failMarker = false;
    await publish();
    for (const market of ['ALL', 'US']) {
      const saved = await monitor.read({ market });
      assert.equal(saved.snapshot.version, 7);
      assert.equal(saved.snapshot.revision, 'unchanged-revision');
      assert.deepEqual([saved.rows[0].keywords, saved.rows[0].products, saved.rows[0].sites], [1, 1, 1]);
      assert.deepEqual((await savedMembers(market)).ids, ['direct']);
    }
    assert.equal((await monitor.read({ market: 'VN' })).total, 0);
    assert.equal((await pool.query('SELECT COUNT(*) AS total FROM workspace_read_rows')).rows[0].total, 158, 'source records remain intact');
  } finally {
    clock.mock.restore();
    await db.close();
  }
});

test('persisted batch snapshots are atomic, scheduled, sorted before pagination and read without source aggregation', async () => {
  let current = now;
  const clock = mock.method(Date, 'now', () => current);
  const db = new PGlite();
  const statements = [];
  let failMarker = false;
  const pool = {
    async query(statement, params = []) {
      statements.push(statement);
      if (
        failMarker &&
        statement.includes('INSERT INTO workspace_documents') &&
        params[0] === 'read:concept-monitor-version'
      )
        throw new Error('synthetic publish failure');
      return db.query(
        statement,
        params.map((value) =>
          value && typeof value === 'object' ? JSON.stringify(value) : value,
        ),
      );
    },
    async connect() {
      return { query: (...args) => pool.query(...args), release() {} };
    },
  };
  const putDocument = (_table, name, value, _importOnly, connection) =>
    connection.query(
      'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=EXCLUDED.value',
      [name, value],
    );
  const create = () =>
    createConceptMonitor({ pool, sql: (pg) => pg, putDocument });
  let monitor = create();
  async function rebuild(revision) {
    await pool.query('BEGIN');
    try {
      await monitor.rebuild(pool, revision);
      await pool.query('COMMIT');
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  }
  try {
    await db.exec(`CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL);
      CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL);
      CREATE TABLE workspace_read_rows(collection text,id text,payload jsonb,PRIMARY KEY(collection,id));
      CREATE TABLE workspace_statistic_rows(kind text,market text,variant text,position integer,subtype text,payload jsonb,PRIMARY KEY(kind,market,variant,position));`);
    assert.equal((await monitor.read({})).snapshot, null);
    await putDocument('', 'read:statistics:concept-monitor:US:all', { indexing: true, total: 0 }, false, pool);
    for (const item of [
      {id:'linked', market:'US'},
      {id:'a', market:'US', batch:'Recovered'},
      {id:'b', market:'US', batch:'Recovered'},
      {id:'c', market:'MX', batch:'Other'},
      {id:'d', market:'US', batch:'Demo', dataNature:'demo'},
    ]) await pool.query('INSERT INTO research_keywords VALUES($1,$2)', [item.id,item]);
    await putDocument('', 'settings:collection-batches', {
      keywordMembership: { Manual: { addIds: ['linked', 'c', 'd'] } },
    }, false, pool);
    const recovered = await monitor.read({market:'US',sort:'batch',order:'ascend'});
    assert.equal(recovered.snapshot.historical, true);
    assert.deepEqual(recovered.rows.map(r=>[r.batch,r.keywords]), [['Manual',1],['Recovered',2]]);
    await db.exec("DELETE FROM research_keywords; DELETE FROM workspace_documents WHERE name IN ('settings:collection-batches','read:statistics:concept-monitor:US:all')");
    // More than one projection fetch and more than one results page.
    for (let i = 0; i < 235; i++)
      await pool.query('INSERT INTO workspace_read_rows VALUES($1,$2,$3)', [
        'keywords',
        `k${i}`,
        {
          id: `k${i}`,
          batch: `Batch ${String(i).padStart(3, '0')}`,
          market: i % 2 ? 'MX' : 'US',
          collectedAt: new Date(now - i * 1000).toISOString(),
        },
      ]);
    await pool.query('INSERT INTO workspace_read_rows VALUES($1,$2,$3)', [
      'ads',
      'direct',
      {
        id: 'direct',
        market: 'VN',
        collectionBatches: ['100%_special'],
        lastCollectedAt: today,
      },
    ]);
    await rebuild(12);
    const initial = await monitor.read({});
    assert.equal(initial.total, 236);
    assert.equal(initial.snapshot.revision, '12');
    assert.equal(initial.snapshot.day, '2026-11-13');
    assert.equal(initial.rows[0].batch, 'Batch 000');
    assert.equal((await monitor.read({ market: 'US' })).total, 118);
    assert.equal(
      (await monitor.read({ market: 'VN' })).rows[0].batch,
      '100%_special',
    );
    assert.equal((await monitor.read({ search: '%_' })).total, 1);
    assert.equal((await monitor.read({ search: "' OR 1=1 --" })).total, 0);
    for (const sort of [
      'batch',
      'markets',
      'keywords',
      'ads',
      'sites',
      'products',
      'keywordsToday',
      'adsToday',
      'sitesToday',
      'productsToday',
      'collectedAt',
    ])
      for (const order of ['ascend', 'descend']) {
        const read = await monitor.read({ sort, order, pageSize: 7, page: 3 });
        assert.equal(read.rows.length, 7);
        assert.equal(read.page, 3);
      }
    const asc = await monitor.read({
      sort: 'collectedAt',
      order: 'ascend',
      pageSize: 7,
    });
    assert.equal(asc.rows[0].batch, '100%_special');
    assert.equal(
      (await monitor.read({ sort: 'ads', order: 'descend', pageSize: 1 }))
        .rows[0].ads,
      1,
    );
    const numeric = await monitor.read({
      sort: 'keywords',
      order: 'ascend',
      pageSize: 1,
    });
    assert.equal(numeric.rows[0].keywords, 0);
    assert.equal(
      (await monitor.read({ pageSize: 1000, page: -5 })).pageSize,
      100,
    );
    const injected = await monitor.read({
      sort: 'ads) DESC; DROP TABLE workspace_read_rows;--',
    });
    assert.equal(injected.rows[0].batch, 'Batch 000');
    const readStart = statements.length;
    await monitor.read({ page: 2, sort: 'keywordsToday' });
    assert.ok(
      statements
        .slice(readStart)
        .every(
          (statement) =>
            !statement.includes('workspace_read_rows') &&
            !/INSERT|UPDATE|DELETE/.test(statement),
        ),
      'request reads only stored summaries',
    );
    await pool.query('DELETE FROM workspace_read_rows');
    const beforeSkip = statements.length;
    await rebuild(13);
    assert.equal((await monitor.read({})).total, 236);
    assert.ok(
      !statements
        .slice(beforeSkip)
        .some((statement) => statement.includes('FROM workspace_read_rows')),
    );
    current += 86_400_000;
    monitor = create(); // Scheduler survives process restart using its persisted marker.
    failMarker = true;
    await assert.rejects(rebuild(14), /synthetic publish failure/);
    assert.equal(
      (await monitor.read({})).total,
      236,
      'failed publication rolls back every market',
    );
    failMarker = false;
    await rebuild(14);
    assert.equal((await monitor.read({})).total, 0);
    assert.equal((await monitor.read({})).snapshot.day, '2026-11-14');
  } finally {
    clock.mock.restore();
    await db.close();
  }
});

test('busy indexes publish immediately, catch up across restarts and hourly requeues, then return to daily updates', async () => {
  let current = Date.parse('2026-11-13T08:00:00Z');
  const clock = mock.method(Date, 'now', () => current);
  const db = new PGlite();
  const statements = [];
  let failMarker = false;
  const pool = {
    async query(statement, params = []) {
      statements.push(statement);
      if (
        failMarker &&
        statement.includes('INSERT INTO workspace_documents') &&
        params[0] === 'read:concept-monitor-version'
      )
        throw new Error('synthetic catchup publish failure');
      return db.query(
        statement,
        params.map((value) =>
          value && typeof value === 'object' ? JSON.stringify(value) : value,
        ),
      );
    },
    async connect() {
      return { query: (...args) => pool.query(...args), release() {} };
    },
  };
  const putDocument = (_table, name, value, _importOnly, connection) =>
    connection.query(
      'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=EXCLUDED.value',
      [name, value],
    );
  const create = () =>
    createConceptMonitor({ pool, sql: (pg) => pg, putDocument });
  let monitor = create();
  const publish = async (revision, indexing) => {
    await pool.query('BEGIN');
    try {
      await monitor.rebuild(pool, revision, indexing);
      await pool.query('COMMIT');
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  };
  const product = (id) =>
    pool.query('INSERT INTO workspace_read_rows VALUES($1,$2,$3)', [
      'products',
      id,
      { id, market: 'US', keywordIds: ['k'], collectedAt: today },
    ]);
  try {
    await db.exec(`CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL);
      CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL);
      CREATE TABLE workspace_read_rows(collection text,id text,payload jsonb,PRIMARY KEY(collection,id));
      CREATE TABLE workspace_statistic_rows(kind text,market text,variant text,position integer,subtype text,payload jsonb,PRIMARY KEY(kind,market,variant,position));`);
    await pool.query('INSERT INTO workspace_read_rows VALUES($1,$2,$3)', [
      'keywords',
      'k',
      { id: 'k', batch: 'Live batch', market: 'US' },
    ]);
    await product('p1');
    // Upgrade the independent marker without changing the global read model.
    await putDocument(
      '',
      'read:concept-monitor-version',
      { version: 1, at: current },
      false,
      pool,
    );
    await publish(1, true);
    let saved = await monitor.read({});
    assert.equal(saved.rows[0].products, 1);
    assert.equal(saved.snapshot.indexing, true);
    assert.equal(saved.indexing, true);
    await product('p2');
    current += 120_000;
    let start = statements.length;
    await publish(2, true);
    assert.equal((await monitor.read({})).rows[0].products, 1);
    assert.ok(
      !statements
        .slice(start)
        .some((statement) => statement.includes('FROM workspace_read_rows')),
    );
    current += 180_000;
    monitor = create(); // Persisted catchup state survives process restart.
    await publish(2, true);
    saved = await monitor.read({});
    assert.equal(saved.rows[0].products, 2);
    assert.equal(saved.snapshot.revision, '2');
    assert.equal(saved.snapshot.indexing, true);
    current += 60_000;
    start = statements.length;
    await publish(2, true);
    assert.ok(
      !statements
        .slice(start)
        .some((statement) => statement.includes('FROM workspace_read_rows')),
      'unchanged index revision is not rescanned',
    );
    await product('p3');
    current += 3_600_000; // Queue is still busy after another hourly invalidation.
    await publish(3, true);
    assert.equal((await monitor.read({})).rows[0].products, 3);
    current += 60_000;
    await publish(3, false); // Final status catches up even with unchanged revision.
    saved = await monitor.read({});
    assert.equal(saved.snapshot.indexing, false);
    assert.equal(saved.indexing, false);
    await product('p4');
    current += 300_000;
    monitor = create();
    await publish(4, true);
    assert.equal(
      (await monitor.read({})).rows[0].products,
      3,
      'completed snapshot retains the daily schedule',
    );
    current = Date.parse('2026-11-14T01:00:00Z');
    failMarker = true;
    await assert.rejects(publish(4, true), /synthetic catchup publish failure/);
    saved = await monitor.read({});
    assert.equal(saved.rows[0].products, 3);
    assert.equal(saved.snapshot.day, '2026-11-13');
    assert.equal(
      saved.snapshot.indexing,
      false,
      'failed publication keeps prior metadata and rows atomically',
    );
    failMarker = false;
    await publish(4, true);
    saved = await monitor.read({});
    assert.equal(saved.rows[0].products, 4);
    assert.equal(saved.snapshot.day, '2026-11-14');
    assert.equal(
      saved.snapshot.indexing,
      true,
      '09:00 publication does not wait for the queue',
    );
    monitor.retryLater();
    assert.equal(monitor.due(), false);
    current += 60_000;
    assert.equal(monitor.due(), true);
  } finally {
    clock.mock.restore();
    await db.close();
  }
});
