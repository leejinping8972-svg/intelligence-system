import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { BATCH_SETTINGS } from './collection-batch-domain.mjs';
import { CONCEPT_TASKS } from './concept-monitor-tasks.mjs';
import { conceptMemberKey } from './concept-members.mjs';
import { createConceptKeywordManagement } from './concept-keyword-management.mjs';
import {
  conceptKeywordField,
  conceptKeywordProjection,
  conceptKeywordSearch,
  createConceptReadGate,
} from './concept-keyword-queries.mjs';

async function fixture() {
  const db = new PGlite();
  const statements = [];
  const query = (statement, values = []) => {
    statements.push(statement);
    assert.doesNotMatch(
      statement,
      /SELECT\s+(?:r\.)?data(?:\s|,)|SELECT\s+\*/i,
      'read endpoints must never return full keyword JSON',
    );
    return db.query(
      statement,
      values.map((value) =>
        value && typeof value === 'object' ? JSON.stringify(value) : value,
      ),
    );
  };
  const pool = { query };
  await db.exec(`CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL);
    CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL,revision integer DEFAULT 1);
    CREATE TABLE workspace_read_versions(collection text PRIMARY KEY,revision bigint DEFAULT 0);
    CREATE TABLE workspace_statistic_rows(kind text,market text,variant text,position integer,payload jsonb);`);
  const put = (name, value) =>
    query(
      'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=EXCLUDED.value,revision=workspace_documents.revision+1',
      [name, value],
    );
  await put(BATCH_SETTINGS, {
    revision: 7,
    aliases: { Old: 'Current' },
    keywordMembership: {
      Current: { addIds: ['k-0101'], removeIds: ['k-0002', 'k-0102'] },
    },
  });
  await put(CONCEPT_TASKS, {
    tasks: [
      { batch: 'Current', markets: ['US', 'MX'], hidden: false },
      { batch: 'Hidden', markets: ['US'], hidden: true },
    ],
  });
  await put(conceptMemberKey('ALL', 'Old', 'keywords'), {
    ids: ['k-0100', 'k-0102'],
  });
  await db.exec(`INSERT INTO research_keywords SELECT 'key-'||lpad(n::text,4,'0'),jsonb_build_object(
    'id','k-'||lpad(n::text,4,'0'),'term',CASE WHEN n=0 THEN 'literal %_! query' ELSE 'copper peptide '||n END,
    'termZh',CASE WHEN n%3=0 THEN '肌酸' ELSE '其他' END,'market',CASE WHEN n%2=0 THEN 'US' ELSE 'MX' END,
    'seedTerm','seed '||n,'batch',CASE WHEN n<100 THEN ' Old ' ELSE 'Other' END,'dataNature','collected',
    'trendHistoryPoints',jsonb_build_array(repeat('large history omitted',1000)),'sourceEvidence',repeat('not needed',1000))
    FROM generate_series(0,119) n;`);
  return {
    db,
    pool,
    put,
    statements,
    api: createConceptKeywordManagement({ pool, sql: (pg) => pg }),
  };
}

