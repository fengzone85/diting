<script setup lang="ts">
// S1/F2：通知渠道（Webhook）+ 通知组管理面板（2026-12-09 拆分，行为不变）。
import { onMounted } from 'vue';
import { t } from '../../composables/useI18n';
import { useNotifyPanel } from '../../composables/useNotifyPanel';
import NotifyChannelList from './notify/NotifyChannelList.vue';
import NotifyGroupList from './notify/NotifyGroupList.vue';
import NotifyChannelEditor from './notify/NotifyChannelEditor.vue';
import NotifyGroupEditor from './notify/NotifyGroupEditor.vue';

const {
  channels, groups, events, message, busy,
  channelEditor, groupEditor, migration, bannerDismissed,
  load, dismissBanner,
  openNewChannel, openEditChannel, saveChannel, toggleChannel, testChannel, removeChannel,
  openNewGroup, openEditGroup, toggleEvent, toggleGroupChannel, saveGroup, toggleGroup, removeGroup,
} = useNotifyPanel();

onMounted(load);
</script>

<template>
  <div>
    <h2 class="mb-1 mt-8 text-lg font-semibold">{{ t('settings.notifyChannels') }}</h2>
    <p class="mb-3 text-xs text-muted">{{ t('settings.notifyChannelsHint') }}</p>

    <!-- S2/F2：旧配置迁移提示（关闭后不再出现） -->
    <div
      v-if="migration && migration.banner && !bannerDismissed"
      class="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200"
    >
      <div class="flex items-start justify-between gap-3">
        <p class="leading-relaxed">{{ t('settings.notifyMigrationBanner') }}</p>
        <button
          type="button"
          class="shrink-0 text-amber-300/80 hover:underline"
          @click="dismissBanner"
        >{{ t('settings.notifyMigrationDismiss') }}</button>
      </div>
      <p v-if="migration && !migration.groups_enabled" class="mt-2 leading-relaxed text-amber-300/90">
        {{ t('settings.notifyGroupsDisabledHint') }}
      </p>
    </div>

    <div class="mb-3 flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="rounded-lg bg-sky-500 px-3 py-1.5 text-sm text-white hover:bg-sky-400"
        @click="openNewChannel"
      >{{ t('settings.addWebhook') }}</button>
      <span v-if="message" class="text-xs text-secondary">{{ message }}</span>
    </div>

    <NotifyChannelList
      :channels="channels"
      @test="testChannel"
      @toggle="toggleChannel"
      @edit="openEditChannel"
      @remove="removeChannel"
    />

    <h2 class="mb-1 mt-8 text-lg font-semibold">{{ t('settings.notifyGroups') }}</h2>
    <p class="mb-3 text-xs text-muted">{{ t('settings.notifyGroupsHint') }}</p>

    <div class="mb-3">
      <button
        type="button"
        class="rounded-lg bg-sky-500 px-3 py-1.5 text-sm text-white hover:bg-sky-400"
        @click="openNewGroup"
      >{{ t('settings.addGroup') }}</button>
    </div>

    <NotifyGroupList
      :groups="groups"
      :channels="channels"
      @edit="openEditGroup"
      @toggle="toggleGroup"
      @remove="removeGroup"
    />

    <NotifyChannelEditor
      v-if="channelEditor"
      v-model:editor="channelEditor"
      :busy="busy"
      @close="channelEditor = null"
      @save="saveChannel"
    />

    <NotifyGroupEditor
      v-if="groupEditor"
      v-model:editor="groupEditor"
      :events="events"
      :channels="channels"
      :busy="busy"
      @close="groupEditor = null"
      @save="saveGroup"
      @toggle-event="toggleEvent"
      @toggle-channel="toggleGroupChannel"
    />
  </div>
</template>
