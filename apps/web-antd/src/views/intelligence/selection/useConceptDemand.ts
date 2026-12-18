import type { Ref } from 'vue';

import type { Demand, Word } from './demand';

import { computed, ref, shallowRef, watch } from 'vue';

import { state } from '../data';
import { errorText, request } from './client';
import { demandIndex } from './demand';

interface Group {
  batch: string;
  words?: Word[];
  reason?: string;
}
interface Summary {
  demand?: Demand;
  reason?: string;
}

// Fetch only visible batches. The server limits each request to 20 concepts.
// Keep trend weights independent of the monitor's day/week column selection.
export function useConceptDemand(
  rows: Ref<{ batch: string }[]>,
  revision: Ref<string>,
) {
  const summaries = shallowRef(new Map<string, Summary>());
  const failure = ref('');
  const loading = ref(false);
  const retry = ref(0);
  const names = computed(() =>
    JSON.stringify(rows.value.map((row) => row.batch)),
  );
  watch(
    [names, () => state.market, revision, retry],
    async ([, market], _, cleanup) => {
      const controller = new AbortController();
      cleanup(() => controller.abort());
      const { signal } = controller;
      const batches = rows.value.map((row) => row.batch);
      summaries.value = new Map();
      loading.value = false;
      failure.value = '';
      if (market === 'ALL' || batches.length === 0) return;
      loading.value = true;
      try {
        for (let i = 0; i < batches.length; i += 20) {
          const result = await request<{ groups: Group[] }>(
            'catalog',
            market,
            { batches: batches.slice(i, i + 20) },
            signal,
          );
          if (signal.aborted) return;
          const next = new Map(summaries.value);
          for (const group of result.groups) {
            const demand = group.words
              ? demandIndex(group.words, market)
              : undefined;
            const reason =
              group.reason ||
              (demand?.valid.length === 1 ? '仅 1 个词' : '待补指标');
            next.set(group.batch, { demand, reason });
          }
          summaries.value = next;
        }
      } catch (error) {
        if (!signal.aborted) failure.value = errorText(error);
      } finally {
        if (!signal.aborted) loading.value = false;
      }
    },
    { immediate: true },
  );
  return { summaries, error: failure, loading, reload: () => retry.value++ };
}
