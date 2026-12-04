import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

import { BATCH_SETTINGS, canonicalBatch } from './collection-batch-domain.mjs';
import { createCollectionBatchAction } from './collection-batches.mjs';
import { conceptMemberKey } from './concept-members.mjs';
import { createConceptMonitor } from './concept-monitor.mjs';
import {
  CONCEPT_TASKS,
  conceptTaskRows,
  createConceptTaskManagement,
} from './concept-monitor-tasks.mjs';
import { submitKeywordJob } from './keyword-submit.mjs';

const admin = { id: 'synthetic-admin', role: 'admin' };

test('accepted research appears immediately; rename, hide, retry and intentional recreation preserve resources and jobs', async () => {
  const db = new PGlite();
  const statements = [];
  let failRegistration = false;
  const pool = {
    query(statement, values = []) {
      statements.push(statement);
      if (
        failRegistration &&
        statement.startsWith('INSERT INTO workspace_documents') &&
        values[0] === CONCEPT_TASKS
      )
        throw Error('synthetic registry failure');
      return db.query(
        statement,
        values.map((value) =>
          value && typeof value === 'object' ? JSON.stringify(value) : value,
        ),
      );
    },
    async connect() {
      return { query: (...args) => pool.query(...args), release() {} };
    },
  };
  const putDocument = (_table, name, value, _importOnly, connection = pool) =>
    connection.query(
      'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=EXCLUDED.value',
      [name, value],
    );
  const options = {
    pool,
    sql: (pg) => pg,
    putDocument,
    lock: async () => true,
    unlock: async () => {},
    requireAdmin(user) {
      if (user?.role !== 'admin') throw Error('admin required');
    },
  };
  const management = createConceptTaskManagement(options);
  const monitor = createConceptMonitor(options);
  const submit = (batch, requestId, scope = ['US']) =>
    submitKeywordJob(
      {
        batch,
        markets: scope,
        seeds: ['synthetic seed'],
        sources: ['google'],
        limit: 0,
      },
      requestId,
      { ...options, registerConceptTask: management.register },
    );
  const settings = async () =>
    (
      await pool.query('SELECT value FROM workspace_documents WHERE name=$1', [
        BATCH_SETTINGS,
      ])
    ).rows[0].value;
  try {
    await db.exec(`CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL);
      CREATE TABLE workspace_read_rows(collection text,id text,payload jsonb,source_key text,PRIMARY KEY(collection,id));
      CREATE TABLE workspace_statistic_rows(kind text,market text,variant text,position integer,subtype text,payload jsonb,PRIMARY KEY(kind,market,variant,position));
      CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL);
      CREATE TABLE research_jobs(id text PRIMARY KEY,request_id text UNIQUE,input jsonb,checkpoint jsonb NOT NULL DEFAULT '{}',status text DEFAULT 'queued',cancelled boolean DEFAULT false,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());`);
    const first = await submit('Immediate task', 'request-one', ['US', 'VN']);
    let read = await monitor.read({});
    assert.equal(read.total, 1);
    assert.equal(read.rows[0].batch, 'Immediate task');
    assert.deepEqual(
      [
        read.rows[0].keywords,
        read.rows[0].ads,
        read.rows[0].sites,
        read.rows[0].products,
      ],
      [0, 0, 0, 0],
    );
    assert.deepEqual(read.rows[0].markets, ['US', 'VN']);
    assert.equal(read.rows[0].collectedAt, '');
    assert.equal((await monitor.read({ market: 'MX' })).total, 0);
    assert.equal((await monitor.read({ market: 'VN' })).total, 1);
    await submit('Other task', 'request-two');
    assert.equal(
      (await monitor.read({ search: 'immediate', pageSize: 1 })).total,
      1,
    );
    assert.equal((await monitor.read({ pageSize: 1, page: 2 })).rows.length, 1);

    // Publish a real association and then rename without touching either source or queue input.
    await pool.query(
      'INSERT INTO workspace_read_rows(collection,id,payload) VALUES($1,$2,$3)',
      [
        'keywords',
        'synthetic-keyword',
        {
          id: 'synthetic-keyword',
          market: 'US',
          batch: 'Immediate task',
          collectedAt: '2026-12-01T01:00:00Z',
        },
      ],
    );
    await pool.query('BEGIN');
    await monitor.rebuild(pool, 'synthetic-revision');
    await pool.query('COMMIT');
    await assert.rejects(
      management.action(
        {
          action: 'server_concept_task_update',
          batch: 'Immediate task',
          target: 'Other task',
          expectedRevision: 0,
        },
        admin,
      ),
      /已存在/,
    );
    await assert.rejects(
      management.action(
        {
          action: 'server_concept_task_delete',
          batch: 'Immediate task',
          expectedRevision: 0,
        },
        { role: 'researcher' },
      ),
      /admin required/,
    );
    const changed = await management.action(
      {
        action: 'server_concept_task_update',
        batch: 'Immediate task',
        target: 'Renamed task',
        expectedRevision: 0,
      },
      admin,
    );
    assert.equal(changed.revision, 1);
    read = await monitor.read({ search: 'Renamed' });
    assert.equal(read.total, 1);
    assert.equal(read.rows[0].keywords, 1);
    assert.equal(read.snapshot.batchRevision, 1);
    const member = (
      await pool.query('SELECT value FROM workspace_documents WHERE name=$1', [
        conceptMemberKey('US', 'Renamed task', 'keywords'),
      ])
    ).rows[0].value;
    assert.deepEqual(member.ids, ['synthetic-keyword']);
    assert.equal(
      canonicalBatch('Immediate task', (await settings()).aliases),
      'Renamed task',
    );
    await assert.rejects(
      management.action(
        {
          action: 'server_concept_task_delete',
          batch: 'Renamed task',
          expectedRevision: 0,
        },
        admin,
      ),
      /发生变化/,
    );
    await assert.rejects(
      management.action(
        {
          action: 'server_concept_task_update',
          batch: 'Renamed task',
          target: 'Immediate task',
          expectedRevision: 1,
        },
        admin,
      ),
      /曾被合并/,
    );

    await management.action(
      {
        action: 'server_concept_task_delete',
        batch: 'Renamed task',
        expectedRevision: 1,
      },
      admin,
    );
    assert.equal((await monitor.read({ search: 'Renamed' })).total, 0);
    await pool.query('BEGIN');
    await createConceptMonitor(options).rebuild(pool, 'late-index');
    await pool.query('COMMIT');
    assert.equal(
      (await monitor.read({ search: 'Renamed' })).total,
      0,
      'late indexing respects the hidden canonical name',
    );
    assert.equal(
      (await createConceptMonitor(options).read({ search: 'Renamed' })).total,
      0,
      'hide survives a process restart',
    );
    await submit('Immediate task', 'request-one');
    assert.equal(
      (await monitor.read({ search: 'Renamed' })).total,
      0,
      'transport retry does not unhide a deleted task',
    );
    await submit('Immediate task', 'request-three');
    assert.equal(
      (await monitor.read({ search: 'Renamed' })).total,
      1,
      'intentional new research restores its canonical task',
    );
    const source = (
      await pool.query('SELECT payload FROM workspace_read_rows WHERE id=$1', [
        'synthetic-keyword',
      ])
    ).rows[0].payload;
    assert.equal(source.batch, 'Immediate task');
    const jobs = (await pool.query('SELECT * FROM research_jobs')).rows;
    assert.equal(jobs.length, 3);
    assert.ok(jobs.every((job) => job.status === 'queued' && !job.cancelled));
    assert.equal(
      jobs.find((job) => job.id === first.job.id).input.batch,
      'Immediate task',
    );

    failRegistration = true;
    await assert.rejects(
      submit('Rejected task', 'request-rollback'),
      /synthetic registry failure/,
    );
    failRegistration = false;
    assert.equal(
      (
        await pool.query('SELECT * FROM research_jobs WHERE request_id=$1', [
          'request-rollback',
        ])
      ).rows.length,
      0,
      'failed registry write rolls back queue acceptance',
    );
    await submit('Empty A', 'request-empty-a');
    await submit('Empty B', 'request-empty-b');
    const merged = await createCollectionBatchAction(options)(
      {
        batches: ['Empty A', 'Empty B'],
        target: 'Empty combined',
        expectedRevision: 2,
      },
      admin,
    );
    assert.equal(merged.revision, 3);
    const empty = await monitor.read({ search: 'Empty' });
    assert.equal(
      empty.total,
      1,
      'zero-result research can merge before the next summary build',
    );
    assert.equal(empty.rows[0].batch, 'Empty combined');
    assert.equal(empty.rows[0].keywords, 0);
    const readStart = statements.length;
    await monitor.read({});
    assert.ok(
      statements
        .slice(readStart)
        .every(
          (statement) =>
            !statement.includes('workspace_read_rows') &&
            !statement.includes('research_jobs') &&
            !/INSERT|UPDATE|DELETE/.test(statement),
        ),
      'HTTP reads only materialized summaries and task metadata',
    );
  } finally {
    await db.close();
  }
});

