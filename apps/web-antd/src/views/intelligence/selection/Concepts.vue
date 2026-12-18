<script setup lang="ts">
import type { Concept } from './client';

import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import {
  ArrowLeft,
  ListFilter,
  Plus,
  RefreshCw,
  SlidersHorizontal,
} from '@lucide/vue';
import { Select, Spin } from 'ant-design-vue';

import { cloudRequest } from '../cloud-workspace';
import ConceptMonitorDashboard from '../components/ConceptMonitorDashboard.vue';
import { marketName, state } from '../data';
import { errorText, request, useSelection, utcDay } from './client';
import ConceptEvidence from './ConceptEvidence.vue';
import DemandBlock from './DemandBlock.vue';
const route = useRoute();
const router = useRouter();
const { market } = useSelection();
const batch = computed(() =>
  typeof route.query.batch === 'string' ? route.query.batch : '',
);
const available = shallowRef<string[]>([]);
const menuError = ref('');
const options = computed(() =>
  available.value.map((value) => ({ value, label: value })),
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
  void refresh();
}
function research(extend = false) {
  void router.push({
    path: '/research',
    query: {
      market: batch.value ? market.value : state.market,
      new: '1',
      extend: extend ? batch.value : undefined,
    },
  });
}
watch(
  batch,
  () => {
    if (batch.value) void menu();
    void refresh();
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  ctrl?.abort();
  root.abort();
});
</script>
<template>
  <div v-if="!batch" class="sel-heading">
    <div>
      <h1>概念库</h1>
      <span class="sel-muted">{{
        state.market === 'ALL' ? '全部市场' : `${marketName(market)}市场`
      }}</span>
    </div>
    <button class="sel-btn primary" @click="research()">
      <Plus :size="16" />新建概念
    </button>
  </div>
  <div class="sel-library concept-library" v-show="!batch">
    <KeepAlive>
      <ConceptMonitorDashboard v-if="!batch" />
    </KeepAlive>
  </div>
  <template v-if="batch">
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
        <button
          v-if="!data?.historical"
          class="sel-btn"
          :disabled="!data"
          @click="research(true)"
        >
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
      <p v-if="data.historical" class="sel-note">
        历史任务 · 当前按已有关键词展示，关联统计待汇总。
      </p>
      <p
        v-if="data.origin && !sources.some((word) => word.metrics)"
        class="sel-note"
      >
        搜索需求待验证。已保留来源与所选词，可在「关键词与指标」中补充搜索量和趋势。
      </p>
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
