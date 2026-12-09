<script setup lang="ts">
// 主题面板·来源管理弹窗（2026-12-09 从 ThemePanel.vue 拆出）。
import { t } from '../../../composables/useI18n';
import type { ThemeSource } from '../../../services/adminApi';

interface Props {
  sources: ThemeSource[];
  busy: string;
}

defineProps<Props>();

const newSource = defineModel<{ name: string; url: string }>('newSource', { required: true });

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'toggle', src: ThemeSource): void;
  (e: 'remove', src: ThemeSource): void;
  (e: 'add'): void;
}>();
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
    <div class="glass max-h-[80vh] w-full max-w-xl overflow-auto rounded-xl p-5">
      <div class="mb-3 flex items-center justify-between">
        <h3 class="text-base font-semibold">{{ t('theme.sourceManage') }}</h3>
        <button class="text-sm opacity-60 hover:opacity-100" @click="emit('close')">{{ t('theme.close') }}</button>
      </div>
      <p class="mb-3 text-xs opacity-60">{{ t('theme.sourceHint') }}</p>
      <div class="space-y-2">
        <div
          v-for="src in sources"
          :key="src.id"
          class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-700/60 p-3"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="font-medium">{{ src.name }}</span>
              <span
                class="rounded px-1.5 py-0.5 text-[11px]"
                :class="src.enabled ? 'bg-emerald-600/30 text-emerald-300' : 'bg-slate-700'"
              >{{ src.enabled ? t('theme.enabled') : t('theme.disabled') }}</span>
            </div>
            <p class="mt-1 break-all text-xs opacity-50">{{ src.url }}</p>
          </div>
          <div class="flex gap-2 text-xs">
            <button
              class="rounded border border-slate-700 px-2 py-1 hover:border-sky-500 disabled:opacity-40"
              :disabled="!!busy"
              @click="emit('toggle', src)"
            >{{ src.enabled ? t('theme.disable') : t('theme.enable') }}</button>
            <button
              class="rounded border border-rose-800 px-2 py-1 text-rose-300 hover:border-rose-500 disabled:opacity-40"
              :disabled="!!busy"
              @click="emit('remove', src)"
            >{{ t('theme.delete') }}</button>
          </div>
        </div>
        <p v-if="!sources.length" class="text-sm opacity-60">{{ t('theme.noSources') }}</p>
      </div>
      <div class="mt-3 rounded-lg border border-slate-700/60 p-3">
        <h4 class="mb-2 text-sm font-semibold">{{ t('theme.addSource') }}</h4>
        <div class="flex flex-wrap gap-2">
          <input
            v-model="newSource.name"
            :placeholder="t('theme.sourceName')"
            class="field-control w-40"
          >
          <input
            v-model="newSource.url"
            placeholder="https://example.com/v1.json"
            class="field-control min-w-0 flex-1"
          >
          <button
            class="rounded-lg border border-sky-700 px-3 py-2 text-sm text-sky-300 hover:border-sky-400 disabled:opacity-40"
            :disabled="!!busy"
            @click="emit('add')"
          >{{ t('theme.add') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
