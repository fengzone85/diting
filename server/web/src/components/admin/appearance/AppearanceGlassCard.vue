<script setup lang="ts">
// 外观设置·暗色/亮色玻璃与背景卡（2026-12-09 从 TemplateView.vue 拆出）。
import { computed } from 'vue';
import { t } from '../../../composables/useI18n';
import type { UiSettings } from '../../../utils/appearance';

interface Props {
  title: string;
  mode: 'dark' | 'light';
  isCustomGlass: boolean;
}

const props = defineProps<Props>();

const form = defineModel<UiSettings>('form', { required: true });
const tint = defineModel<string>('tint', { required: true });
const alpha = defineModel<number>('alpha', { required: true });

const bg = computed(() => (props.mode === 'dark' ? form.value.background_dark! : form.value.background_light!));
const blurValue = computed(() => form.value.glass_custom?.[props.mode]?.[2] || '14');

function setBlur(e: Event) {
  const arr = props.mode === 'dark' ? form.value.glass_custom!.dark! : form.value.glass_custom!.light!;
  arr[2] = (e.target as HTMLInputElement).value + 'px';
}
</script>

<template>
  <div class="glass mb-6 p-6">
    <h2 class="mb-4 text-lg font-semibold text-content">{{ title }}</h2>
    <p v-if="!isCustomGlass" class="mb-4 text-xs text-muted">{{ t('template.customGlassHidden') }}</p>
    <div v-if="isCustomGlass" class="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div>
        <label class="mb-1 block text-sm text-muted">{{ t('template.cardColor') }}</label>
        <div class="flex items-center gap-2">
          <input v-model="tint" type="color" class="h-9 w-12 rounded border border-slate-700 bg-transparent" />
          <input v-model.number="alpha" type="range" min="0" max="100" class="flex-1" />
          <span class="w-12 text-right text-xs text-muted">{{ alpha }}%</span>
        </div>
        <p class="mt-1 text-xs text-muted">{{ t('template.alphaHint') }}</p>
      </div>
      <div>
        <label class="mb-1 block text-sm text-muted">{{ t('template.blur') }}</label>
        <div class="flex items-center gap-2">
          <input type="range" min="0" max="30" :value="parseInt(blurValue)" class="flex-1" @input="setBlur" />
          <span class="w-12 text-right text-xs text-muted">{{ blurValue }}</span>
        </div>
      </div>
    </div>

    <h3 class="mb-3 mt-6 text-sm font-medium text-secondary">{{ t('template.background') }}</h3>
    <div class="inner-panel p-4">
      <label class="flex items-center gap-2 text-sm text-secondary">
        <input v-model="bg.enabled" type="checkbox" class="switch" />
        {{ t('settings.backgroundEnabled') }}
      </label>
      <div class="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label class="mb-1 block text-sm text-muted">{{ t('settings.type') }}</label>
          <select v-model="bg.type" class="field-control w-full">
            <option value="image">{{ t('settings.image') }}</option>
            <option value="video">{{ t('settings.video') }}</option>
          </select>
        </div>
        <div class="sm:col-span-2">
          <label class="mb-1 block text-sm text-muted">{{ t('settings.url') }}</label>
          <input v-model="bg.url" class="field-control w-full" placeholder="https://..." />
        </div>
      </div>
      <div class="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label class="mb-1 block text-sm text-muted">{{ t('settings.blur', { n: bg.blur }) }}</label>
          <input v-model.number="bg.blur" type="range" min="0" max="30" class="w-full" />
        </div>
        <div>
          <label class="mb-1 block text-sm text-muted">{{ t('settings.overlay', { n: bg.overlay }) }}</label>
          <input v-model.number="bg.overlay" type="range" min="0" max="100" class="w-full" />
        </div>
      </div>
    </div>
  </div>
</template>
