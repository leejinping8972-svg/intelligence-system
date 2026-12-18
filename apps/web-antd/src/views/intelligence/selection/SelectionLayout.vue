<script setup lang="ts">
import type { Market } from '../data';

import { computed, defineAsyncComponent, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { BookmarkCheck, ChevronDown, CircleHelp, Settings } from '@lucide/vue';
import { Dropdown, Menu } from 'ant-design-vue';

import {
  cloudWorkspace,
  setWorkspaceReadMode,
  startCloudSync,
} from '../cloud-workspace';
import RepeatResearchDialog from '../components/RepeatResearchDialog.vue';
import { markets, state } from '../data';
import { workspaceSections } from '../navigation';
import { serverMode, session } from '../session';
import { provideSelection, selectedMarket } from './client';

import './selection.css';
defineOptions({ inheritAttrs: false });
const route = useRoute();
const router = useRouter();
const market = ref<Market>(selectedMarket(route.query.market));
const { boardError, detail, load } = provideSelection(market);
const ProductDrawer = defineAsyncComponent(
  () => import('../components/ProductDrawer.vue'),
);
watch(
  () => route.fullPath,
  () => {
    detail.value = undefined;
  },
);
const library = computed(() =>
  workspaceSections
    .flatMap((s) => s.links)
    .filter(
      (x) =>
        ![
          '/concepts',
          '/monitor',
          '/opportunities',
          '/settings',
          '/shortlist',
        ].includes(x.path) &&
        (!x.admin || session.user?.role === 'admin' || !serverMode),
    ),
);
const mainLinks = [
  ['/opportunities', '发现机会'],
  ['/concepts', '概念库'],
  ['/shortlist', '选品清单'],
] as const;
watch(
  () => route.query.market,
  (value) => {
    market.value = selectedMarket(value);
    if (value && value === market.value) state.market = market.value;
  },
  { immediate: true },
);
async function changeMarket(e: Event) {
  const value = selectedMarket((e.target as HTMLSelectElement).value);
  if (value === market.value) return;
  await router.replace({ path: route.path, query: { market: value } });
}
function go(path: string) {
  state.market = market.value;
  void router.push(path);
}
setWorkspaceReadMode('paged');
startCloudSync();
</script>
<template>
  <div class="sel-app">
    <header class="sel-top">
      <div class="sel-width">
        <RouterLink
          class="sel-brand"
          :to="{ path: '/opportunities', query: { market } }"
        >
          <img
            v-if="state.branding.logo"
            :src="state.branding.logo"
            alt=""
          /><BookmarkCheck v-else :size="25" />
          <span>{{ state.branding.appName }}</span>
        </RouterLink>
        <nav aria-label="选品主导航">
          <RouterLink
            v-for="[path, title] in mainLinks"
            :key="path"
            :to="{ path, query: { market } }"
            :class="{ current: route.path === path }"
          >
            {{ title }}
          </RouterLink>
          <Dropdown :trigger="['click']" placement="bottomLeft">
            <button type="button">情报库 <ChevronDown :size="14" /></button>
            <template #overlay>
              <Menu>
                <Menu.Item
                  v-for="item in library"
                  :key="item.path"
                  @click="go(item.path)"
                >
                  {{ item.title }}
                </Menu.Item>
                <Menu.Item
                  key="ingredients"
                  @click="go('/ingredient-research')"
                >
                  成分周报
                </Menu.Item>
                <Menu.Item key="stats" @click="go('/opportunity-statistics')">
                  分类统计
                </Menu.Item>
              </Menu>
            </template>
          </Dropdown>
          <button type="button" @click="go('/monitor')">监控与任务</button>
        </nav>
        <div class="sel-tools">
          <label class="sel-market">
            <select
              aria-label="切换研究市场"
              :value="market"
              @change="changeMarket"
            >
              <option
                v-for="item in markets"
                :key="item.code"
                :value="item.code"
              >
                {{ item.name }} · {{ item.code }}
              </option></select><ChevronDown :size="14" />
          </label>
          <button
            type="button"
            class="sel-icon"
            title="设置"
            aria-label="设置"
            @click="
              go(
                !serverMode || session.user?.role === 'admin'
                  ? '/settings'
                  : '/administration',
              )
            "
          >
            <Settings :size="18" />
          </button>
          <slot name="user-dropdown"></slot>
        </div>
      </div>
    </header>
    <main class="sel-width sel-main">
      <div v-if="boardError" class="sel-warn" role="alert">
        {{ boardError }}
        <button type="button" class="sel-link" @click="load">
          重试同步清单
        </button>
      </div>
      <div v-if="cloudWorkspace.error" class="sel-warn" role="alert">
        <CircleHelp :size="16" /> 工作区同步异常 · {{ cloudWorkspace.error }}
      </div>
      <RouterView :key="market" />
    </main>
    <ProductDrawer v-if="detail" :id="detail" @close="detail = undefined" />
    <RepeatResearchDialog />
  </div>
</template>
