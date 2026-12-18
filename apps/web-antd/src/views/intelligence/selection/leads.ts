import type { Market, Product } from '../data';
import type { IngredientFinding } from '../discovery-monitors';

import { keywordIdentity } from './demand';

export type LeadKind = 'ingredient' | 'product';
export interface Lead {
  id: string;
  type: LeadKind;
  title: string;
  market: Market;
  source: string;
  seeds: string[];
  scope: string;
  name: string;
  keywordId?: string;
  product?: Product;
  finding?: IngredientFinding;
}

const forms: [RegExp, string, string][] = [
  [/\bgumm(?:y|ies)\b|软糖/i, 'gummies', '软糖'],
  [/\bpowders?\b|粉剂|粉末|粉$/i, 'powder', '粉'],
  [/\bsoft\s?gels?\b|软胶囊/i, 'softgels', '软胶囊'],
  [/\bcapsules?\b|胶囊/i, 'capsules', '胶囊'],
  [/\blozenges?\b|含片/i, 'lozenges', '含片'],
  [/\btablets?\b|片剂/i, 'tablets', '片'],
  [/\bdrops?\b|滴剂/i, 'drops', '滴剂'],
  [/\bgomitas?\b/i, 'gomitas', '软糖'],
  [/\bpolvo\b/i, 'polvo', '粉'],
  [/\bcápsulas?\b/i, 'cápsulas', '胶囊'],
  [/kẹo dẻo/iu, 'kẹo dẻo', '软糖'],
  [/bột/iu, 'bột', '粉'],
];
const asText = (v?: string) =>
  String(v || '')
    .normalize('NFKC')
    .trim()
    .replaceAll(/\s+/g, ' ');
