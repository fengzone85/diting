// 外观设置表单：设置回填、脏保护、JSON 文本编辑与保存/预览待刷新分支。
import { describe, expect, it, vi } from 'vitest';

const apiMock = vi.hoisted(() => ({ saveSettings: vi.fn() }));
vi.mock('../services/adminApi', () => ({ adminApi: apiMock }));

const adminMock = vi.hoisted(() => ({ loadAdmin: vi.fn() }));
vi.mock('./useAdmin', async () => {
  const { reactive } = await import('vue');
  const state = reactive<{ settings: unknown }>({ settings: null });
  return {
    state,
    useAdmin: () => ({ state }),
    loadAdmin: adminMock.loadAdmin,
    setAutoRefreshPaused: vi.fn(),
  };
});

vi.mock('./useApp', () => ({ loadMeta: vi.fn() }));
vi.mock('./useTheme', () => ({ refreshGlass: vi.fn() }));

async function setup() {
  vi.resetModules();
  vi.clearAllMocks();
  const [{ nextTick }, useApp, { state }, mod] = await Promise.all([
    import('vue'),
    import('./useApp'),
    import('./useAdmin'),
    import('./useAppearanceForm'),
  ]);
  // mock 模块的 state 在同一测试文件内复用：显式复位，避免用例间串数据
  (state as { settings: unknown }).settings = null;
  const api = mod.useAppearanceForm();
  return { api, nextTick, loadMeta: useApp.loadMeta as unknown as ReturnType<typeof vi.fn>, state: state as { settings: unknown } };
}

const SETTINGS = {
  ui: {
    glass_preset: 'midnight',
    glass_custom: { dark: ['#000000ff', '100%', '10px', '#fff', 'none'], light: ['#ffffffff', '100%', '10px', '#000', 'none'] },
    background_dark: { enabled: true, type: 'video', url: 'vd', blur: 4, overlay: 30 },
    color_vision: 'protanopia',
    card_scheme: 'ops',
    card_size: 'mini',
    visitor_info: true,
    announcement: { enabled: true, title: 'T', content: 'C' },
    provider_aliases: { a: 'A' },
    custom_tags: { n: ['x'] },
  },
};

