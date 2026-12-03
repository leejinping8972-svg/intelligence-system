import assert from 'node:assert/strict';
import test from 'node:test';

import { consolidateDailyDiscovery, DAILY_CONSOLIDATION, DAILY_DISCOVERY_PLAN } from './daily-plan-consolidation.mjs';
import { defaultDailyPlan } from './daily-discovery-domain.mjs';
import { advanceRelatedDaily, RELATED_RUN, relatedSubmission } from './keyword-related-daily.mjs';
import { advanceTrendQueue, enqueueTrendWork, trendAction } from './keyword-trends-engine.mjs';
import { defaultTrendPlan, trendDay, validateTrendPlan } from './keyword-trends-domain.mjs';

const now = Date.parse('2026-12-03T15:59:00Z'); // 23:59 Beijing; rollover is not UTC midnight.
const old = { ...defaultDailyPlan, enabled: true, updatedAt: 'old-version' };
const draft = { ...defaultTrendPlan, enabled: true, sources: ['google'], relatedSources: ['products', 'ads'], budgetAcknowledged: true };
const word = { id: 'qa', term: 'synthetic fiber', market: 'US', reviewStatus: 'selected', dataNature: 'collected' };
function fixture() {
  const values = new Map([[DAILY_DISCOVERY_PLAN, structuredClone(old)]]);
  const calls = [];
  const db = {
    read: async (name) => structuredClone(values.get(name)),
    write: async (name, value) => values.set(name, structuredClone(value)),
    list: async (prefix) => [...values].filter(([name]) => name.startsWith(prefix)).map(([name, value]) => ({ name, value: structuredClone(value) })),
    commitResult: async (fn) => {
      const saved = structuredClone(values);
      try { await fn(); } catch (error) {
        values.clear(); for (const [name, value] of saved) values.set(name, value);
        throw error;
      }
    },
  };
  return { values, calls, db, now, keywords: async () => [word],
    latestRelatedRun: async () => structuredClone([...values].filter(([name]) => name.startsWith(RELATED_RUN)).sort(([a], [b]) => b.localeCompare(a))[0]?.[1]),
    relatedKeyword: async () => word, findRelatedRequest: async () => undefined,
    relatedJob: async (id) => ({ id, status: 'completed', checkpoint: {} }),
    submitRelated: async (kind) => { calls.push(kind); return { id: 'new-job', status: 'queued', checkpoint: {} }; },
    submitGoogle: async () => { calls.push('google'); return { id: 'google-job' }; },
  };
}
const input = () => ({ dailyDiscoveryVersion: old.updatedAt, plan: structuredClone(draft) });

test('merge atomically pauses the old plan, preserves history, uses Beijing next day and is idempotent after a lost response', async () => {
  const io = fixture();
  io.values.set('discovery:daily:run:2026-12-03', { work: [{ status: 'running', jobId: 'accepted' }] });
  const result = await consolidateDailyDiscovery(input(), io);
  assert.equal(result.consolidation.effectiveDay, '2026-12-04');
  assert.equal(io.values.get(DAILY_DISCOVERY_PLAN).enabled, false);
  assert.deepEqual(io.values.get(DAILY_CONSOLIDATION).previousPlan, old);
  assert.equal(io.values.get('discovery:daily:run:2026-12-03').work[0].jobId, 'accepted');
  const retry = await consolidateDailyDiscovery({ ...input(), plan: { enabled: false } }, { ...io, now: now + 86_400_000 });
  assert.equal(retry.reused, true);
  assert.equal(retry.plan.enabled, true);
  assert.equal(retry.consolidation.effectiveDay, '2026-12-04');
  await trendAction({ action: 'server_keyword_trends_save', plan: draft }, { role: 'admin' }, io);
  assert.equal(io.values.get(DAILY_CONSOLIDATION).effectiveDay, '2026-12-04');
  assert.equal(io.calls.length, 0);
});

