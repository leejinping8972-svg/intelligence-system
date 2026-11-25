import { createRequire } from 'node:module';
import { resolve } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';

const { request, push, success } = vi.hoisted(() => ({
  request: vi.fn(),
  push: vi.fn(),
  success: vi.fn(),
}));
vi.mock('../apps/web-antd/src/views/intelligence/cloud-workspace', () => ({
  cloudRequest: request,
}));
vi.mock('../apps/web-antd/src/views/intelligence/data', () => ({
  state: { market: 'ALL' },
}));
vi.mock('../apps/web-antd/src/views/intelligence/session', () => ({
  serverMode: true,
  session: { user: { role: 'admin' } },
}));
const appRequire = createRequire(resolve('apps/web-antd/package.json'));
const routerMock = () => ({ useRouter: () => ({ push }) });
vi.doMock(appRequire.resolve('vue-router').replaceAll('\\', '/'), routerMock);
vi.doMock(
  appRequire.resolve('vue-router/dist/vue-router.js').replaceAll('\\', '/'),
  routerMock,
);
vi.doMock(
  resolve(
    appRequire.resolve('vue-router/package.json'),
    '../vue-router.node.mjs',
  ).replaceAll('\\', '/'),
  routerMock,
);
const antMock = () => {
  const text = defineComponent({
    props: ['message'],
    setup:
      (props, { slots }) =>
      () =>
        h('div', [props.message, slots.default?.()]),
  });
  const button = defineComponent({
    setup:
      (_, { slots }) =>
      () =>
        h('button', slots.default?.()),
  });
  const form = defineComponent({
    emits: ['finish'],
    setup:
      (_, { slots, emit }) =>
      () =>
        h(
          'form',
          {
            onSubmit: (event: Event) => {
              event.preventDefault();
              emit('finish');
            },
          },
          slots.default?.(),
        ),
  });
  return {
    Alert: text,
    Button: button,
    Form: Object.assign(form, { Item: text }),
    Input: text,
    Switch: text,
    message: { success },
  };
};
vi.doMock(appRequire.resolve('ant-design-vue').replaceAll('\\', '/'), antMock);
vi.doMock(
  appRequire.resolve('ant-design-vue/es/index.js').replaceAll('\\', '/'),
  antMock,
);
const { default: Panel } =
  await import('../apps/web-antd/src/views/intelligence/components/ProductWatchPanel.vue');
let dispose: (() => void) | undefined;
const flush = async () => {
  for (let i = 0; i < 16; i++) await nextTick();
};
function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp(Panel);
  app.mount(host);
  dispose = () => {
    app.unmount();
    host.remove();
  };
  return host;
}
const runButton = (host: HTMLElement) =>
  [...host.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('立即运行今日任务'),
  )!;
beforeEach(() => {
  request.mockReset();
  push.mockReset().mockResolvedValue(undefined);
  success.mockReset();
  request.mockImplementation(async (action) => {
    if (action === 'server_product_watch_config')
      return {
        config: {
          market: 'US',
          enabled: true,
          time: '15:40',
          lastJobId: '',
          monthlyHistory: true,
        },
      };
    throw Error('Unexpected action');
  });
});
afterEach(() => {
  dispose?.();
});

it('reports a replacement as newly created and immediately updates its latest-task link', async () => {
  const host = mount();
  await flush();
  request.mockResolvedValueOnce({
    jobId: 'new-task',
    created: true,
    status: 'queued',
    replacesJobId: 'cancelled-task',
  });
  runButton(host).click();
  await flush();
  expect(request.mock.calls.at(-1)).toEqual([
    'server_product_watch_run',
    { market: 'US' },
  ]);
  expect(host.textContent).toContain('原今日任务已取消，已创建新一轮商品监控');
  expect(push).toHaveBeenCalledWith({
    path: '/monitor',
    query: { tab: 'tasks', job: 'new-task' },
  });
  [...host.querySelectorAll('button')]
    .find((button) => button.textContent?.includes('最近任务'))!
    .click();
  await flush();
  expect(push.mock.calls.at(-1)?.[0].query.job).toBe('new-task');
  expect(host.textContent).toContain('再次消耗Sorftime额度');
});

it('clearly distinguishes reusing a finished task from creating a task', async () => {
  const host = mount();
  await flush();
  request.mockResolvedValueOnce({
    jobId: 'existing',
    created: false,
    status: 'completed',
  });
  runButton(host).click();
  await flush();
  expect(success).toHaveBeenCalledWith(
    '今日任务已存在（已完成），已打开原任务。',
  );
  expect(host.textContent).not.toContain('今日商品监控任务已创建');
  expect(push.mock.calls[0]![0].query.job).toBe('existing');
});

it('blocks duplicate clicks while submitting and shows pending-request protection failures inline', async () => {
  const host = mount();
  await flush();
  let reject!: (reason: Error) => void;
  request.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  runButton(host).click();
  runButton(host).click();
  await flush();
  expect(
    request.mock.calls.filter(
      ([action]) => action === 'server_product_watch_run',
    ),
  ).toHaveLength(1);
  reject(Error('已取消任务仍有请求结果待确认'));
  await flush();
  expect(host.textContent).toContain('已取消任务仍有请求结果待确认');
  expect(push).not.toHaveBeenCalled();
  expect(success).not.toHaveBeenCalled();
});

it('shows a saved scheduling blocker and replaces it with the canonical saved configuration', async () => {
  request.mockResolvedValueOnce({
    config: {
      market: 'US',
      enabled: true,
      time: '15:40',
      lastJobId: 'old-task',
      monthlyHistory: true,
      scheduleError: '上一轮商品持续监控尚未完成，未创建重叠任务',
    },
  });
  const host = mount();
  await flush();
  expect(host.textContent).toContain(
    '定时调度暂未创建任务：上一轮商品持续监控尚未完成',
  );
  request.mockResolvedValueOnce({
    config: {
      market: 'US',
      enabled: true,
      time: '16:00',
      lastJobId: 'current-task',
      monthlyHistory: true,
      scheduleError: '',
    },
  });
  host
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { cancelable: true }));
  await flush();
  expect(request.mock.calls.at(-1)![0]).toBe('server_product_watch_save');
  expect(host.textContent).not.toContain('定时调度暂未创建任务');
  [...host.querySelectorAll('button')]
    .find((button) => button.textContent?.includes('最近任务'))!
    .click();
  await flush();
  expect(push.mock.calls.at(-1)![0].query.job).toBe('current-task');
  expect(host.textContent).toContain('重复保存相同设置不新增轮次');
  expect(host.textContent).toContain('提前手动运行后，到点复用该任务');
});

it('keeps a scheduling blocker visible when saving fails and blocks duplicate submissions', async () => {
  request.mockResolvedValueOnce({
    config: {
      market: 'US',
      enabled: true,
      time: '15:40',
      lastJobId: 'old-task',
      monthlyHistory: true,
      scheduleError: '本市场旧监控仍有请求结果待确认',
    },
  });
  const host = mount();
  await flush();
  let fail!: (error: Error) => void;
  request.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  for (let i = 0; i < 2; i++)
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
  await flush();
  expect(
    request.mock.calls.filter(
      ([action]) => action === 'server_product_watch_save',
    ),
  ).toHaveLength(1);
  fail(Error('保存失败，请稍后重试'));
  await flush();
  expect(host.textContent).toContain('保存失败，请稍后重试');
  expect(host.textContent).toContain('本市场旧监控仍有请求结果待确认');
  expect(success).not.toHaveBeenCalled();
});
