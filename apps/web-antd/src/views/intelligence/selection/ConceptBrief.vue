<script setup lang="ts">
import { computed } from 'vue';

import { cloudWorkspace } from '../cloud-workspace';
import { state } from '../data';
import { useStatistics } from '../statistics-queries';
import { num } from './demand';

interface Brief {
  batch: string;
  markets: string[];
  historical?: boolean;
  createdAt?: string;
  collectedAt?: string;
  keywords: number;
  productsToday: number;
}
const destination = computed(() => ({
  path: '/concepts',
  query: { market: state.market },
}));
const { rows, total, snapshot, error, reload } = useStatistics<Brief>(
  computed(() => ({
    kind: 'concept-monitor',
    market: state.market,
    page: 1,
    pageSize: 3,
    sort: 'collectedAt',
    order: 'descend',
    taskRevision: cloudWorkspace.taskRevision,
  })),
);
function open(item: Brief) {
  const market =
    state.market === 'ALL' && item.markets.length === 1
      ? item.markets[0]
      : state.market;
  return market === 'ALL'
    ? destination.value
    : { path: '/concepts', query: { market, batch: item.batch } };
}
</script>
<template>
  <section class="hci-panel concept-brief">
    <div class="hci-panel-head">
      <h2>概念监控 · {{ snapshot ? num(total) : '—' }} 个概念</h2>
      <RouterLink class="sel-link" :to="destination">进入概念库 →</RouterLink>
    </div>
    <p v-if="error" role="alert">
      {{ error }} <button class="sel-link" @click="reload(true)">重试</button>
    </p>
    <div v-if="rows.length" class="brief-rows">
      <RouterLink v-for="item in rows" :key="item.batch" :to="open(item)">
        <b class="sel-clip">{{ item.batch }}</b>
        <small>
          {{ item.markets.join(' / ') }} ·
          {{
            item.historical || !item.createdAt
              ? `${num(item.keywords)} 个关键词`
              : '关键词待汇总'
          }}
          ·
          {{
            !item.historical && !item.createdAt
              ? `今日新增商品 ${num(item.productsToday)}`
              : '关联统计待汇总'
          }}
        </small>
      </RouterLink>
    </div>
    <p v-else-if="!error" class="hci-subtle">
      {{
        !snapshot || snapshot.indexing
          ? '关联统计更新中，可进入概念库查看已有任务。'
          : '当前市场暂无概念。'
      }}
    </p>
  </section>
</template>
<style scoped>
.brief-rows {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
  gap: 10px;
}

.brief-rows a {
  min-width: 0;
  padding: 12px 14px;
  color: var(--brand);
  background: var(--shade);
  border-radius: 8px;
}

.brief-rows a:hover {
  background: var(--tint);
}
</style>
