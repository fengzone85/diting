'use strict';
// 主题市场 catalog 拉取与聚合（自 theme-market.js 机械搬移，行为零变化）。

const db = require('../db');
const theme = require('../theme');
const { fail, safeDownload, CATALOG_TIMEOUT_MS } = require('./download');

const CATALOG_MAX_BYTES = 2 * 1024 * 1024;
const CACHE_TTL_MS = 10 * 60 * 1000;

// ---- catalog ----------------------------------------------------------------
const cache = new Map(); // url -> { data, expiresAt }

/** 归一化 sha256：允许 `sha256:` 前缀与大小写。 */
function normalizeSha(v) {
  if (typeof v !== 'string') return '';
  const s = v.trim().toLowerCase().replace(/^sha256:/, '');
  return /^[0-9a-f]{64}$/.test(s) ? s : '';
}

function parseCatalog(json, source) {
  // 相对地址按 catalog 自身 URL 解析为绝对地址（download 直接影响安装，preview/主页仅展示）。
  const abs = (v) => {
    if (typeof v !== 'string' || !v) return '';
    try { return new URL(v, source.url).toString(); } catch { return ''; }
  };
  const list = Array.isArray(json) ? json
    : (json && Array.isArray(json.themes)) ? json.themes
      : (json && typeof json === 'object' && (json.short || json.id)) ? [json]
        : [];
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const short = String(raw.short || raw.id || '');
    if (!theme.isValidShort(short)) continue;
    const sha = normalizeSha(raw.sha256);
    const download = abs(raw.download);
    out.push({
      short,
      name: theme.localized(raw.name) || short,
      description: theme.localized(raw.description),
      version: typeof raw.version === 'string' ? raw.version : '',
      author: typeof raw.author === 'string' ? raw.author
        : theme.localized(raw.author && raw.author.name),
      url: abs(raw.url),
      preview: abs(raw.preview),
      download,
      sha256: sha,
      // catalog 显式 false 或缺少 download/sha256 都视为不可安装（仅可跳转主页）
      installable: raw.installable !== false && !!download && !!sha,
      source_id: source.id,
      source_name: source.name
    });
  }
  return out;
}

async function fetchCatalog(source, force = false) {
  const url = source.url;
  const now = Date.now();
  const hit = cache.get(url);
  if (!force && hit && hit.expiresAt > now) return hit.data;
  const buf = await safeDownload(url, { maxBytes: CATALOG_MAX_BYTES, timeoutMs: CATALOG_TIMEOUT_MS });
  let json;
  try { json = JSON.parse(buf.toString('utf8')); }
  catch { throw fail('catalog_invalid_json'); }
  const data = { themes: parseCatalog(json, source), fetched_at: now };
  cache.set(url, { data, expiresAt: now + CACHE_TTL_MS });
  return data;
}

/** 源增删改后清缓存（url 变更时新旧都要清）。 */
function invalidateCatalog(url) {
  if (url) cache.delete(String(url));
}

/** 聚合所有启用源；单个源失败不影响其它源。 */
async function listMarketThemes(force = false) {
  const sources = db.listThemeMarketSources().filter((s) => s.enabled);
  const settled = await Promise.allSettled(sources.map((s) => fetchCatalog(s, force)));
  const themes = [];
  const errors = [];
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') themes.push(...r.value.themes);
    else errors.push({ source_id: sources[i].id, source_name: sources[i].name, error: r.reason && r.reason.code ? r.reason.code : 'catalog_failed' });
  });
  return { themes, errors, sources: sources.length };
}

module.exports = {
  fetchCatalog, invalidateCatalog, listMarketThemes, parseCatalog,
  CATALOG_MAX_BYTES, CACHE_TTL_MS, _cache: cache,
};
