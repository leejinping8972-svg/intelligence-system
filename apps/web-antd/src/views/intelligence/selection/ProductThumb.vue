<script setup lang="ts">
import type { Product } from '../data';

import { computed, ref, watch } from 'vue';

import { Package, Sprout } from '@lucide/vue';

import { safeUrl } from './leads';

const props = defineProps<{ product?: Product; ingredient?: boolean }>();
const failed = ref(false);
const image = computed(() =>
  safeUrl(props.product?.imageUrl || props.product?.imageUrls?.[0]),
);
watch(image, () => {
  failed.value = false;
});
</script>
<template>
  <span class="sel-thumb" :class="{ herb: ingredient }">
    <img
      v-if="image && !failed"
      :src="image"
      alt=""
      referrerpolicy="no-referrer"
      loading="lazy"
      @error="failed = true"
    />
    <Sprout v-else-if="ingredient" :size="22" /><Package v-else :size="22" />
  </span>
</template>
