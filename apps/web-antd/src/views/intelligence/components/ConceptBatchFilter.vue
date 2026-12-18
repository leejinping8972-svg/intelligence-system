<script setup lang="ts">
import { Button, Tag } from 'ant-design-vue';

import { state } from '../data';
import { serverMode } from '../session';

const props = defineProps<{ batch: string; day: string; week?: string }>();
defineEmits<{ clear: [] }>();
const weekEnd = () =>
  props.week && Number.isFinite(Date.parse(props.week))
    ? new Date(Date.parse(props.week) + 6 * 86_400_000)
        .toISOString()
        .slice(0, 10)
    : '';
</script>
<template>
  <div v-if="batch" class="concept-filter" role="status">
    <RouterLink
      v-if="serverMode"
      class="sel-link"
      :to="{
        path: '/concepts',
        query:
          state.market === 'ALL'
            ? { market: 'ALL' }
            : { market: state.market, batch },
      }"
    >
      {{ state.market === 'ALL' ? '概念库' : '查看概念' }} · {{ batch }}
    </RouterLink>
    <Tag v-else color="blue">任务名称：{{ batch }}</Tag>
    <span v-if="day">首次发现日期：{{ day }}（北京时间）</span>
    <span v-if="week">首次发现周：{{ week }} ～ {{ weekEnd() }}（北京时间）</span>
    <Button type="link" @click="$emit('clear')">清除任务筛选</Button>
  </div>
</template>
<style scoped>
.concept-filter {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin: 12px 0;
}
</style>
