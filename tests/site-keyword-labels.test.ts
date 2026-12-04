import { describe, expect, it } from 'vitest';

import { siteKeywordFilterLabel, siteKeywordLabels } from '../apps/web-antd/src/views/intelligence/site-keyword-labels';

describe('effective site keyword labels', () => {
  it('resolves exact current-page names beyond facets and preserves IDs/source attribution', () => {
    const result = siteKeywordLabels({
      market: 'US',
      keywordIds: ['ghk', 'old', 'ghk', 'unavailable', 'foreign'],
      linkedKeywords: [
        { id: 'ghk', term: 'GHK Cu', termZh: '蓝铜肽', market: 'US' },
        { id: 'old', term: 'Advanced Liposomal Supplements', termZh: '', market: 'US' },
        { id: 'foreign', term: 'Other market', termZh: '', market: 'MX' },
      ],
      sourceKeywordLinks: [{ domain: 'source.example', siteId: 'source', keywordIds: ['old'], terms: ['Stale source text'] }],
    }, [{ value: 'old', label: 'Stale facet · US' }, { value: 'unavailable', label: 'Deleted name · US' }]);
    expect(result).toEqual([
      { id: 'ghk', label: '蓝铜肽', source: '' },
      { id: 'old', label: 'Advanced Liposomal Supplements', source: 'source.example' },
    ]);
    expect(result.map((keyword) => keyword.id)).toEqual(['ghk', 'old']);
  });

  it('retains local/older-server labels when precise page labels are absent', () => {
    expect(siteKeywordLabels({ market: 'US', keywordIds: ['legacy'] }, [{ value: 'legacy', label: 'Original term · US' }]))
      .toEqual([{ id: 'legacy', label: 'Original term', source: '' }]);
    expect(siteKeywordLabels({ market: 'US', keywordIds: [] }, [])).toEqual([]);
  });

  it('names a keyword deep link from the returned site when it is absent from facets', () => {
    const sites = [{ market: 'US' as const, linkedKeywords: [{ id: 'ghk', market: 'US' as const, term: 'GHK Cu', termZh: '蓝铜肽' }] }];
    expect(siteKeywordFilterLabel('ghk', sites, [])).toBe('蓝铜肽');
    expect(siteKeywordFilterLabel('legacy', [], [{ value: 'legacy', label: 'Original term · US' }])).toBe('Original term');
  });
});
