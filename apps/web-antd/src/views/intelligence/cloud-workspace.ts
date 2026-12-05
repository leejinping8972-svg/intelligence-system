import type { Keyword, Task } from './data';
import type { KeywordResearchInput } from './keyword-research';

import { reactive, ref, toRaw } from 'vue';

import { state } from './data';
import { RequestFlight } from './request-flight';
import { adminRequest, leaveSession, serverMode, session } from './session';
import { createWorkspaceChangeTracker } from './workspace-change-tracker';
import {
  createWorkspaceReadClient,
  workspaceReadActions,
} from './workspace-read-client';
import { isWorkspaceSyncKey } from './workspace-sync-keys';

const workspaceReads = createWorkspaceReadClient();

export const cloudWorkspace = reactive({
  publishedRevision: '',
  keywordReviewRevision: 0,
  indexing: false,
  ready: false,
  syncing: false,
  submitting: false,
  error: '',
  lastSynced: '',
  active: 0,
  taskRevision: '',
});
const known = new Map<string, string>();
const pending = new Map<string, Record<string, unknown>>();
const businessKnown = new Map<string, string>();
const businessPending = new Map<string, unknown>();
const collections = [
  'sites',
  'products',
  'ads',
  'reviews',
  'monitors',
  'imports',
  'audit',
] as const;
function businessEntries() {
  const entries = new Map<string, unknown>();
  for (const collection of collections)
    for (const item of state[collection]) {
      const record = item as unknown as Record<string, unknown>;
      if (record.dataNature === 'demo') continue;
      const id = record.id || record.productId;
      if (id) entries.set(`${collection}:${id}`, item);
    }
  for (const task of state.tasks)
    if (!task.cloudJobId && task.mode !== 'demo')
      entries.set(`legacyTasks:${task.id}`, task);
  if (!serverMode || session.user?.role === 'admin') {
    entries.set('branding:main', state.branding);
    entries.set(
      'preferences:main',
      Object.fromEntries(
        Object.entries(state.settings).filter(
          ([key]) => !['researchAccessKey', 'researchApiUrl'].includes(key),
        ),
      ),
    );
  }
  return entries;
}
function stringify(value: unknown) {
  // Snapshots are taken outside reactive effects. Reading raw data avoids
  // allocating dependency links for every property while serializing it.
  return JSON.stringify(toRaw(value));
}
function trackingEntries() {
  const entries = businessEntries();
  if (entries.has('preferences:main'))
    entries.set('preferences:main', state.settings);
  return entries as Map<string, object>;
}
function businessValue(key: string, value: object) {
  return key === 'preferences:main'
    ? Object.fromEntries(
        Object.entries(value).filter(
          ([field]) => !['researchAccessKey', 'researchApiUrl'].includes(field),
        ),
      )
    : value;
}
const applying = ref(false);
const readMode = ref<'legacy' | 'monitor' | 'paged' | 'tasks'>('paged');
export function setWorkspaceReadMode(
  mode: 'legacy' | 'monitor' | 'paged' | 'tasks',
) {
  if (readMode.value === mode) return;
  readMode.value = mode;
}
function changedFields(previous: string | undefined, value: unknown) {
  if (!previous || !value || typeof value !== 'object') return value;
  const old = JSON.parse(previous);
  return Object.fromEntries(
    Object.entries(value).filter(
      ([key, next]) =>
        ![
          'assessment',
          'coreSummary',
          'decisionTags',
          'linkedSite',
          'listSummary',
          'productCount',
          'score',
          'trendCalendarSummary',
          'trendRollingSummary',
          'trendSummary',
        ].includes(key) && JSON.stringify(old[key]) !== JSON.stringify(next),
    ),
  );
}
export function applyWorkspaceRecords(
  collection: 'ads' | 'keywords' | 'products' | 'sites',
  records: unknown[],
) {
  const tracker = collection === 'keywords' ? keywordChanges : businessChanges;
  tracker.capture(
    records.map((record) => {
      const { id } = record as Keyword;
      return collection === 'keywords' ? id : `${collection}:${id}`;
    }),
  );
  applying.value = true;
  try {
    const stored = state[collection] as unknown as Keyword[];
    const byId = new Map(stored.map((record) => [record.id, record]));
    for (const incoming of records) {
      const record = incoming as Keyword;
      const previous = byId.get(record.id);
      const localPatch =
        collection === 'keywords'
          ? pending.get(record.id)
          : businessPending.get(`${collection}:${record.id}`);
      const merged = {
        ...record,
        ...(localPatch && typeof localPatch === 'object' ? localPatch : {}),
      };
      if (previous?.listSummary === false && record.listSummary) {
        // A compact page refresh must not truncate an already opened detail.
        const full = previous as unknown as Record<string, unknown>;
        const next = merged as unknown as Record<string, unknown>;
        for (const key of [
          'series',
          'trendPoints',
          'ingredientInsights',
          'benefits',
          'benefitEvidence',
          'decisionData',
          'sourceContent',
          'coreEvidence',
          'copy',
          'imageUrls',
          'videoUrls',
          'videoPosterUrls',
        ])
          if (full[key] !== undefined) next[key] = full[key];
        merged.listSummary = false;
      }
      if (previous) Object.assign(previous, merged);
      else {
        stored.push(merged);
        byId.set(record.id, stored.at(-1)!);
      }
      if (collection === 'keywords')
        known.set(record.id, stringify(editable(record)));
      else
        businessKnown.set(
          `${collection}:${record.id}`,
          stringify(previous || merged),
        );
    }
  } finally {
    applying.value = false;
    tracker.acceptRemote();
  }
}
export async function loadWorkspaceDetail(
  collection: 'ads' | 'keywords' | 'products' | 'sites',
  id: string,
) {
  if (!serverMode || !id) return;
  const result = await cloudRequest<{ record: unknown }>(
    'server_workspace_detail',
    { collection, id },
  );
  applyWorkspaceRecords(collection, [result.record]);
}
let revisions: Record<string, string> = {};
const revisionCacheKey = 'intelligence-workspace-revisions-v1';
function workspaceFingerprint() {
  const content = JSON.stringify([
    state.keywords.filter((record) => record.dataNature !== 'demo'),
    [...businessEntries()],
  ]);
  let hash = 2_166_136_261;
  for (const character of content) {
    hash ^= character.codePointAt(0) || 0;
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(36);
}
const workspaceShape = () => ({
  ads: state.ads.length,
  audit: state.audit.length,
  imports: state.imports.length,
  keywords: state.keywords.length,
  monitors: state.monitors.length,
  products: state.products.length,
  reviews: state.reviews.length,
  sites: state.sites.length,
  tasks: state.tasks.length,
  fingerprint: workspaceFingerprint(),
});
function restoreCachedRevisions(scope: string) {
  try {
    const cached = JSON.parse(localStorage.getItem(revisionCacheKey) || 'null');
    if (
      cached?.scope === scope &&
      cached.revisions &&
      JSON.stringify(cached.shape) === JSON.stringify(workspaceShape())
    )
      return cached.revisions as Record<string, string>;
  } catch {
    // A corrupt or unavailable cache only causes a full safe refresh.
  }
  return {};
}
function storeCachedRevisions(scope: string) {
  try {
    localStorage.setItem(
      revisionCacheKey,
      JSON.stringify({ scope, revisions, shape: workspaceShape() }),
    );
  } catch {
    // The workspace itself remains usable when browser storage is unavailable.
  }
}
const syncFlight = new RequestFlight<void>();
const submissionFlights = new Map<string, Promise<ResearchSubmission>>();
interface ResearchSubmission {
  jobId: string;
  tasks: Task[];
  acceptedKeywords?: number;
  reused?: boolean;
  filteredKeywords?: string[];
}
let clearing = false;
let initialized = '';
const pendingSubmissions = new Map<string, string>();
let activeSubmissions = 0;
const businessChanges = createWorkspaceChangeTracker({
  entries: trackingEntries,
  changed(key, _record, value) {
    if (applying.value || !cloudWorkspace.ready) return;
    if (businessKnown.get(key) !== value) {
      const next = JSON.parse(value);
      const patch =
        serverMode && readMode.value !== 'legacy'
          ? {
              ...(businessPending.get(key) as object),
              ...(changedFields(businessKnown.get(key), next) as object),
            }
          : next;
      if (patch && Object.keys(patch).length > 0)
        businessPending.set(key, patch);
      else businessKnown.set(key, value);
    }
  },
  removed(key) {
    if (
      !applying.value &&
      cloudWorkspace.ready &&
      businessKnown.has(key) &&
      isWorkspaceSyncKey(key) &&
      (!serverMode ||
        session.user?.role === 'admin' ||
        !/^(branding|preferences):/.test(key))
    )
      businessPending.set(key, null);
  },
  select: (key, record) => businessValue(key, record),
  snapshot: (key, record) => stringify(businessValue(key, toRaw(record))),
});
const editable = (record: Keyword) => ({
  termZh: record.termZh || '',
  favorite: record.favorite,
  reviewStatus: record.reviewStatus || 'pending',
  reviewNote: record.reviewNote || '',
  metrics: record.metrics || null,
});
export async function cloudRequest<T>(
  action: string,
  input: Record<string, unknown> = {},
  options: {
    signal?: AbortSignal;
    priority?: 'background' | 'foreground';
  } = {},
): Promise<T> {
  // A first workspace sync can contain years of products and evidence. The
  // gateway compresses the response, but a slower connection may still need
  // longer than the default interactive request timeout.
  if (serverMode) {
    let timeout = 30_000;
    if (action === 'server_workspace_delta') timeout = 90_000;
    else if (action === 'server_product_resource_categories') timeout = 120_000;
    if (workspaceReadActions.has(action)) {
      const key = JSON.stringify([
        session.user?.id,
        action,
        input,
        action === 'server_workspace_list' && input.collection === 'keywords'
          ? cloudWorkspace.keywordReviewRevision
          : undefined,
      ]);
      try {
        return await workspaceReads.run(
          key,
          (signal) => adminRequest<T>(action, input, timeout, signal),
          {
            ...options,
            priority:
              options.priority ||
              (action === 'server_workspace_list'
                ? 'foreground'
                : 'background'),
          },
        );
      } catch (error) {
        if (error instanceof Error && error.name === 'TimeoutError')
          throw new Error('数据读取超时，请重试；已加载的内容会继续保留', {
            cause: error,
          });
        throw error;
      }
    }
    try {
      return await (options.signal
        ? adminRequest<T>(action, input, timeout, options.signal)
        : adminRequest<T>(action, input, timeout));
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError')
        throw new Error(
          action === 'server_resume_partial'
            ? '继续采集请求超时，后台可能已接收；请刷新任务状态后确认，避免重复提交'
            : '请求超时，请稍后刷新状态；已加载的内容会继续保留',
          { cause: error },
        );
      throw error;
    }
  }
  const { researchApiUrl, researchAccessKey } = state.settings;
  if (!researchApiUrl || !researchAccessKey)
    throw new Error('请先配置研究服务地址和访问码');
  if (new URL(researchApiUrl).protocol !== 'https:')
    throw new Error('云端业务服务需通过HTTPS访问');
  const response = await fetch(researchApiUrl.replace(/\/$/, ''), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-research-key': researchAccessKey,
    },
    body: JSON.stringify({ ...input, action }),
    signal: AbortSignal.timeout(30_000),
  });
  const result = await response.json();
  if (!response.ok) {
    if (serverMode && response.status === 401) leaveSession();
    throw new Error(result.error || `云端业务服务HTTP ${response.status}`);
  }
  return result as T;
}
const keywordChanges = createWorkspaceChangeTracker({
  entries: () => new Map(state.keywords.map((record) => [record.id, record])),
  changed(id, _record, snapshot) {
    if (applying.value || !known.has(id)) return;
    if (known.get(id) !== snapshot) pending.set(id, JSON.parse(snapshot));
  },
  select: (_id, record) => editable(record as Keyword),
  snapshot: (_id, record) => stringify(editable(toRaw(record) as Keyword)),
});
async function flushWorkspaceChanges() {
  await Promise.all([businessChanges.flush(), keywordChanges.flush()]);
}
export function syncCloudWorkspace() {
  return syncFlight.run(runCloudSync);
}
export async function saveKeywordReviews(
  ids: string[],
  status: 'excluded' | 'pending' | 'selected',
) {
  const keys = [...new Set(ids)];
  if (!keys.length) throw new Error('请先选择关键词');
  const connected =
    serverMode ||
    !!(state.settings.researchApiUrl && state.settings.researchAccessKey);
  // Finish initialization / an existing background save before queuing this edit.
  if (connected) await syncCloudWorkspace();
  const byId = new Map(state.keywords.map((record) => [record.id, record]));
  const records = keys.map((id) => byId.get(id));
  if (records.some((record) => !record || record.dataNature === 'demo'))
    throw new Error('部分关键词已变化，请刷新后重新选择');
  for (const record of records) {
    record!.reviewStatus = status;
    if (connected)
      pending.set(record!.id, {
        ...pending.get(record!.id),
        reviewStatus: status,
      });
  }
  if (!connected) return;
  // A shared flight may already have passed its upload phase; a bulk selection
  // may also exceed the 100-record request limit. Await all selected edits.
  await flushWorkspaceChanges();
  while (keys.some((id) => pending.has(id))) {
    await syncCloudWorkspace();
    await flushWorkspaceChanges();
  }
}
interface KeywordPatchResult {
  reviewUpdates?: Array<{
    id: string;
    reviewStatus: 'excluded' | 'pending' | 'selected';
  }>;
}
function applyConfirmedKeywordReviews(
  result: KeywordPatchResult,
  updates: Array<{ patch: Record<string, unknown> }>,
) {
  // A review save updates the live projection without publishing the global
  // index. Invalidate list reads only after the server accepts this batch.
  if (updates.some(({ patch }) => patch.reviewStatus))
    cloudWorkspace.keywordReviewRevision += 1;
  if (!result.reviewUpdates?.length) return;
  keywordChanges.capture(result.reviewUpdates.map((update) => update.id));
  const records = new Map(state.keywords.map((record) => [record.id, record]));
  const confirmed: Keyword[] = [];
  for (const update of result.reviewUpdates) {
    const record = records.get(update.id);
    if (record) {
      const local = pending.get(update.id);
      const baseline = known.get(update.id);
      // A concurrent note/favorite edit carries a complete editable snapshot.
      // Preserve those edits without resending its unchanged old review choice.
      if (local && baseline && local.reviewStatus === JSON.parse(baseline).reviewStatus)
        pending.set(update.id, { ...local, reviewStatus: update.reviewStatus });
      confirmed.push({ ...toRaw(record), reviewStatus: update.reviewStatus });
    }
  }
  // The server also removes historical spellings of the same keyword. Accept
  // those saved choices without making the change tracker upload them again.
  applyWorkspaceRecords('keywords', confirmed);
}
async function runCloudSync() {
  if (serverMode && readMode.value !== 'legacy') return runPagedSync();
  if (
    cloudWorkspace.syncing ||
    clearing ||
    (!serverMode &&
      (!state.settings.researchAccessKey || !state.settings.researchApiUrl))
  )
    return;
  cloudWorkspace.syncing = true;
  try {
    const scope = serverMode
      ? `server:${session.user?.id || ''}`
      : `${state.settings.researchApiUrl}|${state.settings.researchAccessKey}`;
    if (initialized !== scope) {
      if (!serverMode) await cloudRequest('server_status');
      let clientId = localStorage.getItem('intelligence-cloud-client-id');
      if (!clientId) {
        clientId = crypto.randomUUID();
        localStorage.setItem('intelligence-cloud-client-id', clientId);
      }
      const local = state.keywords.filter(
        (record) => record.dataNature !== 'demo',
      );
      if (!serverMode && local.length > 1000)
        throw new Error('本机超过1000个关键词，请先导出备份并分批迁移');
      const migration = serverMode
        ? { initialized: false }
        : await cloudRequest<{ initialized: boolean }>(
            'server_import_keywords',
            {
              clientId,
              keywords: local,
            },
          );
      const entries = [...businessEntries()].map(([key, value]) => ({
        key,
        value,
      }));
      for (
        let index = 0;
        migration.initialized && index < entries.length;
        index += 1000
      )
        await cloudRequest('server_workspace_sync', {
          entries: entries.slice(index, index + 1000),
          importOnly: true,
        });
      initialized = scope;
      known.clear();
      businessKnown.clear();
      businessChanges.reset();
      keywordChanges.reset();
      revisions = restoreCachedRevisions(scope);
      if (Object.keys(revisions).length > 0) {
        for (const record of state.keywords)
          known.set(record.id, stringify(editable(record)));
        for (const [key, value] of businessEntries())
          businessKnown.set(key, stringify(value));
        cloudWorkspace.ready = true;
      }
    }
    await flushWorkspaceChanges();
    if (pending.size > 0) {
      const updates = [...pending]
        .slice(0, 100)
        .map(([id, patch]) => ({ id, patch }));
      const result = await cloudRequest<KeywordPatchResult>('server_patch_keywords', { updates });
      for (const { id, patch } of updates) {
        known.set(id, stringify(patch));
        if (JSON.stringify(pending.get(id)) === JSON.stringify(patch))
          pending.delete(id);
      }
      applyConfirmedKeywordReviews(result, updates);
    }
    if (businessPending.size > 0) {
      const entries = [...businessPending]
        .slice(0, 1000)
        .map(([key, value]) => ({ key, value }));
      await cloudRequest('server_workspace_sync', { entries });
      for (const { key, value } of entries) {
        if (JSON.stringify(businessPending.get(key)) === JSON.stringify(value))
          businessPending.delete(key);
        if (value === null) businessKnown.delete(key);
        else businessKnown.set(key, stringify(value));
      }
    }
    const snapshot = serverMode
      ? await cloudRequest<{
          business?: { entries: Array<{ key: string; value: unknown }> };
          keywords?: Keyword[];
          tasks?: Task[];
          revisions: Record<string, string>;
          generatedAt: string;
        }>('server_workspace_delta', { revisions })
      : await Promise.all([
          cloudRequest<{ entries: Array<{ key: string; value: unknown }> }>(
            'server_workspace_snapshot',
          ),
          cloudRequest<{
            keywords: Keyword[];
            tasks: Task[];
            generatedAt: string;
          }>('server_snapshot'),
        ]).then(([business, snapshot]) => ({
          ...snapshot,
          business,
          revisions: {} as Record<string, string>,
        }));
    await flushWorkspaceChanges();
    const business = snapshot.business;
    applying.value = true;

    try {
      if (business) {
        const entries = new Map(
          business.entries
            .filter(({ key }) => isWorkspaceSyncKey(key))
            .map(({ key, value }) => [key, value]),
        );
        businessKnown.clear();
        for (const [key, value] of entries)
          if (
            !serverMode ||
            session.user?.role === 'admin' ||
            !/^(branding|preferences):/.test(key)
          )
            businessKnown.set(key, stringify(value));
        for (const [key, value] of businessPending) {
          if (value === null) entries.delete(key);
          else entries.set(key, value);
        }
        for (const collection of collections) {
          const values = [...entries]
            .filter(([key]) => key.startsWith(`${collection}:`))
            .map(([, value]) => value);
          (state[collection] as unknown[]).splice(
            0,
            state[collection].length,
            ...values,
          );
        }
        for (const [key, value] of entries)
          if (key.startsWith('legacyTasks:')) {
            const task = value as Task;
            const current = state.tasks.find((item) => item.id === task.id);
            if (current) Object.assign(current, task);
            else state.tasks.push(task);
          }
        if (entries.has('branding:main'))
          Object.assign(state.branding, entries.get('branding:main'));
        if (serverMode && state.branding.logo === '/hci-logo.svg')
          state.branding.logo = `${import.meta.env.BASE_URL}hci-logo.svg`;
        if (entries.has('preferences:main'))
          Object.assign(state.settings, entries.get('preferences:main'));
      }
      if (snapshot.keywords) {
        const currentKeywords = new Map(
          state.keywords.map((record) => [record.id, record]),
        );
        const next = snapshot.keywords.map((record) => {
          const local = currentKeywords.get(record.id);
          const merged = {
            ...record,
            ...pending.get(record.id),
          } as Keyword;
          known.set(record.id, stringify(editable(record)));
          if (local) {
            Object.assign(local, merged);
            return local;
          }
          return merged;
        });
        state.keywords.splice(0, state.keywords.length, ...next);
      }
      if (snapshot.tasks) {
        cloudWorkspace.taskRevision =
          snapshot.revisions.tasks || snapshot.generatedAt;
        const currentTasks = new Map(
          state.tasks.map((task) => [task.id, task]),
        );
        for (const task of snapshot.tasks) {
          const current = currentTasks.get(task.id);
          if (current) Object.assign(current, task);
          else state.tasks.unshift(task);
        }
        const taskIds = new Set(snapshot.tasks.map((task) => task.id));
        state.tasks = state.tasks.filter(
          (task) => !task.cloudJobId || taskIds.has(task.id),
        );
      }
      revisions = snapshot.revisions;
      storeCachedRevisions(scope);
    } finally {
      applying.value = false;
      businessChanges.acceptRemote();
      keywordChanges.acceptRemote();
    }
    cloudWorkspace.active = new Set(
      state.tasks
        .filter(
          (task) =>
            task.cloudJobId && ['queued', 'running'].includes(task.status),
        )
        .map((task) => task.cloudJobId),
    ).size;
    cloudWorkspace.ready = true;
    cloudWorkspace.error = '';
    cloudWorkspace.lastSynced = snapshot.generatedAt;
  } catch (error) {
    cloudWorkspace.error =
      error instanceof Error ? error.message : '云端同步失败';
    throw error;
  } finally {
    cloudWorkspace.syncing = false;
  }
}
let pagedScope = '';
let monitorRevision = '';
async function runPagedSync() {
  if (clearing) return;
  cloudWorkspace.syncing = true;
  try {
    const scope = session.user?.id || '';
    if (pagedScope !== scope) {
      known.clear();
      pending.clear();
      businessKnown.clear();
      businessPending.clear();
      businessChanges.reset();
      keywordChanges.reset();
      monitorRevision = '';
      pagedScope = scope;
    }
    await flushWorkspaceChanges();
    if (pending.size > 0) {
      const updates = [...pending]
        .slice(0, 100)
        .map(([id, patch]) => ({ id, patch }));
      const result = await cloudRequest<KeywordPatchResult>('server_patch_keywords', { updates });
      for (const { id, patch } of updates) {
        if (JSON.stringify(pending.get(id)) === JSON.stringify(patch))
          pending.delete(id);
        known.set(id, stringify(patch));
      }
      applyConfirmedKeywordReviews(result, updates);
    }
    if (businessPending.size > 0) {
      const entries = [...businessPending]
        .slice(0, 1000)
        .map(([key, value]) => ({ key, value }));
      await cloudRequest('server_workspace_sync', { entries, patch: true });
      const currentEntries = businessEntries();
      for (const { key, value } of entries) {
        if (JSON.stringify(businessPending.get(key)) === JSON.stringify(value))
          businessPending.delete(key);
        if (value === null) businessKnown.delete(key);
        else {
          const current = currentEntries.get(key);
          businessKnown.set(key, stringify(current));
        }
      }
    }
    const monitorSnapshot =
      readMode.value === 'monitor'
        ? cloudRequest<{
            revision: string;
            entries?: Array<{ key: string; value: object }>;
            products?: unknown[];
          }>('server_monitor_workspace', { revision: monitorRevision })
        : Promise.resolve(undefined);
    const [result, monitor] = await Promise.all([
      cloudRequest<{
        entries: Array<{ key: string; value: object }>;
        revisions: Record<string, string>;
        active: number;
        generatedAt: string;
        indexing: boolean;
      }>('server_workspace_bootstrap'),
      monitorSnapshot,
    ]);
    if (monitor?.products?.length)
      applyWorkspaceRecords('products', monitor.products);
    const taskSnapshot =
      readMode.value === 'tasks'
        ? await cloudRequest<{
            tasks?: Task[];
            revisions: Record<string, string>;
          }>('server_workspace_delta', { channels: ['tasks'], revisions })
        : undefined;
    await flushWorkspaceChanges();
    applying.value = true;
    try {
      for (const { key, value } of result.entries) {
        if (!businessPending.has(key)) {
          if (key === 'branding:main') Object.assign(state.branding, value);
          if (key === 'preferences:main') Object.assign(state.settings, value);
          businessKnown.set(
            key,
            stringify(
              businessValue(
                key,
                key === 'branding:main' ? state.branding : state.settings,
              ),
            ),
          );
        }
      }
      for (const [key, value] of [
        ['branding:main', state.branding],
        ['preferences:main', state.settings],
      ] as const)
        if (!businessKnown.has(key) && !businessPending.has(key))
          businessKnown.set(key, stringify(value));
      if (monitor?.entries) {
        for (const collection of ['monitors', 'audit'] as const) {
          const incoming = monitor.entries.filter((entry) =>
            entry.key.startsWith(`${collection}:`),
          );
          for (const key of businessKnown.keys())
            if (key.startsWith(`${collection}:`)) businessKnown.delete(key);
          const values = new Map(
            incoming.map((entry) => [entry.key, entry.value]),
          );
          for (const entry of incoming)
            businessKnown.set(entry.key, stringify(entry.value));
          for (const [key, value] of businessPending)
            if (key.startsWith(`${collection}:`)) {
              if (value === null) values.delete(key);
              else
                values.set(key, { ...values.get(key), ...(value as object) });
            }
          (state[collection] as unknown[]).splice(
            0,
            state[collection].length,
            ...values.values(),
          );
        }
        for (const entry of monitor.entries.filter((entry) =>
          entry.key.startsWith('legacyTasks:'),
        )) {
          const task = entry.value as Task;
          const existing = state.tasks.find((item) => item.id === task.id);
          if (existing) Object.assign(existing, task);
          else state.tasks.push(task);
        }
        monitorRevision = monitor.revision;
      }
      if (readMode.value === 'monitor')
        cloudWorkspace.taskRevision = result.revisions.tasks || '';
      if (taskSnapshot) {
        const tasks = taskSnapshot;
        if (tasks.tasks) {
          state.tasks = [
            ...state.tasks.filter((t) => !t.cloudJobId),
            ...tasks.tasks,
          ];
          cloudWorkspace.taskRevision = tasks.revisions.tasks || '';
        }
        revisions = tasks.revisions;
      }
    } finally {
      applying.value = false;
      businessChanges.acceptRemote();
      keywordChanges.acceptRemote();
    }
    cloudWorkspace.publishedRevision = result.revisions.published || '';
    cloudWorkspace.indexing = result.indexing;
    cloudWorkspace.active = result.active;
    cloudWorkspace.ready = true;
    cloudWorkspace.error = '';
    cloudWorkspace.lastSynced = result.generatedAt;
  } catch (error) {
    cloudWorkspace.error =
      error instanceof Error ? error.message : '云端保存或状态读取失败';
    throw error;
  } finally {
    cloudWorkspace.syncing = false;
  }
}
export function submitCloudResearch(
  input: Omit<KeywordResearchInput, 'signal'>,
  existingRecords?: Keyword[],
) {
  const key = JSON.stringify({ input, existingRecords });
  const pending = submissionFlights.get(key);
  if (pending) return pending;
  const result = doSubmitCloudResearch(input, existingRecords);
  submissionFlights.set(key, result);
  void result.finally(() => submissionFlights.delete(key)).catch(() => {});
  return result;
}
async function doSubmitCloudResearch(
  input: Omit<KeywordResearchInput, 'signal'>,
  existingRecords?: Keyword[],
) {
  const payload = {
    seeds: input.seeds,
    markets: input.markets,
    ...(input.batch?.trim() ? { batch: input.batch.trim() } : {}),
    ...(input.conceptTask?.trim() ? { conceptTask: input.conceptTask.trim() } : {}),
    sources: input.sources,
    depth: input.depth,
    limit: input.limit ?? 0,
    ...(existingRecords
      ? {
          expectedKeywordCount:
            input.expectedKeywordCount ?? existingRecords.length,
        }
      : {}),
    sorftimeRequestLimit: input.sorftimeRequestLimit,
    ...(input.semrushRefreshMetrics === true
      ? { semrushRefreshMetrics: true }
      : {}),
    ...(input.socialTrends ? { socialTrends: input.socialTrends } : {}),
    ...(existingRecords ? { existingRecords } : {}),
  };
  const signature = JSON.stringify(payload);
  const requestId = pendingSubmissions.get(signature) || crypto.randomUUID();
  pendingSubmissions.set(signature, requestId);
  activeSubmissions++;
  cloudWorkspace.submitting = true;
  try {
    const result = await cloudRequest<ResearchSubmission>('server_submit', {
      input: payload,
      requestId,
    });
    if (
      existingRecords &&
      result.acceptedKeywords !== undefined &&
      result.acceptedKeywords !== payload.expectedKeywordCount
    )
      throw new Error(
        `后台接收数量${result.acceptedKeywords}与勾选数量${payload.expectedKeywordCount}不一致。请勿重复提交，任务编号：${result.jobId}`,
      );
    pendingSubmissions.delete(signature);
    for (const task of result.tasks)
      if (!state.tasks.some((item) => item.id === task.id))
        state.tasks.unshift(task);
    cloudWorkspace.ready = true;
    cloudWorkspace.active = new Set(
      state.tasks
        .filter(
          (task) =>
            task.cloudJobId && ['queued', 'running'].includes(task.status),
        )
        .map((task) => task.cloudJobId),
    ).size;
    cloudWorkspace.error = '';
    cloudWorkspace.taskRevision = `submitted:${result.jobId}`;
    void syncCloudWorkspace().catch(() => {});
    return result;
  } finally {
    cloudWorkspace.submitting = --activeSubmissions > 0;
  }
}
export async function cancelCloudJob(jobId: string) {
  await cloudRequest('server_cancel', { jobId });
  for (const task of state.tasks)
    if (task.cloudJobId === jobId) task.status = 'cancelled';
  cloudWorkspace.taskRevision = `action:${Date.now()}`;
  void syncCloudWorkspace().catch(() => {});
}
const resumeFlights = new Map<string, Promise<unknown>>();
export async function resumePartialCloudJob(
  jobId: string,
  retryFailures = false,
) {
  const existing = resumeFlights.get(jobId);
  if (existing) return existing;
  const flight = cloudRequest<{ status?: Task['status'] }>(
    'server_resume_partial',
    { jobId, retryFailures },
  ).then((result) => {
    for (const task of state.tasks)
      if (task.cloudJobId === jobId) task.status = result.status || 'queued';
    cloudWorkspace.taskRevision = `action:${Date.now()}`;
    void syncCloudWorkspace().catch(() => {});
    return result;
  });
  resumeFlights.set(jobId, flight);
  void flight.finally(() => resumeFlights.delete(jobId)).catch(() => {});
  return flight;
}
let enrichmentRequest: undefined | { signature: string; requestId: string };
export async function submitCloudEnrichment(
  kind: 'metrics' | 'sites',
  keywordIds: string[],
  maxSites = 10,
) {
  while (cloudWorkspace.syncing)
    await new Promise((resolve) => setTimeout(resolve, 100));
  await syncCloudWorkspace();
  if (cloudWorkspace.error) throw new Error(cloudWorkspace.error);
  const signature = JSON.stringify({
    kind,
    keywordIds: keywordIds.toSorted(),
    maxSites,
  });
  if (enrichmentRequest?.signature !== signature)
    enrichmentRequest = { signature, requestId: crypto.randomUUID() };
  const result = await cloudRequest<{ jobId: string; tasks: Task[] }>(
    'server_submit_enrichment',
    { kind, keywordIds, maxSites, requestId: enrichmentRequest.requestId },
  );
  enrichmentRequest = undefined;
  for (const task of result.tasks)
    if (!state.tasks.some((t) => t.id === task.id)) state.tasks.unshift(task);
  await syncCloudWorkspace();
  return result;
}
export async function retryCloudTrends(jobId: string) {
  const result = await cloudRequest<{ jobId: string; tasks: Task[] }>(
    'server_retry_trends',
    { jobId, requestId: crypto.randomUUID() },
  );
  await syncCloudWorkspace();
  return result;
}
export async function clearCloudKeywords() {
  clearing = true;
  try {
    while (cloudWorkspace.syncing)
      await new Promise((resolve) => setTimeout(resolve, 100));
    await cloudRequest('server_clear_keywords', {
      confirm: 'clear-keyword-results',
    });
    known.clear();
    pending.clear();
    businessKnown.clear();
    businessPending.clear();
  } finally {
    clearing = false;
  }
}
let lastPoll = 0;
let timer: ReturnType<typeof setInterval> | undefined;
export function startCloudSync() {
  void syncCloudWorkspace().catch(() => {});
  if (timer) return;
  timer = setInterval(() => {
    if (document.visibilityState === 'hidden') return;
    const idle =
      cloudWorkspace.active === 0 &&
      pending.size === 0 &&
      businessPending.size === 0;
    if (idle && Date.now() - lastPoll < 30_000) return;
    lastPoll = Date.now();
    void syncCloudWorkspace().catch(() => {});
  }, 5000);
}
export function stopCloudSync() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
