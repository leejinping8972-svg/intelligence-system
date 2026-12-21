<script setup lang="ts">
import type { Keyword, Market } from './data';
import type { KeywordViewFilters } from './keyword-views';
import type { Lead } from './selection/leads';

import { computed, nextTick, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useMediaQuery } from '@vueuse/core';
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Select,
  Spin,
  Table,
  Tag,
  Tooltip,
} from 'ant-design-vue';

import { matchesCollectionRange } from '../../../../../server/collection-time.mjs';
import { CONCEPT_SEED_OUTPUT_SPEC } from '../../../../../server/concept-seed-prompt.mjs';
import {
  cloudWorkspace,
  loadWorkspaceDetail,
  saveKeywordReviews,
  syncCloudWorkspace,
} from './cloud-workspace';
import { researchSourceTags } from './competitor-monitor';
import CollectionEstimate from './components/CollectionEstimate.vue';
import CollectionTimeFilter from './components/CollectionTimeFilter.vue';
import CompactTags from './components/CompactTags.vue';
import ConceptBatchFilter from './components/ConceptBatchFilter.vue';
import CoreListControls from './components/CoreListControls.vue';
import CoreMetricsPanel from './components/CoreMetricsPanel.vue';
import EvidenceMetric from './components/EvidenceMetric.vue';
import KeywordNamesDialog from './components/KeywordNamesDialog.vue';
import KeywordRelatedQueries from './components/KeywordRelatedQueries.vue';
import KeywordScorePopover from './components/KeywordScorePopover.vue';
import KeywordTrendComparison from './components/KeywordTrendComparison.vue';
import KeywordTrendDialog from './components/KeywordTrendDialog.vue';
import KeywordTrendsControl from './components/KeywordTrendsControl.vue';
import PageHeader from './components/PageHeader.vue';
import ProductKeywordEvidence from './components/ProductKeywordEvidence.vue';
import PublicContentLauncher from './components/PublicContentLauncher.vue';
import SavedKeywordViews from './components/SavedKeywordViews.vue';
import ScoreRangeFilter from './components/ScoreRangeFilter.vue';
import SemrushHotwordsSidebar from './components/SemrushHotwordsSidebar.vue';
import SemrushKeywordMetrics from './components/SemrushKeywordMetrics.vue';
import SocialTrendCell from './components/SocialTrendCell.vue';
import WorkspaceReadStatus from './components/WorkspaceReadStatus.vue';
import { useConceptBatchFilter } from './concept-batch-filter';
import { parseConceptSeeds, useConceptSeedMatching } from './concept-seed-matching';
import { useConceptSeedSuggestions } from './concept-seed-suggestions';
import {
  audit,
  categories,
  exportCsv,
  filteredKeywords,
  marketName,
  markets,
  state,
} from './data';
import { keywordAssociationColumns } from './keyword-association-columns';
import { keywordCollectionExport, keywordFirstCollectionLabel } from './keyword-collection-time';
import { dedupeKeywords, keywordIdentity } from './keyword-identity';
import { keywordJob, startKeywordJob, stopKeywordJob } from './keyword-jobs';
import { keywordChineseName } from './keyword-names';
import {
  assessKeyword,
  KEYWORD_MODEL_VERSION,
  KEYWORD_MODEL_WEIGHTS,
} from './keyword-scoring';
import {
  rememberSelection,
  requireCompleteSelection,
  resolveSelection,
} from './keyword-selection';
import { useListFilterMemory } from './list-filter-memory';
import { emptyScoreFilter, matchesScore } from './resource-list';
import { collectionTimeLabel } from './resource-metadata';
import { request as selectionRequest } from './selection/client';
import ConceptConfirmation from './selection/ConceptConfirmation.vue';
import ConceptSteps from './selection/ConceptSteps.vue';
import { num } from './selection/demand';
import ValidationDialog from './selection/ValidationDialog.vue';
import { semrushKeywordExport } from './semrush-keyword-metrics';
import { adminRequest, serverMode } from './session';
import { keywordSourceStatus } from './site-discovery';
import { useCoreList } from './use-core-list';
import { useWorkspaceList } from './workspace-queries';

const listMemory = useListFilterMemory('research');