const clean = (v?: string) =>
  asText(v).replaceAll(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const useful = (v?: string) =>
  v &&
  !/^(?:unknown|none|null|undefined|n\/a|补充剂|保健品|待补充|未[知明]|未记录|其他|无)$/i.test(
    v,
  );
const formFor = (s: string) => forms.find(([pattern]) => pattern.test(s));
const latin = (v: string) =>
  v.match(/[\p{Script=Latin}][\p{Script=Latin}\d '-]{1,80}/u)?.[0]?.trim() ||
  '';
function unique(terms: string[]) {
  const seen = new Set<string>();
  return terms
    .map((v) => clean(v).slice(0, 120))
    .filter((term) => {
      const key = keywordIdentity(term);
      if (!useful(term) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
const pieces = (v?: string) =>
  asText(v)
    .split(/[,、，:：;；|/（(]/u)
    .map((word) => clean(word))
    .filter((word) => useful(word));
const bare = (term: string) =>
  clean(term.replace(/\b\d+(\.\d+)?\s*(?:mg|mcg|iu|g|oz|count|ct)\b.*/i, ''));
export const titleFor = (p: Product) =>
  p.titleZh || p.title || p.sourceProductId || '未命名商品';
export const listing = (p: Product) =>
  (p.newProductClassifications || []).toSorted((a, b) =>
    (b.listingDate || '').localeCompare(a.listingDate || ''),
  )[0];
export function safeUrl(url?: string) {
  if (!url) return '';
  try {
    const u = new URL(url);
    return ['http:', 'https:'].includes(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
}
export function fromProduct(p: Product): Lead {
  const title = asText(p.title);
  const brand = asText(p.brand);
  const hasBrand =
    brand &&
    title.toLowerCase().startsWith(brand.toLowerCase()) &&
    !/^[\p{L}\p{N}]/u.test(title.slice(brand.length));
  const unbranded = hasBrand ? clean(title.slice(brand.length)) : title;
  const sourceName = bare(pieces(unbranded.split(/\s+[-–—]\s+/)[0])[0] || '')
    .split(/\s+/)
    .slice(0, 6)
    .join(' ');
  const ingredients = unique(
    [
      ...(p.ingredientInsights || []).map((x) => x.name),
      ...(p.formula?.ingredients || []).map((x) => x.name),
      ...pieces(p.ingredient),
    ].map((v) => bare(v)),
  );
  const form =
    formFor(title) || formFor(p.form || '') || formFor(p.formZh || '');
  const prefix = form?.[0].exec(unbranded);
  const fragment = prefix
    ? clean(unbranded.slice(0, prefix.index))
        .split(/[,|：;·]/)
        .at(-1)
        ?.trim()
        .split(/\s+/)
        .slice(-4)
        .join(' ') || ''
    : '';
  // A pack size such as “180 Softgels” is not a demand signal.
  const beforeForm = fragment
    .replace(/(?:^|\s)\d+(?:[.,]\d+)?\s*$/u, '')
    .trim();
  const head =
    ingredients.find(
      (t) => latin(t) && title.toLowerCase().includes(t.toLowerCase()),
    ) ||
    ingredients[0] ||
    beforeForm;
  const root = latin(head) || head;
  const direct =
    form && root && !formFor(root) && latin(root) ? `${root} ${form[1]}` : '';
  const phrase = prefix && beforeForm ? `${beforeForm} ${prefix[0]}` : '';
  const linked = (p.linkedKeywords || [])
    .filter((x) => x.market === p.market)
    .map((x) => x.term);
  // If a specific ingredient and form are visible, don't spend queries on
  // generic ingredients or the long listing title by default.
  const specific = unique([direct, phrase]);
  const ingredient = root.replace(/\s+(?:complex|blend|formula)$/i, '');
  const baseTerm =
    ingredient && ingredient !== root && inScope(title, ingredient)
      ? ingredient
      : '';
  const seeds = (
    specific.length > 0
      ? unique([
          ...specific,
          baseTerm,
          ...linked.filter((t) => inScope(t, specific[0] || '')),
        ])
      : unique([...linked, sourceName, ...ingredients, ...(p.queryTerms || [])])
  ).slice(0, 3);
  const zh = pieces(p.ingredientZh)[0];
  const name =
    zh && form && !formFor(zh) ? zh + form[2] : seeds[0] || titleFor(p);
  return {
    type: 'product',
    id: p.id,
    title: titleFor(p),
    market: p.market,
    source: `新品池 · ${p.brand ? `${p.brand} · ` : ''}${titleFor(p)}`,
    seeds,
    scope: seeds[0] || '',
    name: name.slice(0, 100),
    product: p,
  };
}
const tokens = (v: string) =>
  keywordIdentity(v.replaceAll(/[^\p{L}\p{N}\p{M}]+/gu, ' '))
    .split(' ')
    .filter((w) => w && !['and', 'for', 'of', 'the', 'with'].includes(w));
export function inScope(term: string, scope: string) {
  const parts = tokens(scope);
  const target = new Set(tokens(term));
  const within = parts.every(
    (w) => target.has(w) || (/[\u3400-\u9FFF]/.test(w) && term.includes(w)),
  );
  if (parts.length === 0 || !within) return false;
  const type = formFor(scope);
  if (type && forms.some(([regex, , zh]) => zh !== type[2] && regex.test(term)))
    return false;
  return true;
}
export function fromIngredient(f: IngredientFinding, market: Market): Lead {
  const name = asText(f.name);
  const root = latin(name) || pieces(name)[0] || '';
  // Only infer a dosage form when the source excerpt names this ingredient in
  // the same sentence. A weekly ingredient count spans all forms.
  const examples = (f.mentions || []).flatMap((m) =>
    asText(m.quote).split(/[.!?。！？]/),
  );
  const choices = unique(
    examples
      .filter((s) => inScope(s, root))
      .map((s) => {
        const form = formFor(s);
        return form && !formFor(root) && latin(root)
          ? `${root} ${form[1]}`
          : '';
      }),
  );
  const seeds = unique([root, ...choices]).slice(0, 3);
  return {
    id: f.id,
    type: 'ingredient',
    market,
    title: name,
    source: `成分风向 · ${name}`,
    seeds,
    scope: root,
    name: name.slice(0, 100),
    finding: f,
  };
}
export const sourceKey = (lead: Pick<Lead, 'id' | 'type'>) =>
  `${lead.type}:${lead.id}`;
export const decisionLabels = { pick: '候选', watch: '观察', out: '已排除' };
export type DecisionStage = keyof typeof decisionLabels;
export interface Costs {
  price: null | number;
  landed: null | number;
  shipping: null | number;
  rate: null | number;
  ads: null | number;
  returns: null | number;
  target: null | number;
}
export const newCosts = (p?: Product): Costs => ({
  price: p?.price && p.price > 0 ? p.price : null,
  landed: null,
  shipping: null,
  rate: null,
  ads: null,
  returns: null,
  target: 20,
});
export function calculate(c: Costs) {
  const { price, rate, landed, shipping, ads, returns, target } = c;
  if (
    !price ||
    typeof rate !== 'number' ||
    typeof landed !== 'number' ||
    typeof shipping !== 'number' ||
    typeof ads !== 'number' ||
    typeof returns !== 'number' ||
    price <= 0 ||
    rate > 100 ||
    [price, rate, landed, shipping, ads, returns].some(
      (v) => !Number.isFinite(v) || v < 0,
    )
  )
    return null;
  const breakEven = price * (1 - rate / 100) - landed - shipping - returns;
  const net = breakEven - ads;
  const ceiling =
    target !== null && Number.isFinite(target) && target >= 0 && target <= 100
      ? breakEven - (price * target) / 100
      : null;
  return { net, margin: (100 * net) / price, breakEven, ceiling };
}
