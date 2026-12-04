import { resourceCollectionTime } from './collection-time.mjs';
import { conceptFirstTime } from './concept-monitor-domain.mjs';

// Project in SQL before the driver parses JSON. Metrics, source bodies and
// histories never cross the database connection for a concept summary.
export function conceptMonitorProjection(sql, kind, column = 'payload') {
  if (
    !['keywords', 'ads', 'sites', 'products'].includes(kind) ||
    !['payload', 'data'].includes(column)
  )
    throw Error('Invalid concept summary projection');
  const field = (name) =>
    sql(
      `${column}#>'{${name.replaceAll('.', ',')}}'`,
      `JSON_EXTRACT(${column},'$.${name}')`,
    );
  const object = (entries) =>
    `${sql('jsonb_build_object', 'JSON_OBJECT')}(${entries.flatMap(([name, value]) => [`'${name}'`, value]).join(',')})`;
  const names = ['id', 'market', 'dataNature'];
  if (kind === 'keywords')
    names.push('batch', 'productIds', 'siteIds', 'collectedAt');
  if (kind === 'ads')
    names.push(
      'keywordIds',
      'siteIds',
      'productId',
      'collectionBatches',
      'lastCollectedAt',
      'firstSeenAt',
    );
  if (kind === 'sites')
    names.push('keywordIds', 'lastCollectedAt', 'firstSeenAt');
  if (kind === 'products')
    names.push('keywordIds', 'siteId', 'lastCollectedAt', 'firstSeenAt');
  const entries = names.map((name) => [name, field(name)]);
  if (kind === 'keywords') {
    // Missing firstSeenAt falls back to the saved legacy date. An explicit
    // null/empty firstSeenAt remains unknown, including after recollection.
    entries.push([
      'firstSeenAt',
      sql(
        `CASE WHEN ${column} ? 'firstSeenAt' THEN ${field('firstSeenAt')} ELSE ${field('collectedAt')} END`,
        `CASE WHEN JSON_CONTAINS_PATH(${column},'one','$.firstSeenAt') THEN ${field('firstSeenAt')} ELSE ${field('collectedAt')} END`,
      ),
    ]);
  } else {
    entries.push([
      'discovery',
      object([['firstSeenAt', field('discovery.firstSeenAt')]]),
    ]);
  }
  if (kind === 'products') {
    for (const name of ['sourceMetrics', 'sourceContent'])
      entries.push([
        name,
        object([['collectedAt', field(`${name}.collectedAt`)]]),
      ]);
  }
  if (kind === 'sites')
    entries.push([
      'sourceDates',
      sql(
        `jsonb_path_query_array(${column},'$.sourceEvidence[*].collectedAt')`,
        `JSON_EXTRACT(${column},'$.sourceEvidence[*].collectedAt')`,
      ),
    ]);
  return object(entries);
}

// Retain only relations and two scalar dates after each <=200-row SQL page.
// Date-only keyword precision and explicit unknown dates survive this step.
export function compactConceptRecord(kind, value) {
  const record =
    kind === 'sites'
      ? {
          ...value,
          sourceEvidence: (Array.isArray(value.sourceDates)
            ? value.sourceDates
            : []
          ).map((collectedAt) => ({ collectedAt })),
        }
      : value;
  const result = {
    id: value.id,
    market: value.market,
    dataNature: value.dataNature,
    conceptFirstAt: conceptFirstTime(kind, record),
    conceptCollectedAt: resourceCollectionTime(kind, record),
  };
  const fields = {
    keywords: ['batch', 'productIds', 'siteIds'],
    ads: ['keywordIds', 'siteIds', 'productId', 'collectionBatches'],
    sites: ['keywordIds'],
    products: ['keywordIds', 'siteId'],
  }[kind];
  for (const name of fields) result[name] = value[name];
  return result;
}
