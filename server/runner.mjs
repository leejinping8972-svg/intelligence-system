import { healthCoverageSteps } from './health-category-domain.mjs';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

import { requireAdmin } from './auth.mjs';
import { batchMergeTask, createCollectionBatchJobs } from './collection-batch-jobs.mjs';
import { runProductWatch, tickProductWatch } from './product-watch-store.mjs';
import { tickDailyDiscovery } from './daily-discovery.mjs';
import { discoveryKinds, runDiscoveryMonitor, tickDiscoveryMonitors } from './discovery-monitor-store.mjs';
import { probePlan, runProbe } from './selection-probe.mjs';
import { runProductKeywords } from './product-keywords-store.mjs';
import { runSourceFields } from './source-field-store.mjs';
import { withAnalysisTask } from './source-analysis-stage.mjs';
import { runSourceAnalysisQueue, sourceAnalysisFilter } from './source-analysis-queue.mjs';
import { lock, putDocument, sql, unlock } from './database.mjs';
import {
  KEYWORD_EXPANSION_FETCH_CAP,
  naturalKey,
  normalizeTerm,
} from './domain.mjs';
import { patchCollection, runEnrichment } from './enrichment-jobs.mjs';
import { runInsightJob } from './insight-jobs.mjs';
import { jobProgress, runnableJob } from './job-progress.mjs';
import { submitResearchTrends } from './keyword-trends-store.mjs';
import { runMarketJob } from './market-jobs.mjs';
import { runMarketReport } from './market-report-jobs.mjs';
import { tickMarketResearch } from './market-research.mjs';
import { assessKeyword, classifyKeyword } from './model.js';
import { runPersonaResearch } from './persona-research-store.mjs';
import { completionProgress } from './platform-product-completion.mjs';
import { runPlatformProducts } from './platform-products-jobs.mjs';
import { runProductsJob } from './product-jobs.mjs';
import { productProgress } from './product-queue.mjs';
import { resourceResumeAllowed } from './product-resource-domain.mjs';
import { runSemrushSitesJob } from './semrush-sites-store.mjs';
import { collect, pool, saveCheckpoint, saveKeyword, usage } from './store.mjs';
import { keywordIdentity } from './keyword-identity.mjs';
import { expansionKeywordId } from './keyword-expansion-identity.mjs';
import { taskOverview } from './task-overview.mjs';
import { taskContext } from './task-context.mjs';
import { projectJobTasks } from './task-projection.mjs';
import { initializeTrendQueue, runTrendJob } from './trend-queue.mjs';
import { createQueueScheduling, ingredientDependencyFilter } from './queue-scheduling.mjs';
const label = { US: '美国', MX: '墨西哥', VN: '越南' };
export function jobTasks(job) {
  return projectJobTasks(job, projectKnownJob).map((task) =>
    task.readOnly ? task : {
      ...task,
      ...(job.input.manualSalesVerification ? { title: `云端 · 商品销量核对 · ${label[task.market] || '市场未记录'}` } : {}),
      context: taskContext(job),
      overview: taskOverview(job, task),
    },
  );
}
function projectKnownJob(job) {
  if (job.input.kind === 'selection_probe') {
    const plan = probePlan(job.input);
    const cp = job.checkpoint || {};
    const done = cp.index || 0;
    const stage = job.input.operation === 'expand' ? '候选词拓展' : '搜索量与月度趋势';
    return [
      {
        id: `${job.id}:${job.input.market}`,
        cloudJobId: job.id,
        market: job.input.market,
        mode: 'live',
        stage: 'keywords',
        title: `云端 · 快速验证 · ${stage}`,
        status: job.cancelled ? 'cancelled' : job.status,
        created: cp.submittedAt || new Date(job.created_at).toISOString(),
        steps: [
          `已处理 ${done}/${plan.length}，获得 ${cp.records?.length || 0} 个词。仅为临时验证，未自动建概念`,
          ...(cp.logs || []),
          ...(cp.failures || []),
        ],
      },
    ];
  }
  if (job.input.kind === 'collection_batch_merge') return [batchMergeTask(job)];
  if (job.input.kind === 'product_keywords') return [{
    id: `${job.id}:${job.input.market}`, cloudJobId: job.id, market: job.input.market,
    mode: 'live', stage: 'analysis', title: '云端 · 商品反推关键词与非趋势指标',
    status: job.cancelled ? 'cancelled' : job.status,
    created: job.checkpoint.submittedAt || new Date(job.created_at).toISOString(),
    steps: [...(job.checkpoint.logs || []), ...(job.checkpoint.failures || [])],
    collectionProgress: { kind: 'product_keywords', done: job.checkpoint.index || 0,
      total: job.checkpoint.keywords?.length || 0, current: job.input.sample?.sources?.[0]?.text || '',
      ads: 0, sites: 0, requests: 0, requestLimit: 0, unknownCharges: 0 },
  }];
  if (['discovery_monitor', 'source_fields', 'product_watch'].includes(job.input.kind)) return [{
    id: `${job.id}:${job.input.market}`, cloudJobId: job.id, market: job.input.market,
    mode: 'live', stage: job.input.kind === 'source_fields' ? 'analysis' : 'products',
    title: job.input.kind === 'product_watch' ? '云端 · 商品持续监控' : job.input.kind === 'source_fields' ? '云端 · 来源字段AI分析' : `云端 · ${discoveryKinds[job.input.plan.kind]}${job.input.plan.sourceMode === 'ingredient_trends' ? (job.input.trendOperation === 'analyze' ? ' · 周分析' : ' · 每日采集') : ''}`,
    status: job.cancelled ? 'cancelled' : job.status, created: job.checkpoint.submittedAt,
    steps: [...healthCoverageSteps(job.checkpoint), ...(job.checkpoint.logs || []), ...(job.checkpoint.failures || [])],
    requests: job.checkpoint.calls || 0,
  }];
  if (job.input.kind === 'semrush_sites')
    return job.input.markets.map((market) => ({
      id: `${job.id}:${market}`,
      cloudJobId: job.id,
      market,
      mode: 'live',
      stage: 'sites',
      title: `云端 · Semrush付费流量独立站发现 · ${label[market]}`,
      status: job.cancelled ? 'cancelled' : job.status,
      created:
        job.checkpoint.submittedAt || new Date(job.created_at).toISOString(),
      steps: [
        `关键词${Math.min(job.checkpoint.index || 0, job.input.seeds.length)}/${job.input.seeds.length}；站点${job.checkpoint.sites || 0}家；已确认${job.checkpoint.semrushUnits || 0} API units；预留${job.checkpoint.semrushReserved || 0}（不限积分）`,
        ...(job.checkpoint.logs || []),
      ],
      collectionProgress: {
        kind: 'semrush_sites',
        done: job.checkpoint.index || 0,
        total: job.input.seeds.length,
        current: job.checkpoint.currentTerm || '',
        sites: job.checkpoint.sites || 0,
        ads: 0,
        requests: job.checkpoint.requests || 0,
        semrushUnits: job.checkpoint.semrushUnits || 0,
        requestLimit: job.input.seeds.length * job.input.maxPages,
        unknownCharges: job.checkpoint.unknownCharges || 0,
      },
    }));
  if (
    [
      'ad_analysis',
      'consumer_research',
      'evidence_analysis',
      'market_analysis',
      'persona_research',
      'platform_products',
      'products',
    ].includes(job.input.kind)
  ) {
    const names = {
      consumer_research: '消费者需求采集',
      ad_analysis: '广告拆解与分析',
      evidence_analysis: '需求语义分析',
      market_analysis: '国家市场商品与消费者分析',
      persona_research: '人群画像需求研究',
      products: '站点商品采集',
      platform_products: job.input.resourceCategories
        ? '平台真实类目查询'
        : job.input.resourceDiscovery
          ? '商品资源路径采集'
          : job.input.discoveryDay
            ? '每日关键词商品发现'
            : job.input.mode === 'enrich'
              ? '已有商品全量补全'
              : '平台商品发现与趋势补全',
    };
    return job.input.markets.map((market) => ({
      id: `${job.id}:${market}`,
      cloudJobId: job.id,
      market,
      mode: 'live',
      stage: ['platform_products', 'products'].includes(job.input.kind)
        ? 'products'
        : 'sites',
      title: `云端 · ${names[job.input.kind]} · ${label[market]}`,
      status: job.cancelled ? 'cancelled' : job.status,
      created:
        job.checkpoint.submittedAt || new Date(job.created_at).toISOString(),
      steps: [
        job.input.kind === 'market_analysis'
          ? `正在冻结${job.input.period === 'week' ? '周' : job.input.period === 'quarter' ? '季度' : '月度'}市场数据并生成报告`
          : job.input.kind === 'platform_products' && job.input.completeAll
            ? `已发现商品 ${job.checkpoint.products || job.input.productIds?.length || 0} 件；发现与补全共用数据请求 ${job.checkpoint.requests || 0} 次`
            : `已采集 ${job.checkpoint.evidenceIds?.length || job.checkpoint.products || 0} 条；请求 ${job.checkpoint.requests || 0} 次`,
        ...(job.checkpoint.logs || []),
      ],
      researchProgress: {
        kind: job.input.kind,
        done: job.checkpoint.index || 0,
        total:
          job.input.kind === 'platform_products' && job.input.mode === 'enrich'
            ? (job.checkpoint.work?.length ??
              job.input.initialWork?.length ??
              0)
            : job.checkpoint.work?.length ||
              job.input.records?.length ||
              job.input.urls?.length ||
              1,
        evidence: job.checkpoint.evidenceIds?.length || 0,
        products: job.checkpoint.products || 0,
        requests: job.checkpoint.requests || 0,
        credits: job.checkpoint.creditsCharged,
        unknownCharges: job.checkpoint.unknownCharges || 0,
        stopReason: job.checkpoint.stopReason || '',
        reportId: ['platform_products', 'products'].includes(job.input.kind)
          ? ''
          : job.id,
        ...(job.input.kind === 'platform_products'
          ? {
              completion: job.input.completeAll
                ? completionProgress(job.checkpoint)
                : undefined,
              unlimitedRequests: false,
              semrushUnits: job.checkpoint.semrushUnits || 0,
              semrushReserved: job.checkpoint.semrushReserved || 0,
              semrushUnitLimit: 0,
              current: job.checkpoint.currentTerm || '',
              ...(job.input.resourceDiscovery
                ? {
                    resource: {
                      ...job.checkpoint.resourceProgress,
                      budget: job.input.resourcePlan.budget,
                      resumable: resourceResumeAllowed(job),
                    },
                    credits: job.checkpoint.confirmedUsage?.scrapeCredits,
                    semrushUnits: job.checkpoint.confirmedUsage?.semrushUnits,
                    semrushReserved: job.checkpoint.reserved?.semrushUnits,
                    stopReason: (job.checkpoint.stopReasons || [])
                      .map((s) => s.message)
                      .join('；'),
                  }
                : {}),
            }
          : {}),
        transcriptSummary: job.checkpoint.transcriptSummary,
        ...(job.input.kind === 'products' &&
        job.checkpoint.productQueueVersion === 2
          ? productProgress(job.checkpoint, job.input)
          : {}),
      },
    }));
  }
  if (['ads', 'site_metrics'].includes(job.input.kind))
    return job.input.markets.map((market) => ({
      id: `${job.id}:${market}`,
      cloudJobId: job.id,
      market,
      mode: 'live',
      stage: 'sites',
      title: `云端 · ${job.input.kind === 'ads' ? (job.input.discoveryOnly ? '每日关键词广告发现' : job.input.includeSearchSites ? '广告与独立站双渠道采集' : '广告与关联独立站采集') : '独立站指标与评分'} · ${label[market]}`,
      status: job.cancelled ? 'cancelled' : job.status,
      created:
        job.checkpoint.submittedAt || new Date(job.created_at).toISOString(),
      steps: [
        job.input.kind === 'site_metrics'
          ? `已处理 ${job.checkpoint.index || 0}/${job.input.records.length} 家站点；Semrush 已确认 ${job.checkpoint.semrushUnits || 0} API units`
          : `已处理 ${job.checkpoint.index || 0}/${job.input.records.length} 个对象；广告 ${job.checkpoint.ads || 0} 条；官网 ${job.checkpoint.sites || 0} 家；广告请求 ${job.checkpoint.requests || 0} 次`,
        ...(job.checkpoint.logs || []),
      ],
      collectionProgress: {
        kind: job.input.kind,
        channels: job.checkpoint.channels,
        semrushUnits: job.checkpoint.semrushUnits || 0,
        done: job.checkpoint.index || 0,
        total: job.input.records.length,
        current: job.checkpoint.currentTerm || '',
        ads: job.checkpoint.ads || 0,
        sites: job.checkpoint.sites || 0,
        requests: job.checkpoint.requests || 0,
        credits: job.checkpoint.creditsCharged,
        unknownCharges: job.checkpoint.unknownCharges || 0,
      },
    }));

  if (['metrics', 'sites'].includes(job.input.kind))
    return job.input.markets.map((market) => ({
      id: `${job.id}:${market}`,
      cloudJobId: job.id,
      market,
      mode: 'live',
      stage: job.input.kind === 'sites' ? 'sites' : 'keywords',
      title: `云端 · ${job.input.kind === 'sites' ? '独立站数据采集' : 'Semrush 指标与重评'} · ${label[market]}`,
      status: job.cancelled ? 'cancelled' : job.status,
      created:
        job.checkpoint.submittedAt ||
        job.checkpoint.startedAt ||
        new Date(job.created_at).toISOString(),
      steps: [
        `进度 ${job.checkpoint.index || 0}/${job.input.records.length} 个关键词；${job.checkpoint.currentTerm || ''}`,
        ...(job.checkpoint.logs || ['已提交后台，关闭页面不影响执行']),
      ],
    }));
  const progress = jobProgress(job, assessKeyword);
  return job.input.markets.map((market) => ({
    id: `${job.id}:${market}`,
    cloudJobId: job.id,
    market,
    mode: 'live',
    stage: 'keywords',
    title: `${job.input.existingRecords ? (job.input.sources.includes('semrush') ? '云端 · 数据补齐与重评' : '云端 · 趋势补齐与重评') : '云端 · 概念拓词'} · ${label[market]}`,
    status: job.cancelled ? 'cancelled' : job.status,
    created:
      job.checkpoint.submittedAt ||
      job.checkpoint.startedAt ||
      new Date(job.created_at).toISOString(),
    progress,
    steps: job.checkpoint.logs || [
      '已保存到腾讯云，等待后台执行；关闭浏览器不影响任务',
    ],
  }));
}
async function checkCancelled(id) {
  const result = await pool.query(
    'SELECT cancelled FROM research_jobs WHERE id=$1',
    [id],
  );
  if (!result.rows[0] || result.rows[0].cancelled)
    throw new Error('任务已取消；已获取的结果保留');
}
export async function runJob(job, overrides = {}) {
  const io = {
    collect,
    patchCollection,
    saveCheckpoint,
    saveKeyword,
    loadExistingKeywords: async () => (await pool.query('SELECT data FROM research_keywords ORDER BY natural_key')).rows.map((row) => row.data),
    usage,
    checkCancelled,
    submitResearchTrends,
    now: () => Date.now(),
    ...overrides,
  };
  const input = job.input;
  const expansionOnly = Boolean(input.expansionOnly) || !input.existingRecords;
  const capped = Number.isInteger(input.limit) && input.limit > 0;
  const cp = {
    discoveryIndex: 0,
    trendIndex: 0,
    metricIndex: 0,
    keywords: [],
    logs: [
      expansionOnly
        ? '任务在腾讯云后台执行；本阶段只拓展关键词并写入候选列表，趋势请用「趋势采集 / 每日监测」'
        : '任务在腾讯云后台执行；本阶段只研究关键词、趋势与评分',
    ],
    failures: 0,
    ...job.checkpoint,
  };
  cp.startedAt ||= new Date(io.now()).toISOString();
  if (Number(cp.nextRunAt) > io.now()) return;
  cp.nextRunAt = 0;
  if (input.filterExistingKeywords && !cp.existingKeywordIdentities) {
    const owned = new Set(cp.keywords.map((record) => record.id));
    cp.existingKeywordIdentities = [...new Set((await io.loadExistingKeywords()).filter((record) => !owned.has(record.id)).map((record) => keywordIdentity(record.term)))];
    await io.saveCheckpoint(job, cp);
  }
  const existingKeywordIdentities = new Set(cp.existingKeywordIdentities || []);
  const add = async (term, market, seed, source, collectedAt, termZh) => {
    term = normalizeTerm(term);
    if (input.filterExistingKeywords && existingKeywordIdentities.has(keywordIdentity(term))) {
      cp.filteredKeywords ||= [];
      if (!cp.filteredKeywords.includes(term)) cp.filteredKeywords.push(term);
      return;
    }
    let record = cp.keywords.find(
      (item) => input.filterExistingKeywords
        ? item.market === market && keywordIdentity(item.term) === keywordIdentity(term)
        : naturalKey(item) === naturalKey({ term, market }),
    );
    if (record)
      record.source = [
        ...new Set([...record.source.split(' / '), ...source.split(' / ')]),
      ].join(' / ');
    else {
      if (capped && cp.keywords.length >= input.limit) return;
      record = {
        id: input.filterExistingKeywords ? expansionKeywordId(job.id, market, term) : randomUUID(),
        term,
        market,
        ...(input.batch ? { batch: input.batch } : {}),
        ...(input.directionDescription ? { directionDescription: input.directionDescription } : {}),
        seedTerm: seed,
        source,
        collectedAt,
        updatedAt: collectedAt,
        category: classifyKeyword(term, seed),
        growth: null,
        series: [],
        trendStatus: 'pending',
        trendMessage: expansionOnly
          ? '待「趋势采集 / 每日监测」补齐谷歌与社媒趋势'
          : '等待后台采集一年趋势',
        favorite: false,
        reviewStatus: 'pending',
        productIds: [],
        siteIds: [],
        dataNature: 'collected',
      };
      cp.keywords.push(record);
    }
    if (termZh && !record.termZh) record.termZh = termZh;
    const stored = await io.saveKeyword(record, false, undefined, {
      skipExisting: input.filterExistingKeywords === true,
      ...(input.filterExistingKeywords ? { expansionJobId: job.id } : {}),
    });
    if (stored?.skippedExisting) {
      cp.keywords = cp.keywords.filter((item) => item !== record);
      cp.filteredKeywords ||= [];
      if (!cp.filteredKeywords.includes(term)) cp.filteredKeywords.push(term);
      return;
    }
    if (stored?.id) Object.assign(record, stored);
  };
  try {
    if (!cp.initialized) {
      cp.refreshTrends = !input.existingRecords;
      if (input.existingRecords) {
        cp.keywords = input.existingRecords;
        for (const record of cp.keywords) {
          const stored = await io.saveKeyword(record);
          if (stored?.id) Object.assign(record, stored);
        }
      } else {
        for (const market of input.markets)
          for (const seed of input.seeds)
            await add(
              seed,
              market,
              seed,
              '用户种子词',
              new Date().toISOString(),
            );
      }
      cp.initialized = true;
      await io.saveCheckpoint(job, cp);
    }
    const combinations = input.markets.flatMap((market) =>
      input.seeds.map((seed) => ({ market, seed })),
    );
    if (!input.existingRecords)
      for (; cp.discoveryIndex < combinations.length; cp.discoveryIndex += 1) {
        await io.checkCancelled(job.id);
        const { seed, market } = combinations[cp.discoveryIndex];
        const remaining = capped
          ? input.limit - cp.keywords.length
          : KEYWORD_EXPANSION_FETCH_CAP;
        if (remaining <= 0) break;
        const requestSources = input.sources.filter((source) => source !== 'semrush');
        const combinationsLeft = combinations.length - cp.discoveryIndex;
        const perCallLimit = capped
          ? Math.ceil(remaining / combinationsLeft)
          : KEYWORD_EXPANSION_FETCH_CAP;
        if (input.sources.includes('semrush')) {
          try {
            const sem = await io.collect(
              job,
              `sem-discover:${cp.discoveryIndex}`,
              {
                keywords: [seed],
                markets: [market],
                sources: ['semrush'],
                semExpansion: true,
                limit: capped
                  ? Math.ceil(
                      remaining /
                        combinationsLeft /
                        (requestSources.length ? 2 : 1),
                    )
                  : KEYWORD_EXPANSION_FETCH_CAP,
              },
            );
            cp.semUnits = (cp.semUnits || 0) + (sem.apiUnits || 0);
            for (const group of sem.suggestions || []) {
              for (const item of group.items)
                await add(
                  item.term,
                  market,
                  seed,
                  item.source,
                  sem.generatedAt,
                  item.termZh,
                );
              for (const source of group.sources || []) {
                cp.logs.push(
                  `${seed} · ${source.source}：${source.count}个词；${source.message}`,
                );
                if (source.status === 'error') { cp.failures++; cp.discoveryFailures = (cp.discoveryFailures || 0) + 1; }
              }
            }
          } catch (e) {
            cp.logs.push(`${seed} · Semrush 扩词失败：${e.message}`);
            cp.failures++; cp.discoveryFailures = (cp.discoveryFailures || 0) + 1;
          }
        }
        if (
          requestSources.length &&
          (!capped || cp.keywords.length < input.limit)
        )
          try {
            cp.currentTerm = seed;
            await io.saveCheckpoint(job, cp);
            const result = await io.collect(
              job,
              `discover:${cp.discoveryIndex}`,
              {
                keywords: [seed],
                markets: [market],
                sources: requestSources,
                depth: input.depth,
                limit: perCallLimit,
              },
            );
            for (const group of result.suggestions || []) {
              for (const item of group.items)
                await add(
                  item.term,
                  market,
                  seed,
                  item.source,
                  result.generatedAt,
                  item.termZh,
                );
              for (const source of group.sources || []) {
                cp.logs.push(
                  `${label[market]} · ${seed} · ${source.source}：${source.count}个词；${source.message || source.status}`,
                );
                if (['error', 'partial'].includes(source.status))
                  { cp.failures += 1; cp.discoveryFailures = (cp.discoveryFailures || 0) + 1; }
              }
            }
          } catch (error) {
            cp.logs.push(`${seed}：关键词发现失败；${error.message}`);
            cp.failures += 1; cp.discoveryFailures = (cp.discoveryFailures || 0) + 1;
          }
        // Cursor and results commit together after each completed discovery stage.
        await io.saveCheckpoint(job, {
          ...cp,
          discoveryIndex: cp.discoveryIndex + 1,
        });
      }
    cp.discoveryComplete = true;
    // Expansion / Semrush 补齐不再派发社媒趋势；四平台趋势走「趋势采集 / 每日监测」。
    if (
      input.socialTrends &&
      !expansionOnly &&
      input.sources.length === 0 &&
      !cp.socialTrendDispatch
    ) {
      await io.checkCancelled(job.id);
      const dispatched = await io.submitResearchTrends(
        job,
        cp.keywords,
        io.now(),
      );
      if (!dispatched) {
        cp.nextRunAt = io.now() + 5000;
        cp.waitReason = 'social_queue';
        await io.saveCheckpoint(job, cp);
        return;
      }
      cp.socialTrendDispatch = dispatched;
      cp.waitReason = '';
      cp.logs.push(
        `TK/INS/FB 所选来源已提交独立趋势队列：${dispatched.accepted}项（复用${dispatched.reused}项）；完成后写回列表，尚不代表已采集`,
      );
      await io.saveCheckpoint(job, cp);
    }
    if (input.sources.includes('semrush')) {
      for (; cp.metricIndex < cp.keywords.length; cp.metricIndex++) {
        if (cp.semBlocked) {
          cp.logs.push(
            `Semrush 已阻断，跳过剩余 ${cp.keywords.length - cp.metricIndex} 个词的指标查询`,
          );
          break;
        }
        await io.checkCancelled(job.id);
        const r = cp.keywords[cp.metricIndex];
        cp.currentTerm = r.term;
        await io.saveCheckpoint(job, cp);
        await io.patchCollection(r.id, 'semrushCollection', {
          jobId: job.id,
          status: 'queued',
          message: '等待 Semrush 指标查询',
        });
        try {
          const result = await io.collect(job, `sem-metric:${cp.metricIndex}`, {
            keywords: [r.term],
            markets: [r.market],
            sources: ['semrush'],
            ...(input.semrushRefreshMetrics ? { semrushRefreshMetrics: true } : {}),
          });
          cp.semUnits = (cp.semUnits || 0) + (result.apiUnits || 0);
          if (result.metrics) r.metrics = result.metrics;
          r.semrushCollection = {
            jobId: job.id,
            status: result.metrics
              ? result.complete === false
                ? 'partial'
                : 'completed'
              : 'empty',
            count: result.metrics ? 1 : 0,
            apiUnits: result.apiUnits,
            message: result.message,
            finishedAt: new Date().toISOString(),
          };
          await io.patchCollection(
            r.id,
            'semrushCollection',
            r.semrushCollection,
            result.metrics ? { metrics: result.metrics } : {},
          );
          cp.logs.push(`${r.term} · Semrush：${result.message}`);
        } catch (e) {
          cp.failures++;
          cp.semBlocked =
            'Semrush 报告异常，已停止后续指标调用，请先查看首条错误';
          cp.semBlockedError = e.message;
          cp.metricFailures = (cp.metricFailures || 0) + 1;
          r.semrushCollection = {
            jobId: job.id,
            status: 'failed',
            message: e.message,
            finishedAt: new Date().toISOString(),
          };
          await io.patchCollection(
            r.id,
            'semrushCollection',
            r.semrushCollection,
          );
          cp.logs.push(`${r.term} · Semrush：${e.message}`);
          const remaining = cp.keywords.length - cp.metricIndex - 1;
          cp.metricIndex += 1;
          if (remaining > 0)
            cp.logs.push(
              `Semrush 已阻断，跳过剩余 ${remaining} 个词的指标查询`,
            );
          await io.saveCheckpoint(job, cp);
          break;
        }
        await io.saveCheckpoint(job, {
          ...cp,
          metricIndex: cp.metricIndex + 1,
        });
      }
    }

    await io.checkCancelled(job.id);
    const consumed = await io.usage(job.id);
    const trendOnlyEnrichment =
      Boolean(input.existingRecords) && !input.sources.includes('semrush');
    if (expansionOnly || (input.existingRecords && !trendOnlyEnrichment)) {
      cp.logs.push(
        expansionOnly
          ? `已拓展${cp.keywords.length}个关键词并写入候选列表；谷歌/TK/INS/FB 趋势请在「趋势采集 / 每日监测」完成`
          : `已处理${cp.keywords.length}个关键词指标；谷歌/TK/INS/FB 趋势请在「趋势采集 / 每日监测」完成`,
        `Sorftime已确认${consumed.confirmed}次；结果未知并预留${consumed.reserved}次，未自动重复付费请求`,
      );
      cp.upstreamFailures = cp.failures;
      cp.finishedAt = new Date(io.now()).toISOString();
      await io.saveCheckpoint(job, cp, 'awaiting_review');
      return;
    }
    cp.logs.push(
      `已输出${cp.keywords.length}个关键词，趋势已交由独立队列逐项补齐；其他业务可继续执行`,
      `Sorftime已确认${consumed.confirmed}次；结果未知并预留${consumed.reserved}次，未自动重复付费请求`,
    );
    cp.upstreamFailures = cp.failures;
    await io.saveCheckpoint(
      job,
      initializeTrendQueue(cp, io.now(), input.trendComparisonVersion),
    );
  } catch (error) {
    let cancelled = false;
    try {
      await io.checkCancelled(job.id);
    } catch {
      cancelled = true;
    }
    cp.logs.push(error.message);
    cp.finishedAt = new Date(io.now()).toISOString();
    await io.saveCheckpoint(job, cp, cancelled ? 'cancelled' : 'partial');
  }
}
async function runLane(signal, trends = false) {
  const lockName = trends ? 'trend-runner' : 'runner';
  const schedule = createQueueScheduling([
    () => tickProductWatch().catch(error => console.error('Product watch scheduling unavailable:', error.code || error.name)),
    () => tickDiscoveryMonitors().catch(error => console.error('Discovery scheduling unavailable:', error.code || error.name)),
    () => tickDailyDiscovery().catch(error => console.error('Daily discovery unavailable:', error.code || error.name)),
    () => tickMarketResearch().catch(error => console.error('Market research orchestration unavailable:', error.code || error.name)),
  ]);
  while (!signal.aborted) {
    let acquired = false;
    let connection;
    let lostConnection;
    try {
      connection = await pool.connect();
      acquired = await lock(connection, lockName);
      if (acquired) {
        // The session lock prevents overlapping runners during deployment/restart.
        // A lost session invalidates the runner lock; terminate to prevent overlapping collectors.
        // oxlint-disable-next-line unicorn/no-process-exit
        lostConnection = () => process.exit(1);
        connection.on('error', lostConnection);
        const schedulingMs = trends ? 0 : await schedule();
        const { rows } = await pool.query(
          sql(
            `SELECT * FROM research_jobs WHERE status IN ('queued','running') AND cancelled=false AND ${sourceAnalysisFilter(sql, false)} AND ${ingredientDependencyFilter(sql)} AND COALESCE(checkpoint->>'trendQueueVersion','0') ${trends ? '=' : '<>'} '1' AND CAST(COALESCE(checkpoint->>'nextRunAt','0') AS BIGINT) <= $1 ORDER BY updated_at LIMIT 20`,
            `SELECT * FROM research_jobs WHERE status IN ('queued','running') AND cancelled=false AND ${sourceAnalysisFilter(sql, false)} AND ${ingredientDependencyFilter(sql)} AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(checkpoint,'$.trendQueueVersion')),'0') ${trends ? '=' : '<>'} '1' AND CAST(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(checkpoint,'$.nextRunAt')),'0') AS UNSIGNED) <= $1 ORDER BY updated_at LIMIT 20`,
          ),
          [Date.now()],
        );
        const next = runnableJob(rows);
        if (next) {
          await pool.query(
            "UPDATE research_jobs SET status='running',updated_at=now() WHERE id=$1",
            [next.id],
          );
          await withAnalysisTask(next.id, async () => {
          if (trends) await runTrendJob(next);
          else if (next.input.kind === 'collection_batch_merge')
            await createCollectionBatchJobs({pool,sql,putDocument,lock,unlock,requireAdmin,saveCheckpoint}).run(next);
          else if (next.input.kind === 'selection_probe')
            await runProbe(next, {
              collect,
              saveCheckpoint,
              cancelled: async (id) => {
                const result = await pool.query(
                  'SELECT cancelled FROM research_jobs WHERE id=$1',
                  [id],
                );
                return result.rows[0]?.cancelled ?? true;
              },
            });
          else if (next.input.kind === 'product_keywords') await runProductKeywords(next);
          else if (next.input.kind === 'product_watch') await runProductWatch(next);
          else if (next.input.kind === 'discovery_monitor') await runDiscoveryMonitor(next, { schedulingMs });
          else if (
            ['ad_analysis', 'consumer_research', 'evidence_analysis'].includes(
              next.input.kind,
            )
          )
            await runInsightJob(next);
          else if (next.input.kind === 'persona_research')
            await runPersonaResearch(next);
          else if (next.input.kind === 'market_analysis')
            await runMarketReport(next);
          else if (next.input.kind === 'semrush_sites')
            await runSemrushSitesJob(next);
          else if (next.input.kind === 'products') await runProductsJob(next);
          else if (next.input.kind === 'platform_products')
            await runPlatformProducts(next);
          else if (['ads', 'site_metrics'].includes(next.input.kind))
            await runMarketJob(next);
          else if (['metrics', 'sites'].includes(next.input.kind))
            await runEnrichment(next);
          else await runJob(next);
          });
        }
      }
    } catch (error) {
      console.error('Queue unavailable:', error.code || error.name);
    } finally {
      if (acquired) await unlock(connection, lockName).catch(() => {});
      if (lostConnection) connection.removeListener('error', lostConnection);
      connection?.release();
    }
    await sleep(1500, undefined, { signal }).catch(() => {});
  }
}

export async function runQueue(signal) {
  await Promise.all([runLane(signal), runLane(signal, true), runSourceAnalysisQueue(signal, {
    pool, sql, lock, unlock,
    run: job => withAnalysisTask(job.id, () => runSourceFields(job)),
    onError: error => console.error('AI analysis queue unavailable:', error.code || error.name),
  })]);
}
