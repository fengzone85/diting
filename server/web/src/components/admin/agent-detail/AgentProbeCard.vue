<script setup lang="ts">
// 后台节点详情·探针配置与保存/重置/删除操作（2026-12-09 从 AgentDetailView.vue 拆出）。
import { t } from '../../../composables/useI18n';
import type { Agent } from '../../../services/types';
import FormInput from '../../ui/FormInput.vue';

interface Props {
  form: Partial<Agent>;
  saving: boolean;
}

defineProps<Props>();

const emit = defineEmits<{
  (e: 'update:probeTargets', v: string): void;
  (e: 'save'): void;
  (e: 'reset'): void;
  (e: 'remove'): void;
}>();
</script>

<template>
  <div class="glass p-6">
    <h2 class="mb-4 text-lg font-semibold">{{ t('agent.probeTargets') }}</h2>
    <FormInput
      :model-value="form.probe_targets"
      :label="t('agent.probeTargetsLabel')"
      type="textarea"
      @update:model-value="emit('update:probeTargets', $event as string)"
    />
    <p class="mb-4 text-xs text-muted">{{ t('agent.probeHint') }}</p>
    <div class="flex gap-3">
      <button :disabled="saving" class="rounded-lg bg-sky-500 px-6 py-2 text-sm font-medium text-white hover:bg-sky-400 disabled:opacity-50" @click="emit('save')">
        {{ saving ? t('agent.saving') : t('common.save') }}
      </button>
      <button class="btn-ghost px-4 py-2 text-sm" @click="emit('reset')">
        {{ t('common.reset') }}
      </button>
      <button class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-sm text-rose-300 hover:bg-rose-500/20" @click="emit('remove')">
        {{ t('common.delete') }}
      </button>
    </div>
  </div>
</template>
