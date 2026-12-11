<script setup lang="ts">
// 简约节点卡·延迟/丢包面板：按运营商分行，每行 20 段当前快照条。
import { computed } from 'vue';
import { t } from '../../composables/useI18n';
import { SIMPLE_BAR_COUNT, type SimpleProbeRow } from '../../composables/useNodeCardSimple';

interface Props {
  rows: SimpleProbeRow[];
}

const props = defineProps<Props>();

const panels = [
  { kind: 'latency' as const, labelKey: 'card.latency' },
  { kind: 'loss' as const, labelKey: 'card.loss' },
];

const networkLabel = computed(() => {
  const count = props.rows.length;
  if (count === 0) return '';
  if (count >= 3) return t('card.threeNetwork');
  return t('card.networks', { n: count });
});
</script>

<template>
  <div class="grid grid-cols-2 gap-1.5">
    <div
      v-for="panel in panels"
      :key="panel.kind"
      class="flex flex-col rounded-lg bg-slate-500/5"
      style="gap: 6px; padding: 8px;"
    >
      <div class="flex items-center justify-between text-[11px] leading-none">
        <span class="text-muted-foreground">{{ t(panel.labelKey) || panel.labelKey }}</span>
        <span v-if="networkLabel" class="text-[10px] text-muted-foreground/70">{{ networkLabel }}</span>
      </div>

      <div v-if="rows.length" class="flex flex-col" style="gap: 7px;">
        <div v-for="row in rows" :key="row.key" class="flex flex-col" style="gap: 3px;">
          <div class="flex items-center justify-between gap-1 text-[11px] leading-none">
            <span class="flex items-center gap-1 min-w-0">
              <span class="size-1.5 shrink-0 rounded-full" :style="{ background: row.dotColor }"></span>
              <span class="truncate text-muted-foreground">{{ row.label }}</span>
            </span>
            <span class="shrink-0 font-medium tabular-nums text-content">
              {{ panel.kind === 'latency' ? row.latency : row.loss }}
            </span>
          </div>
          <div
            class="grid gap-[1px]"
            :style="{ gridTemplateColumns: `repeat(${SIMPLE_BAR_COUNT}, minmax(0, 1fr))` }"
          >
            <span
              v-for="n in SIMPLE_BAR_COUNT"
              :key="n"
              :class="['block h-[4px] rounded-[1px]', panel.kind === 'latency' ? row.latencyClass : row.lossClass]"
            ></span>
          </div>
        </div>
      </div>

      <div v-else class="flex flex-col" style="gap: 3px;">
        <div class="text-[11px] leading-none text-muted-foreground">—</div>
        <div
          class="grid gap-[1px]"
          :style="{ gridTemplateColumns: `repeat(${SIMPLE_BAR_COUNT}, minmax(0, 1fr))` }"
        >
          <span
            v-for="n in SIMPLE_BAR_COUNT"
            :key="n"
            class="block h-[4px] rounded-[1px] bg-muted-foreground/10"
          ></span>
        </div>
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
.bg-muted-foreground\/20 {
  background-color: rgba(127, 127, 127, 0.2);
}
</style>
