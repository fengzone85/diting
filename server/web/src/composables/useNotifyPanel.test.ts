// 通知面板数据层：加载、渠道/组 CRUD、预设格式密钥、迁移横幅与错误分支。
import { describe, expect, it, vi } from 'vitest';
import type { NotifyChannel, NotifyGroup } from '../services/types';

const apiMock = vi.hoisted(() => ({
  notifyMigrationStatus: vi.fn(),
  listNotifyChannels: vi.fn(),
  listNotifyGroups: vi.fn(),
  listNotifyEvents: vi.fn(),
  createNotifyChannel: vi.fn(),
  updateNotifyChannel: vi.fn(),
  deleteNotifyChannel: vi.fn(),
  testNotifyChannel: vi.fn(),
  createNotifyGroup: vi.fn(),
  updateNotifyGroup: vi.fn(),
  deleteNotifyGroup: vi.fn(),
}));

vi.mock('../services/adminApi', () => ({ adminApi: apiMock }));

function channel(id: number, extra: Record<string, unknown> = {}): NotifyChannel {
  return { id, name: `ch${id}`, type: 'webhook', enabled: true, config: {}, ...extra } as unknown as NotifyChannel;
}
function group(id: number, extra: Record<string, unknown> = {}): NotifyGroup {
  return { id, name: `g${id}`, events: ['*'], channel_ids: [], enabled: true, ...extra } as unknown as NotifyGroup;
}

async function setup(storedBanner?: string) {
  vi.resetModules();
  vi.clearAllMocks();
  localStorage.clear();
  if (storedBanner) localStorage.setItem('diting.notify.migrationBannerDismissed', storedBanner);
  apiMock.notifyMigrationStatus.mockResolvedValue({ banner: false, groups_enabled: true });
  apiMock.listNotifyChannels.mockResolvedValue([channel(1, { config: { url: 'https://x' } })]);
  apiMock.listNotifyGroups.mockResolvedValue([group(1)]);
  apiMock.listNotifyEvents.mockResolvedValue({ events: ['down', 'up'] });
  const mod = await import('./useNotifyPanel');
  return { api: mod.useNotifyPanel(), mod };
}

describe('useNotifyPanel 加载与渠道', () => {
  it('load 写入渠道/组/事件并拉迁移状态', async () => {
    const { api } = await setup();
    await api.load();
    expect(api.channels.value).toHaveLength(1);
    expect(api.events.value).toEqual(['down', 'up']);
    expect(apiMock.notifyMigrationStatus).toHaveBeenCalledTimes(1);
    expect(api.channelName(1)).toBe('ch1');
    expect(api.channelName(9)).toBe('#9');
  });

  it('load 失败写入错误文案，迁移状态失败静默', async () => {
    const { api } = await setup();
    apiMock.listNotifyChannels.mockRejectedValue(new Error('boom'));
    apiMock.notifyMigrationStatus.mockRejectedValue(new Error('x'));
    await api.load();
    expect(api.message.value).toBe('boom');
  });

  it('编辑回显：headers 转多行、默认值兜底、预设格式判定', async () => {
    const { api, mod } = await setup();
    api.openEditChannel(channel(2, {
      name: 'n',
      config: { url: 'u', method: 'GET', content_type: 'form', headers: { A: '1' }, verify_tls: false, format: 'slack', secret: '***' },
    }));
    const e = api.channelEditor.value!;
    expect(e.headersText).toBe('A: 1');
    expect(e.method).toBe('GET');
    expect(e.content_type).toBe('form');
    expect(e.verify_tls).toBe(false);
    expect(e.secret).toBe('***');
    expect(mod.isPresetFormat('slack')).toBe(true);
    expect(mod.isPresetFormat('generic')).toBe(false);
    expect(mod.isPresetFormat(undefined)).toBe(false);
  });

  it('新建渠道：generic 不提交密钥；预设格式提交密钥', async () => {
    const { api } = await setup();
    apiMock.createNotifyChannel.mockResolvedValue({});
    api.openNewChannel();
    api.channelEditor.value!.name = 'hook';
    api.channelEditor.value!.url = ' https://x ';
    api.channelEditor.value!.headersText = 'X-A: 1\nbadline';
    await api.saveChannel();
    expect(apiMock.createNotifyChannel).toHaveBeenCalledWith({
      type: 'webhook',
      name: 'hook',
      config: expect.objectContaining({ url: 'https://x', headers: { 'X-A': '1' } }),
    });
    expect(apiMock.createNotifyChannel.mock.calls[0][0].config.secret).toBeUndefined();

    api.openNewChannel();
    api.channelEditor.value!.name = 'preset';
    api.channelEditor.value!.format = 'feishu';
    api.channelEditor.value!.secret = 's3cret';
    await api.saveChannel();
    expect(apiMock.createNotifyChannel.mock.calls[1][0].config.secret).toBe('s3cret');
  });

  it('更新渠道成功；保存失败保留错误；无编辑器直接返回', async () => {
    const { api } = await setup();
    await api.saveChannel();
    expect(apiMock.updateNotifyChannel).not.toHaveBeenCalled();

    apiMock.updateNotifyChannel.mockResolvedValue({});
    api.openEditChannel(channel(3));
    await api.saveChannel();
    expect(apiMock.updateNotifyChannel).toHaveBeenCalledWith(3, expect.any(Object));
    expect(api.channelEditor.value).toBeNull();

    apiMock.updateNotifyChannel.mockRejectedValueOnce(new Error('nope'));
    api.openEditChannel(channel(3));
    await api.saveChannel();
    expect(api.message.value).toBe('nope');
    expect(api.busy.value).toBe(false);
  });

  it('渠道测试成功/失败、开关与删除（含取消确认）', async () => {
    const { api } = await setup();
    apiMock.testNotifyChannel.mockResolvedValue({});
    await api.testChannel(channel(1));
    expect(api.message.value).toContain('settings.channelTestOk');

    apiMock.testNotifyChannel.mockRejectedValue(new Error('x'));
    await api.testChannel(channel(1));
    expect(api.message.value).toContain('settings.channelTestFailed');

    apiMock.updateNotifyChannel.mockResolvedValue({});
    await api.toggleChannel(channel(1, { enabled: false }));
    expect(apiMock.updateNotifyChannel).toHaveBeenCalledWith(1, { enabled: true });

    vi.stubGlobal('confirm', vi.fn(() => false));
    await api.removeChannel(channel(1));
    expect(apiMock.deleteNotifyChannel).not.toHaveBeenCalled();
    vi.stubGlobal('confirm', vi.fn(() => true));
    apiMock.deleteNotifyChannel.mockResolvedValue({});
    await api.removeChannel(channel(1));
    expect(apiMock.deleteNotifyChannel).toHaveBeenCalledWith(1);
    vi.unstubAllGlobals();
  });
});

