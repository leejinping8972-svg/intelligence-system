import type { InjectionKey, Ref } from 'vue';

import type { Market, Product } from '../data';
import type { Word } from './demand';
import type { Costs, DecisionStage, Lead, LeadKind } from './leads';

import { inject, provide, ref, watch } from 'vue';

import { cloudRequest } from '../cloud-workspace';
import { state } from '../data';
import { serverMode, session } from '../session';

export interface Pin {
  type: LeadKind;
  id: string;
  title: string;
  seed: string;
  at: string;
}
export interface Decision {
  id: string;
  title: string;
  currency: string;
  stage: DecisionStage;
  note: string;
  at: string;
  costs: Costs | null;
  history: Pick<Decision, 'at' | 'note' | 'stage'>[];
}
interface Board {
  pins: Pin[];
  decisions: Decision[];
  revision: number;
}
export interface Probe {
  id: string;
  market: Market;
  status: string;
  operation: 'expand' | 'measure';
  terms: string[];
  done: number;
  total: number;
  records: Word[];
  failures: string[];
  units: number;
  cached: number;
  unknown: number;
  blocked: boolean;
  createdAt: string;
}
export interface Lookup {
  records: Word[];
  semrush: boolean;
  truncated: boolean;
}
export interface Concept {
  historical?: boolean;
  batch: string;
  records: Word[];
  origin?: {
    productId?: string;
    at: string;
    description: string;
    evidence: { id: string; term: string; paths: string[] }[];
  };
}
export interface Page<T> {
  rows: T[];
  page: number;
  total: number;
  pageSize: number;
  indexing?: boolean;
  pendingConcept?: boolean;
}
export const errorText = (e: unknown) =>
  e instanceof Error ? e.message : '读取失败，请重试';
export const request = <T>(
  action: string,
  market: Market,
  data: Record<string, unknown> = {},
  signal?: AbortSignal,
) =>
  cloudRequest<T>(
    `server_selection_${action}`,
    { ...data, market },
    { signal },
  );
export function list<T>(
  collection: string,
  market: Market,
  data: Record<string, unknown> = {},
  signal?: AbortSignal,
) {
  return cloudRequest<Page<T>>(
    'server_workspace_list',
    { collection, market, page: 1, pageSize: 25, ...data },
    { signal },
  );
}
export async function savedProducts(
  ids: string[],
  market: Market,
  signal?: AbortSignal,
) {
  if (ids.length === 0) return [];
  const data = await cloudRequest<{ rows: Product[] }>(
    'server_workspace_export',
    { collection: 'products', ids: [...new Set(ids)].slice(0, 50) },
    { signal },
  );
  return data.rows.filter((p) => p.market === market);
}
export const finished = (p: Probe) =>
  ['cancelled', 'completed', 'failed', 'partial'].includes(p.status);
export const scopeId = (market: Market) =>
  `selection:${String(session.user?.id || 'local')}:${market}`;
const blank = (): Board => ({ pins: [], decisions: [], revision: 0 });
function createContext(market: Ref<Market>, active: Ref<boolean>) {
  const detail = ref<string>();
  const openProduct = (id: string) => {
    detail.value = id;
  };
  const board = ref<Board>(blank());
  const boardError = ref('');
  const saving = ref(false);
  const boardBusy = ref(false);
  let revision = 0;
  async function load() {
    const key = ++revision;
    const m = market.value;
    boardBusy.value = true;
    boardError.value = '';
    try {
      if (!serverMode && !state.settings.researchAccessKey)
        throw new Error('请连接已有研究服务后使用收藏和选品清单');
      const data = await request<Board>('board', m);
      if (
        revision === key &&
        m === market.value &&
        data.revision >= board.value.revision
      )
        board.value = data;
    } catch (error) {
      if (revision === key) boardError.value = errorText(error);
    } finally {
      if (revision === key) boardBusy.value = false;
    }
  }
  watch(
    [market, () => session.user?.id, active],
    () => {
      detail.value = undefined;
      revision++;
      board.value = blank();
      boardError.value = '';
      boardBusy.value = false;
      if (active.value) void load();
    },
    { immediate: true },
  );
  async function save(data: Record<string, unknown>) {
    if (saving.value) throw new Error('上一条判断还在保存，请稍候');
    const id = scopeId(market.value);
    saving.value = true;
    try {
      const next = await request<Board>('choice', market.value, data);
      if (id !== scopeId(market.value)) return;
      board.value = next;
      boardError.value = '';
    } finally {
      saving.value = false;
    }
  }
  const hasPin = (lead: Lead) =>
    board.value.pins.some((p) => p.type === lead.type && p.id === lead.id);
  function pin(lead: Lead) {
    return save({
      id: lead.id,
      type: lead.type,
      kind: 'pin',
      title: lead.title,
      seed: lead.scope,
      on: !hasPin(lead),
    });
  }
  const decision = (id: string) =>
    board.value.decisions.find((d) => d.id === id);
  return {
    market,
    board,
    detail,
    openProduct,
    boardError,
    saving,
    boardBusy,
    save,
    pin,
    hasPin,
    load,
    decision,
  };
}
type Context = ReturnType<typeof createContext>;
const scope: InjectionKey<Context> = Symbol('selection');
export function provideSelection(market: Ref<Market>, active: Ref<boolean>) {
  const context = createContext(market, active);
  provide(scope, context);
  return context;
}
export function useSelection() {
  const current = inject(scope);
  if (!current) throw new Error('需要选品工作台');
  return current;
}
export function selectedMarket(value: unknown): Market {
  if (value === 'US' || value === 'MX' || value === 'VN') return value;
  return state.market === 'ALL' ? 'US' : state.market;
}
export function utcDay(value?: string) {
  if (!value) return '—';
  const d = Date.parse(value);
  return Number.isFinite(d) ? new Date(d).toISOString().slice(0, 10) : '—';
}
