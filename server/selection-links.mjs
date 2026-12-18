import { createHash } from 'node:crypto';

import {
  BATCH_SETTINGS,
  batchName,
  canonicalBatch,
} from './collection-batch-domain.mjs';
import { conceptMemberKey } from './concept-members.mjs';

export const selectionOriginKey = (market, batch) =>
  `selection:origin:${market}:${createHash('sha256')
    .update(batchName(batch))
    .digest('hex')}`;

// A saved concept can be opened hours before its first scheduled membership
// snapshot. Only bridge this gap for a verified, single-market selection.
// Never populate daily/weekly counts, rewrite read models, or use client IDs.
export async function pendingSelection(pool, input) {
  const { market, collection, conceptDay, conceptWeek } = input;
  const name = batchName(input.conceptBatch);
  if (
    !name ||
    name.length > 100 ||
    conceptDay ||
    conceptWeek ||
    !['MX', 'US', 'VN'].includes(market) ||
    !['ads', 'keywords', 'products', 'sites'].includes(collection)
  )
    return;
  const result = await pool.query(
    'SELECT o.value AS origin,b.value AS settings FROM workspace_documents o JOIN workspace_documents b ON b.name=$2 WHERE o.name=$1 AND NOT EXISTS(SELECT 1 FROM workspace_documents d WHERE d.name=$3)',
    [
      selectionOriginKey(market, name),
      BATCH_SETTINGS,
      conceptMemberKey(market, name, collection),
    ],
  );
  const { origin, settings } = result.rows[0] || {};
  if (
    !origin ||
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
