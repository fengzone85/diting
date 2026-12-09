// 外观设置表单（2026-12-09 从 TemplateView.vue 拆出，行为原样搬移）。
// 编辑期间用 dirty 阻止 10s 轮询覆盖输入；保存时按预设/自定义模式合并完整 ui 设置。
import { computed, ref, watch } from 'vue';
import { useAdmin, loadAdmin } from './useAdmin';
import { loadMeta } from './useApp';
import { adminApi } from '../services/adminApi';
import { t } from './useI18n';
import { refreshGlass } from './useTheme';
import { buildTemplateSavePayload, type AppearanceSaveMode } from '../lib/appearance-save';
import {
  BG_DARK, BG_LIGHT, defaultDark, defaultLight,
  normalizeBg, parseColor, toRgba, type BgCfg, type UiSettings,
} from '../utils/appearance';

export function useAppearanceForm() {
  const { state } = useAdmin();
  const saving = ref(false);
  const message = ref('');
  // 用户是否已修改但未保存；编辑期间禁止自动刷新覆盖输入（避免 10s 轮询清空）
  const dirty = ref(false);

  const form = ref<UiSettings>({
    glass_preset: 'emerald',
    glass_custom: { dark: [...defaultDark], light: [...defaultLight] },
    // 内置默认背景：暗色深蓝黑渐变、亮色柔和浅蓝渐变，overlay 适中以衬托 80% 不透明卡片
    background_dark: { enabled: true, type: 'image', url: BG_DARK, blur: 8, overlay: 28 },
    background_light: { enabled: true, type: 'image', url: BG_LIGHT, blur: 8, overlay: 32 },
    color_vision: 'normal',
    card_scheme: 'official',
    card_size: 'comfortable',
    visitor_info: false,
    announcement: { enabled: false, title: '', content: '' },
    provider_aliases: {},
    custom_tags: {},
  });

  const isCustomGlass = computed(() => form.value.glass_preset === 'custom');

  // 暗/亮透明度滑杆（基于 custom 数组第 0 项的 alpha）
  const darkAlpha = computed({
    get: () => parseColor(form.value.glass_custom?.dark?.[0] || defaultDark[0]).alpha,
    set: (v) => {
      const cur = parseColor(form.value.glass_custom?.dark?.[0] || defaultDark[0]);
      form.value.glass_custom!.dark![0] = toRgba(cur.hex, v);
    },
  });
  const lightAlpha = computed({
    get: () => parseColor(form.value.glass_custom?.light?.[0] || defaultLight[0]).alpha,
    set: (v) => {
      const cur = parseColor(form.value.glass_custom?.light?.[0] || defaultLight[0]);
      form.value.glass_custom!.light![0] = toRgba(cur.hex, v);
    },
  });
  // 暗/亮 tint 颜色选择器（不含 alpha）
  const darkTintHex = computed({
    get: () => parseColor(form.value.glass_custom?.dark?.[0] || defaultDark[0]).hex,
    set: (v) => {
      const cur = parseColor(form.value.glass_custom?.dark?.[0] || defaultDark[0]);
      form.value.glass_custom!.dark![0] = toRgba(v, cur.alpha);
    },
  });
  const lightTintHex = computed({
    get: () => parseColor(form.value.glass_custom?.light?.[0] || defaultLight[0]).hex,
    set: (v) => {
      const cur = parseColor(form.value.glass_custom?.light?.[0] || defaultLight[0]);
      form.value.glass_custom!.light![0] = toRgba(v, cur.alpha);
    },
  });

  const presetOptions = [
    { value: 'emerald', label: t('settings.preset.emerald') },
    { value: 'soft', label: t('settings.preset.soft') },
    { value: 'high-contrast', label: t('settings.preset.highContrast') },
    { value: 'midnight', label: t('settings.preset.midnight') },
    { value: 'red', label: t('settings.preset.red') },
    { value: 'custom', label: t('settings.preset.custom') },
  ];
  const cvOptions = [
    { value: 'normal', label: t('settings.cv.normal') },
    { value: 'protanopia', label: t('settings.cv.protanopia') },
    { value: 'deuteranopia', label: t('settings.cv.deuteranopia') },
    { value: 'tritanopia', label: t('settings.cv.tritanopia') },
  ];
  const schemeOptions = [
    { value: 'official', label: t('settings.scheme.official') },
    { value: 'basic', label: t('settings.scheme.basic') },
    { value: 'ops', label: t('settings.scheme.ops') },
    { value: 'resource', label: t('settings.scheme.resource') },
    { value: 'finance', label: t('settings.scheme.finance') },
    { value: 'traffic', label: t('settings.scheme.traffic') },
    { value: 'gpu', label: t('settings.scheme.gpu') },
    { value: 'asset', label: t('settings.scheme.asset') },
    { value: 'full', label: t('settings.scheme.full') },
  ];
  const sizeOptions = [
    { value: 'mini', label: t('settings.size.mini') },
    { value: 'compact', label: t('settings.size.compact') },
    { value: 'comfortable', label: t('settings.size.comfortable') },
    { value: 'large', label: t('settings.size.large') },
  ];

  // 厂商别名 / 自定义标签以 JSON 文本编辑
  const aliasesText = computed({
    get: () => JSON.stringify(form.value.provider_aliases || {}, null, 2),
    set: (v) => {
      try { form.value.provider_aliases = JSON.parse(v || '{}'); message.value = ''; }
      catch { message.value = t('settings.jsonError'); }
    },
  });
  const tagsText = computed({
    get: () => JSON.stringify(form.value.custom_tags || {}, null, 2),
    set: (v) => {
      try { form.value.custom_tags = JSON.parse(v || '{}'); message.value = ''; }
      catch { message.value = t('settings.jsonError'); }
    },
  });

  watch(() => state.settings, (s) => {
    if (!s || !s.ui) return;
    // 用户有未保存的编辑时，不覆盖输入框（10s 自动刷新会触发本 watch）
    if (dirty.value) return;
    const ui = s.ui as UiSettings;
    form.value = {
      glass_preset: ui.glass_preset || 'emerald',
      glass_custom: {
        dark: (ui.glass_custom?.dark && ui.glass_custom.dark.length >= 5) ? [...ui.glass_custom.dark] : [...defaultDark],
        light: (ui.glass_custom?.light && ui.glass_custom.light.length >= 5) ? [...ui.glass_custom.light] : [...defaultLight],
      },
      background_dark: normalizeBg(ui.background_dark || ui.background),
      background_light: normalizeBg(ui.background_light),
      color_vision: ui.color_vision || 'normal',
      card_scheme: ui.card_scheme || 'official',
      card_size: ui.card_size || 'comfortable',
      visitor_info: !!ui.visitor_info,
      announcement: {
        enabled: !!(ui.announcement && ui.announcement.enabled),
        title: (ui.announcement && ui.announcement.title) || '',
        content: (ui.announcement && ui.announcement.content) || '',
      },
      provider_aliases: ui.provider_aliases || {},
      custom_tags: ui.custom_tags || {},
    };
  }, { immediate: true });

  // 监听表单任意改动，标记未保存（编辑期间禁止自动刷新覆盖）
  watch(form, () => { dirty.value = true; }, { deep: true });

  async function save() {
    message.value = '';

    if (!state.settings || !state.settings.ui) {
      message.value = t('settings.notReady');
      return;
    }

    const mode: AppearanceSaveMode = form.value.glass_preset === 'custom' ? 'custom' : 'preset';
    // 合并进完整 ui 设置，避免整体覆盖写丢字段；预设模式保留服务器上的 glass_custom。
    const merged = buildTemplateSavePayload(
      state.settings.ui as Record<string, unknown>,
      form.value as unknown as Record<string, unknown>,
      mode,
    );

    saving.value = true;
    try {
      await adminApi.saveSettings({ ui: merged });
      message.value = t('settings.saved');
      await loadAdmin();
      dirty.value = false;
      // 后台保存后公开 meta 不会自动刷新；主动同步一次，避免 refreshGlass 读旧预设。
      const meta = await loadMeta();
      refreshGlass();
      if (meta?.glass_preset !== form.value.glass_preset) {
        message.value = t('settings.savedPreviewPending');
      }
    } catch (e) {
      message.value = (e as Error).message || t('settings.saveFailed');
    } finally {
      saving.value = false;
    }
  }

  return {
    state, saving, message, dirty, form, isCustomGlass,
    darkAlpha, lightAlpha, darkTintHex, lightTintHex,
    presetOptions, cvOptions, schemeOptions, sizeOptions,
    aliasesText, tagsText, save,
  };
}

// 供组件内联编辑背景时复用（保持原模板中的 BgCfg 类型可用）
export type { BgCfg };
