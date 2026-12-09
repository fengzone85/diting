<script setup lang="ts">
// 后台节点详情·基本信息卡（2026-12-09 从 AgentDetailView.vue 拆出）。
import { t } from '../../../composables/useI18n';
import type { Agent } from '../../../services/types';
import FormInput from '../../ui/FormInput.vue';

interface Props {
  form: Partial<Agent>;
  patch: (key: keyof Agent, value: unknown) => void;
}

defineProps<Props>();
</script>

<template>
  <div class="glass p-6">
    <h2 class="mb-4 text-lg font-semibold">{{ t('agent.basicInfo') }}</h2>
    <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
      <FormInput :model-value="form.name" :label="t('common.name')" @update:model-value="patch('name', $event)" />
      <FormInput :model-value="form.merchant" :label="t('agent.merchant')" @update:model-value="patch('merchant', $event)" />
      <FormInput :model-value="form.group" :label="t('agent.group')" @update:model-value="patch('group', $event)" />
      <FormInput :model-value="form.country" :label="t('agent.country')" placeholder="CN" @update:model-value="patch('country', $event)" />
      <div class="md:col-span-2">
        <FormInput :model-value="form.note" :label="t('agent.note')" type="textarea" @update:model-value="patch('note', $event)" />
      </div>
      <div class="md:col-span-2">
        <label class="flex cursor-pointer items-center gap-2 text-sm text-secondary">
          <input
            :checked="!!form.hidden"
            type="checkbox"
            class="switch"
            @change="patch('hidden', ($event.target as HTMLInputElement).checked)"
          />
          <span>{{ t('agent.publicHidden') }}</span>
        </label>
        <p class="mt-1 text-[11px] leading-relaxed text-muted">{{ t('agent.publicHiddenHint') }}</p>
      </div>
    </div>
  </div>
</template>