test('stale versions, missing budget and partial persistence leave both schedules unchanged', async () => {
  const io = fixture();
  await assert.rejects(consolidateDailyDiscovery({ ...input(), dailyDiscoveryVersion: 'stale' }, io), /已变化/);
  await assert.rejects(consolidateDailyDiscovery({ ...input(), plan: { ...draft, budgetAcknowledged: false } }, io), /确认/);
  const write = io.db.write;
  io.db.write = async (name, value) => { if (name === DAILY_DISCOVERY_PLAN) throw new Error('simulated storage failure'); return write(name, value); };
  await assert.rejects(consolidateDailyDiscovery(input(), io), /storage failure/);
  assert.deepEqual([...io.values], [[DAILY_DISCOVERY_PLAN, old]]);
});

test('migration day suppresses automatic work, preserves accepted child jobs and allows explicitly submitted manual trends', async () => {
  const io = fixture();
  await consolidateDailyDiscovery(input(), io);
  io.values.set(RELATED_RUN + trendDay(now), { day: trendDay(now), work: [
    { kind: 'products', status: 'running', jobId: 'accepted' },
    { kind: 'ads', status: 'pending', requestId: 'not-submitted' },
  ] });
  await advanceRelatedDaily(io);
  await advanceTrendQueue(io);
  assert.deepEqual(io.calls, []);
  const run = io.values.get(RELATED_RUN + trendDay(now));
  assert.equal(run.work[0].status, 'completed');
  assert.equal(run.work[1].status, 'skipped');
  await enqueueTrendWork(io.db, [word], draft, now, 'daily');
  await enqueueTrendWork(io.db, [word], { ...draft, sources: ['google'] }, now, 'manual');
  await advanceTrendQueue(io);
  assert.deepEqual(io.calls, ['google']);
});

test('unified schedules start at configured time on the next Beijing day without replaying old work', async () => {
  const io = fixture();
  await consolidateDailyDiscovery(input(), io);
  await advanceRelatedDaily({ ...io, now: Date.parse('2026-12-03T16:01:00Z') });
  await advanceTrendQueue({ ...io, now: Date.parse('2026-12-03T16:01:00Z') });
  assert.deepEqual(io.calls, []);
  const tomorrow = { ...io, now: Date.parse('2026-12-04T01:01:00Z') };
  await advanceRelatedDaily(tomorrow);
  await advanceTrendQueue(tomorrow);
  assert.deepEqual(io.calls, ['products', 'google']);
  assert.equal(io.values.get(RELATED_RUN + '2026-12-04').day, '2026-12-04');
});

test('unified ad discovery retains the legacy all-status option without changing existing active-only defaults', () => {
  const entry = { kind: 'ads', requestId: 'qa-request', keywordId: word.id };
  assert.equal(relatedSubmission({ plan: draft }, entry).adStatus, 'ACTIVE');
  assert.equal(relatedSubmission({ plan: { ...draft, relatedAdStatus: 'ALL' } }, entry).adStatus, 'ALL');
});

test('discovery-only migration never starts new trend sources and empty manual requests remain invalid', async () => {
  const io = fixture();
  const discoveryOnly = { ...draft, sources: [] };
  assert.deepEqual(validateTrendPlan(discoveryOnly).sources, []);
  assert.throws(() => validateTrendPlan({ ...discoveryOnly, relatedSources: [] }), /至少/);
  await consolidateDailyDiscovery({ ...input(), plan: discoveryOnly }, io);
  const tomorrow = { ...io, now: Date.parse('2026-12-04T01:01:00Z') };
  await advanceRelatedDaily(tomorrow);
  await advanceTrendQueue(tomorrow);
  assert.deepEqual(io.calls, ['products']);
  await assert.rejects(trendAction({ action: 'server_keyword_trends_collect', keywordIds: [word.id], plan: discoveryOnly, budgetAcknowledged: true }, { role: 'admin' }, io), /手动趋势采集/);
});
