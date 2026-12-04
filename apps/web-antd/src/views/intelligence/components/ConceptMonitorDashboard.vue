<script setup lang="ts">
import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  ref,
  watch,
} from 'vue';
import { RouterLink } from 'vue-router';

import { useMediaQuery } from '@vueuse/core';
import {
  Alert,
  AutoComplete,
  Button,
  Input,
  message,
  Modal,
  Spin,
  Table,
  Tooltip,
} from 'ant-design-vue';

import { cloudWorkspace } from '../cloud-workspace';
import type { Keyword } from '../data';
import { state } from '../data';
import { adminRequest, serverMode, session } from '../session';
import { useStatistics } from '../statistics-queries';
import { createReadRequestScope } from '../read-request-scope';
import CollectionTime from './CollectionTime.vue';

interface ConceptRow {
  id: string;
  batch: string;
  markets: string[];
  collectedAt: string;
  keywords: number;
  keywordsToday: number;
  ads: number;
  adsToday: number;
  sites: number;
  sitesToday: number;
  products: number;
  productsToday: number;
  keywordsWeek: number;
  adsWeek: number;
  sitesWeek: number;
  productsWeek: number;
}
const search = ref('');
const page = ref(1);
const pageSize = ref(20);
const sort = ref('collectedAt');
const order = ref<'ascend' | 'descend'>('descend');
const query = computed(() => ({
  kind: 'concept-monitor',
  market: state.market,
  search: search.value,
  page: page.value,
  pageSize: pageSize.value,
  sort: sort.value,
  order: order.value,
  taskRevision: cloudWorkspace.taskRevision,
}));
const remote = useStatistics<ConceptRow>(query);
const wideTable = useMediaQuery('(min-width: 768px)');
const canMerge = computed(() => serverMode && session.user?.role === 'admin');
const managementOpen = ref(false);
const managementMode = ref<'edit' | 'delete'>('edit');
const managementBatch = ref('');
const managementTarget = ref('');
const managementRevision = ref(0);
const managementAccount = ref('');
const managementError = ref('');
const managing = ref(false);
const keywordSearch = ref('');
const keywordPage = ref(1);
const keywordPageSize = ref(20);
type ManagedKeyword = Pick<Keyword, 'id' | 'term' | 'termZh' | 'market'>;
const keywordRows = ref<ManagedKeyword[]>([]);
const keywordTotal = ref(0);
const keywordLoading = ref(false);
const keywordReady = ref(false);
const keywordError = ref('');
const keywordConflict = ref(false);
const originalKeywords = ref<ManagedKeyword[]>([]);
const chosenKeywords = ref<ManagedKeyword[]>([]);
const linkedKeywordSearch = ref('');
const linkedKeywordPage = ref(1);
const selectedLinkedKeywordIds = ref<string[]>([]);
const keywordPickerOpen = ref(false);
const keywordPickerTrigger = ref<{ $el: HTMLElement } | null>(null);
const pickedKeywords = ref<ManagedKeyword[]>([]);
const filteredLinkedKeywords = computed(() => {
  const search = linkedKeywordSearch.value.trim().toLocaleLowerCase();
  return chosenKeywords.value.filter(
    (keyword) =>
      !search ||
      [keyword.term, keyword.termZh, keyword.market].some((value) =>
        value?.toLocaleLowerCase().includes(search),
      ),
  );
});
const linkedKeywordSelection = computed(() => ({
  selectedRowKeys: selectedLinkedKeywordIds.value,
  preserveSelectedRowKeys: true,
  onChange: (keys: (string | number)[]) => {
    selectedLinkedKeywordIds.value = keys.map(String);
  },
  getCheckboxProps: () => ({ disabled: managing.value || !keywordReady.value }),
}));
const pickerKeywordSelection = computed(() => ({
  selectedRowKeys: pickedKeywords.value.map((keyword) => keyword.id),
  preserveSelectedRowKeys: true,
  onChange: (keys: (string | number)[], rows: ManagedKeyword[]) => {
    const selected = new Set(keys.map(String));
    const records = new Map(
      [...pickedKeywords.value, ...rows].map((keyword) => [
        keyword.id,
        keyword,
      ]),
    );
    pickedKeywords.value = [...records.values()].filter(
      (keyword) =>
        selected.has(keyword.id) && !chosenKeywordIds.value.has(keyword.id),
    );
  },
  getCheckboxProps: (keyword: ManagedKeyword) => ({
    disabled:
      managing.value ||
      !keywordReady.value ||
      keywordConflict.value ||
      chosenKeywordIds.value.has(keyword.id),
  }),
}));
let keywordRequest = 0;
const keywordReads = createReadRequestScope();
function cancelKeywordRead() {
  keywordRequest++;
  keywordReads.cancel();
  keywordLoading.value = false;
}
const addedKeywordIds = computed(() => {
  const original = new Set(originalKeywords.value.map((item) => item.id));
  return chosenKeywords.value
    .filter((item) => !original.has(item.id))
    .map((item) => item.id);
});
const removedKeywordIds = computed(() => {
  const chosen = new Set(chosenKeywords.value.map((item) => item.id));
  return originalKeywords.value
    .filter((item) => !chosen.has(item.id))
    .map((item) => item.id);
});
const chosenKeywordIds = computed(
  () => new Set(chosenKeywords.value.map((item) => item.id)),
);
const managementChanged = computed(
  () =>
    managementTarget.value.trim() !== managementBatch.value ||
    addedKeywordIds.value.length > 0 ||
    removedKeywordIds.value.length > 0,
);
const keywordColumns = [
  { title: '关键词', key: 'term', dataIndex: 'term' },
  { title: '市场', key: 'market', dataIndex: 'market', width: 72 },
  { title: '操作', key: 'action', width: 72 },
];
async function loadManagementKeywords(initial = false) {
  if (keywordConflict.value || !managementOpen.value) return;
  const signal = keywordReads.begin();
  const request = ++keywordRequest;
  const batch = managementBatch.value;
  const account = managementAccount.value;
  keywordLoading.value = true;
  keywordError.value = '';
  try {
    const result = await adminRequest<{
      rows: ManagedKeyword[];
      total: number;
      page: number;
      selectedKeywords?: ManagedKeyword[];
      revision: number;
    }>(
      'server_concept_task_keywords',
      {
        batch,
        search: keywordSearch.value,
        page: keywordPage.value,
        pageSize: keywordPageSize.value,
        includeSelected: initial,
      },
      30_000,
      signal,
    );
    if (
      request !== keywordRequest ||
      !managementOpen.value ||
      session.user?.id !== account
    )
      return;
    if (initial) {
      if (!Array.isArray(result.selectedKeywords))
        throw new Error('关键词关联名单读取失败，请重试');
      originalKeywords.value = result.selectedKeywords;
      chosenKeywords.value = [...result.selectedKeywords];
      managementRevision.value = result.revision;
      keywordReady.value = true;
    } else if (result.revision !== managementRevision.value) {
      keywordReady.value = false;
      keywordConflict.value = true;
      throw new Error('任务已发生变化，请关闭编辑后重新打开');
    }
    keywordRows.value = result.rows;
    keywordTotal.value = result.total;
    keywordPage.value = result.page;
  } catch (cause) {
    if (
      signal.aborted ||
      (cause instanceof Error && cause.name === 'AbortError')
    )
      return;
    if (
      request === keywordRequest &&
      managementOpen.value &&
      session.user?.id === account
    ) {
      keywordError.value =
        cause instanceof Error ? cause.message : '关键词读取失败，请重试';
    }
  } finally {
    if (request === keywordRequest) keywordLoading.value = false;
  }
}
function searchManagementKeywords() {
  if (!keywordPickerOpen.value) return;
  keywordPage.value = 1;
  void loadManagementKeywords(!keywordReady.value);
}
function changeKeywordPage(pagination: {
  current?: number;
  pageSize?: number;
}) {
  const size = pagination.pageSize || keywordPageSize.value;
  keywordPage.value =
    size === keywordPageSize.value ? pagination.current || 1 : 1;
  keywordPageSize.value = size;
  void loadManagementKeywords();
}
function openKeywordPicker() {
  if (managing.value || !keywordReady.value || keywordConflict.value) return;
  pickedKeywords.value = [];
  keywordSearch.value = '';
  keywordPage.value = 1;
  keywordRows.value = [];
  keywordPickerOpen.value = true;
  void loadManagementKeywords();
}
function restoreKeywordPickerFocus() {
  if (managementOpen.value) keywordPickerTrigger.value?.$el.focus();
}
function addPickedKeywords() {
  if (managing.value || !keywordReady.value || keywordConflict.value) return;
  chosenKeywords.value = [
    ...chosenKeywords.value,
    ...pickedKeywords.value.filter(
      (keyword) => !chosenKeywordIds.value.has(keyword.id),
    ),
  ];
  keywordPickerOpen.value = false;
  pickedKeywords.value = [];
}
function removeManagementKeyword(id: string) {
  if (managing.value || !keywordReady.value) return;
  chosenKeywords.value = chosenKeywords.value.filter((item) => item.id !== id);
  selectedLinkedKeywordIds.value = selectedLinkedKeywordIds.value.filter(
    (key) => key !== id,
  );
}
function removeSelectedKeywords() {
  if (managing.value || !keywordReady.value) return;
  const selected = new Set(selectedLinkedKeywordIds.value);
  chosenKeywords.value = chosenKeywords.value.filter(
    (item) => !selected.has(item.id),
  );
  selectedLinkedKeywordIds.value = [];
}
const selectedBatches = ref<string[]>([]);
const mergeError = ref('');
const mergeOpen = ref(false);
const mergeTarget = ref('');
const merging = ref(false);
const mergeOptions = computed(() =>
  remote.rows.value
    .filter((row) =>
      row.batch
        .toLocaleLowerCase()
        .includes(mergeTarget.value.toLocaleLowerCase()),
    )
    .map((row) => ({ value: row.batch })),
);
const selectedRevision = ref(0);
const mergeRequestId = ref('');
function openManagement(batch: string, mode: 'edit' | 'delete') {
  if (!canMerge.value || merging.value || managing.value) return;
  cancelKeywordRead();
  managementBatch.value = batch;
  managementTarget.value = batch;
  managementMode.value = mode;
  managementRevision.value = remote.snapshot.value?.batchRevision || 0;
  managementAccount.value = session.user?.id || '';
  managementError.value = '';
  keywordSearch.value = '';
  keywordPage.value = 1;
  keywordPageSize.value = 20;
  keywordRows.value = [];
  originalKeywords.value = [];
  chosenKeywords.value = [];
  linkedKeywordSearch.value = '';
  linkedKeywordPage.value = 1;
  selectedLinkedKeywordIds.value = [];
  keywordPickerOpen.value = false;
  pickedKeywords.value = [];
  keywordReady.value = false;
  keywordError.value = '';
  keywordConflict.value = false;
  managementOpen.value = true;
  if (mode === 'edit') void loadManagementKeywords(true);
}
async function manageTask() {
  if (
    !canMerge.value ||
    managing.value ||
    managementAccount.value !== session.user?.id
  )
    return;
  const batch = managementBatch.value;
  const target = managementTarget.value.trim();
  const editing = managementMode.value === 'edit';
  if (
    editing &&
    (!target ||
      !managementChanged.value ||
      !keywordReady.value ||
      keywordLoading.value)
  )
    return;
  const account = managementAccount.value;
  managing.value = true;
  managementError.value = '';
  try {
    const result = await adminRequest<{ batch: string; revision: number }>(
      editing ? 'server_concept_task_update' : 'server_concept_task_delete',
      {
        batch,
        ...(editing
          ? {
              target,
              addKeywordIds: addedKeywordIds.value,
              removeKeywordIds: removedKeywordIds.value,
            }
          : {}),
        expectedRevision: managementRevision.value,
      },
    );
    if (session.user?.id !== account) return;
    selectedBatches.value = [];
    managementOpen.value = false;
    if (!editing) {
      page.value = Math.min(
        page.value,
        Math.max(1, Math.ceil((remote.total.value - 1) / pageSize.value)),
      );
    }
    cloudWorkspace.taskRevision = `concept-task:${result.revision}:${Date.now()}`;
    await remote.reload(true);
    message.success(
      editing
        ? '概念任务及关联关键词已更新'
        : '任务已从看板移除，关联资料和采集任务保留',
    );
  } catch (cause) {
    if (session.user?.id === account) {
      managementError.value =
        cause instanceof Error ? cause.message : '任务操作失败，请重试';
      void remote.reload(true);
    }
  } finally {
    if (session.user?.id === account) managing.value = false;
  }
}
function selectBatches(keys: (number | string)[]) {
  if (keys.length > 50) {
    message.warning('每次最多合并50个批次');
    return;
  }
  selectedBatches.value = keys.map(String);
}
function openMerge() {
  mergeRequestId.value = crypto.randomUUID();
  mergeTarget.value = selectedBatches.value[0] || '';
  mergeError.value = '';
  selectedRevision.value = remote.snapshot.value?.batchRevision || 0;
  mergeOpen.value = true;
}
async function mergeBatches() {
  if (merging.value) return;
  merging.value = true;
  mergeError.value = '';
  try {
    const result = await adminRequest<{
      target: string;
      jobId: string;
      status: string;
    }>('server_collection_batches_merge', {
      batches: selectedBatches.value,
      target: mergeTarget.value,
      expectedRevision: selectedRevision.value,
      market: state.market,
      requestId: mergeRequestId.value,
    });
    selectedBatches.value = [];
    mergeOpen.value = false;
    cloudWorkspace.taskRevision = `batch-merge:${result.jobId}`;
    message.success(
      result.status === 'completed'
        ? `“${result.target}”合并任务已完成，请刷新看板查看汇总`
        : '合并任务已提交，可在“监控与任务”查看进度；关闭页面不影响执行',
    );
  } catch (error) {
    mergeError.value =
      error instanceof Error ? error.message : '合并失败，请重试';
  } finally {
    merging.value = false;
  }
}
const destinations: Record<string, string> = {
  keywords: '/research',
  ads: '/ads',
  sites: '/sites',
  products: '/products',
};
function destination(batch: string, key: string) {
  const kind = key.replace(/Today$|Week$/, '');
  return {
    path: destinations[kind]!,
    query: {
      conceptBatch: batch,
      market: state.market,
      ...(key.endsWith('Today')
        ? { conceptDay: remote.snapshot.value?.day }
        : {}),
      ...(key.endsWith('Week')
        ? { conceptWeek: remote.snapshot.value?.weekStart }
        : {}),
    },
  };
}
const preparing = computed(
  () =>
    !remote.error.value &&
    (!remote.snapshot.value ||
      (remote.snapshot.value.indexing === true &&
        remote.total.value === 0 &&
        !search.value.trim())),
);
const busy = computed(() => remote.loading.value || preparing.value);
watch([search, () => state.market], () => {
  page.value = 1;
  selectedBatches.value = [];
});
watch(managementOpen, (open) => {
  if (!open) {
    cancelKeywordRead();
    keywordPickerOpen.value = false;
    pickedKeywords.value = [];
  }
});
watch(keywordPickerOpen, (open) => {
  if (!open) {
    cancelKeywordRead();
    keywordRows.value = [];
  }
});
watch(
  keywordSearch,
  () => {
    if (!keywordPickerOpen.value || keywordConflict.value) return;
    keywordPage.value = 1;
    cancelKeywordRead();
    keywordReads.schedule(
      () => void loadManagementKeywords(!keywordReady.value),
    );
  },
  { flush: 'sync' },
);
onBeforeUnmount(cancelKeywordRead);
onDeactivated(() => {
  cancelKeywordRead();
  managementOpen.value = false;
});
watch(linkedKeywordSearch, () => {
  linkedKeywordPage.value = 1;
});
watch(
  () => filteredLinkedKeywords.value.length,
  (length) => {
    linkedKeywordPage.value = Math.min(
      linkedKeywordPage.value,
      Math.max(1, Math.ceil(length / 10)),
    );
  },
);
watch(
  () => cloudWorkspace.taskRevision,
  () => void remote.reload(true),
);
watch(
  () => session.user?.id,
  () => {
    managementOpen.value = false;
    managing.value = false;
    selectedBatches.value = [];
  },
);
onActivated(() => void remote.reload(true));
const fields = [
  { title: '任务名称', key: 'batch', width: 200, fixed: 'left' as const },
  { title: '市场', key: 'markets', width: 110 },
  { title: '关联关键词', key: 'keywords', width: 110 },
  { title: '今日新增关键词', key: 'keywordsToday', width: 135 },
  { title: '关联广告', key: 'ads', width: 100 },
  { title: '今日新增广告', key: 'adsToday', width: 125 },
  { title: '关联独立站', key: 'sites', width: 110 },
  { title: '今日新增独立站', key: 'sitesToday', width: 135 },
  { title: '关联商品', key: 'products', width: 100 },
  { title: '今日新增商品', key: 'productsToday', width: 125 },
  { title: '本周新增关键词', key: 'keywordsWeek', width: 135 },
  { title: '本周新增广告', key: 'adsWeek', width: 125 },
  { title: '本周新增独立站', key: 'sitesWeek', width: 135 },
  { title: '本周新增商品', key: 'productsWeek', width: 125 },
  { title: '采集时间（北京时间）', key: 'collectedAt', width: 180 },
];
const columns = computed(() => {
  const result = fields.map((field) => ({
    ...field,
    dataIndex: field.key,
    sorter: true,
    sortDirections: ['descend', 'ascend'] as ('ascend' | 'descend')[],
    sortOrder: sort.value === field.key ? order.value : null,
  }));
  return canMerge.value
    ? [
        result[0]!,
        {
          title: '操作',
          key: 'actions',
          dataIndex: 'actions',
          width: 112,
          fixed: wideTable.value ? ('left' as const) : undefined,
          sorter: false,
          sortDirections: [] as ('ascend' | 'descend')[],
          sortOrder: null,
        },
        ...result.slice(1),
      ]
    : result;
});
function change(
  pagination: { current?: number; pageSize?: number },
  _filters: unknown,
  sorter: any,
) {
  const selected = Array.isArray(sorter) ? sorter[0] : sorter;
  const nextSort = selected?.order ? String(selected.columnKey) : 'collectedAt';
  const nextOrder = selected?.order || 'descend';
  const changed =
    nextSort !== sort.value ||
    nextOrder !== order.value ||
    pageSize.value !== pagination.pageSize;
  sort.value = nextSort;
  order.value = nextOrder;
  page.value = changed ? 1 : pagination.current || 1;
  pageSize.value = pagination.pageSize || 20;
}
</script>

