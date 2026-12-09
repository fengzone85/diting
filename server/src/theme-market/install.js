'use strict';
// 主题安装 / 导入 / 更新 / 回滚（自 theme-market.js 机械搬移，行为零变化）。

const fs = require('fs');
const os = require('os');
const path = require('path');

const db = require('../db');
const theme = require('../theme');
const validate = require('../validate');
const { fail, safeDownload, sha256, resolveDownloadUrl, PACKAGE_MAX_BYTES } = require('./download');
const { fetchCatalog } = require('./catalog');
const { extractZip } = require('./zip');

const APP_VERSION = require('../../package.json').version;

// ---- semver（仅支持安装期 compatibility 判断所需的最小集合）------------------
function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v || ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function cmpVersion(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  return 0;
}

function satisfies(version, range) {
  const v = parseVersion(version);
  if (!v) return false; // fail-closed：解析不了的版本一律视为不兼容，防畸形版本绕过校验
  const r = String(range || '').trim();
  if (!r) return true;
  return r.split(/\s+/).filter(Boolean).every((part) => {
    const m = /^(>=|<=|>|<|=|\^|~)?\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(part);
    if (!m) return false; // fail-closed：畸形 range 段不放行（空 range 已在上方放行=无约束）
    const op = m[1] || '>=';
    const t = [Number(m[2]), Number(m[3] || 0), Number(m[4] || 0)];
    if (op === '^') return v[0] === t[0] && cmpVersion(v, t) >= 0;
    if (op === '~') return v[0] === t[0] && v[1] === t[1] && cmpVersion(v, t) >= 0;
    const c = cmpVersion(v, t);
    if (op === '>') return c > 0;
    if (op === '<') return c < 0;
    if (op === '<=') return c <= 0;
    if (op === '=') return c === 0;
    return c >= 0;
  });
}

// ---- 安装 -------------------------------------------------------------------
// 单飞锁：同时只允许一个安装/导入/更新任务，避免并发解压叠加内存峰值。
let installChain = Promise.resolve();
function withInstallLock(fn) {
  const run = installChain.then(fn, fn);
  installChain = run.then(() => undefined, () => undefined);
  return run;
}

function verifyCompatibility(manifest) {
  if (manifest.legacy) return; // 旧格式 manifest.json 无 diting 字段，豁免
  const range = manifest.diting && manifest.diting.compatibility;
  if (range && !satisfies(APP_VERSION, range)) {
    throw fail('theme_incompatible', `requires ${range}, current ${APP_VERSION}`);
  }
}

/**
 * 从 ZIP 缓冲区安装/覆盖一个主题。
 * @param {Buffer} buf
 * @param {object} expect { short, version, sha256 }（catalog 场景；导入场景可为空）
 */
async function installFromZip(buf, expect = {}) {
  return withInstallLock(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diting-theme-'));
    try {
      extractZip(buf, tmp);

      const found = theme.readRawManifest(tmp);
      if (!found) throw fail('theme_manifest_missing');
      const checked = validate.validateManifest(found.raw);
      if (!checked.ok) throw fail(checked.error);

      const manifest = theme.readManifest(tmp, checked.value.short, false);
      if (!manifest) throw fail('theme_manifest_invalid');

      if (expect.short && manifest.short !== expect.short) {
        throw fail('theme_short_mismatch', `expected ${expect.short}, got ${manifest.short}`);
      }
      const isLegacy = found.file === 'manifest.json';
      if (!isLegacy && expect.version && manifest.version && manifest.version !== expect.version) {
        throw fail('theme_version_mismatch', `expected ${expect.version}, got ${manifest.version}`);
      }
      verifyCompatibility(manifest);

      const dest = path.join(theme.INSTALLED_THEMES_DIR, manifest.short);
      fs.mkdirSync(theme.INSTALLED_THEMES_DIR, { recursive: true });
      let existing = false;
      try { existing = fs.statSync(dest).isDirectory(); } catch { existing = false; }
      if (existing) theme.backupTheme(manifest.short);

      // 原子替换（REL-13）：tmp 在 os.tmpdir()，可能与 themes 跨文件系统（rename EXDEV），
      // 先拷入同目录 staging（'.' 前缀不匹配 SHORT_RE，不会被当主题列出/serve），
      // 再「旧目录移开 + staging rename 就位」，消除 rm→cp 的缺失/半截窗口；失败回滚旧目录。
      const staging = fs.mkdtempSync(path.join(theme.INSTALLED_THEMES_DIR, '.staging-'));
      fs.cpSync(tmp, staging, { recursive: true });
      const old = `${dest}.old-${process.pid}-${Date.now()}`;
      let movedOld = false;
      try {
        if (existing) { fs.renameSync(dest, old); movedOld = true; }
        fs.renameSync(staging, dest);
      } catch (e) {
        try { fs.rmSync(staging, { recursive: true, force: true }); } catch { /* 忽略 */ }
        if (movedOld) { try { fs.renameSync(old, dest); } catch { /* 忽略 */ } }
        throw e;
      }
      if (movedOld) { try { fs.rmSync(old, { recursive: true, force: true }); } catch { /* 忽略 */ } }
      theme.rebuildNonceSet();
      return theme.getTheme(manifest.short);
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 忽略 */ }
    }
  });
}

