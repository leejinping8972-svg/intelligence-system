<script setup lang="ts">
import type { Market } from '../data';
import type { Word, WordRow } from './demand';

import { computed, ref, shallowRef, watch } from 'vue';

import { ChartNoAxesCombined, ChevronRight, Info, Search } from '@lucide/vue';
import { Modal, Pagination } from 'ant-design-vue';

import { marketName } from '../data';
import { utcDay } from './client';
import {
  demandIndex,
  keywordIdentity,
  num,
  percent,
  share,
  tone,
} from './demand';
import TrendChart from './TrendChart.vue';

const props = defineProps<{
  words: Word[];
  market: Market;
  compact?: boolean;
}>();
const breakdown = ref(false);
const method = ref(false);
const overlay = ref(false);
const span = ref<3 | 6>(3);
const filter = ref('');
const focus = shallowRef<WordRow>();
const page = ref(1);
const excluded = ref(new Set<string>());
const d = computed(() =>
  demandIndex(
    props.words.filter((w) => !excluded.value.has(keywordIdentity(w.term))),
    props.market,
    span.value,
  ),
);
const omitted = computed(() =>
  excluded.value.size > 0
    ? demandIndex(
        props.words.filter((w) => excluded.value.has(keywordIdentity(w.term))),
        props.market,
        span.value,
      ).rows.map((w) => ({
        ...w,
        weight: null,
        contribution: null,
        reason: '临时排除',
      }))
    : [],
);
function toggle(key: string) {
  if (excluded.value.has(key)) excluded.value.delete(key);
  else excluded.value.add(key);
  overlay.value = false;
}
function restore() {
  excluded.value.clear();
  overlay.value = false;
}
const top = computed(() => d.value.valid[0]);
const rest = computed(() =>
  d.value.valid.length > 2
    ? demandIndex(d.value.valid.slice(1), props.market, span.value)
    : null,
);
const ordered = computed(() => [
  ...d.value.valid,
  ...d.value.rows.filter((r) => r.reason),
]);
const matched = computed(() =>
  [...ordered.value, ...omitted.value].filter((r) =>
    [r.term, r.termZh, r.source, r.seedTerm, ...(r.paths || [])]
      .join(' ')
      .toLowerCase()
      .includes(filter.value.toLowerCase().trim()),
  ),
);
const slice = computed(() =>
  matched.value.slice(15 * (page.value - 1), 15 * page.value),
);
function showWords() {
  page.value = 1;
  filter.value = '';
  breakdown.value = true;
}
defineExpose({ showWords });
watch(filter, () => {
  page.value = 1;
});
watch(
  () => props.words,
  () => {
    restore();
    focus.value = undefined;
    breakdown.value = false;
  },
);
const pathOf = (w: Word) =>
  w.paths?.filter(Boolean).join(' / ') ||
  [w.seedTerm, w.source].filter(Boolean).join(' → ') ||
  '历史来源未记录';
