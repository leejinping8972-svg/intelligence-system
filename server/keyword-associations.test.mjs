/* oxlint-disable vitest/no-import-node-test -- Server tests run directly with Node's test runner. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

import {
  associationTerms,
  ensureDirectKeywords,
} from './keyword-associations.mjs';

test('associationTerms keeps exact persisted query evidence and ignores unrelated text', () => {
  assert.deepEqual(
    associationTerms({
      market: 'US',
      title: 'Magnesium Gummies',
      query: ' Magnesium   Gummies ',
      queryTerms: ['magnesium gummies', 'sleep support'],
      resourceEvidence: { queryTerms: ['sleep support', 'ignored?'] },
      sourceEvidence: [
        { keyword: 'magnesium gummies' },
        { query: 'sleep support' },
      ],
    }),
    ['Magnesium Gummies', 'magnesium gummies', 'sleep support', 'ignored?'],
  );
});

test('ensureDirectKeywords inserts only missing normalized terms and reuses existing records', async () => {
  const db = new PGlite();
  const connection = {
    query: (statement, params = []) =>
      db.query(
        statement,
        params.map((value) =>
          value && typeof value === 'object' ? JSON.stringify(value) : value,
        ),
      ),
  };
  try {
    await db.exec(
      'CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb); CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb,updated_at timestamptz DEFAULT now()); BEGIN',
    );
    const first = await ensureDirectKeywords({
      connection,
      sql: (postgres) => postgres,
      terms: ['  Magnesium   Gummies ', 'magnesium gummies'],
      market: 'US',
    });
    const second = await ensureDirectKeywords({
      connection,
      sql: (postgres) => postgres,
      terms: ['magnesium gummy', 'GHK-Cu', 'GHK Cu'],
      market: 'US',
    });
    assert.equal(first.length, 1);
    assert.equal(first[0].id, second[0].id);
    assert.equal(
      (
        await db.query(
          'SELECT count(*)::integer AS count FROM research_keywords',
        )
      ).rows[0].count,
      2,
    );
    assert.equal(first[0].term, 'magnesium gummies');
    assert.equal(
      second.filter((row) => row.term.toLowerCase().includes('ghk')).length,
      1,
    );
    await db.exec('COMMIT');
  } finally {
    await db.close();
  }
});
