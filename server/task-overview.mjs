import { createHash } from 'node:crypto';
import { checkpointFailureCount, checkpointStopReason, safeTaskError, unrecordedStopReason } from './task-stop-reason.mjs';
import { healthDiscoveryProgress } from './health-discovery-progress.mjs';
import { ingredientTrendProgress } from './ingredient-trend-progress.mjs';
const resourceKey = (w) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        w.routeId,
        w.provider,
        w.op,
        w.term,
        w.category?.id,
        w.url,
        w.domain,
        w.page,
        w.cursor,
        w.productId,
      ]),
    )
    .digest('hex');
const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
const terminal = (status) =>
  ['awaiting_review', 'cancelled', 'completed', 'failed', 'partial'].includes(
    status,
  );
export function taskOverview(job, task) {
  const cp = job.checkpoint || {};
  const input = job.input || {};
  const c = task.researchProgress || task.collectionProgress;
  const p = task.progress;
  const state = job.cancelled ? 'cancelled' : job.status;
  const healthDiscovery = healthDiscoveryProgress(job);
  const ingredientTrend = ingredientTrendProgress(job);
  let failed = checkpointFailureCount(cp.failures);
  let processed = count(c?.done);
  let succeeded = null;
  let total = count(c?.total);
  let waiting = count(c?.waiting);
  if (ingredientTrend) {
    ({ total, processed } = ingredientTrend);
    waiting = ingredientTrend.waiting ? 1 : 0;
  } else if (healthDiscovery) {
    ({ total, processed, succeeded, failed } = healthDiscovery.categories);
    waiting = 0;
  } else if (input.kind === 'selection_probe') {
    total = (input.seeds?.length || 0) * (input.sources?.length || 0);
    processed = cp.index || 0;
    failed = cp.failures?.length || 0;
    waiting = 0;
  } else if (input.kind === 'product_watch') {
    total = cp.total || 0; processed = cp.index || 0; succeeded = cp.succeeded || 0; failed = cp.failures?.length || 0; waiting = 0;
  } else if (cp.personaProgress) {
    ({ total, processed, succeeded, failed } = cp.personaProgress);
  } else if (p) {
    total = count(p.total || input.limit);
    processed = count(p.processed);
    succeeded = count(
      p.succeeded ??
        p.rows?.filter((row) => ['collected', 'no_signal'].includes(row.status))
          .length ??
        Math.max(0, processed - p.failed),
    );
    failed = count(p.failed);
    waiting = count(p.retryPending);
    // Expansion-only jobs report discovery/Semrush progress, not Google trend rows.
    if (input.expansionOnly) {
      total = count(p.discoveryTotal) + (p.semrushEnabled ? count(p.total) : 0);
      processed = count(p.discoveryDone) + (p.semrushEnabled ? count(p.metricProcessed) : 0);
      succeeded = p.semrushEnabled ? count(p.succeeded) : count(p.discovered);
      failed = count(p.failed) + count(p.discoveryFailed);
      waiting = 0;
    }
  } else if (input.kind === 'products' && cp.siteWork) {
    total = input.records?.length || 0;
    succeeded = cp.siteWork.filter((w) =>
      ['completed', 'empty'].includes(w.status),
    ).length;
    failed = cp.siteWork.filter((w) =>
      ['blocked', 'failed', 'partial'].includes(w.status),
    ).length;
    processed = succeeded + failed;
    waiting = cp.siteWork.filter((w) => w.status === 'retry_wait').length;
  } else if (['evidence_analysis', 'market_analysis'].includes(input.kind)) {
    total = 1;
    processed = terminal(state) ? 1 : 0;
    succeeded = ['awaiting_review', 'completed'].includes(state) ? 1 : 0;
  } else {
    total ||=
      cp.work?.length ||
      input.records?.length ||
      (Array.isArray(input.urls) ? input.urls.length : 0) ||
      input.seeds?.length ||
      1;
    processed = Math.min(total, count(cp.index));
    if (['awaiting_review', 'completed'].includes(state)) processed = total;
    if (['awaiting_review', 'completed'].includes(state) && !failed)
      succeeded = total;
  }
  if (input.resourceDiscovery)
    failed = new Set(
      (cp.stopReasons || [])
        .filter((r) => r.status !== 'quantity_reached')
        .map((r) => r.key),
    ).size;
  const unknown = count(
    cp.personaProgress?.unknownCharges ??
      c?.unknownCharges ??
      cp.unknownCharges ?? p?.metricUnknown,
  );
  let reason =
    cp.personaProgress?.reason ||
    c?.stopReason ||
    cp.stopReason ||
    cp.error ||
    '';
  if (['failed', 'partial'].includes(state) && !reason)
    reason = checkpointStopReason(cp) || unrecordedStopReason;
  const translationWarnings = [...new Set((cp.keywords || [])
    .filter((record) => record.collectionTranslation?.status === 'partial')
    .map((record) => record.collectionTranslation.message || '中文翻译未完成，原文已保留'))];
  if (input.expansionOnly && p) reason = [...new Set([
    reason ? `${['failed', 'partial'].includes(state) ? '停止原因：' : ''}${reason}` : '',
    `已得到 ${p.discovered} 个关键词（含与已有词合并的结果）；发现组合 ${p.discoveryDone}/${p.discoveryTotal}`,
    p.semrushEnabled ? `月搜索量已处理 ${p.metricProcessed}/${p.total}，成功 ${p.succeeded}，失败 ${p.failed}，未执行 ${p.metricPending}，结果待确认 ${p.metricUnknown || 0}` : '本任务未选择月搜索量',
    p.discoveryFailed ? `来源返回失败 ${p.discoveryFailed} 次` : '',
    p.metricBlockReason,
    ...translationWarnings.slice(0, 3),
  ].filter(Boolean))].join('；');
  if (unknown)
    reason = [reason, '来源扣费或请求结果未确认，未自动重放该请求；其他已取得结果保留'].filter(Boolean).join('；');
  else if (state === 'cancelled')
    reason = '用户取消，当前请求结束后停止；已有结果保留';
  else if (['failed', 'partial'].includes(state) && !reason)
    reason =
      checkpointStopReason(cp) || unrecordedStopReason;
  const reasons = {
    request_limit: '达到本次请求上限，剩余步骤未采集',
    rate_limit: '来源限流，等待冷却',
    paid_budget: '达到托管请求上限',
    browser_budget: '达到浏览器页数上限',
  };
  reason = reasons[reason] || reason;
  if (input.kind === 'persona_research' && state === 'completed') reason = '';
  let percent = total
    ? Math.min(healthDiscovery && processed < total ? 99 : 100, Math.round((processed / total) * 100))
    : null;
  if (ingredientTrend) percent = ingredientTrend.percent;
  let outcome = '状态待核对';
  if (input.expansionOnly && ['completed', 'awaiting_review'].includes(state) && (failed || processed < total))
    outcome = '本轮结束 · 部分环节未完成';
  else if (['failed', 'partial'].includes(state))
    outcome = ingredientTrend?.operation === 'analyze' ? '已停止 · 分析未完成' : '已停止 · 采集未完成';
  else if (state === 'cancelled') outcome = '已取消 · 结果保留';
  else if (state === 'queued') outcome = '已排队';
  else if (state === 'running') {
    outcome = waiting ? '执行中 · 部分等待' : '正在执行';
    if (healthDiscovery) outcome = healthDiscovery.phase;
    if (ingredientTrend) outcome = ingredientTrend.phase;
  } else if (['awaiting_review', 'completed'].includes(state))
    outcome = ingredientTrend?.operation === 'analyze' ? '本次分析完成' : '本次采集目标完成';
  const elapsedStart = Date.parse(cp.startedAt || p?.startedAt || '');
  if (input.kind === 'collection_batch_merge') {
    outcome = state === 'completed' ? '批次合并完成 · 汇总后台更新'
      : state === 'failed' ? '合并失败 · 原数据保留'
        : state === 'cancelled' ? '已取消合并'
          : cp.phase === 'waiting_index' ? '后台等待索引 · 自动继续' : '合并任务已排队';
  }
  const elapsedEnd = Date.parse(cp.finishedAt || p?.finishedAt || '');
  return {
    ...(healthDiscovery ? { healthDiscovery } : {}),
    ...(ingredientTrend ? { ingredientTrend } : {}),
    status: state,
    total,
    processed: Math.min(total, processed),
    succeeded,
    failed,
    waiting,
    remaining: Math.max(0, total - processed),
    percent,
    outcome,
    reason: safeTaskError(reason),
    startedAt: cp.startedAt || p?.startedAt || '',
    finishedAt: cp.finishedAt || p?.finishedAt || '',
    elapsedSeconds:
      Number.isFinite(elapsedStart) && Number.isFinite(elapsedEnd)
        ? Math.max(0, Math.round((elapsedEnd - elapsedStart) / 1000))
        : null,
  };
}
const title = (w) =>
  w.domain || w.term || w.title || w.brand || w.productId || w.url || w.id;