<template>
  <section
    class="hci-panel concept-monitor"
    aria-labelledby="concept-monitor-title"
    :aria-busy="busy"
  >
    <div class="hci-panel-head concept-monitor-head">
      <div>
        <h2 id="concept-monitor-title">概念监控看板</h2>
        <p>按任务名称汇总关联数据 · 每日北京时间 09:00 更新</p>
      </div>
      <div class="concept-monitor-tools">
        <Button
          v-if="canMerge"
          :disabled="selectedBatches.length < 2 || merging || managing"
          @click="openMerge"
          >合并任务<span v-if="selectedBatches.length"
            >（{{ selectedBatches.length }}）</span
          ></Button
        >
        <Input
          v-model:value="search"
          aria-label="搜索任务名称"
          placeholder="搜索任务名称"
          allow-clear
        />
        <Button :loading="remote.loading.value" @click="remote.reload(true)">
          刷新
        </Button>
      </div>
    </div>
    <Alert
      v-if="remote.error.value"
      type="error"
      :message="remote.error.value"
      show-icon
    />
    <p v-if="remote.snapshot.value" class="hci-subtle concept-monitor-note">
      汇总更新于 <CollectionTime :at="remote.snapshot.value.generatedAt" /> ·
      今日新增统计日期：{{ remote.snapshot.value.day }}（北京时间）
      <span v-if="remote.snapshot.value.weekStart"
        >· 本周：{{ remote.snapshot.value.weekStart }} ～
        {{ remote.snapshot.value.weekEnd }}</span
      >
      <span v-if="remote.snapshot.value.indexing">
        · 后台数据更新中，汇总每 5 分钟自动补充
      </span>
    </p>
    <Table
      row-key="batch"
      size="small"
      :columns="columns"
      :data-source="remote.rows.value"
      :row-selection="
        canMerge
          ? {
              selectedRowKeys: selectedBatches,
              preserveSelectedRowKeys: true,
              onChange: selectBatches,
              getCheckboxProps: () => ({ disabled: merging || managing }),
            }
          : undefined
      "
      :loading="remote.loading.value"
      :scroll="{ x: canMerge ? 2162 : 2050 }"
      :pagination="{
        total: remote.total.value,
        current: remote.pagination.value.page,
        pageSize,
        showSizeChanger: true,
        pageSizeOptions: ['10', '20', '50', '100'],
        showTotal: (total: number) => `共 ${total} 个任务`,
      }"
      @change="change"
    >
      <template #emptyText>
        <div class="concept-monitor-empty" role="status" aria-live="polite">
          <Spin v-if="preparing && !remote.loading.value" size="small" />
          <span>{{
            remote.snapshot.value
              ? remote.snapshot.value.indexing && !search.trim()
                ? '后台数据更新中，汇总信息将自动补充。'
                : '暂无符合条件的任务'
              : remote.error.value
                ? '批次汇总读取失败，请点击刷新重试'
                : '正在生成汇总信息，完成后自动显示。'
          }}</span>
        </div>
      </template>
      <template #bodyCell="{ column, record }">
        <Tooltip v-if="column.key === 'batch'" :title="record.batch">
          <span class="concept-batch">{{ record.batch }}</span>
        </Tooltip>
        <div v-else-if="column.key === 'actions'" class="concept-task-actions">
          <Button
            type="link"
            size="small"
            :disabled="merging || managing"
            :aria-label="`编辑任务${record.batch}`"
            @click="openManagement(record.batch, 'edit')"
            >编辑</Button
          >
          <Button
            type="link"
            size="small"
            danger
            :disabled="merging || managing"
            :aria-label="`删除任务${record.batch}`"
            @click="openManagement(record.batch, 'delete')"
            >删除</Button
          >
        </div>
        <span v-else-if="column.key === 'markets'">{{
          record.markets.join(' / ') || '—'
        }}</span>
        <CollectionTime
          v-else-if="column.key === 'collectedAt'"
          :at="record.collectedAt"
        />
        <RouterLink
          v-else-if="record[String(column.key)] !== undefined"
          :to="destination(record.batch, String(column.key))"
          class="concept-count"
          :class="{
            'concept-new':
              /Today$|Week$/.test(String(column.key)) &&
              record[String(column.key)] > 0,
          }"
          :aria-label="`${record.batch} · ${column.title} ${record[String(column.key)]}，查看列表`"
          >{{ record[String(column.key)] }}</RouterLink
        >
        <span v-else>—</span>
      </template>
    </Table>
    <Modal
      v-model:open="managementOpen"
      :title="managementMode === 'edit' ? '编辑任务' : '删除看板任务'"
      :width="managementMode === 'edit' ? 760 : 520"
      :ok-text="managementMode === 'edit' ? '保存' : '确认删除'"
      cancel-text="取消"
      :ok-button-props="{
        danger: managementMode === 'delete',
        disabled:
          !canMerge ||
          (managementMode === 'edit' &&
            (!managementTarget.trim() ||
              !managementChanged ||
              !keywordReady ||
              keywordLoading)),
      }"
      :confirm-loading="managing"
      :cancel-button-props="{ disabled: managing }"
      :closable="!managing"
      :keyboard="!managing"
      :mask-closable="false"
      @ok="manageTask"
    >
      <template v-if="managementMode === 'edit'">
        <label for="concept-task-name">任务名称</label>
        <Input
          id="concept-task-name"
          v-model:value="managementTarget"
          :maxlength="100"
          :disabled="managing"
          style="margin: 8px 0 16px"
          @press-enter="manageTask"
        />
        <p class="hci-subtle">
          所有市场的同名任务一起更新。若需与已有任务合并，请使用“合并任务”。
        </p>
        <section
          class="concept-keyword-editor"
          aria-label="编辑关联关键词"
          :aria-busy="keywordLoading"
        >
          <div class="concept-keyword-heading">
            <h3>已关联关键词（{{ chosenKeywords.length }}）</h3>
            <span class="hci-subtle" role="status"
              >待添加 {{ addedKeywordIds.length }} · 待移除
              {{ removedKeywordIds.length }}</span
            >
          </div>
          <p class="hci-subtle">
            移除仅取消本概念的关联，关键词库中的记录保留；点击保存后生效。
          </p>
          <div class="concept-keyword-toolbar">
            <Input
              v-model:value="linkedKeywordSearch"
              aria-label="筛选已关联关键词"
              placeholder="筛选关键词、中文名称或市场"
              allow-clear
              :disabled="managing || !keywordReady"
            />
            <Button
              ref="keywordPickerTrigger"
              :disabled="managing || !keywordReady || keywordConflict"
              @click="openKeywordPicker"
              >添加关键词</Button
            >
            <Button
              danger
              :disabled="
                managing || !keywordReady || !selectedLinkedKeywordIds.length
              "
              @click="removeSelectedKeywords"
              >批量移除（{{ selectedLinkedKeywordIds.length }}）</Button
            >
          </div>
          <p class="hci-subtle" role="status">
            筛选结果 {{ filteredLinkedKeywords.length }} 个 · 已选
            {{ selectedLinkedKeywordIds.length }} 个（保留跨页及筛选前的选择）
          </p>
          <Table
            row-key="id"
            size="small"
            :columns="keywordColumns"
            :data-source="filteredLinkedKeywords"
            :row-selection="linkedKeywordSelection"
            :loading="keywordLoading && !keywordReady"
            :pagination="{
              current: linkedKeywordPage,
              pageSize: 10,
              showSizeChanger: false,
              hideOnSinglePage: true,
            }"
            :scroll="{ y: 200 }"
            @change="
              (pagination) => (linkedKeywordPage = pagination.current || 1)
            "
          >
            <template #bodyCell="{ column, record }">
              <div v-if="column.key === 'term'" class="concept-keyword-name">
                <span>{{ record.term }}</span
                ><small v-if="record.termZh" class="hci-subtle">{{
                  record.termZh
                }}</small>
              </div>
              <Button
                v-else-if="column.key === 'action'"
                type="link"
                size="small"
                danger
                :disabled="managing || !keywordReady"
                :aria-label="`移除关联关键词${record.term}`"
                @click="removeManagementKeyword(record.id)"
                >移除</Button
              >
            </template>
          </Table>
          <Alert
            v-if="keywordError"
            type="error"
            show-icon
            :message="keywordError"
            style="margin: 12px 0"
          >
            <template v-if="!keywordConflict" #action
              ><Button
                size="small"
                :disabled="keywordLoading"
                @click="loadManagementKeywords(!keywordReady)"
                >重试</Button
              ></template
            >
          </Alert>
        </section>
      </template>
      <template v-else>
        <p class="concept-merge-names">
          确认从看板移除“{{ managementBatch }}”？
        </p>
        <Alert
          type="warning"
          show-icon
          message="所有市场的同名任务会一起移除。关联关键词、广告、独立站、商品和采集历史保留；正在执行或排队的采集任务继续运行。"
        />
      </template>
      <Alert
        v-if="managementError"
        type="error"
        show-icon
        :message="managementError"
        style="margin-top: 12px"
      />
    </Modal>
    <Modal
      v-model:open="keywordPickerOpen"
      title="添加关键词"
      :width="760"
      :ok-text="`添加所选（${pickedKeywords.length}）`"
      cancel-text="取消"
      :ok-button-props="{
        disabled:
          !pickedKeywords.length ||
          !keywordReady ||
          keywordLoading ||
          keywordConflict,
      }"
      :mask-closable="false"
      :after-close="restoreKeywordPickerFocus"
      @ok="addPickedKeywords"
      @cancel="pickedKeywords = []"
    >
      <Input.Search
        v-model:value="keywordSearch"
        aria-label="搜索关键词库"
        placeholder="搜索关键词或中文名称"
        allow-clear
        :loading="keywordLoading"
        :disabled="keywordConflict"
        @search="searchManagementKeywords"
      />
      <p class="hci-subtle" role="status" style="margin: 12px 0">
        已选
        {{ pickedKeywords.length }}
        个，可跨页选择；添加后点击编辑任务的“保存”生效。
      </p>
      <Alert
        v-if="keywordError"
        type="error"
        show-icon
        :message="keywordError"
        style="margin: 12px 0"
      >
        <template v-if="!keywordConflict" #action>
          <Button
            size="small"
            :disabled="keywordLoading"
            @click="loadManagementKeywords()"
            >重试</Button
          >
        </template>
      </Alert>
      <Table
        class="concept-keyword-picker-table"
        row-key="id"
        size="small"
        :columns="keywordColumns.slice(0, 2)"
        :data-source="keywordRows"
        :row-selection="pickerKeywordSelection"
        :loading="keywordLoading"
        :pagination="{
          current: keywordPage,
          pageSize: keywordPageSize,
          total: keywordTotal,
          showSizeChanger: true,
          pageSizeOptions: ['20', '50', '100'],
          hideOnSinglePage: false,
          showLessItems: true,
          showTotal: (total: number) => `共 ${total} 个关键词`,
        }"
        :scroll="{ y: 320 }"
        @change="changeKeywordPage"
      >
        <template #bodyCell="{ column, record }">
          <div v-if="column.key === 'term'" class="concept-keyword-name">
            <span
              >{{ record.term
              }}<small v-if="chosenKeywordIds.has(record.id)" class="hci-subtle"
                >（已关联）</small
              ></span
            >
            <small v-if="record.termZh" class="hci-subtle">{{
              record.termZh
            }}</small>
          </div>
        </template>
      </Table>
    </Modal>
    <Modal
      v-model:open="mergeOpen"
      title="合并任务"
      ok-text="提交后台合并"
      :ok-button-props="{
        disabled: !mergeTarget.trim() || selectedBatches.length < 2,
      }"
      :confirm-loading="merging"
      :cancel-button-props="{ disabled: merging }"
      :closable="!merging"
      :keyboard="!merging"
      :mask-closable="false"
      @ok="mergeBatches"
    >
      <p>将以下 {{ selectedBatches.length }} 个任务统一合并到目标任务：</p>
      <p class="hci-subtle">
        提交后在后台执行，可关闭此页面，在“监控与任务”查看进度。
      </p>
      <p class="concept-merge-names">{{ selectedBatches.join('、') }}</p>
      <label for="concept-merge-target"
        >目标任务名称（选择已有名称或输入新名称）</label
      >
      <AutoComplete
        id="concept-merge-target"
        v-model:value="mergeTarget"
        :options="mergeOptions"
        :maxlength="100"
        :disabled="merging"
        style="width: 100%; margin: 8px 0 16px"
        aria-label="目标任务名称"
      />
      <Alert
        type="warning"
        show-icon
        message="所有市场的同名任务会一起合并。关联数据保留并去重，关键词和广告统一使用目标任务；原始采集历史保留。此操作不会重新采集数据。"
      />
      <Alert
        v-if="mergeError"
        type="error"
        show-icon
        :message="mergeError"
        style="margin-top: 12px"
      />
    </Modal>
  </section>
