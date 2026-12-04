import type { Keyword } from './data';

import { collectionTimeLabel } from './resource-metadata';

type CollectionTimes = Pick<Keyword, 'firstSeenAt' | 'collectedAt'>;
const validTime = (value?: string) =>
  value && Number.isFinite(Date.parse(value)) ? value : '';

export function keywordFirstCollectionTime(keyword: CollectionTimes) {
  // Explicitly unknown first dates must stay unknown after a later collection.
  return validTime(
    Object.hasOwn(keyword, 'firstSeenAt')
      ? keyword.firstSeenAt
      : keyword.collectedAt,
  );
}

export function keywordFirstCollectionLabel(keyword: CollectionTimes) {
  const at = keywordFirstCollectionTime(keyword);
  return at ? collectionTimeLabel(at) : '—';
}

export function keywordCollectionExport(keyword: CollectionTimes) {
  return {
    首次采集时间: keywordFirstCollectionTime(keyword),
    最近采集时间: validTime(keyword.collectedAt),
  };
}
