<script setup lang="ts">
// 主题面板·备份弹窗（2026-12-09 从 ThemePanel.vue 拆出）。
import { t } from '../../../composables/useI18n';
import type { ThemeBackup } from '../../../services/adminApi';

interface Props {
  backups: ThemeBackup[];
  backupsFor: string;
  busy: string;
}

defineProps<Props>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'rollback', backup: ThemeBackup): void;
}>();
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
    <div class="glass max-h-[80vh] w-full max-w-md overflow-auto rounded-xl p-5">
      <div class="mb-3 flex items-center justify-between">
        <h3 class="text-base font-semibold">{{ t('theme.backupsTitle', { short: backupsFor }) }}</h3>
        <button class="text-sm opacity-60 hover:opacity-100" @click="emit('close')">{{ t('theme.close') }}</button>
      </div>
      <p v-if="!backups.length" class="text-sm opacity-60">{{ t('theme.noBackups') }}</p>
      <div v-else class="space-y-2">
        <div
          v-for="b in backups"
          :key="b.name"
          class="flex items-center justify-between gap-2 rounded border border-slate-700/60 p-2 text-sm"
        >
          <div>
            <p>{{ new Date(b.created_at).toLocaleString() }}</p>
            <p class="text-xs opacity-50">{{ Math.round(b.size / 1024) }} KB</p>
          </div>
          <button
            class="rounded border border-amber-700 px-2 py-1 text-xs text-amber-300 hover:border-amber-400 disabled:opacity-40"
            :disabled="!!busy"
            @click="emit('rollback', b)"
          >{{ t('theme.rollback') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
