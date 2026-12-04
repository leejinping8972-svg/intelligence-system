const fields = [
  'id',
  'term',
  'termZh',
  'market',
  'seedTerm',
  'batch',
  'dataNature',
];

export function conceptKeywordField(sql, name) {
  return sql(
    `r.data->>'${name}'`,
    `CASE WHEN JSON_TYPE(JSON_EXTRACT(r.data,'$.${name}'))='NULL' THEN NULL ELSE JSON_UNQUOTE(JSON_EXTRACT(r.data,'$.${name}')) END`,
  );
}

// Extract scalars in the database. Returning `data` and trimming it in JS
// would still deserialize every trend/history/evidence payload into the heap.
export function conceptKeywordProjection(sql) {
  return `${sql('jsonb_build_object', 'JSON_OBJECT')}(${fields
    .flatMap((name) => [
      `'${name}'`,
      sql(`r.data->'${name}'`, `JSON_EXTRACT(r.data,'$.${name}')`),
    ])
    .join(',')}) AS keyword`;
}

export function conceptKeywordSearch(sql, search) {
  if (!search) return { where: '1=1', values: [] };
  const value = `%${search.replaceAll('!', '!!').replaceAll('%', '!%').replaceAll('_', '!_')}%`;
  return {
    where: `(${['term', 'termZh', 'seedTerm', 'batch', 'market'].map((name) => `LOWER(COALESCE(${conceptKeywordField(sql, name)},'')) LIKE $1 ESCAPE '!'`).join(' OR ')})`,
    values: [value],
  };
}

// Only in-flight reads are shared. No completed result cache can hide a
// keyword write, alias change or new membership revision.
export function createConceptReadGate({
  concurrency = 2,
  maxQueued = 32,
} = {}) {
  const pending = new Map();
  const queued = [];
  let active = 0;
  function start() {
    while (active < concurrency && queued.length) {
      const job = queued.shift();
      active++;
      const finish = () => {
        pending.delete(job.key);
        active--;
        start();
      };
      Promise.resolve()
        .then(job.work)
        .then(
          (value) => {
            finish();
            job.resolve(value);
          },
          (error) => {
            finish();
            job.reject(error);
          },
        );
    }
  }
  return {
    run(key, work) {
      if (pending.has(key)) return pending.get(key);
      if (active >= concurrency && queued.length >= maxQueued)
        return Promise.reject(
          Object.assign(new Error('关键词列表正在处理其他读取，请稍后重试'), {
            status: 503,
          }),
        );
      const promise = new Promise((resolve, reject) =>
        queued.push({ key, work, resolve, reject }),
      );
      pending.set(key, promise);
      start();
      return promise;
    },
  };
}
