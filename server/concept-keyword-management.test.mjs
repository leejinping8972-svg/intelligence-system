import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

import { BATCH_SETTINGS } from './collection-batch-domain.mjs';
import { createCollectionBatchAction } from './collection-batches.mjs';
import {
  createConceptKeywordManagement,
  matchConceptSeeds,
} from './concept-keyword-management.mjs';
import { conceptMemberKey } from './concept-members.mjs';
import { createConceptMonitor } from './concept-monitor.mjs';
import {
  CONCEPT_TASKS,
  createConceptTaskManagement,
} from './concept-monitor-tasks.mjs';
import { validateJob } from './domain.mjs';
import { createKeywordSaver } from './keyword-store.mjs';
import { submitKeywordJob } from './keyword-submit.mjs';
import { runJob } from './runner.mjs';

const admin = { id: 'synthetic-admin', role: 'admin' };

test('seed matching uses complete library identities across markets and keeps a single new spelling', () => {
  assert.deepEqual(
    matchConceptSeeds(
      [' GHK-Cu ', 'creatine gummies', 'NEW  seed', 'new seed', 'ＣＩＴＲＵＳ'],
      [
        { term: 'ghk cu', market: 'MX' },
        { term: 'creatine gummy', market: 'US' },
        { term: 'citrus', market: 'VN' },
      ],
    ),
    {
      keywords: ['NEW seed'],
      existingKeywords: ['GHK-Cu', 'creatine gummies', 'CITRUS'],
    },
  );
  assert.deepEqual(
    matchConceptSeeds(['diabete', 'diabetes'], [{ term: 'diabetes' }]),
    { keywords: ['diabete'], existingKeywords: ['diabetes'] },
  );
});

async function fixture() {
  const db = new PGlite();
  const pool = {
    query: (statement, values = []) =>
      db.query(
        statement,
        values.map((value) =>
          value && typeof value === 'object' ? JSON.stringify(value) : value,
        ),
      ),
    async connect() {
      return { query: (...args) => pool.query(...args), release() {} };
    },
  };
  await db.exec(`CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL,revision integer DEFAULT 1);
    CREATE TABLE workspace_read_versions(collection text PRIMARY KEY,revision bigint DEFAULT 0);
    CREATE TABLE workspace_read_rows(collection text,id text,payload jsonb,source_key text,PRIMARY KEY(collection,id));
    CREATE TABLE workspace_statistic_rows(kind text,market text,variant text,position integer,subtype text,payload jsonb,PRIMARY KEY(kind,market,variant,position));
    CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz DEFAULT now());
    CREATE TABLE research_jobs(id text PRIMARY KEY,request_id text UNIQUE,input jsonb,checkpoint jsonb NOT NULL DEFAULT '{}',status text DEFAULT 'queued',cancelled boolean DEFAULT false,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());`);
  const putDocument = (_table, name, value, _importOnly, connection = pool) =>
    connection.query(
      'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=EXCLUDED.value,revision=workspace_documents.revision+1',
      [name, value],
    );
  const options = {
    pool,
    sql: (pg) => pg,
    putDocument,
    lock: async () => true,
    unlock: async () => {},
    requireAdmin: (user) => {
      if (user.role !== 'admin') throw Error('admin required');
    },
  };
  return { db, pool, options, putDocument };
}

