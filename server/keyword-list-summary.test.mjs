import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspaceReads } from './workspace-reads.mjs';

test('searches and pages share market cards until published rows change; failures are retried', async () => {
  let revision = 1;
  let keywordRevision = 1;
  let summaries = 0;
  let fail = false;
  const pool = { async query(statement) {
    if (statement.includes('SUM(CASE WHEN r.grade')) {
      summaries += 1;
      if (fail) throw new Error('synthetic unavailable');
      await new Promise((resolve) => setImmediate(resolve));
      assert.match(statement, /review_status='selected' AND r.collection_status='completed'/);
      assert.match(statement, /review_status='selected' AND r.collection_status IN \('queued','running'\)/);
      return { rows: [{ total: 2500, priority: 36, pending: 0, selected: 32, completed: 12, active: 3 }] };
    }
    if (statement.includes('FROM workspace_read_versions')) return { rows: [{ collection: 'published', revision }, { collection: 'keywords', revision: keywordRevision }] };
    if (statement.includes('COUNT(*) AS total')) return { rows: [{ total: 0 }] };
    return { rows: [] };
  } };
  const reads = createWorkspaceReads({ pool, sql: pg => pg });
  const query = { collection: 'keywords', market: 'ALL', pageSize: 10 };
  const results = await Promise.all([
    reads.list({ ...query, search: '肌' }),
    reads.list({ ...query, search: '肌酸' }),
  ]);
  assert.equal(summaries, 1, 'concurrent searches share the in-flight aggregate');
  assert.equal(results[0].marketSummary.total, 2500);
  assert.equal(results[0].marketSummary.completed, 12);
  assert.equal(results[0].marketSummary.active, 3);
  await reads.list({ ...query, search: 'creatine', page: 2, sort: 'score' });
  assert.equal(summaries, 1, 'search and paging reuse completed cards');
  await reads.list({ ...query, market: 'US' });
  assert.equal(summaries, 2, 'markets retain independent summaries');
  revision += 1;
  await reads.list(query);
  assert.equal(summaries, 3, 'published projection changes invalidate the cards');
  revision += 1;
  fail = true;
  await assert.rejects(reads.list(query), /synthetic unavailable/);
  fail = false;
  await reads.list(query);
  assert.equal(summaries, 5, 'a failed summary does not poison the revision cache');
  keywordRevision += 1;
  await reads.list(query);
  assert.equal(summaries, 6, 'manual review changes invalidate cards without waiting for published indexing');
});