const core = useCoreList('keywords');
const { period: corePeriod } = core;
listMemory.bind('period', corePeriod);
const route = useRoute();
const router = useRouter();
const open = ref(false);
const researchStep = ref<1 | 2>(1);
const expandConcept = ref(true);
const saveMarket = ref<Market>('US');
let pendingSave: { key:string; id:string } | undefined;
const modelOpen = ref(false);
const validation = ref<Lead>();
function verifyKeyword(record: Keyword) {
  validation.value = {
    type: 'ingredient',
    id: `keyword:${record.id}`,
    keywordId: record.id,
    market: record.market,
    title: record.term,
    source: ['关键词研究', record.batch, record.term].filter(Boolean).join(' · '),
    seeds: [record.term],
    scope: record.term,
    name: (record.termZh || record.term).slice(0, 100),
  };
}
const supplementSubmitting = ref(false);
const supplementOpen = ref(false);
const semrushRefreshMetrics = ref(false);
const researchError = ref('');
const checkingSource = ref(false);
const researchSubmitting = ref(false);
const taskMode = ref<'existing' | 'new'>('new');
const selectedConceptTask = ref<string>();
const conceptTasks = ref<Array<{ batch: string; markets: string[] }>>([]);
const loadingConceptTasks = ref(false);
const conceptTasksError = ref('');
let conceptTasksRevision = 0;
const taskName = computed(() => taskMode.value === 'existing' ? selectedConceptTask.value || '' : form.batch);
const conceptTaskOptions = computed(() => conceptTasks.value.map((task) => ({ value: task.batch, label: task.batch })));
const seedMatching = useConceptSeedMatching(async (keywords) => {
  if (serverMode) return adminRequest<{ keywords: string[]; existingKeywords: string[] }>('server_concept_seed_match', { keywords });
  const saved = new Set(state.keywords.map((record) => keywordIdentity(record.term)));
  return { keywords: keywords.filter((term) => !saved.has(keywordIdentity(term))), existingKeywords: keywords.filter((term) => saved.has(keywordIdentity(term))) };
});
const { busy: matchingSeeds, error: seedMatchError, existingKeywords: existingSeeds, filter: filterSeeds } = seedMatching;
const seedSuggestions = useConceptSeedSuggestions(async (input) => {
  if (!serverMode) return { configured: false };
  return adminRequest<{ configured?: boolean; keywords?: string[]; message?: string }>(
    'server_concept_seed_suggest', input, 6500,
  );
});
const { busy: suggestingSeeds, notice: seedNotice, noticeType: seedNoticeType, needsConfiguration: seedNeedsConfiguration } = seedSuggestions;
const conceptSeedConfigUrl = router.resolve({ path: '/ai-config', hash: '#concept-seed-provider' }).href;
const reviewSaving = ref(false);
const collectedRange = listMemory.field<string[]>('collectedRange', []);
const search = listMemory.field('search', '');
const batchFilter = listMemory.field('batchFilter', '');
const category = listMemory.field('category', 'ALL');
const rating = listMemory.field('rating', 'ALL');
const ratingStatus = listMemory.field('ratingStatus', 'ALL');
const scoreFilter = listMemory.field('scoreFilter', emptyScoreFilter());
const tagFilter = listMemory.field<string[]>('tagFilter', []);
const timeRange = listMemory.field('timeRange', 'ALL');
const favoritesOnly = listMemory.field('favoritesOnly', false);
const selectedIds = ref<string[]>([]);
const selectionSnapshots = ref<ReturnType<typeof rememberSelection>>(new Map());
function clearSelection() {
  selectedIds.value = [];
  selectionSnapshots.value = new Map();
}
const detailId = ref('');
const detailLoading = ref(false);
const detailError = ref('');
let detailSequence = 0;
function closeDetail() {
  detailSequence += 1;
  detailId.value = '';
  detailLoading.value = false;
  detailError.value = '';
}
watch(
  () => state.market,
  () => {
    closeDetail();
    validation.value = undefined;
    tagFilter.value = [];
  },
);
const pageSize = listMemory.field('pageSize', 10);
const currentPage = listMemory.field('currentPage', 1);
const concept=useConceptBatchFilter('/research');
const remote = useWorkspaceList<Keyword>(
  'keywords',
  computed(() => ({
    ...concept.query.value, market: state.market,
    search: search.value,
    keywordId: route.query.keywordId,
    batch: batchFilter.value,
    category: category.value,
    rating: rating.value,
    ratingStatus: ratingStatus.value,
    score: scoreFilter.value,
    tags: tagFilter.value,
    collectedFrom: collectedRange.value[0], collectedTo: collectedRange.value[1],
    timeRange: timeRange.value,
    favorite: favoritesOnly.value,
  })),
  currentPage,
  pageSize,
);
remote.sort.value = 'score';
listMemory.bind('sort', remote.sort);
listMemory.bind('order', remote.order);
const viewFilters = computed<KeywordViewFilters>(() => ({
  collectedFrom: collectedRange.value[0], collectedTo: collectedRange.value[1],
  market: state.market,
  search: search.value,
  batch: batchFilter.value,
  category: category.value,
  rating: rating.value,
  ratingStatus: ratingStatus.value,
  score: scoreFilter.value,
  tags: tagFilter.value,
  timeRange: timeRange.value,
  favorite: favoritesOnly.value,
  sort: remote.sort.value,
  order: remote.order.value,
  pageSize: pageSize.value,
  period: corePeriod.value,
}));
async function applyView(filters: KeywordViewFilters) {
  state.market = filters.market as typeof state.market;
  await nextTick();
  search.value = filters.search;
  batchFilter.value = filters.batch || '';
  category.value = filters.category;
  rating.value = filters.rating;
  ratingStatus.value = filters.ratingStatus;
  scoreFilter.value = { ...filters.score };
  tagFilter.value = [...filters.tags];
  timeRange.value = filters.timeRange;
  collectedRange.value = filters.collectedFrom && filters.collectedTo ? [filters.collectedFrom, filters.collectedTo] : [];
  favoritesOnly.value = filters.favorite;
  remote.sort.value = filters.sort;
  remote.order.value = filters.order;
  pageSize.value = filters.pageSize;
  corePeriod.value = filters.period;
  currentPage.value = 1;
  clearSelection();
}
const evidenceStatusLabels = {
  available: '已有依据', missing: '待补充', stale: '已过期',
  unavailable: '未返回有效数据', failed: '采集失败', pending: '采集中', mismatch: '范围不匹配',
};
const gradeColors: Record<string, string> = {
  A: 'green',
  B: 'blue',
  C: 'gold',
  D: 'default',
};
const form = reactive({
  seeds: '',
  batch: '',
  directionDescription: '',
  markets: (state.market === 'ALL' ? ['US'] : [state.market]) as Market[],
  sources: ['google_autocomplete', 'amazon_autocomplete', 'semrush'],
  depth: 1,
});
watch(expandConcept, (expand) => {
  if (!expand && form.markets.length === 1 && form.markets[0]) saveMarket.value = form.markets[0];
  if (expand && form.markets.length === 1) form.markets = [saveMarket.value];
});
const automaticSorftimeCalls = computed(() => {
  const seedCount = new Set(
    form.seeds
      .split(/[\n,，]/)
      .map((seed) => seed.normalize('NFKC').replaceAll(/\s+/g, ' ').trim())
      .filter(Boolean),
  ).size;
  const supported =
    seedCount *
    form.markets.filter((market) => market === 'US' || market === 'MX').length;
  if (!supported) return 0;
  // Unlimited expansion: estimate one Sorftime call per supported seed×market,
  // plus follow-up depth-2 calls bounded by the same combinations.
  return form.depth === 2 ? supported * 2 : supported;
});
watch(
  () => route.query.new,
  (value) => {
    if (value === '1') open.value = true;
  },
  { immediate: true },
);
watch(open, (value) => {
  seedSuggestions.reset();
  seedMatching.reset();
  conceptTasksRevision += 1;
  loadingConceptTasks.value = false;
  if (value) {
    researchStep.value = 1;
    const extend = typeof route.query.extend === 'string' && route.query.extend.trim();
    taskMode.value = extend ? 'existing' : 'new';
    selectedConceptTask.value = extend || undefined;
    conceptTasks.value = [];
    form.seeds = '';
    expandConcept.value = true;
    saveMarket.value = state.market === 'ALL' ? 'US' : state.market;
    form.sources = saveMarket.value === 'VN' ? ['google_autocomplete'] : ['google_autocomplete', 'amazon_autocomplete'];
    form.depth = 1;
    form.batch = '';
    form.directionDescription = '';
    form.markets = state.market === 'ALL' ? ['US'] : [state.market];
    researchError.value = '';
    void loadConceptTasks();
  } else if (route.query.new) {
    void router.replace({ query: { ...route.query, new: undefined, extend: undefined } });
  }
}, { immediate: true });
async function loadConceptTasks() {
  const ticket = ++conceptTasksRevision;
  loadingConceptTasks.value = true;
  conceptTasksError.value = '';
  try {
    const result = serverMode
      ? await adminRequest<{ tasks: Array<{ batch: string; markets: string[] }> }>('server_concept_tasks_list', {})
      : { tasks: [...new Set(state.keywords.map((record) => record.batch).filter((batch): batch is string => Boolean(batch)))].map((batch) => ({ batch, markets: [] })) };
    if (ticket === conceptTasksRevision && open.value) conceptTasks.value = result.tasks;
  } catch (error) {
    if (ticket === conceptTasksRevision && open.value) {
      conceptTasks.value = [];
      conceptTasksError.value = error instanceof Error ? error.message : '概念任务加载失败，请重试。';
    }
  } finally {
    if (ticket === conceptTasksRevision) loadingConceptTasks.value = false;
  }
}
const allRows = computed(() =>
  dedupeKeywords(filteredKeywords.value).map((record) => {
    const assessment = assessKeyword(record);
    return {
      ...record,
      assessment: {
        ...assessment,
        tags: [
          ...new Set([
            ...assessment.tags,
            ...researchSourceTags(record.source),
          ]),
        ],
      },
    };
  }),
);
const tagOptions = computed(() =>
  (serverMode
    ? remote.facets.value.tag || []
    : [...new Set(allRows.value.flatMap((record) => record.assessment.tags))]
  )
    .toSorted()
    .map((value) => ({ label: value, value })),
);
const localRows = computed(() =>
  allRows.value.filter((record) => {
    const collectedAt = record.collectedAt;
    const age = collectedAt
      ? (Date.now() - Date.parse(collectedAt)) / 86_400_000
      : Infinity;
    return (
      `${record.term} ${keywordChineseName(record)} ${record.seedTerm || ''} ${record.batch || ''} ${record.assessment.tags.join(
        ' ',
      )}`
        .toLocaleLowerCase()
        .includes(search.value.toLocaleLowerCase()) &&
      matchesCollectionRange('keywords', record, collectedRange.value[0], collectedRange.value[1]) &&
      matchesScore(record.assessment.score, scoreFilter.value) &&
      (category.value === 'ALL' || record.category === category.value) &&
      (rating.value === 'ALL' ||
        (rating.value === 'PRIORITY' && ['A', 'B'].includes(record.assessment.grade || '')) ||
        (rating.value === 'UNRATED'
          ? !record.assessment.grade
          : record.assessment.grade === rating.value)) &&
      (ratingStatus.value === 'ALL' ||
        record.assessment.status === ratingStatus.value) &&
      (tagFilter.value.length === 0 ||
        tagFilter.value.some((tag) => record.assessment.tags.includes(tag))) &&
      (timeRange.value === 'ALL' ||
        (age >= 0 && age <= Number(timeRange.value))) &&
      (!favoritesOnly.value || record.favorite) &&
      (!route.query.keywordId || record.id === String(route.query.keywordId)) &&
      (!batchFilter.value ||
        (record.batch || '')
          .toLocaleLowerCase()
          .includes(batchFilter.value.toLocaleLowerCase()))
    );
  }),
);
const rows = computed(() =>
  serverMode
    ? dedupeKeywords(remote.rows.value).map((record) => ({
        ...record,
        assessment: assessKeyword(record),
      }))
    : localRows.value,
);
function chineseText(term?: string, saved?: string) {
  if (!term) return '';
  return (
    saved?.trim() ||
    keywordChineseName({ term, termZh: '' }) ||
    term
  );
}
const selection = computed(() =>
  resolveSelection(selectedIds.value, selectionSnapshots.value, state.keywords),
);
const selected = computed(() => selection.value.records);
async function selectFiltered() {
  let records: Keyword[];
  try {
    records = serverMode
      ? await remote.selectAll()
      : rows.value.filter((r) => r.dataNature !== 'demo');
  } catch (error) {
    message.error((error as Error).message);
    return;
  }
  selectedIds.value = records.map((r) => r.id);
  selectionSnapshots.value = rememberSelection(selectedIds.value, records);
}
const detail = computed(() =>
  state.keywords.find((record) => record.id === detailId.value),
);
const assessment = computed(() =>
  detail.value ? assessKeyword(detail.value) : undefined,
);
const summary = computed(() =>
  serverMode
    ? remote.marketSummary.value || {
        total: null,
        priority: null,
        pending: null,
        selected: null,
      }
    : {
        total: allRows.value.length,
        priority: allRows.value.filter((record) =>
          ['A', 'B'].includes(record.assessment.grade || ''),
        ).length,
        pending: allRows.value.filter((record) => !record.assessment.grade)
          .length,
        selected: allRows.value.filter(
          (record) => record.reviewStatus === 'selected',
        ).length,
      },
);
watch(
  [
    search,
    batchFilter,
    category,
    rating,
    ratingStatus,
    scoreFilter,
    tagFilter,
    timeRange,
    favoritesOnly,
    () => state.market,
  ],
  () => {
    currentPage.value = 1;
    clearSelection();
  },
);
let selectingAllRows = false;
const rowSelection = computed(() => ({
  onSelectAll: (checked: boolean) => {
    selectingAllRows = true;
    if (checked) selectFiltered();
    else clearSelection();
    queueMicrotask(() => {
      selectingAllRows = false;
    });
  },
  preserveSelectedRowKeys: true,
  selectedRowKeys: selection.value.tableKeys,
  onChange: (keys: (number | string)[], records: Keyword[]) => {
    if (selectingAllRows) return;
    selectedIds.value = keys.map(String);
    selectionSnapshots.value = rememberSelection(
      selectedIds.value,
      [...state.keywords, ...records.filter(Boolean)],
      selectionSnapshots.value,
    );
  },
  getCheckboxProps: (record: Keyword) => ({
    disabled: supplementSubmitting.value || reviewSaving.value || record.dataNature === 'demo',
  }),
}));
const pagination = computed(() => ({
  total: serverMode ? remote.total.value : rows.value.length,
  current: currentPage.value,
  pageSize: pageSize.value,
  pageSizeOptions: ['10', '20', '50', '100'],
  showSizeChanger: true,
  showTotal: (total: number) => `共 ${total} 条`,
  onChange: (page: number, size: number) => {
    currentPage.value = page;
    pageSize.value = size;
  },
}));
const columns = [
  { title: '关键词 / 种子词', key: 'term', width: 220, fixed: 'left' as const },
  { title: '任务名称', key: 'batch', width: 105 },
  { title: '市场 / 品类', key: 'market', width: 88 },
  { title: '研究评级', key: 'grade', width: 76 },
  {
    title: '研究评分',
    key: 'score',
    width: 78,
    sortDirections: ['descend', 'ascend'] as ('ascend' | 'descend')[],
    sorter: serverMode
      ? true
      : (a: Keyword, b: Keyword) =>
          (assessKeyword(a).score ?? -1) - (assessKeyword(b).score ?? -1),
  },
  {
    title: '自然搜索 KD',
    key: 'naturalSearchKd',
    width: 108,
    sortDirections: ['ascend', 'descend'] as ('ascend' | 'descend')[],
    sorter: serverMode
      ? true
      : (a: Keyword, b: Keyword) =>
          (a.metrics?.market === a.market ? a.metrics?.difficulty ?? Number.POSITIVE_INFINITY : Number.POSITIVE_INFINITY) -
          (b.metrics?.market === b.market ? b.metrics?.difficulty ?? Number.POSITIVE_INFINITY : Number.POSITIVE_INFINITY),
  },
  { title: '分析标签', key: 'tags', width: 130 },
  { title: '月搜索量', key: 'core:searchVolume', width: 100 },
  { title: '热门相关查询', key: 'core:relatedTop', width: 170 },
  { title: '上升相关查询', key: 'core:relatedRising', width: 170 },
  { title: '来源', key: 'source', width: 105 },
  ...keywordAssociationColumns(serverMode, relatedCount),
  {
    title: '首次采集时间（北京时间）',
    key: 'firstSeenAt',
    width: 160,
  },
  {
    title: '最近采集时间（北京时间）',
    key: 'collectedAt',
    width: 160,
    sortDirections: ['descend', 'ascend'] as ('ascend' | 'descend')[],
    sorter: serverMode
      ? true
      : (a: Keyword, b: Keyword) =>
          (Date.parse(a.collectedAt || '') || 0) -
          (Date.parse(b.collectedAt || '') || 0),
  },
  { title: '谷歌趋势', key: 'trend', width: 145 },
  { title: 'Semrush月趋势', key: 'semrushTrend', width: 180 },
  { title: 'TK趋势', key: 'tiktok', width: 108 },
  { title: 'INS趋势', key: 'instagram', width: 108 },
  { title: 'FB趋势', key: 'facebook', width: 108 },
  { title: '操作', key: 'actions', width: 112, fixed: 'right' as const },
];
const advanced = ref(!serverMode);
const detailed = ref(!serverMode);
const narrow = useMediaQuery('(max-width: 760px)');
const hiddenFilters = computed(() => [
  collectedRange.value.length, category.value !== 'ALL',
  ratingStatus.value !== 'ALL', tagFilter.value.length,
  timeRange.value !== 'ALL', scoreFilter.value.status !== 'all',
  scoreFilter.value.min !== null, scoreFilter.value.max !== null,
].filter(Boolean).length);
const summaryColumns: Record<string, number> = {
  term: 204, batch: 126, market: 96, grade: 80, score: 118,
  naturalSearchKd: 115, 'core:searchVolume': 115, semrushTrend: 172, actions: 124,
};
const displayColumns = computed(() => {
  const all = core.columns(columns);
  const trends = new Set(['facebook', 'instagram', 'semrushTrend', 'tiktok', 'trend']);
  const ordered = [
    ...all.filter(
      (column) => !trends.has(column.key || '') && column.key !== 'actions',
    ),
    ...all.filter((column) => trends.has(column.key || '')),
    ...all.filter((column) => column.key === 'actions'),
  ];
  const compact = narrow.value ? { term: 160, actions: 100 } : summaryColumns;
  const visible = detailed.value ? ordered : ordered
    .filter((column) => Object.hasOwn(compact, column.key || ''))
    .map((column) => ({ ...column, width: (compact as Record<string, number>)[column.key || ''], fixed: undefined }));
  return visible.map((column) => ({
    ...column,
    ...(['collectedAt', 'core:searchVolume', 'naturalSearchKd', 'relatedAds', 'relatedProducts', 'relatedSites', 'score'].includes(column.key || '')
      ? {
          sortOrder:
            remote.sort.value === column.key
              ? (remote.order.value as 'ascend' | 'descend')
              : null,
        }
      : {}),
  }));
});
function tableChange(...args: Parameters<typeof remote.tableChange>) {
  const previousSort = `${remote.sort.value}:${remote.order.value}`;
  const sorter = Array.isArray(args[2]) ? args[2][0] || {} : args[2];
  remote.tableChange(args[0], args[1], sorter.order ? sorter : { columnKey: 'score', order: 'descend' });
  if (previousSort !== `${remote.sort.value}:${remote.order.value}`) currentPage.value = 1;
}
function formatTime(value?: string) {
  if (!value) return '未记录';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('zh-CN', { hour12: false });
}
function sourceLabels(value?: string) {
  return [
    ...new Set(
      String(value || '')
        .replaceAll(' · 实采', '')
        .split(' / ')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ].slice(0, 2);
}
function sourceTooltip(value?: string) {
  return [
    ...new Set(
      String(value || '')
        .replaceAll(' · 实采', '')
        .split(' / ')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ].join('、');
}
function reviewLabel(value?: string) {
  if (value === 'selected') return '已入选';
  if (value === 'excluded') return '已排除';
  return '待人工筛选';
}
function relatedCount(record: Keyword, collection: 'ads' | 'products' | 'sites') {
  if (serverMode) return record.relatedCounts?.[collection] || 0;
  if (collection === 'ads') return state.ads.filter((item) => item.keywordIds?.includes(record.id)).length;
  if (collection === 'products') return state.products.filter((item) => item.keywordIds?.includes(record.id) || record.productIds?.includes(item.id)).length;
  return state.sites.filter((item) => item.keywordIds?.includes(record.id) || record.siteIds?.includes(item.id)).length;
}
function relatedCollection(key: unknown): 'ads' | 'products' | 'sites' {
  if (key === 'relatedProducts') return 'products';
  if (key === 'relatedSites') return 'sites';
  return 'ads';
}
function openRelated(collection: 'ads' | 'products' | 'sites', id: string) {
  const path = `/${collection}`;
  const query = { keywordId: id };
  void router.push({ path, query });
}
async function markRecords(
  records: Keyword[],
  status: 'excluded' | 'pending' | 'selected',
) {
  if (reviewSaving.value) return;
  reviewSaving.value = true;
  try {
    await saveKeywordReviews(records.map((record) => record.id), status);
    for (const record of records)
      audit('关键词人工筛选', `${record.term} / ${reviewLabel(status)}`, record.market);
    message.success(`已保存${records.length}个词为${reviewLabel(status)}`);
  } catch (error) {
    message.error(`筛选状态未确认保存：${(error as Error).message}，请重试`);
  } finally {
    reviewSaving.value = false;
  }
}
const confirmationName = computed({
  get: () => taskName.value,
  set: (name: string) => { if (taskMode.value === 'new') form.batch = name; },
});
const confirmedSeeds = computed(() => parseConceptSeeds(form.seeds));
const knownSeeds = computed(() => new Set(existingSeeds.value.map(keywordIdentity)));
const confirmationWords = computed(() => confirmedSeeds.value.map(term => {
  if (!expandConcept.value) return { term, status: '按市场匹配' };
  const existing = knownSeeds.value.has(keywordIdentity(term));
  return { term, status: existing ? '已有词 · 跳过拓词' : '种子词' };
}));
function editResearch() {
  researchError.value = '';
  researchStep.value = 1;
}
async function saveConcept() {
  const batch = form.batch.trim();
  const terms = confirmedSeeds.value;
  if (!serverMode || taskMode.value !== 'new' || !batch || terms.length === 0 || terms.length > 32 || terms.some(t => t.length > 120)) {
    researchError.value = '请填写概念名称并确认 1 至 32 个词，每个不超过 120 字。';
    return;
  }
  const market = saveMarket.value;
  const data = { batch, terms, manualTerms: terms, directSeeds: true, origin: form.directionDescription.trim() || '关键词研究' };
  const key = JSON.stringify([market, data]);
  if (pendingSave?.key !== key) pendingSave = { key, id: crypto.randomUUID() };
  const saved = await selectionRequest<{batch: string}>('promote', market, {...data, requestId: pendingSave.id});
  pendingSave = undefined;
  cloudWorkspace.taskRevision = `selection:${Date.now()}`;
  open.value = false;
  message.success('已保存概念并关联所选词');
  await router.push({path: '/concepts', query: {market, batch: saved.batch}});
}
async function nextResearchStep() {
  if (researchSubmitting.value || checkingSource.value || suggestingSeeds.value || matchingSeeds.value) return;
  const name = taskName.value.normalize('NFKC').replaceAll(/\s+/g, ' ').trim();
  if (!name) {
    researchError.value = taskMode.value === 'existing' ? '请选择已有概念任务。' : '请输入任务名称。';
    return;
  }
  if (taskMode.value === 'new') form.batch = name.slice(0, 100);
  researchError.value = '';
  if (confirmedSeeds.value.length === 0) {
    researchError.value = '请填写种子关键词，或点击「生成 AI 建议」。';
    return;
  }
  if (taskMode.value === 'existing') expandConcept.value = true;
  seedMatching.reset();
  researchStep.value = 2;
  await matchSeedKeywords();
}
async function generateSeedSuggestions() {
  if (checkingSource.value || researchSubmitting.value) return;
  if (!taskName.value.trim()) {
    researchError.value = '请先填写概念名称或选择已有任务。';
    return;
  }
  researchError.value = '';
  seedMatching.invalidate();
  const keywords = await seedSuggestions.generate(taskName.value, form.directionDescription);
  if (keywords && open.value) {
    seedMatching.reset();
    form.seeds = keywords.join('\n');
  }
}
async function matchSeedKeywords() {
  if (!open.value || researchStep.value !== 2 || suggestingSeeds.value) return null;
  return filterSeeds(form.seeds);
}
function toggleFavorite(record: Record<string, unknown>) {
  const current = state.keywords.find((item) => item.id === record.id);
  if (current) current.favorite = !current.favorite;
}
async function createResearch() {
  if (checkingSource.value || researchSubmitting.value || suggestingSeeds.value) return;
  researchSubmitting.value = true;
  try {
    researchError.value = '';
    await (expandConcept.value ? submitResearch() : saveConcept());
  } catch (error) {
    researchError.value = error instanceof Error ? error.message : '保存失败，请重试';
  } finally {
    researchSubmitting.value = false;
  }
}
async function submitResearch() {
  researchError.value = '';
  if (!taskName.value.trim()) {
    researchError.value = '请先填写任务名称或选择已有概念任务。';
    return;
  }
  const seeds = await matchSeedKeywords();
  if (!seeds || !open.value) return;
  if (
    seeds.length === 0 ||
    form.markets.length === 0 ||
    form.sources.length === 0
  ) {
    researchError.value = seeds.length === 0 && existingSeeds.value.length > 0
      ? '没有可拓展的新种子词，请返回修改关键词，或在概念库关联已有词。'
      : '请填写种子词，至少选择一个市场和找词渠道。';
    return;
  }
  if (!state.settings.researchApiUrl || !state.settings.researchAccessKey) {
    researchError.value = '请先到数据源与设置填写研究服务地址和访问码。';
    return;
  }
  if (form.sources.includes('sorftime')) {
    if (!form.markets.some((market) => market === 'US' || market === 'MX')) {
      researchError.value =
        'Sorftime 当前接入 Amazon 美国、墨西哥；越南请使用其他渠道。';
      return;
    }
    checkingSource.value = true;
    try {
      const status = await keywordSourceStatus(
        state.settings.researchApiUrl,
        state.settings.researchAccessKey,
        true,
      );
      if (!status.sorftime.ready) {
        researchError.value = `${status.sorftime.message}。请前往数据源与设置配置。`;
        return;
      }
    } catch (error) {
      researchError.value =
        error instanceof Error ? error.message : 'Sorftime 连接检测失败';
      return;
    } finally {
      checkingSource.value = false;
    }
  }
  const config = {
    apiUrl: state.settings.researchApiUrl,
    accessKey: state.settings.researchAccessKey,
    batch: taskName.value.trim(),
    ...(taskMode.value === 'existing' ? { conceptTask: selectedConceptTask.value } : {}),
    ...(form.directionDescription.trim()
      ? { directionDescription: form.directionDescription.trim() }
      : {}),
    seeds,
    markets: [...form.markets],
    sources: form.sources.filter(
      (
        source,
      ): source is
        | 'amazon_autocomplete'
        | 'google_autocomplete'
        | 'semrush'
        | 'sorftime' =>
        [
          'amazon_autocomplete',
          'google_autocomplete',
          'semrush',
          'sorftime',
        ].includes(source),
    ),
    depth: form.depth,
    limit: 0,
  };
  try {
    const result = await startKeywordJob(config);
    if (result.filteredKeywords?.length) seedMatching.recordExisting(result.filteredKeywords);
    open.value = false;
    state.market =
      config.markets.length === 1 ? config.markets[0] || 'US' : 'ALL';
    message.success(
      '已提交关键词拓展；完成后全部进入候选列表。Semrush月度趋势随指标保存；Google日/周及TK/INS/FB趋势请用「趋势采集 / 每日监测」',
    );
    await router.push('/monitor?tab=tasks');
  } catch (error) {
    researchError.value =
      error instanceof Error ? error.message : '任务未提交成功，请重试';
  }
}
async function supplementSelected() {
  if (supplementSubmitting.value) return;
  if (selectedIds.value.length === 0 || selectedIds.value.length > 100) {
    message.warning('请勾选1～100个关键词');
    return;
  }
  if (!state.settings.researchAccessKey || !state.settings.researchApiUrl) {
    message.warning('请先在数据源与设置配置研究服务');
    return;
  }
  const submittedIds = [...selectedIds.value];
  const snapshots = new Map(selectionSnapshots.value);
  supplementSubmitting.value = true;
  try {
    while (cloudWorkspace.syncing)
      await new Promise((resolve) => setTimeout(resolve, 100));
    await syncCloudWorkspace();
    const records = requireCompleteSelection(
      submittedIds,
      snapshots,
      state.keywords,
    );
    const result = await startKeywordJob(
      {
        apiUrl: state.settings.researchApiUrl,
        accessKey: state.settings.researchAccessKey,
        seeds: [],
        markets: [...new Set(records.map((record) => record.market))],
        sources: ['semrush'],
        depth: 1,
        limit: submittedIds.length,
        expectedKeywordCount: submittedIds.length,
        semrushRefreshMetrics: semrushRefreshMetrics.value,
      },
      records,
    );
    message.success(
      `已勾选${submittedIds.length}个词，后台已接收${result.acceptedKeywords ?? records.length}个；Semrush 指标与月度趋势将写回列表。`,
    );
    supplementOpen.value = false;
    await router.push('/monitor?tab=tasks');
  } catch (error) {
    message.error(
      error instanceof Error ? error.message : '数据补齐任务提交失败',
    );
  } finally {
    supplementSubmitting.value = false;
  }
}
async function exportKeywords() {
  let records = rows.value;
  if (serverMode)
    try {
      const exported = await remote.exportRows();
      records = exported.map((record) => ({
        ...record,
        assessment: assessKeyword(record),
      }));
    } catch (error) {
      message.error((error as Error).message);
      return;
    }
  exportCsv(
    '概念研究与评级.csv',
    records.map((record) => ({
      ...core.exportRecord(record),
      ...semrushKeywordExport(record),
      关键词: record.term,
      中文名称: keywordChineseName(record),
      种子词: record.seedTerm || '',
      市场: record.market,
      品类: record.category,
      评级: record.assessment.grade || '待评级',
      评级状态: { rated: '正式评级', provisional: '暂评', pending: '待评级' }[
        record.assessment.status
      ],
      评分: record.assessment.score ?? '',
      '自然搜索 KD': record.metrics?.market === record.market ? record.metrics?.difficulty ?? '' : '',
      评分输入覆盖率: `${record.assessment.coverage}%`,
      研究优先级: record.assessment.decision?.label || '',
      证据缺项: (record.assessment.checks || []).filter((item) => item.status !== 'available').map((item) => `${item.label}：${evidenceStatusLabels[item.status]}；${item.message}`).join(' / '),
      标签: record.assessment.tags.join('、'),
      决策建议: record.assessment.recommendation,
      来源: record.source,
      ...keywordCollectionExport(record),
      趋势抓取时间: record.trendCollectedAt || '',
      评分模型: record.assessment.version,
      备注: record.reviewNote || '',
    })),
  );
}
const metricsForm = reactive({
  monthlySearchVolume: undefined as number | undefined,
  difficulty: undefined as number | undefined,
  top3Share: undefined as number | undefined,
  source: '',
  date: '',
  note: '',
});
async function openDetail(value: Record<string, unknown>) {
  const ticket = ++detailSequence;
  const id = String(value.id);
  detailId.value = id;
  detailError.value = '';
  detailLoading.value = serverMode;
  try {
    if (serverMode) await loadWorkspaceDetail('keywords', id);
    if (ticket !== detailSequence || detailId.value !== id) return;
    const record = state.keywords.find((item) => item.id === id);
    if (record) fillMetrics(record);
  } catch (error) {
    if (ticket === detailSequence) detailError.value = (error as Error).message;
  } finally {
    if (ticket === detailSequence) detailLoading.value = false;
  }
}
function fillMetrics(record: Keyword) {
  metricsForm.monthlySearchVolume =
    record.metrics?.monthlySearchVolume ?? undefined;
  metricsForm.difficulty = record.metrics?.difficulty ?? undefined;
  metricsForm.top3Share = record.metrics?.top3Share ?? undefined;
  metricsForm.source = record.metrics?.source || '';
  metricsForm.date =
    record.metrics?.collectedAt.slice(0, 10) ||
    new Date().toISOString().slice(0, 10);
  metricsForm.note = record.reviewNote || '';
}
function saveMetrics() {
  const record = detail.value;
  if (!record) return;
  const anyMetric = [
    metricsForm.monthlySearchVolume,
    metricsForm.difficulty,
    metricsForm.top3Share,
  ].some((value) => typeof value === 'number');
  if (
    anyMetric &&
    (!metricsForm.source.trim() ||
      !Number.isFinite(Date.parse(metricsForm.date)))
  ) {
    message.warning('补充指标时，请填写平台来源和数据日期');
    return;
  }
  if (
    (typeof metricsForm.monthlySearchVolume === 'number' &&
      metricsForm.monthlySearchVolume < 0) ||
    [metricsForm.difficulty, metricsForm.top3Share].some(
      (value) => typeof value === 'number' && (value < 0 || value > 100),
    )
  ) {
    message.warning('搜索量不能为负数，难度和份额应为0～100');
    return;
  }
  record.metrics = anyMetric
    ? {
        market: record.market,
        source: metricsForm.source.trim(),
        collectedAt: metricsForm.date,
        monthlySearchVolume: metricsForm.monthlySearchVolume ?? undefined,
        difficulty: metricsForm.difficulty ?? undefined,
        top3Share: metricsForm.top3Share ?? undefined,
      }
    : undefined;
  record.reviewNote = metricsForm.note.trim();
  record.assessment = assessKeyword(record);
  audit(
    '补充关键词评分依据',
    `${record.term} / ${metricsForm.source || '清空补充指标'}`,
    record.market,
  );
  message.success('评分依据已保存并重新评级');
}
watch(collectedRange, () => { if (collectedRange.value.length > 0) timeRange.value = 'ALL'; currentPage.value = 1; clearSelection(); });
watch(timeRange, () => { if (timeRange.value !== 'ALL') collectedRange.value = []; });
function resetKeywords(grade = 'ALL') {
  search.value = batchFilter.value = '';
  collectedRange.value = [];
  category.value = ratingStatus.value = timeRange.value = 'ALL';
  rating.value = grade;
  scoreFilter.value = emptyScoreFilter();
  tagFilter.value = [];
  favoritesOnly.value = false;
  currentPage.value = 1;
  clearSelection();
}
function showMarketKeywords(grade: string) {
  if (concept.batch.value || route.query.keywordId)
    void router.replace({ path: '/research', query: { market: state.market } });
  resetKeywords(grade);
}
concept.onEntry(() => resetKeywords());
</script>

<template>
  <main class="hci-page">
    <ConceptBatchFilter :batch="concept.batch.value" :day="concept.day.value" :week="concept.week.value" @clear="concept.clear" />
    <PageHeader
      title="关键词研究"
      description="从一个概念方向生成种子关键词，拓展并评分后决定哪些词值得继续研究。"
    >
      <Button v-if="!serverMode" @click="router.push('/selected-keywords')">
        已入选关键词（{{ summary.selected }}）
      </Button>
      <Button @click="modelOpen = true">评分模型</Button>
      <SemrushHotwordsSidebar />
      <Button :disabled="!rows.length" @click="exportKeywords">导出结果</Button>
      <Button
        type="primary"
        :disabled="researchSubmitting || checkingSource"
        @click="open = true"
      >
        ＋ 新建概念
      </Button>
    </PageHeader>
    <Alert
      v-if="keywordJob.running"
      type="info"
      show-icon
      class="keyword-job-note"
    >
      <template #message>
        {{ keywordJob.phase }} · 任务累计得到 {{ keywordJob.discovered }} 个词（含合并已有词） ·
        已查询趋势 {{ keywordJob.trended }} 个词
      </template>
      <template #description>
        任务由腾讯云后台执行，关闭浏览器后继续。{{ keywordJob.message }}
        <Button type="link" @click="router.push('/monitor?tab=tasks')">
          查看进度
        </Button>
        <Button
          type="link"
          @click="
            stopKeywordJob().catch((error) => message.error(error.message))
          "
        >
          取消后台任务
        </Button>
      </template>
    </Alert>
    <ValidationDialog v-if="validation" :lead="validation" @close="validation = undefined" />
    <nav v-if="serverMode" class="sel-metrics" aria-label="当前市场关键词">
      <button @click="showMarketKeywords('ALL')">
        <span>当前市场关键词</span><b>{{ num(summary.total) }}</b><small>清除筛选 · 查看全部</small>
      </button>
      <button :class="{ active: rating === 'PRIORITY' }" @click="showMarketKeywords('PRIORITY')">
        <span>A / B 研究候选</span><b>{{ num(summary.priority) }}</b><small>含暂评</small>
      </button>
      <button :class="{ active: rating === 'UNRATED' }" @click="showMarketKeywords('UNRATED')">
        <span>待评级</span><b>{{ num(summary.pending) }}</b><small>证据不足</small>
      </button>
      <RouterLink :to="{ path: '/selected-keywords', query: { market: state.market } }">
        <span>人工已入选</span><b>{{ num(summary.selected) }}</b><small>查看入选关键词 →</small>
      </RouterLink>
    </nav>
    <div v-else class="keyword-summary">
      <div>
        <span>当前市场关键词</span><b>{{ summary.total ?? '—' }}</b>
      </div>
      <div>
        <span>A / B 研究候选（含暂评）</span><b>{{ summary.priority ?? '—' }}</b>
      </div>
      <div>
        <span>证据不足 · 待评级</span><b>{{ summary.pending ?? '—' }}</b>
      </div>
      <div>
        <span>人工已入选</span><b>{{ summary.selected ?? '—' }}</b>
      </div>
    </div>
    <section class="hci-panel">
      <CollectionTimeFilter v-show="advanced" v-model="collectedRange" />

      <div class="hci-toolbar keyword-filters hci-filter-toolbar">
        <Input.Search
          v-model:value="search"
          placeholder="搜索中英文关键词、种子词或标签"
          allow-clear
          aria-label="搜索关键词"
        />
        <Input
          v-model:value="batchFilter"
          placeholder="检索任务名称"
          allow-clear
          aria-label="按任务名称检索"
        />
        <Select
          v-show="advanced"
          v-model:value="category"
          aria-label="按研究品类筛选"
          :options="[
            { label: '全部品类', value: 'ALL' },
            ...categories.map((value) => ({ label: value, value })),
          ]"
        />
        <Select
          v-model:value="rating"
          aria-label="按评级筛选"
          :options="[
            { label: '全部评级', value: 'ALL' },
            { label: 'A / B 研究候选', value: 'PRIORITY' },
            ...['A', 'B', 'C', 'D'].map((value) => ({
              label: `${value} 类（含暂评）`,
              value,
            })),
            { label: '待评级', value: 'UNRATED' },
          ]"
        />
        <Select
          v-show="advanced"
          v-model:value="ratingStatus"
          aria-label="按评级状态筛选"
          :options="[
            { label: '全部评级状态', value: 'ALL' },
            { label: '正式评级', value: 'rated' },
            { label: '暂评（证据不完整）', value: 'provisional' },
            { label: '待评级', value: 'pending' },
          ]"
        />
        <Select
          v-show="advanced"
          v-model:value="tagFilter"
          :options="tagOptions"
          aria-label="按分析标签筛选"
          mode="multiple"
          placeholder="全部标签（可多选，匹配任意标签）"
          :max-tag-count="2"
          allow-clear
          show-search
          option-filter-prop="label"
        />
        <Select
          v-show="advanced"
          v-model:value="timeRange"
          aria-label="按抓取时间筛选"
          :options="[
            { label: '全部抓取时间', value: 'ALL' },
            { label: '最近24小时', value: '1' },
            { label: '最近7天', value: '7' },
            { label: '最近30天', value: '30' },
            { label: '最近90天', value: '90' },
            { label: '最近180天', value: '180' },
          ]"
        />
        <Checkbox v-model:checked="favoritesOnly">仅看收藏</Checkbox>
        <Button v-if="serverMode" :aria-expanded="advanced" @click="advanced = !advanced">
          {{ advanced ? '收起筛选' : '更多筛选与工具' }}{{ hiddenFilters ? `（${hiddenFilters}）` : '' }}
        </Button>
        <Button @click="resetKeywords()">重置筛选</Button>
        <div v-if="serverMode" class="kw-view">
          <button :aria-pressed="!detailed" @click="detailed = false">核心指标</button>
          <button :aria-pressed="detailed" @click="detailed = true">完整指标</button>
        </div>
      </div>
      <div v-show="advanced" class="keyword-list-controls">
        <ScoreRangeFilter v-model="scoreFilter" label="关键词" />
        <CoreListControls v-model:period="corePeriod" kind="keywords" />
        <SavedKeywordViews :filters="viewFilters" @apply="applyView" />
        <KeywordNamesDialog :ids="selectedIds" />
        <KeywordTrendsControl
          :ids="selectedIds"
          :visible-ids="serverMode ? rows.map((r) => r.id) : undefined"
        />
        <Button
          :disabled="!rows.length || supplementSubmitting"
          @click="selectFiltered"
        >
          全选筛选结果
        </Button>
        <span class="keyword-result-count hci-subtle">{{ serverMode ? remote.total.value : rows.length }} 条结果</span>
      </div>
      <div
        v-if="selectedIds.length"
        class="hci-toolbar keyword-selection-actions"
      >
        <Button v-if="!advanced" @click="advanced = true">批量工具</Button>
        <span class="hci-subtle">已勾选 {{ selectedIds.length }} 个（跨页保留）</span>
        <Button
          :disabled="!selectedIds.length || supplementSubmitting"
          @click="clearSelection"
        >
          清空选择
        </Button>
        <Tooltip
          title="补充 Semrush 月度趋势、搜索量、自然搜索KD与意图后重评。Google日/周及TK/INS/FB趋势请用「趋势采集 / 每日监测」。优先复用 Semrush 缓存，报告查询使用现有账户额度。"
        >
          <span>
            <Button
              :disabled="
                !selectedIds.length ||
                selectedIds.length > 100 ||
                selection.missing.length > 0 ||
                researchSubmitting ||
                supplementSubmitting || reviewSaving
              "
              :loading="supplementSubmitting"
              @click="semrushRefreshMetrics = false; supplementOpen = true"
            >
              一键补齐数据并重评
            </Button>
          </span>
        </Tooltip>
        <Button
          type="primary"
          :disabled="
            !selected.length ||
            selection.missing.length > 0 ||
            supplementSubmitting || reviewSaving
          "
          :loading="reviewSaving"
          @click="markRecords(selected, 'selected')"
        >
          标为入选
        </Button>
        <Button
          :disabled="
            !selected.length ||
            selection.missing.length > 0 ||
            supplementSubmitting || reviewSaving
          "
          @click="markRecords(selected, 'excluded')"
        >
          标为排除
        </Button>
      </div>
      <Alert
        v-if="selection.missing.length"
        type="warning"
        show-icon
        :message="`选中的${selection.missing.length}个词已无法匹配，请刷新并重新选择；不会仅提交其余部分。`"
        style="margin-bottom: 16px"
      />
      <WorkspaceReadStatus
        :error="remote.error.value"
        :loading="remote.loading.value"
        @retry="remote.reload(true)"
      />
      <Table
        @change="tableChange"
        :data-source="rows"
        :columns="displayColumns"
        class="hci-resource-table keyword-compact-table"
        size="small"
        :row-selection="rowSelection"
        row-key="id"
        :pagination="pagination"
        :loading="
          serverMode
            ? remote.loading.value
            : cloudWorkspace.syncing &&
              !cloudWorkspace.ready &&
              rows.length === 0
        "
        table-layout="fixed"
        :scroll="!detailed && narrow ? undefined : {
          x: displayColumns.reduce(
            (total, column) => total + (column.width || 0),
            32,
          ),
        }"
      >
        <template #bodyCell="{ column, record }">
          <KeywordRelatedQueries
            v-if="
              column.key === 'core:relatedTop' ||
              column.key === 'core:relatedRising'
            "
            :keyword="record as Keyword"
            :translate="chineseText"
            :kind="
              column.key === 'core:relatedTop' ? 'relatedTop' : 'relatedRising'
            "
          />
          <EvidenceMetric
            v-else-if="String(column.key).startsWith('core:')"
            :metric="core.metric(record as Keyword, column.key)"
          />
          <template v-else-if="column.key === 'term'">
            <button class="hci-link keyword-term" @click="openDetail(record)">
              {{ chineseText(record.term, record.termZh) }}
            </button>
            <p
              v-if="chineseText(record.term, record.termZh) !== record.term"
              class="hci-subtle keyword-original"
            >
              {{ record.term }}
            </p>
            <p
              v-if="record.seedTerm && record.seedTerm !== record.term"
              class="keyword-seed"
            >
              种子 {{ chineseText(record.seedTerm, record.seedTermZh) }}
              <span class="hci-subtle">{{ record.seedTerm }}</span>
            </p>
            <p
              v-if="record.source === '人工确认短语' && !record.metrics"
              class="hci-subtle"
            >
              人工确认 · 待查量
            </p>
            <div v-if="!detailed && narrow" class="kw-mobile">
              <span>{{ record.market }} · {{ record.assessment.grade || '待评级' }} · {{ record.assessment.score ?? '—' }} 分</span>
              <span>月搜索量 {{ num(record.metrics?.market === record.market ? record.metrics.monthlySearchVolume : null) }}</span>
              <RouterLink
                v-if="record.batch" class="sel-link"
                :to="{ path: '/concepts', query: { market: record.market, batch: record.batch } }"
              >
                {{ record.batch }}
              </RouterLink>
            </div>
          </template>
          <template v-else-if="column.key === 'market'">
            <Tag>{{ marketName(record.market) }}</Tag>
            <p class="hci-subtle">{{ record.category || '—' }}</p>
          </template>
          <template v-else-if="column.key === 'batch'">
            <Tooltip v-if="record.batch" :title="record.batch">
              <RouterLink
                v-if="serverMode"
                class="keyword-batch sel-link"
                :to="{ path: '/concepts', query: { market: record.market, batch: record.batch } }"
              >
                {{ record.batch }}
              </RouterLink>
              <span v-else class="keyword-batch">{{ record.batch }}</span>
            </Tooltip>
            <span v-else class="hci-subtle">—</span>
          </template>
          <template v-else-if="column.key === 'grade'">
            <Tag :color="gradeColors[record.assessment.grade] || 'default'">
              {{ record.assessment.grade || '待评级' }}
            </Tag>
            <p class="hci-subtle">
              {{
                record.assessment.status === 'provisional'
                  ? '暂评'
                  : record.assessment.status === 'rated'
                    ? '正式评级'
                    : '证据不足'
              }}
            </p>
          </template>
          <template v-else-if="column.key === 'score'">
            <KeywordScorePopover :assessment="record.assessment">
              <button class="hci-link" type="button" @click="openDetail(record)">
                {{ record.assessment.score ?? '—'
                }}{{ record.assessment.score === null ? '' : ' / 100' }}
              </button>
            </KeywordScorePopover>
            <p class="hci-subtle">{{ record.assessment.decision?.label }} · 输入覆盖 {{ record.assessment.coverage }}%</p>
          </template>
          <template v-else-if="column.key === 'tags'">
            <CompactTags :items="record.assessment.tags" label="分析标签" />
          </template>
          <template v-else-if="column.key === 'naturalSearchKd'">
            <Tooltip :title="record.metrics?.source || '尚未采集自然搜索 KD'">
              <span>{{ record.metrics?.market === record.market ? record.metrics?.difficulty ?? '—' : '—' }}</span>
            </Tooltip>
          </template>
          <template v-else-if="column.key === 'semrushTrend'">
            <SemrushKeywordMetrics :keyword="record as Keyword" compact />
          </template>
          <template v-else-if="column.key === 'trend'">
            <KeywordTrendDialog
              v-if="record.series.length || record.trendPoints?.length"
              :keyword="record as Keyword"
            />
            <Tooltip v-else :title="record.trendMessage || '尚未采集趋势'">
              <Tag
                :color="record.trendStatus === 'failed' ? 'orange' : 'default'"
              >
                {{
                  record.trendStatus === 'pending'
                    ? '等待趋势'
                    : record.trendStatus === 'failed'
                      ? '趋势请求失败'
                      : '尚未采集'
                }}
              </Tag>
            </Tooltip>
            <KeywordTrendComparison :keyword="record as Keyword" compact />
          </template>
          <template
            v-else-if="
              ['tiktok', 'instagram', 'facebook'].includes(String(column.key))
            "
          >
            <SocialTrendCell
              :keyword="record as Keyword"
              :source="String(column.key)"
              compact
            />
          </template>
          <template v-else-if="column.key === 'source'">
            <div v-if="sourceLabels(record.source).length" class="keyword-tags">
              <Tooltip :title="sourceTooltip(record.source)">
                <span class="keyword-tags">
                  <Tag v-for="source in sourceLabels(record.source)" :key="source">
                    {{ source }}
                  </Tag>
                </span>
              </Tooltip>
            </div>
            <span v-else class="hci-subtle">—</span>
          </template>
           <template v-else-if="['relatedAds', 'relatedProducts', 'relatedSites'].includes(String(column.key))">
             <Button
               type="link"
               size="small"
               :disabled="relatedCount(record as Keyword, relatedCollection(column.key)) === 0"
               @click="openRelated(relatedCollection(column.key), record.id)"
             >
               {{ relatedCount(record as Keyword, relatedCollection(column.key)) }} 条
             </Button>
           </template>
          <template v-else-if="column.key === 'firstSeenAt'">
            <span>{{ keywordFirstCollectionLabel(record) }}</span>
          </template>
          <template v-else-if="column.key === 'collectedAt'">
            <span>{{ collectionTimeLabel(record.collectedAt) }}</span><Tooltip :title="formatTime(record.trendCollectedAt)">
              <p class="hci-subtle">
                趋势日期 {{ record.trendCollectedAt?.slice(0, 10) || '未记录' }}
              </p>
            </Tooltip>
          </template>
          <template v-else-if="column.key === 'actions'">
            <button v-if="serverMode" class="sel-link kw-verify" @click="verifyKeyword(record as Keyword)">验证需求</button>
            <PublicContentLauncher
              :query="record.term"
              :market="record.market"
              :keyword-ids="[record.id]"
            />
            <Button type="link" @click="openDetail(record)">评分详情</Button><Button type="link" @click="toggleFavorite(record)">
              {{ record.favorite ? '已收藏' : '收藏' }}
            </Button>
          </template>
        </template>
      </Table>
    </section>
    <div class="hci-field-notes">
      <div>
        <b>分阶段决策</b><span>本页扩词、补齐平台指标与趋势后评分。标为入选后，在「已入选关键词」中发起独立站采集。</span>
      </div>
      <div>
        <b>评级与证据</b><span>A ≥80，B 65～79，C 50～64，D
          &lt;50。≥80优先深入研究，65～79继续观察，50～64低优先观察；缺需求或趋势先补证据，偏题词排除。输入覆盖率不等于选品成功率。</span>
      </div>
    </div>

    <Modal
      v-model:open="open"
      :title="taskMode === 'existing' ? '补充资料' : '新建概念'"
      :width="760"
      wrap-class-name="sel-modal-wrap"
      :mask-closable="false"
      :keyboard="!researchSubmitting"
      :closable="!researchSubmitting"
    >
      <div class="sel-ui">
        <ConceptSteps :step="researchStep" />
        <Form layout="vertical">
          <template v-if="researchStep === 1">
        <Form.Item label="任务归属" html-for="concept-task-mode" required>
          <Select
            id="concept-task-mode"
            v-model:value="taskMode"
            :options="[{ label: '新建概念任务', value: 'new' }, { label: '选择已有概念任务', value: 'existing' }]"
            aria-label="任务归属"
          />
        </Form.Item>
        <Form.Item v-if="taskMode === 'existing'" label="已有概念任务" html-for="existing-concept-task" required>
          <Select
            id="existing-concept-task"
            v-model:value="selectedConceptTask"
            :options="conceptTaskOptions"
            :loading="loadingConceptTasks"
            show-search
            option-filter-prop="label"
            placeholder="搜索并选择概念任务"
            aria-label="已有概念任务"
            :not-found-content="loadingConceptTasks ? '正在加载…' : '没有可选概念任务'"
          />
          <p class="hci-subtle">本次拓展的新词将归入所选任务，保留该任务已有的关键词。</p>
          <Alert v-if="conceptTasksError" :message="conceptTasksError" type="error" show-icon />
          <Button type="link" :loading="loadingConceptTasks" @click="loadConceptTasks">刷新概念任务</Button>
        </Form.Item>
        <Form.Item v-else label="概念名称" html-for="concept-research-task-name" required>
          <Input
            id="concept-research-task-name"
            v-model:value="form.batch"
            :maxlength="100"
            placeholder="例如：GLP-1 companion 美国概念验证"
          />
          <p class="hci-subtle">用于概念库和关键词列表分组。</p>
        </Form.Item>
        <Form.Item label="方向描述（可选）" html-for="concept-direction">
          <Input.TextArea
            id="concept-direction"
            v-model:value="form.directionDescription"
            :rows="2"
            :maxlength="1000"
            placeholder="例如：只关注胶囊相关，面向运动营养人群"
          />
          <p class="hci-subtle">可手动填词，也可按概念名称和方向生成建议。</p>
        </Form.Item>
        <Alert v-if="suggestingSeeds" message="正在生成 AI 种子关键词建议…" type="info" show-icon style="margin-bottom: 16px" />
        <Alert v-if="seedNotice" :message="seedNotice" :type="seedNoticeType" show-icon style="margin-bottom: 16px">
          <template v-if="seedNeedsConfiguration" #description>
            <a :href="conceptSeedConfigUrl" target="_blank" rel="noopener">前往 AI 配置 · 概念种子词模型</a>，保存后返回此处点击“生成 AI 建议”。
          </template>
        </Alert>
        <Form.Item label="种子关键词" html-for="concept-seed-keywords" required>
          <Input.TextArea
            id="concept-seed-keywords"
            v-model:value="form.seeds"
            :rows="3"
            :maxlength="4000"
            :disabled="suggestingSeeds || researchSubmitting"
            @update:value="seedMatching.invalidate()"
            placeholder="每行一个，可手动填写或生成 AI 建议"
          />

          <Button type="link" :loading="suggestingSeeds" :disabled="!taskName.trim()" @click="generateSeedSuggestions">
            {{ form.seeds ? '重新生成 AI 建议' : '生成 AI 建议' }}
          </Button>
          <a v-if="!seedNeedsConfiguration" :href="conceptSeedConfigUrl" target="_blank" rel="noopener">配置概念种子词模型</a>
          <details class="hci-subtle"><summary>AI 输出规范</summary>{{ CONCEPT_SEED_OUTPUT_SPEC }}</details>
        </Form.Item>
        </template>
        <ConceptConfirmation v-else v-model:name="confirmationName" v-model:expand="expandConcept"
          :terms="confirmationWords" :existing="taskMode === 'existing'" :allow-save="serverMode"
          :disabled="researchSubmitting || matchingSeeds" @edit="editResearch">
          <template #save>
            <Form.Item label="目标市场" required>
              <Select aria-label="保存到目标市场" v-model:value="saveMarket" :disabled="researchSubmitting" :options="markets.map(m => ({label:m.name,value:m.code}))" />
            </Form.Item>
            <p class="sel-hint">保存时复用同市场已有词，其余种子词经确认后写入共享词库。最多 32 个词，每个不超过 120 字。</p>
          </template>
          <template #expand>
            <p v-if="matchingSeeds" class="hci-subtle">正在匹配关键词库…</p>
            <Alert v-if="seedMatchError" :message="seedMatchError" type="error" show-icon />
            <p v-if="existingSeeds.length" class="sel-hint">拓词会跳过已有词。{{taskMode === 'new' && serverMode ? '如需直接关联已有词，请选「仅保存概念」。' : '可在概念库编辑关联词。'}}</p>
        <Form.Item label="目标市场" required>
          <Checkbox.Group
            v-model:value="form.markets"
            :disabled="researchSubmitting"
            :options="
              markets.map((market) => ({
                label: market.name,
                value: market.code,
              }))
            "
          />
        </Form.Item>
        <Form.Item label="关键词发现渠道" required>
          <Checkbox.Group
            v-model:value="form.sources"
            :disabled="researchSubmitting"
            :options="[
              { label: 'Google 联想词', value: 'google_autocomplete' },
              { label: 'Amazon 联想词', value: 'amazon_autocomplete' },
              { label: 'Semrush 扩词与指标（使用账户额度）', value: 'semrush' },
              {
                label: 'Sorftime Amazon 延伸词（使用账户额度）',
                value: 'sorftime',
              },
            ]"
          />
          <p class="hci-subtle">
            Amazon 联想与 Sorftime 当前支持美国和墨西哥。Sorftime
            需先在数据源与设置中填写 MCP Token；其站内关键词不代表 Google
            搜索量。勾选 Semrush 后，通过 MCP
            获取相关词、长尾词、问题词，合并去重后补同市场搜索量、KD
            与意图；每词指标使用30天缓存。不会自动购买额度。
          </p>
        </Form.Item>
        <Form.Item
          v-if="form.sources.includes('sorftime')"
          label="Sorftime 按结果数量自动调用"
        >
          <p class="hci-subtle">
            扩词不限制结果数量，按种子词、市场和扩词深度尽量抓取；一次调用可能返回多个词。账户额度不足或接口失败会保留原因，未知结果不自动重复调用。
          </p>
          <p>
            按当前配置大约安排 {{ automaticSorftimeCalls }} 次 Sorftime
            数据调用，实际按需执行；抓到的词全部进入候选列表。
          </p>
          <Button
            type="link"
            @click="
              open = false;
              router.push('/settings');
            "
          >
            前往填写或检测 MCP Token
          </Button>
        </Form.Item>
        <Form.Item label="扩词深度">
          <Select
            v-model:value="form.depth"
            :disabled="researchSubmitting"
            :options="[
              { label: '一级：从种子词获取联想（推荐）', value: 1 },
              { label: '二级：对首轮联想继续扩词', value: 2 },
            ]"
          />
        </Form.Item>
        <CollectionEstimate
          v-if="open && !matchingSeeds && confirmedSeeds.length > existingSeeds.length"
          :input="{
            ...form,
            limit: 0,
            seeds: confirmedSeeds.filter(term => !knownSeeds.has(keywordIdentity(term))),
          }"
        />

          <p class="sel-hint">新词进入候选列表。Google 和社媒趋势可在「趋势采集 / 每日监测」中补齐。</p>
          </template>
        </ConceptConfirmation>
        </Form>
        <Alert v-if="researchError" :message="researchError" type="error" show-icon />
      </div>
      <template #footer>
        <div class="sel-ui sel-dialog-foot">
          <span>{{researchStep === 1 ? 'AI 建议可选' : expandConcept ? '提交至监控与任务' : '仅保存，不启动采集'}}</span>
          <button type="button" class="sel-btn" :disabled="researchSubmitting || matchingSeeds" @click="researchStep === 1 ? open = false : editResearch()">{{researchStep === 1 ? '取消' : '上一步'}}</button>
          <button type="button" class="sel-btn primary" :disabled="researchSubmitting || matchingSeeds || suggestingSeeds || checkingSource" @click="researchStep === 1 ? nextResearchStep() : createResearch()">
            {{ researchSubmitting ? '正在提交…' : researchStep === 1 ? '下一步' : expandConcept ? '开始拓词与评级' : '保存并进入概念库' }}
          </button>
        </div>
      </template>
    </Modal>

    <Modal
      v-model:open="supplementOpen"
      title="补齐关键词数据"
      ok-text="提交采集"
      :confirm-loading="supplementSubmitting"
      :mask-closable="!supplementSubmitting"
      @ok="supplementSelected"
    >
      <Form layout="vertical">
        <Form.Item label="关键词">
          已勾选 {{ selectedIds.length }} 个；补齐 Semrush 指标与12个月搜索走势。
          Google日/周趋势及TK/INS/FB仍使用「趋势采集 / 每日监测」。
        </Form.Item>
        <Form.Item>
          <Checkbox v-model:checked="semrushRefreshMetrics">更新Semrush字段，重新查询所选关键词（消耗账户额度）</Checkbox>
          <p class="hci-subtle">默认复用30天内缓存。旧缓存未包含月度趋势时，可勾选更新；仅查询本次所选词，不自动补采历史全库。</p>
        </Form.Item>
        <CollectionEstimate
          v-if="supplementOpen"
          :input="{
            kind: 'keyword_research',
            existingRecords: selectedIds,
            sources: ['semrush'],
            limit: selectedIds.length,
          }"
        />
      </Form>
    </Modal>

    <Modal
      v-model:open="modelOpen"
      title="概念研究评分模型"
      :width="740"
      :footer="null"
    >
      <p class="hci-subtle">
        模型 {{ KEYWORD_MODEL_VERSION }} ·
        评估是否值得深入研究，权重为初始业务规则，后续需用人工评审样本校准。
      </p>
      <div
        v-for="dimension in KEYWORD_MODEL_WEIGHTS"
        :key="dimension.key"
        class="hci-market-row"
      >
        <b>{{ dimension.label }}</b><span>{{ dimension.weight }}%</span>
      </div>
      <div class="hci-evidence">
        A ≥80，B 65～79，C 50～64，D
        &lt;50。缺失维度不补0，按已覆盖权重归一化并立即给出数字暂评。搜索量和趋势均缺失最高49分，缺其中一项最高64分；缺可追溯口服商品原文线索最高79分。≥80优先深入研究，65～79继续观察，50～64低优先观察，低于50暂缓；缺证据显示“先补证据”，不能把低分解释为没有市场。
      </div>
      <p>
        按关键词自身识别成分，并与任务主题核对。GHK-Cu与Copper Tripeptide-1为同一成分表达；Tripeptide-1及其修饰肽不能当成同一市场。成分主词不因简短限分，剂型、剂量、人群不机械加分。泛铜肽在GHK-Cu方向最高74分；类目泛词最高49分，偏离主题最高39分，明确外用、注射或科研用途最高19分。信息查询、品牌与纯导航词最高64分。
      </p>
      <p>
        趋势优先使用有效Google Trends，否则复用同市场Semrush的12点月度相对趋势，不重复计分。持续性占40%、动量占60%，尖峰降权；Google比较近30天与此前30天，Semrush比较最近3点与此前3点。二者都不是绝对搜索量。搜索量按固定参考上沿评分：美国10万/月，墨西哥与越南5万/月；同义变体不能相加成独立市场。SEO仅占5%，按100−KD计分，不代表商品竞争或盈利。搜索指标与Semrush趋势有效期90天，Google趋势45天。
      </p>
      <p class="hci-subtle">
        商品线索必须有已关联商品、原文引用、来源URL、来源ID、指纹及180天内日期，并明确口服用途；仅计文本线索固定70分，不以关联数量、剂型词或商业意图加分。来源未收录、失败、过期和明确返回0分别显示；月搜索量明确为0最高49分。输入覆盖100%仅表示评分输入齐备，不包含销量、复购、利润、人体口服功效或市场准入验证，阈值仍需后续用真实选品结果校准。不会自动发起额外收费补采。
      </p>
    </Modal>

    <Drawer
      :open="!!detailId"
      title="关键词评分与人工决策"
      root-class-name="hci-resource-drawer"
      width="min(940px, 100vw)"
      @close="closeDetail"
    >
      <div
        v-if="detailLoading"
        role="status"
        aria-live="polite"
        aria-busy="true"
        style="padding: 32px 0"
      >
        <h2 class="keyword-detail-title">{{ detail?.term }}</h2>
        <Spin tip="正在加载关键词详情…"><div style="height: 120px"></div></Spin>
      </div>
      <Alert
        v-else-if="detailError"
        type="error"
        message="关键词详情加载失败"
        :description="detailError"
        show-icon
      >
        <template #action>
          <Button @click="openDetail({ id: detailId })">重试</Button>
        </template>
      </Alert>
      <template v-else-if="detail && assessment">
        <CoreMetricsPanel
          kind="keywords"
          :record="detail"
          :translate="chineseText"
        />
        <h2 class="keyword-detail-title hci-resource-title">
          {{ chineseText(detail.term, detail.termZh) }}
        </h2>
        <p class="hci-subtle">{{ detail.term }}</p>
        <ProductKeywordEvidence :evidence="detail.productKeywordEvidence" />
        <p v-if="detail.seedTerm && detail.seedTerm !== detail.term">
          种子 {{ chineseText(detail.seedTerm, detail.seedTermZh) }}
          <span class="hci-subtle">{{ detail.seedTerm }}</span>
        </p>
        <p class="hci-subtle">
          {{ marketName(detail.market) }} · {{ detail.category }} ·
          {{ assessment.version }}
        </p>
        <div class="hci-toolbar">
          <Tag :color="gradeColors[assessment.grade || '']">
            {{ assessment.grade || '待评级'
            }}{{ assessment.status === 'provisional' ? ' · 暂评' : '' }}
          </Tag>
          <b>{{ assessment.score ?? '—' }} / 100</b><span>评分输入覆盖 {{ assessment.coverage }}%</span>
        </div>
        <Alert
          :message="assessment.recommendation"
          :description="
            assessment.status === 'provisional'
              ? '当前仅为基于已覆盖维度的暂评，缺失证据请逐项补充。'
              : assessment.status === 'pending'
                ? '未将接口失败或缺失指标作为低分处理。'
                : '评分输入已齐备，仍需核对销量、复购、毛利、口服证据与目标市场准入。'
          "
          type="info"
          show-icon
        />
        <section v-if="assessment.checks?.length" class="hci-evidence" style="margin-top: 16px">
          <b>证据完整性与下一步</b>
          <p class="hci-subtle">覆盖率是已参与评分的权重，不是数据穷尽率或成功概率。缺项可用本页补齐指标、补采趋势或人工补充来源；采集完成也可能未收录。</p>
          <div v-for="check in assessment.checks" :key="check.key" style="margin-top: 12px">
            <b>{{ check.label }}</b>
            <Tag :color="check.status === 'available' ? 'green' : 'orange'">{{ evidenceStatusLabels[check.status] }}</Tag>
            <p>{{ check.message }}</p>
            <p class="hci-subtle">来源：{{ check.source || '待补' }} · 采集时间：{{ formatTime(check.collectedAt) }}</p>
          </div>
        </section>
        <div class="keyword-tags" style="margin: 16px 0">
          <Tag v-for="tag in assessment.tags" :key="tag">{{ tag }}</Tag>
        </div>
        <div class="hci-dimension-grid">
          <div
            v-for="dimension in assessment.dimensions"
            :key="dimension.key"
            class="keyword-dimension hci-dimension-card"
          >
            <div>
              <b>{{ dimension.label }} · 权重 {{ dimension.weight }}%</b><strong>{{ dimension.score ?? '待补充'
                }}{{ dimension.score === null ? '' : ' / 100' }}</strong>
            </div>
            <p class="hci-subtle">{{ dimension.evidence }}</p>
            <span class="hci-subtle">已覆盖权重 {{ dimension.coveredWeight }} /
              {{ dimension.weight }}</span>
          </div>
        </div>
        <p class="hci-subtle">
          趋势抓取：{{
            formatTime(detail.trendCollectedAt)
          }}
        </p>
        <Button
          @click="
            router.push({ path: '/trends', query: { keyword: detail.id } })
          "
        >
          查看一年趋势与原始来源
        </Button>
        <section
          v-if="
            detail.semrushCollection ||
            detail.metrics?.source.includes('Semrush')
          "
          class="hci-evidence"
          style="margin-top: 20px"
        >
          <b>Semrush 指标与查询结果</b>
          <p>
            月搜索量 {{ detail.metrics?.monthlySearchVolume ?? '未知' }} ·
            自然搜索 KD {{ detail.metrics?.difficulty ?? '未知' }} · 搜索意图
            {{ detail.metrics?.intent || '未返回' }}
          </p>
          <p class="hci-subtle">
            来源 {{ detail.metrics?.source || '未返回' }} · 获取于
            {{ formatTime(detail.metrics?.collectedAt) }}；{{
              detail.semrushCollection?.message
            }}
          </p>
          <p class="hci-subtle">
            意图编码：0 商业型 / 1 信息型 / 2 导航型 / 3 交易型；广告竞争度与
            CPC 仅供参考，不代替自然搜索 KD。
          </p>
        </section>
        <h3 style="margin-top: 24px">补充平台指标与审核备注</h3>
        <p class="hci-subtle">
          填入同国家、同时间口径的平台数据。留空表示未知；0表示平台明确返回0。
        </p>
        <Form layout="vertical">
          <div class="hci-form-grid">
            <Form.Item label="目标国家月搜索量">
              <InputNumber
                v-model:value="metricsForm.monthlySearchVolume"
                :min="0"
                :precision="0"
              />
            </Form.Item>
            <Form.Item label="关键词难度（0～100）">
              <InputNumber
                v-model:value="metricsForm.difficulty"
                :min="0"
                :max="100"
              />
            </Form.Item>
            <Form.Item label="前三站点搜索份额（%，可选）">
              <InputNumber
                v-model:value="metricsForm.top3Share"
                :min="0"
                :max="100"
              />
            </Form.Item>
            <Form.Item label="指标日期">
              <Input v-model:value="metricsForm.date" type="date" />
            </Form.Item>
          </div>
          <Form.Item label="平台来源 / 报告依据">
            <Input
              v-model:value="metricsForm.source"
              placeholder="例如 Semrush 导出报告 / Similarweb 报告链接"
              :maxlength="500"
            />
          </Form.Item>
          <Form.Item label="人工筛选备注">
            <Input.TextArea
              v-model:value="metricsForm.note"
              :rows="3"
              :maxlength="1000"
              placeholder="记录入选、排除或需要补充核验的原因"
            />
          </Form.Item>
        </Form>
        <div class="hci-toolbar">
          <Button type="primary" @click="saveMetrics">保存依据并重评</Button><Button @click="markRecords([detail], 'selected')">标为入选</Button><Button @click="markRecords([detail], 'excluded')">标为排除</Button><Button @click="markRecords([detail], 'pending')">恢复待筛选</Button>
        </div>
      </template>
    </Drawer>
  </main>
