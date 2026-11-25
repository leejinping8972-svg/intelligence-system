<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Alert, Button, Form, Input, message, Switch } from 'ant-design-vue';
import { cloudRequest } from '../cloud-workspace';
import { state } from '../data';
import { serverMode, session } from '../session';
defineProps<{ embedded?: boolean }>();
const emit = defineEmits<{ saved: [] }>();
const market = computed(() => (state.market === 'ALL' ? 'US' : state.market));
const config = ref<{
  market: string;
  enabled: boolean;
  monthlyHistory: boolean;
  time: string;
  lastJobId: string;
  scheduleError?: string;
}>({
  market: market.value,
  enabled: false,
  monthlyHistory: true,
  time: '01:00',
  lastJobId: '',
});
const error = ref('');
const busy = ref(false);
const runNotice = ref('');
const router = useRouter();
const editable = computed(() => serverMode && session.user?.role === 'admin');
async function load() {
  if (!serverMode) return;
  const current = market.value;
  try {
    const result = await cloudRequest<{ config: typeof config.value }>(
      'server_product_watch_config',
      { market: current },
    );
    if (current === market.value) {
      config.value = {
        ...result.config,
        monthlyHistory: true,
      };
      error.value = '';
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '读取失败';
  }
}
async function save() {
  if (busy.value) return;
  busy.value = true;
  const current = market.value;
  try {
    const result = await cloudRequest<{ config: typeof config.value }>(
      'server_product_watch_save',
      {
        ...config.value,
        market: current,
      },
    );
    if (current === market.value) {
      config.value = { ...result.config, monthlyHistory: true };
      runNotice.value = '';
      error.value = '';
    }
    message.success('商品持续监控已保存');
    emit('saved');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败';
  } finally {
    busy.value = false;
  }
}
async function run() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  runNotice.value = '';
  const current = market.value;
  try {
    const result = await cloudRequest<{
      jobId: string;
      created?: boolean;
      status?: string;
      day?: string;
      replacesJobId?: string;
    }>('server_product_watch_run', { market: current });
    const status =
      (
        {
          queued: '排队中',
          running: '执行中',
          completed: '已完成',
          partial: '部分完成',
          failed: '失败',
          cancelled: '已取消',
        } as Record<string, string>
      )[result.status || ''] || '已提交';
    const notice =
      result.created === false
        ? `今日任务已存在（${status}），已打开原任务。`
        : result.replacesJobId
          ? '原今日任务已取消，已创建新一轮商品监控。'
          : '今日商品监控任务已创建。';
    if (current === market.value) {
      config.value.lastJobId = result.jobId;
      runNotice.value = notice;
    }
    message.success(notice);
    emit('saved');
    await router.push({
      path: '/monitor',
      query: { tab: 'tasks', job: result.jobId },
    });
  } catch (e) {
    error.value = e instanceof Error ? e.message : '提交失败';
  } finally {
    busy.value = false;
  }
}
watch(market, load, { immediate: true });
defineExpose({ refresh: load });
</script>
<template>
  <section class="watch-panel">
    <h3>商品持续监控</h3>
    <p>
      每天更新{{
        market
      }}新品池内全部可识别的平台商品（通过Sorftime更新），包括历史入池商品；新入池商品自动纳入下一轮。保存价格、来源销量及商品资料变化。
    </p>
    <Alert v-if="error" :message="error" type="error" show-icon />
    <Alert
      v-if="config.scheduleError"
      :message="`定时调度暂未创建任务：${config.scheduleError}`"
      type="warning"
      show-icon
    />
    <Form layout="inline" :model="config" @finish="save">
      <Form.Item label="每天执行（北京时间）"
        ><Input
          v-model:value="config.time"
          type="time"
          :disabled="!editable || busy"
      /></Form.Item>
      <Form.Item label="启用"
        ><Switch v-model:checked="config.enabled" :disabled="!editable || busy"
      /></Form.Item>
      <Button
        html-type="submit"
        type="primary"
        :disabled="!editable"
        :loading="busy"
        >保存监控</Button
      >
      <Button :disabled="!editable" :loading="busy" @click="run"
        >立即运行今日任务</Button
      >
      <Button
        v-if="config.lastJobId"
        type="link"
        @click="
          router.push({
            path: '/monitor',
            query: { tab: 'tasks', job: config.lastJobId },
          })
        "
        >最近任务</Button
      >
    </Form>
    <Alert v-if="runNotice" :message="runNotice" type="info" show-icon />
    <p class="hci-subtle">
      默认01:00，可调整。同一计划每天只创建一次；修改时间或重新启用后按新计划调度，重复保存相同设置不新增轮次。提前手动运行后，到点复用该任务；上一轮未结束时等待，结束后再调度。
      每个待观察商品查询一次详情；Amazon额外查询一次每日销量。当日已成功观察的商品复用结果，失败商品可在新任务中重试。当前计划的今日任务已存在时打开原任务；已取消且没有结果待确认请求时，手动运行会创建新一轮，并再次消耗Sorftime额度。未知请求不会自动重放。趋势在商品详情的“持续观察趋势”查看。
      历史月销量与月销售额默认随每轮商品监控同步刷新，无需单独开启；新品池内Amazon商品每轮各查询一次，消耗Sorftime额度。现有监控从下一轮新建任务生效；已创建的任务保留原查询计划，复用今日任务不追加查询，打开详情仅查看已保存数据。
    </p>
  </section>
</template>
<style scoped>
.watch-panel {
  margin: 16px 0 24px;
  padding: 16px;
  border: 1px solid var(--hci-border, #e5e7eb);
  border-radius: 8px;
}
.watch-panel p {
  line-height: 1.7;
  margin: 8px 0 16px;
}
.watch-panel :deep(.ant-form) {
  gap: 12px;
}
@media (max-width: 600px) {
  .watch-panel :deep(.ant-form) {
    flex-direction: column;
    align-items: stretch;
  }
  .watch-panel :deep(.ant-form-item) {
    margin-inline-end: 0;
  }
}
</style>
