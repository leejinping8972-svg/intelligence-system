<script setup lang="ts">
import type { TrendPlan, TrendSnapshot } from '../keyword-social-trends';

import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watch,
} from 'vue';
import { useRouter } from 'vue-router';

import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  InputNumber,
  message,
  Select,
  Switch,
  Table,
} from 'ant-design-vue';

import { cloudRequest, cloudWorkspace } from '../cloud-workspace';
import { loadSocialTrends, socialTrends } from '../keyword-social-trends';
import { session } from '../session';
import { prepareDailyDiscoveryMerge, type LegacyDailyPlan } from '../daily-discovery-merge';
import DailyDiscoveryPlan from './DailyDiscoveryPlan.vue';
import MonitorConfigPanel from './MonitorConfigPanel.vue';

const props = defineProps<{ ids: string[]; visibleIds?: string[]; embedded?: boolean; initialOpen?: boolean }>();
const emit = defineEmits<{ saved: [] }>();
const router = useRouter();
const relatedRun = ref<TrendSnapshot['relatedRun']>(null);
const relatedLabels: Record<string, string> = { products: '关联商品', ads: '关联广告', sites: '独立站' };
const marketLabels: Record<string, string> = { US: '美国', MX: '墨西哥', VN: '越南' };
const acknowledged = ref(false);
const busy = ref(false);
const loaded = ref(false);
const planLoading = ref(false);
const planError = ref('');
const planConfigured = ref(false);
const savedPlan = ref<Pick<TrendPlan, 'enabled' | 'time'>>();
const legacyPlan = ref<LegacyDailyPlan>();
const legacyError = ref('');
const legacyLoading = ref(false);
const showLegacyRecords = ref(false);
const consolidating = ref(false);
const consolidation = ref<{ effectiveDay: string }>();
const open = ref(Boolean(props.embedded));
const run = ref<TrendSnapshot['run']>(null);
const requiresReview = ref(false);
const plan = reactive<TrendPlan>({
  comparisonVersion: 2,
  enabled: false,
  time: '09:00',
  sources: ['google', 'tiktok', 'instagram', 'facebook'],
  markets: ['US', 'MX', 'VN'],
  maxPages: 11,
  relatedSources: [],
  productProviders: ['sorftime', 'semrush'],
  relatedProducts: 10,
  relatedAdPages: 1,
  relatedAds: 20,
  relatedAdStatus: 'ACTIVE',
  relatedSites: 5,
});
const sources = [
  { label: '谷歌趋势', value: 'google' },
  { label: 'TK趋势', value: 'tiktok' },
  { label: 'INS趋势', value: 'instagram' },
  { label: 'FB趋势', value: 'facebook' },
];
const sourceLabels = Object.fromEntries(sources.map((s) => [s.value, s.label]));
const admin = computed(() => session.user?.role === 'admin');
const canEditPlan = computed(() => admin.value && loaded.value && !planLoading.value && !planError.value && !busy.value);
const savedPlanMessage = computed(() =>
  requiresReview.value ? '旧版每日计划等待确认' : !planConfigured.value ? '尚未保存每日监测计划' :
    savedPlan.value?.enabled ? '每日监测已启用' : '每日监测已保存为暂停',
);
const savedPlanDescription = computed(() =>
  requiresReview.value ? '原执行时间、市场和采集设置已保留并载入；核对后确认额度并保存，无需重新填写。' :
    !planConfigured.value ? '关键词入选不会自动开启每日采集。首次启用并保存后，系统会持续使用该计划，无需每天重新设置。' :
      `已载入服务器保存的配置（北京时间 ${savedPlan.value?.time || ''}），无需重新设置任务。${savedPlan.value?.enabled ? '每日按计划市场的全部已入选关键词执行，与表格勾选无关。' : '恢复每日采集时，启用开关并保存即可；原设置会保留。'}`,
);
const searchPages = computed(
  () =>
    props.ids.length *
    plan.sources.reduce(
      (n, s) =>
        n +
        (s === 'google'
          ? 0
          : Math.min(plan.maxPages, s === 'instagram' ? 11 : 100)),
      0,
    ),
);
const statusLabels: Record<string, string> = {
  pending: '等待采集',
  submitted: '已进入Google队列',
  queued: '后台排队',
  running: '采集中',
  cancelled: '已取消',
  awaiting_review: '待审核',
  completed: '已采集',
  partial: '历史覆盖不足',
  skipped: '未执行',
  failed: '采集失败',
  unknown: '结果待核对',
};
let timer: ReturnType<typeof setInterval> | undefined;
let active = false;
let refreshVersion = 0;
async function refresh(reset = false) {
  if (!cloudWorkspace.ready) return;
  const version = ++refreshVersion;
  const readPlan = reset || !loaded.value;
  if (readPlan) {
    loaded.value = false;
    planLoading.value = true;
    planError.value = '';
  }
  try {
    const value = await loadSocialTrends(props.visibleIds);
    if (version !== refreshVersion) return;
    run.value = value.run;
    relatedRun.value = value.relatedRun || null;
    requiresReview.value = value.requiresPlanReview === true;
    consolidation.value = value.dailyConsolidation || undefined;
    if (readPlan) {
      Object.assign(plan, value.plan);
      savedPlan.value = { enabled: value.plan.enabled, time: value.plan.time };
      planConfigured.value = value.planConfigured !== false;
      acknowledged.value = false;
    }
    loaded.value = true;
  } catch (cause) {
    if (version === refreshVersion && readPlan)
      planError.value = cause instanceof Error ? cause.message : '每日监测计划读取失败';
  } finally {
    if (version === refreshVersion) planLoading.value = false;
  }
}
function activate() {
  active = true;
  void refresh();
  if (props.embedded || props.initialOpen) void show();
  if (!timer)
    timer = setInterval(() => {
      if (!busy.value) void refresh();
    }, 30_000);
}
function deactivate() {
  active = false;
  clearInterval(timer);
  timer = undefined;
}
onMounted(activate);
onActivated(activate);
onDeactivated(deactivate);
onUnmounted(deactivate);
watch(() => props.visibleIds?.join(','), () => { if (active) void refresh(); });
watch(
  () => cloudWorkspace.ready,
  (ready) => {
    if (ready && active) void refresh();
    if (ready && open.value) void loadLegacy();
  },
);
async function show() {
  open.value = true;
  loaded.value = false;
  planLoading.value = true;
  planError.value = '';
  consolidating.value = false;
  await Promise.all([refresh(true), loadLegacy()]);
}
watch(() => props.initialOpen, (value) => { if (value) void show(); });
async function loadLegacy() {
  if (!cloudWorkspace.ready || legacyLoading.value) return;
  legacyLoading.value = true;
  try {
    legacyPlan.value = (await cloudRequest<{ plan: LegacyDailyPlan }>('server_daily_discovery_status')).plan;
    legacyError.value = '';
  } catch (cause) {
    legacyError.value = cause instanceof Error ? cause.message : '原每日发现计划读取失败';
  } finally {
    legacyLoading.value = false;
  }
}
function loadLegacySettings() {
  if (!legacyPlan.value || legacyPlan.value.consolidatedTo) return;
  Object.assign(plan, prepareDailyDiscoveryMerge(plan, legacyPlan.value));
  consolidating.value = true;
  acknowledged.value = false;
}
async function submit(kind: 'collect' | 'save') {
  if (!canEditPlan.value) return;
  busy.value = true;
  // A snapshot already in flight must not replace a newly acknowledged save.
  refreshVersion++;
  try {
    if (kind === 'collect') {
      await cloudRequest('server_keyword_trends_collect', {
        keywordIds: props.ids,
        plan: { ...plan },
        budgetAcknowledged: acknowledged.value,
      });
      message.success('已提交后台；本日相同来源和周期不会重复采集');
    } else {
      const result = await cloudRequest<{ plan: TrendPlan }>('server_keyword_trends_save', {
        plan: { ...plan, budgetAcknowledged: acknowledged.value },
        ...(consolidating.value ? {
          consolidateDailyDiscovery: true,
          dailyDiscoveryVersion: legacyPlan.value?.updatedAt || '',
        } : {}),
      });
      Object.assign(plan, result.plan);
      savedPlan.value = { enabled: result.plan.enabled, time: result.plan.time };
      planConfigured.value = true;
      requiresReview.value = false;
      message.success(
        consolidating.value ? '每日发现已合并，统一自动计划次日生效' : plan.enabled ? '已保存入选关键词每日监测计划' : '每日监测计划已暂停',
      );
      consolidating.value = false;
      await loadLegacy();
    }
    acknowledged.value = false;
    await refresh();
    if (kind === 'save') emit('saved');
  } catch (e) {
    message.error(e instanceof Error ? e.message : '趋势操作失败');
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Button v-if="!embedded" :disabled="!cloudWorkspace.ready" @click="show">
    趋势采集 / 每日监测
  </Button>
  <MonitorConfigPanel
    :embedded="embedded"
    v-model:open="open"
    title="关键词趋势与每日监测"
    :width="850"
    :footer="null"
    :mask-closable="!busy"
    :body-style="{ maxHeight: '70vh', overflowY: 'auto' }"
  >
    <Alert v-if="planLoading" type="info" show-icon message="正在读取已保存的每日监测计划…" role="status" />
    <Alert v-if="planError" type="error" show-icon :message="planError" role="alert">
      <template #description><Button @click="refresh(true)">重试读取每日监测计划</Button></template>
    </Alert>
    <Alert
      v-if="socialTrends.error"
      type="error"
      show-icon
      :message="socialTrends.error"
    />
    <Alert
      type="info"
      show-icon
      message="第二步：趋势分析 / 每日监测（谷歌、TK、INS、FB）"
      description="关键词拓展完成后在此采集四平台趋势。统一周期：本周、本月、近3个月、近6个月；社媒按真实发布时间统计日均发布量环比；Google 保留相对搜索热度口径。"
    />
    <Alert
      v-if="requiresReview"
      type="warning"
      show-icon
      message="旧版每日计划已暂停自动执行，原配置已保留并载入。核对后确认历史回查额度并保存，旧请求不会重放。"
    />
    <Alert v-if="loaded" :type="savedPlan?.enabled && !requiresReview ? 'success' : 'info'" show-icon :message="savedPlanMessage" :description="savedPlanDescription" />
    <Alert v-if="legacyError" type="error" show-icon :message="legacyError">
      <template #description><Button :loading="legacyLoading" @click="loadLegacy">重试读取原每日发现计划</Button></template>
    </Alert>
    <Alert
      v-if="legacyPlan?.updatedAt && !legacyPlan.consolidatedTo"
      :type="legacyPlan.enabled ? 'warning' : 'info'"
      show-icon
      :message="`原每日发现计划${legacyPlan.enabled ? '仍在启用' : '已暂停'}，商品和广告发现已纳入下方每日关联采集`"
      description="可载入原设置，核对时间、市场、商品来源和数量后保存合并。合并会暂停原计划，当日未排队步骤停止，已排队任务继续；统一自动计划次日生效，历史记录保留。"
    >
      <template #action><Button :disabled="!canEditPlan" @click="loadLegacySettings">载入原每日发现设置</Button></template>
    </Alert>
    <Alert v-if="consolidating" type="info" show-icon message="已载入设置，尚未保存合并；请核对下方配置并重新确认额度。"
      description="市场和商品来源会合并为统一范围，所选来源覆盖全部所选市场；执行时间、广告状态和数量使用原每日发现设置。原趋势计划未启用时，载入设置不会新增趋势来源。" />
    <Alert
      v-if="consolidation"
      type="info"
      show-icon
      :message="`每日发现已合并，统一自动计划从 ${consolidation.effectiveDay} 起生效`"
      description="当日已排队任务继续，未排队步骤停止。手动采集仍需明确勾选关键词和确认额度。"
    />
    <Form v-if="loaded && !planError" layout="vertical" class="trend-plan-form" :aria-busy="planLoading">
      <Form.Item label="趋势采集来源（每日只做关联发现时可留空）">
        <Select
          v-model:value="plan.sources"
          mode="multiple"
          :options="sources"
          :disabled="!canEditPlan"
        />
      </Form.Item>
      <div class="trend-plan-grid">

        <Form.Item label="每个来源回查最多页数（INS最多11页）">
          <InputNumber
            v-model:value="plan.maxPages"
            :min="1"
            :max="100"
            :disabled="!canEditPlan"
          />
        </Form.Item>
      </div>
      <p class="hci-subtle">
        当前勾选 {{ ids.length }} 个词，按所选来源最多安排
        {{ searchPages }}
        页社媒搜索结果。Google进入原趋势队列；INS/FB为公开样本。达到页数上限后，可增加页数重新提交，从新分页续查。INS接口最多11页。
      </p>
      <Checkbox v-if="admin" v-model:checked="acknowledged">
        确认使用所选采集来源及商品资料整理所需的已配置额度
      </Checkbox>
      <div class="hci-toolbar trend-plan-actions">
        <Button
          type="primary"
          :loading="busy"
          :disabled="
            !canEditPlan ||
            !ids.length ||
            ids.length > 100 ||
            !plan.sources.length ||
            !acknowledged
          "
          @click="submit('collect')"
        >
          采集勾选关键词（{{ ids.length }}）
        </Button>
        <Button :loading="socialTrends.loading" @click="refresh()">
          刷新结果
        </Button>
        <span class="hci-subtle">每批最多100个词，本日同一检索自动去重</span>
      </div>
      <div class="trend-plan-grid">
        <Form.Item label="入选关键词每日监测">
          <Switch
            v-model:checked="plan.enabled"
            :disabled="!canEditPlan"
            aria-label="入选关键词每日监测"
            checked-children="启用"
            un-checked-children="暂停"
          />
        </Form.Item>
        <Form.Item label="每天执行时间（北京时间）">
          <Input
            v-model:value="plan.time"
            type="time"
            :disabled="!canEditPlan"
          />
        </Form.Item>
      </div>
      <Form.Item label="每日监测市场">
        <Select
          v-model:value="plan.markets"
          mode="multiple"
          :disabled="!canEditPlan"
          :options="[
            { label: '美国', value: 'US' },
            { label: '墨西哥', value: 'MX' },
            { label: '越南', value: 'VN' },
          ]"
        />
      </Form.Item>
      <Form.Item label="每日关联采集">
        <Checkbox.Group
          v-model:value="plan.relatedSources"
          :disabled="!canEditPlan"
          :options="[
            { label: '关联商品', value: 'products' },
            { label: '关联广告', value: 'ads' },
            { label: '独立站', value: 'sites' },
          ]"
        />
      </Form.Item>
      <template v-if="plan.relatedSources.includes('products')">
        <Form.Item label="每日商品来源">
          <Select
            v-model:value="plan.productProviders"
            mode="multiple"
            :disabled="!canEditPlan"
            :options="[
              { label: 'Amazon · Sorftime（美国、墨西哥）', value: 'sorftime' },
              { label: 'Google Shopping · Semrush', value: 'semrush' },
              { label: 'TikTok Shop · ScrapeCreators', value: 'tiktok_shop' },
            ]"
          />
        </Form.Item>
        <Form.Item label="每词每来源商品上限">
          <InputNumber v-model:value="plan.relatedProducts" :min="1" :max="100" :disabled="!canEditPlan" />
        </Form.Item>
      </template>
      <div v-if="plan.relatedSources.includes('ads')" class="trend-plan-grid">
        <Form.Item label="广告投放状态">
          <Select v-model:value="plan.relatedAdStatus" :disabled="!canEditPlan" :options="[
            { label: '仅正在投放', value: 'ACTIVE' },
            { label: '全部状态（含历史广告）', value: 'ALL' },
          ]" aria-label="广告投放状态" />
        </Form.Item>
        <Form.Item label="每词广告查询页数">
          <InputNumber v-model:value="plan.relatedAdPages" :min="1" :max="10" :disabled="!canEditPlan" />
        </Form.Item>
        <Form.Item label="每词广告数量上限">
          <InputNumber v-model:value="plan.relatedAds" :min="1" :max="100" :disabled="!canEditPlan" />
        </Form.Item>
      </div>
      <Form.Item v-if="plan.relatedSources.includes('ads') || plan.relatedSources.includes('sites')" label="每词每路独立站上限">
        <InputNumber v-model:value="plan.relatedSites" :min="1" :max="10" :disabled="!canEditPlan" />
      </Form.Item>
      <p class="hci-subtle">
        每日按以上市场的全部已入选关键词执行，与表格勾选无关。广告按所选投放状态采集并关联落地站，独立站通过 Brave 搜索与官网核验；结果关联回原关键词。
        商品来源按市场支持范围执行，TikTok 非美国覆盖可能有限。数量均为上限，商品资料整理可能使用模型额度。
        每日计划可只选择关联采集，趋势来源留空时不会自动采集四平台趋势。
        新增关联采集需勾选并保存；当日范围首次执行后固定，后续配置次日生效。未提交的历史步骤跨日跳过。
      </p>
      <Button
        :loading="busy"
        :disabled="
          !canEditPlan ||
          (plan.relatedSources.includes('products') && !plan.productProviders.length) ||
          (plan.enabled && !acknowledged) ||
          (!plan.sources.length && !plan.relatedSources.length) ||
          !plan.markets.length
        "
        @click="submit('save')"
      >
        {{ consolidating ? '保存并合并每日计划' : '保存每日计划' }}
      </Button>
    </Form>
    <Button type="link" @click="showLegacyRecords = !showLegacyRecords">
      {{ showLegacyRecords ? '收起' : '查看' }}原每日发现设置与执行记录
    </Button>
    <DailyDiscoveryPlan v-if="showLegacyRecords" :key="legacyPlan?.updatedAt" embedded read-only />
    <template v-if="relatedRun">
      <p>{{ relatedRun.day }} 关联采集：{{ relatedRun.selectedCount }} 个入选词，共 {{ relatedRun.total }} 项，待提交 {{ relatedRun.pending }} 项。</p>
      <Table
        :data-source="relatedRun.work"
        row-key="key"
        size="small"
        :pagination="{ pageSize: 5 }"
        :scroll="{ x: 700 }"
        :columns="[
          { title: '关键词 / 市场', key: 'keyword', width: 180 },
          { title: '采集类型', key: 'kind', width: 100 },
          { title: '状态', key: 'status', width: 95 },
          { title: '说明 / 任务', key: 'details', width: 300 },
        ]"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'keyword'">{{ record.term }} · {{ marketLabels[record.market] || record.market }}</template>
          <template v-else-if="column.key === 'kind'">{{ relatedLabels[record.kind] }}</template>
          <template v-else-if="column.key === 'status'">{{ record.status === 'partial' ? '部分完成' : statusLabels[record.status] || record.status }}</template>
          <template v-else-if="column.key === 'details'">
            {{ record.reason }}
            <Button v-if="record.jobId" type="link" size="small" @click="router.push({ path: '/monitor', query: { job: record.jobId } })">查看任务</Button>
          </template>
        </template>
      </Table>
    </template>
    <p v-if="run">
      {{ run.day }}：共 {{ run.total }} 个检索步骤，待执行
      {{ run.pending }}，已预留/尝试 {{ run.usedRequests }} 次社媒请求。
    </p>
    <Table
      v-if="run"
      :data-source="run.work"
      row-key="key"
      size="small"
      :pagination="{ pageSize: 5 }"
      :scroll="{ x: 700 }"
      :columns="[
        { title: '关键词', dataIndex: 'term', width: 160 },
        { title: '来源', key: 'source', width: 90 },
        { title: '状态', key: 'status', width: 125 },
        { title: '说明', dataIndex: 'reason', width: 300 },
      ]"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'source'">
          {{ sourceLabels[record.source] }}
        </template>
        <template v-else-if="column.key === 'status'">
          {{ statusLabels[record.status] || record.status }}
        </template>
      </template>
    </Table>
    <p v-else-if="!relatedRun" class="hci-subtle">
      今天尚无趋势采集任务。浏览和刷新只读取已存数据。
    </p>
  </MonitorConfigPanel>
</template>
<style scoped>
.trend-plan-form {
  margin-top: 16px;
}

.trend-plan-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.trend-plan-actions {
  margin: 12px 0;
}

@media (width <= 600px) {
  .trend-plan-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
