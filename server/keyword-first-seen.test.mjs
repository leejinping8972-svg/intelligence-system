import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { cleanKeyword } from './domain.mjs';
import { mergeKeyword } from './keyword-data.mjs';
import { keywordFirstCollectionTime } from './keyword-first-seen.mjs';
import { createKeywordSaver } from './keyword-store.mjs';
import {
  ensureDirectKeywords,
  reconcileKeywordAssociations,
} from './keyword-associations.mjs';
import { projectRecord } from './workspace-reads.mjs';
import { conceptMonitorRows } from './concept-monitor-domain.mjs';

const old = '2026-10-20T00:00:00.000Z';
const recent = '2026-12-04T01:00:00.000Z';
const row = (patch = {}) => ({
  id: 'original',
  market: 'US',
  term: 'Copper Peptides',
  source: 'synthetic',
  collectedAt: old,
  ...patch,
});

test('first collection is immutable, historical dates survive refresh and unknown dates remain unknown', () => {
  for (const current of [row(), row({ firstSeenAt: old })]) {
    const merged = mergeKeyword(
      current,
      row({ firstSeenAt: recent, collectedAt: recent }),
    );
    assert.equal(merged.firstSeenAt, old);
    assert.equal(merged.collectedAt, recent);
    assert.equal(
      mergeKeyword(merged, row({ firstSeenAt: '2020-01-01T00:00:00Z' }), true)
        .firstSeenAt,
      old,
    );
  }
  for (const current of [
    row({ collectedAt: undefined }),
    row({ collectedAt: 'invalid' }),
    row({ firstSeenAt: '', collectedAt: old }),
  ]) {
    const merged = mergeKeyword(
      current,
      row({ firstSeenAt: recent, collectedAt: recent }),
    );
    assert.equal(merged.firstSeenAt, '');
    assert.equal(keywordFirstCollectionTime(merged), '');
    assert.equal(projectRecord('keywords', merged).data.firstSeenAt, '');
  }
  assert.equal(cleanKeyword(row({ firstSeenAt: 'invalid' })).firstSeenAt, '');
  assert.equal(projectRecord('keywords', row()).data.firstSeenAt, old);
  for (const input of [
    row({ firstSeenAt: '2026-11-01' }),
    row({ collectedAt: '2026-11-01' }),
  ]) {
    assert.equal(keywordFirstCollectionTime(input), '2026-11-01');
    assert.equal(
      projectRecord('keywords', input).data.firstSeenAt,
      '2026-11-01',
    );
  }
  assert.equal(
    cleanKeyword(row({ firstSeenAt: '2026-11-01' })).firstSeenAt,
    '2026-11-01',
  );
  for (const value of [
    '2026-02-30',
    '2026-02-30T00:00:00Z',
    '2026-13-01',
    'invalid',
  ]) {
    assert.equal(keywordFirstCollectionTime(row({ firstSeenAt: value })), '');
    assert.equal(cleanKeyword(row({ firstSeenAt: value })).firstSeenAt, '');
  }
});

test('concept daily and weekly membership use the first observation instead of latest recollection', () => {
  const now = Date.parse(recent);
  const members = [];
  const rows = conceptMonitorRows(
    {
      keywords: [
        row({ batch: 'A', firstSeenAt: old, collectedAt: recent }),
        row({
          id: 'new',
          term: 'new',
          batch: 'A',
          firstSeenAt: recent,
          collectedAt: recent,
        }),
        row({
          id: 'unknown',
          term: 'unknown',
          batch: 'A',
          firstSeenAt: '',
          collectedAt: recent,
        }),
      ],
    },
    now,
    (_batch, kinds) => members.push(kinds),
  );
  assert.equal(rows[0].keywords, 3);
  assert.equal(rows[0].keywordsToday, 1);
  assert.equal(rows[0].keywordsWeek, 1);
  assert.deepEqual(members[0].keywords.todayIds, ['new']);
  assert.equal(
    rows[0].collectedAt,
    recent,
    'latest update remains independent',
  );
  const early = conceptMonitorRows(
    { keywords: [row({ batch: 'A', firstSeenAt: '2026-12-04' })] },
    Date.parse('2026-12-04T03:00:00+08:00'),
  )[0];
  assert.equal(early.keywordsToday, 1);
  assert.equal(
    early.keywordsWeek,
    1,
    'date-only observations are Beijing calendar dates without an invented time',
  );
});

