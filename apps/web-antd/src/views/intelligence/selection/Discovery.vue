<script setup lang="ts">
import type { Product } from '../data';
import type {
  IngredientFinding,
  IngredientTrendReport,
} from '../discovery-monitors';
import type { Lead } from './leads';

import { computed, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import {
  Bookmark,
  BookmarkCheck,
  ChevronRight,
  Filter,
  PackageSearch,
  Plus,
  RefreshCw,
  Search,
  Sprout,
} from '@lucide/vue';
import { useMediaQuery } from '@vueuse/core';
import { Alert, Drawer, Pagination, Spin } from 'ant-design-vue';

import { inNewProductPool } from '../../../../../../server/product-pool-domain.mjs';
import { cloudRequest } from '../cloud-workspace';
import { marketName, state } from '../data';
import { serverMode } from '../session';
import { useOverviewSnapshot } from '../workspace-queries';
import { errorText, list, savedProducts, useSelection } from './client';
import DecisionDialog from './DecisionDialog.vue';
import { cash, num, tone } from './demand';
import LeadPanel from './LeadPanel.vue';
import { fromIngredient, fromProduct, listing, sourceKey } from './leads';
import ProductThumb from './ProductThumb.vue';
import ValidationDialog from './ValidationDialog.vue';

const { market, board, hasPin } = useSelection();
const route = useRoute();
const router = useRouter();
const mobile = useMediaQuery('(max-width: 960px)');
const tabs = [
  ['pool', '新品池', PackageSearch],
  ['ingredients', '成分风向', Sprout],
  ['saved', '已收藏', Bookmark],
] as const;
const tab = computed(() => {
  const mode = route.query.source;
  return mode === 'ingredients' || mode === 'saved' ? mode : 'pool';
});
const {
  snapshot,
  indexing,
  error: snapshotError,
  reload,
} = useOverviewSnapshot();
const discoveredOn = computed(() => {
  const day = route.query.discoveredOn;
  return tab.value === 'pool' &&
    typeof day === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? day
    : undefined;
});
const page = ref(1);
const pageSize = 20;
const q = ref('');
const search = ref('');
const total = ref(0);
const current = ref('');
const drawer = ref(false);
const loading = ref(false);
const loadError = ref('');
const info = ref('');
const busyBoard = ref(false);
const reportId = ref('');
const type = ref('ALL');
const platform = ref('ALL');
const sort = ref('collectedAt');
const order = ref('descend');
const reports = shallowRef<IngredientTrendReport[]>([]);
const findings = shallowRef<IngredientFinding[]>([]);
const products = shallowRef<Product[]>([]);
const pinnedProducts = shallowRef<Product[]>([]);
const deciding = shallowRef<Product>();
const validation = shallowRef<Lead>();
const report = computed(
  () => reports.value.find((r) => r.id === reportId.value) || reports.value[0],
);
const herbs = computed(() => tab.value === 'ingredients');
const pool = computed(() => tab.value === 'pool');
const catalog = computed(() => {
  if (pool.value) return products.value.map(fromProduct);
  const matches = (words: string[]) =>
    words
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(search.value.toLowerCase());
  if (herbs.value)
    return (
      report.value?.findings?.length ? report.value.findings : findings.value
    )
      .filter((f) =>
        matches([f.name, f.summary, ...(f.mentions || []).map((m) => m.quote)]),
      )
      .map((f) => fromIngredient(f, market.value));
  return board.value.pins
    .filter((p) => matches([p.title, p.seed]))
    .map((pin): Lead => {
      if (pin.type === 'product') {
        const p = pinnedProducts.value.find((x) => x.id === pin.id);
        if (p) return fromProduct(p);
      } else {
        const f = [
          ...reports.value.flatMap((r) => r.findings),
          ...findings.value,
        ].find((x) => x.id === pin.id);
        if (f) return fromIngredient(f, market.value);
      }
      return {
        ...pin,
        market: market.value,
        name: pin.seed || pin.title,
        scope: pin.seed,
        seeds: pin.seed ? [pin.seed] : [],
        source: `已收藏 · ${pin.title}`,
      };
    });
});
const count = computed(() => (pool.value ? total.value : catalog.value.length));
const rows = computed(() =>
  pool.value
    ? catalog.value
    : catalog.value.slice((page.value - 1) * pageSize, page.value * pageSize),
);
const selected = computed(
  () =>
    rows.value.find((row) => sourceKey(row) === current.value) || rows.value[0],
);
const canRead = () => serverMode || !!state.settings.researchAccessKey;
let controller: AbortController | undefined;
let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
async function getReports(signal: AbortSignal) {
  const snapshot = await cloudRequest<{ reports: IngredientTrendReport[] }>(
    'server_discovery_trend_snapshot',
    { market: market.value },
    { signal },
  );
  if (signal.aborted) return;
  reports.value = (snapshot.reports || [])
    .filter((r) => r.market === market.value)
    .toSorted((a, b) => b.asOf.localeCompare(a.asOf));
  if (
    reports.value.length === 0 ||
    tab.value === 'saved' ||
    (herbs.value && !reports.value.some((r) => r.findings.length))
  ) {
    const fallback = await cloudRequest<{ ingredients: IngredientFinding[] }>(
      'server_discovery_snapshot',
      {},
      { signal },
    );
    if (signal.aborted) return;
    findings.value = (fallback.ingredients || []).filter(
      (f) => f.market === market.value,
    );
    if (herbs.value)
      info.value =
        findings.value.length > 0
          ? '暂无当期周报，展示历史成分线索。'
          : '尚无已完成的成分周报，请检查监控计划和分析进度。';
  }
}
async function load() {
  const rev = ++seq;
  controller?.abort();
  controller = new AbortController();
  const signal = controller.signal;
  loading.value = true;
  loadError.value = '';
  info.value = '';
  try {
    if (!canRead())
      throw new Error(
        '请先登录研究服务或在设置中配置连接。这里不会用演示商品补齐结果。',
      );
    if (pool.value) {
      const data = await list<Product>(
        'products',
        market.value,
        {
          productPool: 'pool',
          discoveredOn: discoveredOn.value,
          newProductType: type.value,
          search: search.value,
          page: page.value,
          pageSize,
          productPlatform: platform.value,
          sort: sort.value,
          order: order.value,
        },
        signal,
      );
      if (rev !== seq) return;
      products.value = data.rows.filter(
        (p) =>
          inNewProductPool(p) &&
          p.market === market.value &&
          p.dataNature !== 'demo',
      );
      total.value = data.total;
      page.value = data.page;
      info.value = data.indexing
        ? '后台正在更新索引，稍后刷新可查看新入池记录。'
        : '';
    } else if (herbs.value) await getReports(signal);
    else {
      const hasIngredients = board.value.pins.some(
        (x) => x.type === 'ingredient',
      );
      await Promise.all([
        loadSaved(),
        hasIngredients
          ? getReports(signal).catch(() => {
              if (rev === seq)
                info.value = '成分原文暂不可用，保留收藏时的方向。';
            })
          : null,
      ]);
    }
  } catch (error) {
    if (rev === seq && !signal.aborted) loadError.value = errorText(error);
  } finally {
    if (rev === seq) loading.value = false;
  }
}
let pinSeq = 0;
async function loadSaved() {
  if (tab.value !== 'saved') return;
  const rev = ++pinSeq;
  busyBoard.value = true;
  try {
    const ids = rows.value.filter((r) => r.type === 'product').map((r) => r.id);
    const data = await savedProducts(ids, market.value);
    if (rev === pinSeq) pinnedProducts.value = data;
  } catch (error) {
    if (rev === pinSeq && tab.value === 'saved') info.value = errorText(error);
  } finally {
    if (rev === pinSeq) busyBoard.value = false;
  }
}
function resetList() {
  current.value = '';
  drawer.value = false;
  page.value = 1;
  if (pool.value) void load();
  if (tab.value === 'saved') void loadSaved();
}
function turn(n: number) {
  page.value = n;
  current.value = '';
  drawer.value = false;
  if (pool.value) void load();
  else void loadSaved();
}
function showLead(row: Lead) {
  current.value = sourceKey(row);
  drawer.value = mobile.value;
}
function openVerification(row?: Lead) {
  drawer.value = false;
  validation.value = row || {
    type: 'ingredient',
    market: market.value,
    id: 'manual',
    title: '自定义方向',
    source: '手动输入',
    seeds: search.value ? [search.value] : [],
    scope: search.value,
    name: search.value,
  };
}
function decide(row: Lead) {
  drawer.value = false;
  deciding.value = row.product;
}
watch(q, () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    search.value = q.value.trim();
    resetList();
  }, 280);
});
watch([type, platform, sort, order], resetList);
watch(reportId, () => {
  page.value = 1;
  current.value = '';
});
watch(
  () => board.value.pins,
  () => {
    if (tab.value === 'saved') {
      if (rows.value.length === 0 && page.value > 1) page.value--;
      if (rows.value.length === 0) drawer.value = false;
      void loadSaved();
      if (
        board.value.pins.some((x) => x.type === 'ingredient') &&
        reports.value.length === 0 &&
        findings.value.length === 0 &&
        controller &&
        !controller.signal.aborted
      )
        void getReports(controller.signal).catch(() => {
          if (tab.value === 'saved')
            info.value = '原文暂不可用，已保留收藏时的方向。';
        });
    }
  },
);
watch(
  [tab, discoveredOn],
  () => {
    clearTimeout(timer);
    q.value = '';
    search.value = '';
    type.value = 'ALL';
    platform.value = 'ALL';
    current.value = '';
    drawer.value = false;
    page.value = 1;
    reportId.value = '';
    reports.value = [];
    findings.value = [];
    products.value = [];
    total.value = 0;
    void load();
  },
  { immediate: true },
);
watch(
  () => route.query.verify,
  async (id, _previous, onCleanup) => {
    if (typeof id !== 'string' || !id) return;
    const request = new AbortController();
    onCleanup(() => request.abort());
    const { signal } = request;
    const query = { ...route.query };
    delete query.verify;
    delete query.report;
    try {
      if (id === 'manual') openVerification();
      else if (pool.value) {
        const { record } = await cloudRequest<{ record: Product }>(
          'server_workspace_detail',
          { collection: 'products', id },
          { signal },
        );
        if (signal.aborted) return;
        if (
          !record ||
          record.market !== market.value ||
          !inNewProductPool(record) ||
          record.dataNature === 'demo'
        )
          throw new Error('请确认这是当前市场的入池商品');
        openVerification(fromProduct(record));
      } else {
        const snap = await cloudRequest<{ reports: IngredientTrendReport[] }>(
          'server_discovery_trend_snapshot',
          { market: market.value },
          { signal },
        );
        if (signal.aborted) return;
        const rows = snap.reports
          .filter((r) => !route.query.report || r.id === route.query.report)
          .flatMap((r) => r.findings);
        let found = rows.find((f) => f.id === id && f.market === market.value);
        if (!found) {
          const history = await cloudRequest<{
            ingredients: IngredientFinding[];
          }>('server_discovery_snapshot', {}, { signal });
          if (signal.aborted) return;
          found = history.ingredients.find(
            (f) => f.id === id && f.market === market.value,
          );
        }
        if (!found) throw new Error('成分报告已更新，请重新选择线索');
        openVerification(fromIngredient(found, market.value));
      }
    } catch (error) {
      if (!signal.aborted) loadError.value = errorText(error);
    } finally {
      if (!signal.aborted && route.query.verify === id)
        void router.replace({ path: route.path, query });
    }
  },
  { immediate: true },
);
onUnmounted(() => {
  controller?.abort();
  ++seq;
  ++pinSeq;
  clearTimeout(timer);
});
</script>

