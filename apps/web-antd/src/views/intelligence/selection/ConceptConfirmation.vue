<script setup lang="ts">
import './selection.css';

defineProps<{
  terms: { term: string; status?: string }[];
  disabled: boolean;
  existing?: boolean;
  allowSave?: boolean;
}>();
defineEmits<{ edit: [] }>();
const name = defineModel<string>('name', { required: true });
const expand = defineModel<boolean>('expand', { required: true });
</script>

<template>
  <div class="sel-ui concept-confirm">
    <label class="sel-field">
      <span>概念名称</span>
      <input
        v-model="name"
        class="sel-input"
        :disabled="disabled || existing"
        maxlength="100"
        placeholder="填写要研究的方向"
      />
    </label>
    <div>
      <div class="sel-between">
        <h3>已选关键词 · {{ terms.length }}</h3>
        <button
          type="button"
          class="sel-link"
          :disabled="disabled"
          @click="$emit('edit')"
        >
          修改关键词
        </button>
      </div>
      <div v-for="word in terms" :key="word.term" class="concept-word">
        <span>{{ word.term }}</span
        ><small>{{ word.status }}</small>
      </div>
    </div>
    <slot />
    <div v-if="allowSave && !existing">
      <h3>创建方式</h3>
      <div class="concept-method">
        <label class="sel-checkbox"
          ><input
            type="radio"
            v-model="expand"
            :value="false"
            :disabled="disabled"
          />仅保存概念</label
        >
        <label class="sel-checkbox"
          ><input
            type="radio"
            v-model="expand"
            :value="true"
            :disabled="disabled"
          />继续拓词与评级</label
        >
      </div>
    </div>
    <slot v-if="expand" name="expand" />
    <template v-else>
      <slot name="save" />
      <p class="sel-hint">
        保留已有词的原任务和人工判断。缺少指标的词待验证，不计入需求曲线。保存不会启动采集。
      </p>
    </template>
  </div>
</template>
<style scoped>
.concept-confirm {
  display: grid;
  gap: 16px;
  grid-template-columns: minmax(0, 1fr);
}
.concept-word,
.concept-method {
  display: flex;
  align-items: center;
  gap: 8px 20px;
  padding: 9px 0;
}
.concept-method {
  flex-wrap: wrap;
  padding-bottom: 0;
}
.concept-word {
  justify-content: space-between;
  border-bottom: 1px solid var(--line);
}
.concept-word small {
  flex: none;
  max-width: 45%;
  text-align: right;
  color: var(--muted);
}
</style>
