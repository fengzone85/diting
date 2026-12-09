// 主题市场面板数据层（2026-12-09 从 ThemePanel.vue 拆出，行为原样搬移）。
// 已安装 / 市场 / 来源三块共用：启用/安装/删除后通过 onChanged 通知父组件刷新主题下拉。
import { ref } from 'vue';
import { adminApi } from '../services/adminApi';
import type { ThemeInfo, ThemeSource, ThemeCatalog, ThemeBackup, ThemeConfigField } from '../services/adminApi';
import { t } from './useI18n';
import { themeErrorMessage } from '../utils/themeError';

export type ThemeTab = 'installed' | 'market';
export type ThemeConfigValues = Record<string, string | number | boolean>;

export interface ThemeConfigEditor {
  theme: string;
  name: string;
  fields: ThemeConfigField[];
  values: ThemeConfigValues;
}

export function useThemePanel(onChanged: () => void) {
  const tab = ref<ThemeTab>('installed');
  const TABS: ThemeTab[] = ['installed', 'market'];
  const sourceDialog = ref(false);
  const installed = ref<ThemeInfo[]>([]);
  const sources = ref<ThemeSource[]>([]);
  const catalog = ref<ThemeCatalog | null>(null);
  const backups = ref<ThemeBackup[] | null>(null);
  const backupsFor = ref('');
  const backupsName = ref('');
  const message = ref('');
  const error = ref('');
  const busy = ref('');

  const newSource = ref({ name: '', url: '' });
  const importUrl = ref('');
  const importPreview = ref<ThemeInfo | null>(null);

  const configEditor = ref<ThemeConfigEditor | null>(null);

  function reportError(e: unknown) {
    error.value = themeErrorMessage(e);
    message.value = '';
  }
  function reportOk(msg: string) {
    message.value = msg;
    error.value = '';
  }

  async function loadInstalled() {
    try {
      installed.value = await adminApi.listInstalledThemes();
    } catch (e) { reportError(e); }
  }
  async function loadSources() {
    try {
      sources.value = await adminApi.listThemeSources();
    } catch (e) { reportError(e); }
  }
  async function loadCatalog(refresh = false) {
    busy.value = refresh ? 'catalog' : '';
    error.value = '';
    try {
      catalog.value = await adminApi.themeCatalog(refresh);
    } catch (e) { reportError(e); }
    busy.value = '';
  }

  function switchTab(next: ThemeTab) {
    tab.value = next;
    error.value = '';
    if (next === 'market' && !catalog.value) void loadCatalog();
  }

  function tabKey(item: ThemeTab) {
    if (item === 'installed') return t('theme.tabInstalled');
    return t('theme.tabMarket');
  }

  function isInstalled(short: string) {
    return installed.value.some((x) => x.short === short);
  }

  async function enableTheme(item: ThemeInfo) {
    busy.value = `set:${item.short}`;
    try {
      await adminApi.setTheme(item.short);
      await loadInstalled();
      onChanged();
      reportOk(t('theme.enabledOk', { name: item.name }));
    } catch (e) { reportError(e); }
    busy.value = '';
  }

  async function removeTheme(item: ThemeInfo) {
    if (!window.confirm(t('theme.deleteConfirm', { name: item.name }))) return;
    busy.value = `delete:${item.short}`;
    try {
      await adminApi.deleteTheme(item.short);
      await loadInstalled();
      onChanged();
      reportOk(t('theme.deletedOk', { name: item.name }));
    } catch (e) { reportError(e); }
    busy.value = '';
  }

  async function updateTheme(item: ThemeInfo) {
    if (!window.confirm(t('theme.updateConfirm', { name: item.name }))) return;
    busy.value = `update:${item.short}`;
    try {
      await adminApi.updateTheme(item.short);
      await loadInstalled();
      reportOk(t('theme.updatedOk', { name: item.name }));
    } catch (e) { reportError(e); }
    busy.value = '';
  }

  async function openBackups(item: ThemeInfo) {
    backupsFor.value = item.short;
    backupsName.value = item.name;
    try {
      backups.value = await adminApi.listThemeBackups(item.short);
    } catch (e) { reportError(e); }
  }

  async function rollback(backup: ThemeBackup) {
    if (!window.confirm(t('theme.rollbackConfirm', {
      name: backupsName.value, time: new Date(backup.created_at).toLocaleString()
    }))) return;
    busy.value = `rollback:${backupsFor.value}`;
    try {
      await adminApi.rollbackTheme(backupsFor.value, backup.name);
      backups.value = null;
      await loadInstalled();
      reportOk(t('theme.rolledBack', { name: backupsName.value }));
    } catch (e) { reportError(e); }
    busy.value = '';
  }

  async function openConfig(item: ThemeInfo) {
    try {
      const res = await adminApi.getThemeConfig(item.short);
      const values: ThemeConfigValues = {};
      for (const f of res.configuration.fields) {
        const v = res.values[f.key];
        values[f.key] = (v === undefined || v === null) ? (f.default as ThemeConfigValues[string] ?? '') : (v as ThemeConfigValues[string]);
      }
      configEditor.value = { theme: item.short, name: item.name, fields: res.configuration.fields, values };
    } catch (e) { reportError(e); }
  }

  async function saveConfig() {
    const editor = configEditor.value;
    if (!editor) return;
    busy.value = `config:${editor.theme}`;
    try {
      await adminApi.saveThemeConfig(editor.theme, editor.values);
      configEditor.value = null;
      reportOk(t('theme.configSaved'));
    } catch (e) { reportError(e); }
    busy.value = '';
  }

  async function addSource() {
    if (!newSource.value.name.trim() || !newSource.value.url.trim()) {
      error.value = t('theme.sourceRequired');
      return;
    }
    busy.value = 'source:add';
    try {
      await adminApi.createThemeSource({ name: newSource.value.name.trim(), url: newSource.value.url.trim() });
      newSource.value = { name: '', url: '' };
      await loadSources();
      catalog.value = null;
      reportOk(t('theme.sourceAdded'));
    } catch (e) { reportError(e); }
    busy.value = '';
  }

  async function toggleSource(src: ThemeSource) {
    busy.value = `source:${src.id}`;
    try {
      await adminApi.updateThemeSource(src.id, { enabled: !src.enabled });
      await loadSources();
      catalog.value = null;
    } catch (e) { reportError(e); }
    busy.value = '';
  }

  async function removeSource(src: ThemeSource) {
    if (!window.confirm(t('theme.sourceRemoveConfirm', { name: src.name }))) return;
    busy.value = `source:${src.id}`;
    try {
      await adminApi.deleteThemeSource(src.id);
      await loadSources();
      catalog.value = null;
    } catch (e) { reportError(e); }
    busy.value = '';
  }

  async function installFromMarket(entry: { short: string; source_id: string; name: string }) {
    busy.value = `install:${entry.short}`;
    try {
      await adminApi.installTheme(entry.source_id, entry.short);
      await loadInstalled();
      onChanged();
      reportOk(t('theme.installedOk', { name: entry.name }));
    } catch (e) { reportError(e); }
    busy.value = '';
  }

  async function previewImport() {
    if (!importUrl.value.trim()) { error.value = t('theme.urlRequired'); return; }
    busy.value = 'import:preview';
    importPreview.value = null;
    try {
      const res = await adminApi.importTheme(importUrl.value.trim(), true);
      importPreview.value = res.manifest;
      reportOk('');
    } catch (e) { reportError(e); }
    busy.value = '';
  }

  async function installImport() {
    if (!importUrl.value.trim()) { error.value = t('theme.urlRequired'); return; }
    busy.value = 'import:install';
    try {
      await adminApi.importTheme(importUrl.value.trim(), false);
      importPreview.value = null;
      importUrl.value = '';
      await loadInstalled();
      onChanged();
      reportOk(t('theme.importedOk'));
    } catch (e) { reportError(e); }
    busy.value = '';
  }

  function setValue(key: string, value: string | number | boolean) {
    if (configEditor.value) configEditor.value.values[key] = value;
  }

  return {
    tab, TABS, sourceDialog, installed, sources, catalog, backups, backupsFor, backupsName,
    message, error, busy, newSource, importUrl, importPreview, configEditor,
    loadInstalled, loadSources, loadCatalog, switchTab, tabKey, isInstalled,
    enableTheme, removeTheme, updateTheme, openBackups, rollback, openConfig, saveConfig,
    addSource, toggleSource, removeSource, installFromMarket, previewImport, installImport, setValue,
  };
}
