import assert from 'node:assert/strict';
import test from 'node:test';

import { defaultTrendPlan } from './keyword-trends-domain.mjs';
import { trendAction } from './keyword-trends-engine.mjs';

test('monitor snapshots distinguish no plan from a saved pause and preserve enabled configuration without writing or collecting', async () => {
  const plans = [undefined, { ...defaultTrendPlan, enabled: false }, {
    ...defaultTrendPlan, enabled: true, time: '07:35', markets: ['US'], sources: ['google'],
    relatedSources: ['products'], productProviders: ['sorftime'], relatedProducts: 17,
  }];
  for (const savedPlan of plans) {
    const snapshot = await trendAction({ action: 'server_keyword_trends_snapshot', keywordIds: [] }, { role: 'admin' }, {
      now: Date.parse('2026-12-04T02:00:00Z'),
      keywords: async () => [],
      db: { read: async (name) => name === 'keyword-trends:plan' ? structuredClone(savedPlan) : undefined, list: async () => [], write: async () => assert.fail('opening a monitor must not write') },
    });
    assert.equal(snapshot.planConfigured, !!savedPlan);
    assert.deepEqual(snapshot.plan, savedPlan || defaultTrendPlan);
    assert.equal(snapshot.requiresPlanReview, false);
  }
});

test('legacy monitoring retains the prior time, markets and collection settings while explicitly requiring review', async () => {
  const savedPlan = { ...defaultTrendPlan, comparisonVersion: 1, enabled: true, time: '11:45', markets: ['MX'], sources: ['tiktok'], maxPages: 7, relatedSources: ['products', 'sites'], relatedProducts: 23 };
  const snapshot = await trendAction({ action: 'server_keyword_trends_snapshot' }, { role: 'admin' }, {
    keywords: async () => [],
    db: { read: async (name) => name === 'keyword-trends:plan' ? structuredClone(savedPlan) : undefined, list: async () => [], write: async () => assert.fail('legacy settings cannot be auto-enabled') },
  });
  assert.equal(snapshot.planConfigured, true);
  assert.equal(snapshot.requiresPlanReview, true);
  assert.deepEqual(snapshot.plan, { ...savedPlan, comparisonVersion: 2, enabled: false });
});
