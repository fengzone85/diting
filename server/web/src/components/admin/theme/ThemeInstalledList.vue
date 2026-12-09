<script setup lang="ts">
// 主题面板·已安装列表（2026-12-09 从 ThemePanel.vue 拆出）。
import { t } from '../../../composables/useI18n';
import type { ThemeInfo } from '../../../services/adminApi';

interface Props {
  installed: ThemeInfo[];
  busy: string;
}

defineProps<Props>();

const emit = defineEmits<{
  (e: 'enable', item: ThemeInfo): void;
  (e: 'config', item: ThemeInfo): void;
  (e: 'update', item: ThemeInfo): void;
  (e: 'backups', item: ThemeInfo): void;
  (e: 'remove', item: ThemeInfo): void;
}>();
</script>

<template>
  <div class="space-y-2">
    <p v-if="!installed.length" class="text-sm opacity-60">{{ t('theme.empty') }}</p>
    <div
      v-for="item in installed"
      :key="item.short"
      class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-700/60 p-3"
    >
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-medium">{{ item.name }}</span>
          <span class="text-xs opacity-60">v{{ item.version || '—' }}</span>
          <span v-if="item.bundled" class="rounded bg-slate-700 px-1.5 py-0.5 text-[11px]">{{ t('theme.bundled') }}</span>
          <span v-if="item.enabled" class="rounded bg-emerald-600/30 px-1.5 py-0.5 text-[11px] text-emerald-300">{{ t('theme.enabled') }}</span>
          <span v-if="item.diting.needsRelaxedCsp" class="rounded bg-amber-600/30 px-1.5 py-0.5 text-[11px] text-amber-300">CSP</span>
        </div>
        <p v-if="item.description" class="mt-1 text-xs opacity-60">{{ item.description }}</p>
        <p class="mt-1 text-xs opacity-50">
          <span v-if="item.author">{{ item.author }} · </span>{{ item.short }}
        </p>
      </div>
      <div class="flex flex-wrap gap-2 text-xs">
        <button
          v-if="!item.enabled"
          class="rounded border border-emerald-700 px-2 py-1 text-emerald-300 hover:border-emerald-400 disabled:opacity-40"
          :disabled="!!busy"
          @click="emit('enable', item)"
        >{{ t('theme.enable') }}</button>
        <a
          :href="`/?theme=${encodeURIComponent(item.short)}`"
          target="_blank"
          class="rounded border border-slate-700 px-2 py-1 text-sky-400 hover:border-sky-500"
        >{{ t('theme.preview') }}</a>
        <button
          v-if="item.configurable"
          class="rounded border border-slate-700 px-2 py-1 hover:border-sky-500"
          @click="emit('config', item)"
        >{{ t('theme.config') }}</button>
        <button
          v-if="!item.bundled"
          class="rounded border border-slate-700 px-2 py-1 hover:border-sky-500 disabled:opacity-40"
          :disabled="!!busy"
          @click="emit('update', item)"
        >{{ t('theme.update') }}</button>
        <button
          v-if="!item.bundled"
          class="rounded border border-slate-700 px-2 py-1 hover:border-amber-500"
          @click="emit('backups', item)"
        >{{ t('theme.backups') }}</button>
        <button
          v-if="!item.bundled"
          class="rounded border border-rose-800 px-2 py-1 text-rose-300 hover:border-rose-500 disabled:opacity-40"
          :disabled="!!busy"
          @click="emit('remove', item)"
        >{{ t('theme.delete') }}</button>
      </div>
    </div>
  </div>
</template>