<template>
  <div class="sel-heading">
    <div>
      <h1>发现机会</h1>
      <span class="sel-muted">{{ marketName(market) }}市场</span>
    </div>
    <div class="sel-actions">
      <label class="sel-search"><Search :size="16" /><input
          v-model="q"
          type="search"
          :placeholder="
            pool
              ? '搜索商品、品牌、成分或 ASIN'
              : herbs
                ? '搜索成分或原文'
                : '搜索收藏'
          "
          aria-label="搜索线索"
          maxlength="100"
      /></label>
      <button class="sel-btn primary" @click="openVerification()">
        <Plus :size="16" />自选方向
      </button>
    </div>
  </div>
  <nav v-if="serverMode" class="sel-metrics" aria-label="市场情报">
    <RouterLink
      :class="{
        active:
          discoveredOn && discoveredOn === snapshot?.todayNewProducts?.day,
      }"
      :to="{
        path: '/opportunities',
        query: {
          market,
          source: 'pool',
          discoveredOn: snapshot?.todayNewProducts?.day,
        },
      }"
    >
      <span>今日新品发现</span><b>{{ num(snapshot?.todayNewProducts?.count) }}</b><small>北京时间 · 仅看今日</small>
    </RouterLink>
    <RouterLink :to="{ path: '/research', query: { market } }">
      <span>在研关键词</span><b>{{ num(snapshot?.counts.keywords) }}</b><small>按记录统计 · 研究列表合并重复词形</small>
    </RouterLink>
    <RouterLink :to="{ path: '/products', query: { market } }">
      <span>已发现商品</span><b>{{ num(snapshot?.counts.products) }}</b><small>查看全部商品</small>
    </RouterLink>
    <RouterLink :to="{ path: '/concepts', query: { market } }">
      <span>概念监控</span><b class="sel-metric-label">查看概念库 <ChevronRight :size="17" /></b><small>关键词、商品、广告与独立站</small>
    </RouterLink>
  </nav>
  <div v-if="snapshotError" class="sel-warn" role="alert">
    情报汇总暂不可用 <button class="sel-link" @click="reload">重试</button>
  </div>
  <p v-else-if="indexing" class="sel-hint">
    情报汇总更新中，当前显示最近一次可用数据。
  </p>
  <div class="sel-subhead">
    <nav class="sel-tabs" aria-label="发现来源">
      <RouterLink
        v-for="[key, label, icon] in tabs"
        :key="key"
        :to="{ path: '/opportunities', query: { source: key, market } }"
        :class="{ current: tab === key }"
      >
        <component :is="icon" :size="16" />{{ label
        }}<span v-if="key === 'saved' && board.pins.length">{{
          board.pins.length
        }}</span>
      </RouterLink>
    </nav>
    <RouterLink
      v-if="tab !== 'saved'"
      class="sel-link"
      :to="
        pool
          ? { path: '/products', query: { market, pool: 'pool' } }
          : { path: '/ingredient-research', query: { market } }
      "
    >
      {{ pool ? '完整新品池' : '完整周报' }} <ChevronRight :size="14" />
    </RouterLink>
  </div>
  <div v-if="pool" class="sel-note sel-between">
    <strong>{{ discoveredOn ? '首次发现于 ' + discoveredOn + '（北京时间）' : '全部新品 · 不限发现日期' }}</strong>
    <RouterLink
      v-if="!discoveredOn && snapshot?.todayNewProducts?.day"
      class="sel-link"
      :to="{ path: '/opportunities', query: { market, discoveredOn: snapshot.todayNewProducts.day } }"
    >仅看今日</RouterLink>
    <RouterLink
      v-if="discoveredOn"
      class="sel-link"
      :to="{ path: '/opportunities', query: { market } }"
    >查看全部新品</RouterLink>
  </div>
  <Alert
    v-if="loadError"
    show-icon
    type="warning"
    :message="loadError"
    class="sel-alert"
  >
    <template #action>
      <button class="sel-link" @click="load">重试</button>
    </template>
  </Alert>
  <p v-if="info" class="sel-warn">{{ info }}</p>
  <div class="sel-split" :class="{ single: !selected }">
    <section class="sel-card sel-table">
      <header class="sel-bar" style="flex-wrap: wrap">
        <h3>
          {{ num(count) }}
          {{ pool ? '款入池商品' : herbs ? '种成分' : '条收藏' }}
        </h3>
        <div class="sel-actions" style="flex-wrap: wrap">
          <template v-if="pool">
            <label class="sel-filter">
              <select v-model="platform" aria-label="新品平台">
                <option value="ALL">全部平台</option>
                <option>Amazon</option>
                <option>TikTok Shop</option>
                <option>Shopee</option>
                <option>独立站</option>
              </select>
            </label>
            <label class="sel-filter">
              <select v-model="sort" aria-label="排序字段">
                <option value="collectedAt">采集时间</option>
                <option value="core:listingDate">上架 / 曝光</option>
                <option value="core:priceOriginal">售价</option>
                <option value="core:cumulativeSold">销量</option>
              </select>
            </label>
            <button class="sel-link" @click="order = order === 'descend' ? 'ascend' : 'descend'">
              {{ order === 'descend' ? '↓ 降序' : '↑ 升序' }}
            </button>
          </template>
          <label v-if="pool" class="sel-filter"><Filter :size="13" />
            <select v-model="type" aria-label="新品类型">
              <option value="ALL">全部类型</option>
              <option value="regular_new">常规新品</option>
              <option value="fbm_new">FBM 新品</option>
              <option value="new_listing">新上架商品</option>
            </select>
          </label>
          <select
            v-else-if="herbs && reports.length"
            v-model="reportId"
            class="sel-select"
            aria-label="成分报告"
          >
            <option value="">最新周报</option>
            <option v-for="r in reports" :key="r.id" :value="r.id">
              {{ r.window.start.slice(0, 10) }} 至
              {{ r.window.end.slice(0, 10) }}
            </option>
          </select>
          <button
            class="sel-icon"
            :disabled="loading"
            aria-label="刷新线索"
            @click="load"
          >
            <RefreshCw :size="15" />
          </button>
        </div>
      </header>
      <Spin :spinning="loading || busyBoard">
        <template v-if="rows.length">
          <div class="sel-grid lead-row sel-th">
            <span>{{
              pool ? '商品 / 入池类型' : herbs ? '成分 / 讨论摘要' : '收藏线索'
            }}</span>
            <span>{{
              pool ? '上架 / 曝光' : herbs ? '提及次数' : '来源'
            }}</span>
            <span>{{ pool ? '售价' : herbs ? '独立作者' : '建议短语' }}</span>
            <span>{{
              pool ? '销量 / 口径' : herbs ? '较前周' : '收藏日期'
            }}</span><span></span>
          </div>
          <button
            v-for="item in rows"
            :key="sourceKey(item)"
            class="sel-grid lead-row sel-row"
            :class="{ selected: selected === item }"
            :aria-pressed="selected === item"
            :aria-label="`查看 ${item.title}`"
            @click="showLead(item)"
          >
            <span class="sel-object">
              <ProductThumb
                :product="item.product"
                :ingredient="item.type === 'ingredient'"
              />
              <span><b :title="item.title">{{ item.title }}</b>
                <small v-if="pool && item.product">{{
                  [
                    item.product.brand,
                    listing(item.product)?.label,
                    item.product.sourcePlatform,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                }}</small>
                <small v-else>{{
                  item.finding?.summary || item.scope || '待补资料'
                }}</small>
              </span>
              <BookmarkCheck
                v-if="tab !== 'saved' && hasPin(item)"
                class="sel-accent"
                :size="15"
              />
            </span>
            <template v-if="pool && item.product">
              <span
                :data-label="
                  listing(item.product)?.dateBasis === 'exposure'
                    ? '曝光'
                    : '上架'
                "
                >{{ listing(item.product)?.listingDate?.slice(0, 10) || '—'
                }}<small v-if="listing(item.product)?.dateBasis === 'exposure'">曝光日</small></span>
              <span data-label="售价">{{
                item.product.price > 0
                  ? cash(item.product.price, item.product.currency)
                  : '—'
              }}</span>
              <span data-label="销量">{{
                  num(
                    item.product.sourceMetrics?.monthlySales ??
                      item.product.sourceMetrics?.reportedSales,
                  )
                }}<small v-if="item.product.sourceMetrics?.monthlySales != null">月销估算</small><small
                  v-else-if="item.product.sourceMetrics?.reportedSales != null"
                  >来源报告</small></span>
            </template>
            <template v-else-if="herbs && item.finding">
              <span data-label="提及">{{
                num(
                  item.finding.current?.mentionCount ??
                    item.finding.mentionCount,
                )
              }}</span>
              <span data-label="作者">{{
                num(item.finding.current?.authorCount)
              }}</span>
              <span
                data-label="较前周"
                :class="tone(item.finding.observedChange)"
                >{{
                  !item.finding.comparisonReady ||
                  item.finding.observedChange == null
                    ? '待积累'
                    : (item.finding.observedChange > 0 ? '+' : '') +
                      num(item.finding.observedChange)
                }}</span>
            </template>
            <template v-else>
              <span data-label="来源">{{
                item.type === 'product' ? '新品池' : '成分风向'
              }}</span>
              <span data-label="短语" class="sel-clip" :title="item.scope">{{
                item.scope || '待补'
              }}</span>
              <span data-label="收藏">{{
                board.pins
                  .find((x) => sourceKey(x) === sourceKey(item))
                  ?.at.slice(0, 10)
              }}</span>
            </template>
            <ChevronRight class="sel-arrow" :size="15" />
          </button>
        </template>
        <div v-else class="sel-empty">
          <PackageSearch :size="32" />
          <h3>
            {{
              loading
                ? '正在读取线索'
                : loadError
                  ? '暂时无法获取数据'
                  : search
                    ? '未找到匹配项'
                    : pool
                      ? '当前市场没有匹配的入池商品'
                      : herbs
                        ? '暂无可用的成分线索'
                        : '还未收藏线索'
            }}
          </h3>
          <button
            v-if="search || type !== 'ALL'"
            class="sel-link"
            @click="
              q = '';
              type = 'ALL';
            "
          >
            清除筛选
          </button>
          <RouterLink
            v-else-if="tab === 'saved'"
            class="sel-link"
            to="/opportunities"
          >
            去看新品池
          </RouterLink>
          <RouterLink v-else-if="!loading" class="sel-link" to="/monitor">
            查看采集任务与监控计划
          </RouterLink>
        </div>
      </Spin>
      <footer class="sel-foot">
        <span>{{
          pool
            ? '按采集时间排列。来源报告销量可能跨不同周期，请勿与月销直接比较。'
            : herbs
              ? report
                ? `报告截至 ${report.asOf.slice(
                    0,
                    10,
                  )} · ${report.communities.join(' / ')}`
                : '来源为历史成分研究'
              : '收藏仅对本账号可见'
        }}</span>
        <Pagination
          v-if="count > pageSize"
          :current="page"
          :total="count"
          :page-size="pageSize"
          :show-size-changer="false"
          simple
          @change="turn"
        />
      </footer>
    </section>
    <aside v-if="selected && !mobile" class="sel-card sel-sticky">
      <LeadPanel :lead="selected" @verify="openVerification" @decide="decide" />
    </aside>
  </div>
  <Drawer
    :open="drawer && mobile && !!selected"
    width="min(100%, 460px)"
    title="查看线索"
    :body-style="{ padding: 0 }"
    @close="drawer = false"
  >
    <div class="sel-ui">
      <LeadPanel
        v-if="selected"
        :lead="selected"
        @verify="openVerification"
        @decide="decide"
      />
    </div>
  </Drawer>
  <ValidationDialog
    v-if="validation"
    :lead="validation"
    @close="validation = undefined"
  />
  <DecisionDialog
    v-if="deciding"
    :product="deciding"
    @close="deciding = undefined"
  />
</template>
