<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import type { Agent } from '../services/types';
import { formatBytes } from '../utils/format';
import { useI18n } from '../composables/useI18n';
import { useNodeCardSimple } from '../composables/useNodeCardSimple';
import { Cpu, Memory, HardDisk, TransferData } from './icons';
import SimpleMetaCards from './node-card-simple/SimpleMetaCards.vue';
import SimplePingBars from './node-card-simple/SimplePingBars.vue';

const { t } = useI18n();

const props = defineProps<{
  agent: Agent;
  draggable?: boolean;
  tag?: string;
  tags?: string[];
}>();

const emit = defineEmits<{
  (e: 'dragstart', event: DragEvent): void;
  (e: 'dragend', event: DragEvent): void;
}>();

const {
  cpu, memPct, merchantName, priceLabel, isWindows, memUsed, diskUsed, diskPct,
  trafficUsed, trafficPct, barStatus, barBg, uptimeDays,
  remainingDays, remainingValueLabel,
  netOut, netIn, totalUp, totalDown, probeRows, derivedTags,
} = useNodeCardSimple(computed(() => props.agent));

const allTags = computed(() => {
  const list = [...(props.tags || []), ...derivedTags.value];
  return Array.from(new Set(list.filter(Boolean))).slice(0, 6);
});
</script>

