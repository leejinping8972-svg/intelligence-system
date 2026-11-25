import assert from 'node:assert/strict';
import test from 'node:test';

import { PGlite } from '@electric-sql/pglite';

import { withProductKeywordLinks } from './product-keyword-links.mjs';

test('product pages resolve referenced keywords beyond facet limits without cross-market labels or stored writes', async () => {
  const db = new PGlite();
  try {
    await db.exec(
      'CREATE TABLE workspace_read_rows(collection text,id text,market text,payload jsonb)',
    );
    await db.query(
      `INSERT INTO workspace_read_rows SELECT 'keywords','k'||i,'US',jsonb_build_object('term','Term '||i,'termZh','关键词'||i) FROM generate_series(1,2005) i`,
    );
    await db.query(
      `INSERT INTO workspace_read_rows VALUES('keywords','mexico','MX','{"term":"Mexico only"}')`,
    );
    const statements = [];
    const pool = {
      query: (statement, values) => {
        statements.push({ statement, values });
        return db.query(statement, values);
      },
    };
    const products = [
      { id: 'p', market: 'US', keywordIds: ['k2005', 'k1', 'k2005', 'deleted', 'mexico'] },
      { id: 'empty', market: 'US' },
    ];
    const original = structuredClone(products);
    const rows = await withProductKeywordLinks(products, pool, (pg) => pg);
    assert.deepEqual(rows[0].linkedKeywords, [
      { id: 'k2005', market: 'US', term: 'Term 2005', termZh: '关键词2005' },
      { id: 'k1', market: 'US', term: 'Term 1', termZh: '关键词1' },
    ]);
    assert.deepEqual(rows[1].linkedKeywords, []);
    assert.deepEqual(products, original);
    assert.equal(statements.length, 1);
    assert.deepEqual(statements[0].values, ['k2005', 'k1', 'deleted', 'mexico']);
    assert.match(statements[0].statement, /^SELECT id,market,/);
    assert.doesNotMatch(statements[0].statement, /LIMIT|SELECT \*/i);
    assert.equal(
      statements.some(({ statement }) => /INSERT|UPDATE|DELETE/.test(statement)),
      false,
    );
  } finally {
    await db.close();
  }
});

test('products without keyword references need no lookup', async () => {
  const rows = await withProductKeywordLinks(
    [{ id: 'p' }],
    {
      query() {
        throw Error('Unexpected SQL');
      },
    },
    (pg) => pg,
  );
  assert.deepEqual(rows[0].linkedKeywords, []);
});
