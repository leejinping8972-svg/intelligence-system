// Context IDs belong to the previous market. Keep unrelated view/query settings.
const contextKeys: Record<string, string[]> = {
  '/research': ['keywordId', 'extend', 'new'],
  '/selected-keywords': ['keywordId'],
  '/monitor': ['job'],
  '/sites': ['keywordId', 'keyword', 'site'],
  '/products': ['keywordId', 'keyword', 'site', 'product'],
  '/ads': ['keywordId', 'site', 'report', 'pageId'],
  '/trends': ['keyword', 'term', 'market'],
  '/consumer-insights': ['keywordId', 'site', 'product', 'report'],
};

export function marketQuery<T>(path: string, query: Record<string, T>) {
  const keys = new Set([...(contextKeys[path] || []), ...(query.conceptBatch ? ['conceptBatch','conceptDay','conceptWeek','market'] : []), ...(query.summaryWeek ? ['summaryWeek','summaryNew','market'] : [])]);
  return Object.fromEntries(
    Object.entries(query).filter(([key]) => !keys.has(key)),
  );
}
