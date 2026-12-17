import type { Keyword, Market } from '../data';

import { keywordIdentity } from '../../../../../../server/keyword-identity.mjs';
import { validSemrushTrend } from '../../../../../../server/semrush-keyword-trends.mjs';

export { keywordIdentity };

export type Word = Partial<
  Pick<
    Keyword,
    | 'batch'
    | 'collectedAt'
    | 'id'
    | 'metrics'
    | 'productIds'
    | 'seedTerm'
    | 'source'
    | 'termZh'
  >
> &
  Pick<Keyword, 'market' | 'term'> & {
    paths?: string[];
    message?: string;
  };
export type WordRow = Word & {
  key: string;
  volume: null | number;
  curve: number[];
  snapshot: string;
  change: null | number;
  weight: null | number;
  contribution: null | number;
  reason: string;
  before: number;
  after: number;
};
const mean = (values: number[]) =>
  values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 0;
const month = (date?: string) => {
  const t = Date.parse(date || '');
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 7) : '';
};
function compare(values: number[], span: number) {
  const before = mean(values.slice(-2 * span, -span));
  const after = mean(values.slice(-span));
  return {
    before,
    after,
    change: before > 0 ? 100 * (after / before - 1) : null,
  };
}
export function inspectWord(
  word: Word,
  market: Market,
  span: 3 | 6 = 3,
): WordRow {
  const m = word.metrics;
  const trend = m?.searchTrend;
  const source =
    m?.market === market &&
    /semrush/i.test(m.source || '') &&
    (!m.database || String(m.database).toUpperCase() === market);
  const volume =
    source && Number.isFinite(m.monthlySearchVolume)
      ? (m.monthlySearchVolume ?? null)
      : null;
  const values = source && validSemrushTrend(trend) ? trend?.values || [] : [];
  const baseline = mean(values);
  const curve = baseline > 0 ? values.map((v) => (v * 100) / baseline) : [];
  const snapshot = month(trend?.collectedAt);
  let reason = '';
  if (word.market !== market) reason = '市场不同';
  else if (!m) reason = word.message || '待查量';
  else if (!source) reason = '缺同市场 Semrush 数据';
  else if (volume === null) reason = '缺月搜索量';
  else if (volume <= 0) reason = '无有效搜索量';
  else if (values.length === 0) reason = '缺 12 个月曲线';
  else if (curve.length === 0) reason = '曲线全零';
  else if (month(m.collectedAt) !== snapshot) reason = '量与趋势采集月不同';
  return {
    ...word,
    key: keywordIdentity(word.term),
    volume,
    curve,
    snapshot,
    reason,
    weight: null,
    contribution: null,
    ...compare(curve, span),
  };
}
function quality(w: WordRow) {
  if (!w.reason) return 4;
  if (w.curve.length > 0) return 3;
  return w.volume === null ? 1 : 2;
}
export function mergeWords(words: Word[], market: Market, span: 3 | 6 = 3) {
  const map = new Map<string, WordRow>();
  for (const w of words) {
    if (w.market !== market || !w.term?.trim()) continue;
    const row = inspectWord(w, market, span);
    const old = map.get(row.key);
    if (!old) {
      map.set(row.key, row);
      continue;
    }
    const score = quality(row) - quality(old);
    const best =
      score > 0 ||
      (score === 0 &&
        (Date.parse(row.metrics?.collectedAt || '') || 0) >
          (Date.parse(old.metrics?.collectedAt || '') || 0))
        ? row
        : old;
    map.set(row.key, {
      ...best,
      id: old.id || row.id,
      termZh: old.termZh || row.termZh,
      productIds: [
        ...new Set([...(old.productIds || []), ...(row.productIds || [])]),
      ],
      paths: [...new Set([...(old.paths || []), ...(row.paths || [])])],
    });
  }
  return [...map.values()];
}
// The source gives ordered relative values without calendar labels. Compare
// curves acquired in the same UTC month. Don't stitch different windows.
export function demandIndex(words: Word[], market: Market, span: 3 | 6 = 3) {
  const rows = mergeWords(words, market, span);
  const cohorts = new Map<string, { count: number; volume: number }>();
  for (const r of rows) {
    if (r.reason || r.volume === null) continue;
    const item = cohorts.get(r.snapshot) || { count: 0, volume: 0 };
    item.count++;
    item.volume += r.volume;
    cohorts.set(r.snapshot, item);
  }
  // Prefer the newest multi-word set. An isolated new term must not suppress
  // a comparable previous set; always show the chosen capture month.
  const buckets = [...cohorts.keys()].toSorted((a, b) => b.localeCompare(a));
  const snapshot =
    buckets.find((k) => (cohorts.get(k)?.count || 0) >= 2) || buckets[0] || '';
  for (const r of rows)
    if (!r.reason && r.snapshot !== snapshot) r.reason = '趋势采集月不同';
  const valid = rows
    .filter(
      (r): r is WordRow & { volume: number } => !r.reason && r.volume !== null,
    )
    .toSorted((a, b) => b.volume - a.volume);
  const volume = cohorts.get(snapshot)?.volume || 0;
  const known = rows.reduce((n, w) => n + Math.max(0, w.volume || 0), 0);
  const coverage = known ? volume / known : null;
  const sufficient = valid.length >= 2;
  const series = sufficient
    ? Array.from({ length: 12 }, (_, i) =>
        valid.reduce((v, w) => v + (Number(w.curve[i]) * w.volume) / volume, 0),
      )
    : [];
  const { before, after, change } = compare(series, span);
  for (const w of valid) {
    w.weight = sufficient ? w.volume / volume : null;
    w.contribution =
      before > 0 && w.weight !== null
        ? (100 * w.weight * (w.after - w.before)) / before
        : null;
  }
  return {
    market,
    rows,
    valid,
    series,
    coverage,
    volume,
    known,
    snapshot,
    span,
    change,
    before,
    after,
    sufficient,
  };
}
export type Demand = ReturnType<typeof demandIndex>;
export const num = (n?: null | number, digits = 0) =>
  typeof n !== 'number' || !Number.isFinite(n)
    ? '—'
    : n.toLocaleString('zh-CN', { maximumFractionDigits: digits });
export const percent = (n?: null | number) =>
  typeof n !== 'number' || !Number.isFinite(n)
    ? '—'
    : `${(n > 0 ? '+' : '') + n.toFixed(1)}%`;
export const share = (n?: null | number) =>
  typeof n === 'number' && Number.isFinite(n)
    ? `${(n * 100).toFixed(1)}%`
    : '—';
export function tone(n?: null | number) {
  if (!n) return '';
  return n > 0 ? 'pos' : 'neg';
}
export function cash(value?: null | number, currency?: string) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (!currency || !/^[A-Z]{3}$/.test(currency))
    return `${num(value, 2)}（币种待核）`;
  return new Intl.NumberFormat('zh-CN', {
    currency,
    style: 'currency',
    currencyDisplay: 'narrowSymbol',
  }).format(value);
}
