import { createHash } from 'node:crypto';

import { normalizeTerm } from './domain.mjs';
import { keywordIdentity } from './keyword-identity.mjs';
import { validSemrushTrend } from './semrush-keyword-trends.mjs';

const sources = new Set([
  'amazon_autocomplete',
  'google_autocomplete',
  'semrush',
]);
const markets = new Set(['MX', 'US', 'VN']);
export const jobKind = 'selection_probe';
export function marketOf(value) {
  if (!markets.has(value)) throw new Error('请选择一个具体市场');
  return value;
}

export function termsOf(input, limit, optional = false) {
  if (!Array.isArray(input) || input.length > limit)
    throw new Error(`最多提交 ${limit} 个搜索词`);
  const map = new Map();
  for (const raw of input) {
    const term = typeof raw === 'string' ? normalizeTerm(raw) : '';
    if (
      !term ||
      term.length > 120 ||
      !/[\p{L}\p{N}]/u.test(term) ||
      /[\p{Cc}]/u.test(term)
    )
      throw new Error('请填写 1 至 120 字的有效搜索词');
    const key = keywordIdentity(term);
    if (!map.has(key)) map.set(key, term);
  }
  if (!optional && map.size === 0) throw new Error('请至少选择一个搜索词');
  return [...map.values()];
}

export function probeInput(input, owner) {
  const market = marketOf(input.market);
  const operation = input.operation;
  if (!['expand', 'measure'].includes(operation))
    throw new Error('未知的验证步骤');
  const seeds = termsOf(input.terms, operation === 'expand' ? 3 : 16);
  const selected = Array.isArray(input.sources)
    ? [...new Set(input.sources)].toSorted((a, b) =>
        String(a).localeCompare(String(b)),
      )
    : [];
  if (selected.length === 0 || selected.some((k) => !sources.has(k)))
    throw new Error('请选择有效的关键词来源');
  if (market === 'VN' && selected.includes('amazon_autocomplete'))
    throw new Error('越南站暂不支持 Amazon 联想词');
  if (
    operation === 'measure' &&
    (selected.length !== 1 || selected[0] !== 'semrush')
  )
    throw new Error('查量仅支持 Semrush 网页搜索');
  const refresh = input.refresh === true && operation === 'measure';
  const terms = seeds
    .map((seed) => keywordIdentity(seed))
    .toSorted((a, b) => a.localeCompare(b));
  const key = createHash('sha256')
    .update(
      JSON.stringify([owner, market, operation, selected, terms, refresh]),
    )
    .digest('hex');
  return {
    kind: jobKind,
    market,
    markets: [market],
    operation,
    seeds,
    sources: selected,
    owner,
    key,
    refresh,
    // Cap each seed/source separately. Do not start bulk or recurring jobs here.
    limit: operation === 'expand' ? 12 : seeds.length,
    depth: 1,
  };
}

export function matchingMetrics(metrics, market) {
  if (
    metrics?.market !== market ||
    !/semrush/i.test(metrics?.source || '') ||
    (metrics.database && String(metrics.database).toUpperCase() !== market)
  )
    return;
  return metrics;
}

export function usableMetrics(metrics, market) {
  const m = matchingMetrics(metrics, market);
  if (
    !m ||
    !Number.isFinite(m.monthlySearchVolume) ||
    m.monthlySearchVolume <= 0 ||
    !validSemrushTrend(m.searchTrend) ||
    !m.searchTrend.values.some((v) => v > 0)
  )
    return false;
  const date = Date.parse(m.collectedAt);
  return (
    Number.isFinite(date) &&
    new Date(date).toISOString().slice(0, 7) ===
      new Date(m.searchTrend.collectedAt).toISOString().slice(0, 7)
  );
}

