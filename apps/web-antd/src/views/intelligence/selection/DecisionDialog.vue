<script setup lang="ts">
import type { Product } from '../data';
import type { Costs, DecisionStage } from './leads';

import { computed, reactive, ref } from 'vue';

import { CircleAlert, History, PencilLine } from '@lucide/vue';
import { InputNumber, message, Modal } from 'ant-design-vue';

import { errorText, useSelection, utcDay } from './client';
import { cash, num } from './demand';
import { calculate, decisionLabels, newCosts, titleFor } from './leads';
import ProductThumb from './ProductThumb.vue';

const props = defineProps<{ product: Product }>();
const emit = defineEmits<{ close: [] }>();
const { decision, save, saving, boardBusy, boardError } = useSelection();
const old = decision(props.product.id);
const mismatch = old && old.currency !== props.product.currency;
const costs = reactive<Costs>({
  ...newCosts(props.product),
  ...(mismatch ? null : old?.costs),
});
const err = ref('');
const note = ref(old?.note || '');
const stage = ref<DecisionStage>(old?.stage || 'watch');
const fields: [keyof Costs, string][] = [
  ['price', '预计售价'],
  ['landed', '到岸成本'],
  ['shipping', '履约费'],
  ['rate', '平台费率'],
  ['ads', '每单广告费'],
  ['returns', '退货等预留'],
  ['target', '目标贡献率'],
];
const pct = (k: string) => k === 'rate' || k === 'target';
const result = computed(() => calculate(costs));
const money = (v: null | number | undefined) => cash(v, props.product.currency);
async function submit() {
  if (saving.value) return;
  err.value = '';
  try {
    await save({
      kind: 'decision',
      id: props.product.id,
      previousAt: old?.at || '',
      currency: props.product.currency,
      stage: stage.value,
      note: note.value,
      costs,
    });
    message.success(`已保存到选品清单 · ${decisionLabels[stage.value]}`);
    emit('close');
  } catch (error) {
    err.value = errorText(error);
  }
}
</script>
<template>
  <Modal
    open
    width="590px"
    title="单品利润试算"
    :mask-closable="false"
    :closable="!saving"
    :keyboard="!saving"
    :footer="null"
    @cancel="emit('close')"
  >
    <div class="sel-ui sel-decision">
      <div class="sel-media">
        <ProductThumb :product="product" />
        <div>
          <h3>{{ titleFor(product) }}</h3>
          <small>{{
              [
                product.brand,
                product.sizeZh || product.size,
                product.sourcePlatform,
              ]
                .filter(Boolean)
                .join(' · ')
            }}
            ·
            {{
              product.price > 0
                ? `参考售价 ${money(product.price)}`
                : '暂无参考售价'
            }}</small>
        </div>
      </div>
      <div v-if="mismatch" class="sel-warn">
        来源币种已变更，请按 {{ product.currency }} 重新填写成本。
      </div>
      <div class="sel-form-grid">
        <label v-for="[key, label] in fields" :key="key">{{ label }}
          <InputNumber
            :value="costs[key] ?? undefined"
            @update:value="
              (value) => (costs[key] = typeof value === 'number' ? value : null)
            "
            :aria-label="label"
            :min="0"
            :max="pct(key) ? 100 : 1e12"
            :precision="2"
            :controls="false"
            placeholder="待填写"
            :addon-after="pct(key) ? '%' : product.currency"
          />
        </label>
        <div class="sel-caption">
          {{ product.currency }} /
          件。按每单一件估算，平台费用按售价计提，未计固定开支。
        </div>
      </div>
      <div class="sel-calc" aria-live="polite">
        <div class="sel-counts">
          <div>
            <small>单件贡献</small><b>{{ money(result?.net) }}</b>
          </div>
          <div>
            <small>贡献率</small><b>{{ result ? `${num(result.margin, 1)}%` : '—' }}</b>
          </div>
          <div>
            <small>保本广告费 / 单</small><b>{{
              result && result.breakEven < 0
                ? '无法保本'
                : money(result?.breakEven)
            }}</b>
          </div>
        </div>
        <div
          v-if="result && result.ceiling !== null"
          :class="result.ceiling < (costs.ads || 0) ? 'sel-warn' : 'sel-note'"
        >
          <span v-if="result.ceiling < 0">即使不投广告，仍需降本 {{ money(-result.ceiling) }} 才能达到
            {{ costs.target }}% 的目标。</span>
          <span v-else>目标 {{ costs.target }}% · 广告费上限 {{ money(result.ceiling) }} /
            单{{
              result.ceiling < (costs.ads || 0)
                ? `，还需降低 ${money((costs.ads || 0) - result.ceiling)}`
                : '，当前假设符合目标'
            }}</span>
        </div>
        <div v-else class="sel-note">
          {{
            result
              ? '填写目标贡献率可计算广告费上限。'
              : '填齐售价和各项成本后计算。没有的费用请填 0，也可先保存判断。'
          }}
        </div>
      </div>
      <div class="sel-between">
        <h3>我的判断</h3>
        <div class="sel-seg">
          <button
            v-for="(name, key) in decisionLabels"
            :key="key"
            :class="{ on: stage === key }"
            :aria-pressed="stage === key"
            @click="stage = key"
          >
            {{ name }}
          </button>
        </div>
      </div>
      <textarea
        v-model="note"
        rows="2"
        class="sel-field"
        maxlength="500"
        aria-label="判断依据"
        placeholder="记下判断依据或下次需要确认的事（选填）"
      ></textarea>
      <details v-if="old">
        <summary><History :size="14" /> 判断记录</summary>
        <p v-for="row in [old, ...old.history]" :key="row.at">
          {{ utcDay(row.at) }} · {{ decisionLabels[row.stage] }} {{ row.note }}
        </p>
      </details>
      <div v-if="err || boardError" class="sel-warn" role="alert">
        <CircleAlert :size="16" />{{ err || boardError }}
      </div>
      <div class="sel-actions">
        <button class="sel-btn" :disabled="saving" @click="emit('close')">
          取消
        </button>
        <button
          class="sel-btn primary grow"
          :disabled="saving || boardBusy || !!boardError"
          @click="submit"
        >
          <PencilLine :size="16" />{{
            saving ? '保存中…' : old ? '保存修改' : '保存到选品清单'
          }}
        </button>
      </div>
    </div>
  </Modal>
</template>
