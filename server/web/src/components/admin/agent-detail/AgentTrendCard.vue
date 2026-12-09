<script setup lang="ts">
// 后台节点详情·历史趋势卡（2026-12-09 从 AgentDetailView.vue 拆出）。
import { t } from '../../../composables/useI18n';
import type { ChartPoint } from '../../../services/types';
import ChartLatency from '../../ChartLatency.vue';

interface Props {
  range: '1h' | '6h' | '24h' | '7d' | '30d';
  cpu: ChartPoint[];
  mem: ChartPoint[];
  net: ChartPoint[];
  error: string;
}

defineProps<Props>();

const emit = defineEmits<{
  (e: 'change-range', r: '1h' | '6h' | '24h' | '7d' | '30d'): void;
}>();

const RANGES = ['1h', '6h', '24h', '7d', '30d'] as const;
</script>

<template>
  <div class="glass p-6">
    <div class="mb-3 flex items-center justify-between">
      <h2 class="text-lg font-semibold">{{ t('agent.resourceTrend') }}</h2>
      <div class="flex gap-1 text-xs">
        <button
          v-for="r in RANGES"
          :key="r"
          :class="range === r ? 'bg-sky-500 text-white' : 'bg-slate-800 text-secondary'"
          class="rounded px-2 py-1 hover:opacity-80"
          @click="emit('change-range', r)"
        >{{ r }}</button>
      </div>
    </div>
    <div v-if="error" class="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200">{{ error }}</div>
    <div class="grid grid-cols-1 gap-4">
      <ChartLatency :title="t('agent.chartCpu')" :data="cpu" color="#38bdf8" />
      <ChartLatency :title="t('agent.chartMem')" :data="mem" color="#a78bfa" />
      <ChartLatency :title="t('agent.chartNet')" :data="net" color="#34d399" />
    </div>
  </div>
</template>
