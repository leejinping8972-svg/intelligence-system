import { createRequire } from 'node:module';
import { resolve } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../apps/web-antd/src/views/intelligence/session', () => ({
  adminRequest: request,
  session: { user: { role: 'admin' } },
}));
const mockAnt = () => {
  const text = defineComponent({
    props: ['message', 'description'],
    setup:
      (props, { slots }) =>
      () =>
        h('div', [props.message, props.description, slots.default?.(), slots.action?.()]),
  });
  const select = defineComponent({
    props: ['value', 'options'],
    emits: ['update:value', 'change'],
    setup:
      (props, { emit }) =>
      () =>
        h(
          'select',
          {
            value: props.value,
            onChange: (event: Event) => {
              const value = (event.target as HTMLSelectElement).value;
              const next = typeof props.value === 'number' ? Number(value) : value;
              emit('update:value', next);
              emit('change', next);
            },
          },
          props.options.map((option: any) => h('option', { value: option.value }, option.label)),
        ),
  });
  const range = defineComponent({
    props: ['value'],
    emits: ['update:value', 'change'],
    setup:
      (_, { emit }) =>
      () =>
        h('input', {
          onChange: (event: CustomEvent) => {
            emit('update:value', event.detail);
            emit('change', event.detail);
          },
        }),
  });
  const search = defineComponent({
    props: ['value'],
    emits: ['update:value', 'search'],
    setup:
      (props, { emit }) =>
      () =>
        h('input', {
          value: props.value,
          onInput: (event: Event) => emit('update:value', (event.target as HTMLInputElement).value),
          onKeydown: (event: KeyboardEvent) => {
            if (event.key === 'Enter') emit('search');
          },
        }),
  });
  const checkbox = defineComponent({
    props: ['checked'],
    emits: ['update:checked', 'change'],
    setup:
      (props, { emit, slots }) =>
      () =>
        h('label', [
          h('input', {
            type: 'checkbox',
            checked: props.checked,
            onChange: (event: Event) => {
              emit('update:checked', (event.target as HTMLInputElement).checked);
              emit('change', event);
            },
          }),
          slots.default?.(),
        ]),
  });
  const button = defineComponent({
    setup:
      (_, { slots }) =>
      () =>
        h('button', slots.default?.()),
  });
  return {
    Alert: text,
    Button: button,
    Checkbox: checkbox,
    DatePicker: Object.assign(text, { RangePicker: range }),
    Empty: text,
    Form: Object.assign(text, { Item: text }),
    Input: Object.assign(text, { Search: search }),
    InputNumber: text,
    Modal: text,
    Pagination: text,
    Progress: text,
    Select: select,
    Skeleton: text,
    Tag: text,
    Tooltip: text,
    message: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
  };
};
const appRequire = createRequire(resolve('apps/web-antd/package.json'));
vi.doMock(appRequire.resolve('ant-design-vue').replaceAll('\\', '/'), mockAnt);
vi.doMock(appRequire.resolve('ant-design-vue/es/index.js').replaceAll('\\', '/'), mockAnt);
vi.doMock(appRequire.resolve('@vben/icons').replaceAll('\\', '/'), () => ({
  createIconifyIcon: () => defineComponent({ setup: () => () => h('i') }),
}));
vi.doMock(appRequire.resolve('@vben/plugins/echarts').replaceAll('\\', '/'), () => ({
  EchartsUI: defineComponent({ setup: () => () => h('div') }),
  useEcharts: () => ({ renderEcharts: vi.fn() }),
}));
const { default: Dashboard } =
  await import('../apps/web-antd/src/views/intelligence/components/SourceUsageDashboard.vue');
