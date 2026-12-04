import { describe, expect, it } from 'vitest';

import {
  keywordCollectionExport,
  keywordFirstCollectionLabel,
  keywordFirstCollectionTime,
} from '../apps/web-antd/src/views/intelligence/keyword-collection-time';

describe('keyword first and latest collection dates', () => {
  const first = '2026-11-01T01:02:03Z';
  const latest = '2026-12-04T02:03:04Z';

  it('shows the retained first date separately from a new collection', () => {
    const keyword = { firstSeenAt: first, collectedAt: latest };
    expect(keywordFirstCollectionLabel(keyword)).toBe('2026/11/01 09:02:03');
    expect(keywordCollectionExport(keyword)).toEqual({
      首次采集时间: first,
      最近采集时间: latest,
    });
  });

  it('uses a legacy saved collection date only when firstSeenAt is absent', () => {
    expect(keywordFirstCollectionTime({ collectedAt: first })).toBe(first);
    expect(keywordFirstCollectionLabel({ collectedAt: '2026-11-01' })).toBe('2026-11-01（仅日期）');
  });

  it('keeps explicit unknown or invalid first dates unknown after recapture', () => {
    for (const firstSeenAt of ['', undefined, 'invalid']) {
      const keyword = { firstSeenAt, collectedAt: latest };
      expect(keywordFirstCollectionLabel(keyword)).toBe('—');
      expect(keywordCollectionExport(keyword).首次采集时间).toBe('');
    }
  });

  it('does not invent first dates from missing or invalid legacy timestamps', () => {
    expect(keywordFirstCollectionTime({})).toBe('');
    expect(keywordFirstCollectionLabel({ collectedAt: 'invalid' })).toBe('—');
    expect(keywordCollectionExport({ collectedAt: 'invalid' })).toEqual({
      首次采集时间: '',
      最近采集时间: '',
    });
  });
});