<template>
  <RouterLink
    :to="`/node/${agent.id}`"
    class="glass card-hover node-card-simple block"
    :draggable="draggable"
    @dragstart="emit('dragstart', $event)"
    @dragend="emit('dragend', $event)"
  >
    <!-- Header: status + name + flag/tag - 对齐参考面板 CardX header px-4 py-3 -->
    <div class="flex items-center gap-2 min-w-0 px-4 py-3">
      <div class="relative size-2.5 shrink-0">
        <span class="size-2.5 rounded-full block" :style="{ background: agent.online ? 'var(--success)' : 'var(--danger)' }"></span>
        <span class="animate-ping absolute inset-0 rounded-full opacity-60" :style="{ background: agent.online ? 'var(--success)' : 'var(--danger)' }"></span>
      </div>
      <span class="text-sm font-bold flex-1 min-w-0 truncate text-content">{{ agent.name }}</span>
      <div class="flex gap-1.5 items-center shrink-0">
        <img
          v-if="agent.country"
          :src="`/flags/${(agent.country || '').toLowerCase()}.svg`"
          class="size-5 shrink-0"
          :alt="agent.country"
        />
        <span v-if="tag" class="text-[11px] px-2 py-0.5 rounded-full bg-slate-500/10 text-muted-foreground leading-tight">{{ tag }}</span>
        <span v-if="merchantName && !tag" class="text-[11px] px-2 py-0.5 rounded-full bg-slate-500/10 text-muted-foreground leading-tight">{{ merchantName }}</span>
      </div>
    </div>

    <!-- Content area: 对齐参考面板内容区 p-4 pt-0 + flex flex-col gap-3 -->
    <div class="flex flex-col gap-3 px-4 pb-4">
    <!-- Uptime + Price row -->
    <div class="relative z-20 flex items-center gap-1.5 -mt-1 h-[19px] overflow-hidden">
      <span class="shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-slate-500/10 text-muted-foreground leading-tight">
        {{ t('card.uptimeDays', { n: uptimeDays }) }}
      </span>
      <!-- 价格口径对齐参考面板：0 = 不显示、-1 = 免费、>0 = 实际金额 -->
      <span v-if="priceLabel" class="min-w-0 truncate text-[11px] px-2 py-0.5 rounded-full bg-slate-500/10 text-muted-foreground leading-tight">
        {{ priceLabel }}
      </span>
    </div>

    <!-- Metrics: 2-col grid - 对齐参考面板 wt: gap-x-4 gap-y-2.5 -->
    <div class="grid grid-cols-2 gap-x-4 gap-y-2.5">
      <!-- CPU -->
      <div class="flex flex-col gap-1">
        <div class="flex justify-between text-xs">
          <span class="flex items-center gap-1.5 font-medium text-content">
            <Cpu :size="14" style="color: #60a5fa" />
            <span>CPU</span>
          </span>
          <span class="tabular-nums font-medium text-content">{{ cpu.toFixed(1) }}%</span>
        </div>
        <div class="relative w-full overflow-hidden rounded-full" style="height: 4px; background: var(--bg-surface);">
          <div class="h-full rounded-full transition-[width] duration-300 ease-out" :style="{ width: `${Math.min(cpu, 100)}%`, background: barBg(barStatus(cpu)) }"></div>
        </div>
        <div class="text-[11px] text-muted truncate">
          {{ isWindows
            ? `${t('card.process')}: ${agent.process_count != null ? agent.process_count : '—'}`
            : `${agent.load1 != null ? agent.load1.toFixed(2) : '—'}, ${agent.load5 != null ? agent.load5.toFixed(2) : '—'}, ${agent.load15 != null ? agent.load15.toFixed(2) : '—'}` }}
        </div>
      </div>
      <!-- RAM -->
      <div class="flex flex-col gap-1">
        <div class="flex justify-between text-xs">
          <span class="flex items-center gap-1.5 font-medium text-content">
            <Memory :size="14" style="color: #34d399" />
            <span>{{ t('card.memory') }}</span>
          </span>
          <span class="tabular-nums font-medium text-content">{{ memPct.toFixed(1) }}%</span>
        </div>
        <div class="relative w-full overflow-hidden rounded-full" style="height: 4px; background: var(--bg-surface);">
          <div class="h-full rounded-full transition-[width] duration-300 ease-out" :style="{ width: `${Math.min(memPct, 100)}%`, background: barBg(barStatus(memPct)) }"></div>
        </div>
        <div class="text-[11px] text-muted truncate" :title="memUsed">{{ memUsed }}</div>
      </div>
      <!-- Disk -->
      <div class="flex flex-col gap-1">
        <div class="flex justify-between text-xs">
          <span class="flex items-center gap-1.5 font-medium text-content">
            <HardDisk :size="14" style="color: #fb923c" />
            <span>{{ t('card.disk') }}</span>
          </span>
          <span class="tabular-nums font-medium text-content">{{ diskPct.toFixed(1) }}%</span>
        </div>
        <div class="relative w-full overflow-hidden rounded-full" style="height: 4px; background: var(--bg-surface);">
          <div class="h-full rounded-full transition-[width] duration-300 ease-out" :style="{ width: `${Math.min(diskPct, 100)}%`, background: barBg(barStatus(diskPct)) }"></div>
        </div>
        <div class="text-[11px] text-muted truncate">{{ diskUsed }}</div>
      </div>
      <!-- Traffic -->
      <div class="flex flex-col gap-1">
        <div class="flex justify-between text-xs">
          <span class="flex items-center gap-1.5 font-medium text-content">
            <TransferData :size="14" style="color: #38bdf8" />
            <span>{{ t('card.traffic') }}</span>
          </span>
          <span class="tabular-nums font-medium" :style="{ color: trafficPct >= 95 ? 'var(--danger)' : trafficPct >= 80 ? 'var(--warning)' : 'var(--success)' }">
            {{ trafficPct > 0 ? `${trafficPct.toFixed(1)}%` : '∞' }}
          </span>
        </div>
        <div class="relative w-full overflow-hidden rounded-full" style="height: 4px; background: var(--bg-surface);">
          <div
            v-if="trafficPct > 0"
            class="h-full rounded-full transition-[width] duration-300 ease-out"
            :style="{ width: `${trafficPct}%`, background: barBg(barStatus(trafficPct)) }"
          ></div>
        </div>
        <div class="text-[11px] truncate" :style="{ color: trafficPct >= 95 ? 'var(--danger)' : 'var(--text-muted)' }">
          {{ formatBytes(trafficUsed.used) }}<span v-if="trafficUsed.limit"> / {{ formatBytes(trafficUsed.limit) }}</span>
        </div>
      </div>
    </div>

    <SimpleMetaCards
      :agent="agent"
      :net-out="netOut"
      :net-in="netIn"
      :total-up="totalUp"
      :total-down="totalDown"
      :remaining-days="remainingDays"
      :remaining-value="remainingValueLabel"
      :is-windows="isWindows"
    />

    <SimplePingBars :rows="probeRows" />

    <!-- Tags：custom_tags + 重置日/配额派生，备注不参与 -->
    <div v-if="allTags.length" class="flex flex-wrap gap-1">
      <span
        v-for="tagText in allTags"
        :key="tagText"
        class="text-[11px] rounded-full px-2 py-0.5 bg-slate-500/10 text-muted-foreground leading-tight"
        :title="tagText"
      >
        {{ tagText }}
      </span>
    </div>
    </div><!-- /content area -->

    <!-- Offline overlay -->
    <div v-if="!agent.online" class="absolute inset-0 flex flex-col items-center justify-center z-10 rounded-xl" style="background: rgba(0,0,0,0.2); backdrop-filter: blur(2px); -webkit-backdrop-filter: blur(2px);">
      <div class="text-sm font-semibold" style="color: var(--danger);">{{ t('card.offline') }}</div>
    </div>
  </RouterLink>
</template>

<style scoped>
.node-card-simple {
  width: 100%;
  max-width: var(--card-max, 330px);   /* 由 HomeView 按 card_size 档位下发 */
  border-radius: 14px;                /* 对齐参考主题节点卡圆角（顶部总览卡仍为 10px） */
  position: relative;
  overflow: hidden;
}
</style>
