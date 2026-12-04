import { validDiscoveryDate } from './discovery-newness.mjs';

export const normalizeKeywordFirstTime = (value) => {
  if (validDiscoveryDate(value) === undefined) return '';
  return value.length === 10 ? value : new Date(value).toISOString();
};

// An explicit empty value means the first observation is unknown. Once an old
// row with no timestamp is refreshed, its latest collection must not become a
// fabricated first observation. Untouched historical rows use their old date.
export function keywordFirstCollectionTime(record) {
  return Object.hasOwn(record, 'firstSeenAt')
    ? normalizeKeywordFirstTime(record.firstSeenAt)
    : normalizeKeywordFirstTime(record.collectedAt);
}
