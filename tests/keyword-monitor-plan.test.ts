/* eslint-disable vue/one-component-per-file -- Native controls make saved monitoring state observable. */
import type { TrendPlan, TrendSnapshot } from '../apps/web-antd/src/views/intelligence/keyword-social-trends';

import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';

const mocks = vi.hoisted(() => ({ request: vi.fn(), load: vi.fn() }));
vi.mock('../apps/web-antd/src/views/intelligence/cloud-workspace', () => ({
  cloudRequest: mocks.request,
  cloudWorkspace: { ready: true },
}));
vi.mock('../apps/web-antd/src/views/intelligence/keyword-social-trends', () => ({
  loadSocialTrends: mocks.load,
  socialTrends: { error: '', loading: false },
}));
vi.mock('../apps/web-antd/src/views/intelligence/session', () => ({ session: { user: { role: 'admin' } } }));
vi.mock('../apps/web-antd/src/views/intelligence/components/DailyDiscoveryPlan.vue', () => ({ default: () => null }));
vi.mock('../apps/web-antd/src/views/intelligence/components/MonitorConfigPanel.vue', () => ({
  default: defineComponent({
    props: ['open', 'embedded'],
    setup: (props, { slots }) => () => props.open || props.embedded ? h('section', slots.default?.()) : null,
  }),
}));
const appRequire = createRequire(resolve('apps/web-antd/package.json'));
const routerMock = () => ({ useRouter: () => ({ push: vi.fn() }) });
for (const path of [appRequire.resolve('vue-router'), appRequire.resolve('vue-router/dist/vue-router.js'), resolve(appRequire.resolve('vue-router/package.json'), '../vue-router.node.mjs')])
  vi.doMock(path.replaceAll('\\', '/'), routerMock);
const antMock = () => {
  const box = defineComponent({ props: ['message', 'description'], setup: (props, { slots }) => () => h('div', [props.message, props.description, slots.default?.(), slots.description?.(), slots.action?.()]) });
  const button = defineComponent({ setup: (_, { slots }) => () => h('button', slots.default?.()) });
  const input = defineComponent({
    props: ['value'], emits: ['update:value'],
    setup: (props, { emit }) => () => h('input', { value: props.value, onInput: (event: Event) => emit('update:value', (event.target as HTMLInputElement).value) }),
  });
  const checkbox = defineComponent({
    props: ['checked'], emits: ['update:checked'],
    setup: (props, { emit, slots }) => () => h('label', [h('input', { type: 'checkbox', checked: props.checked, onChange: (event: Event) => emit('update:checked', (event.target as HTMLInputElement).checked) }), slots.default?.()]),
  });
  const toggle = defineComponent({
    props: ['checked'], emits: ['update:checked'],
    setup: (props, { emit }) => () => h('input', { type: 'checkbox', role: 'switch', checked: props.checked, onChange: (event: Event) => emit('update:checked', (event.target as HTMLInputElement).checked) }),
  });
  return { Alert: box, Button: button, Checkbox: Object.assign(checkbox, { Group: box }), Form: Object.assign(box, { Item: box }), Input: input, InputNumber: input, Select: box, Switch: toggle, Table: box, message: { success: vi.fn(), error: vi.fn() } };
};
for (const path of [appRequire.resolve('ant-design-vue'), appRequire.resolve('ant-design-vue/es/index.js')])
  vi.doMock(path.replaceAll('\\', '/'), antMock);
const { default: Panel } = await import('../apps/web-antd/src/views/intelligence/components/KeywordTrendsControl.vue');

let dispose: (() => void) | undefined;
const saved: TrendPlan = {
  comparisonVersion: 2, enabled: true, time: '07:35', sources: ['google'], markets: ['US'], maxPages: 7,
  relatedSources: ['products'], productProviders: ['sorftime'], relatedProducts: 17, relatedAdPages: 2,
  relatedAds: 19, relatedAdStatus: 'ALL', relatedSites: 3,
};
const snapshot = (changes: Partial<TrendSnapshot> = {}): TrendSnapshot => ({ planConfigured: true, plan: structuredClone(saved), summaries: [], run: null, ...changes });
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function mount(embedded = true) {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp(Panel, { ids: [], embedded });
  app.mount(host);
  dispose = () => { app.unmount(); host.remove(); };
  return host;
}
const flush = async () => { for (let i = 0; i < 12; i++) await nextTick(); };
const button = (host: HTMLElement, label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label))!;
beforeEach(() => {
  mocks.request.mockReset().mockImplementation(async (action) => {
    if (action === 'server_daily_discovery_status') return { plan: { enabled: false } };
    throw new Error(`Unexpected action: ${action}`);
  });
  mocks.load.mockReset().mockResolvedValue(snapshot());
});
afterEach(() => dispose?.());