export function combineMatches(entries, market) {
  const grouped = new Map();
  for (const r of entries) {
    if (!r || r.market !== market || !r.term || r.dataNature === 'demo')
      continue;
    const key = keywordIdentity(r.term);
    const old = grouped.get(key);
    const metrics = matchingMetrics(r.metrics, market);
    const saved = old?.metrics;
    const paths = [
      ...new Set([...(old?.paths || []), ...(r.paths || [])]),
    ].slice(0, 10);
    const rank = (m) => {
      if (!m) return 0;
      if (usableMetrics(m, market)) return 3;
      return validSemrushTrend(m.searchTrend) ||
        Number.isFinite(m.monthlySearchVolume)
        ? 2
        : 1;
    };
    const replace =
      rank(metrics) > rank(saved) ||
      (metrics &&
        rank(metrics) === rank(saved) &&
        (Date.parse(metrics.collectedAt) || 0) >
          (Date.parse(saved?.collectedAt) || 0));
    const best = replace || !old ? r : old;
    grouped.set(key, {
      ...best,
      key,
      paths,
      metrics: replace ? metrics : saved,
      id: old?.id || r.id,
      termZh: old?.termZh || r.termZh,
      source: best.source || r.source,
      seedTerm: best.seedTerm || r.seedTerm,
      productIds: [
        ...new Set([...(old?.productIds || []), ...(r.productIds || [])]),
      ],
      message:
        (replace ? r.message : old?.message) ||
        (saved && !replace ? '' : r.message),
    });
  }
  return [...grouped.values()];
}

function probeOptions(input, source) {
  if (input.operation === 'measure')
    return input.refresh ? { semrushRefreshMetrics: true } : {};
  const limit = { limit: input.limit, depth: 1 };
  return source === 'semrush'
    ? { ...limit, semExpansion: true, stopOnUnknownUsage: true }
    : limit;
}
export function probePlan(input) {
  return input.seeds.flatMap((seed, i) =>
    input.sources.map((source) => ({
      seed,
      source,
      step: `probe:${input.operation}:${i}:${source}`,
      request: {
        sources: [source],
        markets: [input.market],
        keywords: [seed],
        ...probeOptions(input, source),
      },
    })),
  );
}
function metricWarning(metrics, market) {
  if (!metrics) return '未取得同市场搜索指标';
  if (!Number.isFinite(metrics.monthlySearchVolume))
    return '来源未返回月搜索量';
  if (!validSemrushTrend(metrics.searchTrend))
    return '缺少完整趋势，可勾选更新后再试';
  if (metrics.monthlySearchVolume === 0) return '月搜索量为零';
  return usableMetrics(metrics, market) ? '' : '曲线全零或采集月份不同';
}
function acceptResponse(input, item, response, cp) {
  const { seed, source } = item;
  const measured = input.operation === 'measure';
  const rows = [];
  const received = response.generatedAt || new Date().toISOString();
  if (measured) {
    const metrics = matchingMetrics(response.metrics, input.market);
    const message = metricWarning(metrics, input.market);
    if (metrics)
      rows.push({
        term: seed,
        seedTerm: seed,
        source: 'Semrush 关键词概览',
        market: input.market,
        metrics,
        collectedAt: metrics?.collectedAt || received,
        message,
        paths: [response.cached ? '复用 Semrush 缓存' : 'Semrush 关键词概览'],
      });
    if (message) cp.failures.push(`${seed} · ${message}`);
    if (response.cached) cp.cached++;
  } else {
    for (const group of response.suggestions || []) {
      if (group.market && group.market !== input.market) continue;
      for (const warning of group.sources || []) {
        if (['error', 'failed', 'partial'].includes(warning.status))
          cp.failures.push(`${seed} · ${warning.source || source} 未完整返回`);
      }
      for (const hit of group.items || []) {
        const term = typeof hit.term === 'string' && normalizeTerm(hit.term);
        if (!term || term.length > 120 || rows.length >= input.limit) continue;
        const label =
          {
            google_autocomplete: 'Google 联想',
            amazon_autocomplete: 'Amazon 联想',
          }[source] || String(hit.source || source).slice(0, 120);
        const metrics =
          source === 'semrush'
            ? matchingMetrics(hit.metrics, input.market)
            : undefined;
        rows.push({
          term,
          seedTerm: seed,
          source: label,
          market: input.market,
          metrics,
          collectedAt: metrics?.collectedAt || received,
          paths: [`${seed} → ${label}`],
        });
      }
    }
  }
  if (Number.isFinite(response.apiUnits)) cp.units += response.apiUnits;
  cp.unknown += Number(response.semrushUnknownCharges || 0);
  if (
    source === 'semrush' &&
    !response.cached &&
    (!Number.isSafeInteger(response.apiUnits) || response.apiUnits < 0)
  )
    cp.unknown++;
  cp.records = combineMatches([...cp.records, ...rows], input.market);
  const summary = response.cached ? '已复用缓存' : '已查询';
  cp.logs.push(
    `${seed} · ${source} · ${measured ? summary : `${rows.length} 个候选词`}`,
  );
}

