import assert from 'node:assert/strict';
import test from 'node:test';
import { conceptMonitorGroups } from './concept-monitor-domain.mjs';

const now = Date.parse('2026-12-04T01:00:00Z');
const today = '2026-12-04T00:00:00Z';
const old = '2026-11-01T00:00:00Z';
const ids = (members, kind) => members[kind].ids.toSorted();

test('shared sites exclude 155 sibling products and unrelated ads while direct destinations remain', () => {
  // All identities and records are synthetic; no production documents are used.
  const siblingProducts = Array.from({ length: 155 }, (_, index) => ({
    id: `sibling-${index}`,
    market: 'US',
    siteId: 'shared-site',
    keywordIds: ['other-keyword'],
    firstSeenAt: today,
  }));
  const siblingAds = Array.from({ length: 7 }, (_, index) => ({
    id: `sibling-ad-${index}`,
    market: 'US',
    siteIds: ['shared-site'],
    keywordIds: ['other-keyword'],
    firstSeenAt: today,
  }));
  const state = {
    keywords: [
      {
        id: 'task-keyword',
        batch: 'Task',
        market: 'US',
        productIds: ['forward-product', 'deleted-product', 'foreign-product'],
        siteIds: ['shared-site', 'foreign-site'],
        firstSeenAt: old,
      },
      {
        id: 'other-keyword',
        batch: 'Other task',
        market: 'US',
        siteIds: ['shared-site'],
        firstSeenAt: today,
      },
    ],
    products: [
      ...siblingProducts,
      { id: 'forward-product', market: 'US', siteId: 'shared-site', firstSeenAt: old },
      {
        id: 'reverse-product', market: 'US', keywordIds: ['task-keyword'],
        siteId: 'no-keyword-site', firstSeenAt: old,
      },
      { id: 'ad-product', market: 'US', siteId: 'product-site', firstSeenAt: old },
      {
        id: 'foreign-product', market: 'VN', keywordIds: ['task-keyword'],
        siteId: 'foreign-site', firstSeenAt: today,
      },
    ],
    sites: [
      { id: 'shared-site', market: 'US', keywordIds: ['other-keyword'], firstSeenAt: old },
      { id: 'no-keyword-site', market: 'US', keywordIds: [], firstSeenAt: old },
      { id: 'landing-site', market: 'US', firstSeenAt: old },
      { id: 'product-site', market: 'US', firstSeenAt: old },
      { id: 'foreign-site', market: 'VN', keywordIds: ['task-keyword'], firstSeenAt: today },
    ],
    ads: [
      ...siblingAds,
      {
        id: 'keyword-ad', market: 'US', keywordIds: ['task-keyword'],
        productId: 'ad-product', siteIds: ['landing-site', 'foreign-site'], firstSeenAt: old,
      },
      {
        id: 'batch-ad', market: 'US', collectionBatches: ['Task'],
        productId: 'ad-product', siteIds: ['landing-site'], firstSeenAt: old,
      },
      {
        id: 'foreign-ad', market: 'VN', keywordIds: ['task-keyword'],
        productId: 'foreign-product', siteIds: ['foreign-site'], firstSeenAt: today,
      },
    ],
  };
  for (const market of ['ALL', 'US']) {
    const { row, members } = [...conceptMonitorGroups(state, now, new Map(), market)]
      .find((group) => group.row.batch === 'Task');
    assert.deepEqual(ids(members, 'keywords'), ['task-keyword']);
    assert.deepEqual(ids(members, 'products'), ['ad-product', 'forward-product', 'reverse-product']);
    assert.deepEqual(ids(members, 'ads'), ['batch-ad', 'keyword-ad']);
    assert.deepEqual(ids(members, 'sites'), ['landing-site', 'no-keyword-site', 'product-site', 'shared-site']);
    assert.deepEqual([row.keywords, row.products, row.ads, row.sites], [1, 3, 2, 4]);
    for (const kind of ['keywords', 'products', 'ads', 'sites']) {
      assert.deepEqual(members[kind].todayIds, [], `${market}/${kind} today must exclude sibling dates`);
      assert.deepEqual(members[kind].weekIds, [], `${market}/${kind} week must exclude sibling dates`);
    }
    assert.deepEqual(row.markets, ['US']);
  }
});

test('manual keyword membership resolves resources before following their destinations', () => {
  const state = {
    keywords: [
      { id: 'removed', batch: 'Task', market: 'US', siteIds: ['old-site'] },
      { id: 'added', batch: '', market: 'US', productIds: ['added-product'] },
    ],
    products: [
      { id: 'old-product', market: 'US', keywordIds: ['removed'], siteId: 'old-site' },
      { id: 'added-product', market: 'US', siteId: 'shared-site' },
      { id: 'sibling-product', market: 'US', siteId: 'shared-site' },
    ],
    sites: [
      { id: 'old-site', market: 'US', keywordIds: ['removed'] },
      { id: 'shared-site', market: 'US' },
    ],
    ads: [{ id: 'sibling-ad', market: 'US', siteIds: ['shared-site'] }],
  };
  const membership = new Map([
    ['Task', { addIds: new Set(['added']), removeIds: new Set(['removed']) }],
  ]);
  const { members } = [...conceptMonitorGroups(state, now, membership)][0];
  assert.deepEqual(ids(members, 'keywords'), ['added']);
  assert.deepEqual(ids(members, 'products'), ['added-product']);
  assert.deepEqual(ids(members, 'sites'), ['shared-site']);
  assert.deepEqual(ids(members, 'ads'), []);
  assert.equal(state.keywords[1].batch, '', 'membership does not rewrite source batch');
});

test('direct advertising batches retain their saved keyword origin without inheriting site siblings', () => {
  const state = {
    keywords: [{ id: 'source-keyword', market: 'US', batch: 'Source task' }],
    ads: [{
      id: 'source-ad', market: 'US', collectionBatches: ['Ad task'],
      keywordIds: ['source-keyword'], siteIds: ['shared-site'], productId: 'destination',
    }],
    products: [
      { id: 'destination', market: 'US', siteId: 'shared-site' },
      { id: 'sibling', market: 'US', siteId: 'shared-site' },
    ],
    sites: [{ id: 'shared-site', market: 'US' }],
  };
  const { members } = [...conceptMonitorGroups(state, now)]
    .find((group) => group.row.batch === 'Ad task');
  assert.deepEqual(ids(members, 'keywords'), ['source-keyword']);
  assert.deepEqual(ids(members, 'ads'), ['source-ad']);
  assert.deepEqual(ids(members, 'products'), ['destination']);
  assert.deepEqual(ids(members, 'sites'), ['shared-site']);
});