test('atomic rename and keyword edits persist across rebuilds without changing library records, linked resources or accepted jobs', async () => {
  const f = await fixture();
  const management = createConceptTaskManagement(f.options);
  const keywords = createConceptKeywordManagement(f.options);
  const read = async () => createConceptMonitor(f.options).read({});
  try {
    await f.putDocument('', BATCH_SETTINGS, {
      revision: 0,
      aliases: {},
      history: [],
    });
    await f.putDocument('', CONCEPT_TASKS, {
      tasks: [
        {
          batch: 'Task A',
          markets: ['US'],
          hidden: false,
          createdAt: '2026-12-01T01:00:00Z',
        },
        {
          batch: 'Task B',
          markets: ['MX'],
          hidden: false,
          createdAt: '2026-12-01T01:00:00Z',
        },
      ],
    });
    const a = {
      id: 'a',
      term: 'old keyword',
      market: 'US',
      batch: 'Task A',
      source: 'synthetic',
      siteIds: ['site-a'],
      collectedAt: '2026-12-01T01:00:00Z',
    };
    const b = {
      id: 'b',
      term: 'new keyword',
      market: 'MX',
      batch: 'Task B',
      source: 'synthetic',
      siteIds: ['site-b'],
      collectedAt: '2026-12-01T01:00:00Z',
    };
    const c = {
      id: 'c',
      term: 'third keyword',
      market: 'VN',
      source: 'synthetic',
    };
    for (const record of [a, b, c]) {
      await f.pool.query(
        'INSERT INTO research_keywords(natural_key,data) VALUES($1,$2)',
        [record.id, record],
      );
      await f.pool.query(
        'INSERT INTO workspace_read_rows(collection,id,payload) VALUES($1,$2,$3)',
        ['keywords', record.id, record],
      );
    }
    await f.pool.query(
      'INSERT INTO workspace_read_rows(collection,id,payload) VALUES($1,$2,$3)',
      ['sites', 'site-b', { id: 'site-b', market: 'MX', keywordIds: ['b'] }],
    );
    await createConceptMonitor(f.options).rebuild(f.pool, 'before');
    const choices = await keywords.action({
      action: 'server_concept_task_keywords',
      includeSelected: true,
      batch: 'Task A',
      search: 'keyword',
      page: 2,
      pageSize: 1,
    });
    assert.equal(choices.total, 3);
    assert.equal(choices.rows[0].id, 'b');
    assert.deepEqual(
      choices.selectedKeywords.map((record) => record.id),
      ['a'],
    );
    await assert.rejects(
      management.action(
        {
          action: 'server_concept_task_update',
          batch: 'Task A',
          target: 'Task changed',
          addKeywordIds: ['missing'],
          expectedRevision: 0,
        },
        admin,
      ),
      /已被删除/,
    );
    assert.equal(
      (await read()).rows.find((row) => row.batch === 'Task A').keywords,
      1,
    );
    const changed = await management.action(
      {
        action: 'server_concept_task_update',
        batch: 'Task A',
        target: 'Task changed',
        addKeywordIds: ['b'],
        removeKeywordIds: ['a'],
        expectedRevision: 0,
      },
      admin,
    );
    assert.equal(changed.revision, 1);
    const edited = (await read()).rows.find(
      (row) => row.batch === 'Task changed',
    );
    assert.equal(edited.keywords, 1);
    assert.equal(edited.sites, 1);
    assert.ok(edited.markets.includes('MX'));
    assert.equal(
      (await read()).rows.find((row) => row.batch === 'Task B').keywords,
      1,
      'adding does not move the original affiliation',
    );
    const member = (
      await f.pool.query(
        'SELECT value FROM workspace_documents WHERE name=$1',
        [conceptMemberKey('ALL', 'Task changed', 'keywords')],
      )
    ).rows[0].value;
    assert.deepEqual(member.ids, ['b']);
    assert.equal(
      (
        await f.pool.query(
          'SELECT data FROM research_keywords WHERE natural_key=$1',
          ['a'],
        )
      ).rows[0].data.batch,
      'Task A',
    );
    assert.deepEqual(
      (
        await keywords.action({
          action: 'server_concept_task_keywords',
          includeSelected: true,
          batch: 'Task changed',
        })
      ).selectedKeywords.map((record) => record.id),
      ['b'],
    );
    await f.putDocument('', 'read:concept-monitor-version', { version: 0 });
    await createConceptMonitor(f.options).rebuild(
      f.pool,
      'after-late-source-write',
    );
    assert.equal(
      (await read()).rows.find((row) => row.batch === 'Task changed').keywords,
      1,
      'removed source batch does not reappear on rebuild',
    );
    await assert.rejects(
      management.action(
        {
          action: 'server_concept_task_update',
          batch: 'Task changed',
          target: 'Stale',
          expectedRevision: 0,
        },
        admin,
      ),
      /发生变化/,
    );
    const input = validateJob({
      batch: 'Task A',
      conceptTask: 'Task A',
      seeds: ['old keyword', 'unseen seed'],
      markets: ['US'],
      sources: ['google_autocomplete'],
      limit: 0,
    });
    const submitted = await submitKeywordJob(input, 'synthetic-request', {
      ...f.options,
      registerConceptTask: management.register,
      prepareConceptInput: keywords.prepare,
    });
    assert.equal(submitted.job.input.batch, 'Task changed');
    assert.deepEqual(submitted.job.input.seeds, ['unseen seed']);
    assert.deepEqual(submitted.filteredKeywords, ['old keyword']);
    assert.equal(submitted.job.input.filterExistingKeywords, true);
    const again = await submitKeywordJob(input, 'synthetic-request', {
      ...f.options,
      registerConceptTask: management.register,
      prepareConceptInput: keywords.prepare,
    });
    assert.equal(again.job.id, submitted.job.id);
    assert.equal(again.reused, true);
    await assert.rejects(
      submitKeywordJob(input, 'synthetic-delete-race', {
        ...f.options,
        registerConceptTask: management.register,
        prepareConceptInput: async (value, connection) => {
          const prepared = await keywords.prepare(value, connection);
          const registry = (
            await connection.query(
              'SELECT value FROM workspace_documents WHERE name=$1',
              [CONCEPT_TASKS],
            )
          ).rows[0].value;
          await f.putDocument(
            '',
            CONCEPT_TASKS,
            {
              ...registry,
              tasks: registry.tasks.map((task) =>
                task.batch === 'Task changed'
                  ? { ...task, hidden: true }
                  : task,
              ),
            },
            false,
            connection,
          );
          return prepared;
        },
      }),
      /已被移除/,
    );
    assert.equal(
      (await read()).rows.some((row) => row.batch === 'Task changed'),
      true,
      'rejected acceptance rolls back both simulated concurrent state and new job',
    );
    await assert.rejects(
      keywords.prepare({ ...input, seeds: ['old keyword'] }),
      /均已存在关键词库/,
    );
    await management.action(
      {
        action: 'server_concept_task_delete',
        batch: 'Task changed',
        expectedRevision: 1,
      },
      admin,
    );
    await assert.rejects(keywords.prepare(input), /已被移除/);
    assert.equal(
      (
        await f.pool.query(
          'SELECT count(*)::integer AS count FROM research_jobs',
        )
      ).rows[0].count,
      1,
    );
  } finally {
    await f.db.close();
  }
});

