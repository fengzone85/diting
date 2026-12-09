<script setup lang="ts">
// S5/F10：主题市场面板（已安装 / 市场 / 来源）。2026-12-09 拆分，行为不变。
import { onMounted } from 'vue';
import { t } from '../../composables/useI18n';
import { useThemePanel } from '../../composables/useThemePanel';
import ThemeInstalledList from './theme/ThemeInstalledList.vue';
import ThemeMarketTab from './theme/ThemeMarketTab.vue';
import ThemeSourceDialog from './theme/ThemeSourceDialog.vue';
import ThemeBackupsDialog from './theme/ThemeBackupsDialog.vue';
import ThemeConfigDialog from './theme/ThemeConfigDialog.vue';

const emit = defineEmits<{ (e: 'changed'): void }>();

const {
  tab, TABS, sourceDialog, installed, sources, catalog, backups, backupsFor,
  message, error, busy, newSource, importUrl, importPreview, configEditor,
  loadInstalled, loadSources, loadCatalog, switchTab, tabKey,
  enableTheme, removeTheme, updateTheme, openBackups, rollback, openConfig, saveConfig,
  addSource, toggleSource, removeSource, installFromMarket, previewImport, installImport, setValue,
} = useThemePanel(() => emit('changed'));

onMounted(() => {
  void loadInstalled();
  void loadSources();
});
</script>

<template>
  <div class="glass p-6 lg:col-span-2">
    <div class="mb-1 flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-lg font-semibold">{{ t('theme.title') }}</h2>
      <div class="flex gap-2 text-sm">
        <button
          v-for="item in TABS"
          :key="item"
          class="rounded-lg border px-3 py-1"
          :class="tab === item
            ? 'border-sky-500 text-sky-300'
            : 'border-slate-700 text-secondary hover:border-sky-500'"
          @click="switchTab(item)"
        >{{ tabKey(item) }}</button>
      </div>
    </div>
    <p class="mb-4 text-xs opacity-70">{{ t('theme.hint') }}</p>

    <div v-if="message" class="mb-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2 text-sm text-emerald-200">
      {{ message }}
    </div>
    <div v-if="error" class="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-sm text-rose-200">
      {{ error }}
    </div>

    <ThemeInstalledList
      v-if="tab === 'installed'"
      :installed="installed"
      :busy="busy"
      @enable="enableTheme"
      @config="openConfig"
      @update="updateTheme"
      @backups="openBackups"
      @remove="removeTheme"
    />

    <ThemeMarketTab
      v-else
      v-model:import-url="importUrl"
      :catalog="catalog"
      :busy="busy"
      :import-preview="importPreview"
      :installed="installed"
      @refresh="loadCatalog(true)"
      @manage-sources="sourceDialog = true"
      @install="installFromMarket"
      @preview-import="previewImport"
      @install-import="installImport"
    />

    <ThemeSourceDialog
      v-if="sourceDialog"
      v-model:new-source="newSource"
      :sources="sources"
      :busy="busy"
      @close="sourceDialog = false"
      @toggle="toggleSource"
      @remove="removeSource"
      @add="addSource"
    />

    <ThemeBackupsDialog
      v-if="backups"
      :backups="backups"
      :backups-for="backupsFor"
      :busy="busy"
      @close="backups = null"
      @rollback="rollback"
    />

    <ThemeConfigDialog
      v-if="configEditor"
      :editor="configEditor"
      :busy="busy"
      @close="configEditor = null"
      @save="saveConfig"
      @set-value="setValue"
    />
  </div>
</template>