test('all saver paths reuse a market identity and legacy key; concurrent aliases keep links and first date', async () => {
  const db = new PGlite();
  await db.exec(
    'CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz DEFAULT now()); CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL,revision integer DEFAULT 1)',
  );
  let available = Promise.resolve();
  const execute = (statement, values = []) =>
    db.query(
      statement,
      values.map((v) => (v && typeof v === 'object' ? JSON.stringify(v) : v)),
    );
  const pool = {
    async connect() {
      const previous = available;
      let release;
      available = new Promise((resolve) => {
        release = resolve;
      });
      await previous;
      return { query: execute, release };
    },
    async query(...args) {
      const c = await pool.connect();
      try {
        return await c.query(...args);
      } finally {
        c.release();
      }
    },
  };
  const save = createKeywordSaver({ pool, sql: (pg) => pg });
  try {
    await pool.query(
      'INSERT INTO research_keywords(natural_key,data) VALUES($1,$2)',
      [
        'legacy-key-kept',
        row({
          favorite: true,
          reviewStatus: 'selected',
          productIds: ['p0'],
          siteIds: ['s0'],
        }),
      ],
    );
    const first = await save(
      row({
        id: 'new-random',
        term: 'COPPER--PEPTIDE',
        collectedAt: recent,
        firstSeenAt: recent,
        productIds: ['p1'],
      }),
    );
    assert.equal(first.id, 'original');
    assert.equal(first.term, 'Copper Peptides');
    assert.equal(first.firstSeenAt, old);
    assert.equal(first.favorite, true);
    const concurrent = await Promise.all(
      ['copper peptide', 'copper--peptides'].map((term, index) =>
        save(
          row({
            term,
            id: `concurrent-${index}`,
            collectedAt: recent,
            productIds: [`p${index + 2}`],
          }),
        ),
      ),
    );
    assert.ok(concurrent.every((r) => r.id === 'original'));
    const imported = await save(
      row({
        term: 'copper peptide',
        id: 'imported',
        firstSeenAt: recent,
        siteIds: ['s1'],
      }),
      true,
    );
    assert.equal(imported.id, 'original');
    assert.equal(imported.firstSeenAt, old);
    assert.deepEqual(imported.productIds, ['p0', 'p1', 'p2', 'p3']);
    assert.deepEqual(imported.siteIds, ['s0', 's1']);
    const persisted = (
      await pool.query('SELECT natural_key,data FROM research_keywords')
    ).rows;
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].natural_key, 'legacy-key-kept');
    const other = await save(
      row({
        id: 'foreign',
        market: 'MX',
        term: 'copper peptide',
        collectedAt: recent,
      }),
    );
    assert.equal(other.id, 'foreign');
    assert.equal(other.firstSeenAt, recent);
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const direct = await ensureDirectKeywords({
        connection: c,
        sql: (pg) => pg,
        terms: ['copper peptide'],
        market: 'US',
      });
      assert.equal(direct[0].id, 'original');
      assert.equal(direct[0].naturalKey, 'legacy-key-kept');
      await c.query(
        'INSERT INTO workspace_documents(name,value) VALUES($1,$2)',
        [
          'business:products:backfill',
          { id: 'backfill', market: 'US', query: 'copper peptide' },
        ],
      );
      const putDocument = (_table, name, value, _import, connection) =>
        connection.query(
          'UPDATE workspace_documents SET value=$2 WHERE name=$1',
          [name, value],
        );
      await reconcileKeywordAssociations({
        connection: c,
        sql: (pg) => pg,
        putDocument,
      });
      await c.query('COMMIT');
    } finally {
      c.release();
    }
    assert.equal(
      (
        await pool.query(
          'SELECT count(*)::integer AS count FROM research_keywords',
        )
      ).rows[0].count,
      2,
    );
    const stored = (
      await pool.query(
        'SELECT data FROM research_keywords WHERE natural_key=$1',
        ['legacy-key-kept'],
      )
    ).rows[0].data;
    assert.ok(stored.productIds.includes('backfill'));
    assert.equal(stored.firstSeenAt, old);
    await pool.query(
      'INSERT INTO research_keywords(natural_key,data) VALUES($1,$2)',
      [
        'unknown-time',
        row({ id: 'unknown', term: 'unknown time', collectedAt: undefined }),
      ],
    );
    const unknown = await save(
      row({ id: 'refresh', term: 'unknown time', collectedAt: recent }),
    );
    assert.equal(unknown.firstSeenAt, '');
    const newRow = await save(
      row({ id: 'brand-new', term: 'brand new', collectedAt: recent }),
    );
    assert.equal(newRow.firstSeenAt, recent);
    const noTime = await save(
      row({ id: 'new-no-time', term: 'no timestamp', collectedAt: undefined }),
    );
    assert.equal(noTime.firstSeenAt, '');
    for (const [key, id, term] of [
      ['duplicate-a', 'historical-a', 'duplicate acids'],
      ['duplicate-b', 'historical-b', 'duplicate acid'],
    ])
      await pool.query(
        'INSERT INTO research_keywords(natural_key,data) VALUES($1,$2)',
        [key, row({ id, term })],
      );
    await save(
      row({ id: 'new-duplicate', term: 'duplicate acid', collectedAt: recent }),
    );
    const historical = (
      await pool.query(
        "SELECT data FROM research_keywords WHERE natural_key IN ('duplicate-a','duplicate-b') ORDER BY natural_key",
      )
    ).rows;
    assert.deepEqual(
      historical.map((r) => r.data.id),
      ['historical-a', 'historical-b'],
      'historical IDs and referenced duplicate rows are retained',
    );
    assert.equal(
      (
        await pool.query(
          "SELECT count(*)::integer AS count FROM research_keywords WHERE data->>'term' LIKE 'duplicate%'",
        )
      ).rows[0].count,
      2,
    );
  } finally {
    await db.close();
  }
});
