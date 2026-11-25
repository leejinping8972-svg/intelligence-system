import { randomUUID } from 'node:crypto';

import { requireAdmin } from './auth.mjs';
import { lock, pool, putDocument, sql, unlock } from './database.mjs';
import {
  discoveryDay,
  scheduleSlot,
  stableId,
} from './discovery-monitor-domain.mjs';
import { readProduct, upsertProduct } from './platform-products-jobs.mjs';
import { inNewProductPool } from './product-pool-domain.mjs';
import {
  observation,
  watchConfig,
  watchDefaults,
  watchTrends,
} from './product-watch-domain.mjs';
import { collect, saveCheckpoint } from './store.mjs';
import {
  monthlyTrendDue,
  monthlyTrendIdentity,
  monthlyTrendMetrics,
  sameMonthlyIdentity,
} from './product-monthly-trends.mjs';

const read = async (name, c = pool) =>
  (await c.query('SELECT value FROM workspace_documents WHERE name=$1', [name]))
    .rows[0]?.value;
const idValid = (id) =>
  typeof id === 'string' && /^[a-z\d._-]{1,160}$/i.test(id);
const scheduleKey = (config, day) =>
  `product-watch:${config.market}:${day}${config.scheduleRevision ? `:schedule:${config.scheduleRevision}` : ''}`;
const blocked = (message) =>
  Object.assign(new Error(message), { code: 'PRODUCT_WATCH_BLOCKED' });

