<script setup lang="ts">
// 简约节点卡·延迟/丢包柱状面板（2026-12-09 从 NodeCardSimple.vue 拆出）。
import { t } from '../../composables/useI18n';
import type { SimplePingBar } from '../../composables/useNodeCardSimple';

interface Props {
  latencyBars: SimplePingBar[];
  lossBars: SimplePingBar[];
  avgLatency: string;
  avgLoss: string;
}

defineProps<Props>();
</script>

<template>
  <div class="grid grid-cols-2 gap-1.5">
    <!-- 延迟面板 -->
    <div class="group/panel relative flex flex-col rounded-lg bg-slate-500/5" style="gap: 6px; padding: 8px; height: 44px;">
      <div class="flex items-center justify-between text-[11px] leading-none">
        <span class="text-muted-foreground">{{ t('card.latency') || '延迟' }}</span>
        <span class="font-medium tabular-nums text-content">{{ avgLatency }}</span>
      </div>
      <div
        class="grid items-end gap-[1px] opacity-80 group-hover/panel:opacity-100"
        :style="{ height: '11px', gridTemplateColumns: `repeat(${latencyBars.length}, minmax(0, 1fr))`, gridTemplateRows: '11px' }"
      >
        <span
          v-for="bar in latencyBars"
          :key="bar.key"
          class="group/data-tooltip relative block h-full w-full"
        >
          <span
            :class="['block h-full w-full rounded-[1px] transition-transform duration-150 group-hover/data-tooltip:scale-y-160 group-hover/panel:opacity-60 group-hover/data-tooltip:opacity-100', bar.className]"
          ></span>
          <span v-if="bar.tooltip" class="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] opacity-0 group-hover/data-tooltip:opacity-100" style="background: rgba(0,0,0,0.85); color: #fff;">
            {{ bar.tooltip }}
          </span>
        </span>
      </div>
    </div>
    <!-- 丢包面板 -->
    <div class="group/panel relative flex flex-col rounded-lg bg-slate-500/5" style="gap: 6px; padding: 8px; height: 44px;">
      <div class="flex items-center justify-between text-[11px] leading-none">
        <span class="text-muted-foreground">{{ t('card.loss') || '丢包' }}</span>
        <span class="font-medium tabular-nums text-content">{{ avgLoss }}</span>
      </div>
      <div
        class="grid items-end gap-[1px] opacity-80 group-hover/panel:opacity-100"
        :style="{ height: '11px', gridTemplateColumns: `repeat(${lossBars.length}, minmax(0, 1fr))`, gridTemplateRows: '11px' }"
      >
        <span
          v-for="bar in lossBars"
          :key="bar.key"
          class="group/data-tooltip relative block h-full w-full"
        >
          <span
            :class="['block h-full w-full rounded-[1px] transition-transform duration-150 group-hover/data-tooltip:scale-y-160 group-hover/panel:opacity-60 group-hover/data-tooltip:opacity-100', bar.className]"
          ></span>
          <span v-if="bar.tooltip" class="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] opacity-0 group-hover/data-tooltip:opacity-100" style="background: rgba(0,0,0,0.85); color: #fff;">
            {{ bar.tooltip }}
          </span>
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bg-signal-1 { background-color: var(--signal-1); }
.bg-signal-2 { background-color: var(--signal-2); }
.bg-signal-3 { background-color: var(--signal-3); }
.bg-signal-4 { background-color: var(--signal-4); }
.bg-signal-5 { background-color: var(--signal-5); }

/* 信号图案 - 直接从参考面板 CSS 复制 */
.ping-signal-pattern-2 {
  background-image: repeating-linear-gradient(135deg, transparent 0 2px, rgba(255,255,255,0.45) 2px 3px);
}
.ping-signal-pattern-3 {
  background-image: repeating-linear-gradient(90deg, transparent 0 2px, rgba(0,0,0,0.28) 2px 3px);
}
.ping-signal-pattern-4 {
  background-image: repeating-linear-gradient(45deg, transparent 0 1px, rgba(255,255,255,0.58) 1px 2px);
}

/* 空状态柱 */
.bg-muted-foreground\/10 {
  background-color: rgba(127, 127, 127, 0.1);
}
.bg-muted-foreground\/15 {
  background-color: rgba(127, 127, 127, 0.15);
}
</style>
