<script setup lang="ts">
// 后台节点详情·计费卡（2026-12-09 从 AgentDetailView.vue 拆出）。
// 表单仍由父组件持有：输入通过 patch(key, value) 回传整对象，不直接改 prop。
import { t } from '../../../composables/useI18n';
import type { Agent } from '../../../services/types';
import FormInput from '../../ui/FormInput.vue';

interface Props {
  form: Partial<Agent>;
  longTerm: boolean;
  agent: Agent | undefined;
  billingCycles: ReadonlyArray<{ value: number; key: string }>;
  currencies: ReadonlyArray<{ symbol: string; key: string }>;
  patch: (key: keyof Agent, value: unknown) => void;
  setMonthRotate: (v: string | number | boolean | undefined) => void;
}

defineProps<Props>();

const emit = defineEmits<{
  (e: 'update:longTerm', v: boolean): void;
  (e: 'renew'): void;
}>();
</script>

<template>
  <div class="glass p-6">
    <h2 class="mb-4 text-lg font-semibold">{{ t('agent.billing') }}</h2>
    <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
      <FormInput :model-value="form.price" :label="t('agent.price')" type="number" @update:model-value="patch('price', $event)" />
      <div>
        <label class="mb-1 block text-sm text-secondary">{{ t('agent.currency') }}</label>
        <select
          :value="form.currency"
          class="field-control w-full"
          @change="patch('currency', ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="c in currencies" :key="c.symbol" :value="c.symbol">{{ c.symbol }} {{ t('agent.currency.' + c.key) }}</option>
        </select>
      </div>
      <div>
        <label class="mb-1 block text-sm text-secondary">{{ t('agent.billingCycle') }}</label>
        <select
          :value="form.billing_cycle"
          class="field-control w-full"
          @change="patch('billing_cycle', Number(($event.target as HTMLSelectElement).value))"
        >
          <option v-for="opt in billingCycles" :key="opt.value" :value="opt.value">{{ t('agent.cycle.' + opt.key) }}</option>
        </select>
      </div>
      <div>
        <div class="mb-1 flex items-center justify-between">
          <label class="block text-sm text-secondary">{{ t('agent.expireDate') }}</label>
          <label class="flex cursor-pointer items-center gap-1 text-xs text-slate-300">
            <input
              :checked="longTerm"
              type="checkbox"
              class="switch"
              @change="emit('update:longTerm', ($event.target as HTMLInputElement).checked)"
            />
            {{ t('agent.longTerm') }}
          </label>
        </div>
        <input
          :value="form.expire_at"
          type="date"
          :disabled="longTerm"
          class="field-control w-full disabled:cursor-not-allowed"
          @input="patch('expire_at', ($event.target as HTMLInputElement).value)"
        />
        <span v-if="longTerm" class="mt-1 block text-[11px] text-muted">{{ t('agent.longTermHint') }}</span>
      </div>
      <FormInput
        :model-value="form.monthly_quota_gb"
        :label="t('agent.monthlyQuota')"
        type="number"
        @update:model-value="patch('monthly_quota_gb', $event)"
      />
      <FormInput
        v-if="agent?.has_counter"
        :model-value="form.month_rotate ?? ''"
        :label="t('agent.monthRotate')"
        type="number"
        :hint="t('agent.monthRotateHint')"
        @update:model-value="setMonthRotate"
      />
      <div class="flex items-end">
        <label class="flex items-center gap-2 text-sm text-slate-300">
          <input
            :checked="form.auto_renewal"
            type="checkbox"
            class="switch"
            @change="patch('auto_renewal', ($event.target as HTMLInputElement).checked)"
          />
          {{ t('agent.autoRenew') }}
        </label>
      </div>
    </div>
    <div class="mt-4">
      <button class="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-sm text-sky-300 hover:bg-sky-500/20" @click="emit('renew')">
        {{ t('agent.renewCycle') }}
      </button>
    </div>
  </div>
</template>
