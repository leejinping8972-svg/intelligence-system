<script setup lang="ts">
import { computed, defineAsyncComponent, h, ref } from 'vue';
import { useRouter } from 'vue-router';

import { Alert, Button, Select, Tag } from 'ant-design-vue';

import { productDiscoveryDay, shanghaiDay } from '../../../../../server/collection-time.mjs';
import { inNewProductPool } from '../../../../../server/product-pool-domain.mjs';
import { trendOption } from './charts';
import CollectionTime from './components/CollectionTime.vue';
import NewResearchDialog from './components/NewResearchDialog.vue';
import PageHeader from './components/PageHeader.vue';
import WeeklySummaryDashboard from './components/WeeklySummaryDashboard.vue';
import {
  filteredKeywords,
  filteredProducts,
  filteredSites,
  marketName,
  markets,
  pendingReviews,
  state,
} from './data';
import ConceptBrief from './selection/ConceptBrief.vue';
import { serverMode } from './session';
import { useOverviewSnapshot } from './workspace-queries';
const Chart = defineAsyncComponent({
  loader: () => import('./components/Chart.vue'),
  delay: 0,
  suspensible: false,
  loadingComponent: () => h('div', { class: 'hci-chart', 'aria-busy': true }),
  errorComponent: () =>
    h('div', { class: 'hci-empty', role: 'status' }, '图表暂时无法加载，请刷新重试'),
  onError: (_error, retry, fail, attempts) => (attempts < 2 ? retry() : fail()),
});
const router = useRouter();
const overview = useOverviewSnapshot();
const overviewKeywords = computed(() => serverMode ? overview.snapshot.value?.topKeywords || [] : filteredKeywords.value);
const count = (key: 'ads' | 'keywords' | 'products' | 'reviews' | 'sites') => serverMode ? overview.snapshot.value?.counts[key] ?? '—' : ({ ads: state.ads.filter(a => state.market === 'ALL' || a.market === state.market).length, keywords: filteredKeywords.value.length, sites: filteredSites.value.length, products: filteredProducts.value.length, reviews: pendingReviews.value.length })[key];
const productCount = (market: string) => serverMode ? overview.snapshot.value?.productMarkets[market] ?? '—' : state.products.filter((p) => p.market === market).length;
const selectedTerm = ref('k1');
const keyword = computed(
  () =>
    overviewKeywords.value.find((k) => k.id === selectedTerm.value) ||
    overviewKeywords.value[0],
);
const today = computed(() => overview.snapshot.value?.todayNewProducts?.day || shanghaiDay());
const stats = computed(() => [
  {
    title: '今日新品发现',
    value: serverMode ? overview.snapshot.value?.todayNewProducts?.count ?? '—' : filteredProducts.value.filter(p => inNewProductPool(p) && productDiscoveryDay(p) === today.value).length,
    note: '北京时间今日首次发现且已入池', icon: '✦',
    route: serverMode && state.market !== 'ALL'
      ? { path: '/opportunities', query: { market: state.market, discoveredOn: today.value } }
      : { path: '/products', query: { pool: 'pool', discoveredOn: today.value } },
  },
  {
    title: '独立站监控异常',
    value: serverMode ? overview.snapshot.value?.monitoring?.problems ?? '—' : '—',
    note: '开启的监控中失败、受阻或未完成', icon: '!',
    route: { path: '/monitor', query: { tab: 'monitors' } },
  },
  {
    title: '在研关键词',
    value: count('keywords'),
    note: '按市场统计，研究列表合并重复词形',
    icon: '⌕',
    route: { path: '/research', query: { market: state.market } },
  },
  {
    title: '竞品独立站',
    value: count('sites'),
    note: '去重后的站点档案',
    icon: '◎',
    route: '/sites',
  },
  {
    title: '已发现商品',
    value: count('products'),
    note: '包含不同配方与规格',
    icon: '▦',
    route: '/products',
  },
  {
    title: '广告资料',
    value: count('ads'),
    note: '采集与导入的广告记录',
    icon: '◫',
    route: '/ads',
  },
  {
    title: '待审核事项',
    value: count('reviews'),
    note: '字段冲突与信息补证',
    icon: '☷',
    route: '/reviews',
  },
]);
const mapOptions = computed(() => ({
  tooltip: {
    trigger: 'item',
    formatter: (p: any) => {
      const m = markets.find((m) => m.english === p.name);
      return m
        ? `${m.name}：${productCount(m.code)} 个商品`
        : '后续开放市场';
    },
  },
  geo: {
    map: 'hci-world',
    roam: false,
    top: 10,
    bottom: 0,
    left: 0,
    right: 0,
    silent: false,
    itemStyle: { areaColor: '#ecf0f0', borderColor: '#fff', borderWidth: 0.7 },
    emphasis: { label: { show: false }, itemStyle: { areaColor: '#cadfd8' } },
    regions: markets.map((m) => ({
      name: m.english,
      itemStyle: {
        areaColor:
          state.market === m.code || state.market === 'ALL'
            ? m.color
            : '#bfd5ce',
      },
    })),
  },
  series: [
    {
      type: 'scatter',
      coordinateSystem: 'geo',
      symbolSize: 9,
      itemStyle: { color: '#163d35', borderColor: '#fff', borderWidth: 2 },
      label: {
        show: true,
        position: 'right',
        formatter: '{b}',
        fontSize: 11,
        color: '#46665c',
      },
      data: [
        { name: '美国', value: [-100, 39] },
        { name: '墨西哥', value: [-102, 23] },
        { name: '越南', value: [106, 17] },
      ],
    },
  ],
}));
function selectMarket(name: string) {
  const m = markets.find((m) => m.name === name || m.english === name);
  const market = name === 'ALL' ? 'ALL' : m?.code;
  if (!market) return;
  if (serverMode) void router.replace({ query: { market } });
  else state.market = market;
}
</script>
<template>
  <main class="hci-page">
    <PageHeader
      title="情报总览"
      description="从需求变化到竞品动态，在一处完成你的选品研究。"
      :show-sync-status="false"
    >
      <Button @click="router.push('/imports')">导入数据</Button><NewResearchDialog />
      <template #tabs-extra>
        <span v-if="serverMode && overview.snapshot.value" class="overview-updated" role="status">
          数据更新于 <CollectionTime :at="overview.snapshot.value.generatedAt" /><span v-if="overview.indexing.value"> · 更新中</span>
        </span>
      </template>
    </PageHeader>
    <Alert v-if="overview.error.value" type="error" :message="overview.error.value" show-icon />
    <div v-if="!serverMode || overview.snapshot.value?.counts.keywords === 0" class="hci-demo-note">
      <b>空白工作区</b>系统不再预置样本。请从概念研究、公开数据采集或数据导入开始建立真实结果。
    </div>
    <div class="hci-stats overview-asset-stats">
      <button
        v-for="s in stats"
        :key="s.title"
        class="hci-stat"
        @click="router.push(s.route)"
      >
        <div class="hci-stat-label">
          {{ s.title }}<span>{{ s.icon }}</span>
        </div>
        <div class="hci-stat-value">
          {{ s.value
          }}<span
            style="
              margin-left: 8px;
              font-size: 12px;
              font-weight: 400;
              color: var(--hci-muted);
            "
            >项</span>
        </div>
        <div class="hci-stat-foot">{{ s.note }}</div>
      </button>
    </div>
    <ConceptBrief v-if="serverMode" />
    <WeeklySummaryDashboard />
    <div class="hci-two-col">
      <section class="hci-panel">
        <div class="hci-panel-head">
          <div>
            <h2>市场版图</h2>
            <p>首批覆盖 3 个市场 · 点击地图切换国家</p>
          </div>
          <button class="hci-link" @click="selectMarket('ALL')">
            查看全部
          </button>
        </div>
        <Chart :options="mapOptions" map @select="selectMarket" />
        <div class="hci-map-legend">
          <span v-for="m in markets" :key="m.code"><i class="hci-market-dot" :style="{ background: m.color }"></i>{{ m.name }}</span><span>其他市场暂未开放</span>
        </div>
      </section>
      <section class="hci-panel">
        <div class="hci-panel-head">
          <div>
            <h2>市场研究概况</h2>
            <p>当前工作区的商品记录分布，不代表市场规模</p>
          </div>
          <Tag>工作区数据</Tag>
        </div>
        <button
          v-for="m in markets"
          :key="m.code"
          class="hci-market-row"
          style="width: 100%; text-align: left"
          @click="selectMarket(m.name)"
        >
          <span class="hci-market-code">{{ m.code }}</span>
          <div class="hci-market-detail">
            <b>{{ m.name }}</b>
            <div class="hci-subtle">{{ m.language }} · {{ m.currency }}</div>
          </div>
          <div>
            <b>{{ productCount(m.code) }}</b><span class="hci-subtle"> 个商品 →</span>
          </div>
        </button>
        <div
          style="
            padding: 17px;
            margin-top: 22px;
            background: var(--hci-green-soft);
            border-radius: 8px;
          "
        >
          <h3>从一个关键词开始</h3>
          <p class="hci-subtle" style="margin: 6px 0 12px">
            试试 probiotic、inositol 或你关注的成分。
          </p>
          <button class="hci-link" @click="router.push('/research?new=1')">
            开启一次研究 →
          </button>
        </div>
      </section>
    </div>
    <div class="hci-two-col">
      <section class="hci-panel">
        <div class="hci-panel-head">
          <div>
            <h2>需求趋势观察</h2>
            <p>同一关键词、同一国家的90天相对指数</p>
          </div>
          <Select
            :value="keyword?.id"
            :options="
              overviewKeywords.map((k) => ({
                label: `${k.term} · ${k.market}`,
                value: k.id,
              }))
            "
            style="width: 230px; max-width: 100%"
            @change="(value: any) => (selectedTerm = value)"
          />
        </div>
        <Chart v-if="keyword" :options="trendOption(keyword)" />
        <p class="hci-subtle">相对趋势 · 不跨国家或批次比较绝对需求</p>
      </section>
      <section class="hci-panel">
        <div class="hci-panel-head">
          <h2>值得继续研究</h2>
          <button class="hci-link" @click="router.push('/opportunity-statistics')">
            全部机会 →
          </button>
        </div>
        <div
          v-for="(k, i) in overviewKeywords
            .filter((k) => k.growth && k.growth > 25)
            .slice(0, 4)"
          :key="k.id"
          class="hci-market-row"
        >
          <span class="hci-subtle">0{{ i + 1 }}</span>
          <div class="hci-market-detail">
            <button
              class="hci-table-title"
              @click="
                router.push({ path: '/trends', query: { keyword: k.id } })
              "
            >
              {{ k.term }}
            </button>
            <div class="hci-subtle">
              {{ marketName(k.market) }} · {{ k.category }}
            </div>
          </div>
          <Tag color="orange">待验证</Tag>
        </div>
        <p class="hci-subtle" style="margin-top: 20px">
          补充广告和独立来源后，再判断是否形成机会。
        </p>
      </section>
    </div>
    <div class="hci-demo-footer">
      <span>{{ state.branding.appName }} · 用证据连接关键词、品牌与商品</span><span>工作区结果从真实采集或人工导入开始累计</span>
    </div>
  </main>
</template>

<style scoped>
.overview-asset-stats { grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); }

@media (min-width: 1440px) { .overview-asset-stats { grid-template-columns: repeat(7, minmax(0, 1fr)); } }
</style>
