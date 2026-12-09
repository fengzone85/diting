<script setup lang="ts">
// Webhook 渠道编辑弹窗（2026-12-09 从 NotifyPanel.vue 拆出）。
import { t } from '../../../composables/useI18n';
import { isPresetFormat, type ChannelEditor } from '../../../composables/useNotifyPanel';

interface Props {
  busy: boolean;
}

defineProps<Props>();

const editor = defineModel<ChannelEditor>('editor', { required: true });

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'save'): void;
}>();
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" @click.self="emit('close')">
    <div class="glass w-full max-w-xl p-5">
      <h3 class="mb-4 text-lg font-semibold">
        {{ editor.id ? t('settings.editWebhook') : t('settings.addWebhook') }}
      </h3>
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label class="text-xs text-secondary">
          {{ t('settings.channelName') }}
          <input v-model="editor.name" class="field-control mt-1 w-full" />
        </label>
        <label class="text-xs text-secondary">
          {{ t('settings.webhookFormat') }}
          <select v-model="editor.format" class="field-control mt-1 w-full">
            <option value="generic">{{ t('settings.webhookFormatGeneric') }}</option>
            <option value="slack">Slack</option>
            <option value="discord">Discord</option>
            <option value="feishu">飞书 / Feishu</option>
            <option value="dingtalk">钉钉 / DingTalk</option>
            <option value="wecom">企业微信 / WeCom</option>
            <option value="custom">{{ t('settings.webhookFormatCustom') }}</option>
          </select>
        </label>
        <label class="text-xs text-secondary">
          {{ t('settings.webhookMethod') }}
          <select
            v-model="editor.method"
            :disabled="isPresetFormat(editor.format)"
            class="field-control mt-1 w-full disabled:opacity-50"
          >
            <option value="POST">POST</option>
            <option value="GET">GET</option>
          </select>
        </label>
        <label class="text-xs text-secondary sm:col-span-2">
          {{ t('settings.webhookUrl') }}
          <input v-model="editor.url" placeholder="https://example.com/hook" class="field-control mt-1 w-full" />
        </label>
        <label class="text-xs text-secondary">
          {{ t('settings.webhookContentType') }}
          <select
            v-model="editor.content_type"
            :disabled="isPresetFormat(editor.format)"
            class="field-control mt-1 w-full disabled:opacity-50"
          >
            <option value="json">application/json</option>
            <option value="form">application/x-www-form-urlencoded</option>
          </select>
        </label>
        <label class="flex items-end gap-2 pb-2 text-sm text-slate-300">
          <input v-model="editor.verify_tls" type="checkbox" class="switch" />
          {{ t('settings.verifyTls') }}
        </label>
        <label class="text-xs text-secondary sm:col-span-2">
          {{ t('settings.webhookHeaders') }}
          <textarea v-model="editor.headersText" rows="3" :placeholder="t('settings.webhookHeadersHint')" class="field-control field-mono mt-1 w-full" />
        </label>
        <label v-if="isPresetFormat(editor.format)" class="text-xs text-secondary sm:col-span-2">
          {{ t('settings.webhookSecret') }}
          <input
            v-model="editor.secret"
            type="password"
            autocomplete="new-password"
            :placeholder="t('settings.webhookSecretHint')"
            class="field-control mt-1 w-full"
          />
        </label>
        <label v-if="!isPresetFormat(editor.format)" class="text-xs text-secondary sm:col-span-2">
          {{ t('settings.webhookBody') }}
          <textarea v-model="editor.body_template" rows="3" :placeholder="t('settings.webhookBodyHint')" class="field-control field-mono mt-1 w-full" />
        </label>
        <p v-else class="text-[11px] leading-relaxed text-amber-300/80 sm:col-span-2">{{ t('settings.webhookFormatHint') }}</p>
      </div>
      <p class="mt-3 text-[11px] leading-relaxed text-muted">{{ t('settings.webhookPlaceholderHint') }}</p>
      <div class="mt-4 flex justify-end gap-2">
        <button type="button" class="btn-ghost px-4 py-2 text-sm" @click="emit('close')">{{ t('common.cancel') }}</button>
        <button type="button" class="rounded-lg bg-sky-500 px-4 py-2 text-sm text-white hover:bg-sky-400 disabled:opacity-50" :disabled="busy" @click="emit('save')">{{ t('common.save') }}</button>
      </div>
    </div>
  </div>
</template>
