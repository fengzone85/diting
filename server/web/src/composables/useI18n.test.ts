// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enUS } from '../utils/i18n/en-US';
import { zhCN } from '../utils/i18n/zh-CN';

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  document.documentElement.lang = 'zh-CN';
});

describe('异步词典加载', () => {
  it('mount 前初始化已保存的语言，并保留同步 t() 与插值', async () => {
    localStorage.setItem('diting.lang', 'en-US');
    const { initI18n, locale, t } = await import('./useI18n');

    await initI18n();

    expect(locale.value).toBe('en-US');
    expect(document.documentElement.lang).toBe('en');
    expect(t('nav.admin')).toBe(enUS['nav.admin']);
    expect(t('artifacts.uploaded', { sha: 'abc123' })).toBe('Uploaded (sha256 abc123…)');
  });

  it('setLocale 等目标词典就绪后再切换语言与 DOM', async () => {
    localStorage.setItem('diting.lang', 'en-US');
    const { initI18n, setLocale, locale, t } = await import('./useI18n');
    await initI18n();

    await setLocale('zh-CN');

    expect(locale.value).toBe('zh-CN');
    expect(localStorage.getItem('diting.lang')).toBe('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(t('nav.admin')).toBe(zhCN['nav.admin']);
    expect(t('artifacts.uploaded', { sha: 'abc123' })).toBe('上传成功（sha256 abc123…）');
  });

  it('快速连续切换时仅最后一次请求生效', async () => {
    localStorage.setItem('diting.lang', 'zh-CN');
    const { initI18n, setLocale, locale } = await import('./useI18n');
    await initI18n();

    await Promise.all([setLocale('en-US'), setLocale('zh-CN')]);

    expect(locale.value).toBe('zh-CN');
    expect(localStorage.getItem('diting.lang')).toBe('zh-CN');
  });

  it('未知键原样返回，不阻塞渲染', async () => {
    const { initI18n, t } = await import('./useI18n');
    await initI18n();
    expect(t('missing.test.key')).toBe('missing.test.key');
  });
});