</template>

<style scoped>
.concept-monitor {
  min-width: 0;
  margin-bottom: 20px;
}
.concept-monitor-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 480px;
  max-width: 100%;
}
.concept-monitor .concept-monitor-tools > :deep(.ant-btn) {
  flex: 0 0 auto;
  height: 32px;
}
.concept-monitor .concept-monitor-tools > :deep(.ant-input-affix-wrapper) {
  flex: 1 1 180px;
  min-width: 0;
  height: 32px;
  min-height: 32px;
  padding: 4px 11px;
}
.concept-monitor-tools :deep(.ant-input-affix-wrapper > .ant-input) {
  height: auto;
  min-height: 0;
  padding: 0;
  line-height: 22px;
}
.concept-task-actions {
  display: flex;
  gap: 4px;
  white-space: nowrap;
}
.concept-task-actions :deep(.ant-btn) {
  padding-inline: 2px;
}
.concept-monitor-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin-bottom: 12px;
}
.concept-monitor-empty {
  display: flex;
  min-height: 64px;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.concept-batch {
  display: block;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.concept-count.concept-new {
  color: var(--hci-green, #176b54);
  font-weight: 600;
}
.concept-count {
  color: var(--hci-blue, #1677ff);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.concept-count:hover {
  text-decoration-thickness: 2px;
}
.concept-count:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 3px;
}
.concept-merge-names {
  overflow-wrap: anywhere;
  margin: 12px 0;
}
.concept-keyword-editor {
  margin-top: 20px;
}
.concept-keyword-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.concept-keyword-editor h3 {
  margin: 12px 0 8px;
  font-weight: 600;
}
.concept-keyword-name {
  display: flex;
  flex-direction: column;
  overflow-wrap: anywhere;
}
.concept-keyword-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 12px 0;
}
.concept-keyword-toolbar > .ant-input-affix-wrapper {
  flex: 1 1 240px;
  min-width: 0;
}
@media (max-width: 640px) {
  .concept-keyword-picker-table :deep(.ant-pagination) {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    row-gap: 8px;
  }
  .concept-keyword-picker-table :deep(.ant-pagination-total-text) {
    flex: 1 0 100%;
    margin-right: 0;
  }
  .concept-keyword-picker-table :deep(.ant-pagination-options) {
    display: inline-flex;
    margin-left: 0;
  }
  .concept-monitor-head {
    align-items: stretch;
    flex-direction: column;
    gap: 12px;
  }
  .concept-monitor-tools {
    width: 100%;
  }
}
</style>