function probeFailureReason(error) {
  const message = String(error?.message || '');
  if (/429|限流/.test(message)) return '来源限流，请核对额度后再查';
  if (/401|403|权限|额度|过期|订阅/.test(message))
    return '请检查数据源权限与额度';
  if (/配置|密钥|解密/.test(message)) return '请检查数据源配置';
  if (/未知|重复|unknown/i.test(message)) return '上次请求结果未知，未重复提交';
  if (/不支持该国家/.test(message)) return '此报告不支持当前市场';
  if (
    error?.code === 'SEMRUSH_REPORT_FORMAT' ||
    /报告格式|报告标识|数据行/.test(message)
  )
    return '报告格式异常，未取得可用数据';
  if (/timeout|timed out|超时|fetch failed|网络|ECONN|ENOTFOUND/i.test(message))
    return '连接超时或中断，未确认返回结果';
  return '未收到完整结果，请查看任务记录';
}

// Temporary samples live only in this job checkpoint. The shared request journal
// commits the response before we advance the cursor, including after a restart.
export async function runProbe(job, io) {
  // A stopped lookup can still be promoted using its verified partial results.
  const plan = probePlan(job.input);
  const cp = {
    index: 0,
    records: [],
    failures: [],
    logs: [],
    units: 0,
    unknown: 0,
    cached: 0,
    ...structuredClone(job.checkpoint),
  };
  const finish = (status) => io.saveCheckpoint(job, cp, status);
  if (cp.blocked) return finish('partial');
  for (; cp.index < plan.length;) {
    if (await io.cancelled(job.id)) return finish('cancelled');
    const item = plan[cp.index];
    try {
      const response = await io.collect(job, item.step, item.request);
      acceptResponse(job.input, item, response, cp);
      cp.index++;
      if (
        item.source === 'semrush' &&
        (cp.unknown ||
          response.suggestions?.some((g) =>
            g.sources?.some((s) => s.status === 'error'),
          ))
      ) {
        cp.blocked = true;
        cp.failures.push(
          'Semrush 有异常或用量未知，已停止后续查询，请在监控与任务核实',
        );
        return finish('partial');
      }
    } catch (error) {
      if (await io.cancelled(job.id)) return finish('cancelled');
      // Never put provider payloads, account details or credentials in the UI.
      const reason = probeFailureReason(error);
      cp.failures.push(`${item.seed} · ${item.source} · ${reason}`);
      if (
        item.source === 'semrush' ||
        /未知|重复|unknown/i.test(error?.message || '')
      ) {
        if (item.source === 'semrush') cp.unknown++;
        cp.blocked = true;
        return finish('partial');
      }
      cp.index++;
    }
    await finish('running');
  }
  if (cp.records.length === 0 && job.input.operation === 'expand')
    cp.failures.push('没有返回候选词，请换一个具体的搜索短语');
  return finish(cp.failures.length > 0 ? 'partial' : 'completed');
}
