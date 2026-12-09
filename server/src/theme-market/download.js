'use strict';
// 主题市场安全下载（自 theme-market.js 机械搬移，行为零变化）。

const http = require('node:http');
const https = require('node:https');
const crypto = require('crypto');

const notify = require('../notify');

const { parseTarget, resolveHost, pinnedLookup } = notify._internal;

const PACKAGE_MAX_BYTES = 100 * 1024 * 1024;
const CATALOG_TIMEOUT_MS = 20000;
const DOWNLOAD_TIMEOUT_MS = 60000;

function fail(code, message) {
  return Object.assign(new Error(message || code), { code });
}

// ---- 安全下载 ---------------------------------------------------------------
/**
 * GET 下载一个 URL，钉住 DNS 解析结果，禁止重定向，限制响应体大小。
 * 与 notify 的 SSRF 规则一致：ALLOW_INSECURE_WEBHOOK=1 放行 http，
 * ALLOW_PRIVATE_WEBHOOK=1 放行私网（局域网自建市场源）。
 */
async function safeDownload(urlStr, opts = {}) {
  const maxBytes = opts.maxBytes || PACKAGE_MAX_BYTES;
  const timeoutMs = opts.timeoutMs || DOWNLOAD_TIMEOUT_MS;
  // notify.parseTarget / resolveHost 的历史错误只带 message（无 code）：
  // 统一转成带 code 的失败，供 API 层映射 HTTP 状态。
  let target;
  try {
    target = parseTarget(urlStr, {
      method: 'GET',
      headers: Object.assign({ 'User-Agent': 'diting-theme-market/1.0', Accept: '*/*' }, opts.headers || {})
    });
  } catch (e) {
    throw fail((e && e.message) || 'url_invalid');
  }
  // IPv6 字面量在 URL.hostname 中带方括号，DNS 解析与 http.request 均需去掉。
  const hostname = String(target.hostname || '').replace(/^\[(.*)\]$/, '$1');
  let pinned;
  try {
    pinned = await resolveHost(hostname);
  } catch (e) {
    throw fail((e && e.message) || 'dns_failed');
  }
  const isHttps = target.protocol === 'https:';
  const mod = isHttps ? https : http;

  return new Promise((resolve, reject) => {
    const req = mod.request({
      protocol: target.protocol,
      hostname,
      port: Number(target.port),
      path: target.path,
      method: 'GET',
      headers: target.headers,
      timeout: timeoutMs,
      agent: false,
      rejectUnauthorized: target.verify_tls !== false,
      lookup: pinnedLookup(pinned.ip, pinned.family)
    }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400) {
        res.resume();
        return reject(fail('http_redirect', `redirect_not_allowed_${code}`));
      }
      if (code < 200 || code >= 300) {
        res.resume();
        return reject(fail(`http_${code}`));
      }
      const declared = Number(res.headers['content-length'] || 0);
      if (declared && declared > maxBytes) {
        res.destroy();
        return reject(fail('too_large'));
      }
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          res.destroy();
          reject(fail('too_large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', (e) => reject(e));
    });
    req.on('timeout', () => req.destroy(fail('timeout')));
    req.on('error', (e) => reject(e.code ? e : fail('download_failed', e.message)));
    req.end();
  });
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// ---- GitHub release ---------------------------------------------------------
function parseGitHubRepo(urlStr) {
  let u;
  try { u = new URL(urlStr); } catch { return null; }
  if (u.hostname !== 'github.com' && u.hostname !== 'www.github.com') return null;
  const seg = u.pathname.split('/').filter(Boolean);
  if (seg.length < 2) return null;
  const [owner, repo] = seg;
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
  return { owner, repo: repo.replace(/\.git$/, '') };
}

/**
 * 把仓库 URL 解析成可下载的 ZIP：
 * - 已是 ZIP / release asset（.zip）则原样返回；
 * - github.com/<owner>/<repo> → latest release 中第一个文件名以 .zip 结尾的 asset；
 * - 无 zip asset → 404 no_zip_asset（不盲取 assets[0]）。
 */
async function resolveDownloadUrl(urlStr) {
  if (/\.zip(\?|$)/i.test(urlStr)) return urlStr;
  const repo = parseGitHubRepo(urlStr);
  if (!repo) return urlStr;
  const api = `https://api.github.com/repos/${repo.owner}/${repo.repo}/releases/latest`;
  const buf = await safeDownload(api, {
    maxBytes: 2 * 1024 * 1024,
    timeoutMs: CATALOG_TIMEOUT_MS,
    headers: { Accept: 'application/vnd.github+json' }
  });
  let rel;
  try { rel = JSON.parse(buf.toString('utf8')); }
  catch { throw fail('github_invalid_json'); }
  const asset = (Array.isArray(rel.assets) ? rel.assets : [])
    .find((a) => a && typeof a.browser_download_url === 'string' && /\.zip(\?|$)/i.test(a.browser_download_url));
  if (!asset) throw fail('no_zip_asset');
  return asset.browser_download_url;
}

module.exports = {
  fail, safeDownload, sha256, parseGitHubRepo, resolveDownloadUrl,
  PACKAGE_MAX_BYTES, CATALOG_TIMEOUT_MS, DOWNLOAD_TIMEOUT_MS,
};
