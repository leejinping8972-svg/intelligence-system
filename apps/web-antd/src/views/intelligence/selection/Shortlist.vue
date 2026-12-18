<script setup lang="ts">
import type { Product } from '../data';
import type { DecisionStage } from './leads';

import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';

import { ArrowRight, ClipboardList, RefreshCw, Search } from '@lucide/vue';
import { Pagination, Spin } from 'ant-design-vue';

import { errorText, savedProducts, useSelection } from './client';
import { decisionLabels } from './leads';
import ProductList from './ProductList.vue';

const { board, boardBusy, boardError, market, load } = useSelection();
const page = ref(1);
const q = ref('');
const tab = ref<'all' | DecisionStage>('all');
const pageSize = 20;
const tabs = { all: '全部', ...decisionLabels };
const total = (key: typeof tab.value) =>
  board.value.decisions.filter((r) => key === 'all' || r.stage === key).length;
const matched = computed(() =>
  board.value.decisions.filter(
    (r) =>
      (tab.value === 'all' || r.stage === tab.value) &&
      [r.title, r.note]
        .join(' ')
        .toLowerCase()
        .includes(q.value.trim().toLowerCase()),
  ),
);
const items = computed(() =>
  matched.value.slice((page.value - 1) * pageSize, page.value * pageSize),
);
const err = ref('');
const loading = ref(false);
const products = shallowRef<Product[]>([]);
let controller: AbortController | undefined;
watch([q, tab], () => {
  page.value = 1;
});
watch(matched, (rows) => {
  page.value = Math.min(
    page.value,
    Math.max(1, Math.ceil(rows.length / pageSize)),
  );
});
async function refresh() {
  controller?.abort();
  const signal = (controller = new AbortController()).signal;
  const ids = items.value.map((d) => d.id);
  loading.value = true;
  err.value = '';
  try {
    const data = await savedProducts(ids, market.value, signal);
    if (!signal.aborted) products.value = data;
  } catch (error) {
    if (!signal.aborted) {
      products.value = [];
      err.value = errorText(error);
    }
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}
watch(() => items.value.map((d) => d.id).join('|'), refresh, {
  immediate: true,
});
onBeforeUnmount(() => controller?.abort());
</script>
<template>
  <div class="sel-heading">
    <div>
      <h1>选品清单</h1>
      <span class="sel-muted">仅本账号可见</span>
    </div>
    <label class="sel-search"><Search :size="16" /><input
        v-model="q"
        type="search"
        placeholder="搜索商品名或判断备注"
        aria-label="搜索清单"
    /></label>
  </div>
  <div class="sel-subhead">
    <nav class="sel-tabs" aria-label="判断状态">
      <button
        v-for="(name, key) in tabs"
        :key="key"
        :class="{ current: tab === key }"
        :aria-pressed="tab === key"
        @click="tab = key"
      >
        {{ name }}<span>{{ total(key) }}</span>
      </button>
    </nav>
    <button
      class="sel-icon"
      :disabled="loading || boardBusy"
      aria-label="刷新清单"
      @click="load().then(refresh)"
    >
      <RefreshCw :size="15" />
    </button>
  </div>
  <section class="sel-card sel-table">
    <Spin :spinning="boardBusy || loading">
      <div v-if="err" class="sel-warn">
        商品资料暂未加载 · {{ err }}
        <button class="sel-link" @click="refresh">重试</button>
      </div>
      <ProductList v-if="items.length" :products="products" :choices="items" />
      <div v-else-if="!boardBusy && !boardError" class="sel-empty">
        <ClipboardList :size="28" />
        <h3>
          {{ q || tab !== 'all' ? '没有符合条件的商品' : '清单还没有商品' }}
        </h3>
        <button
          v-if="q || tab !== 'all'"
          class="sel-link"
          @click="
            q = '';
            tab = 'all';
          "
        >
          清除筛选
        </button>
        <template v-else>
          <p>在新品池或概念详情中打开利润试算，保存判断后会出现在这里。</p>
          <RouterLink
            class="sel-btn primary"
            :to="{ path: '/opportunities', query: { market } }"
          >
            发现机会 <ArrowRight :size="15" />
          </RouterLink>
        </template>
      </div>
    </Spin>
    <footer v-if="matched.length" class="sel-foot">
      <span>{{ matched.length }} 款商品 · 按判断时间由近及远排列</span>
      <Pagination
        v-if="matched.length > pageSize"
        v-model:current="page"
        :page-size="pageSize"
        :total="matched.length"
        :show-size-changer="false"
        simple
      />
    </footer>
  </section>
</template>
