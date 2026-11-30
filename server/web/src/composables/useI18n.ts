import { ref } from 'vue';
export type Locale = 'zh-CN' | 'en-US';
type Dictionary = Record<string, string>;

const loaders: Record<Locale, () => Promise<Dictionary>> = {
  'zh-CN': () => import('../utils/i18n/zh-CN').then((module) => module.zhCN),
  'en-US': () => import('../utils/i18n/en-US').then((module) => module.enUS),
};

const dictionaries: Partial<Record<Locale, Dictionary>> = {};

function detectLocale(): Locale {
  const stored = localStorage.getItem('diting.lang');
  if (stored === 'zh-CN' || stored === 'en-US') return stored;
  const nav = navigator.language || '';
  return nav.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
}

export const locale = ref<Locale>(detectLocale());

async function loadDictionary(next: Locale): Promise<Dictionary> {
  dictionaries[next] ??= await loaders[next]();
  return dictionaries[next];
}

export async function initI18n(): Promise<void> {
  await loadDictionary(locale.value);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale.value === 'zh-CN' ? 'zh-CN' : 'en';
  }
}

// 键集合由 coverage test 锁定；英文按需加载，不为了兜底预取中文包。
function lookup(key: string): string {
  return dictionaries[locale.value]?.[key] ?? dictionaries['zh-CN']?.[key] ?? key;
}

export function t(key: string, vars?: Record<string, string | number>): string {
  let str = lookup(key);
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return str;
}

let localeRequest = 0;

export async function setLocale(next: Locale): Promise<void> {
  const request = ++localeRequest;
  const dictionary = await loadDictionary(next);
  if (request !== localeRequest) return;
  dictionaries[next] = dictionary;
  locale.value = next;
  localStorage.setItem('diting.lang', next);
  document.documentElement.lang = next === 'zh-CN' ? 'zh-CN' : 'en';
}

export function useI18n() {
  return { t, locale, setLocale };
}
