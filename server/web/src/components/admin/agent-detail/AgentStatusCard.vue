<script setup lang="ts">
// 后台节点详情·状态卡（2026-12-09 从 AgentDetailView.vue 拆出）。
import { t } from '../../../composables/useI18n';
import { formatTimestamp } from '../../../utils/agentAdmin';
import type { Agent } from '../../../services/types';

interface Props {
  agent: Agent | undefined;
  agentLatest: string;
  versionOutdated: boolean;
}

defineProps<Props>();
</script>

<template>
  <div class="glass p-6">
    <h2 class="mb-4 text-lg font-semibold">{{ t('agent.status') }}</h2>
    <div class="space-y-2 text-sm">
      <div class="flex justify-between"><span class="text-secondary">ID</span><span class="font-mono text-slate-200">{{ agent?.id }}</span></div>
      <div class="flex justify-between"><span class="text-secondary">{{ t('agent.os') }}</span><span class="text-slate-200">{{ agent?.os || '-' }}</span></div>
      <div class="flex justify-between"><span class="text-secondary">{{ t('node.hostname') }}</span><span class="text-slate-200">{{ agent?.hostname || '-' }}</span></div>
      <div class="flex justify-between"><span class="text-secondary">{{ t('agent.version') }}</span>
        <span class="text-slate-200">{{ agent?.version || '-' }}
          <!-- S5.3-4：落后于最新 Release 时给可操作提示（含目标 tag） -->
          <span v-if="versionOutdated" class="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-300">
            {{ t('agent.upgradeAvailable') }} {{ agentLatest }}
          </span>
        </span>
      </div>
      <div class="flex justify-between"><span class="text-secondary">{{ t('agent.lastSeen') }}</span><span class="text-slate-200">{{ formatTimestamp(agent?.last_seen) }}</span></div>
    </div>
  </div>
</template>