describe('useNotifyPanel 通知组', () => {
  it('编辑回显复制数组；事件与渠道切换增删；无编辑器直接返回', async () => {
    const { api } = await setup();
    api.toggleEvent('down');
    api.toggleGroupChannel(1);

    api.openEditGroup(group(1, { events: ['down'], channel_ids: [2] }));
    const e = api.groupEditor.value!;
    expect(e.events).toEqual(['down']);
    expect(e.channel_ids).toEqual([2]);
    e.events = ['down', 'up'];
    api.toggleEvent('down');
    expect(api.groupEditor.value!.events).toEqual(['up']);
    api.toggleEvent('ops');
    expect(api.groupEditor.value!.events).toEqual(['up', 'ops']);

    api.toggleGroupChannel(2);
    expect(api.groupEditor.value!.channel_ids).toEqual([]);
    api.toggleGroupChannel(3);
    expect(api.groupEditor.value!.channel_ids).toEqual([3]);
  });

  it('新建/更新通知组；失败分支；开关与删除', async () => {
    const { api } = await setup();
    apiMock.createNotifyGroup.mockResolvedValue({});
    api.openNewGroup();
    api.groupEditor.value!.name = ' g1 ';
    await api.saveGroup();
    expect(apiMock.createNotifyGroup).toHaveBeenCalledWith(expect.objectContaining({ name: 'g1' }));

    apiMock.updateNotifyGroup.mockResolvedValue({});
    api.openEditGroup(group(2));
    await api.saveGroup();
    expect(apiMock.updateNotifyGroup).toHaveBeenCalledWith(2, expect.any(Object));

    apiMock.updateNotifyGroup.mockRejectedValueOnce(new Error('bad'));
    api.openEditGroup(group(2));
    await api.saveGroup();
    expect(api.message.value).toBe('bad');
    expect(api.busy.value).toBe(false);

    apiMock.updateNotifyGroup.mockResolvedValue({});
    await api.toggleGroup(group(2, { enabled: false }));
    expect(apiMock.updateNotifyGroup).toHaveBeenCalledWith(2, { enabled: true });

    vi.stubGlobal('confirm', vi.fn(() => true));
    apiMock.deleteNotifyGroup.mockResolvedValue({});
    await api.removeGroup(group(2));
    expect(apiMock.deleteNotifyGroup).toHaveBeenCalledWith(2);
    vi.unstubAllGlobals();
  });
});

describe('useNotifyPanel 迁移横幅', () => {
  it('关闭后写入本地存储；已关闭时初始为 true', async () => {
    const { api } = await setup();
    api.dismissBanner();
    expect(api.bannerDismissed.value).toBe(true);
    expect(localStorage.getItem('diting.notify.migrationBannerDismissed')).toBe('1');

    const restored = await setup('1');
    expect(restored.api.bannerDismissed.value).toBe(true);
  });
});