const snapshot = (sourceId = 'analysis', total = 61256) => ({
  sources: [
    { id: 'sorftime', name: 'Sorftime', unit: '次', unknown: 0 },
    { id: 'analysis', name: 'AI 模型服务', unit: 'tokens', unknown: 0 },
  ],
  entries: [
    {
      id: 'e',
      sourceId,
      task: 'task',
      jobId: 'job',
      step: 'detail',
      billing: 'confirmed',
      at: '2026-11-25T00:00:00Z',
      amount: 1,
    },
  ],
  daily: [],
  total,
  page: 1,
  pageSize: 25,
  checkedAt: '2026-11-25T00:44:46Z',
  start: '2026-11-12',
  end: '2026-11-25',
  undated: 0,
});
let dispose: (() => void) | undefined;
const flush = async () => {
  for (let i = 0; i < 16; i++) await nextTick();
};
function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp(Dashboard);
  app.mount(host);
  dispose = () => {
    app.unmount();
    host.remove();
  };
  return host;
}
function select(host: HTMLElement, label: string, value: string) {
  const el = host.querySelector(`[aria-label="${label}"]`) as HTMLSelectElement;
  el.value = value;
  el.dispatchEvent(new Event('change'));
}
beforeEach(() => {
  request.mockReset();
});
afterEach(() => dispose?.());

it('replaces old rows while a changed filter is pending, and sends all selected criteria after model updates', async () => {
  let settle!: (value: any) => void;
  request
    .mockResolvedValueOnce(snapshot())
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    )
    .mockImplementation(async (_, input) => snapshot(input.sourceId, 1665));
  const host = mount();
  await flush();
  expect(host.querySelector('.source-detail')?.textContent).toContain('61256 条记录');
  select(host, '筛选数据源', 'sorftime');
  await flush();
  expect(host.querySelector('.source-detail')?.textContent).toContain('正在应用筛选');
  expect(host.querySelector('.source-detail')?.textContent).not.toContain('61256 条记录');
  expect(host.querySelector('.source-table')).toBeNull();
  expect(request.mock.calls.at(-1)?.[1].sourceId).toBe('sorftime');
  const signal = request.mock.calls.at(-1)?.[3];
  expect(signal).toBeInstanceOf(AbortSignal);
  settle(snapshot('sorftime', 1665));
  await flush();
  expect(host.querySelector('.source-table')?.textContent).toContain('Sorftime');
  host
    .querySelector('[aria-label="消耗日期范围"]')!
    .dispatchEvent(new CustomEvent('change', { detail: ['2026-11-23', '2026-11-25'] }));
  await flush();
  select(host, '扣费状态', 'unknown');
  await flush();
  const search = host.querySelector('[aria-label="搜索任务或环节"]') as HTMLInputElement;
  search.value = '任务编号';
  search.dispatchEvent(new Event('input'));
  search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  await flush();
  expect(request.mock.calls.at(-1)?.[1]).toMatchObject({
    sourceId: 'sorftime',
    billing: 'unknown',
    query: '任务编号',
    start: '2026-11-23',
    end: '2026-11-25',
    page: 1,
  });
  select(host, '统计时间范围', '7');
  await flush();
  expect(request.mock.calls.at(-1)?.[1]).toMatchObject({ days: 7 });
  expect(request.mock.calls.at(-1)?.[1].start).toBeUndefined();
  expect(signal.aborted).toBe(true);
});

it('shows filter errors beside the controls, hides mismatching old results, and retries the current filter', async () => {
  request
    .mockResolvedValueOnce(snapshot())
    .mockRejectedValueOnce(Error('服务暂时不可用'))
    .mockResolvedValue(snapshot('sorftime', 1665));
  const host = mount();
  await flush();
  select(host, '筛选数据源', 'sorftime');
  await flush();
  const detail = host.querySelector('.source-detail')!;
  expect(detail.textContent).toContain('当前筛选未完成，请重试');
  expect(detail.textContent).not.toContain('61256 条记录');
  expect(detail.querySelector('.source-table')).toBeNull();
  [...detail.querySelectorAll('button')]
    .find((button) => button.textContent?.includes('重试筛选'))!
    .click();
  await flush();
  expect(request.mock.calls.at(-1)?.[1].sourceId).toBe('sorftime');
  expect(detail.textContent).toContain('1665 条记录');
});
