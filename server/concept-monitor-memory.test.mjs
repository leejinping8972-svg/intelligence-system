import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { batchRecord } from './collection-batch-domain.mjs';
import {
  conceptMonitorGroups,
  conceptMonitorRows,
} from './concept-monitor-domain.mjs';
import {
  compactConceptRecord,
  conceptMonitorProjection,
} from './concept-monitor-records.mjs';
import { createConceptMonitor } from './concept-monitor.mjs';

const now = Date.parse('2026-12-04T01:00:00Z');
const today = '2026-12-03T16:00:00.000Z';
const old = '2026-12-03T15:59:59.999Z';
const sql = (pg) => pg;
const jsonParams = (values) =>
  values.map((value) =>
    value && typeof value === 'object' ? JSON.stringify(value) : value,
  );

test('SQL reads only concept dates and links from huge source payloads and keeps all market memberships', async () => {
  const db = new PGlite();
  const largeBody = 'not-a-summary-field-'.repeat(60_000);
  const state = {
    keywords: [
      {
        id: 'k1',
        market: 'US',
        batch: 'old-name',
        collectedAt: today,
        firstSeenAt: old,
        productIds: ['p1'],
        siteIds: ['s1'],
        metrics: { body: largeBody },
      },
      {
        id: 'k2',
        market: 'MX',
        batch: 'A',
        collectedAt: '2026-12-04',
        series: [largeBody],
      },
      {
        id: 'unknown',
        market: 'US',
        batch: 'A',
        firstSeenAt: '',
        collectedAt: today,
      },
      { id: 'removed', market: 'US', batch: 'A', collectedAt: today },
      { id: 'added', market: 'VN', collectedAt: today },
      {
        id: 'demo',
        market: 'US',
        batch: 'demo',
        collectedAt: today,
        dataNature: 'demo',
      },
    ],
    sites: [
      {
        id: 's1',
        market: 'US',
        keywordIds: ['k1'],
        sourceEvidence: [
          { collectedAt: 'invalid', body: largeBody },
          { collectedAt: old, body: largeBody },
          { collectedAt: today, body: largeBody },
        ],
        lastCollectedAt: 'invalid',
      },
    ],
    products: [
      {
        id: 'p1',
        market: 'US',
        keywordIds: ['k1'],
        siteId: 's1',
        firstSeenAt: today,
        lastCollectedAt: old,
        sourceContent: { collectedAt: today, body: largeBody },
        sourceMetrics: { collectedAt: 'invalid', history: [largeBody] },
      },
      {
        id: 'via-site',
        market: 'US',
        siteId: 's1',
        discovery: { firstSeenAt: old, body: largeBody },
        sourceMetrics: { collectedAt: today, body: largeBody },
      },
      {
        id: 'foreign',
        market: 'VN',
        keywordIds: ['k1'],
        firstSeenAt: today,
        lastCollectedAt: today,
      },
    ],
    ads: [
      {
        id: 'ad1',
        market: 'US',
        keywordIds: ['k1'],
        siteIds: ['s1'],
        productId: 'p1',
        collectionBatches: ['A', 'old-name', 'ad-only'],
        firstSeenAt: old,
        lastCollectedAt: today,
        copy: largeBody,
      },
      {
        id: 'from-site',
        market: 'US',
        siteIds: ['s1'],
        discovery: { firstSeenAt: today, history: largeBody },
        lastCollectedAt: today,
      },
      {
        id: 'solo',
        market: 'VN',
        collectionBatches: ['solo'],
        firstSeenAt: '2026-12-05T00:00:00Z',
        lastCollectedAt: today,
      },
    ],
  };
  const aliases = { 'old-name': 'A' };
  const membership = new Map([
    ['A', { addIds: new Set(['added']), removeIds: new Set(['removed']) }],
  ]);
  const compact = {};
  try {
    await db.exec('CREATE TABLE source_rows(id text,payload jsonb)');
    for (const [kind, values] of Object.entries(state)) {
      compact[kind] = [];
      for (const value of values) {
        await db.query('DELETE FROM source_rows');
        await db.query('INSERT INTO source_rows VALUES($1,$2)', [
          value.id,
          JSON.stringify(value),
        ]);
        const statement = `SELECT ${conceptMonitorProjection(sql, kind)} AS payload FROM source_rows`;
        const projected = (await db.query(statement)).rows[0].payload;
        assert.ok(
          JSON.stringify(projected).length < 1800,
          `${kind} projection included source bodies`,
        );
        assert.ok(!JSON.stringify(projected).includes('not-a-summary-field'));
        compact[kind].push(
          batchRecord(kind, compactConceptRecord(kind, projected), aliases),
        );
      }
    }
    const full = Object.fromEntries(
      Object.entries(state).map(([kind, values]) => [
        kind,
        values.map((value) => batchRecord(kind, value, aliases)),
      ]),
    );
    for (const market of ['ALL', 'US', 'MX', 'VN']) {
      const scoped = Object.fromEntries(
        Object.entries(full).map(([kind, values]) => [
          kind,
          market === 'ALL'
            ? values
            : values.filter((value) => value.market === market),
        ]),
      );
      const expectedMembers = new Map();
      const expected = conceptMonitorRows(
        scoped,
        now,
        (batch, members) => expectedMembers.set(batch, members),
        membership,
      );
      const generated = [
        ...conceptMonitorGroups(compact, now, membership, market),
      ];
      const actual = generated
        .map(({ row }) => row)
        .sort(
          (a, b) =>
            b.collectedAt.localeCompare(a.collectedAt) ||
            a.batch.localeCompare(b.batch),
        );
      assert.deepEqual(actual, expected, market);
      for (const { row, members } of generated)
        assert.deepEqual(
          members,
          expectedMembers.get(row.batch),
          `${market}/${row.batch}`,
        );
    }
    const a = conceptMonitorRows(compact, now, undefined, membership).find(
      (row) => row.batch === 'A',
    );
    assert.deepEqual([a.keywords, a.products, a.sites, a.ads], [4, 2, 1, 2]);
    assert.equal(a.keywordsToday, 2);
    assert.equal(
      a.sitesToday,
      0,
      'site first observation is the earliest valid source date',
    );
    assert.equal(
      compact.keywords.find((row) => row.id === 'k2').conceptFirstAt,
      '2026-12-04',
    );
    assert.equal(
      compact.keywords.find((row) => row.id === 'unknown').conceptFirstAt,
      '',
    );
    for (const kind of Object.keys(state)) {
      const mysql = conceptMonitorProjection((_pg, my) => my, kind);
      assert.ok(mysql.startsWith('JSON_OBJECT('));
      assert.ok(!/JSON_EXTRACT\(payload,'\$'\)/.test(mysql));
    }
  } finally {
    await db.close();
  }
});