it('shows a loading state instead of a default paused switch and restores all saved settings without creating tasks', async () => {
  const read = deferred<TrendSnapshot>();
  mocks.load.mockReturnValue(read.promise);
  const host = mount();
  await flush();
  expect(host.textContent).toContain('正在读取已保存');
  expect(host.querySelector('[role="switch"]')).toBeNull();
  read.resolve(snapshot());
  await flush();
  expect(host.querySelector<HTMLInputElement>('[role="switch"]')?.checked).toBe(true);
  expect(host.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe('07:35');
  expect(host.textContent).toContain('每日监测已启用');
  expect(host.textContent).toContain('无需重新设置任务');
  expect(mocks.request.mock.calls.map(([action]) => action)).toEqual(['server_daily_discovery_status']);
});

it('blocks stale configuration after a failed reopen and retries the authoritative saved plan', async () => {
  const host = mount(false);
  await flush();
  mocks.load.mockRejectedValueOnce(new Error('计划读取断开'));
  button(host, '趋势采集 / 每日监测').click();
  await flush();
  expect(host.textContent).toContain('计划读取断开');
  expect(host.querySelector('[role="switch"]')).toBeNull();
  expect(button(host, '保存每日计划')).toBeUndefined();
  mocks.load.mockResolvedValueOnce(snapshot({ plan: { ...saved, enabled: false, time: '11:45' } }));
  button(host, '重试读取每日监测计划').click();
  await flush();
  expect(host.querySelector<HTMLInputElement>('[role="switch"]')?.checked).toBe(false);
  expect(host.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe('11:45');
  expect(host.textContent).toContain('每日监测已保存为暂停');
});

it('distinguishes an unconfigured plan and retains legacy configuration for confirmation', async () => {
  mocks.load.mockResolvedValue(snapshot({ planConfigured: false, plan: { ...saved, enabled: false } }));
  const host = mount();
  await flush();
  expect(host.textContent).toContain('尚未保存每日监测计划');
  expect(host.textContent).toContain('关键词入选不会自动开启每日采集');
  dispose?.();
  mocks.load.mockResolvedValue(snapshot({ requiresPlanReview: true, plan: { ...saved, enabled: false, time: '11:45' } }));
  const legacyHost = mount();
  await flush();
  expect(legacyHost.textContent).toContain('原配置已保留并载入');
  expect(legacyHost.textContent).toContain('无需重新填写');
  expect(legacyHost.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe('11:45');
});

it('applies the acknowledged save response and ignores a snapshot that began before the save', async () => {
  const host = mount(false);
  await flush();
  button(host, '趋势采集 / 每日监测').click();
  await flush();
  const check = host.querySelector<HTMLInputElement>('label input[type="checkbox"]')!;
  check.checked = true;
  check.dispatchEvent(new Event('change', { bubbles: true }));
  await flush();
  const pendingRead = deferred<TrendSnapshot>();
  mocks.load.mockReturnValueOnce(pendingRead.promise).mockReturnValueOnce(pendingRead.promise);
  button(host, '刷新结果').click();
  await flush();
  mocks.request.mockImplementation(async (action) => action === 'server_keyword_trends_save' ? { plan: { ...saved, time: '12:30' } } : { plan: { enabled: false } });
  button(host, '保存每日计划').click();
  await flush();
  expect(host.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe('12:30');
  pendingRead.resolve(snapshot({ plan: { ...saved, time: '06:00', enabled: false } }));
  await flush();
  expect(host.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe('12:30');
  expect(host.querySelector<HTMLInputElement>('[role="switch"]')?.checked).toBe(true);
  expect(mocks.request.mock.calls.filter(([action]) => action === 'server_keyword_trends_save')).toHaveLength(1);
  expect(mocks.request.mock.calls.some(([action]) => action === 'server_keyword_trends_collect')).toBe(false);
});
