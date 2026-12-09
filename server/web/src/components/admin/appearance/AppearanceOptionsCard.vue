<script setup lang="ts">
// 外观设置·外观选项 / 公告 / 别名 / 标签卡（2026-12-09 从 TemplateView.vue 拆出）。
import { t } from '../../../composables/useI18n';
import type { UiSettings } from '../../../utils/appearance';

interface Props {
  presetOptions: Array<{ value: string; label: string }>;
  cvOptions: Array<{ value: string; label: string }>;
  schemeOptions: Array<{ value: string; label: string }>;
  sizeOptions: Array<{ value: string; label: string }>;
}

defineProps<Props>();

const form = defineModel<UiSettings>('form', { required: true });
const aliasesText = defineModel<string>('aliasesText', { required: true });
const tagsText = defineModel<string>('tagsText', { required: true });
</script>

<template>
  <div class="glass mb-6 p-6">
    <h2 class="mb-4 text-lg font-semibold text-content">{{ t('template.appearance') }}</h2>
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div>
        <label class="mb-1 block text-sm text-muted">{{ t('theme.glassPreset') }}</label>
        <select v-model="form.glass_preset" class="field-control w-full">
          <option v-for="o in presetOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
        <p class="mt-1 text-xs text-muted">{{ t('template.glassPresetHint') }}</p>
      </div>
      <div>
        <label class="mb-1 block text-sm text-muted">{{ t('theme.colorVisionMode') }}</label>
        <select v-model="form.color_vision" class="field-control w-full">
          <option v-for="o in cvOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </div>
      <div>
        <label class="mb-1 block text-sm text-muted">{{ t('theme.cardScheme') }}</label>
        <select v-model="form.card_scheme" class="field-control w-full">
          <option v-for="o in schemeOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </div>
      <div>
        <label class="mb-1 block text-sm text-muted">{{ t('theme.cardSize') }}</label>
        <select v-model="form.card_size" class="field-control w-full">
          <option v-for="o in sizeOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </div>
    </div>

    <label class="mt-4 flex items-center gap-2 text-sm text-secondary">
      <input v-model="form.visitor_info" type="checkbox" class="switch" />
      {{ t('settings.visitorInfo') }}
    </label>

    <!-- 公告 -->
    <h3 class="mb-3 mt-6 text-sm font-medium text-secondary">{{ t('theme.announcement') }}</h3>
    <div class="inner-panel p-4">
      <label class="flex items-center gap-2 text-sm text-secondary">
        <input v-model="form.announcement!.enabled" type="checkbox" class="switch" />
        {{ t('settings.announcementEnabled') }}
      </label>
      <div class="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label class="mb-1 block text-sm text-muted">{{ t('settings.announcementTitle') }}</label>
          <input v-model="form.announcement!.title" class="field-control w-full" />
        </div>
        <div>
          <label class="mb-1 block text-sm text-muted">{{ t('settings.announcementContent') }}</label>
          <input v-model="form.announcement!.content" class="field-control w-full" />
        </div>
      </div>
    </div>

    <!-- 厂商别名 / 自定义标签 -->
    <h3 class="mb-3 mt-6 text-sm font-medium text-secondary">{{ t('settings.providerAliases') }}</h3>
    <textarea v-model="aliasesText" rows="3" class="field-control field-mono w-full"></textarea>

    <h3 class="mb-3 mt-6 text-sm font-medium text-secondary">{{ t('settings.customTags') }}</h3>
    <textarea v-model="tagsText" rows="3" class="field-control field-mono w-full"></textarea>
  </div>
</template>