test('background membership supplementation skips known IDs and projects only missing rows in <=200 ID batches', async () => {
  const db = new PGlite();
  const statements = [];
  const pool = {
    query(statement, params = []) {
      statements.push({ statement, params });
      return db.query(statement, jsonParams(params));
    },
    async connect() {
      return { query: (...args) => pool.query(...args), release() {} };
    },
  };
  const putDocument = (_table, name, value, _only, c) =>
    c.query(
      'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=EXCLUDED.value',
      [name, value],
    );
  const monitor = createConceptMonitor({ pool, sql, putDocument });
  try {
    await db.exec(`CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL);
      CREATE TABLE workspace_read_rows(collection text,id text,payload jsonb,PRIMARY KEY(collection,id));
      CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL);
      CREATE TABLE workspace_statistic_rows(kind text,market text,variant text,position integer,subtype text,payload jsonb,PRIMARY KEY(kind,market,variant,position));`);
    await pool.query('INSERT INTO workspace_read_rows VALUES($1,$2,$3)', [
      'keywords',
      'known',
      { id: 'known', market: 'US', batch: 'A', collectedAt: today },
    ]);
    await putDocument(
      '',
      'settings:collection-batches',
      { keywordMembership: { A: { addIds: ['known'], removeIds: [] } } },
      false,
      pool,
    );
    await pool.query('BEGIN');
    await monitor.rebuild(pool, 'known-only');
    await pool.query('COMMIT');
    assert.equal(
      statements.filter(({ statement }) =>
        statement.includes('FROM research_keywords'),
      ).length,
      0,
    );
    // A fresh monitor/marker is used only to exercise a new publication here.
    await pool.query(
      "DELETE FROM workspace_documents WHERE name='read:concept-monitor-version'",
    );
    const addedIds = [
      'known',
      ...Array.from({ length: 405 }, (_, index) => `missing-${index}`),
    ];
    await putDocument(
      '',
      'settings:collection-batches',
      { keywordMembership: { A: { addIds: addedIds, removeIds: [] } } },
      false,
      pool,
    );
    await db.exec(
      `INSERT INTO research_keywords SELECT 'legacy-'||n,jsonb_build_object('id','missing-'||n,'market','US','firstSeenAt','2026-12-04','collectedAt','2026-12-04','metrics',jsonb_build_object('body',repeat('x',4096))) FROM generate_series(0,404) n`,
    );
    const start = statements.length;
    await pool.query('BEGIN');
    await monitor.rebuild(pool, 'with-missing');
    await pool.query('COMMIT');
    const supplements = statements
      .slice(start)
      .filter(({ statement }) => statement.includes('FROM research_keywords'));
    assert.deepEqual(
      supplements.map(({ params }) => params.length),
      [200, 200, 5],
    );
    assert.ok(
      supplements.every(
        ({ statement, params }) =>
          statement.includes('jsonb_build_object') &&
          !statement.startsWith('SELECT data ') &&
          !params.includes('known'),
      ),
    );
    assert.equal((await monitor.read({})).rows[0].keywords, 406);
    assert.ok(
      statements
        .filter(({ statement }) =>
          statement.includes('FROM workspace_read_rows'),
        )
        .every(({ statement }) => statement.includes('jsonb_build_object')),
    );
  } finally {
    await db.close();
  }
});

test(
  'large concept relation aggregation completes within a 512 MB V8 heap',
  { timeout: 120_000 },
  async () => {
    const child = spawn(
      process.execPath,
      [
        '--max-old-space-size=512',
        fileURLToPath(
          new URL('./concept-monitor-pressure.fixture.mjs', import.meta.url),
        ),
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '',
      stderr = '';
    child.stdout.setEncoding('utf8').on('data', (part) => {
      stdout += part;
    });
    child.stderr.setEncoding('utf8').on('data', (part) => {
      stderr += part;
    });
    const exit = await new Promise((done, reject) => {
      child.on('error', reject);
      child.on('exit', done);
    });
    assert.equal(exit, 0, stderr);
    const result = JSON.parse(stdout.trim());
    assert.equal(result.records, 80_000);
    assert.equal(result.marketsPublished, 4);
    assert.ok(result.peakHeapMiB < 460, stdout);
    assert.ok(result.logicalFullPayloadMiB > 4000, stdout);
  },
);
