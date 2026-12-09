<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';
import { loadAdmin, setAutoRefreshPaused } from '../../composables/useAdmin';
import { t } from '../../composables/useI18n';
import { useAppearanceForm } from '../../composables/useAppearanceForm';
import ThemePanel from '../../components/admin/ThemePanel.vue';
import PageShell from '../../components/admin/PageShell.vue';
import AppearanceGlassCard from '../../components/admin/appearance/AppearanceGlassCard.vue';
import AppearanceOptionsCard from '../../components/admin/appearance/AppearanceOptionsCard.vue';

const {
  state, saving, message, form, isCustomGlass,
  darkAlpha, lightAlpha, darkTintHex, lightTintHex,
  presetOptions, cvOptions, schemeOptions, sizeOptions,
  aliasesText, tagsText, save,
} = useAppearanceForm();

onMounted(() => {
  // 进入设置页暂停全局 10s 自动刷新（用 paused 标志，避免被父组件 start 覆盖），
  // 防止轮询重写 form 清空用户未保存的输入
  setAutoRefreshPaused(true);
  if (!state.settings) loadAdmin();
});
onUnmounted(() => {
  // 离开设置页恢复自动刷新（不影响其他页面）
  setAutoRefreshPaused(false);
});
</script>

<template>
  <PageShell :title="t('template.title')">
    <p class="mb-6 text-sm text-muted">{{ t('template.desc') }}</p>

    <div v-if="message" class="mb-4 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-sm text-sky-200">
      {{ message }}
    </div>

    <AppearanceGlassCard
      v-model:form="form"
      v-model:tint="darkTintHex"
      v-model:alpha="darkAlpha"
      :title="t('template.darkSection')"
      mode="dark"
      :is-custom-glass="isCustomGlass"
    />

    <AppearanceGlassCard
      v-model:form="form"
      v-model:tint="lightTintHex"
      v-model:alpha="lightAlpha"
      :title="t('template.lightSection')"
      mode="light"
      :is-custom-glass="isCustomGlass"
    />

    <AppearanceOptionsCard
      v-model:form="form"
      v-model:aliases-text="aliasesText"
      v-model:tags-text="tagsText"
      :preset-options="presetOptions"
      :cv-options="cvOptions"
      :scheme-options="schemeOptions"
      :size-options="sizeOptions"
    />

    <div class="mt-6">
      <button :disabled="saving || !state.settings?.ui" class="rounded-lg bg-sky-500 px-6 py-2 text-sm font-medium text-white hover:bg-sky-400 disabled:opacity-50" @click="save">
        {{ saving ? t('settings.saving') : t('common.save') }}
      </button>
    </div>

    <!-- S5/F10：主题市场（已安装 / 市场 / 来源）。原挂在「设置」页，改归外观域。 -->
    <ThemePanel class="mt-6" />
  </PageShell>
</template>
