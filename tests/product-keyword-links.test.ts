import { afterEach, expect, it } from 'vitest';
import { createApp, nextTick } from 'vue';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

import ProductKeywordLinks from '../apps/web-antd/src/views/intelligence/components/ProductKeywordLinks.vue';

const appRequire = createRequire(resolve('apps/web-antd/package.json'));
const { createMemoryHistory, createRouter } = await import(
  appRequire.resolve('vue-router/dist/vue-router.js').replaceAll('\\', '/')
);

let dispose: (() => void) | undefined;
afterEach(() => dispose?.());

it('shows translated page labels, retains keyword navigation and never renders missing internal IDs', async () => {
  const id = '3d5e874c-df5c-42b2-9383-a';
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  });
  await router.push('/products');
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp(ProductKeywordLinks, {
    product: {
      market: 'US',
      keywordIds: [id, id, 'deleted-internal-id'],
      linkedKeywords: [{ id, term: 'Omega 3 krill oil', termZh: '磷虾油', market: 'US' }],
    } as any,
    options: [{ value: 'deleted-internal-id', label: 'Stale facet label' }],
  });
  app.use(router).mount(host);
  dispose = () => {
    app.unmount();
    host.remove();
  };
  expect(host.textContent).toContain('磷虾油');
  expect(host.textContent).toContain('1 个关联关键词已不可用');
  expect(host.textContent).not.toContain(id);
  expect(host.textContent).not.toContain('deleted-internal-id');
  expect(host.textContent).not.toContain('Stale facet label');
  expect(host.querySelectorAll('a')).toHaveLength(1);
  expect(host.querySelector('a')?.getAttribute('href')).toContain(`/research?keywordId=${id}`);
  expect(host.querySelector('a')?.title).toBe('磷虾油 · Omega 3 krill oil');
  host.querySelector('a')!.click();
  await nextTick();
  await expect.poll(() => router.currentRoute.value.path).toBe('/research');
  expect(router.currentRoute.value.query.keywordId).toBe(id);
});
