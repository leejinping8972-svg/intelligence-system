import { resourceCollectionTime, shanghaiDay } from './collection-time.mjs';
import { weekStart } from './weekly-summary-domain.mjs';
import { keywordFirstCollectionTime } from './keyword-first-seen.mjs';

const kinds = ['keywords', 'ads', 'sites', 'products'];
const batchName = (value) =>
  typeof value === 'string'
    ? value.normalize('NFKC').trim().replaceAll(/\s+/g, ' ')
    : '';
const timestamp = (value) =>
  value && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : '';
export const conceptFirstTime = (kind, row) =>
  Object.hasOwn(row, 'conceptFirstAt')
    ? row.conceptFirstAt
    : kind === 'keywords'
      ? keywordFirstCollectionTime(row)
      : timestamp(row.discovery?.firstSeenAt) ||
        timestamp(row.firstSeenAt) ||
        (kind === 'sites'
          ? (row.sourceEvidence || [])
              .map((evidence) => timestamp(evidence.collectedAt))
              .filter(Boolean)
              .toSorted()[0]
          : '') ||
        resourceCollectionTime(kind, row);

// Follow saved identities only. Do not infer links from similar terms/domains,
// or propagate backwards through a shared site into unrelated keywords.
export function* conceptMonitorGroups(
  state,
  now = Date.now(),
  keywordMembership = new Map(),
  market = 'ALL',
) {
  const records = Object.fromEntries(kinds.map((kind) => [kind, new Map()]));
  for (const kind of kinds)
    for (const row of state[kind] || [])
      if (
        row.id &&
        row.dataNature !== 'demo' &&
        (market === 'ALL' || row.market === market)
      )
        records[kind].set(row.id, row);
  const batches = new Map();
  const byKeyword = new Map();
  const bySite = new Map();
  function index(map, id, kind, row) {
    if (!id) return;
    if (!map.has(id)) map.set(id, []);
    map.get(id).push([kind, row]);
  }
  for (const kind of ['ads', 'sites', 'products'])
    for (const row of records[kind].values()) {
      for (const id of row.keywordIds || []) index(byKeyword, id, kind, row);
      if (kind === 'products') index(bySite, row.siteId, kind, row);
      if (kind === 'ads')
        for (const id of row.siteIds || []) index(bySite, id, kind, row);
    }
  function batch(value) {
    const name = batchName(value);
    if (!name) return;
    if (!batches.has(name))
      batches.set(name, {
        batch: name,
        members: Object.fromEntries(kinds.map((kind) => [kind, new Map()])),
      });
    return batches.get(name);
  }
  function add(group, kind, row, market) {
    if (!row || (market !== undefined && row.market !== market)) return;
    group.members[kind].set(row.id, row);
  }
  for (const row of records.keywords.values()) {
    const group = batch(row.batch);
    if (group) add(group, 'keywords', row);
  }
  for (const row of records.ads.values())
    for (const name of row.collectionBatches || []) {
      const group = batch(name);
      if (!group) continue;
      add(group, 'ads', row);
      for (const id of row.keywordIds || [])
        add(group, 'keywords', records.keywords.get(id), row.market);
    }
  for (const [name, membership] of keywordMembership) {
    if (
      !batches.has(batchName(name)) &&
      ![...membership.addIds].some((id) => records.keywords.has(id))
    )
      continue;
    const group = batch(name);
    if (!group) continue;
    for (const id of membership.addIds)
      add(group, 'keywords', records.keywords.get(id));
    for (const id of membership.removeIds) group.members.keywords.delete(id);
  }
  const day = shanghaiDay(now);
  const week = weekStart(day);
  for (const group of batches.values()) {
    // A published group is no longer retained while the next one is built.
    batches.delete(group.batch);
    for (const row of group.members.keywords.values()) {
      for (const [kind, related] of byKeyword.get(row.id) || [])
        add(group, kind, related, row.market);
      for (const [kind, ids] of [
        ['products', row.productIds],
        ['sites', row.siteIds],
      ])
        for (const id of ids || [])
          add(group, kind, records[kind].get(id), row.market);
    }
    function destinations() {
      for (const row of group.members.ads.values()) {
        add(group, 'products', records.products.get(row.productId), row.market);
        for (const id of row.siteIds || [])
          add(group, 'sites', records.sites.get(id), row.market);
      }
      for (const row of group.members.products.values())
        add(group, 'sites', records.sites.get(row.siteId), row.market);
    }
    destinations();
    for (const row of group.members.sites.values())
      for (const [kind, related] of bySite.get(row.id) || [])
        add(group, kind, related, row.market);
    destinations();
    const counts = {};
    const members = {};
    let latest = '';
    const markets = new Set();
    for (const kind of kinds) {
      const ids = [],
        todayIds = [],
        weekIds = [];
      for (const row of group.members[kind].values()) {
        ids.push(row.id);
        const at = conceptFirstTime(kind, row);
        if (at) {
          const observedDay = shanghaiDay(Date.parse(at));
          if (observedDay === day) todayIds.push(row.id);
          if (
            (at.length === 10 ? at <= day : Date.parse(at) <= now) &&
            observedDay >= week
          )
            weekIds.push(row.id);
        }
        if (row.market) markets.add(row.market);
        const collectedAt = Object.hasOwn(row, 'conceptCollectedAt')
          ? row.conceptCollectedAt
          : resourceCollectionTime(kind, row);
        if (collectedAt > latest) latest = collectedAt;
      }
      counts[kind] = ids.length;
      counts[`${kind}Today`] = todayIds.length;
      counts[`${kind}Week`] = weekIds.length;
      members[kind] = { ids, todayIds, weekIds, day, weekStart: week };
    }
    yield {
      members,
      row: {
        id: group.batch,
        batch: group.batch,
        markets: [...markets].toSorted(),
        ...counts,
        collectedAt: latest,
      },
    };
  }
}

export function conceptMonitorRows(
  state,
  now = Date.now(),
  onMembers,
  keywordMembership = new Map(),
) {
  const rows = [];
  for (const { row, members } of conceptMonitorGroups(
    state,
    now,
    keywordMembership,
  )) {
    onMembers?.(row.batch, members);
    rows.push(row);
  }
  return rows.sort(
    (a, b) =>
      b.collectedAt.localeCompare(a.collectedAt) ||
      a.batch.localeCompare(b.batch),
  );
}
