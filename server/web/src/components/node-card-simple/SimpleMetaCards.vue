<script setup lang="ts">
// 简约节点卡·速率/累计流量/到期三张小卡（2026-12-09 从 NodeCardSimple.vue 拆出）。
import { t } from '../../composables/useI18n';
import type { Agent } from '../../services/types';
import { ArrowUp, ArrowDown, Upload, Download, Calendar, Wallet } from '../icons';

interface Props {
  agent: Agent;
  netOut: string;
  netIn: string;
  totalUp: string;
  totalDown: string;
  remainingDays: number | null;
  remainingValue: string;
  isWindows: boolean;
}

defineProps<Props>();
</script>

<template>
  <div class="grid gap-1.5 grid-cols-3">
    <div class="flex flex-col gap-0.5 rounded-lg bg-slate-500/5 min-w-0 overflow-hidden" style="padding: 6px 7px;">
      <div class="text-[10px] text-muted-foreground flex items-center gap-1">
        <ArrowUp :size="11" />
        <span class="tabular-nums truncate">{{ netOut }}</span>
      </div>
      <div class="text-[10px] text-muted flex items-center gap-1">
        <ArrowDown :size="11" />
        <span class="tabular-nums truncate">{{ netIn }}</span>
      </div>
    </div>
    <div class="flex flex-col gap-0.5 rounded-lg bg-slate-500/5 min-w-0 overflow-hidden" style="padding: 6px 7px;">
      <div class="text-[10px] text-muted-foreground flex items-center gap-1">
        <Upload :size="11" />
        <span class="tabular-nums truncate">{{ totalUp }}</span>
      </div>
      <div class="text-[10px] text-muted-foreground flex items-center gap-1">
        <Download :size="11" />
        <span class="tabular-nums truncate">{{ totalDown }}</span>
      </div>
    </div>
    <div class="flex flex-col gap-0.5 rounded-lg bg-slate-500/5 min-w-0 overflow-hidden" style="padding: 6px 7px;">
      <template v-if="remainingDays != null || remainingValue">
        <div v-if="remainingDays != null" class="text-[10px] text-muted-foreground flex items-center gap-1 min-w-0">
          <Calendar :size="11" />
          <span class="truncate" :title="t('card.remainingDays', { n: remainingDays })">
            {{ remainingDays <= 0 ? t('card.expired') : t('card.daysLeft', { n: remainingDays }) }}
          </span>
        </div>
        <div v-if="remainingValue" class="text-[10px] text-muted-foreground flex items-center gap-1 min-w-0">
          <Wallet :size="11" />
          <span class="tabular-nums truncate">{{ remainingValue }}</span>
        </div>
      </template>
      <template v-else-if="isWindows">
        <div class="text-[10px] text-muted-foreground tabular-nums">
          {{ t('card.process') }}: {{ agent.process_count != null ? agent.process_count : '—' }}
        </div>
      </template>
      <template v-else>
        <div class="text-[10px] text-muted-foreground tabular-nums">
          {{ t('card.load') }}: {{ agent.load1 != null ? agent.load1.toFixed(2) : '—' }}
        </div>
        <div class="text-[10px] text-muted-foreground tabular-nums">
          {{ agent.load5 != null ? agent.load5.toFixed(2) : '—' }} / {{ agent.load15 != null ? agent.load15.toFixed(2) : '—' }}
        </div>
      </template>
    </div>
  </div>
</template>