// Legacy saves did not version schedules. Recover only a cancelled old slot
// whose replacement time was saved before it became due on the same day.
async function resolveSchedule(config, day, c) {
  if (
    config.scheduleRevision ||
    !config.enabled ||
    config.lastScheduledDay !== day ||
    !config.lastJobId
  )
    return config;
  const changedAt = config.scheduleChangedAt || config.updatedAt;
  const changed = Date.parse(changedAt);
  const due = Date.parse(`${day}T${config.time}:00+08:00`);
  if (
    !Number.isFinite(changed) ||
    discoveryDay(changed) !== day ||
    changed > due
  )
    return config;
  const old = (
    await c.query('SELECT * FROM research_jobs WHERE request_id=$1', [
      stableId(scheduleKey(config, day)),
    ])
  ).rows[0];
  if (
    !old ||
    old.id !== config.lastJobId ||
    !(old.cancelled || old.status === 'cancelled') ||
    old.input.kind !== 'product_watch' ||
    old.input.market !== config.market ||
    old.input.day !== day ||
    !(Date.parse(old.checkpoint.submittedAt) < changed)
  )
    return config;
  return {
    ...config,
    scheduleRevision: stableId(
      `product-watch:legacy-schedule:${config.market}:${day}:${config.time}:${changedAt}`,
    ),
    scheduleChangedAt: changedAt,
  };
}
async function submit(config, day, c, replaceCancelled = false) {
  const dailyKey = scheduleKey(config, day);
  let requestId = stableId(dailyKey);
  let old = (
    await c.query('SELECT * FROM research_jobs WHERE request_id=$1', [
      requestId,
    ])
  ).rows[0];
  let replacesJobId;
  const visited = new Set();
  while (old && (old.cancelled || old.status === 'cancelled')) {
    if (visited.has(old.id))
      throw new Error('今日监控任务链异常，请刷新任务状态');
    visited.add(old.id);
    const pending =
      replaceCancelled &&
      (
        await c.query(
          "SELECT step FROM research_requests WHERE job_id=$1 AND status='started' LIMIT 1",
          [old.id],
        )
      ).rows[0];
    if (pending)
      throw blocked(
        '已取消任务仍有请求结果待确认，暂不能创建新一轮，请稍后查看任务状态',
      );
    // A deterministic successor also handles a lost response/config write.
    // Never reset the cancelled task or reuse its request journal.
    const nextRequestId = stableId(`${dailyKey}:replacement:${old.id}`);
    const next = (
      await c.query('SELECT * FROM research_jobs WHERE request_id=$1', [
        nextRequestId,
      ])
    ).rows[0];
    if (!next && !replaceCancelled) return { ...old, created: false };
    replacesJobId = old.id;
    requestId = nextRequestId;
    old = next;
  }
  if (old) return { ...old, created: false };
  const active = (
    await c.query(
      sql(
        "SELECT id FROM research_jobs WHERE status IN ('queued','running') AND cancelled=false AND input->>'kind'='product_watch' AND input->>'market'=$1 LIMIT 1",
        "SELECT id FROM research_jobs WHERE status IN ('queued','running') AND cancelled=false AND JSON_UNQUOTE(JSON_EXTRACT(input,'$.kind'))='product_watch' AND JSON_UNQUOTE(JSON_EXTRACT(input,'$.market'))=$1 LIMIT 1",
      ),
      [config.market],
    )
  ).rows[0];
  if (active) throw blocked('上一轮商品持续监控尚未完成，未创建重叠任务');
  const pending = (
    await c.query(
      sql(
        "SELECT r.step FROM research_requests r JOIN research_jobs j ON j.id=r.job_id WHERE r.status='started' AND j.input->>'kind'='product_watch' AND j.input->>'market'=$1 LIMIT 1",
        "SELECT r.step FROM research_requests r JOIN research_jobs j ON j.id=r.job_id WHERE r.status='started' AND JSON_UNQUOTE(JSON_EXTRACT(j.input,'$.kind'))='product_watch' AND JSON_UNQUOTE(JSON_EXTRACT(j.input,'$.market'))=$1 LIMIT 1",
      ),
      [config.market],
    )
  ).rows[0];
  if (pending)
    throw blocked('本市场旧监控仍有请求结果待确认，暂不能创建新一轮');
  const id = randomUUID();
  const input = {
    kind: 'product_watch',
    market: config.market,
    markets: [config.market],
    seeds: [],
    day,
    ...(config.scheduleRevision
      ? { scheduleRevision: config.scheduleRevision }
      : {}),
    scheduleTime: config.time,
    monthlyHistory: true,
    monthlyHistoryCadence: 'watch',
    ...(replacesJobId ? { replacesJobId } : {}),
  };
  const checkpoint = {
    submittedAt: new Date(Date.now()).toISOString(),
    cursor: '',
    pending: [],
    index: 0,
    calls: 0,
    succeeded: 0,
    failures: [],
    logs: [],
  };
  await c.query(
    'INSERT INTO research_jobs(id,request_id,input,checkpoint) VALUES($1,$2,$3,$4)',
    [id, requestId, input, checkpoint],
  );
  return {
    id,
    input,
    checkpoint,
    status: 'queued',
    cancelled: false,
    created: true,
  };
}
export async function productWatchAction(input, user) {
  if (input.action === 'server_product_watch_history') {
    if (!idValid(input.productId)) throw new Error('商品编号无效');
    const rows = (
      await pool.query(
        'SELECT value FROM workspace_documents WHERE name LIKE $1 ORDER BY name DESC LIMIT 90',
        [`product-watch:observation:${stableId(input.productId)}:%`],
      )
    ).rows.map((r) => r.value);
    return watchTrends(rows);
  }
  if (!['MX', 'US', 'VN'].includes(input.market))
    throw new Error('请选择监控市场');
  const key = `product-watch:config:${input.market}`;
  if (input.action === 'server_product_watch_config')
    return {
      config: {
        ...watchDefaults(input.market),
        ...(await read(key)),
        monthlyHistory: true,
      },
    };
  requireAdmin(user);
  const c = await pool.connect();
  let held = false;
  try {
    held = await lock(c, 'monitor-config');
    if (!held) throw new Error('监控配置正在保存，请稍后重试');
    if (input.action === 'server_product_watch_save') {
      const previous = await read(key, c);
      const next = watchConfig(input);
      const changed =
        !previous ||
        previous.enabled !== next.enabled ||
        previous.time !== next.time;
      const at = new Date(Date.now()).toISOString();
      const config = {
        ...previous,
        ...next,
        ...(changed
          ? {
              scheduleRevision: randomUUID(),
              scheduleError: '',
              scheduleErrorAt: null,
            }
          : {}),
        // A no-op legacy save must not look like a newly configured slot.
        scheduleChangedAt: changed
          ? at
          : previous.scheduleChangedAt || previous.updatedAt || at,
        updatedAt: at,
      };
      await putDocument('workspace_documents', key, config, false, c);
      return { config };
    }
    if (input.action === 'server_product_watch_run') {
      const day = discoveryDay(Date.now());
      const config = await resolveSchedule(
        (await read(key, c)) || watchDefaults(input.market),
        day,
        c,
      );
      const job = await submit(config, day, c, true);
      await putDocument(
        'workspace_documents',
        key,
        {
          ...config,
          lastJobId: job.id,
          scheduleError: '',
          scheduleErrorAt: null,
        },
        false,
        c,
      );
      return {
        jobId: job.id,
        created: job.created,
        status: job.cancelled ? 'cancelled' : job.status,
        day,
        replacesJobId: job.input.replacesJobId,
      };
    }
    throw new Error('不支持的商品持续监控操作');
  } finally {
    if (held) await unlock(c, 'monitor-config');
    c.release();
  }
}
// Called exclusively while holding the common runner/deployment lock.
export async function tickProductWatch(now = Date.now()) {
  const c = await pool.connect();
  let held = false;
  try {
    held = await lock(c, 'monitor-config');
    if (!held) return;
    for (const market of ['US', 'MX', 'VN']) {
      const key = `product-watch:config:${market}`;
      const stored = await read(key, c);
      if (!stored) continue;
      const day = scheduleSlot(stored, now);
      if (!day) continue;
      const config = await resolveSchedule(stored, day, c);
      const slot = scheduleKey(config, day);
      if (
        config.lastScheduleKey === slot ||
        (!config.scheduleRevision && config.lastScheduledDay === day)
      )
        continue;
      let job;
      try {
        job = await submit(config, day, c);
      } catch (error) {
        if (error.code !== 'PRODUCT_WATCH_BLOCKED') throw error;
        // Keep this slot due and let other markets proceed independently.
        if (config.scheduleError !== error.message)
          await putDocument(
            'workspace_documents',
            key,
            {
              ...config,
              scheduleError: error.message,
              scheduleErrorAt: new Date(now).toISOString(),
            },
            false,
            c,
          );
        continue;
      }
      await putDocument(
        'workspace_documents',
        key,
        {
          ...config,
          lastScheduledDay: day,
          lastScheduleKey: slot,
          lastJobId: job.id,
          scheduleError: '',
          scheduleErrorAt: null,
        },
        false,
        c,
      );
    }
  } finally {
    if (held) await unlock(c, 'monitor-config');
    c.release();
  }
}