export function taskCollections(job, task, requests = []) {
  const cp = job.checkpoint || {};
  const input = job.input || {};
  const p = task.progress;
  const status = job.cancelled ? 'cancelled' : job.status;
  let rows;
  if (cp.personaProgress?.rows) return cp.personaProgress.rows;
  if (p?.rows?.length)
    rows = p.rows.map((r, i) => ({
      id: r.id,
      title: r.term,
      market: r.market,
      index: i,
      status: r.status,
      done: ['collected', 'no_signal'].includes(r.status) ? 1 : 0,
      total: 1,
      message: r.message,
    }));
  else if (task.researchProgress?.rows?.length)
    rows = task.researchProgress.rows.map((r, i) => ({
      ...r,
      index: i,
      title: r.domain || r.brand,
      done: ['completed', 'empty'].includes(r.status) ? 1 : 0,
      total: 1,
    }));
  else {
    const candidates =
      cp.work ||
      input.initialWork ||
      input.records ||
      input.urls ||
      input.seeds;
    const works = Array.isArray(candidates)
      ? candidates
      : [input.title || '采集与分析'];
    rows = works.slice(0, 1000).map((w, i) => {
      const resourceId = input.resourceDiscovery ? resourceKey(w) : undefined;
      const stoppedAt =
        resourceId &&
        cp.stopReasons?.findLast((reason) => reason.key === resourceId);
      const current = i === (cp.index || 0);
      const done =
        i < (cp.index || 0) ||
        ['awaiting_review', 'completed'].includes(status);
      const stopped = terminal(status) && !done;
      return {
        id: resourceId || String(i),
        index: i,
        title: typeof w === 'string' ? w : title(w) || '采集步骤 ' + (i + 1),
        market: w.market,
        status:
          stoppedAt?.status ||
          (done
            ? 'processed'
            : stopped
              ? 'not_started'
              : current && status === 'running'
                ? 'running'
                : 'pending'),
        done: done ? 1 : 0,
        total: 1,
        message:
          stoppedAt?.message ||
          (typeof w === 'object'
            ? [w.provider, w.op, w.message].filter(Boolean).join(' · ')
            : ''),
      };
    });
  }
  const requestLog = cp.requestLog || task.researchProgress?.requestLog || [];
  const pending = [];
  const requestError = (error) => {
    const detail = safeTaskError(error);
    const category = /429|Too Many Requests/i.test(detail)
      ? '来源限流，未采集完成'
      : /401|403|登录|权限/.test(detail)
        ? '来源登录或权限受限'
        : /未知|未确认|扣费/.test(detail)
          ? '请求结果或扣费未确认，未重放'
          : '';
    return [category, detail].filter(Boolean).join('：') || '请求失败，历史记录未保存具体错误；已有结果保留';
  };
  const event = (r) => ({
    at: r.timing?.startedAt || r.created_at || '',
    step: r.step,
    status: r.status,
    message: r.status === 'failed'
      ? requestError(r.error)
      : r.status === 'started' && terminal(status)
        ? '请求结果未确认，未自动重放'
        : '',
  });
  for (const request of requests) {
    const step = String(request.step);
    const prefix = step.split(':')[0];
    // Discovery indices refer to seed/market combinations, not result keywords.
    const supported = p
      ? ['trend-v2', 'trend', 'sem-metric']
      : input.resourceDiscovery
        ? []
        : [
            'platform',
            'ads',
            'domain',
            'sites',
            'metrics',
            'social',
            'transcript',
            'sem-sites',
          ];
    const match =
      supported.includes(prefix) && step.match(/^[^:]+:(\d+)(?::|$)/);
    const row =
      input.resourceDiscovery && prefix === 'resource'
        ? rows.find(
            (candidate) => candidate.id === step.slice('resource:'.length),
          )
        : match && rows[Number(match[1])];
    if (row) (row.executions ||= []).push(event(request));
    else pending.push(event(request));
  }
  for (const row of rows) {
    row.executions ||= [];
    for (const r of requestLog) {
      let host = '';
      try {
        host = new URL(r.url).hostname.replace(/^www\./, '');
      } catch {}
      if (row.domain === host || rows.length === 1)
        row.executions.push({
          at: r.at,
          status: r.status,
          httpStatus: r.httpStatus,
          message: r.message,
          step: r.url,
        });
    }
  }
  if (pending.length)
    rows.unshift({
      id: 'shared-execution',
      title: '前置发现与共用采集步骤',
      status: 'processed',
      done: pending.filter((r) => r.status !== 'started').length,
      total: pending.length,
      message: '这些记录不属于单个结果对象，按原步骤单独展示',
      executions: pending,
    });
  return rows;
}