</script>
<template>
  <div v-if="excluded.size" class="sel-note sel-scope-notice">
    已临时排除 {{ excluded.size }} 个词，仅调整本页需求曲线。<button
      class="sel-link"
      @click="restore"
    >
      恢复全部
    </button>
  </div>
  <section class="sel-demand sel-card" :class="{ compact }">
    <div class="sel-plot">
      <div class="sel-between">
        <h3>
          {{
            d.sufficient
              ? compact
                ? '方向搜索需求'
                : '概念搜索需求'
              : d.valid.length === 1
                ? '单词搜索趋势'
                : '搜索需求待验证'
          }}
          <button
            class="sel-icon"
            title="查看计算口径"
            aria-label="查看计算口径"
            @click="method = true"
          >
            <Info :size="15" />
          </button>
        </h3>
        <div class="sel-seg">
          <button
            v-for="w in [3, 6] as const"
            :key="w"
            :class="{ on: span === w }"
            :aria-pressed="span === w"
            @click="span = w"
          >
            近 {{ w }} 个月
          </button>
        </div>
      </div>
      <template v-if="d.sufficient">
        <div class="sel-index">
          <strong :class="tone(d.change)">{{
            d.change === null ? '基期为零' : percent(d.change)
          }}</strong>
          <span>前 {{ span }} 个月 <b>{{ num(d.before, 1) }}</b> → 近
            {{ span }} 个月 <b>{{ num(d.after, 1) }}</b></span>
        </div>
        <TrendChart
          :values="d.series"
          :other="overlay && rest ? rest.series : undefined"
          :span="span"
        />
        <div class="sel-legend">
          <span>月搜索量加权</span><span v-if="overlay && rest">去掉第一大词</span><small>12 个月均值 = 100</small>
        </div>
      </template>
      <div v-else-if="top" class="sel-one">
        <button class="sel-link" @click="focus = top">
          {{ top.term }} <ChevronRight :size="15" />
        </button>
        <div>
          <TrendChart small :values="top.curve" /><strong
            :class="tone(top.change)"
            >{{ percent(top.change) }}</strong>
        </div>
        <p>仅一个有效词，不能判断整个方向的涨跌。</p>
      </div>
      <div v-else class="sel-missing">
        <ChartNoAxesCombined :size="26" />
        <p>
          {{
            excluded.size && !d.rows.length
              ? '已临时排除全部关键词。'
              : words.length
                ? '请补齐同市场的月搜索量及 12 个月趋势。'
                : '先匹配词库或拓展相关关键词。'
          }}
        </p>
      </div>
      <div class="sel-caption">
        <span>{{ compact ? `${marketName(market)} · Semrush 网页搜索` : 'Semrush'
          }}<template v-if="d.snapshot">
            · {{ d.snapshot }} 采集</template></span>
        <button class="sel-link" @click="showWords">
          {{ d.valid.length }} / {{ d.rows.length }} 个词可用
          <ChevronRight :size="13" />
        </button>
      </div>
    </div>
    <div v-if="!compact" class="sel-impact">
      <div class="sel-between">
        <h3>{{ d.sufficient ? '涨跌贡献' : '关键词来源' }}</h3>
        <button class="sel-link" @click="showWords">
          全部 {{ d.rows.length + excluded.size }} 个词
          <ChevronRight :size="14" />
        </button>
      </div>
      <div class="sel-contribution sel-th">
        <span>关键词</span><span>权重</span><span>涨跌</span><span>贡献点数</span>
      </div>
      <button
        v-for="w in ordered.slice(0, 5)"
        :key="w.key"
        class="sel-contribution"
        @click="focus = w"
      >
        <span class="sel-clip" :title="w.term">{{ w.term }}</span>
        <template v-if="!w.reason">
          <span class="sel-weight"><i v-if="w.weight" :style="{ '--bar': share(w.weight) }"></i>{{ share(w.weight) }}</span><span :class="tone(w.change)">{{ percent(w.change) }}</span><b :class="tone(w.contribution)">{{
            w.contribution == null
              ? '—'
              : (w.contribution > 0 ? '+' : '') + num(w.contribution, 2)
          }}</b>
        </template>
        <small v-else>{{ w.reason }}</small>
      </button>
      <div v-if="d.valid.length" class="sel-sample">
        <span>可比词月搜索量合计 <b>{{ num(d.volume) }}</b></span><span>已知搜索量覆盖 {{ share(d.coverage) }}</span>
      </div>
      <p v-if="!d.rows.length" class="sel-muted">暂无已关联的关键词。</p>
      <button
        v-if="rest"
        class="sel-compare"
        :aria-pressed="overlay"
        @click="overlay = !overlay"
      >
        <span class="sel-switch" :class="{ on: overlay }"></span>去掉第一大词后
        <b :class="tone(rest.change)">{{ percent(rest.change) }}</b><small>{{ overlay ? '隐藏对照' : '对照曲线' }}</small>
      </button>
    </div>
  </section>
  <Modal
    v-model:open="method"
    title="搜索需求怎么算"
    :footer="null"
    :width="540"
  >
    <div class="sel-ui sel-explain">
      <p>
        使用{{ marketName(market) }} Semrush
        网页搜索数据。搜索趋势反映已纳入的查询，不能直接推算购买人数、平台站内搜索量或销量。
      </p>
      <h3>先确定可比范围</h3>
      <p>
        按词形去重，保留搜索量大于零、有完整 12
        个月相对曲线的词。搜索量和曲线的采集月须一致，优先使用最近一个至少包含两个词的采集月。来源未提供每个点的确切日期，图中只标顺序。
      </p>
      <h3>按月搜索量加权</h3>
      <p>
        将每词曲线调整到 12 个月均值 100，按各词月搜索量占比逐月加权。再比较最近
        {{ span }} 个月和前
        {{ span }}
        个月的指数均值。贡献按百分点表示，合计为整体涨跌。前期均值为零时不显示百分比。
      </p>
      <p>
        已知搜索量中有 {{ num(d.volume) }} / {{ num(d.known) }}（{{
          share(d.coverage)
        }}）可用于计算。这只代表当前词库内的覆盖程度。
      </p>
    </div>
  </Modal>
  <Modal
    v-model:open="breakdown"
    title="关键词与计算依据"
    :width="820"
    :footer="null"
  >
    <div class="sel-ui">
      <div class="sel-evidence-filter">
        <label class="sel-search"><Search :size="15" /><input
            v-model="filter"
            placeholder="关键词、种子或来源"
            aria-label="筛选已关联词"
        /></label>
        <span v-if="!compact" class="sel-muted">当前 {{ d.valid.length }} 个可比词 · 近 {{ span }} 个月
          <b :class="tone(d.change)">{{
            d.sufficient ? percent(d.change) : '样本不足'
          }}</b></span>
      </div>
      <div v-if="!compact" class="sel-caption sel-scope-notice">
        勾选调整本页统计范围，概念关联保持不变。<button
          v-if="excluded.size"
          class="sel-link"
          @click="restore"
        >
          恢复全部
        </button>
      </div>
      <div class="sel-scroll">
        <div class="sel-proof sel-th">
          <span>关键词 / 发现途径</span><span>月搜索量</span><span>权重</span><span>状态</span>
        </div>
        <div v-for="row in slice" :key="row.key" class="sel-proof">
          <div class="sel-check-word">
            <input
              v-if="!compact"
              type="checkbox"
              :checked="!excluded.has(row.key)"
              :aria-label="`统计 ${row.term}`"
              @change="toggle(row.key)"
            />
            <button class="sel-proof-title" @click="focus = row">
              {{ row.term }}<small>{{ pathOf(row) }}</small>
            </button>
          </div>
          <span>{{ num(row.volume) }}</span><span>{{ share(row.weight) }}</span><span>{{ row.reason || (d.sufficient ? '已纳入' : '仅单词') }}</span>
        </div>
      </div>
      <Pagination
        v-if="matched.length > 15"
        v-model:current="page"
        :total="matched.length"
        :page-size="15"
        :show-size-changer="false"
        simple
      />
      <p v-if="!matched.length" class="sel-muted">暂无匹配词</p>
    </div>
  </Modal>
  <Modal
    :open="!!focus"
    title="关键词数据来源"
    :footer="null"
    :width="565"
    @cancel="focus = undefined"
  >
    <div v-if="focus" class="sel-ui sel-explain">
      <h2>{{ focus.term }}</h2>
      <p>{{ pathOf(focus) }}</p>
      <div class="sel-counts">
        <div>
          <small>月搜索量</small><b>{{ num(focus.volume) }}</b>
        </div>
        <div>
          <small>权重</small><b>{{ share(focus.weight) }}</b>
        </div>
        <div>
          <small>单词涨跌</small><b>{{ percent(focus.change) }}</b>
        </div>
      </div>
      <TrendChart v-if="focus.curve.length" :values="focus.curve" />
      <p>
        {{ focus.metrics?.source || '指标来源待补' }} ·
        {{ marketName(market) }} · 搜索量采集
        {{ utcDay(focus.metrics?.collectedAt) }} · 曲线采集
        {{ utcDay(focus.metrics?.searchTrend?.collectedAt) }}
      </p>
      <div class="sel-note">
        {{
          focus.reason ||
          (d.sufficient ? '已按月搜索量纳入指数' : '仅单词，尚未计入概念趋势')
        }}
      </div>
    </div>
  </Modal>
</template>
