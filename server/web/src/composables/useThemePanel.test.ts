// 主题面板数据层：加载、启用/删除/更新、备份回滚、配置、来源与导入。
import { describe, expect, it, vi } from 'vitest';
import type { ThemeInfo, ThemeSource } from '../services/adminApi';

const apiMock = vi.hoisted(() => ({
  listInstalledThemes: vi.fn(),
  listThemeSources: vi.fn(),
  themeCatalog: vi.fn(),
  setTheme: vi.fn(),
  deleteTheme: vi.fn(),
  updateTheme: vi.fn(),
  listThemeBackups: vi.fn(),
  rollbackTheme: vi.fn(),
  getThemeConfig: vi.fn(),
  saveThemeConfig: vi.fn(),
  createThemeSource: vi.fn(),
  updateThemeSource: vi.fn(),
  deleteThemeSource: vi.fn(),
  installTheme: vi.fn(),
  importTheme: vi.fn(),
}));

vi.mock('../services/adminApi', () => ({ adminApi: apiMock }));

function theme(short: string, extra: Record<string, unknown> = {}): ThemeInfo {
  return { short, name: short, version: '1.0.0', bundled: false, enabled: false, configurable: false, ...extra } as unknown as ThemeInfo;
}
function source(id: number, extra: Record<string, unknown> = {}): ThemeSource {
  return { id, name: `s${id}`, url: `https://s${id}`, enabled: true, ...extra } as unknown as ThemeSource;
}

async function setup() {
  vi.resetModules();
  vi.clearAllMocks();
  apiMock.listInstalledThemes.mockResolvedValue([theme('t1')]);
  apiMock.listThemeSources.mockResolvedValue([source(1)]);
  apiMock.themeCatalog.mockResolvedValue({ sources: [{ id: 1, name: 's1', count: 2 }], themes: [] });
  const mod = await import('./useThemePanel');
  const onChanged = vi.fn();
  return { api: mod.useThemePanel(onChanged), onChanged };
}

describe('useThemePanel 加载与安装', () => {
  it('加载已安装/来源；market 首次切换才拉 catalog', async () => {
    const { api } = await setup();
    await api.loadInstalled();
    await api.loadSources();
    expect(api.installed.value).toHaveLength(1);
    expect(api.sources.value).toHaveLength(1);
    expect(apiMock.themeCatalog).not.toHaveBeenCalled();

    api.switchTab('market');
    await Promise.resolve();
    await Promise.resolve();
    expect(api.tab.value).toBe('market');
    expect(apiMock.themeCatalog).toHaveBeenCalledTimes(1);
    expect(api.tabKey('installed')).toBe('theme.tabInstalled');
    expect(api.tabKey('market')).toBe('theme.tabMarket');
  });

  it('加载失败写入错误，catalog 失败同样', async () => {
    const { api } = await setup();
    apiMock.listInstalledThemes.mockRejectedValue(new Error('x'));
    await api.loadInstalled();
    expect(api.error.value).toBeTruthy();

    apiMock.themeCatalog.mockRejectedValue(new Error('y'));
    await api.loadCatalog(true);
    expect(api.busy.value).toBe('');
    expect(api.error.value).toBeTruthy();
  });

  it('启用主题：刷新、通知父级；删除/更新需确认', async () => {
    const { api, onChanged } = await setup();
    apiMock.setTheme.mockResolvedValue({});
    await api.enableTheme(theme('t1', { name: 'N' }));
    expect(apiMock.setTheme).toHaveBeenCalledWith('t1');
    expect(onChanged).toHaveBeenCalled();
    expect(api.message.value).toContain('theme.enabledOk');

    vi.stubGlobal('confirm', vi.fn(() => false));
    await api.removeTheme(theme('t1'));
    expect(apiMock.deleteTheme).not.toHaveBeenCalled();
    vi.stubGlobal('confirm', vi.fn(() => true));
    apiMock.deleteTheme.mockResolvedValue({});
    await api.removeTheme(theme('t1'));
    expect(apiMock.deleteTheme).toHaveBeenCalledWith('t1');

    apiMock.updateTheme.mockResolvedValue({});
    await api.updateTheme(theme('t1'));
    expect(apiMock.updateTheme).toHaveBeenCalledWith('t1');
    vi.unstubAllGlobals();
  });
});

