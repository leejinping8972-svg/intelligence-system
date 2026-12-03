import { describe, expect, it, vi } from 'vitest';

import { parseConceptSeeds, useConceptSeedMatching } from '../apps/web-antd/src/views/intelligence/concept-seed-matching';

describe('concept seed matching', () => {
  it('uses the keyword library identity for case, hyphen, whitespace and known noun variants', () => {
    expect(parseConceptSeeds(' GHK–Cu\n ghk cu,creatine gummies，creatine gummy\n citrus\ndiabetes ')).toEqual(['GHK–Cu', 'creatine gummies', 'citrus', 'diabetes']);
  });

  it('keeps the removed words visible after checking the remaining text again', async () => {
    const match = vi.fn().mockResolvedValueOnce({ keywords: ['new ingredient'], existingKeywords: ['GHK-Cu'] }).mockResolvedValueOnce({ keywords: ['new ingredient'], existingKeywords: [] });
    const matcher = useConceptSeedMatching(match);
    expect(await matcher.filter('GHK-Cu\nnew ingredient')).toEqual(['new ingredient']);
    await matcher.filter('new ingredient');
    expect(matcher.existingKeywords.value).toEqual(['GHK-Cu']);
  });

  it('returns an empty list for all existing words, distinct from a failed check', async () => {
    const matcher = useConceptSeedMatching(async () => ({ keywords: [], existingKeywords: ['protein'] }));
    expect(await matcher.filter('protein')).toEqual([]);
    expect(matcher.existingKeywords.value).toEqual(['protein']);
    expect(matcher.error.value).toBe('');
  });

  it('preserves failures so submission can stop until the library was checked', async () => {
    const matcher = useConceptSeedMatching(async () => { throw new Error('关键词库暂时不可用'); });
    expect(await matcher.filter('new ingredient')).toBeNull();
    expect(matcher.error.value).toBe('关键词库暂时不可用');
    expect(matcher.busy.value).toBe(false);
  });

  it('discards a stale response after editing or closing without clearing a newer request', async () => {
    const finish: Array<(value: { keywords: string[]; existingKeywords: string[] }) => void> = [];
    const matcher = useConceptSeedMatching(() => new Promise((resolve) => finish.push(resolve)));
    const old = matcher.filter('old');
    matcher.reset();
    const current = matcher.filter('current');
    finish[0]?.({ keywords: [], existingKeywords: ['old'] });
    expect(await old).toBeNull();
    expect(matcher.busy.value).toBe(true);
    expect(matcher.existingKeywords.value).toEqual([]);
    finish[1]?.({ keywords: ['current'], existingKeywords: [] });
    expect(await current).toEqual(['current']);
    expect(matcher.busy.value).toBe(false);
  });
});
