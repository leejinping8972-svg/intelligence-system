import type { Lookup, Probe } from './client';
import type { Word } from './demand';
import type { Lead } from './leads';

import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';

import { cloudWorkspace } from '../cloud-workspace';
import { errorText, finished, request, scopeId } from './client';
import { demandIndex, keywordIdentity, mergeWords } from './demand';
import { inScope, sourceKey } from './leads';

type Operation = 'expand' | 'measure';
interface Draft {
  step?: number;
  associate?: boolean;
  seeds: string;
  scope: string;
  batch: string;
  jobIds: string[];
  choices: Record<string, boolean>;
  sources: string[];
  outstanding?: { key: string; id: string };
}
const uniq = (values: string[]) => [
  ...new Map(
    values
      .map((v) => v.trim())
      .filter(Boolean)
      .map((v) => [keywordIdentity(v), v]),
  ).values(),
];
export function useValidation(lead: Lead) {
  const market = lead.market;
  const key = `${scopeId(market)}:verify:${sourceKey(lead)}`;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lookupSeq = 0;
  const signal = new AbortController();
  const jobs = shallowRef<Probe[]>([]);
  const library = shallowRef<Word[]>([]);
  const draft = ref<Draft>({
    scope: lead.scope,
    seeds: lead.seeds.slice(0, 3).join('\n'),
    batch: lead.name,
    jobIds: [],
    choices: {},
    sources:
      market === 'VN'
        ? ['google_autocomplete']
        : ['google_autocomplete', 'amazon_autocomplete'],
  });
  const busy = ref(false);
  const lookupBusy = ref(false);
  const lookupError = ref('');
  const lookupKey = ref('');
  const message = ref('');
  const truncated = ref(false);
  const localWarning = ref('');
  const refresh = ref(false);
  const restoreFailed = ref(false);
  const semrush = ref(false);
  const terms = computed(() => uniq(draft.value.seeds.split(/[\n,，;；]/)));
  const signature = computed(() => JSON.stringify(terms.value));
  watch(signature, (next, previous) => {
    if (next === previous) return;
    const old = (JSON.parse(previous) as string[])[0] || '';
    const first = terms.value[0] || '';
    if (!draft.value.scope || draft.value.scope === old)
      draft.value.scope = first;
    if (
      !draft.value.batch ||
      draft.value.batch === old ||
      (old === lead.scope && draft.value.batch === lead.name && first !== old)
    )
      draft.value.batch = first.slice(0, 100);
    if (lookupKey.value !== next) {
      library.value = [];
      truncated.value = false;
      lookupError.value = '';
      lookupKey.value = '';
      semrush.value = false;
      refresh.value = false;
    }
  });
  function chooseTerm(term: string) {
    if (locked.value) return;
    draft.value.seeds = term;
    draft.value.scope = term;
    draft.value.batch = (term === lead.scope ? lead.name : term).slice(0, 100);
    chooseByScope();
  }
  function termOrigin(term: string) {
    if (lead.id === 'manual') return '手工输入';
    return lead.seeds.includes(term) ? '来自当前线索' : '手工补充';
  }
  const standalone = computed(() =>
    terms.value.map((term): Word => ({
      term,
      market,
      paths: [termOrigin(term)],
      source: '待验证短语',
    })),
  );
  const saved = computed(() => [
    ...library.value,
    ...jobs.value.flatMap((j) => j.records),
  ]);
  const available = computed(
    () => new Set(saved.value.map((w) => keywordIdentity(w.term))),
  );
  const all = computed(() =>
    mergeWords([...saved.value, ...standalone.value], market),
  );
  const active = computed(() => jobs.value.find((j) => !finished(j)));
  const matches = (term: string) => inScope(term, draft.value.scope);
  const checked = (k: string, term: string) =>
    Object.hasOwn(draft.value.choices, k)
      ? !!draft.value.choices[k]
      : matches(term);
  const included = computed(() =>
    all.value.filter((w) => checked(w.key, w.term)),
  );
  const demand = computed(() => demandIndex(included.value, market));
  const manual = computed(() =>
    included.value.filter((w) => !available.value.has(w.key)),
  );
  const stopped = computed(() =>
    jobs.value.findLast((j) => j.unknown || j.blocked || j.status === 'failed'),
  );
  const toMeasure = computed(() =>
    demand.value.rows.filter((w) => refresh.value || !!w.reason),
  );
  const locked = computed(
    () => busy.value || !!active.value || restoreFailed.value,
  );
  function setChoice(k: string, yes: boolean) {
    draft.value.choices = { ...draft.value.choices, [k]: yes };
  }
  function chooseByScope() {
    draft.value.choices = {};
    save();
  }
  function clearChoices() {
    draft.value.choices = Object.fromEntries(
      all.value.map((w) => [w.key, false]),
    );
    save();
  }
  function save() {
    try {
      sessionStorage.setItem(key, JSON.stringify(draft.value));
    } catch {
      localWarning.value =
        '浏览器禁止会话存储，关闭页面后需从监控与任务核对进度。';
    }
  }
  // Persist step changes and edits even if the tab reloads before unmount.
  watch(
    draft,
    () => {
      if (!disposed) save();
    },
    { deep: true },
  );
  function opId(payload: object) {
    const id = JSON.stringify(payload);
    const previous = draft.value.outstanding;
    if (previous?.key === id) return previous.id;
    const next = crypto.randomUUID();
    draft.value.outstanding = { key: id, id: next };
    save();
    return next;
  }
  function validateSeeds() {
    if (terms.value.length === 0 && !lead.product?.keywordIds?.length)
      return '请输入搜索短语';
    if (terms.value.length > 3 || terms.value.some((t) => t.length > 120))
      return '最多 3 个种子词，每个不超过 120 字';
    return '';
  }
  async function lookup() {
    const seq = ++lookupSeq;
    lookupError.value = validateSeeds();
    if (lookupError.value) {
      lookupKey.value = '';
      lookupBusy.value = false;
      return;
    }
    lookupBusy.value = true;
    const requestKey = signature.value;
    save();
    try {
      const data = await request<Lookup>(
        'lookup',
        market,
        {
          terms: terms.value,
          keywordIds: lead.keywordId
            ? [lead.keywordId]
            : (lead.product?.keywordIds || []).slice(0, 64),
        },
        signal.signal,
      );
      if (disposed || seq !== lookupSeq || signature.value !== requestKey)
        return;
      library.value = data.records;
      semrush.value = data.semrush;
      truncated.value = data.truncated;
      if (!data.semrush)
        draft.value.sources = draft.value.sources.filter(
          (source) => source !== 'semrush',
        );
      lookupKey.value = requestKey;
    } catch (error) {
      if (seq === lookupSeq && !disposed) lookupError.value = errorText(error);
    } finally {
      if (seq === lookupSeq) lookupBusy.value = false;
    }
  }
  async function poll() {
    clearTimeout(timer);
    const current = active.value;
    if (!current || disposed) return;
    try {
      const data = await request<Probe>(
        'result',
        market,
        { jobId: current.id },
        signal.signal,
      );
      if (disposed) return;
      jobs.value = jobs.value.map((j) => (j.id === current.id ? data : j));
      message.value = '';
      if (active.value) timer = setTimeout(poll, 2300);
    } catch (error) {
      if (!disposed)
        message.value = `${errorText(error)}。请刷新任务状态，不要重复提交。`;
    }
  }
  async function restoreJobs() {
    if (draft.value.jobIds.length === 0) return;
    busy.value = true;
    message.value = '';
    restoreFailed.value = false;
    try {
      const savedJobs: Probe[] = [];
      for (const jobId of draft.value.jobIds) {
        savedJobs.push(
          await request<Probe>('result', market, { jobId }, signal.signal),
        );
      }
      jobs.value = savedJobs;
      if (active.value) void poll();
    } catch (error) {
      restoreFailed.value = true;
      message.value = `${errorText(error)}。验证记录未完全读取，请重试。`;
    } finally {
      busy.value = false;
    }
  }
  const refreshStatus = () => (restoreFailed.value ? restoreJobs() : poll());
  function check(operation: Operation) {
    if (locked.value) return '请先核对当前任务的进度';
    if (!lookupKey.value || signature.value !== lookupKey.value)
      return '请先匹配当前搜索词，避免重复查询';
    if (draft.value.jobIds.length >= 12)
      return '本次验证已达到 12 个任务，请保存结果或重新验证';
    if (
      stopped.value &&
      (operation === 'measure' || draft.value.sources.includes('semrush'))
    )
      return '上次请求异常，请先核对任务记录。可保留已选词建立概念。';
    if (operation === 'measure') {
      if (!semrush.value) return '请先配置 Semrush 并匹配词库';
      if (toMeasure.value.length === 0)
        return '当前选中词已有可比数据。如需强制更新，请先勾选更新。';
      if (toMeasure.value.length > 16)
        return '一次最多查 16 个词，请先缩小勾选范围';
    } else {
      if (terms.value.length === 0) return '请先输入种子词';
      const invalid = validateSeeds();
      if (invalid) return invalid;
      if (draft.value.sources.length === 0) return '请选择拓词来源';
      if (!semrush.value && draft.value.sources.includes('semrush'))
        return '请先连接 Semrush 或取消该来源';
    }
    return '';
  }
  async function run(operation: Operation, budgetAcknowledged = false) {
    message.value = check(operation);
    if (message.value) return;
    const args = {
      operation,
      budgetAcknowledged,
      terms:
        operation === 'expand'
          ? terms.value
          : toMeasure.value.map((w) => w.term),
      sources: operation === 'expand' ? draft.value.sources : ['semrush'],
      refresh: operation === 'measure' && refresh.value,
    };
    busy.value = true;
    try {
      const data = await request<Probe>('submit', market, {
        ...args,
        requestId: opId(args),
      });
      draft.value.outstanding = undefined;
      draft.value.jobIds = [...new Set([...draft.value.jobIds, data.id])];
      jobs.value = [...jobs.value.filter((j) => j.id !== data.id), data];
      refresh.value = false;
      save();
      if (!finished(data)) void poll();
    } catch (error) {
      message.value = errorText(error);
    } finally {
      busy.value = false;
    }
  }
  async function promote(associate: boolean, expansionSources?: string[]) {
    if (
      locked.value ||
      lookupBusy.value ||
      lookupKey.value !== signature.value ||
      included.value.length === 0 ||
      included.value.length > 32
    )
      return;
    message.value = '';
    busy.value = true;
    const args = {
      batch: draft.value.batch.trim(),
      terms: included.value.map((w) => w.term),
      manualTerms: manual.value.map((w) => w.term),
      jobs: draft.value.jobIds,
      keywordIds: included.value.flatMap((w) => (w.id ? [w.id] : [])),
      expansionSources,
      origin: lead.source,
      productId: associate ? lead.product?.id : undefined,
    };
    try {
      const data = await request<{ batch: string; jobId?: string }>(
        'promote',
        market,
        {
          ...args,
          requestId: opId(args),
        },
      );
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* storage is optional */
      }
      cloudWorkspace.taskRevision = `selection:${Date.now()}`;
      disposed = true;
      return data;
    } catch (error) {
      message.value = errorText(error);
    } finally {
      busy.value = false;
    }
  }
  function reset() {
    if (active.value || busy.value) return;
    refresh.value = false;
    draft.value.step = 1;
    draft.value.jobIds = [];
    draft.value.outstanding = undefined;
    draft.value.choices = {};
    jobs.value = [];
    restoreFailed.value = false;
    message.value = '';
    save();
    void lookup();
  }
  onMounted(() => {
    try {
      const value = sessionStorage.getItem(key);
      if (value) {
        const restored = JSON.parse(value) as Draft;
        if (
          Array.isArray(restored.jobIds) &&
          Array.isArray(restored.sources) &&
          typeof restored.seeds === 'string' &&
          typeof restored.scope === 'string' &&
          typeof restored.batch === 'string' &&
          restored.choices
        )
          draft.value = {
            ...restored,
            step: [1, 2, 3, 4].includes(restored.step ?? 0) ? restored.step : 1,
          };
      }
    } catch {
      localWarning.value = '本次使用新的验证记录。';
    }
    if (terms.value.length > 0 || lead.product?.keywordIds?.length)
      void lookup();
    void restoreJobs();
  });
  onUnmounted(() => {
    if (!disposed) save();
    disposed = true;
    signal.abort();
    clearTimeout(timer);
  });
  return {
    draft,
    jobs,
    active,
    included,
    manual,
    stopped,
    all,
    matched: matches,
    checked,
    setChoice,
    chooseByScope,
    clearChoices,
    chooseTerm,
    demand,
    locked,
    message,
    lookupError,
    lookupBusy,
    lookup,
    restoreFailed,
    refreshStatus,
    refresh,
    semrush,
    signature,
    truncated,
    terms,
    lookupKey,
    toMeasure,
    check,
    run,
    promote,
    reset,
    localWarning,
    busy,
  };
}
