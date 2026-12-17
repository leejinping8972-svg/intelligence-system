<script setup lang="ts">
import type { Concept } from './client';
import type { Demand, Word } from './demand';

import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import {
  ArrowLeft,
  ChevronRight,
  Layers,
  ListFilter,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from '@lucide/vue';
import { Pagination, Select, Spin } from 'ant-design-vue';

import { cloudRequest, cloudWorkspace } from '../cloud-workspace';
import { marketName, state } from '../data';
import { useStatistics } from '../statistics-queries';
import { errorText, request, useSelection, utcDay } from './client';
import ConceptEvidence from './ConceptEvidence.vue';
import { demandIndex, num, percent, tone } from './demand';
import DemandBlock from './DemandBlock.vue';
import TrendChart from './TrendChart.vue';

interface Summary {
  createdAt?: string;
  batch: string;
  keywords: number;
  products: number;
  ads: number;
  sites: number;
  collectedAt: string;
}
const route = useRoute();
const router = useRouter();
const { market } = useSelection();
const batch = computed(() =>
  typeof route.query.batch === 'string' ? route.query.batch : '',
);
const page = ref(1);
const pageSize = 20;
const q = ref('');
const query = ref('');
let debounce: ReturnType<typeof setTimeout> | undefined;
watch(q, (value) => {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    page.value = 1;
    query.value = value.trim();
  }, 240);
});
const remote = useStatistics<Summary>(
  computed(() => ({
    enabled: !batch.value,
    kind: 'concept-monitor',
    market: market.value,
    search: query.value,
    page: page.value,
    pageSize,
    sort: 'collectedAt',
    order: 'descend',
    taskRevision: cloudWorkspace.taskRevision,
  })),
);
const { rows, total, snapshot, loading, error } = remote;
const available = shallowRef<string[]>([]);
const loadingMenu = ref(false);
const menuError = ref('');
const options = computed(() =>
  available.value.map((value) => ({ value, label: value })),
);
const found = computed(() =>
  available.value.filter((name) =>
    name.toLowerCase().includes(query.value.toLowerCase()),
  ),
);
const fallback = computed(
  () => !snapshot.value || !total.value || !!error.value,
);
const count = computed(() =>
  fallback.value ? found.value.length : total.value,
);
const list = computed<Partial<Summary>[]>(() =>
  fallback.value
    ? found.value
        .slice((page.value - 1) * pageSize, page.value * pageSize)
        .map((name) => ({ batch: name }))
    : rows.value,
);
interface Group {
  batch: string;
  words?: Word[];
  reason?: string;
  published?: boolean;
}
const catalog = shallowRef(new Map<string, { d?: Demand; reason?: string }>());
const catalogError = ref('');
const trendBusy = ref(false);
let queryController: AbortController | undefined;
const visibleNames = computed(() =>
  batch.value
    ? ''
    : JSON.stringify(list.value.map((r) => r.batch).filter(Boolean)),
);
async function summaries() {
  queryController?.abort();
  catalog.value = new Map();
  catalogError.value = '';
  trendBusy.value = false;
  if (!visibleNames.value || list.value.length === 0) return;
  const signal = (queryController = new AbortController()).signal;
  trendBusy.value = true;
  try {
    const response = await request<{ groups: Group[] }>(
      'catalog',
      market.value,
      { batches: JSON.parse(visibleNames.value) },
      signal,
    );
    if (!signal.aborted)
      catalog.value = new Map(
        response.groups.map((g) => [
          g.batch,
          {
            d: g.words ? demandIndex(g.words, market.value) : undefined,
            reason: g.reason,
          },
        ]),
      );
  } catch (error) {
    if (!signal.aborted) catalogError.value = errorText(error);
  } finally {
    if (!signal.aborted) trendBusy.value = false;
  }
}
watch(visibleNames, summaries, { immediate: true });
const catalogRows = computed(() =>
  list.value.map((row) => {
    const group = catalog.value.get(row.batch || '');
    const demand = group?.d;
    const pending =
      !row.collectedAt &&
      (Boolean(row.createdAt) || row.products === undefined);
    let reason = '待汇总';
    if (group?.reason) reason = group.reason;
    else if (trendBusy.value) reason = '读取中';
    else if (group)
      reason = demand?.valid.length === 1 ? '仅 1 个词' : '待补指标';
    return { ...row, demand, reason, pending };
  }),
);
const busy = ref(false);
const data = shallowRef<Concept>();
const failure = ref('');
const trend = ref<InstanceType<typeof DemandBlock>>();
const scope = computed(() => ({
  market: market.value,
  conceptBatch: batch.value,
}));
const sources = computed(() => {
  const evidence = new Map(
    data.value?.origin?.evidence.map((r) => [r.id, r.paths]),
  );
  return (
    data.value?.records.map((r) => ({
      ...r,
      paths: [
        ...new Set([...(evidence.get(r.id || '') || []), ...(r.paths || [])]),
      ],
    })) || []
  );
});
let ctrl: AbortController | undefined;
const root = new AbortController();
async function menu() {
  loadingMenu.value = true;
  menuError.value = '';
  try {
    const result = await cloudRequest<{
      tasks: { batch: string; markets: string[] }[];
    }>('server_concept_tasks_list', {}, { signal: root.signal });
    available.value = result.tasks
      .filter((t) => t.markets.includes(market.value))
      .map((t) => t.batch);
  } catch (error) {
    if (!root.signal.aborted) menuError.value = errorText(error);
  } finally {
    loadingMenu.value = false;
  }
}
async function refresh() {
  ctrl?.abort();
  failure.value = '';
  data.value = undefined;
  if (!batch.value) {
    busy.value = false;
    return;
  }
  const signal = (ctrl = new AbortController()).signal;
  busy.value = true;
  try {
    const value = await request<Concept>(
      'concept',
      market.value,
      { batch: batch.value },
      signal,
    );
    if (!signal.aborted) data.value = value;
  } catch (error) {
    if (!signal.aborted) failure.value = errorText(error);
  } finally {
    if (!signal.aborted) busy.value = false;
  }
}
function switchTo(name: unknown) {
  if (typeof name === 'string' && name)
    void router.push({
      path: '/concepts',
      query: { market: market.value, batch: name },
    });
}
function refreshAll() {
  void menu();
  if (batch.value) void refresh();
  else {
    void remote.reload(true);
    void summaries();
  }
}
function research(extend = false) {
  state.market = market.value;
  void router.push({
    path: '/research',
    query: {
      market: market.value,
      new: '1',
      extend: extend ? batch.value : undefined,
    },
  });
}
watch(batch, refresh, { immediate: true });
void menu();
onBeforeUnmount(() => {
  ctrl?.abort();
  queryController?.abort();
  root.abort();
  clearTimeout(debounce);
});
</script>
<template>
  <template v-if="!batch">
    <div class="sel-heading">
      <div>
        <h1>概念库</h1>
        <span class="sel-muted">{{ marketName(market) }}市场</span>
      </div>
      <div class="sel-actions">
        <label class="sel-search"><Search :size="15" /><input
            v-model="q"
            type="search"
            placeholder="搜索概念名称"
            aria-label="搜索概念"
        /></label>
        <button class="sel-btn primary" @click="research()">
          <Plus :size="16" />新建概念
        </button>
      </div>
    </div>
    <div v-if="error || menuError" class="sel-warn">
      {{ error || menuError }}
      <button class="sel-link" @click="refreshAll">重试</button>
    </div>
    <div v-if="catalogError" class="sel-warn">
      趋势暂时无法读取 · {{ catalogError }}
      <button class="sel-link" @click="summaries">重试</button>
    </div>
    <section class="sel-card sel-table">
      <div class="sel-bar">
        <h3>{{ available.length || total }} 个概念</h3>
        <div class="sel-actions">
          <Select
            v-if="options.length"
            show-search
            :options="options"
            class="sel-picker"
            placeholder="打开已建概念"
            aria-label="打开已建概念"
            @change="switchTo"
          />
          <button class="sel-icon" aria-label="刷新概念库" @click="refreshAll">
            <RefreshCw :size="15" />
          </button>
        </div>
      </div>
      <Spin :spinning="loading || loadingMenu">
        <template v-if="list.length">
          <div class="sel-grid concept-row sel-th">
            <span>概念名称</span><span>近 3 个月需求变化</span><span>可比月搜索量</span><span>可比词 / 关联词</span><span>商品 / 广告</span><span></span>
          </div>
          <button
            v-for="row in catalogRows"
            :key="row.batch"
            class="sel-grid concept-row sel-row"
            @click="switchTo(row.batch)"
          >
            <span class="sel-object"><span class="sel-symbol"><Layers :size="18" /></span><b>{{ row.batch }}</b></span>
            <span
              class="sel-catalog-trend"
              :class="
                row.demand?.sufficient ? tone(row.demand.change) : 'sel-muted'
              "
            >
              <template v-if="row.demand?.sufficient"><TrendChart small :values="row.demand.series" /><b>{{
                  row.demand.change === null
                    ? '基期为零'
                    : percent(row.demand.change)
                }}</b></template>
              <template v-else>{{ row.reason }}</template>
            </span>
            <span data-label="可比月搜索量">{{ row.demand?.volume ? num(row.demand.volume) : '—'
              }}<small v-if="row.demand?.snapshot">{{ row.demand.snapshot }} 采集</small></span>
            <span data-label="可比词 / 关联词">{{
              row.demand
                ? `${row.demand.valid.length} / ${row.demand.rows.length}`
                : `— / ${num(row.keywords)}`
            }}</span>
            <span data-label="商品 / 广告">{{
              row.pending ? '待汇总' : `${num(row.products)} / ${num(row.ads)}`
            }}</span>
            <span class="sel-link">查看需求 <ChevronRight :size="14" /></span>
          </button>
        </template>
        <div
          v-else-if="!loading && !loadingMenu && !error && !menuError"
          class="sel-empty"
        >
          <Layers :size="28" />
          <h3>{{ query ? '未找到这个概念' : '当前市场暂无已建概念' }}</h3>
          <button v-if="query" class="sel-link" @click="q = ''">
            清空搜索
          </button>
          <RouterLink
            v-else
            class="sel-btn"
            :to="{ path: '/opportunities', query: { market } }"
          >
            从新品或成分开始验证
          </RouterLink>
        </div>
      </Spin>
      <footer class="sel-foot">
        <span>{{
          fallback && list.length
            ? '暂未取得统计，已按任务记录列出概念。'
            : '需求按当前已汇总和确认的关键词加权。点开概念可核对最新范围，商品和广告按定期统计展示。'
        }}</span>
        <Pagination
          v-if="count > pageSize"
          v-model:current="page"
          :total="count"
          :page-size="pageSize"
          simple
          :show-size-changer="false"
        />
      </footer>
    </section>
  </template>
  <template v-else>
    <div class="sel-breadcrumb">
      <RouterLink
        class="sel-link"
        :to="{ path: '/concepts', query: { market } }"
      >
        <ArrowLeft :size="14" />概念库
      </RouterLink>
      <span
        v-if="data?.origin?.description"
        class="sel-clip"
        :title="data.origin.description"
        >/ {{ data.origin.description }}</span>
      <button
        class="sel-icon"
        aria-label="刷新概念"
        :disabled="busy"
        @click="refreshAll"
      >
        <RefreshCw :size="14" />
      </button>
    </div>
    <div class="sel-heading">
      <div>
        <h1>{{ batch }}</h1>
        <Select
          v-if="options.length > 1"
          class="sel-batch"
          :value="batch"
          :options="options"
          :bordered="false"
          :dropdown-match-select-width="280"
          aria-label="切换概念"
          @change="switchTo"
        />
        <span class="sel-tag">选品概念</span>
      </div>
      <div class="sel-actions">
        <button class="sel-btn" :disabled="!data" @click="trend?.showWords()">
          <ListFilter :size="15" />研究范围
        </button>
        <RouterLink class="sel-btn" :to="{ path: '/research', query: scope }">
          <SlidersHorizontal :size="15" />关键词与指标
        </RouterLink>
        <button class="sel-btn" :disabled="!data" @click="research(true)">
          <Plus :size="16" />补充资料
        </button>
      </div>
    </div>
    <p v-if="menuError" class="sel-warn">{{ menuError }}</p>
    <div v-if="failure" role="alert" class="sel-warn">
      {{ failure }} <button class="sel-link" @click="refreshAll">重试</button>
    </div>
    <div v-if="busy" class="sel-empty">
      <Spin />读取已关联的关键词与搜索指标
    </div>
    <template v-if="data">
      <div class="sel-context">
        {{ marketName(market) }} · Semrush 网页搜索 / {{ sources.length }}
        个关联词
        <span v-if="data.origin"> / 建立于 {{ utcDay(data.origin.at) }}</span>
      </div>
      <DemandBlock ref="trend" :key="batch" :market="market" :words="sources" />
      <ConceptEvidence :key="batch" :concept="data" />
    </template>
  </template>
</template>
