<script setup lang="ts">
// 后台节点详情·安装/修改命令与令牌卡（2026-12-09 从 AgentDetailView.vue 拆出）。
import { t } from '../../../composables/useI18n';
import type { InstallCommands, ModifyCommands } from '../../../services/types';

interface Props {
  commands: { install?: InstallCommands; modify?: ModifyCommands };
  probeTargets: string;
  newToken: string;
  showToken: boolean;
}

defineProps<Props>();

const emit = defineEmits<{
  (e: 'update:probeTargets', v: string): void;
  (e: 'toggle-visibility'): void;
  (e: 'refresh'): void;
  (e: 'copy', text: string): void;
  (e: 'reset-token'): void;
}>();
</script>

<template>
  <div class="glass p-6">
    <h2 class="mb-4 text-lg font-semibold">{{ t('agent.installCmds') }}</h2>
    <div class="mb-4">
      <label class="mb-1 block text-sm text-secondary">{{ t('agent.cmdProbePreview') }}</label>
      <div class="flex gap-2">
        <input
          :value="probeTargets"
          class="field-control min-w-0 flex-1"
          @input="emit('update:probeTargets', ($event.target as HTMLInputElement).value)"
        />
        <button class="btn-ghost px-3 py-2 text-sm" @click="emit('refresh')">{{ t('agent.refresh') }}</button>
      </div>
    </div>

    <div class="mb-4 space-y-3">
      <div>
        <div class="mb-1 flex items-center justify-between">
          <label class="text-xs text-secondary">{{ t('agents.linux') }}</label>
          <button class="text-xs text-sky-400 hover:text-sky-300" @click="emit('copy', commands.install?.native_cmd || '')">{{ t('common.copy') }}</button>
        </div>
        <textarea readonly rows="4" class="field-control field-mono w-full" :value="commands.install?.native_cmd" />
      </div>
      <div>
        <div class="mb-1 flex items-center justify-between">
          <label class="text-xs text-secondary">{{ t('agents.docker') }}</label>
          <button class="text-xs text-sky-400 hover:text-sky-300" @click="emit('copy', commands.install?.docker_cmd || '')">{{ t('common.copy') }}</button>
        </div>
        <textarea readonly rows="4" class="field-control field-mono w-full" :value="commands.install?.docker_cmd" />
      </div>
      <div>
        <div class="mb-1 flex items-center justify-between">
          <label class="text-xs text-secondary">{{ t('agents.windows') }}</label>
          <button class="text-xs text-sky-400 hover:text-sky-300" @click="emit('copy', commands.install?.windows_cmd || '')">{{ t('common.copy') }}</button>
        </div>
        <textarea readonly rows="3" class="field-control field-mono w-full" :value="commands.install?.windows_cmd" />
      </div>
    </div>

    <div class="border-t border-divider pt-4">
      <h3 class="mb-2 text-sm font-semibold">{{ t('agent.modifyProbeTargets') }}</h3>
      <div class="mb-2">
        <div class="mb-1 flex items-center justify-between">
          <label class="text-xs text-secondary">Linux</label>
          <button class="text-xs text-sky-400 hover:text-sky-300" @click="emit('copy', commands.modify?.linux_cmd || '')">{{ t('common.copy') }}</button>
        </div>
        <textarea readonly rows="4" class="field-control field-mono w-full" :value="commands.modify?.linux_cmd" />
      </div>
      <div>
        <div class="mb-1 flex items-center justify-between">
          <label class="text-xs text-secondary">Windows</label>
          <button class="text-xs text-sky-400 hover:text-sky-300" @click="emit('copy', commands.modify?.windows_cmd || '')">{{ t('common.copy') }}</button>
        </div>
        <textarea readonly rows="4" class="field-control field-mono w-full" :value="commands.modify?.windows_cmd" />
      </div>
    </div>

    <div class="mt-4 border-t border-divider pt-4">
      <button class="w-full rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-300 hover:bg-amber-500/20" @click="emit('reset-token')">
        {{ t('agent.resetTokenBtn') }}
      </button>
      <div v-if="newToken" class="mt-3">
        <label class="mb-1 block text-xs text-secondary">{{ t('agent.newToken') }}</label>
        <div class="flex gap-2">
          <input :type="showToken ? 'text' : 'password'" readonly class="field-control field-mono min-w-0 flex-1" :value="newToken" />
          <button class="btn-ghost px-3 py-2 text-xs" @click="emit('toggle-visibility')">{{ showToken ? t('common.hide') : t('common.show') }}</button>
          <button class="btn-ghost px-3 py-2 text-xs" @click="emit('copy', newToken)">{{ t('common.copy') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