test('alias groups keep visible tasks visible and respect hidden tasks without adding foreign-market rows', () => {
  const registry = {
    tasks: [
      {
        batch: 'Old',
        markets: ['US'],
        hidden: true,
        createdAt: '2026-12-01T01:00:00Z',
      },
      {
        batch: 'Target',
        markets: ['VN'],
        hidden: false,
        createdAt: '2026-12-02T01:00:00Z',
      },
      {
        batch: '__proto__',
        markets: ['MX'],
        hidden: false,
        createdAt: '2026-12-03T01:00:00Z',
      },
    ],
  };
  const settings = { aliases: { Old: 'Target' } };
  assert.deepEqual(
    conceptTaskRows([], registry, settings, 'ALL').map((row) => row.batch),
    ['Target', '__proto__'],
  );
  assert.deepEqual(
    conceptTaskRows([], registry, settings, 'US').map((row) => row.batch),
    ['Target'],
  );
  assert.deepEqual(
    conceptTaskRows(
      [{ batch: 'Old', markets: ['US'], keywords: 3 }],
      registry,
      settings,
      'ALL',
    ).map((row) => row.keywords),
    [3, 0],
  );
});

test('hiding a task bypasses a busy index and preserves published data across markets and later rebuilds', async () => {
  const db = new PGlite();
  const statements = [];
  const writes = [];
  let locks = 0;
  let unlocks = 0;
  let failRegistry = false;
  const pool = {
    query(statement, values = []) {
      statements.push(statement);
      return db.query(
        statement,
        values.map((value) =>
          value && typeof value === 'object' ? JSON.stringify(value) : value,
        ),
      );
    },
    async connect() {
      return { query: (...args) => pool.query(...args), release() {} };
    },
  };
  const putDocument = (_table, name, value, _importOnly, connection = pool) => {
    writes.push(name);
    if (failRegistry && name === CONCEPT_TASKS)
      throw Error('synthetic registry failure');
    return connection.query(
      'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=EXCLUDED.value',
      [name, value],
    );
  };
  const options = {
    pool,
    sql: (pg) => pg,
    putDocument,
    lock: async () => { locks++; return false; },
    unlock: async () => { unlocks++; },
    requireAdmin(user) {
      if (user?.role !== 'admin') throw Error('admin required');
    },
  };
  const management = createConceptTaskManagement(options);
  const monitor = createConceptMonitor(options);
  const document = async (name) =>
    (await pool.query('SELECT value FROM workspace_documents WHERE name=$1', [name]))
      .rows[0]?.value;
  const snapshot = async () => ({
    documents: (await pool.query('SELECT name,value FROM workspace_documents ORDER BY name')).rows,
    summaries: (await pool.query('SELECT * FROM workspace_statistic_rows ORDER BY market,position')).rows,
    sources: (await pool.query('SELECT * FROM workspace_read_rows ORDER BY id')).rows,
    jobs: (await pool.query('SELECT * FROM research_jobs ORDER BY id')).rows,
  });
  const hide = {
    action: 'server_concept_task_delete',
    batch: 'Old name',
    expectedRevision: 7,
  };
  try {
    await db.exec(`CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL);
      CREATE TABLE workspace_read_rows(collection text,id text,payload jsonb,source_key text,PRIMARY KEY(collection,id));
      CREATE TABLE workspace_statistic_rows(kind text,market text,variant text,position integer,subtype text,payload jsonb,PRIMARY KEY(kind,market,variant,position));
      CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL);
      CREATE TABLE research_jobs(id text PRIMARY KEY,status text,input jsonb);`);
    await putDocument('', BATCH_SETTINGS, {
      revision: 7,
      aliases: { 'Old name': 'Current name' },
      keywordMembership: { 'Current name': { addIds: [], removeIds: [] } },
      history: [{ operation: 'synthetic-previous-event' }],
    });
    await putDocument('', CONCEPT_TASKS, {
      tasks: [
        { batch: 'Old name', markets: ['US'], hidden: false, createdAt: '2026-12-01T01:00:00Z' },
        { batch: 'Current name', markets: ['VN'], hidden: false, createdAt: '2026-12-02T01:00:00Z' },
        { batch: 'Keep task', markets: ['MX'], hidden: false, createdAt: '2026-12-03T01:00:00Z' },
      ],
    });
    for (const [id, market, batch] of [
      ['keyword-us', 'US', 'Old name'],
      ['keyword-vn', 'VN', 'Current name'],
      ['keyword-mx', 'MX', 'Keep task'],
    ])
      await pool.query(
        'INSERT INTO workspace_read_rows(collection,id,payload) VALUES($1,$2,$3)',
        ['keywords', id, { id, market, batch, collectedAt: '2026-12-01T01:00:00Z' }],
      );
    await pool.query('INSERT INTO research_jobs VALUES($1,$2,$3)', [
      'queued-original', 'queued', { batch: 'Old name', markets: ['US', 'VN'] },
    ]);
    await pool.query('BEGIN');
    await monitor.rebuild(pool, 'before-hide');
    await pool.query('COMMIT');
    const before = await snapshot();
    const marker = await document('read:concept-monitor-version');
    assert.equal((await monitor.read({ market: 'US' })).total, 1);
    assert.equal((await monitor.read({ market: 'VN' })).total, 1);

    await assert.rejects(management.action(hide, { role: 'researcher' }), /admin required/);
    assert.deepEqual(await snapshot(), before, 'unauthorized deletion writes nothing');
    await assert.rejects(
      management.action({ ...hide, expectedRevision: 6 }, admin),
      /发生变化/,
    );
    assert.deepEqual(await snapshot(), before, 'stale revision writes nothing');

    failRegistry = true;
    await assert.rejects(management.action(hide, admin), /synthetic registry failure/);
    failRegistry = false;
    assert.deepEqual(await snapshot(), before, 'registry failure rolls back settings and visibility together');

    writes.length = 0;
    const start = statements.length;
    const result = await management.action(hide, admin);
    assert.deepEqual(result, { batch: 'Current name', revision: 8 });
    assert.equal(locks, 0, 'deletion never asks the busy background index for its global lock');
    assert.equal(unlocks, 0);
    assert.deepEqual(writes, [BATCH_SETTINGS, CONCEPT_TASKS], 'only durable task metadata changes');
    assert.ok(statements.slice(start).some((statement) => statement.endsWith('FOR UPDATE')),
      'task metadata still uses the existing row lock');
    assert.ok(statements.slice(start).every((statement) =>
      !/^(?:INSERT INTO|UPDATE|DELETE FROM) (?:workspace_statistic_rows|workspace_read_rows|research_keywords|research_jobs)\b/.test(statement)),
    'deletion does not modify summaries, source records, or jobs');
    const after = await snapshot();
    assert.deepEqual(after.summaries, before.summaries);
    assert.deepEqual(after.sources, before.sources);
    assert.deepEqual(after.jobs, before.jobs);
    assert.deepEqual(
      after.documents.filter((row) => row.name.startsWith('read:')),
      before.documents.filter((row) => row.name.startsWith('read:')),
      'summary snapshots, membership documents, and rebuild marker are unchanged',
    );
    assert.deepEqual(await document('read:concept-monitor-version'), marker);
    assert.deepEqual((await document(BATCH_SETTINGS)).aliases, { 'Old name': 'Current name' });
    assert.deepEqual((await document(BATCH_SETTINGS)).keywordMembership,
      { 'Current name': { addIds: [], removeIds: [] } });
    assert.equal((await document(BATCH_SETTINGS)).history.at(-1).operation, 'hide');
    assert.deepEqual((await document(CONCEPT_TASKS)).tasks.filter((task) => task.hidden).map((task) => task.batch), ['Current name']);
    for (const market of ['ALL', 'US', 'MX', 'VN']) {
      const read = await monitor.read({ market });
      assert.ok(read.rows.every((row) => !['Old name', 'Current name'].includes(row.batch)));
      assert.equal(read.snapshot.batchRevision, 8);
    }
    assert.equal((await monitor.read({ market: 'MX' })).rows[0].batch, 'Keep task');

    await assert.rejects(
      management.action({ ...hide, action: 'server_concept_task_update', target: 'Next name', expectedRevision: 8 }, admin),
      /后台索引正在更新/,
    );
    assert.equal(locks, 1, 'editing retains the index lock requirement');
    assert.equal(unlocks, 0, 'failed acquisition never releases another worker\'s lock');
    assert.deepEqual(await snapshot(), after);
    await assert.rejects(
      management.action({ ...hide, batch: 'Keep task' }, admin), /发生变化/,
    );
    assert.deepEqual(await snapshot(), after, 'a later stale delete cannot hide a different task');

    // The next scheduled rebuild can republish raw groups while the tombstone remains authoritative.
    await putDocument('', 'read:concept-monitor-version', { version: 0 });
    await pool.query('BEGIN');
    await createConceptMonitor(options).rebuild(pool, 'after-hide');
    await pool.query('COMMIT');
    assert.ok((await pool.query("SELECT payload FROM workspace_statistic_rows WHERE kind='concept-monitor' AND market='ALL'"))
      .rows.some((row) => row.payload.batch === 'Current name'), 'the rebuilt source group still exists');
    for (const market of ['ALL', 'US', 'MX', 'VN'])
      assert.equal((await createConceptMonitor(options).read({ market, search: 'Current name' })).total, 0,
        'fresh processes and later publications respect the durable hidden canonical task');
    assert.equal((await monitor.read({ market: 'MX' })).rows[0].batch, 'Keep task');
  } finally {
    await db.close();
  }
});

