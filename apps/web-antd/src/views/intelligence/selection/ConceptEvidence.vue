<script setup lang="ts">
import type { Ad, Product } from '../data';
import type { ResearchReport } from '../research-reports';
import type { Concept } from './client';

import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';

import { ArrowUpRight, ChevronRight, RefreshCw } from '@lucide/vue';
import { Pagination, Spin } from 'ant-design-vue';

import { cloudRequest } from '../cloud-workspace';
import { reportStatus } from '../consumer-reports';
import { errorText, list, savedProducts, useSelection, utcDay } from './client';
import { safeUrl } from './leads';
import ProductList from './ProductList.vue';

const props = defineProps<{ concept: Concept }>();
const { market } = useSelection();
const tabs = { products: '同类商品', ads: '广告素材', feedback: '消费者反馈' };
const tab = ref<keyof typeof tabs>('products');
const busy = ref(false);
const err = ref('');
const hint = ref('');
const page = ref(1);
const pageSize = 20;
const total = ref(0);
const ads = shallowRef<Ad[]>([]);
const products = shallowRef<Product[]>([]);
const reports = shallowRef<ResearchReport[]>([]);
const terms = computed(() => props.concept.records.filter((w) => w.id));
const term = ref(terms.value[0]?.id || '');
const path = computed(() =>
  tab.value === 'feedback'
    ? {
        path: '/consumer-insights',
        query: { market: market.value, keywordId: term.value },
      }
    : {
        path: `/${tab.value}`,
        query: { conceptBatch: props.concept.batch, market: market.value },
      },
);
const linked = computed(() => [
  ...new Set(
    [
      props.concept.origin?.productId || '',
      ...props.concept.records.flatMap((k) => k.productIds || []),
    ].filter(Boolean),
  ),
]);
let ctrl: AbortController | undefined;
async function load() {
  ctrl?.abort();
  const signal = (ctrl = new AbortController()).signal;
  const query = {
    conceptBatch: props.concept.batch,
    page: page.value,
    pageSize,
  };
  busy.value = true;
  err.value = '';
  hint.value = '';
  total.value = 0;
  try {
    if (tab.value === 'products') {
      const result = await list<Product>(
        'products',
        market.value,
        { ...query, productPool: 'ALL' },
        signal,
      );
      if (signal.aborted) return;
      products.value = result.rows;
      total.value = result.total;
      if (result.pendingConcept)
        hint.value = '概念统计待汇总，当前按已确认的关键词关联展示。';
      // Before the regular membership index refreshes, use only the actual links
      // on the verified keywords. Never fill an empty concept with market-wide rows.
      const sourceProduct = props.concept.origin?.productId;
      let ids: string[] = [];
      if (!result.total) {
        ids = linked.value.slice(
          (page.value - 1) * pageSize,
          page.value * pageSize,
        );
      } else if (
        page.value === 1 &&
        sourceProduct &&
        !result.rows.some((p) => p.id === sourceProduct)
      ) {
        ids = [sourceProduct];
      }
      if (ids.length > 0) {
        const data = await savedProducts(ids, market.value, signal);
        if (signal.aborted) return;
        products.value = [...data, ...result.rows];
        if (!result.total) total.value = linked.value.length;
        if (data.length > 0)
          hint.value = result.total
            ? '已置顶来源商品，可能与后续分页重复。'
            : '按关键词和来源商品的直接关联展示，当前还没有概念统计。';
      }
    } else if (tab.value === 'ads') {
      const result = await list<Ad>('ads', market.value, query, signal);
      if (signal.aborted) return;
      ads.value = result.rows;
      total.value = result.total;
      if (result.pendingConcept)
        hint.value = '概念统计待汇总，当前按已确认的关键词关联展示。';
    } else if (term.value) {
      const result = await cloudRequest<{
        reports: ResearchReport[];
        total: number;
      }>(
        'server_insight_snapshot',
        {
          kind: 'consumer',
          summary: true,
          paginated: true,
          market: market.value,
          keywordId: term.value,
          topic: 'ALL',
          review: 'ALL',
          reportType: 'consumer',
          page: page.value,
          pageSize,
        },
        { signal },
      );
      if (signal.aborted) return;
      reports.value = result.reports;
      total.value = result.total;
    }
  } catch (error) {
    if (!signal.aborted) err.value = errorText(error);
  } finally {
    if (!signal.aborted) busy.value = false;
  }
}
watch([tab, term], () => {
  page.value = 1;
  products.value = [];
  reports.value = [];
  ads.value = [];
});
watch([tab, term, page], load, { immediate: true });
onBeforeUnmount(() => ctrl?.abort());
</script>
<template>
  <section class="sel-card sel-table sel-evidence">
    <div class="sel-bar">
      <nav class="sel-tabs" aria-label="佐证资料">
        <button
          v-for="(name, key) in tabs"
          :key="key"
          :class="{ current: tab === key }"
          :aria-pressed="tab === key"
          @click="tab = key"
        >
          {{ name
          }}<span v-if="tab === key && !busy && total">{{ total }}</span>
        </button>
      </nav>
      <div class="sel-actions">
        <RouterLink
          v-if="tab !== 'feedback' || term"
          class="sel-link"
          :to="path"
        >
          {{ tab === 'feedback' ? '查看全部报告' : '完整列表' }}
          <ChevronRight :size="14" />
        </RouterLink>
        <button
          class="sel-icon"
          aria-label="刷新关联资料"
          :disabled="busy"
          @click="load"
        >
          <RefreshCw :size="14" />
        </button>
      </div>
    </div>
    <div v-if="tab === 'feedback' && terms.length" class="sel-bar">
      <span class="sel-muted">按概念内的关键词查看已有消费者报告</span>
      <select v-model="term" class="sel-select" aria-label="反馈关联词">
        <option v-for="w in terms" :key="w.id" :value="w.id">
          {{ w.term }}
        </option>
      </select>
    </div>
    <div v-if="err" class="sel-warn" role="alert">
      {{ err }} <button class="sel-link" @click="load">重试</button>
    </div>
    <Spin :spinning="busy">
      <ProductList
        v-if="tab === 'products' && products.length"
        :products="products"
        :source-id="concept.origin?.productId"
      />
      <template v-else-if="tab === 'ads' && ads.length">
        <article v-for="ad in ads" :key="ad.id" class="sel-article">
          <div>
            <h3>
              {{
                ad.headlineZh ||
                ad.headline ||
                ad.brandZh ||
                ad.brand ||
                ad.platform
              }}
            </h3>
            <small>{{
              [
                ad.brand,
                ad.platform,
                ad.format,
                ad.status,
                utcDay(ad.startDate || ad.firstSeenAt),
              ]
                .filter(Boolean)
                .join(' · ')
            }}</small>
            <p>{{ ad.copyZh || ad.copy || ad.sellingPointZh || '暂无文案' }}</p>
          </div>
          <a
            v-if="safeUrl(ad.evidenceUrl)"
            class="sel-link"
            :href="safeUrl(ad.evidenceUrl)"
            target="_blank"
            rel="noopener noreferrer"
            >广告原文 <ArrowUpRight :size="15" /></a>
        </article>
      </template>
      <template v-else-if="tab === 'feedback' && reports.length">
        <article v-for="r in reports" :key="r.id" class="sel-article">
          <div>
            <h3>{{ r.title }}</h3>
            <small>{{ utcDay(r.createdAt) }} · {{ reportStatus(r.status) }} · 样本
              {{ r.sourceCount ?? '—' }}</small>
          </div>
          <RouterLink
            class="sel-link"
            :to="`/consumer-insights/reports/${encodeURIComponent(r.id)}`"
          >
            打开报告 <ChevronRight :size="15" />
          </RouterLink>
        </article>
      </template>
      <div v-else-if="!busy && !err" class="sel-empty brief">
        <h3>
          {{
            tab === 'feedback'
              ? term
                ? '这个词暂时没有消费者报告'
                : '暂无关联关键词'
              : `暂无关联${tabs[tab]}`
          }}
        </h3>
        <p v-if="tab !== 'feedback'">
          新概念的关联统计可能还在更新。可从关键词研究继续采集资料。
        </p>
        <RouterLink v-else-if="term" class="sel-link" :to="path">
          前往消费者研究 <ChevronRight :size="15" />
        </RouterLink>
      </div>
    </Spin>
    <footer v-if="hint || total > pageSize" class="sel-foot">
      <span>{{ hint }}</span>
      <Pagination
        v-if="total > pageSize"
        v-model:current="page"
        :total="total"
        :page-size="pageSize"
        simple
        :show-size-changer="false"
      />
    </footer>
  </section>
</template>
