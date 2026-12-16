<script setup lang="ts">
// 简约节点卡·速率/累计流量/到期三张小卡（2026-12-09 从 NodeCardSimple.vue 拆出）。
import { t } from '../../composables/useI18n';
import type { Agent } from '../../services/types';
import { ArrowUp, ArrowDown, Upload, Download } from '../icons';

interface Props {
  agent: Agent;
  netOut: string;
  netIn: string;
  totalUp: string;
  totalDown: string;
  expireDays: number | null;
  isWindows: boolean;
}

defineProps<Props>();
</script>

<template>
  <div class="grid gap-1.5 grid-cols-3">
    <div class="flex flex-col gap-0.5 rounded-lg bg-slate-500/5 min-w-0 overflow-hidden" style="padding: 6px 8px;">
      <div class="text-[11px] text-muted-foreground flex items-center gap-1">
        <ArrowUp :size="11" />
        <span class="tabular-nums truncate">{{ netOut }}</span>
      </div>
      <div class="text-[11px] text-muted flex items-center gap-1">
        <ArrowDown :size="11" />
        <span class="tabular-nums truncate">{{ netIn }}</span>
      </div>
    </div>
    <div class="flex flex-col gap-0.5 rounded-lg bg-slate-500/5 min-w-0 overflow-hidden" style="padding: 6px 8px;">
      <div class="text-[11px] text-muted-foreground flex items-center gap-1">
        <Upload :size="11" />
        <span class="tabular-nums truncate">{{ totalUp }}</span>
      </div>
      <div class="text-[11px] text-muted-foreground flex items-center gap-1">
        <Download :size="11" />
        <span class="tabular-nums truncate">{{ totalDown }}</span>
      </div>
    </div>
    <div class="flex flex-col gap-0.5 rounded-lg bg-slate-500/5 min-w-0 overflow-hidden" style="padding: 6px 8px;">
      <template v-if="expireDays != null">
        <div class="text-[11px] text-muted-foreground flex items-center gap-0.5 truncate">
          <span class="truncate">{{ t('card.remainingDays', { n: expireDays }) }}</span>
        </div>
      </template>
      <template v-else-if="isWindows">
        <div class="text-[11px] text-muted-foreground tabular-nums">
          {{ t('card.process') }}: {{ agent.process_count != null ? agent.process_count : '—' }}
        </div>
      </template>
      <template v-else>
        <div class="text-[11px] text-muted-foreground tabular-nums">
          {{ t('card.load') }}: {{ agent.load1 != null ? agent.load1.toFixed(2) : '—' }}
        </div>
        <div class="text-[11px] text-muted-foreground tabular-nums">
          {{ agent.load5 != null ? agent.load5.toFixed(2) : '—' }} / {{ agent.load15 != null ? agent.load15.toFixed(2) : '—' }}
        </div>
      </template>
    </div>
  </div>
</template>