test('SQL pages 20/50/100 preserve aliases, authoritative members, overrides and revisions without large fields', async () => {
  const f = await fixture();
  try {
    const input = {
      action: 'server_concept_task_keywords',
      batch: 'Old',
      includeSelected: true,
    };
    const initial = await f.api.action(input);
    const legacy = await f.api.action({
      action: input.action,
      batch: input.batch,
    });
    assert.deepEqual(
      legacy.selectedKeywords,
      initial.selectedKeywords,
      'already-open clients without the new flag still receive the lightweight draft',
    );
    assert.equal(initial.pageSize, 20);
    assert.equal(initial.total, 120);
    assert.equal(initial.revision, 7);
    assert.equal(initial.selectedKeywords.length, 101);
    const selected = new Set(initial.selectedKeywords.map((row) => row.id));
    assert.ok(selected.has('k-0100') && selected.has('k-0101'));
    assert.ok(!selected.has('k-0002') && !selected.has('k-0102'));
    for (const row of [...initial.rows, ...initial.selectedKeywords])
      assert.deepEqual(
        Object.keys(row).sort(),
        [
          'id',
          'term',
          'termZh',
          'market',
          'seedTerm',
          'batch',
          'dataNature',
        ].sort(),
      );
    for (const pageSize of [20, 50, 100]) {
      const all = [];
      for (let page = 1; page <= Math.ceil(120 / pageSize); page++) {
        const result = await f.api.action({
          ...input,
          includeSelected: false,
          page,
          pageSize,
        });
        assert.equal(result.page, page);
        assert.equal(result.pageSize, pageSize);
        assert.equal(Object.hasOwn(result, 'selectedKeywords'), false);
        all.push(...result.rows.map((row) => row.id));
      }
      assert.deepEqual(
        all,
        Array.from(
          { length: 120 },
          (_, i) => `k-${String(i).padStart(4, '0')}`,
        ),
      );
    }
    const clamped = await f.api.action({
      ...input,
      includeSelected: false,
      page: 999,
      pageSize: 50,
    });
    assert.equal(clamped.page, 3);
    assert.equal(clamped.rows.length, 20);
    const searched = await f.api.action({
      ...input,
      includeSelected: false,
      search: '肌酸',
    });
    assert.equal(searched.total, 40);
    const literal = await f.api.action({
      ...input,
      includeSelected: false,
      search: '%_!',
    });
    assert.equal(literal.total, 1);
    assert.equal(literal.rows[0].id, 'k-0000');
    assert.ok(
      f.statements.some((statement) =>
        /LIMIT \$\d+ OFFSET \$\d+/.test(statement),
      ),
    );
    await f.put(BATCH_SETTINGS, {
      revision: 8,
      aliases: { Old: 'Current' },
      keywordMembership: { Current: { addIds: [], removeIds: ['k-0000'] } },
    });
    assert.equal(
      (await f.api.action(input)).revision,
      8,
      'completed results cannot hide membership changes',
    );
    await f.db.query(
      'INSERT INTO research_keywords(natural_key,data) VALUES($1,$2)',
      [
        'new-key',
        JSON.stringify({ id: 'new', term: 'newly saved', market: 'VN' }),
      ],
    );
    assert.equal(
      (await f.api.action(input)).total,
      121,
      'raw authoritative writes are visible before index publication',
    );
    await assert.rejects(
      f.api.action({ ...input, batch: 'Hidden' }),
      /已不存在/,
    );
  } finally {
    await f.db.close();
  }
});

test('seed matching reads only names and keeps all-market NFKC/plural identity rules', async () => {
  const f = await fixture();
  try {
    const result = await f.api.action({
      action: 'server_concept_seed_match',
      keywords: ['COPPER--PEPTIDES 1', 'new seed', 'ＮＥＷ  seed'],
    });
    assert.deepEqual(result, {
      keywords: ['new seed'],
      existingKeywords: ['COPPER--PEPTIDES 1'],
    });
    const statement = f.statements.find((value) =>
      / AS term FROM research_keywords/.test(value),
    );
    assert.ok(statement);
    assert.doesNotMatch(statement, /termZh|trendHistoryPoints|sourceEvidence/);
  } finally {
    await f.db.close();
  }
});

test('read gate shares matching in-flight work, bounds concurrency/queue and never caches completed or failed reads', async () => {
  const gate = createConceptReadGate({ concurrency: 2, maxQueued: 1 });
  let active = 0,
    peak = 0,
    calls = 0;
  const release = [];
  const work = async () => {
    calls++;
    active++;
    peak = Math.max(peak, active);
    await new Promise((done) => release.push(done));
    active--;
    return calls;
  };
  const first = gate.run('same', work);
  const duplicate = gate.run('same', work);
  assert.equal(first, duplicate);
  const second = gate.run('other', work);
  const queued = gate.run('queued', work);
  await assert.rejects(
    gate.run('overflow', work),
    (error) => error.status === 503,
  );
  await new Promise((done) => setImmediate(done));
  assert.equal(calls, 2);
  release.splice(0).forEach((done) => done());
  await new Promise((done) => setImmediate(done));
  assert.equal(calls, 3);
  release.splice(0).forEach((done) => done());
  await Promise.all([first, duplicate, second, queued]);
  assert.equal(peak, 2);
  assert.equal(await gate.run('same', async () => 'fresh'), 'fresh');
  await assert.rejects(
    gate.run('failure', async () => {
      throw Error('synthetic');
    }),
    /synthetic/,
  );
  assert.equal(await gate.run('failure', async () => 'recovered'), 'recovered');
});

