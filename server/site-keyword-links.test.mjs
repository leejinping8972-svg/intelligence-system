import assert from 'node:assert/strict';
import test from 'node:test';

import { PGlite } from '@electric-sql/pglite';

import { withSiteKeywordLinks } from './site-keyword-links.mjs';
import { createWorkspaceReads } from './workspace-reads.mjs';

async function fixture() {
  const db = new PGlite();
  await db.exec(`CREATE TABLE workspace_read_rows(collection text,id text,market text,payload jsonb);
    CREATE TABLE workspace_read_links(collection text,id text,relation text,target text);`);
  const statements = [];
  return {
    db,
    statements,
    pool: {
      query(statement, values) {
        statements.push({ statement, values });
        return db.query(statement, values);
      },
    },
  };
}

test('sites expose valid saved links from both directions without changing source/provenance or inferring links', async () => {
  const { db, pool, statements } = await fixture();
  try {
    await db.query(`INSERT INTO workspace_read_rows VALUES
      ('sites','quicksilver','US','{}'),('sites','hitech','US','{}'),
      ('sites','demo-site','US','{"dataNature":"demo"}'),
      ('keywords','ghk','US','{"term":"GHK Cu","termZh":"蓝铜肽"}'),
      ('keywords','copper','US','{"term":"copper tripeptide 1"}'),
      ('keywords','old','US','{"term":"Advanced Liposomal Supplements"}'),
      ('keywords','foreign','MX','{"term":"Foreign keyword"}'),
      ('keywords','demo','US','{"term":"Demo keyword","dataNature":"demo"}'),
      ('keywords','empty','US','{"term":""}'),
      ('keywords','similar','US','{"term":"GHK-Cu"}')`);
    await db.query(`INSERT INTO workspace_read_links VALUES
      ('keywords','ghk','sites','quicksilver'),('keywords','ghk','sites','hitech'),
      ('keywords','copper','sites','quicksilver'),
      ('keywords','foreign','sites','quicksilver'),('keywords','demo','sites','quicksilver'),
      ('keywords','empty','sites','quicksilver'),('keywords','deleted','sites','quicksilver'),
      ('keywords','ghk','sites','demo-site'),('keywords','ghk','products','unrelated-site')`);
    const provenance = [{ domain: 'source.example', siteId: 'source', keywordIds: ['old'], terms: ['Original source query'] }];
    const records = [
      { id: 'quicksilver', market: 'US', keywordIds: ['old', 'old', 'ghk', 'foreign', 'demo', 'deleted'], sourceKeywordLinks: provenance },
      { id: 'hitech', market: 'US' },
      { id: 'unrelated-site', market: 'US', keywordIds: [] },
      { id: 'demo-site', market: 'US', dataNature: 'demo', keywordIds: ['ghk'] },
    ];
    const original = structuredClone(records);
    const result = await withSiteKeywordLinks(records, pool, (pg) => pg);
    assert.deepEqual(result.map((record) => record.keywordIds), [
      ['old', 'ghk', 'copper'], ['ghk'], [], [],
    ]);
    assert.deepEqual(result[0].linkedKeywords, [
      { id: 'old', market: 'US', term: 'Advanced Liposomal Supplements', termZh: '' },
      { id: 'ghk', market: 'US', term: 'GHK Cu', termZh: '蓝铜肽' },
      { id: 'copper', market: 'US', term: 'copper tripeptide 1', termZh: '' },
    ]);
    assert.deepEqual(result[0].sourceKeywordLinks, provenance);
    assert.deepEqual(records, original);
    assert.equal(statements.length, 2);
    assert.ok(statements.every(({ statement }) => /^SELECT/.test(statement)));
    assert.ok(statements.every(({ statement }) => !/SELECT\s+(?:\w+\.)?(?:payload|\*)\b/i.test(statement)));
  } finally {
    await db.close();
  }
});

