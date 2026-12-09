<script setup lang="ts">
// 主题面板·市场标签页（2026-12-09 从 ThemePanel.vue 拆出）。
import { t } from '../../../composables/useI18n';
import { themeErrorMessage } from '../../../utils/themeError';
import type { ThemeCatalog, ThemeInfo } from '../../../services/adminApi';

interface Props {
  catalog: ThemeCatalog | null;
  busy: string;
  importPreview: ThemeInfo | null;
  installed: ThemeInfo[];
}

defineProps<Props>();

const importUrl = defineModel<string>('importUrl', { required: true });

const emit = defineEmits<{
  (e: 'refresh'): void;
  (e: 'manage-sources'): void;
  (e: 'install', entry: { short: string; source_id: string; name: string }): void;
  (e: 'preview-import'): void;
  (e: 'install-import'): void;
}>();
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center gap-2">
      <button
        class="rounded-lg border border-slate-700 px-3 py-1 text-sm hover:border-sky-500 disabled:opacity-40"
        :disabled="busy === 'catalog'"
        @click="emit('refresh')"
      >{{ t('theme.refresh') }}</button>
      <button
        class="rounded-lg border border-slate-700 px-3 py-1 text-sm hover:border-sky-500"
        @click="emit('manage-sources')"
      >{{ t('theme.sourceManage') }}</button>
      <span v-if="catalog" class="text-xs opacity-60">
        {{ t('theme.sourceCount', { n: catalog.sources.length }) }}
      </span>
    </div>

    <div v-if="catalog && catalog.sources.length" class="flex flex-wrap gap-2 text-xs">
      <span
        v-for="s in catalog.sources"
        :key="s.id"
        class="rounded border px-2 py-0.5"
        :class="s.error ? 'border-rose-800 text-rose-300' : 'border-slate-700 opacity-70'"
      >{{ s.name }} · {{ s.error ? t('theme.sourceError') + ': ' + themeErrorMessage(s.error) : s.count }}</span>
    </div>

    <p v-if="!catalog" class="text-sm opacity-60">{{ t('theme.loading') }}</p>
    <p v-else-if="!catalog.themes.length" class="text-sm opacity-60">{{ t('theme.noCatalog') }}</p>

    <div
      v-for="entry in (catalog ? catalog.themes : [])"
      :key="`${entry.source_id}:${entry.short}`"
      class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-700/60 p-3"
    >
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-medium">{{ entry.name }}</span>
          <span class="text-xs opacity-60">v{{ entry.version || '—' }}</span>
          <span class="rounded bg-slate-700 px-1.5 py-0.5 text-[11px]">{{ entry.source_name }}</span>
        </div>
        <p v-if="entry.description" class="mt-1 text-xs opacity-60">{{ entry.description }}</p>
      </div>
      <div class="flex gap-2 text-xs">
        <a
          v-if="entry.url"
          :href="entry.url"
          target="_blank"
          rel="noopener noreferrer"
          class="rounded border border-slate-700 px-2 py-1 text-sky-400 hover:border-sky-500"
        >{{ t('theme.homepage') }}</a>
        <button
          v-if="entry.installable"
          class="rounded border border-emerald-700 px-2 py-1 text-emerald-300 hover:border-emerald-400 disabled:opacity-40"
          :disabled="!!busy"
          @click="emit('install', entry)"
        >{{ t('theme.install') }}</button>
        <span v-else class="px-2 py-1 text-xs opacity-50">{{ t('theme.notInstallable') }}</span>
      </div>
    </div>

    <div class="rounded-lg border border-slate-700/60 p-3">
      <h3 class="mb-2 text-sm font-semibold">{{ t('theme.importTitle') }}</h3>
      <div class="flex flex-wrap gap-2">
        <input
          v-model="importUrl"
          placeholder="https://github.com/owner/theme 或 https://.../theme.zip"
          class="field-control min-w-0 flex-1"
        >
        <button
          class="rounded-lg border border-slate-700 px-3 py-2 text-sm hover:border-sky-500 disabled:opacity-40"
          :disabled="!!busy"
          @click="emit('preview-import')"
        >{{ t('theme.importPreview') }}</button>
        <button
          class="rounded-lg border border-emerald-700 px-3 py-2 text-sm text-emerald-300 hover:border-emerald-400 disabled:opacity-40"
          :disabled="!!busy"
          @click="emit('install-import')"
        >{{ t('theme.importInstall') }}</button>
      </div>
      <div v-if="importPreview" class="mt-3 text-xs opacity-70">
        <p>{{ importPreview.name }} · v{{ importPreview.version || '—' }} · {{ importPreview.short }}</p>
        <p v-if="importPreview.description">{{ importPreview.description }}</p>
        <p v-if="installed.some((x) => x.short === importPreview!.short)" class="text-amber-300">{{ t('theme.importExists') }}</p>
      </div>
    </div>
  </div>
</template>
