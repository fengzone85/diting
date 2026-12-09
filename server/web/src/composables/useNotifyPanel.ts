// 通知渠道 / 通知组管理面板的数据层（2026-12-09 从 NotifyPanel.vue 拆出，行为原样搬移）。
// 内置 mail/telegram 渠道的凭据由「通知设置」维护，本面板只展示与开关/测试；
// Webhook 渠道在此完整增删改查，通知组按事件聚合渠道。
import { ref } from 'vue';
import { adminApi } from '../services/adminApi';
import { t } from './useI18n';
import type { NotifyChannel, NotifyGroup, WebhookConfig, WebhookFormat } from '../services/types';

export interface ChannelEditor {
  id: number | null;
  name: string;
  url: string;
  method: 'GET' | 'POST';
  content_type: 'json' | 'form';
  headersText: string;
  body_template: string;
  verify_tls: boolean;
  format: WebhookFormat;
  secret: string;
}

export interface GroupEditor {
  id: number | null;
  name: string;
  events: string[];
  channel_ids: number[];
  enabled: boolean;
}

// 预设格式固定 POST + JSON，忽略模板；generic/custom 保持原有模板语义。
const PRESET_FORMATS: WebhookFormat[] = ['slack', 'discord', 'feishu', 'dingtalk', 'wecom'];
export function isPresetFormat(f: WebhookFormat | undefined): boolean {
  return !!f && PRESET_FORMATS.includes(f);
}

