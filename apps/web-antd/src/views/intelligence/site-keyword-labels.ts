import type { Site } from './data';

export function siteKeywordFilterLabel(
  id: string,
  sites: Array<Pick<Site, 'linkedKeywords' | 'market'>>,
  options: Array<{ value: string; label: string }>,
) {
  for (const site of sites) {
    const keyword = site.linkedKeywords?.find((item) => item.id === id && item.market === site.market);
    if (keyword) return keyword.termZh || keyword.term;
  }
  return options.find((item) => item.value === id)?.label?.split(' · ')[0] || id;
}

// Exact page labels take precedence over capped filter options and old source
// descriptions. Keep each keyword ID intact for navigation and filtering.
export function siteKeywordLabels(
  site: Pick<Site, 'keywordIds' | 'linkedKeywords' | 'sourceKeywordLinks' | 'market'>,
  options: Array<{ value: string; label: string }>,
) {
  const resolved = new Map(site.linkedKeywords?.map((keyword) => [keyword.id, keyword]));
  return [...new Set(site.keywordIds || [])].flatMap((id) => {
    const keyword = resolved.get(id);
    if (site.linkedKeywords !== undefined && (!keyword || keyword.market !== site.market)) return [];
    const inherited = site.sourceKeywordLinks?.find((item) => item.keywordIds.includes(id));
    const index = inherited?.keywordIds.indexOf(id) ?? -1;
    const option = options.find((item) => item.value === id);
    const label = keyword
      ? keyword.termZh || keyword.term
      : inherited?.terms[index] || option?.label?.split(' · ')[0] || id;
    return [{ id, label, source: inherited?.domain || '' }];
  });
}
