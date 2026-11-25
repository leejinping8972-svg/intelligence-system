<script setup lang="ts">
import type { Product } from '../data';

import { computed } from 'vue';
import { RouterLink } from 'vue-router';

const props = defineProps<{
  product: Product;
  options?: Array<{ value: string; label: string }>;
}>();
const links = computed(() => {
  const names = new Map(props.product.linkedKeywords?.map((keyword) => [keyword.id, keyword]));
  return [...new Set(props.product.keywordIds || [])].flatMap((id) => {
    const keyword = names.get(id);
    const fallback =
      props.product.linkedKeywords === undefined
        ? props.options?.find((option) => option.value === id)?.label.split(' · ')[0]
        : '';
    const label = keyword?.termZh || keyword?.term || fallback;
    return label ? [{ id, label, title: keyword?.term || label }] : [];
  });
});
const missing = computed(() => new Set(props.product.keywordIds || []).size - links.value.length);
</script>

<template>
  <div class="product-keyword-links">
    <RouterLink
      v-for="link in links"
      :key="link.id"
      :to="{ path: '/research', query: { keywordId: link.id } }"
      :title="link.label === link.title ? link.label : `${link.label} · ${link.title}`"
      class="product-keyword-link hci-link"
      >{{ link.label }}</RouterLink
    >
    <span v-if="missing" class="hci-subtle">{{ missing }} 个关联关键词已不可用</span>
    <span v-else-if="!links.length" class="hci-subtle">未关联</span>
  </div>
</template>

<style scoped>
.product-keyword-links {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
}

.product-keyword-link {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
