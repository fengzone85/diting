<script setup lang="ts">
// 通知组列表（2026-12-09 从 NotifyPanel.vue 拆出）。
import { t } from '../../../composables/useI18n';
import type { NotifyChannel, NotifyGroup } from '../../../services/types';

interface Props {
  groups: NotifyGroup[];
  channels: NotifyChannel[];
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'edit', g: NotifyGroup): void;
  (e: 'toggle', g: NotifyGroup): void;
  (e: 'remove', g: NotifyGroup): void;
}>();

function channelName(id: number): string {
  return props.channels.find((c) => c.id === id)?.name || `#${id}`;
}
</script>

<template>
  <div class="overflow-x-auto">
    <table class="w-full text-left text-sm">
      <thead class="text-xs text-muted">
        <tr>
          <th class="py-2">{{ t('settings.groupName') }}</th>
          <th class="py-2">{{ t('settings.groupEvents') }}</th>
          <th class="py-2">{{ t('settings.groupChannels') }}</th>
          <th class="py-2">{{ t('common.actions') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="g in groups" :key="g.id" class="border-t border-slate-800">
          <td class="py-2 pr-3">
            {{ g.name }}
            <span v-if="!g.enabled" class="ml-2 rounded bg-slate-700 px-1.5 py-0.5 text-[10px] text-secondary">{{ t('settings.disabled') }}</span>
          </td>
          <td class="py-2 pr-3 text-xs text-secondary">{{ g.events.join(', ') || '—' }}</td>
          <td class="py-2 pr-3 text-xs text-secondary">{{ g.channel_ids.map(channelName).join(', ') || '—' }}</td>
          <td class="py-2">
            <div class="flex flex-wrap gap-2 text-xs">
              <button type="button" class="text-violet-400 hover:underline" @click="emit('edit', g)">{{ t('common.edit') }}</button>
              <button type="button" class="text-slate-300 hover:underline" @click="emit('toggle', g)">
                {{ g.enabled ? t('settings.disable') : t('settings.enable') }}
              </button>
              <button type="button" class="text-rose-400 hover:underline" @click="emit('remove', g)">{{ t('common.delete') }}</button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
