import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  computed,
  createApp,
  defineComponent,
  h,
  KeepAlive,
  nextTick,
  onActivated,
  ref,
} from 'vue';

import { cloudWorkspace } from '../apps/web-antd/src/views/intelligence/cloud-workspace';
import { session } from '../apps/web-antd/src/views/intelligence/session';
import { useStatistics } from '../apps/web-antd/src/views/intelligence/statistics-queries';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../apps/web-antd/src/views/intelligence/cloud-workspace', async () => {
  const { reactive } = await import('vue');
  return {
    cloudRequest: request,
    cloudWorkspace: reactive({
      publishedRevision: '',
      taskRevision: 'initial',
    }),
  };
});
vi.mock('../apps/web-antd/src/views/intelligence/session', async () => {
  const { reactive } = await import('vue');
  return { serverMode: true, session: reactive({ user: { id: 'qa' } }) };
});

interface Row {
  batch: string;
}
type Statistics = ReturnType<typeof useStatistics<Row>>;
let dispose: (() => void) | undefined;
let account = 0;
const settle = async () => {
  for (let i = 0; i < 8; i++) await nextTick();
};
function response(batch: string) {
  return {
    rows: [{ batch }],
    total: 1,
    page: 1,
    pageSize: 20,
    snapshot: { generatedAt: new Date().toISOString(), revision: batch },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function mount(forceOnActivate = false) {
  let remote!: Statistics;
  const visible = ref(true);
  const Harness = defineComponent({
    setup() {
      const query = computed(() => ({
        kind: 'concept-monitor',
        market: 'ALL',
        page: 1,
        pageSize: 20,
        taskRevision: cloudWorkspace.taskRevision,
      }));
      remote = useStatistics<Row>(query);
      onActivated(() => {
        if (forceOnActivate) void remote.reload(true);
      });
      return () =>
        h('div', remote.rows.value.map((row) => row.batch).join(','));
    },
  });
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({
    setup: () => () =>
      h(KeepAlive, null, {
        default: () => (visible.value ? h(Harness) : null),
      }),
  });
  app.mount(host);
  dispose = () => {
    app.unmount();
    host.remove();
  };
  return { host, visible, remote: () => remote };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-03T08:00:00.000Z'));
  request.mockReset();
  session.user!.id = `refresh-account-${++account}`;
  cloudWorkspace.publishedRevision = '';
  cloudWorkspace.taskRevision = 'initial';
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.useRealTimers();
});

it('starts a fresh statistics request after task creation and ignores the previous in-flight snapshot', async () => {
  const previous = deferred<ReturnType<typeof response>>();
  const current = deferred<ReturnType<typeof response>>();
  request
    .mockReturnValueOnce(previous.promise)
    .mockReturnValueOnce(current.promise);
  const panel = mount();
  await vi.advanceTimersByTimeAsync(100);
  expect(request).toHaveBeenCalledTimes(1);

  cloudWorkspace.taskRevision = 'submitted:new-job';
  await settle();
  await vi.advanceTimersByTimeAsync(100);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1]).toEqual([
    'server_workspace_statistics',
    expect.objectContaining({ taskRevision: 'submitted:new-job' }),
  ]);
  current.resolve(response('new-task'));
  await settle();
  expect(panel.host.textContent).toBe('new-task');

  previous.resolve(response('old-task'));
  await settle();
  expect(panel.remote().rows.value).toEqual([{ batch: 'new-task' }]);
});

it.each(['activation', 'manual'] as const)(
  'keeps a slow %s refresh from being superseded by a queued read of recent cached rows',
  async (mode) => {
    request.mockResolvedValueOnce(response('cached-task'));
    const panel = mount(mode === 'activation');
    await vi.advanceTimersByTimeAsync(100);
    await settle();
    expect(panel.host.textContent).toBe('cached-task');
    expect(request).toHaveBeenCalledTimes(1);

    panel.visible.value = false;
    await settle();
    const fresh = deferred<ReturnType<typeof response>>();
    request.mockReturnValueOnce(fresh.promise);
    panel.visible.value = true;
    await settle();
    if (mode === 'manual') void panel.remote().reload(true);
    expect(request).toHaveBeenCalledTimes(2);

    // The hook schedules a cache read on activation. A network response taking
    // longer than that 100ms delay must still be allowed to update the view.
    await vi.advanceTimersByTimeAsync(200);
    fresh.resolve(response('fresh-task'));
    await settle();
    expect(panel.host.textContent).toBe('fresh-task');
    expect(panel.remote().snapshot.value?.revision).toBe('fresh-task');
  },
);
