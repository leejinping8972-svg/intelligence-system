// A site's effective keyword links are the union of its saved keywordIds and
// saved keyword.siteIds. Resolve exact IDs for this response only; source
// records, memberships and discovery provenance are never rewritten here.
export async function withSiteKeywordLinks(records, pool, sql) {
  if (!records.length) return records;
  const eligible = records.filter((record) => record.dataNature !== 'demo');
  const siteIds = [...new Set(eligible.map((record) => record.id))];
  const reverse = new Map();
  const keywords = new Map();
  const field = (name, alias = '') => {
    const column = alias ? `${alias}.payload` : 'payload';
    return sql(
      `${column}->>'${name}'`,
      `JSON_UNQUOTE(JSON_EXTRACT(${column},'$.${name}'))`,
    );
  };
  const labelFields = (alias = '') =>
    ['term', 'termZh']
      .map((name) => `${field(name, alias)} AS ${name.toLowerCase()}`)
      .join(',');
  // Both SQL parameters and each returned relation page remain bounded, even
  // for exports or a site with more keyword associations than the facet cap.
  for (let start = 0; start < siteIds.length; start += 100) {
    const ids = siteIds.slice(start, start + 100);
    let afterSite = '';
    let afterKeyword = '';
    for (;;) {
      const values = [...ids, afterSite, afterKeyword];
      const siteSlot = `$${ids.length + 1}`;
      const keywordSlot = `$${ids.length + 2}`;
      const rows = (
        await pool.query(
          `SELECT l.target AS site_id,k.id,k.market,${labelFields('k')}
          FROM workspace_read_links l
          JOIN workspace_read_rows k ON k.collection='keywords' AND k.id=l.id
          JOIN workspace_read_rows s ON s.collection='sites' AND s.id=l.target AND s.market=k.market
          WHERE l.collection='keywords' AND l.relation='sites'
            AND l.target IN (${ids.map((_, index) => `$${index + 1}`).join(',')})
            AND COALESCE(${field('dataNature', 'k')},'')<>'demo'
            AND COALESCE(${field('dataNature', 's')},'')<>'demo'
            AND (l.target>${siteSlot} OR (l.target=${siteSlot} AND l.id>${keywordSlot}))
          ORDER BY l.target,l.id LIMIT 500`,
          values,
        )
      ).rows;
      for (const keyword of rows) {
        if (!reverse.has(keyword.site_id)) reverse.set(keyword.site_id, []);
        reverse.get(keyword.site_id).push(keyword.id);
        keywords.set(keyword.id, keyword);
      }
      if (rows.length < 500) break;
      afterSite = rows.at(-1).site_id;
      afterKeyword = rows.at(-1).id;
    }
  }
  const missing = [...new Set(eligible.flatMap((record) => record.keywordIds || []))]
    .filter((id) => !keywords.has(id));
  for (let start = 0; start < missing.length; start += 500) {
    const ids = missing.slice(start, start + 500);
    const rows = (
      await pool.query(
        `SELECT id,market,${labelFields()} FROM workspace_read_rows
        WHERE collection='keywords' AND id IN (${ids.map((_, index) => `$${index + 1}`).join(',')})
          AND COALESCE(${field('dataNature')},'')<>'demo'`,
        ids,
      )
    ).rows;
    for (const keyword of rows) keywords.set(keyword.id, keyword);
  }
  return records.map((record) => {
    const ids = record.dataNature === 'demo'
      ? []
      : [...new Set([...(record.keywordIds || []), ...(reverse.get(record.id) || [])])];
    const linkedKeywords = ids.flatMap((id) => {
      const keyword = keywords.get(id);
      return keyword?.market === record.market && keyword.term
        ? [{ id, market: keyword.market, term: keyword.term, termZh: keyword.termzh || '' }]
        : [];
    });
    return {
      ...record,
      keywordIds: linkedKeywords.map((keyword) => keyword.id),
      linkedKeywords,
    };
  });
}
