<script setup lang="ts">
// 后台节点详情·构建信息卡（2026-12-09 从 AgentDetailView.vue 拆出）。
// build_tag 由管理员手动标注；服务端不自动判定「是否官方构建」。
import { t } from '../../../composables/useI18n';
import type { Agent } from '../../../services/types';

interface Props {
  agent: Agent | undefined;
  buildTag: string;
  busy: boolean;
}

defineProps<Props>();

const emit = defineEmits<{
  (e: 'update:buildTag', v: string): void;
  (e: 'save'): void;
  (e: 'copy', text: string): void;
}>();
</script>

<template>
  <div class="glass p-6">
    <h2 class="mb-4 text-lg font-semibold">{{ t('agent.buildInfo') }}</h2>
    <div class="space-y-2 text-sm">
      <div class="flex items-center justify-between">
        <span class="text-secondary">{{ t('node.buildSha') }}</span>
        <span class="flex items-center gap-2">
          <span class="font-mono text-slate-200">{{ agent?.build_sha || '-' }}</span>
          <button v-if="agent?.build_sha" class="text-xs text-sky-400 hover:text-sky-300" @click="emit('copy', agent.build_sha)">{{ t('common.copy') }}</button>
        </span>
      </div>
      <div class="flex justify-between"><span class="text-secondary">{{ t('node.buildTime') }}</span><span class="text-slate-200">{{ agent?.build_time || '-' }}</span></div>
      <div class="flex justify-between"><span class="text-secondary">{{ t('node.platform') }}</span><span class="text-slate-200">{{ agent?.agent_platform || '-' }}</span></div>
      <div class="flex items-center justify-between gap-3">
        <span class="shrink-0 text-secondary">{{ t('node.buildTag') }}</span>
        <span class="flex flex-1 items-center justify-end gap-2">
          <input
            :value="buildTag"
            :placeholder="t('node.buildTagPlaceholder')"
            maxlength="32"
            class="field-control field-sm w-40"
            @input="emit('update:buildTag', ($event.target as HTMLInputElement).value)"
          />
          <button class="rounded-lg bg-sky-600 px-2 py-1 text-xs text-white hover:bg-sky-500 disabled:opacity-50" :disabled="busy" @click="emit('save')">
            {{ t('common.save') }}
          </button>
        </span>
      </div>
      <p class="pt-1 text-xs text-muted">{{ t('node.buildTagHint') }}</p>
      <p class="pt-1 text-xs leading-relaxed text-muted">{{ t('node.buildInfoHint') }}</p>
    </div>
  </div>
</template>
