<script setup lang="ts">
// 主题面板·配置弹窗（2026-12-09 从 ThemePanel.vue 拆出）。
import { t } from '../../../composables/useI18n';
import type { ThemeConfigEditor } from '../../../composables/useThemePanel';

interface Props {
  editor: ThemeConfigEditor;
  busy: string;
}

defineProps<Props>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'save'): void;
  (e: 'set-value', key: string, value: string | number | boolean): void;
}>();

function onText(key: string, e: Event) {
  emit('set-value', key, (e.target as HTMLInputElement | HTMLTextAreaElement).value);
}
function onCheck(key: string, e: Event) {
  emit('set-value', key, (e.target as HTMLInputElement).checked);
}
function onSelect(key: string, e: Event) {
  emit('set-value', key, (e.target as HTMLSelectElement).value);
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
    <div class="glass max-h-[80vh] w-full max-w-lg overflow-auto rounded-xl p-5">
      <div class="mb-3 flex items-center justify-between">
        <h3 class="text-base font-semibold">{{ t('theme.configTitle', { name: editor.name }) }}</h3>
        <button class="text-sm opacity-60 hover:opacity-100" @click="emit('close')">{{ t('theme.close') }}</button>
      </div>
      <div v-for="f in editor.fields" :key="f.key" class="mb-3">
        <label class="mb-1 block text-sm text-secondary">
          {{ f.name }}<span v-if="f.required" class="text-rose-400"> *</span>
        </label>
        <select
          v-if="f.type === 'select'"
          :value="String(editor.values[f.key] ?? '')"
          class="field-control w-full"
          @change="onSelect(f.key, $event)"
        >
          <option v-for="opt in f.options" :key="opt" :value="opt">{{ opt }}</option>
        </select>
        <textarea
          v-else-if="f.type === 'textarea' || f.type === 'richtext'"
          :value="String(editor.values[f.key] ?? '')"
          rows="3"
          class="field-control w-full"
          @input="onText(f.key, $event)"
        />
        <input
          v-else-if="f.type === 'boolean' || f.type === 'switch'"
          type="checkbox"
          class="switch"
          :checked="editor.values[f.key] === true || editor.values[f.key] === 'true'"
          @change="onCheck(f.key, $event)"
        >
        <input
          v-else
          :type="f.type === 'number' ? 'number' : (f.type === 'color' ? 'color' : 'text')"
          :value="String(editor.values[f.key] ?? '')"
          class="field-control w-full"
          @input="onText(f.key, $event)"
        >
        <p v-if="f.help" class="mt-1 text-xs opacity-50">{{ f.help }}</p>
      </div>
      <div class="mt-4 flex justify-end gap-2">
        <button class="rounded-lg border border-slate-700 px-3 py-2 text-sm" @click="emit('close')">{{ t('theme.cancel') }}</button>
        <button
          class="rounded-lg border border-sky-700 px-3 py-2 text-sm text-sky-300 hover:border-sky-400 disabled:opacity-40"
          :disabled="!!busy"
          @click="emit('save')"
        >{{ t('theme.configSave') }}</button>
      </div>
    </div>
  </div>
</template>
