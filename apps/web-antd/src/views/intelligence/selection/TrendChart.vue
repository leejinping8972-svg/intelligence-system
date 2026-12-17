<script setup lang="ts">
import { computed, ref, useId } from 'vue';

import { num } from './demand';

const props = defineProps<{
  values: number[];
  other?: number[];
  small?: boolean;
  label?: string;
  span?: 3 | 6;
}>();
const gradient = `d${useId().replaceAll(/[^a-z0-9-]/gi, '')}`;
const focus = ref<null | number>(null);
const model = computed(() => {
  const h = props.small ? 36 : 204;
  const w = props.small ? 118 : 640;
  const pad = props.small
    ? { l: 4, t: 4, b: 4, r: 5 }
    : { l: 44, t: 14, b: 31, r: 26 };
  const all = [...props.values, ...(props.other || [])];
  const low = Math.min(...all);
  const high = Math.max(...all);
  const base = props.small ? low : Math.min(low, 100);
  const peak = props.small ? high : Math.max(high, 100);
  const diff = Math.max(peak - base, 10);
  const max = Math.ceil(peak + diff * 0.18);
  const min = Math.max(0, Math.floor(base - diff * 0.18));
  const floor = h - pad.b;
  const x = (j: number) =>
    pad.l + (j * (w - pad.l - pad.r)) / Math.max(props.values.length - 1, 1);
  const y = (v: number) => floor - ((v - min) / (max - min)) * (floor - pad.t);
  const line = (a: number[]) =>
    a.map((v, j) => `${(j ? 'L' : 'M') + x(j)} ${y(v)}`).join(' ');
  const path = line(props.values);
  const last = props.values.length - 1;
  const area = `${path} L${x(last)} ${floor} H${pad.l} Z`;
  return {
    w,
    h,
    floor,
    x,
    y,
    last,
    area,
    path,
    other: line(props.other || []),
    ticks: Array.from({ length: 5 }, (_, j) => min + (j * (max - min)) / 4),
  };
});
const dateLabel = (i: number) =>
  i === model.value.last ? '最近月' : `${model.value.last - i} 个月前`;
</script>
<template>
  <svg
    v-if="values.length"
    :viewBox="`0 0 ${model.w} ${model.h}`"
    :class="small ? 'sel-mini' : 'sel-trend'"
    role="img"
    :aria-label="`${label || '月度相对指数'}，由早到晚 ${values
      .map((v) => num(v, 1))
      .join('、')}`"
    @mouseleave="focus = null"
  >
    <defs>
      <linearGradient :id="gradient" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="currentColor" stop-opacity=".25" />
        <stop offset="1" stop-color="currentColor" stop-opacity=".015" />
      </linearGradient>
    </defs>
    <g v-if="!small">
      <g v-for="tick in model.ticks" :key="tick">
        <path
          :d="`M${model.x(0)} ${model.y(tick)}H${model.x(model.last)}`"
          stroke="#dbe6e3"
          stroke-dasharray="4 4"
        />
        <text :x="model.x(0) - 10" :y="model.y(tick) + 4" text-anchor="end">
          {{ num(tick) }}
        </text>
      </g>
      <g v-for="(_, j) in values" :key="`label${j}`">
        <text
          v-if="(j % 2 === 0 && j < model.last - 1) || j === model.last"
          :x="model.x(j)"
          :y="model.h - 6"
          text-anchor="middle"
        >
          {{ dateLabel(j) }}
        </text>
      </g>
    </g>
    <rect
      v-if="!small && span"
      :x="model.x(model.last - span + 0.5)"
      y="10"
      :width="model.x(model.last) - model.x(model.last - span + 0.5)"
      :height="model.floor - 10"
      fill="currentColor"
      opacity=".04"
    />
    <path :d="model.area" :fill="`url(#${gradient})`" />
    <path
      v-if="other?.length"
      :d="model.other"
      fill="none"
      stroke="#95a2b5"
      stroke-dasharray="6 4"
      stroke-width="2"
    />
    <path
      :d="model.path"
      stroke="currentColor"
      fill="none"
      stroke-linejoin="round"
      :stroke-width="small ? 2 : 2.7"
    />
    <g v-for="(value, j) in values" :key="j">
      <circle
        v-if="!small || j === model.last"
        :cx="model.x(j)"
        :cy="model.y(value)"
        :r="j === model.last || focus === j ? 4 : 3.2"
        :fill="j === model.last || focus === j ? 'currentColor' : 'white'"
        :stroke="j === model.last ? 'white' : 'currentColor'"
        stroke-width="1.5"
      />
      <rect
        v-if="!small"
        :x="model.x(j) - 25"
        width="50"
        :height="model.floor"
        fill="transparent"
        tabindex="0"
        :aria-label="`${dateLabel(j)} ${num(value, 1)}`"
        @mouseenter="focus = j"
        @focus="focus = j"
        @blur="focus = null"
        @click="focus = j"
      />
    </g>
    <g
      v-if="!small && focus !== null && values[focus] != null"
      :transform="`translate(${Math.min(
        493,
        Math.max(0, model.x(focus) - 70),
      )} ${Math.max(0, model.y(values[focus]!) - 42)})`"
      pointer-events="none"
    >
      <rect width="144" height="29" rx="6" fill="#123c34" />
      <text x="72" y="19" text-anchor="middle" style="fill: white">
        {{ dateLabel(focus) }} {{ num(values[focus], 1) }}
      </text>
    </g>
  </svg>
</template>
