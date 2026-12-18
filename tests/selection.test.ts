import type { Product } from '../apps/web-antd/src/views/intelligence/data';
import type { IngredientFinding } from '../apps/web-antd/src/views/intelligence/discovery-monitors';
import type { Word } from '../apps/web-antd/src/views/intelligence/selection/demand';

import { describe, expect, it } from 'vitest';

import {
  demandIndex,
  inspectWord,
  mergeWords,
  percent,
} from '../apps/web-antd/src/views/intelligence/selection/demand';
import {
  calculate,
  fromIngredient,
  fromProduct,
  inScope,
  newCosts,
  safeUrl,
} from '../apps/web-antd/src/views/intelligence/selection/leads';

const date = '2026-12-02T01:00:00Z';
const period = (n: number) => [n, n, n];
const rising = [
  ...period(0.5),
  ...period(0.5),
  ...period(0.25),
  ...period(0.75),
];
const falling = [
  ...period(0.5),
  ...period(0.5),
  ...period(0.75),
  ...period(0.25),
];
const word = (
  term: string,
  volume?: number,
  values = rising,
  at = date,
): Word & { metrics: NonNullable<Word['metrics']> } => ({
  market: 'US',
  term,
  metrics: {
    source: 'Semrush MCP · phrase_this',
    market: 'US',
    database: 'us',
    collectedAt: at,
    monthlySearchVolume: volume,
    searchTrend: {
      version: 1,
      status: 'collected',
      scale: 'relative_0_1',
      report: 'phrase_this',
      collectedAt: at,
      values,
    },
  },
});
describe('whole concept demand', () => {
  it('the high volume word decides the sign despite more rising terms', () => {
    const d = demandIndex(
      [word('large', 800, falling), word('small', 100), word('tiny', 100)],
      'US',
    );
    expect(d.sufficient).toBe(true);
    expect(d.volume).toBe(1000);
    expect(d.before).toBeCloseTo(130);
    expect(d.after).toBeCloseTo(70);
    expect(d.valid.map((r) => r.weight)).toEqual([0.8, 0.1, 0.1]);
    expect(d.change).toBeCloseTo((70 / 130 - 1) * 100);
    expect(percent(d.change)).toBe('-46.2%');
    expect(d.valid.every((w) => w.contribution !== null)).toBe(true);
    expect(d.valid.reduce((n, w) => n + Number(w.contribution), 0)).toBeCloseTo(
      Number(d.change),
    );
    expect(d.series.reduce((a, b) => a + b, 0) / 12).toBeCloseTo(100);
  });
  it('normalizes each relative curve, then compares equal contiguous windows', () => {
    const terms = [
      word('a', 300),
      word(
        'b',
        600,
        rising.map((n) => n / 2),
      ),
    ];
    expect(demandIndex(terms, 'US').change).toBeCloseTo(200);
    expect(demandIndex(terms, 'US', 6).change).toBeCloseTo(0);
    const zero = rising.map((v, i) => (i < 9 ? 0 : v));
    expect(
      demandIndex([word('a', 2, zero), word('b', 4, zero)], 'US').change,
    ).toBeNull();
  });
  it('deduplicates singulars and dashes, shares only one weight, keeps both sources and product links', () => {
    const rows = mergeWords(
      [
        {
          ...word('creatine-gummy', 100, falling, '2026-11-14'),
          id: 'original',
          productIds: ['1'],
          paths: ['seed'],
        },
        {
          ...word('Creatine Gummies', 300),
          paths: ['related'],
          productIds: ['2'],
        },
      ],
      'US',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.volume).toBe(300);
    expect(rows[0]?.id).toBe('original');
    expect(rows[0]?.paths).toEqual(['seed', 'related']);
    expect(rows[0]?.productIds).toEqual(['1', '2']);
    const d = demandIndex(rows, 'US');
    expect(d.series).toEqual([]);
    expect(d.change).toBeNull();
    expect(d.valid[0]?.weight).toBeNull();
  });
  it('rejects absent, sparse, all-zero and incompatible series without inventing demand', () => {
    const other = word('wrong', 900);
    other.metrics.database = 'mx';
    const mixed = word('mixed', 40);
    mixed.metrics.collectedAt = '2026-11-13';
    const foreign = word('another country', 500);
    foreign.market = 'MX';
    const social = word('social', 60);
    social.metrics.source = 'Google Trends';
    const d = demandIndex(
      [
        other,
        mixed,
        foreign,
        social,
        word('missing'),
        word('zero', 0),
        word('sparse', 50, [0.7]),
        word(
          'invalid',
          30,
          Array.from({ length: 12 }, () => 0),
        ),
        word('ok', 80),
      ],
      'US',
    );
    expect(d.valid).toHaveLength(1);
    expect(d.series).toEqual([]);
    expect(d.coverage).toBeCloseTo(0.4);
    expect(d.known).toBe(200);
    expect(d.rows).toHaveLength(8);
    expect(inspectWord(mixed, 'US').reason).toContain('采集月不同');
    expect(inspectWord(other, 'US').volume).toBeNull();
  });
  it('does not splice different monthly observations', () => {
    const older = [
      word('old', 750, rising, '2026-11-30'),
      word('stable', 300, falling, '2026-11-10'),
    ];
    const recent = word('one', 1);
    const latest = [recent, word('two', 2)];
    const first = demandIndex([...older, recent], 'US');
    expect(first.snapshot).toBe('2026-11');
    expect(first.volume).toBe(1050);
    expect(demandIndex([...older, ...latest], 'US').volume).toBe(3);
  });
});
describe('pre-concept evidence', () => {
  it('prefers the actual ingredient and form, ignoring brand, pack size, and generic roots', () => {
    const p = {
      id: 'p',
      market: 'US',
      title: 'Brand Creatine Gummies – Berry 90 Count',
      brand: 'Brand',
      ingredient: 'Creatine',
      ingredientZh: '肌酸',
    } as Product;
    const lead = fromProduct(p);
    expect(lead.scope).toBe('Creatine gummies');
    expect(lead.seeds).toEqual(['Creatine gummies']);
    expect(lead.name).toBe('肌酸软糖');
    expect(inScope('sugar free creatine-gummy', lead.scope)).toBe(true);
    expect(inScope('creatine powder', lead.scope)).toBe(false);
    expect(inScope('creatine gummies vs capsules', lead.scope)).toBe(false);
    expect(inScope('creatine monohydrate gummies', lead.scope)).toBe(true);
  });
  it('drops pack sizes and includes a shorter ingredient lookup when a complex is named', () => {
    const lead = fromProduct({
      id: 'product',
      market: 'US',
      ingredient: 'Urolithin A Complex',
      title:
        'Urolithin A Premium 6-in-1 Supplement 2275 mg, 180 Softgels, 3-Month Supply',
    } as Product);
    expect(lead.seeds).toEqual(['Urolithin A Complex softgels', 'Urolithin A']);
    expect(lead.scope).toBe('Urolithin A Complex softgels');
    expect(inScope('Urolithin A powder', lead.scope)).toBe(false);
  });
  it('respects brand word boundaries and tokenizes punctuation in source excerpts', () => {
    const lead = fromProduct({
      id: 'p',
      market: 'US',
      title: 'Creatine Gummies, 30 ct',
      brand: 'Crea',
    } as Product);
    expect(lead.scope).toBe('Creatine gummies');
    const f = {
      id: 'i',
      name: 'Creatine',
      mentions: [{ quote: 'Creatine, in gummies, worked for me!' }],
    } as IngredientFinding;
    expect(fromIngredient(f, 'US').seeds).toEqual([
      'Creatine',
      'Creatine gummies',
    ]);
    expect(inScope('creatine gummies (powder blend)', 'creatine gummies')).toBe(
      false,
    );
  });
  it('does not attach a dosage form found only in a different sentence', () => {
    const f = {
      id: 'i',
      name: 'Creatine',
      mentions: [
        { quote: 'I tried creatine. Magnesium gummies work for me.' },
        { quote: 'Creatine powder is easy to carry.' },
      ],
    } as IngredientFinding;
    expect(fromIngredient(f, 'US').seeds).toEqual([
      'Creatine',
      'Creatine powder',
    ]);
    expect(fromIngredient({ ...f, mentions: [] }, 'US').seeds).toEqual([
      'Creatine',
    ]);
    expect(inScope('creatina en polvo', 'creatina gomitas')).toBe(false);
    expect(safeUrl('javascript:alert(1)')).toBe('');
  });
  it('does not substitute zero for missing costs and calculates break-even separately from margin target', () => {
    expect(calculate(newCosts())).toBeNull();
    const c = {
      price: 26.5,
      landed: 7.6,
      shipping: 4.2,
      rate: 15,
      ads: 5,
      returns: 0.8,
      target: 20,
    };
    const result = calculate(c);
    if (!result) throw new Error('expected a complete cost calculation');
    expect(result.net).toBeCloseTo(4.925);
    expect(result.margin).toBeCloseTo(18.5849);
    expect(result.breakEven).toBeCloseTo(9.925);
    expect(result.ceiling).toBeCloseTo(4.625);
    expect(calculate({ ...c, ads: 0 })?.net).toBeCloseTo(result.breakEven);
    expect(calculate({ ...c, target: null })?.ceiling).toBeNull();
    expect(calculate({ ...c, rate: 101 })).toBeNull();
    expect(calculate({ ...c, landed: null })).toBeNull();
  });
});
