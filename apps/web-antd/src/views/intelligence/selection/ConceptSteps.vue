<script setup lang="ts">
defineProps<{ step: number; quick?: boolean }>();
</script>
<template>
  <ol class="concept-steps" aria-label="操作进度">
    <li
      v-for="(label, i) in quick
        ? ['核对短语', '选择关键词', '查看需求', '确认创建']
        : ['研究方向', '确认创建']"
      :key="label"
      :class="{ passed: step > i + 1 }"
      :aria-current="step === i + 1 ? 'step' : undefined"
    >
      <b>{{ step > i + 1 ? '✓' : i + 1 }}</b
      >{{ label }}
    </li>
  </ol>
</template>
<style scoped>
.concept-steps {
  display: flex;
  gap: 10px;
  list-style: none;
  padding: 0;
  margin: 0 0 20px;
  color: var(--muted, #61736e);
  font-size: 13px;
}
li {
  display: flex;
  gap: 7px;
  align-items: center;
  flex: 1 0 auto;
}
li:last-child {
  flex: none;
}
li:not(:last-child)::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--line, #dce7e2);
}
b {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--shade, #f0f5f3);
}
[aria-current],
.passed {
  color: var(--brand, #08694f);
  font-weight: 600;
}
[aria-current] b {
  color: var(--paper, #fff);
  background: var(--brand, #08694f);
}
@media (max-width: 620px) {
  .concept-steps {
    gap: 0;
    font-size: 12px;
  }
  li,
  li:last-child {
    flex: 1 1 0;
    flex-direction: column;
    position: relative;
    text-align: center;
  }
  li:not(:last-child)::after {
    position: absolute;
    top: 12px;
    left: calc(50% + 15px);
    width: calc(100% - 30px);
  }
}
</style>
