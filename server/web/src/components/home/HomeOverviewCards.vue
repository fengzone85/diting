<script setup lang="ts">
// 首页顶部总览卡栅格（2026-12-09 从 HomeView.vue 拆出）。
// 列数随卡片数量自适应（auto-fit），固定行高 6.125rem 保证跨行对齐。
import StatCard from '../ui/StatCard.vue';
import type { OverviewCardItem } from '../../composables/useHomeOverview';

interface Props {
  items: OverviewCardItem[];
  transitionKey: string;
}

defineProps<Props>();
</script>

<template>
  <div class="mb-4 grid auto-rows-[6.125rem] grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3 sm:gap-4">
    <StatCard
      v-for="(c, i) in items"
      :key="i"
      size="sm"
      :label="c.label"
      :value="c.value"
      :sub="c.sub"
      :compact="c.compact"
      :sub-big="c.subBig"
      :spread="c.spread"
      :bold-sub="c.boldSub"
      :variant="c.variant"
      :icon="c.icon"
      :tooltip="c.tooltip"
      :value-tone="c.valueTone"
      :value-parts="c.valueParts"
      :transition-key="transitionKey"
    />
  </div>
</template>
