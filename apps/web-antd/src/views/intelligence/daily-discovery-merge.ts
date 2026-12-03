import type { TrendPlan } from './keyword-social-trends';

export interface LegacyDailyPlan {
  enabled: boolean;
  time: string;
  markets: string[];
  providers: string[];
  maxPages: number;
  maxAds: number;
  perKeyword: number;
  updatedAt?: string;
  consolidatedTo?: string;
}

// This only prepares an editable draft. Loading settings never saves or enables
// a schedule; the normal budget confirmation is still required when saving.
export function prepareDailyDiscoveryMerge(current: TrendPlan, previous: LegacyDailyPlan): TrendPlan {
  return {
    ...current,
    enabled: current.enabled || previous.enabled,
    sources: current.enabled ? [...current.sources] : [],
    time: previous.time,
    markets: [...new Set([...(current.enabled ? current.markets : []), ...previous.markets])],
    relatedSources: [...new Set([...current.relatedSources, 'products', 'ads'])],
    productProviders: [...new Set([
      ...(current.relatedSources.includes('products') ? current.productProviders : []),
      ...previous.providers,
    ])],
    relatedProducts: previous.perKeyword,
    relatedAdPages: previous.maxPages,
    relatedAds: previous.maxAds,
    relatedAdStatus: 'ALL',
    relatedSites: current.relatedSources.some((kind) => ['ads', 'sites'].includes(kind)) ? current.relatedSites : 1,
  };
}