test('registration with an older submission snapshot preserves a newly hidden task and other registrations', async () => {
  const db = new PGlite();
  const mysqlInitializers = [];
  const pool = {
    query(statement, values = []) {
      return db.query(statement, values.map((value) =>
        value && typeof value === 'object' ? JSON.stringify(value) : value));
    },
    async connect() {
      return { query: (...args) => pool.query(...args), release() {} };
    },
  };
  const putDocument = (_table, name, value, _importOnly, connection = pool) =>
    connection.query(
      'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=EXCLUDED.value',
      [name, value],
    );
  const management = createConceptTaskManagement({
    pool,
    sql(pg, mysql) {
      mysqlInitializers.push(mysql);
      return pg;
    },
    putDocument,
    lock: async () => assert.fail('metadata-only work must not acquire the index lock'),
    unlock: async () => assert.fail('metadata-only work must not release the index lock'),
    requireAdmin(user) {
      if (user?.role !== 'admin') throw Error('admin required');
    },
  });
  const document = async (name) =>
    (await pool.query('SELECT value FROM workspace_documents WHERE name=$1', [name])).rows[0]?.value;
  try {
    await db.exec(`CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL);
      CREATE TABLE workspace_statistic_rows(kind text,market text,variant text,position integer,payload jsonb);`);
    await putDocument('', BATCH_SETTINGS, {
      revision: 3,
      aliases: {},
      history: [{ operation: 'previous-event' }],
    });
    const task = (batch) => ({
      batch, markets: ['US'], hidden: false, createdAt: '2026-12-01T01:00:00Z',
    });
    await putDocument('', CONCEPT_TASKS, { tasks: [task('Hide task'), task('Keep task')] });
    const oldRegistry = await document(CONCEPT_TASKS);
    await management.action({
      action: 'server_concept_task_delete', batch: 'Hide task', expectedRevision: 3,
    }, admin);
    const deletedSettings = await document(BATCH_SETTINGS);
    assert.equal((await document(CONCEPT_TASKS)).tasks.find((item) => item.batch === 'Hide task').hidden, true);

    // Emulate a MySQL submission whose earlier seed/resolve reads established an old
    // repeatable-read view. Current locking reads still see the committed deletion.
    // PGlite itself is single-connection here; this is not a MySQL concurrency test.
    const submission = {
      query(statement, values = []) {
        if (statement === 'SELECT value FROM workspace_documents WHERE name=$1' && values[0] === CONCEPT_TASKS)
          return Promise.resolve({ rows: [{ value: structuredClone(oldRegistry) }] });
        return pool.query(statement, values);
      },
    };
    await pool.query('BEGIN');
    assert.equal((await submission.query('SELECT value FROM workspace_documents WHERE name=$1', [CONCEPT_TASKS]))
      .rows[0].value.tasks.find((item) => item.batch === 'Hide task').hidden, false,
    'the simulated old submission view really still contains the visible task');
    await assert.rejects(management.register({
      batch: 'Hide task', conceptTask: 'Hide task', markets: ['US'],
    }, { created_at: '2026-12-04T01:00:00Z' }, submission), /已被移除或不存在/);
    await pool.query('ROLLBACK');

    await pool.query('BEGIN');
    await management.register({ batch: 'New task', markets: ['VN'] }, {
      checkpoint: { submittedAt: '2026-12-04T01:00:00Z' },
    }, submission);
    await pool.query('COMMIT');
    const registry = await document(CONCEPT_TASKS);
    assert.equal(registry.tasks.find((item) => item.batch === 'Hide task').hidden, true,
      'registration cannot replace the current tombstone with its earlier snapshot');
    assert.deepEqual(registry.tasks.find((item) => item.batch === 'Keep task'), task('Keep task'));
    assert.deepEqual(registry.tasks.find((item) => item.batch === 'New task'), {
      batch: 'New task', markets: ['VN'], hidden: false, createdAt: '2026-12-04T01:00:00Z',
    });
    assert.deepEqual(conceptTaskRows([], registry, deletedSettings, 'ALL').map((item) => item.batch), ['Keep task', 'New task']);
    assert.deepEqual(await document(BATCH_SETTINGS), deletedSettings,
      'registration initialization preserves the existing settings value and revision');
    // Inspect the alternate SQL dialect only; actual InnoDB locking is not exercised.
    assert.ok(mysqlInitializers.length > 0);
    for (const statement of mysqlInitializers) {
      assert.match(statement, /ON DUPLICATE KEY UPDATE/);
      assert.doesNotMatch(statement.split('ON DUPLICATE KEY UPDATE')[1], /\b(?:value|revision)\s*=/i,
        'taking the MySQL initialization lock must not reset persisted settings');
    }
  } finally {
    await db.close();
  }
});
