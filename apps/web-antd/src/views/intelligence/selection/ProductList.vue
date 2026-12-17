<script setup lang="ts">
import type { Product } from '../data';
import type { Decision } from './client';

import { computed, ref, shallowRef, watch } from 'vue';

import { ArrowUpRight, Columns2, Trash2 } from '@lucide/vue';
import { message, Modal } from 'ant-design-vue';

import { errorText, useSelection, utcDay } from './client';
import DecisionDialog from './DecisionDialog.vue';
import { cash, num } from './demand';
import { calculate, decisionLabels, listing, titleFor } from './leads';
import ProductThumb from './ProductThumb.vue';

const props = defineProps<{
  products: Product[];
  choices?: Decision[];
  sourceId?: string;
}>();
const { openProduct, decision, save, saving } = useSelection();
const active = shallowRef<Product>();
const compare = ref(false);
const ids = ref<string[]>([]);
const removing = ref<Decision>();
const rows = computed(() => {
  const map = new Map(props.products.map((p) => [p.id, p]));
  const pairs =
    props.choices?.map((item) => ({
      id: item.id,
      item,
      p: map.get(item.id),
    })) || props.products.map((p) => ({ id: p.id, p, item: decision(p.id) }));
  return pairs.map(({ id, p, item }) => ({
    id,
    p,
    item,
    title: p ? titleFor(p) : item?.title || '商品已移除',
    profit:
      p && item?.currency === p.currency && item.costs
        ? calculate(item.costs)
        : null,
  }));
});
watch(rows, (list) => {
  ids.value = ids.value.filter((id) => list.some((r) => r.p && r.id === id));
  if (ids.value.length < 2) compare.value = false;
});
const chosen = computed(() =>
  rows.value.filter((r) => ids.value.includes(r.id)),
);
const values = computed(() =>
  chosen.value.map(({ p, item, profit }) => {
    const m = (n?: null | number) => cash(n, p?.currency);
    return [
      p?.sourcePlatform || p?.sourceProvider || '—',
      p?.sizeZh || p?.size || '—',
      p?.price && p.price > 0 ? m(p.price) : '—',
      num(p?.sourceMetrics?.monthlySales),
      num(p?.sourceMetrics?.reportedSales),
      num(p?.sourceMetrics?.rating, 2),
      num(p?.sourceMetrics?.reviewCount),
      item ? decisionLabels[item.stage] : '未判断',
      m(item?.costs?.price),
      m(item?.costs?.landed),
      m(item?.costs?.ads),
      m(profit?.net),
      profit ? `${num(profit.margin, 1)}%` : '—',
      profit && profit.breakEven < 0 ? '无法保本' : m(profit?.breakEven),
      item?.note || '—',
    ];
  }),
);
const labels = [
  '来源',
  '规格',
  '参考售价',
  '月销估算',
  '来源报告销量',
  '评分',
  '评论数',
  '我的判断',
  '预计售价',
  '到岸成本',
  '每单广告费',
  '单件贡献',
  '贡献率',
  '保本广告费 / 单',
  '备注',
];
async function clear() {
  const row = removing.value;
  if (!row) return;
  try {
    await save({
      kind: 'decision',
      stage: 'clear',
      id: row.id,
      previousAt: row.at,
    });
    removing.value = undefined;
    message.success('已从个人清单移除');
  } catch (error) {
    message.error(errorText(error));
  }
}
</script>
<template>
  <div class="sel-prods">
    <div class="sel-bar">
      <span class="sel-muted">勾选本页 2 至 3 款商品进行对比</span>
      <button
        class="sel-btn"
        :disabled="ids.length < 2"
        @click="compare = true"
      >
        <Columns2 :size="15" /> 对比{{ ids.length ? ` ( ${ids.length} )` : '' }}
      </button>
    </div>
    <div class="sel-grid prod-row sel-th">
      <span>商品</span><span>参考售价</span><span>销量 / 口径</span><span>{{ choices ? '贡献率' : '评分 / 评论' }}</span><span>我的判断</span><span></span>
    </div>
    <div
      v-for="{ p, id, title, item, profit } in rows"
      :key="id"
      class="sel-grid prod-row sel-row"
    >
      <div class="sel-object">
        <input
          v-model="ids"
          type="checkbox"
          :value="id"
          :aria-label="`对比 ${title}`"
          :disabled="!p || (ids.length >= 3 && !ids.includes(id))"
        />
        <ProductThumb :product="p" />
        <div>
          <button v-if="p" class="sel-product-link" @click="openProduct(id)">
            <b :title="title">{{ title }}</b><ArrowUpRight :size="13" />
          </button>
          <b v-else>{{ title }}</b>
          <small v-if="p">{{
            [
              sourceId === id ? '来源商品' : '',
              p.brand,
              p.sizeZh || p.size,
              p.sourcePlatform || p.sourceProvider,
              p && listing(p)?.listingDate
                ? (listing(p)?.dateBasis === 'exposure' ? '曝光 ' : '上架 ') +
                  listing(p)?.listingDate?.slice(0, 10)
                : '',
            ]
              .filter(Boolean)
              .join(' · ') || p.sourceProductId
          }}</small>
          <small v-else>暂无商品资料</small>
        </div>
      </div>
      <span data-label="售价">{{ p && p.price > 0 ? cash(p.price, p.currency) : '—'
        }}<small v-if="p && p.currency !== 'USD'">{{ p.currency }}</small></span>
      <span data-label="销量">{{
          num(
            p?.sourceMetrics?.monthlySales ?? p?.sourceMetrics?.reportedSales,
          )
        }}<small v-if="p?.sourceMetrics?.monthlySales != null">月销估算</small><small v-else-if="p?.sourceMetrics?.reportedSales != null">来源报告</small></span>
      <span v-if="choices" data-label="贡献率">{{
        profit ? `${num(profit.margin, 1)}%` : '待试算'
      }}</span>
      <span v-else data-label="评分 / 评论">{{ num(p?.sourceMetrics?.rating, 2) }} /
        {{ num(p?.sourceMetrics?.reviewCount) }}</span>
      <span v-if="item"><span class="sel-tag" :class="item.stage">{{
          decisionLabels[item.stage]
        }}</span><small>{{
          choices
            ? utcDay(item.at)
            : profit
              ? `贡献率 ${num(profit.margin, 1)}%`
              : ''
        }}</small></span>
      <span v-else class="sel-muted">未判断</span>
      <div class="sel-actions">
        <button v-if="p" class="sel-link" @click="active = p">
          {{ item ? '修改判断' : '试算与判断' }}
        </button>
        <button
          v-if="choices && item"
          class="sel-icon"
          :aria-label="`移除 ${title}`"
          @click="removing = item"
        >
          <Trash2 :size="15" />
        </button>
      </div>
      <small v-if="choices && item?.note" class="sel-product-note">{{
        item.note
      }}</small>
    </div>
  </div>
  <DecisionDialog v-if="active" :product="active" @close="active = undefined" />
  <Modal v-model:open="compare" title="商品对比" width="880px" :footer="null">
    <div class="sel-ui sel-compare">
      <table>
        <thead>
          <tr>
            <th>商品</th>
            <th v-for="r in chosen" :key="r.id">
              <ProductThumb :product="r.p" />{{ r.title }}
              <small>{{ r.p?.currency }}</small>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(label, i) in labels" :key="label">
            <th>{{ label }}</th>
            <td v-for="(v, j) in values" :key="j">{{ v[i] }}</td>
          </tr>
        </tbody>
      </table>
      <small>金额采用商品原币。贡献与保本广告费按个人保存的假设计算，缺项时留空。</small>
    </div>
  </Modal>
  <Modal
    :open="!!removing"
    title="从选品清单移除？"
    ok-text="移除记录"
    :ok-button-props="{ danger: true }"
    cancel-text="取消"
    :confirm-loading="saving"
    @ok="clear"
    @cancel="removing = undefined"
  >
    <p>
      将删除「{{
        removing?.title
      }}」的个人判断、历史与成本假设。原始商品和概念关联会保留。
    </p>
  </Modal>
</template>
