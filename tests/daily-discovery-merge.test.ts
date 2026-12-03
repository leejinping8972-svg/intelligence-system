import { describe, expect, it } from 'vitest';

import { prepareDailyDiscoveryMerge } from '../apps/web-antd/src/views/intelligence/daily-discovery-merge';
import type { TrendPlan } from '../apps/web-antd/src/views/intelligence/keyword-social-trends';

describe('daily discovery merge preview', () => {
  it('preserves trend, site and TikTok choices while carrying the old discovery scope into an editable draft', () => {
    const current: TrendPlan = {
      comparisonVersion: 2, enabled: true, time: '10:00', sources: ['google'],
      markets: ['MX'], maxPages: 7, relatedSources: ['products', 'sites'],
      productProviders: ['tiktok_shop'], relatedProducts: 5, relatedAds: 5,
      relatedAdPages: 1, relatedSites: 3,
    };
    const previous = {
      enabled: true, time: '08:30', markets: ['US'], providers: ['sorftime'],
      maxPages: 2, maxAds: 12, perKeyword: 8,
    };
    const draft = prepareDailyDiscoveryMerge(current, previous);
    expect(draft).toMatchObject({
      sources: ['google'], markets: ['MX', 'US'], time: '08:30', maxPages: 7,
      relatedSources: ['products', 'sites', 'ads'], productProviders: ['tiktok_shop', 'sorftime'],
      relatedProducts: 8, relatedAds: 12, relatedAdPages: 2, relatedSites: 3, relatedAdStatus: 'ALL',
    });
    expect(current.markets).toEqual(['MX']);
    expect(previous.providers).toEqual(['sorftime']);
  });
  it('keeps both paused plans paused and avoids expanding a paused default market scope', () => {
    const draft = prepareDailyDiscoveryMerge({
      enabled: false, markets: ['US', 'MX', 'VN'], relatedSources: [], productProviders: ['semrush'],
    } as unknown as TrendPlan, {
      enabled: false, time: '09:00', markets: ['US'], providers: ['sorftime'],
      maxPages: 1, maxAds: 20, perKeyword: 10,
    });
    expect(draft.enabled).toBe(false);
    expect(draft.markets).toEqual(['US']);
    expect(draft.productProviders).toEqual(['sorftime']);
    expect(draft.sources).toEqual([]);
  });
  it('does not enable any of the paused default trend sources when importing an active discovery-only plan', () => {
    const draft = prepareDailyDiscoveryMerge({
      enabled: false, sources: ['google', 'tiktok', 'instagram', 'facebook'],
      markets: ['US', 'MX', 'VN'], relatedSources: [], productProviders: ['semrush'], relatedSites: 5,
    } as TrendPlan, {
      enabled: true, time: '09:00', markets: ['US'], providers: ['sorftime'],
      maxPages: 1, maxAds: 20, perKeyword: 10,
    });
    expect(draft.enabled).toBe(true);
    expect(draft.sources).toEqual([]);
    expect(draft.relatedSources).toEqual(['products', 'ads']);
    expect(draft.relatedSites).toBe(1);
  });
});