</template>

<style scoped>
.keyword-stage-note {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: center;
}

.keyword-job-note {
  margin-bottom: 20px;
}

.keyword-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 0;
  padding: 6px 10px;
  margin-bottom: 6px;
  background: var(--hci-paper);
  border: 1px solid var(--hci-border, #e6ebee);
  border-radius: 5px;
}

.keyword-summary > div {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 2px 18px;
  border-right: 1px solid var(--hci-border, #e6ebee);
}

.keyword-summary > div:first-child {
  padding-left: 0;
}

.keyword-summary > div:last-child {
  border-right: 0;
}

.keyword-summary span {
  color: var(--hci-muted, #64748b);
}

.keyword-summary b {
  font-size: 17px;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.keyword-filters {
  gap: 6px !important;
  margin: 0 0 4px !important;
}

.keyword-filters :deep(.ant-input-search) {
  flex: 1 1 210px !important;
  min-width: 180px !important;
  max-width: 270px !important;
}

.keyword-filters > :deep(.ant-input-affix-wrapper) {
  flex: 0 1 145px !important;
  min-width: 120px !important;
}

.keyword-filters > :deep(.ant-select) {
  flex: 0 1 118px !important;
  min-width: 100px !important;
}

.keyword-filters > :deep(.ant-select[aria-label='按分析标签筛选']) {
  flex-basis: 175px !important;
}

.keyword-filters > :deep(.ant-select[aria-label='按抓取时间筛选']) {
  flex-basis: 138px !important;
}

.keyword-filters > :deep(.ant-checkbox-wrapper) {
  white-space: nowrap;
}

.keyword-list-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  align-items: center;
  padding: 5px 0;
  border-top: 1px solid var(--hci-border, #e6ebee);
}

.keyword-list-controls :deep(.hci-toolbar) {
  gap: 5px;
  margin: 0;
}

.keyword-list-controls :deep(.core-list-controls) {
  flex-wrap: nowrap;
}

.keyword-list-controls :deep(.core-control-group) {
  flex-wrap: nowrap;
  gap: 4px;
}

.keyword-list-controls :deep(.saved-keyword-views .ant-select) {
  width: 160px !important;
  min-width: 140px;
}

.keyword-result-count {
  margin-left: auto;
  white-space: nowrap;
}

.keyword-selection-actions {
  padding: 4px 0;
  margin: 0 !important;
  border-top: 1px solid var(--hci-border, #e6ebee);
}

.keyword-original {
  color: var(--hci-muted, #667085);
  overflow-wrap: anywhere;
}

.keyword-seed {
  margin-top: 3px !important;
  font-size: 11px;
}

.keyword-seed .hci-subtle {
  display: block;
  overflow-wrap: anywhere;
}

.keyword-compact-table :deep(.ant-table-tbody > tr > td),
.keyword-compact-table :deep(.ant-table-thead > tr > th) {
  padding: 4px 6px !important;
  line-height: 1.3;
}

.keyword-compact-table :deep(.ant-tag) {
  line-height: 19px;
}

.keyword-compact-table :deep(.ant-btn-link) {
  height: 22px;
  padding: 0 3px;
}

.keyword-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.keyword-tags :deep(.ant-tag) {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}

.keyword-term {
  text-align: left;
  overflow-wrap: anywhere;
}

.keyword-batch {
  display: block;
  max-width: 118px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.keyword-detail-title {
  margin-bottom: 12px;
  font-size: 22px;
}

.keyword-dimension {
  padding: 16px 0;
  border-bottom: 1px solid var(--hci-border, #e6ebee);
}

.keyword-dimension > div {
  display: flex;
  gap: 16px;
  justify-content: space-between;
}

.keyword-dimension p {
  margin: 8px 0;
}

@media (max-width: 760px) {
  .keyword-summary {
    gap: 4px 0;
  }

  .keyword-summary > div {
    flex: 1 1 50%;
    padding: 2px 8px;
    border: 0;
  }

  .keyword-summary > div:first-child {
    padding-left: 8px;
  }

  .keyword-filters :deep(.ant-input-search) {
    max-width: none !important;
  }

  .keyword-filters > :deep(.ant-select) {
    flex: 1 1 calc(50% - 6px) !important;
  }

  .keyword-list-controls :deep(.core-list-controls) {
    flex-wrap: wrap;
  }
}
</style>