export function useNotifyPanel() {
  const channels = ref<NotifyChannel[]>([]);
  const groups = ref<NotifyGroup[]>([]);
  const events = ref<string[]>([]);
  const message = ref('');
  const busy = ref(false);

  const channelEditor = ref<ChannelEditor | null>(null);
  const groupEditor = ref<GroupEditor | null>(null);

  // S2/F2：旧配置迁移横幅。检测到「旧 notify_config 凭据仍在 + default 组已接管」时提示一次；
  // 关闭后记在 localStorage，避免每次进设置页都弹（判定本身幂等，无一次性状态位）。
  const migration = ref<{ banner: boolean; groups_enabled: boolean } | null>(null);
  const BANNER_KEY = 'diting.notify.migrationBannerDismissed';
  const bannerDismissed = ref(localStorage.getItem(BANNER_KEY) === '1');

  async function loadMigration() {
    try {
      migration.value = await adminApi.notifyMigrationStatus();
    } catch { /* 迁移状态拿不到不影响通知面板主流程 */ }
  }

  function dismissBanner() {
    bannerDismissed.value = true;
    localStorage.setItem(BANNER_KEY, '1');
  }

  async function load() {
    try {
      const [ch, gr, ev] = await Promise.all([
        adminApi.listNotifyChannels(),
        adminApi.listNotifyGroups(),
        adminApi.listNotifyEvents()
      ]);
      channels.value = ch;
      groups.value = gr;
      events.value = ev.events;
    } catch (e) {
      message.value = (e as Error).message || t('settings.saveFailed');
    }
    loadMigration();
  }

  function channelName(id: number): string {
    return channels.value.find((c) => c.id === id)?.name || `#${id}`;
  }

  function openNewChannel() {
    channelEditor.value = {
      id: null, name: '', url: '', method: 'POST', content_type: 'json',
      headersText: '', body_template: '', verify_tls: true, format: 'generic', secret: ''
    };
  }

  function openEditChannel(ch: NotifyChannel) {
    const cfg = ch.config || {};
    channelEditor.value = {
      id: ch.id,
      name: ch.name,
      url: cfg.url || '',
      method: (cfg.method as 'GET' | 'POST') || 'POST',
      content_type: (cfg.content_type as 'json' | 'form') || 'json',
      headersText: Object.entries(cfg.headers || {}).map(([k, v]) => `${k}: ${v}`).join('\n'),
      body_template: cfg.body_template || '',
      verify_tls: cfg.verify_tls !== false,
      format: (cfg.format as WebhookFormat) || 'generic',
      // 服务端回显 *** 表示已有密钥；原样回传即可保留旧值
      secret: cfg.secret || ''
    };
  }

  function parseHeaders(text: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const line of String(text || '').split('\n')) {
      const i = line.indexOf(':');
      if (i <= 0) continue;
      out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    return out;
  }

  async function saveChannel() {
    const e = channelEditor.value;
    if (!e) return;
    busy.value = true;
    message.value = '';
    try {
      const config: Partial<WebhookConfig> = {
        url: e.url.trim(),
        method: e.method,
        content_type: e.content_type,
        headers: parseHeaders(e.headersText),
        body_template: e.body_template,
        verify_tls: e.verify_tls,
        format: e.format
      };
      // 仅预设格式携带密钥；generic/custom 不展示也不提交
      if (isPresetFormat(e.format)) config.secret = e.secret;
      if (e.id) await adminApi.updateNotifyChannel(e.id, { name: e.name.trim(), config });
      else await adminApi.createNotifyChannel({ type: 'webhook', name: e.name.trim(), config });
      channelEditor.value = null;
      await load();
      message.value = t('settings.saved');
    } catch (err) {
      message.value = (err as Error).message || t('settings.saveFailed');
    } finally {
      busy.value = false;
    }
  }

  async function toggleChannel(ch: NotifyChannel) {
    try {
      await adminApi.updateNotifyChannel(ch.id, { enabled: !ch.enabled });
      await load();
    } catch (e) {
      message.value = (e as Error).message || t('settings.saveFailed');
    }
  }

  async function testChannel(ch: NotifyChannel) {
    message.value = '';
    try {
      await adminApi.testNotifyChannel(ch.id);
      message.value = t('settings.channelTestOk', { name: ch.name });
    } catch {
      message.value = t('settings.channelTestFailed', { name: ch.name });
    }
  }

  async function removeChannel(ch: NotifyChannel) {
    if (!confirm(t('settings.deleteConfirm', { name: ch.name }))) return;
    try {
      await adminApi.deleteNotifyChannel(ch.id);
      await load();
    } catch (e) {
      message.value = (e as Error).message || t('settings.saveFailed');
    }
  }

  function openNewGroup() {
    groupEditor.value = { id: null, name: '', events: ['*'], channel_ids: [], enabled: true };
  }

  function openEditGroup(g: NotifyGroup) {
    groupEditor.value = {
      id: g.id, name: g.name, events: [...g.events], channel_ids: [...g.channel_ids], enabled: g.enabled
    };
  }

  function toggleEvent(ev: string) {
    const e = groupEditor.value;
    if (!e) return;
    e.events = e.events.includes(ev) ? e.events.filter((x) => x !== ev) : [...e.events, ev];
  }

  function toggleGroupChannel(id: number) {
    const e = groupEditor.value;
    if (!e) return;
    e.channel_ids = e.channel_ids.includes(id) ? e.channel_ids.filter((x) => x !== id) : [...e.channel_ids, id];
  }

  async function saveGroup() {
    const e = groupEditor.value;
    if (!e) return;
    busy.value = true;
    message.value = '';
    try {
      const body = { name: e.name.trim(), events: e.events, channel_ids: e.channel_ids, enabled: e.enabled };
      if (e.id) await adminApi.updateNotifyGroup(e.id, body);
      else await adminApi.createNotifyGroup(body);
      groupEditor.value = null;
      await load();
      message.value = t('settings.saved');
    } catch (err) {
      message.value = (err as Error).message || t('settings.saveFailed');
    } finally {
      busy.value = false;
    }
  }

  async function toggleGroup(g: NotifyGroup) {
    try {
      await adminApi.updateNotifyGroup(g.id, { enabled: !g.enabled });
      await load();
    } catch (e) {
      message.value = (e as Error).message || t('settings.saveFailed');
    }
  }

  async function removeGroup(g: NotifyGroup) {
    if (!confirm(t('settings.deleteConfirm', { name: g.name }))) return;
    try {
      await adminApi.deleteNotifyGroup(g.id);
      await load();
    } catch (e) {
      message.value = (e as Error).message || t('settings.saveFailed');
    }
  }

  return {
    channels, groups, events, message, busy,
    channelEditor, groupEditor, migration, bannerDismissed,
    load, dismissBanner, channelName,
    openNewChannel, openEditChannel, saveChannel, toggleChannel, testChannel, removeChannel,
    openNewGroup, openEditGroup, toggleEvent, toggleGroupChannel, saveGroup, toggleGroup, removeGroup,
  };
}