export async function runProductWatch(job, overrides = {}) {
  const io = {
    pool,
    read,
    readProduct,
    upsertProduct,
    collect,
    putDocument,
    saveCheckpoint,
    now: Date.now,
    ...overrides,
  };
  const cp = structuredClone(job.checkpoint);
  const cancelled = async () =>
    (
      await io.pool.query('SELECT cancelled FROM research_jobs WHERE id=$1', [
        job.id,
      ])
    ).rows[0]?.cancelled;
  if (await cancelled()) return io.saveCheckpoint(job, cp, 'cancelled');
  if (job.input.day !== discoveryDay(io.now()))
    return io.saveCheckpoint(
      job,
      {
        ...cp,
        finishedAt: new Date(io.now()).toISOString(),
        logs: [
          ...cp.logs,
          '已错过计划日期，跳过旧快照；今日任务将重新读取当前商品，不补造历史价格。',
        ],
      },
      'cancelled',
    );
  if (!cp.pending.length && !cp.exhausted) {
    const rows = (
      await io.pool.query(
        sql(
          "SELECT name,value FROM workspace_documents WHERE name LIKE 'business:products:%' AND name>$1 AND value->>'market'=$2 AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(value->'newProductClassifications','[]'::jsonb)) e WHERE e->>'type' IN ('regular_new','fbm_new','new_listing')) ORDER BY name LIMIT 200",
          "SELECT name,value FROM workspace_documents WHERE name LIKE 'business:products:%' AND name>$1 AND JSON_UNQUOTE(JSON_EXTRACT(value,'$.market'))=$2 AND (JSON_SEARCH(value,'one','regular_new',NULL,'$.newProductClassifications[*].type') IS NOT NULL OR JSON_SEARCH(value,'one','fbm_new',NULL,'$.newProductClassifications[*].type') IS NOT NULL OR JSON_SEARCH(value,'one','new_listing',NULL,'$.newProductClassifications[*].type') IS NOT NULL) ORDER BY name LIMIT 200",
        ),
        [cp.cursor, job.input.market],
      )
    ).rows;
    cp.pending = rows.map((r) => r.value.id);
    cp.cursor = rows.at(-1)?.name || cp.cursor;
    cp.exhausted = rows.length < 200;
    cp.total = (cp.total || 0) + rows.length;
    return io.saveCheckpoint(job, cp, 'running');
  }
  if (!cp.pending.length)
    return io.saveCheckpoint(
      job,
      { ...cp, finishedAt: new Date(io.now()).toISOString() },
      cp.failures.length ? 'partial' : 'completed',
    );
  const id = cp.pending[0];
  const at = new Date(io.now()).toISOString();
  const observationKey = `product-watch:observation:${stableId(id)}:${job.input.day}`;
  try {
    const stored = await io.read(observationKey);
    // A fresh task may retry a failed observation, including legacy records
    // without a job ID. Replaying this same task still uses its saved result.
    const retryFailed = stored?.status === 'failed' && stored.jobId !== job.id;
    if (stored && !retryFailed) {
      if (stored.status === 'failed')
        cp.failures.push(`${id}：${stored.reason}`);
      if (stored.status === 'completed') {
        cp.succeeded++;
        const latest = await io.read(`product-watch:latest:${id}`);
        if (!latest || latest.at <= stored.at)
          await io.putDocument(
            'workspace_documents',
            `product-watch:latest:${id}`,
            stored,
            false,
          );
      }
      cp.logs.push(`${id}：本日观察已保存，跳过重复采集`);
    } else {
      const product = await io.readProduct(id);
      if (!inNewProductPool(product) || product.market !== job.input.market)
        throw new Error('商品已移出本监控范围');
      if (
        !['Amazon', 'Shopee', 'Temu', 'TikTok Shop'].includes(
          product.sourcePlatform,
        ) ||
        !product.sourceProductId
      )
        throw new Error('缺少可监控的Sorftime商品身份');
      cp.calls++;
      const result = await io.collect(job, `watch:detail:${stableId(id)}`, {
        sources: ['product_intake_source'],
        sorftimeRequestLimit: 1,
        provider: 'sorftime',
        op: 'detail',
        product,
      });
      if (!result.product)
        throw new Error(
          result.message ||
            '来源未返回商品详情，保留旧资料；本日价格和销量留空',
        );
      if (await cancelled()) return io.saveCheckpoint(job, cp, 'cancelled');
      let daily = [];
      let dailyError;
      if (product.sourcePlatform === 'Amazon') {
        try {
          cp.calls++;
          const sales = await io.collect(job, `watch:daily:${stableId(id)}`, {
            sources: ['product_watch_source'],
            sorftimeRequestLimit: 1,
            provider: 'sorftime',
            product,
          });
          daily = sales.dailySales || [];
          if (sales.unsupported) dailyError = sales.message;
        } catch (error) {
          dailyError = String(error.message).slice(0, 500);
        }
      }
      if (await cancelled()) return io.saveCheckpoint(job, cp, 'cancelled');
      const previous = await io.read(`product-watch:latest:${id}`);
      const monthlyTrends = sameMonthlyIdentity(
        previous?.monthlyTrends,
        product,
      )
        ? structuredClone(previous.monthlyTrends)
        : { identity: monthlyTrendIdentity(product) };
      if (
        job.input.monthlyHistory === true &&
        product.sourcePlatform === 'Amazon'
      ) {
        for (const metric of monthlyTrendMetrics) {
          // New tasks refresh both metrics with every observation. Tasks frozen
          // before this policy retain their original seven-day request plan.
          if (
            job.input.monthlyHistoryCadence !== 'watch' &&
            !monthlyTrendDue(monthlyTrends, product, metric, at)
          )
            continue;
          if (await cancelled()) return io.saveCheckpoint(job, cp, 'cancelled');
          const old = monthlyTrends[metric];
          try {
            cp.calls++;
            const result = await io.collect(
              job,
              `watch:monthly:${metric}:${stableId(id)}`,
              {
                sources: ['product_watch_source'],
                sorftimeRequestLimit: 1,
                provider: 'sorftime',
                product,
                monthlyMetric: metric,
              },
            );
            if (result.unsupported || !result.monthlyTrend)
              throw new Error(result.message || '来源未返回历史月度数据');
            monthlyTrends[metric] =
              result.monthlyTrend.points.length === 0 && old?.points?.length
                ? { ...old, checkedAt: at, empty: true, error: undefined }
                : {
                    ...result.monthlyTrend,
                    checkedAt: at,
                    empty: result.monthlyTrend.points.length === 0,
                  };
          } catch (error) {
            monthlyTrends[metric] = {
              ...old,
              checkedAt: at,
              error: String(error.message).slice(0, 500),
            };
            cp.failures.push(
              `${id}：${metric === 'SalesVolume' ? '历史月销量' : '历史月销售额'} ${monthlyTrends[metric].error}`,
            );
          }
        }
      }
      if (await cancelled()) return io.saveCheckpoint(job, cp, 'cancelled');
      const value = observation(
        result.product,
        previous,
        at,
        job.input.day,
        daily,
      );
      value.jobId = job.id;
      value.monthlyTrends = monthlyTrends;
      if (dailyError) {
        value.dailyError = dailyError;
        cp.failures.push(`${id}：每日销量 ${dailyError}`);
      }
      await io.upsertProduct(result.product);
      await io.putDocument(
        'workspace_documents',
        observationKey,
        value,
        !retryFailed,
      );
      await io.putDocument(
        'workspace_documents',
        `product-watch:latest:${id}`,
        value,
        false,
      );
      cp.succeeded++;
    }
  } catch (error) {
    const reason = String(error.message).slice(0, 500);
    cp.failures.push(`${id}：${reason}`);
    const stored = await io.read(observationKey);
    await io.putDocument(
      'workspace_documents',
      observationKey,
      {
        productId: id,
        jobId: job.id,
        day: job.input.day,
        at,
        status: 'failed',
        reason,
      },
      stored?.status !== 'failed',
    );
  }
  cp.pending.shift();
  cp.index++;
  cp.failures = cp.failures.slice(-200);
  cp.logs = cp.logs.slice(-100);
  return io.saveCheckpoint(job, cp, 'running');
}