test('new membership, registry, keyword and published revisions cannot inherit an older in-flight list', async () => {
  const state = { settings: 7, registry: 1, keywords: 1, published: 1 };
  let countCalls = 0,
    blockNext = false,
    unblock,
    started;
  const waiting = () =>
    new Promise((resolve) => {
      started = resolve;
    });
  const pool = {
    async query(statement, params = []) {
      if (statement.includes('FROM workspace_read_versions'))
        return {
          rows: ['keywords', 'published'].map((collection) => ({
            collection,
            revision: state[collection],
          })),
        };
      if (statement.includes('revision AS document_revision'))
        return {
          rows: [
            {
              name: BATCH_SETTINGS,
              document_revision: state.settings,
              value_revision: String(state.settings),
            },
            {
              name: CONCEPT_TASKS,
              document_revision: state.registry,
              value_revision: null,
            },
          ],
        };
      if (statement === 'SELECT value FROM workspace_documents WHERE name=$1')
        return {
          rows: [
            {
              value:
                params[0] === BATCH_SETTINGS
                  ? { revision: state.settings }
                  : { tasks: [{ batch: 'A', markets: ['US'], hidden: false }] },
            },
          ],
        };
      if (statement.startsWith('SELECT COUNT(*)')) {
        countCalls++;
        if (blockNext) {
          blockNext = false;
          started();
          await new Promise((resolve) => {
            unblock = resolve;
          });
        }
        return { rows: [{ total: 0 }] };
      }
      return { rows: [] };
    },
  };
  const api = createConceptKeywordManagement({ pool, sql: (pg) => pg });
  const input = {
    action: 'server_concept_task_keywords',
    batch: 'A',
    includeSelected: false,
  };
  for (const key of ['settings', 'registry', 'keywords', 'published']) {
    blockNext = true;
    const held = waiting();
    const previousRevision = state.settings;
    const oldRead = api.action(input);
    await held;
    state[key]++;
    const before = countCalls;
    const fresh = await api.action(input);
    assert.equal(
      countCalls,
      before + 1,
      `${key} changes start new work instead of sharing the blocked old read`,
    );
    assert.equal(fresh.revision, state.settings);
    unblock();
    assert.equal((await oldRead).revision, previousRevision);
  }
});

test('MySQL scalar projections and repeated search placeholders remain adapter-safe', () => {
  const mysql = (_pg, value) => value;
  const query = conceptKeywordSearch(mysql, '肌酸%_!');
  const statement = `SELECT ${conceptKeywordProjection(mysql)} FROM research_keywords r WHERE ${query.where} AND ${conceptKeywordField(mysql, 'id')}=$2 ORDER BY natural_key LIMIT $3 OFFSET $4`;
  const params = [...query.values, 'k', 100, 200];
  const bound = [];
  const adapted = statement.replaceAll(/\$(\d+)/g, (_match, position) => {
    bound.push(params[Number(position) - 1]);
    return '?';
  });
  assert.match(adapted, /JSON_OBJECT/);
  assert.match(adapted, /JSON_EXTRACT/);
  assert.doesNotMatch(adapted, /->>|::|jsonb_|SELECT\s+r\.data\s/);
  assert.deepEqual(
    bound,
    Array(5).fill('%肌酸!%!_!!%').concat(['k', 100, 200]),
  );
});