describe('useThemePanel 备份与配置', () => {
  it('打开备份列表并按确认回滚', async () => {
    const { api } = await setup();
    const backups = [{ name: 'b1', created_at: 1730000000000, size: 2048 }];
    apiMock.listThemeBackups.mockResolvedValue(backups);
    await api.openBackups(theme('t1', { name: 'N' }));
    expect(api.backupsFor.value).toBe('t1');
    expect(api.backupsName.value).toBe('N');
    expect(api.backups.value).toEqual(backups);

    vi.stubGlobal('confirm', vi.fn(() => true));
    apiMock.rollbackTheme.mockResolvedValue({});
    await api.rollback(backups[0]);
    expect(apiMock.rollbackTheme).toHaveBeenCalledWith('t1', 'b1');
    expect(api.backups.value).toBeNull();
    vi.unstubAllGlobals();
  });

  it('配置回显默认值，保存写回，setValue 生效', async () => {
    const { api } = await setup();
    apiMock.getThemeConfig.mockResolvedValue({
      configuration: { fields: [{ key: 'a', default: 'd' }, { key: 'b' }] },
      values: { b: 'v' },
    });
    await api.openConfig(theme('t1'));
    expect(api.configEditor.value!.values).toEqual({ a: 'd', b: 'v' });

    api.setValue('a', 'x');
    expect(api.configEditor.value!.values.a).toBe('x');

    apiMock.saveThemeConfig.mockResolvedValue({});
    await api.saveConfig();
    expect(apiMock.saveThemeConfig).toHaveBeenCalledWith('t1', { a: 'x', b: 'v' });
    expect(api.configEditor.value).toBeNull();
    expect(api.message.value).toBe('theme.configSaved');
  });
});

describe('useThemePanel 来源与导入', () => {
  it('新增来源校验空值并去除首尾空格', async () => {
    const { api } = await setup();
    api.addSource();
    expect(api.error.value).toBe('theme.sourceRequired');

    api.newSource.value = { name: ' n ', url: ' u ' };
    apiMock.createThemeSource.mockResolvedValue({});
    await api.addSource();
    expect(apiMock.createThemeSource).toHaveBeenCalledWith({ name: 'n', url: 'u' });
    expect(api.newSource.value).toEqual({ name: '', url: '' });
    expect(api.catalog.value).toBeNull();
  });

  it('来源开关与删除（含确认）', async () => {
    const { api } = await setup();
    apiMock.updateThemeSource.mockResolvedValue({});
    await api.toggleSource(source(1));
    expect(apiMock.updateThemeSource).toHaveBeenCalledWith(1, { enabled: false });

    vi.stubGlobal('confirm', vi.fn(() => true));
    apiMock.deleteThemeSource.mockResolvedValue({});
    await api.removeSource(source(1, { name: 'X' }));
    expect(apiMock.deleteThemeSource).toHaveBeenCalledWith(1);
    vi.unstubAllGlobals();
  });

  it('市场安装与 URL 导入预览/安装', async () => {
    const { api, onChanged } = await setup();
    apiMock.installTheme.mockResolvedValue({});
    await api.installFromMarket({ short: 't9', source_id: 'src', name: 'T9' });
    expect(apiMock.installTheme).toHaveBeenCalledWith('src', 't9');
    expect(onChanged).toHaveBeenCalled();

    await api.previewImport();
    expect(api.error.value).toBe('theme.urlRequired');

    api.importUrl.value = ' https://x ';
    apiMock.importTheme.mockResolvedValue({ manifest: theme('t9') });
    await api.previewImport();
    expect(apiMock.importTheme).toHaveBeenCalledWith('https://x', true);
    expect(api.importPreview.value!.short).toBe('t9');

    apiMock.importTheme.mockResolvedValue({});
    await api.installImport();
    expect(apiMock.importTheme).toHaveBeenLastCalledWith('https://x', false);
    expect(api.importUrl.value).toBe('');
    expect(api.importPreview.value).toBeNull();
  });

  it('isInstalled 判定', async () => {
    const { api } = await setup();
    api.installed.value = [theme('t1')];
    expect(api.isInstalled('t1')).toBe(true);
    expect(api.isInstalled('nope')).toBe(false);
  });
});