test('merging concepts retains the union of visible keyword associations and resolves old summary labels immediately', async () => {
  const f = await fixture();
  const keywords = createConceptKeywordManagement(f.options);
  try {
    await f.putDocument('', BATCH_SETTINGS, {
      revision: 0,
      aliases: {},
      history: [],
      keywordMembership: {
        A: { addIds: [], removeIds: ['shared', 'implicit', 'removed'] },
        B: { addIds: ['shared'], removeIds: [] },
      },
    });
    await f.putDocument('', CONCEPT_TASKS, {
      tasks: ['A', 'B'].map((batch) => ({
        batch,
        markets: ['US'],
        hidden: false,
        createdAt: '2026-12-01T01:00:00Z',
      })),
    });
    for (const record of [
      { id: 'shared', term: 'shared seed', market: 'US', batch: 'B' },
      { id: 'implicit', term: 'implicit seed', market: 'US', batch: 'B' },
      { id: 'removed', term: 'removed seed', market: 'US', batch: 'A' },
    ]) {
      await f.pool.query(
        'INSERT INTO research_keywords(natural_key,data) VALUES($1,$2)',
        [record.id, record],
      );
      await f.pool.query(
        'INSERT INTO workspace_read_rows(collection,id,payload) VALUES($1,$2,$3)',
        ['keywords', record.id, record],
      );
    }
    await createConceptMonitor(f.options).rebuild(f.pool, 'before-merge');
    await createCollectionBatchAction(f.options)(
      { batches: ['A', 'B'], target: 'Combined', expectedRevision: 0 },
      admin,
    );
    const list = await keywords.action({ action: 'server_concept_tasks_list' });
    assert.deepEqual(
      list.tasks.map((task) => task.batch),
      ['Combined'],
    );
    assert.equal(
      (await keywords.resolve({ conceptTask: 'A' })).batch,
      'Combined',
    );
    assert.deepEqual(
      (
        await keywords.action({
          action: 'server_concept_task_keywords',
          includeSelected: true,
          batch: 'Combined',
        })
      ).selectedKeywords
        .map((record) => record.id)
        .sort(),
      ['implicit', 'shared'],
    );
    await createConceptMonitor(f.options).rebuild(f.pool, 'after-merge');
    const rows = (await createConceptMonitor(f.options).read({})).rows;
    assert.equal(
      rows.find((row) => row.batch === 'Combined').keywords,
      2,
      'explicit and natural membership in B survive exclusions in A; a solely removed member stays removed',
    );
  } finally {
    await f.db.close();
  }
});

