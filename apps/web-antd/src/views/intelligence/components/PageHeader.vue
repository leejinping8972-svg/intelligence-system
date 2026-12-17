<script setup lang="ts">
import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';

import {
  cloudWorkspace,
  setWorkspaceReadMode,
  startCloudSync,
} from '../cloud-workspace';
import { state, storageError } from '../data';
import { workspaceTabs } from '../navigation';
import { serverMode, session } from '../session';
import MarketSwitcher from './MarketSwitcher.vue';
import RepeatResearchDialog from './RepeatResearchDialog.vue';
const props = withDefaults(
  defineProps<{
    title: string;
    description: string;
    showMarket?: boolean;
    showSyncStatus?: boolean;
    mode?: 'legacy' | 'monitor' | 'paged' | 'tasks';
  }>(),
  { showMarket: true, showSyncStatus: true },
);
const route = useRoute();
const tabs = computed(() =>
  workspaceTabs(route.path, !serverMode || session.user?.role === 'admin'),
);
watch(
  () => [route.path, props.mode] as const,
  ([path, mode]) => {
    const page = path.split('/').filter(Boolean).at(-1);
    setWorkspaceReadMode(
      mode ||
        (page === 'monitor'
          ? 'tasks'
          : [
                'ads',
                'advertisers',
                'ad-reports',
                'opportunity-statistics',
                'overview',
                'products',
                'radar',
                'research',
                'selected-keywords',
                'settings',
                'workspace-settings',
                'sites',
                'trends',
              ].includes(page || '')
            ? 'paged'
            : 'legacy'),
    );
    startCloudSync();
  },
  { immediate: true },
);
</script>
<template>
  <div class="hci-page-head">
    <div class="hci-page-scope">
      <h1>{{ title }}</h1>
      <MarketSwitcher v-if="showMarket !== false" />
    </div>
    <div class="hci-head-actions">
      <slot></slot>
    </div>
  </div>
  <div v-if="storageError.value" class="hci-demo-note">
    {{ storageError.value }}
  </div>
  <div
    v-if="!serverMode && !state.settings.researchAccessKey"
    class="hci-demo-note"
  >
    首次访问服务器：请在「数据源与设置」填写原研究访问码，再开始使用云端业务数据。
    <RouterLink to="/settings">前往设置</RouterLink>
  </div>
  <div
    v-else-if="showSyncStatus && cloudWorkspace.error"
    class="hci-demo-note"
    role="alert"
  >
    云端同步尚未完成：{{ cloudWorkspace.error }}。本机缓存仍保留。
  </div>
  <div
    v-else-if="
      showSyncStatus && cloudWorkspace.syncing && !cloudWorkspace.ready
    "
    class="hci-demo-note"
    role="status"
    aria-live="polite"
  >
    正在读取最新数据；如有上次成功内容会继续显示，不会先清空再刷新。
  </div>
  <nav v-if="tabs.length" class="workspace-tabs" aria-label="页面视图">
    <RouterLink
      v-for="tab in tabs"
      :key="tab.path"
      :to="{
        path: tab.path,
        query: route.query.market ? { market: route.query.market } : {},
      }"
      :class="{ 'is-active': route.path === tab.path }"
      >{{ tab.title }}</RouterLink
    >
    <div v-if="$slots['tabs-extra']" class="workspace-tab-extra">
      <slot name="tabs-extra"></slot>
    </div>
  </nav>
  <RepeatResearchDialog />
</template>

<style scoped>
.workspace-tab-extra {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  margin-left: auto;
  color: var(--hci-muted);
  font-size: 12px;
  text-align: right;
}
</style>
