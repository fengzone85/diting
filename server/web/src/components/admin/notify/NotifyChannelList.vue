<script setup lang="ts">
// 通知渠道列表（2026-12-09 从 NotifyPanel.vue 拆出）。
import { t } from '../../../composables/useI18n';
import type { NotifyChannel } from '../../../services/types';

interface Props {
  channels: NotifyChannel[];
}

defineProps<Props>();

const emit = defineEmits<{
  (e: 'test', ch: NotifyChannel): void;
  (e: 'toggle', ch: NotifyChannel): void;
  (e: 'edit', ch: NotifyChannel): void;
  (e: 'remove', ch: NotifyChannel): void;
}>();
</script>

<template>
  <div class="overflow-x-auto">
    <table class="w-full text-left text-sm">
      <thead class="text-xs text-muted">
        <tr>
          <th class="py-2">{{ t('settings.channelName') }}</th>
          <th class="py-2">{{ t('settings.channelType') }}</th>
          <th class="py-2">{{ t('common.actions') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="ch in channels" :key="ch.id" class="border-t border-slate-800">
          <td class="py-2 pr-3">
            {{ ch.name }}
            <span v-if="!ch.enabled" class="ml-2 rounded bg-slate-700 px-1.5 py-0.5 text-[10px] text-secondary">{{ t('settings.disabled') }}</span>
            <span
              v-else-if="ch.ready === false"
              class="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300"
              :title="t('settings.notConfiguredHint')"
            >{{ t('settings.notConfigured') }}</span>
          </td>
          <td class="py-2 pr-3 text-xs text-secondary">
            {{ ch.type }}
            <span v-if="ch.type !== 'webhook'" class="ml-1 text-muted">({{ t('settings.builtinChannel') }})</span>
          </td>
          <td class="py-2">
            <div class="flex flex-wrap gap-2 text-xs">
              <button type="button" class="text-sky-400 hover:underline" @click="emit('test', ch)">{{ t('settings.test') }}</button>
              <button type="button" class="text-slate-300 hover:underline" @click="emit('toggle', ch)">
                {{ ch.enabled ? t('settings.disable') : t('settings.enable') }}
              </button>
              <template v-if="ch.type === 'webhook'">
                <button type="button" class="text-violet-400 hover:underline" @click="emit('edit', ch)">{{ t('common.edit') }}</button>
                <button type="button" class="text-rose-400 hover:underline" @click="emit('remove', ch)">{{ t('common.delete') }}</button>
              </template>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