async function installFromMarket(sourceId, short) {
  const vs = validate.validateThemeShort(short);
  if (!vs.ok) throw fail(vs.error);
  const source = db.getThemeMarketSource(sourceId);
  if (!source || !source.enabled) throw fail('source_not_found');

  const catalog = await fetchCatalog(source, true);
  const entry = catalog.themes.find((t) => t.short === short);
  if (!entry) throw fail('theme_not_in_catalog');
  if (!entry.installable) throw fail('theme_not_installable');

  const buf = await safeDownload(entry.download, { maxBytes: PACKAGE_MAX_BYTES });
  const digest = sha256(buf);
  if (digest !== entry.sha256) throw fail('theme_sha256_mismatch');
  return installFromZip(buf, { short: entry.short, version: entry.version });
}

/** 导入任意 URL（ZIP 或 GitHub 仓库）。preview=true 只解析 manifest 不安装。 */
async function importFromURL(urlStr, preview = false) {
  if (typeof urlStr !== 'string' || !urlStr) throw fail('url_invalid');
  const downloadUrl = await resolveDownloadUrl(urlStr);

  if (preview) {
    const buf = await safeDownload(downloadUrl, { maxBytes: PACKAGE_MAX_BYTES });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diting-theme-preview-'));
    try {
      extractZip(buf, tmp);
      const found = theme.readRawManifest(tmp);
      if (!found) throw fail('theme_manifest_missing');
      const checked = validate.validateManifest(found.raw);
      if (!checked.ok) throw fail(checked.error);
      const manifest = theme.readManifest(tmp, checked.value.short, false);
      if (!manifest) throw fail('theme_manifest_invalid');
      verifyCompatibility(manifest);
      return { manifest, exists: !!theme.resolveThemeDir(manifest.short) };
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 忽略 */ }
    }
  }

  const buf = await safeDownload(downloadUrl, { maxBytes: PACKAGE_MAX_BYTES });
  return installFromZip(buf, {});
}

/**
 * 更新已安装主题：
 * 优先级 url > git_owner+git_repo > manifest.url。
 * 内置主题只读，拒绝更新。
 */
async function updateTheme(short, opts = {}) {
  const vs = validate.validateThemeShort(short);
  if (!vs.ok) throw fail(vs.error);
  const found = theme.resolveThemeDir(short);
  if (!found) throw fail('theme_not_found');
  if (found.bundled) throw fail('theme_bundled_readonly');

  const current = theme.getTheme(short);
  let target = '';
  if (typeof opts.url === 'string' && opts.url) {
    target = opts.url;
  } else if (opts.git_owner && opts.git_repo) {
    if (!/^[A-Za-z0-9_.-]+$/.test(opts.git_owner) || !/^[A-Za-z0-9_.-]+$/.test(opts.git_repo)) {
      throw fail('url_invalid');
    }
    target = `https://github.com/${opts.git_owner}/${opts.git_repo}`;
  } else if (current && current.url) {
    target = current.url;
  }
  if (!target) throw fail('update_source_required');

  return importFromURL(target, false);
}

/** 从备份恢复（备份名由 GET /api/admin/theme/backups 提供）。 */
function rollbackTheme(short, backupName) {
  return theme.restoreBackup(short, backupName);
}

module.exports = {
  parseVersion, cmpVersion, satisfies, withInstallLock, verifyCompatibility,
  installFromZip, installFromMarket, importFromURL, updateTheme, rollbackTheme,
};