test('exact labels survive facet limits and reverse relations are read in bounded pages', async () => {
  const { db, pool, statements } = await fixture();
  try {
    await db.query(`INSERT INTO workspace_read_rows VALUES('sites','s','US','{}')`);
    await db.query(`INSERT INTO workspace_read_rows SELECT 'keywords','k'||lpad(i::text,4,'0'),'US',jsonb_build_object('term','Term '||i,'termZh','词'||i) FROM generate_series(1,2005) i`);
    await db.query(`INSERT INTO workspace_read_links SELECT 'keywords','k'||lpad(i::text,4,'0'),'sites','s' FROM generate_series(1,1001) i`);
    const [site] = await withSiteKeywordLinks(
      [{ id: 's', market: 'US', keywordIds: ['k2005', 'k0001'] }], pool, (pg) => pg,
    );
    assert.equal(site.keywordIds.length, 1002);
    assert.equal(site.linkedKeywords.length, 1002);
    assert.equal(site.linkedKeywords[0].termZh, '词2005');
    assert.equal(new Set(site.keywordIds).size, site.keywordIds.length);
    assert.equal(site.keywordIds.includes('k1001'), true);
    assert.equal(site.keywordIds.includes('k1002'), false);
    assert.equal(statements.length, 4);
    assert.ok(statements.slice(0, 3).every(({ statement }) => /LIMIT 500/.test(statement)));
    assert.ok(statements.every(({ values }) => values.length <= 500));
  } finally {
    await db.close();
  }
});

test('empty input does not query and MySQL uses portable narrow-field SQL', async () => {
  const statements = [];
  const pool = { async query(statement, values) { statements.push({ statement, values }); return { rows: [] }; } };
  assert.deepEqual(await withSiteKeywordLinks([], pool, (pg) => pg), []);
  assert.equal(statements.length, 0);
  const result = await withSiteKeywordLinks([{ id: 's', market: 'US', keywordIds: ['k'] }], pool, (_pg, mysql) => mysql);
  assert.deepEqual(result[0].keywordIds, []);
  assert.deepEqual(result[0].linkedKeywords, []);
  assert.equal(statements.length, 2);
  assert.ok(statements.every(({ statement }) => /JSON_UNQUOTE\(JSON_EXTRACT/.test(statement)));
  assert.ok(statements.every(({ statement }) => !/->>|::/.test(statement)));
});

test('workspace export enrichment returns the same effective exact links without persisting them', async () => {
  const { db, pool, statements } = await fixture();
  try {
    await db.exec(`ALTER TABLE workspace_read_rows ADD COLUMN site_id text DEFAULT '';
      ALTER TABLE workspace_read_rows ADD COLUMN score double precision;
      CREATE TABLE workspace_documents(name text,value jsonb);
      CREATE TABLE workspace_read_versions(collection text,revision integer);
      CREATE TABLE workspace_read_dirty(kind text);`);
    await db.query(`INSERT INTO workspace_read_rows(collection,id,market,payload) VALUES
      ('sites','hitech','US','{"id":"hitech","market":"US","keywordIds":[]}'),
      ('keywords','ghk','US','{"term":"GHK Cu","termZh":"蓝铜肽"}')`);
    await db.query(`INSERT INTO workspace_read_links VALUES('keywords','ghk','sites','hitech')`);
    const saved = { id: 'hitech', market: 'US', keywordIds: [], brand: 'Hi-Tech' };
    await db.query(`INSERT INTO workspace_documents VALUES('business:sites:hitech',$1)`, [saved]);
    const reads = createWorkspaceReads({ pool, sql: (pg) => pg });
    const filtered = await reads.list({ collection: 'sites', market: 'US', keywordId: 'ghk' });
    assert.equal(filtered.total, 1);
    assert.equal(filtered.rows[0].id, 'hitech');
    assert.deepEqual(filtered.rows[0].keywordIds, ['ghk']);
    assert.equal(filtered.rows[0].linkedKeywords[0].termZh, '蓝铜肽');
    const result = await reads.exportRecords({ collection: 'sites', ids: ['hitech'] });
    assert.deepEqual(result.rows[0].keywordIds, ['ghk']);
    assert.equal(result.rows[0].linkedKeywords[0].termZh, '蓝铜肽');
    assert.deepEqual((await db.query(`SELECT value FROM workspace_documents`)).rows[0].value, saved);
    assert.ok(statements.every(({ statement }) => /^SELECT/.test(statement)));
  } finally {
    await db.close();
  }
});
