import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { keywordIdentity } from './keyword-identity.mjs';
import { keywordListWinners } from './keyword-list-winners.mjs';

test('ranked winners preserve all historical priorities and market scope for 2500 spelling variants', async () => {
  const db = new PGlite();
  try {
    await db.exec('CREATE TABLE workspace_read_rows(collection text,id text,market text,review_status text,favorite integer,score double precision,payload jsonb)');
    const records = Array.from({ length: 2500 }, (_, n) => {
      const group = Math.floor(n / 5);
      const term = n % 2 ? `synthetic-${group} peptides` : `synthetic ${group} peptide`;
      return { id: `k-${String(n).padStart(4, '0')}`, market: n % 3 ? 'US' : 'MX',
        review_status: ['pending', 'selected', 'excluded', 'legacy', 'pending'][n % 5],
        favorite: n % 7 === 0 ? 1 : 0, score: n % 11 === 0 ? null : n % 100,
        payload: { term, ...(n % 17 ? { keywordIdentity: keywordIdentity(term) } : {}) } };
    });
    await db.query(`INSERT INTO workspace_read_rows SELECT 'keywords',x.id,x.market,x.review_status,x.favorite,x.score,x.payload
      FROM jsonb_to_recordset($1) AS x(id text,market text,review_status text,favorite integer,score double precision,payload jsonb)`, [JSON.stringify(records)]);
    const rank = row => row.review_status === 'selected' ? 2 : row.review_status === 'excluded' ? 0 : 1;
    const better = (d, r) => rank(d) > rank(r) || d.review_status === r.review_status &&
      (d.favorite > r.favorite || d.favorite === r.favorite &&
        ((d.score ?? -1) > (r.score ?? -1) || (d.score ?? -1) === (r.score ?? -1) && d.id < r.id));
    const expected = records.filter(r => !records.some(d => d.market === r.market && keywordIdentity(d.payload.term) === keywordIdentity(r.payload.term) && better(d, r)));
    for (const market of ['ALL', 'US', 'MX']) {
      const marketFilter = market === 'ALL' ? '' : ' AND r.market=$1';
      const actual = await db.query(`SELECT r.id FROM workspace_read_rows r WHERE r.collection='keywords'${marketFilter} AND ${keywordListWinners(pg => pg, market === 'ALL' ? '' : '$1')} ORDER BY r.id`, market === 'ALL' ? [] : [market]);
      assert.deepEqual(actual.rows.map(r => r.id), expected.filter(r => market === 'ALL' || r.market === market).map(r => r.id).sort());
    }
  } finally { await db.close(); }
});

test('MySQL query uses its JSON identity dialect and adapter-safe window parameters', () => {
  const query = keywordListWinners((_pg, mysql) => mysql, '$2');
  const params = ['keywords', 'US'];
  const values = [];
  const adapted = query.replaceAll(/\$(\d+)/g, (_, index) => { values.push(params[Number(index) - 1]); return '?'; });
  assert.deepEqual(values, ['US']);
  assert.match(adapted, /ROW_NUMBER\(\) OVER/);
  assert.match(adapted, /JSON_UNQUOTE\(JSON_EXTRACT/);
  assert.doesNotMatch(adapted, /->>|::|E'/);
});
