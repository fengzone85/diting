<script setup lang="ts">
// 通知组编辑弹窗（2026-12-09 从 NotifyPanel.vue 拆出）。
import { t } from '../../../composables/useI18n';
import type { GroupEditor } from '../../../composables/useNotifyPanel';
import type { NotifyChannel } from '../../../services/types';

interface Props {
  events: string[];
  channels: NotifyChannel[];
  busy: boolean;
}

defineProps<Props>();

const editor = defineModel<GroupEditor>('editor', { required: true });

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'save'): void;
  (e: 'toggle-event', ev: string): void;
  (e: 'toggle-channel', id: number): void;
}>();
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" @click.self="emit('close')">
    <div class="glass w-full max-w-xl p-5">
      <h3 class="mb-4 text-lg font-semibold">
        {{ editor.id ? t('settings.editGroup') : t('settings.addGroup') }}
      </h3>
      <label class="text-xs text-secondary">
        {{ t('settings.groupName') }}
        <input v-model="editor.name" class="field-control mt-1 w-full" />
      </label>
      <div class="mt-4">
        <p class="mb-2 text-xs text-secondary">{{ t('settings.groupEvents') }}</p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="ev in events"
            :key="ev"
            type="button"
            class="rounded-full border px-2.5 py-1 text-xs"
            :class="editor.events.includes(ev)
              ? 'border-sky-400 bg-sky-500/20 text-sky-300'
              : 'border-slate-700 text-secondary hover:border-slate-500'"
            @click="emit('toggle-event', ev)"
          >{{ ev }}</button>
        </div>
      </div>
      <div class="mt-4">
        <p class="mb-2 text-xs text-secondary">{{ t('settings.groupChannels') }}</p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="ch in channels"
            :key="ch.id"
            type="button"
            class="rounded-full border px-2.5 py-1 text-xs"
            :class="editor.channel_ids.includes(ch.id)
              ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
              : 'border-slate-700 text-secondary hover:border-slate-500'"
            @click="emit('toggle-channel', ch.id)"
          >{{ ch.name }}</button>
        </div>
      </div>
      <label class="mt-4 flex cursor-pointer items-center gap-2 text-sm text-slate-300">
        <input v-model="editor.enabled" type="checkbox" class="switch" />
        {{ t('settings.enable') }}
      </label>
      <div class="mt-4 flex justify-end gap-2">
        <button type="button" class="btn-ghost px-4 py-2 text-sm" @click="emit('close')">{{ t('common.cancel') }}</button>
        <button type="button" class="rounded-lg bg-sky-500 px-4 py-2 text-sm text-white hover:bg-sky-400 disabled:opacity-50" :disabled="busy" @click="emit('save')">{{ t('common.save') }}</button>
      </div>
    </div>
  </div>
</template>
