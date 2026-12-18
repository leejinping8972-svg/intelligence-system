import { createHash } from 'node:crypto';

import {
  BATCH_SETTINGS,
  batchName,
  canonicalBatch,
} from './collection-batch-domain.mjs';
import { conceptMemberKey } from './concept-members.mjs';
import { historicalGroups } from './selection-history.mjs';

export const selectionOriginKey = (market, batch) =>
  `selection:origin:${market}:${createHash('sha256')
    .update(batchName(batch))
    .digest('hex')}`;

// A saved concept can be opened hours before its first scheduled membership
// snapshot. Use its confirmed single-market IDs or the same historical links
// as the concept library. Never infer daily/weekly counts or accept client IDs.
export async function pendingSelection(pool, input, sql) {
  const { market, collection, conceptDay, conceptWeek } = input;
  const name = batchName(input.conceptBatch);
  if (
    !name ||
    name.length > 100 ||
    conceptDay ||
    conceptWeek ||
    !['ALL', 'MX', 'US', 'VN'].includes(market) ||
    !['ads', 'keywords', 'products', 'sites'].includes(collection)
  )
    return;
  // Do not deserialize large membership snapshots just to test for existence.
  const member = conceptMemberKey(market, name, collection);
  const result = await pool.query(
    'SELECT o.name,CASE WHEN o.name=$1 THEN o.value END AS origin,b.value AS settings FROM workspace_documents o LEFT JOIN workspace_documents b ON o.name=$1 AND b.name=$2 WHERE o.name IN ($1,$3)',
    [selectionOriginKey(market, name), BATCH_SETTINGS, member],
  );
  if (result.rows.some((row) => row.name === member)) return;
  const { origin, settings } = result.rows[0] || {};
  if (!origin) {
    if (market === 'ALL' && collection !== 'keywords') return;
    const groups = await historicalGroups(pool, sql, market, new Set([name]));
    const group = groups.get(name);
    if (group) return { ids: group.ids, productId: '' };
    return;
  }
  if (
    origin.batch !== name ||
    origin.market !== market ||
    canonicalBatch(name, settings?.aliases) !== name
  )
    return;
  const members = settings?.keywordMembership?.[name];
  if (!members?.addIds?.length) return;
  const removed = new Set(members.removeIds || []);
  const ids = [...new Set(members.addIds.filter((id) => !removed.has(id)))];
  // Only use the explicitly linked source while its verified term is a member.
  const productId =
    origin.productId && ids.includes(origin.linkedId) ? origin.productId : '';
  return { ids, productId };
}

export function pendingCondition(pending, collection, bind) {
  const { ids, productId } = pending;
  if (ids.length === 0) return '1=0';
  const params = ids.map((id) => bind(id)).join(',');
  if (collection === 'keywords') return `r.id IN (${params})`;
  const linked = `EXISTS(SELECT 1 FROM workspace_read_links k WHERE k.collection=r.collection AND k.id=r.id AND k.relation='keyword' AND k.target IN (${params}))`;
  const reverse = `EXISTS(SELECT 1 FROM workspace_read_links k WHERE k.collection='keywords' AND k.id IN (${params}) AND k.relation=${bind(collection)} AND k.target=r.id)`;
  const source =
    collection === 'products' && productId ? ` OR r.id=${bind(productId)}` : '';
  return `(${linked} OR ${reverse}${source})`;
}
