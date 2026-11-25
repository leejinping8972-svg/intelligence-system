// Resolve only IDs referenced by the current product page. Global filter
// options are capped and cannot serve as a complete display-name dictionary.
export async function withProductKeywordLinks(records, pool, sql) {
  const ids = [...new Set(records.flatMap((record) => record.keywordIds || []))];
  const keywords = [];
  // Bound SQL parameter counts even when a product has many associations.
  for (let offset = 0; offset < ids.length; offset += 500) {
    const batch = ids.slice(offset, offset + 500);
    const fields = ['term', 'termZh']
      .map(
        (key) =>
          `${sql(`payload->>'${key}'`, `JSON_UNQUOTE(JSON_EXTRACT(payload,'$.${key}'))`)} AS ${key.toLowerCase()}`,
      )
      .join(',');
    keywords.push(
      ...(
        await pool.query(
          `SELECT id,market,${fields} FROM workspace_read_rows WHERE collection='keywords' AND id IN (${batch.map((_, index) => `$${index + 1}`).join(',')})`,
          batch,
        )
      ).rows,
    );
  }
  const byId = new Map(keywords.map((keyword) => [keyword.id, keyword]));
  return records.map((record) => ({
    ...record,
    linkedKeywords: [...new Set(record.keywordIds || [])].flatMap((id) => {
      const keyword = byId.get(id);
      return keyword?.market === record.market && keyword.term
        ? [{ id, term: keyword.term, termZh: keyword.termzh || '', market: keyword.market }]
        : [];
    }),
  }));
}