test('new expansion filters saved terms across markets and saver refuses a concurrent row without overwriting its batch', async () => {
  const f = await fixture();
  let prepared = 0;
  const save = createKeywordSaver({
    ...f.options,
    prepare: async (record) => {
      prepared++;
      return record;
    },
  });
  try {
    const existing = {
      id: 'saved',
      term: 'creatine gummy',
      market: 'MX',
      batch: 'Original',
      source: 'synthetic',
    };
    await save(existing);
    const job = {
      id: 'synthetic-job',
      input: {
        ...validateJob({
          batch: 'Target',
          seeds: ['new seed'],
          markets: ['US', 'VN'],
          sources: ['google_autocomplete'],
          limit: 0,
        }),
        filterExistingKeywords: true,
      },
      checkpoint: {},
      status: 'running',
    };
    await runJob(job, {
      loadExistingKeywords: async () => [existing],
      collect: async () => ({
        generatedAt: '2026-12-03T00:00:00Z',
        suggestions: [
          {
            items: [
              { term: 'creatine gummies', source: 'synthetic' },
              { term: 'new result', source: 'synthetic' },
            ],
            sources: [{ source: 'synthetic', status: 'ok', count: 2 }],
          },
        ],
      }),
      saveKeyword: save,
      saveCheckpoint: async (_job, checkpoint, status) => {
        job.checkpoint = structuredClone(checkpoint);
        if (status) job.status = status;
      },
      patchCollection: async () => {},
      checkCancelled: async () => {},
      usage: async () => ({ confirmed: 0, reserved: 0 }),
      now: () => Date.parse('2026-12-03T01:00:00Z'),
    });
    assert.ok(
      job.checkpoint.keywords.length >= 4,
      'new terms are retained in both selected markets',
    );
    assert.ok(
      job.checkpoint.keywords.every(
        (record) =>
          record.batch === 'Target' && record.term !== 'creatine gummies',
      ),
    );
    const before = prepared;
    const skipped = await save(
      { ...existing, id: 'concurrent', batch: 'Target' },
      false,
      undefined,
      { skipExisting: true },
    );
    assert.deepEqual(skipped, { skippedExisting: true });
    assert.equal(
      prepared,
      before,
      'known duplicates do not trigger translation preparation',
    );
    assert.equal(
      (
        await f.pool.query(
          'SELECT data FROM research_keywords WHERE natural_key=$1',
          ['MX|creatine gummy'],
        )
      ).rows[0].data.batch,
      'Original',
    );
    const stored = (
      await f.pool.query('SELECT data FROM research_keywords')
    ).rows.map((row) => row.data);
    assert.equal(
      stored.filter((record) => record.term === 'creatine gummies').length,
      0,
    );
  } finally {
    await f.db.close();
  }
});
