<script setup lang="ts">
import type { Lead } from './leads';

import { computed, nextTick, ref } from 'vue';
import { useRouter } from 'vue-router';

import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleAlert,
  Info,
  LoaderCircle,
  SlidersHorizontal,
} from '@lucide/vue';
import { Modal, message as toast } from 'ant-design-vue';

import { marketName } from '../data';
import { session } from '../session';
import { finished, utcDay } from './client';
import { num, percent, tone } from './demand';
import ConceptConfirmation from './ConceptConfirmation.vue';
import ConceptSteps from './ConceptSteps.vue';
import DemandBlock from './DemandBlock.vue';
import { useValidation } from './useValidation';

const props = defineProps<{ lead: Lead }>();
const emit = defineEmits<{ close: [] }>();
const router = useRouter();
const {
  draft,
  all,
  active,
  included,
  manual,
  stopped,
  jobs,
  terms,
  checked,
  setChoice,
  matched,
  chooseByScope,
  clearChoices,
  chooseTerm,
  demand,
  semrush,
  refresh,
  lookup,
  lookupKey,
  lookupBusy,
  lookupError,
  locked,
  message,
  check,
  run,
  promote,
  reset,
  signature,
  refreshStatus,
  toMeasure,
  localWarning,
  truncated,
  restoreFailed,
  busy,
} = useValidation(props.lead);
const phase = ref<'' | 'clear' | 'expand' | 'measure'>('');
const step = computed(() => draft.value.step ?? 1);
const panel = ref<HTMLElement>();
const expand = ref(false);
const sources = ref(
  props.lead.market === 'VN'
    ? ['google_autocomplete']
    : ['google_autocomplete', 'amazon_autocomplete'],
);
const associate = computed({
  get: () => draft.value.associate ?? true,
  set: (value) => {
    draft.value.associate = value;
  },
});
const limit = ref(12);
const order = ref(false);
const visible = computed(() =>
  all.value
    .toSorted((a, b) => {
      if (order.value) return (b.volume ?? -1) - (a.volume ?? -1);
      return Number(matched(b.term)) - Number(matched(a.term));
    })
    .slice(0, limit.value),
);
const suggestions = computed(() => props.lead.seeds);
const errors = computed(() => [
  ...new Set(jobs.value.flatMap((j) => j.failures)),
]);
const saveHint = computed(() => {
  if (busy.value) return '正在处理，请稍候…';
  if (active.value) return '正在查询，完成后可建立概念';
  if (restoreFailed.value) return '请先刷新任务状态';
  if (lookupBusy.value) return '正在匹配同市场词库…';
  if (step.value === 1) return '仅匹配词库与缓存，不消耗额度';
  if (!lookupKey.value || showChange.value) return '请先匹配当前搜索词';
  if (included.value.length === 0) return '请至少勾选一个关键词';
  if (included.value.length > 32) return '最多关联 32 个词，请缩小勾选范围';
  if (step.value === 2)
    return `已选 ${included.value.length} 个词，可跳过拓词`;
  if (step.value === 4) {
    if (!draft.value.batch.trim()) return '请填写概念名称';
    if (expand.value)
      return sources.value.length > 0
        ? '保存并提交后台任务'
        : '请至少选择一个联想渠道';
    return '仅保存，不启动采集';
  }
  if (manual.value.length > 0)
    return `可将 ${manual.value.length} 个短语按待验证保存，无需再次查量。`;
  return '建立概念不会触发采集，已有结果随任务保留。';
});
const channels = computed(() => [
  { key: 'google_autocomplete', label: 'Google 联想' },
  ...(props.lead.market === 'VN'
    ? []
    : [{ key: 'amazon_autocomplete', label: 'Amazon 联想' }]),
  { key: 'semrush', label: 'Semrush 拓词' },
]);
const showChange = computed(
  () => lookupKey.value !== signature.value && terms.value.length > 0,
);
function ask(kind: 'expand' | 'measure') {
  message.value = check(kind);
  if (message.value) return;
  if (kind === 'measure' || draft.value.sources.includes('semrush'))
    phase.value = kind;
  else void run(kind);
}
const nextLabel = computed(() => {
  if (step.value === 1)
    return lookupBusy.value ? '正在匹配…' : '匹配词库并选词';
  if (step.value === 2) return '查看需求';
  if (step.value === 3) return '新建概念';
  return expand.value ? '开始拓词与评级' : '保存并进入概念库';
});
const disabled = computed(
  () =>
    locked.value ||
    lookupBusy.value ||
    (step.value > 1 &&
      (!lookupKey.value ||
        showChange.value ||
        included.value.length === 0 ||
        included.value.length > 32)) ||
    (step.value === 4 &&
      (!draft.value.batch.trim() || (expand.value && sources.value.length === 0))),
);
function go(to: number) {
  message.value = '';
  draft.value.step = to;
  void nextTick(() => panel.value?.closest('.ant-modal-body')?.scrollTo(0, 0));
}
async function next() {
  if (disabled.value) return;
  if (step.value === 1) {
    if (
      !lookupKey.value ||
      lookupKey.value !== signature.value ||
      lookupError.value
    )
      await lookup();
    if (
      step.value !== 1 ||
      !lookupKey.value ||
      lookupError.value ||
      lookupKey.value !== signature.value ||
      lookupBusy.value
    )
      return;
  }
  if (step.value < 4) return go(step.value + 1);
  const result = await promote(
    associate.value,
    expand.value ? sources.value : undefined,
  );
  if (!result) return;
  toast.success(
    result.jobId ? '已建立概念并提交拓词任务' : '已建立概念并关联所选词',
  );
  emit('close');
  const market = props.lead.market;
  await router.push(
    result.jobId
      ? { path: '/monitor', query: { tab: 'tasks', job: result.jobId, market } }
      : { path: '/concepts', query: { market, batch: result.batch } },
  );
}
async function confirm() {
  if (busy.value) return;
  const kind = phase.value;
  if (kind === 'expand' || kind === 'measure') await run(kind, true);
  else if (kind === 'clear') {
    reset();
    expand.value = false;
  }
  phase.value = '';
}
const titles = {
  expand: '确认使用 Semrush 拓词',
  measure: '确认查询搜索量与趋势',
  clear: '重新开始验证',
  '': '',
};
</script>
<template>
  <Modal
    open
    :width="760"
    :mask-closable="false"
    :closable="!busy"
    :keyboard="!busy"
    wrap-class-name="sel-modal-wrap"
    :title="`快速验证需求 · ${marketName(lead.market)}`"
    @cancel="!busy && emit('close')"
  >
    <div ref="panel" class="sel-ui">
      <ConceptSteps quick :step="step" />
      <div class="sel-origin">
        <div>
          <small>研究线索</small><b>{{ lead.source }}</b>
        </div>
        <span class="sel-tag">临时验证</span>
      </div>
      <div class="sel-results verification-flow">
        <div v-if="active" class="sel-note" role="status">
          <LoaderCircle :size="16" class="sel-spin" />{{
            active.status === 'queued' ? '等待后台处理' : '验证中'
          }}
          · {{ active.done }} / {{ active.total }}，已返回
          {{ active.records.length }} 个词。可关闭后从原线索继续。
        </div>
        <div v-if="jobs.length && !active" class="sel-job">
          <CircleAlert v-if="stopped" :size="15" /><Check v-else :size="15" />
          {{ jobs.filter(finished).length }} 次任务已结束 · 复用缓存
          {{ jobs.reduce((a, j) => a + j.cached, 0) }} 次
          <span v-if="jobs.some((j) => j.units)">
            · 已知
            {{ num(jobs.reduce((a, j) => a + j.units, 0)) }} units</span
          >
          <button class="sel-link" :disabled="busy" @click="phase = 'clear'">
            重新验证
          </button>
        </div>
        <div v-if="stopped" class="sel-warn sel-recovery" role="alert">
          <strong>查询中断{{ stopped.unknown ? '，用量待核实' : '' }}</strong>
          <p>
            已保留返回的词。可返回选词，或直接把当前短语保存为待验证词。不会自动重试。
          </p>
          <RouterLink
            class="sel-link"
            :to="{
              path: '/monitor',
              query: { tab: 'tasks', job: stopped.id, market: lead.market },
            }"
          >
            查看异常任务 <ArrowRight :size="13" />
          </RouterLink>
        </div>
        <details
          v-if="errors.length"
          :open="!!stopped && step === 3"
          class="sel-warn"
        >
          <summary>
            {{ stopped ? '中断原因' : '部分数据待补' }} ·
            {{ errors.length }} 条说明
          </summary>
          <p v-for="e in errors" :key="e">{{ e }}</p>
        </details>

        <section v-if="step === 1" class="flow-fields">
          <div class="sel-between">
            <h3>核对搜索词</h3>
            <small>最多 3 个</small>
          </div>
          <div v-if="suggestions.length > 1" class="sel-suggestions">
            <small>也可只用一个推荐短语</small>
            <button
              v-for="seed in suggestions"
              :key="seed"
              class="sel-btn"
              :class="{ chosen: seed === draft.scope }"
              :disabled="locked"
              @click="chooseTerm(seed)"
            >
              {{ seed }}
            </button>
          </div>
          <textarea
            v-model="draft.seeds"
            class="sel-input"
            rows="3"
            placeholder="每行一个当地语言的搜索短语"
            aria-label="种子关键词"
            maxlength="370"
            :disabled="locked"
          ></textarea>
          <p class="sel-hint">每行一个短语。先免费匹配同市场词库和有效缓存。</p>
        </section>
        <p v-if="lookupError" class="sel-fail" role="alert">
          {{ lookupError }}
        </p>
        <button v-if="step > 1 && lookupError" class="sel-link" @click="go(1)">
          返回核对搜索词
        </button>
        <section v-if="step === 2">
          <p v-if="truncated" class="sel-hint">
            已显示前 80 个匹配项，可缩小搜索范围。
          </p>
          <label class="sel-field"
            ><span>自动勾选含以下词语的短语</span
            ><input
              v-model="draft.scope"
              maxlength="120"
              class="sel-input"
              placeholder="例如 creatine gummies"
              :disabled="locked"
          /></label>
          <div class="sel-between">
            <button class="sel-link" :disabled="locked" @click="chooseByScope">
              <SlidersHorizontal :size="14" />按当前范围重新勾选
            </button>
            <button
              class="sel-link"
              v-if="included.length"
              :disabled="locked"
              @click="clearChoices"
            >
              清空勾选
            </button>
          </div>
          <div class="sel-between sel-word-head">
            <h3>
              核对关键词
              <small>选中 {{ included.length }} / {{ all.length }}</small>
            </h3>
            <button class="sel-link" @click="order = !order">
              {{ order ? '按相关性' : '按搜索量' }} <ChevronDown :size="15" />
            </button>
          </div>
          <div v-if="visible.length" class="sel-candidates">
            <div class="sel-candidate sel-th">
              <span>关键词 / 来源</span><span>月搜索量</span
              ><span>近 3 个月</span>
            </div>
            <label v-for="r in visible" :key="r.key" class="sel-candidate">
              <span
                ><input
                  type="checkbox"
                  :disabled="locked"
                  :checked="checked(r.key, r.term)"
                  @change="
                    setChoice(
                      r.key,
                      ($event.target as HTMLInputElement).checked,
                    )
                  "
                />
                <span
                  ><b>{{ r.term }}</b>
                  <small>{{ r.paths?.join(' / ') || r.source }}</small>
                  <small v-if="r.metrics"
                    >指标 {{ r.metrics.source }} ·
                    {{ utcDay(r.metrics.collectedAt) }}</small
                  >
                  <small v-if="!matched(r.term)" class="sel-attention"
                    >与范围不完全匹配</small
                  >
                </span>
              </span>
              <span>{{ num(r.volume) }}</span>
              <span :class="r.reason ? 'sel-muted' : tone(r.change)">{{
                r.reason || percent(r.change)
              }}</span>
            </label>
            <button
              v-if="limit < all.length"
              class="sel-link sel-more"
              @click="limit += 20"
            >
              再显示 {{ Math.min(20, all.length - limit) }} 个词
            </button>
          </div>
          <p v-else class="sel-hint">尚未获得相关词，请先填写有效的种子词。</p>

          <div class="flow-expand">
            <h3>寻找相关词（可选）</h3>
            <div class="sel-choices">
              <label v-for="c in channels" :key="c.key"
                ><input
                  v-model="draft.sources"
                  type="checkbox"
                  :value="c.key"
                  :disabled="
                    locked ||
                    (c.key === 'semrush' &&
                      (!semrush ||
                        (!!stopped && !draft.sources.includes(c.key))))
                  "
                />{{ c.label
                }}<small v-if="c.key === 'semrush'">使用额度</small></label
              >
            </div>
            <button
              class="sel-btn full"
              :disabled="locked || !terms.length || lookupBusy || showChange"
              @click="ask('expand')"
            >
              拓展相关词 <ArrowRight :size="15" />
            </button>
          </div>
        </section>
        <section v-if="step === 3" class="flow-fields">
          <DemandBlock compact :words="included" :market="lead.market" />
          <p v-if="!demand.valid.length" class="sel-warn">
            暂无可比数据，不能判断需求涨跌。缺少数据不等于搜索量为零。
          </p>
          <div v-for="word in demand.rows" :key="word.key" class="flow-row">
            <b>{{ word.term }}</b>
            <span>{{
              word.reason ||
              '月搜 ' +
                num(word.volume) +
                ' · 近 3 个月 ' +
                percent(word.change)
            }}</span>
          </div>
          <p
            v-if="demand.sufficient && demand.valid.length < included.length"
            class="sel-hint"
          >
            指数仅使用
            {{ demand.valid.length }} 个可比词。点击「可用」查看排除原因。
          </p>
          <template v-if="lookupKey && !semrush && !lookupBusy">
            <div class="sel-warn">
              尚未配置 Semrush。可查看已有曲线，联想词本身不提供搜索量。
              <RouterLink
                v-if="session.user?.role === 'admin'"
                class="sel-link"
                to="/settings"
              >
                查看连接
              </RouterLink>
            </div>
          </template>
          <label class="sel-checkbox"
            ><input
              v-model="refresh"
              type="checkbox"
              :disabled="!semrush || locked || !!stopped"
            />更新已选词，跳过 30 天缓存</label
          >
          <button
            class="sel-btn full"
            :disabled="
              locked ||
              !!stopped ||
              !semrush ||
              lookupBusy ||
              showChange ||
              !toMeasure.length
            "
            @click="ask('measure')"
          >
            查搜索量和趋势（{{ toMeasure.length }}）
          </button>
          <p v-if="stopped" class="sel-hint">
            已暂停 Semrush 请求。核实用量后如需再查，可重新验证。
          </p>
          <p v-else class="sel-hint">
            单次上限 16 词。默认仅查询缺失或不可比的数据。
          </p>

          <p v-if="toMeasure.length && !manual.length" class="sel-hint">
            可跳过查量，缺少指标的词可按待验证保存。
          </p>
        </section>
        <ConceptConfirmation
          v-if="step === 4"
          v-model:name="draft.batch"
          v-model:expand="expand"
          :terms="
            demand.rows.map((w) => ({
              term: w.term,
              status: w.reason || '有可比数据',
            }))
          "
          :disabled="locked || lookupBusy"
          allow-save
          @edit="go(2)"
        >
          <p v-if="manual.length" class="sel-warn">
            以下短语将作为人工确认词存入共享词库，暂不计入需求曲线。{{
              manual.map((w) => w.term).join('、')
            }}
          </p>
          <label v-if="lead.product && included[0]" class="sel-checkbox">
            <input v-model="associate" type="checkbox" :disabled="locked" />
            将来源商品关联到「{{ included[0].term }}」
          </label>
          <template #expand>
            <div class="sel-choices">
              <label
                v-for="channel in channels.filter((c) => c.key !== 'semrush')"
                :key="channel.key"
              >
                <input
                  v-model="sources"
                  type="checkbox"
                  :value="channel.key"
                  :disabled="locked"
                />{{ channel.label }}
              </label>
            </div>
            <p class="sel-hint">
              {{ marketName(lead.market) }}市场 ·
              一级拓词。保留所选词，新增联想词进入候选列表。不会补查 Semrush。
            </p>
          </template>
        </ConceptConfirmation>
      </div>
    </div>
    <template #footer>
      <div class="sel-ui">
        <div v-if="message || localWarning" class="sel-fail" role="alert">
          {{ message || localWarning }}
          <button
            v-if="active || restoreFailed"
            class="sel-link"
            @click="refreshStatus"
          >
            刷新任务状态
          </button>
          <button
            v-if="restoreFailed"
            class="sel-link"
            @click="phase = 'clear'"
          >
            清除本页记录
          </button>
        </div>
        <div class="sel-dialog-foot">
          <span><Info :size="15" /> {{ saveHint }}</span>

          <button
            v-if="step > 1"
            class="sel-btn"
            :disabled="busy"
            @click="go(step - 1)"
          >
            上一步
          </button>
          <button
            v-else
            class="sel-btn"
            :disabled="busy"
            @click="emit('close')"
          >
            稍后再看
          </button>
          <button class="sel-btn primary" :disabled="disabled" @click="next">
            {{ nextLabel }} <ArrowRight :size="15" />
          </button>
        </div>
      </div>
    </template>
  </Modal>
  <Modal
    :open="!!phase"
    :title="titles[phase]"
    :confirm-loading="busy"
    :mask-closable="false"
    :ok-text="phase === 'clear' ? '重新开始' : '确认查询'"
    cancel-text="取消"
    @ok="confirm"
    @cancel="!busy && (phase = '')"
  >
    <div class="sel-ui sel-explain">
      <p v-if="phase === 'clear'">
        清除本次候选词和勾选，保留后台任务记录和已建立的概念。重新匹配仅查词库。如有用量未知的请求，请先核对任务记录，避免重复付费。
      </p>
      <template v-else>
        <p v-if="phase === 'expand'">
          查询 {{ terms.length }} 个种子，每个最多请求 3 份 Semrush
          报告，合计最多返回 {{ terms.length * 12 }} 行 Semrush
          扩展词。其他勾选的联想来源将一起执行。
        </p>
        <p v-else>
          查询 {{ toMeasure.length }} 个词，每词最多一次 Semrush 概览。{{
            refresh
              ? '本次跳过缓存，已查过的词也会重新请求。'
              : '有效的已有缓存会优先复用。'
          }}
        </p>
        <p>
          {{
            (phase === 'expand' ? terms : toMeasure.map((r) => r.term)).join(
              '、',
            )
          }}
        </p>
        <div class="sel-warn">
          <CircleAlert
            :size="16"
          />可能消耗账户额度，实际用量以服务商返回为准。数据源可能只返回部分指标。
        </div>
      </template>
    </div>
  </Modal>
</template>

<style scoped>
.flow-fields,
.flow-expand {
  display: grid;
  gap: 12px;
  grid-template-columns: minmax(0, 1fr);
}
.flow-expand {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}
.flow-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: center;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line);
  font-size: 13px;
}
.flow-row span {
  color: var(--muted);
  text-align: right;
}
.verification-flow .sel-choices {
  flex-flow: row wrap;
  gap: 8px 18px;
}
.verification-flow .sel-field {
  margin-bottom: 8px;
}
.verification-flow .sel-warn {
  display: block;
}
</style>
