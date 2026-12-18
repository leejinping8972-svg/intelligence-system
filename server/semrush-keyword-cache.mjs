import { createHash } from 'node:crypto';

export const semrushCacheName = (term, market) =>
  `semrush:metrics:${market}:${createHash('sha256').update(term.toLowerCase()).digest('hex')}`;

export function freshSemrushCache(entry, now = Date.now()) {
  const age = now - Date.parse(entry?.cachedAt);
  return Number.isFinite(age) && age >= 0 && age < 30 * 86_400_000;
}
