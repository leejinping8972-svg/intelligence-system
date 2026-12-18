<script setup lang="ts">
import type { Lead } from './leads';

import { computed, ref, watch } from 'vue';

import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  ChevronRight,
  ExternalLink,
  FlaskConical,
  Info,
  MessagesSquare,
  Package,
  Search,
} from '@lucide/vue';
import { message } from 'ant-design-vue';

import { marketName } from '../data';
import { errorText, useSelection, utcDay } from './client';
import { cash, num } from './demand';
import { listing, safeUrl } from './leads';
import ProductThumb from './ProductThumb.vue';

const props = defineProps<{ lead: Lead }>();
defineEmits<{ verify: [lead: Lead]; decide: [lead: Lead] }>();
const { hasPin, pin, saving, market, decision, openProduct } = useSelection();
const f = computed(() => props.lead.finding);
const p = computed(() => props.lead.product);
const proof = computed(() => (p.value ? listing(p.value) : undefined));
const expanded = ref(false);
watch(
  () => props.lead,
  () => {
    expanded.value = false;
  },
);
const url = computed(() =>
  safeUrl(
    proof.value?.evidenceUrl || p.value?.evidenceUrl || p.value?.sourceUrl,
  ),
);
async function toggle() {
  try {
    await pin(props.lead);
    message.success(hasPin(props.lead) ? '已收藏这条线索' : '已取消收藏');
  } catch (error) {
    message.error(errorText(error));
  }
}
</script>
<template>
  <div class="sel-lead">
    <div class="sel-between">
      <span class="sel-tag warm">{{
        lead.type === 'product' ? '新品线索' : '成分线索'
      }}</span>
      <button
        class="sel-link"
        :disabled="saving"
        :aria-pressed="hasPin(lead)"
        @click="toggle"
      >
        <BookmarkCheck v-if="hasPin(lead)" :size="16" /><Bookmark
          v-else
          :size="16"
        />{{ hasPin(lead) ? '已收藏' : '收藏' }}
      </button>
    </div>
    <div class="sel-media">
      <ProductThumb :product="p" :ingredient="lead.type === 'ingredient'" />
      <div>
        <h2>{{ lead.title }}</h2>
        <small>{{ marketName(market) }} ·
          {{
            p
              ? [
                  p.brand,
                  p.sourcePlatform || p.sourceProvider,
                  p.sourceProductId,
                ]
                  .filter(Boolean)
                  .join(' · ') || '已入池'
              : f?.platforms?.join(' / ') || '已存成分线索'
          }}</small>
      </div>
    </div>
    <template v-if="p">
      <p v-if="p.titleZh && p.title !== p.titleZh" class="sel-original">
        {{ p.title }}
      </p>
      <div class="sel-counts">
        <div>
          <small>商品售价</small><b>{{ p.price > 0 ? cash(p.price, p.currency) : '—' }}</b>
        </div>
        <div>
          <small>{{
            p.sourceMetrics?.monthlySales == null &&
            p.sourceMetrics?.reportedSales != null
              ? '来源报告销量'
              : '月销估算'
          }}</small><b>{{
            num(p.sourceMetrics?.monthlySales ?? p.sourceMetrics?.reportedSales)
          }}</b>
        </div>
        <div>
          <small>{{
            proof?.dateBasis === 'exposure' ? '曝光日' : '上架日'
          }}</small><b>{{ (proof?.listingDate || '').slice(0, 10) || '—' }}</b>
        </div>
      </div>
      <div class="sel-line-block">
        <Package :size="18" />
        <div>
          <small>{{ proof?.label || '入池记录' }} ·
            {{ p.sourceProvider || '已有商品资料' }}</small>
          <strong>{{
            [
              p.ingredientZh || p.ingredient,
              p.formZh || p.form,
              p.sizeZh || p.size,
            ]
              .filter(Boolean)
              .join(' · ') || '暂缺成分或剂型'
          }}</strong>
          <small>入池观测 {{ utcDay(proof?.observedAt) }}
            <template
              v-if="
                p.sourceMetrics?.monthlySales != null &&
                p.sourceMetrics?.reportedSales != null
              "
              >· 来源报告销量
              {{ num(p.sourceMetrics.reportedSales) }} 件</template></small>
          <a
            v-if="url"
            :href="url"
            rel="noreferrer noopener"
            target="_blank"
            class="sel-link"
            >原始来源 <ExternalLink :size="13" /></a>
        </div>
      </div>
    </template>
    <template v-else-if="f">
      <p class="sel-original">{{ f.summary }}</p>
      <div class="sel-counts">
        <div>
          <small>原帖 / 评论</small><b>{{ num(f.current?.postCount) }} /
            {{ num(f.current?.commentCount) }}</b>
        </div>
        <div>
          <small>独立作者</small><b>{{ num(f.current?.authorCount) }}</b>
        </div>
        <div>
          <small>较前周提及</small><b>{{
            f.comparisonReady && f.observedChange != null
              ? (f.observedChange > 0 ? '+' : '') + num(f.observedChange)
              : '待积累'
          }}</b>
        </div>
      </div>
      <div class="sel-line-block">
        <MessagesSquare :size="18" />
        <div>
          <strong>讨论摘录</strong>
          <div
            v-for="(m, index) in (f.mentions || []).slice(0, expanded ? 6 : 1)"
            :key="m.id || index"
            class="sel-quote"
          >
            <p>{{ m.quote }}</p>
            <small>{{ m.community || m.platform }} ·
              {{ utcDay(m.publishedAt) }}</small>
            <a
              v-if="safeUrl(m.url)"
              :href="safeUrl(m.url)"
              target="_blank"
              rel="noreferrer noopener"
              class="sel-link"
              >查看原文 <ExternalLink :size="12" /></a>
          </div>
          <small v-if="!f.mentions?.length">暂无可核对的原文</small>
          <button
            v-else-if="f.mentions.length > 1"
            class="sel-link"
            @click="expanded = !expanded"
          >
            {{ expanded ? '收起' : '查看更多摘录' }}
          </button>
        </div>
      </div>
    </template>
    <div v-else class="sel-note">
      <Info :size="16" /> 原始记录不在当期列表，可用收藏时的短语继续验证。
    </div>
    <div class="sel-line-block">
      <Search :size="18" />
      <div>
        <small>建议搜索短语 · 待核对</small>
        <strong>{{ lead.scope || '手动填写搜索短语' }}</strong>
        <small>{{
          p
            ? '来自标题、成分或已关联关键词'
            : f
              ? '来自成分名称及原文，讨论量仅代表社区样本'
              : '来自收藏记录'
        }}</small>
      </div>
    </div>
    <div class="sel-note">
      <FlaskConical :size="17" /><span>先查{{ marketName(market) }}词库，无需建概念，不消耗采集额度。</span>
    </div>
    <div class="sel-actions">
      <button v-if="p" class="sel-btn" @click="$emit('decide', lead)">
        {{ decision(p.id) ? '查看判断' : '利润试算' }}
      </button>
      <button class="sel-btn primary grow" @click="$emit('verify', lead)">
        快速验证需求 <ArrowRight :size="17" />
      </button>
    </div>
    <button v-if="p" class="sel-link sel-bottom" @click="openProduct(p.id)">
      商品详情与历史趋势 <ChevronRight :size="14" />
    </button>
    <RouterLink
      v-else-if="f"
      class="sel-link sel-bottom"
      :to="{ path: '/ingredient-research', query: { market } }"
    >
      完整成分周报 <ChevronRight :size="14" />
    </RouterLink>
  </div>
</template>