describe('useAppearanceForm', () => {
  it('设置到达后回填表单，缺失字段用默认值', async () => {
    const { api, nextTick, state } = await setup();
    state.settings = SETTINGS;
    await nextTick();
    expect(api.form.value.glass_preset).toBe('midnight');
    expect(api.form.value.background_dark).toEqual({ enabled: true, type: 'video', url: 'vd', blur: 4, overlay: 30 });
    expect(api.form.value.card_size).toBe('mini');
    expect(api.form.value.visitor_info).toBe(true);
    expect(api.form.value.announcement).toEqual({ enabled: true, title: 'T', content: 'C' });
    expect(api.isCustomGlass.value).toBe(false);
  });

  it('用户编辑后轮询不覆盖表单', async () => {
    const { api, nextTick, state } = await setup();
    state.settings = SETTINGS;
    await nextTick();
    api.form.value.card_size = 'large';
    await nextTick();
    expect(api.dirty.value).toBe(true);

    state.settings = { ui: { ...SETTINGS.ui, card_size: 'compact' } };
    await nextTick();
    expect(api.form.value.card_size).toBe('large');
  });

  it('custom 预设下透明度/颜色 setter 写回 rgba', async () => {
    const { api } = await setup();
    api.form.value.glass_preset = 'custom';
    expect(api.isCustomGlass.value).toBe(true);
    api.darkTintHex.value = '#112233';
    expect(api.form.value.glass_custom!.dark![0]).toBe('rgba(17,34,51,0.850)');
    api.darkAlpha.value = 40;
    expect(api.form.value.glass_custom!.dark![0]).toBe('rgba(17,34,51,0.400)');
    api.lightAlpha.value = 60;
    expect(api.form.value.glass_custom!.light![0]).toBe('rgba(241,245,249,0.600)');
  });

  it('别名/标签 JSON 文本：合法写回，非法提示错误', async () => {
    const { api } = await setup();
    api.aliasesText.value = '{"x":"y"}';
    expect(api.form.value.provider_aliases).toEqual({ x: 'y' });
    api.tagsText.value = '{"g":["t"]}';
    expect(api.form.value.custom_tags).toEqual({ g: ['t'] });
    api.aliasesText.value = '{bad';
    expect(api.message.value).toBe('settings.jsonError');
    api.tagsText.value = '{bad';
    expect(api.message.value).toBe('settings.jsonError');
  });

  it('设置未就绪时保存只提示、不发请求', async () => {
    const { api, state } = await setup();
    state.settings = null;
    await api.save();
    expect(api.message.value).toBe('settings.notReady');
    expect(apiMock.saveSettings).not.toHaveBeenCalled();
  });

  it('保存成功：合并完整 ui、刷新并清脏', async () => {
    const { api, nextTick, state, loadMeta } = await setup();
    state.settings = SETTINGS;
    await nextTick();
    apiMock.saveSettings.mockResolvedValue({});
    adminMock.loadAdmin.mockResolvedValue(undefined);
    loadMeta.mockResolvedValue({ glass_preset: 'midnight' });
    await api.save();
    expect(apiMock.saveSettings).toHaveBeenCalledWith({ ui: expect.objectContaining({ glass_preset: 'midnight' }) });
    expect(api.message.value).toBe('settings.saved');
    expect(api.dirty.value).toBe(false);
    expect(api.saving.value).toBe(false);
  });

  it('保存后公开 meta 未生效时提示预览待刷新；保存失败保留错误', async () => {
    const { api, nextTick, state, loadMeta } = await setup();
    state.settings = SETTINGS;
    await nextTick();
    apiMock.saveSettings.mockResolvedValue({});
    adminMock.loadAdmin.mockResolvedValue(undefined);
    loadMeta.mockResolvedValue({ glass_preset: 'emerald' });
    await api.save();
    expect(api.message.value).toBe('settings.savedPreviewPending');

    apiMock.saveSettings.mockRejectedValueOnce(new Error('nope'));
    await api.save();
    expect(api.message.value).toBe('nope');
    expect(api.saving.value).toBe(false);
  });

  it('设置缺省/旧版背景字段时回填默认值，无 ui 的设置被忽略', async () => {
    const { api, nextTick, state } = await setup();
    // 无 ui 字段：watch 直接返回，保留初始化默认表单
    state.settings = {};
    await nextTick();
    expect(api.form.value.glass_preset).toBe('emerald');

    state.settings = {
      ui: {
        // 旧版单 background 字段作为暗色回退；亮色缺失走 normalizeBg 默认
        background: { enabled: true, type: 'image', url: 'legacy', blur: 3, overlay: 12 },
        // 调色板不足 5 项 → 回退内置默认
        glass_custom: { dark: ['#000000ff'], light: [] },
        // 公告缺失 title/content → 空串；enabled 缺省 → false
        announcement: { enabled: false },
      },
    };
    await nextTick();
    expect(api.form.value.background_dark).toEqual({ enabled: true, type: 'image', url: 'legacy', blur: 3, overlay: 12 });
    expect(api.form.value.background_light).toEqual({ enabled: false, type: 'image', url: '', blur: 8, overlay: 50 });
    expect(api.form.value.glass_custom!.dark!.length).toBeGreaterThanOrEqual(5);
    expect(api.form.value.announcement).toEqual({ enabled: false, title: '', content: '' });
    expect(api.form.value.provider_aliases).toEqual({});
    expect(api.form.value.custom_tags).toEqual({});
  });

  it('调色板缺失时 getter 走默认值；light tint setter 与空 JSON 文本复位', async () => {
    const { api } = await setup();
    (api.form.value as Record<string, unknown>).glass_custom = undefined;
    expect(api.darkAlpha.value).toBe(85);
    expect(api.lightTintHex.value).toBe('#f1f5f9');

    api.form.value.glass_custom = {
      dark: ['#000000ff', '100%', '10px', '#fff', 'none'],
      light: ['#ffffff00', '100%', '10px', '#000', 'none'],
    };
    api.lightTintHex.value = '#445566';
    expect(api.form.value.glass_custom!.light![0]).toBe('rgba(68,85,102,0.000)');

    // 映射缺失时 JSON getter 兜底 {}；空文本 setter 亦复位为 {}
    (api.form.value as Record<string, unknown>).provider_aliases = undefined;
    (api.form.value as Record<string, unknown>).custom_tags = undefined;
    expect(api.aliasesText.value).toBe('{}');
    expect(api.tagsText.value).toBe('{}');
    api.aliasesText.value = '';
    expect(api.form.value.provider_aliases).toEqual({});
    api.tagsText.value = '';
    expect(api.form.value.custom_tags).toEqual({});
  });

  it('保存异常无 message 时回退通用文案；loadMeta 无返回视为预览待刷新', async () => {
    const { api, nextTick, state, loadMeta } = await setup();
    state.settings = SETTINGS;
    await nextTick();
    apiMock.saveSettings.mockRejectedValueOnce({});
    await api.save();
    expect(api.message.value).toBe('settings.saveFailed');
    expect(api.saving.value).toBe(false);

    apiMock.saveSettings.mockResolvedValue({});
    adminMock.loadAdmin.mockResolvedValue(undefined);
    loadMeta.mockResolvedValue(undefined);
    await api.save();
    expect(api.message.value).toBe('settings.savedPreviewPending');
  });
});
