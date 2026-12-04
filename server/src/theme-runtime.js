'use strict';
// theme-runtime.js —— 主题 HTML/CSP 运行时（Batch 3A）。
//
// 从 server.js 抽出纯 HTML/CSP 变换管道与主题响应 adapter，统一三条投放分支的
// nonce 生成、CSP 设置、HTML 注入逻辑。
//
// 分层：
//   - 纯函数（本文件）：输入 HTML + 策略上下文，输出 HTML/nonce/CSP 元数据
//   - 响应 adapter（serveThemeHtml）：统一三条投放分支的 res.setHeader + res.send
//
// 不感知 Express req/res（adapter 只接收已提取的上下文），便于快照测试。

const crypto = require('node:crypto');
const fs = require('node:fs');

// ---- 纯变换函数 ----

// 为守住「admin/API 页保持严格、仅首页主题页放宽」的边界，按请求生成一次性 nonce，
// 注入到主题的 inline <script>，并仅对本次响应覆盖 CSP 头。子资源（JS/CSS/图片）
// 沿用文档策略，无需单独设头。nonce 每次请求随机生成，不可复用，不可预测。
function themeRelaxedCsp(nonce) {
  // connect-src 白名单是「社区主题实际会直连的外部只读服务」：图标（Iconify 三源）、
  // IP 地理定位（ipwho.is / ipapi.co / api.ip.sb）、汇率换算（open.er-api.com /
  // api.frankfurter.app，社区主题用来显示本币价格）。这些都是只读 GET，
  // 不引入新的数据外发面；脚本源仍限定 'self' + 一次性 nonce。
  return `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://api.iconify.design https://api.simplesvg.com https://api.unisvg.com https://ipwho.is https://ipapi.co https://api.ip.sb https://open.er-api.com https://api.frankfurter.app; font-src 'self' data:`;
}

// 把 nonce 注入主题的每一个 inline <script>（没有 src 的那些），外部模块脚本不受影响。
function injectNonce(html, nonce) {
  return html.replace(/<script(?![^>]*\bsrc=)/g, `<script nonce="${nonce}"`);
}

// 上游官方 web/public/public.go:57-79：按 cookie `language` 替换 <html lang>。
// 只接受 [A-Za-z0-9-] 且长度 2-32，避免把任意内容拼进 HTML。
function readThemeLanguageCookie(cookieHeader) {
  const raw = cookieHeader || '';
  if (!raw) return '';
  const m = /(?:^|;\s*)language=([^;]+)/.exec(raw);
  if (!m) return '';
  let v = m[1];
  try { v = decodeURIComponent(v); } catch { /* 非法编码时保留原值 */ }
  v = v.trim().replace(/_/g, '-');
  if (v.length < 2 || v.length > 32 || !/^[A-Za-z0-9-]+$/.test(v)) return '';
  return v;
}

// 上游官方主题页字面量替换（web/public/public.go:200-241 的 strings.NewReplacer）。
// 官方主题包内没有 {{...}} 变量占位符，禁止自造占位符名；/admin、/terminal 不替换。
// 管理员自定义 HTML 属受信任输入，原样注入到公开主题页（R16 信任模型）；
// 未配置（空值）时保留原 HTML，避免空标题/空描述破坏现有主题。
function applyOfficialHtmlReplacements(html, ui, reqPath, cookieHeader) {
  if (reqPath && (reqPath.startsWith('/admin') || reqPath.startsWith('/terminal'))) return html;
  let out = html;
  if (ui.site_title) out = out.replace('<title>Komari Monitor</title>', `<title>${ui.site_title}</title>`);
  if (ui.site_description) out = out.replace('A simple server monitor tool.', ui.site_description);
  if (ui.custom_head) out = out.replace('</head>', ui.custom_head + '</head>');
  if (ui.custom_body) out = out.replace('</body>', ui.custom_body + '</body>');
  const lang = readThemeLanguageCookie(cookieHeader);
  if (lang) {
    const forms = [
      ['<html lang="en">', `<html lang="${lang}">`],
      ["<html lang='en'>", `<html lang='${lang}">`],
      ['<html>', `<html lang="${lang}">`]
    ];
    for (const [from, to] of forms) {
      if (out.includes(from)) { out = out.replace(from, to); break; }
    }
  }
  return out;
}

// 第三方生态主题的构建产物普遍用根绝对路径引用资源（`/assets/index-xxx.js`、`href="/favicon.ico"`、
// `src="/admin-app/..."`），而 diting 把主题挂在 /themes/<short>/ 下。原样投放会让这些请求落到
// diting 自己的 /assets 上（404 或串到 SPA 资源）。
// 原则：**不改模板产物**（可随时用官方 zip 覆盖/升级），改由服务端在投放 index.html 时按主题目录
// 的实际一级条目重写根绝对引用——只有首段能在主题包内找到（assets/、images/、favicon.ico、admin-app/…）
// 才加 `/themes/<short>/` 前缀；主题自己的 SPA 路由链接（如 `/instance/<uuid>`）保持原样。
function rewriteRootAbsolutePaths(html, entries, urlBase) {
  return html.replace(/\b(src|href)="(\/(?!\/)[^"]*)"/g, (match, attr, url) => {
    const rest = url.slice(1);
    const seg = rest.split(/[/?#]/)[0];
    return entries.has(seg) ? `${attr}="${urlBase}${rest}"` : match;
  });
}

// 主题 HTML 适配：资源路径重写 + 官方字面量替换。纯函数，不含 fs 读取。
function adaptThemeHtmlPure(html, entries, urlBase, ui, reqPath, cookieHeader) {
  const rewritten = rewriteRootAbsolutePaths(html, entries, urlBase);
  return applyOfficialHtmlReplacements(rewritten, ui, reqPath, cookieHeader);
}

// ---- 响应 adapter ----

// 统一三条投放分支的响应逻辑：生成 nonce、设置 CSP、注入 nonce、发送 HTML。
// 只保留一处 nonce 生成 + CSP 设置 + HTML 注入。
function serveThemeHtml(res, html, needsRelaxedCsp) {
  if (needsRelaxedCsp) {
    const nonce = crypto.randomBytes(16).toString('base64');
    res.setHeader('Content-Security-Policy', themeRelaxedCsp(nonce));
    return res.send(injectNonce(html, nonce));
  }
  return res.send(html);
}

// 读取主题目录一级条目（用于资源路径重写）。封装 fs 以便测试注入。
function readThemeEntries(assetDir) {
  try { return new Set(fs.readdirSync(assetDir)); } catch { return new Set(); }
}

// 便捷封装：读取 index.html → 适配 → 响应。供 server.js 三条分支调用。
function serveThemePage(res, indexPath, assetDir, urlBase, ui, reqPath, cookieHeader, needsRelaxedCsp) {
  const entries = readThemeEntries(assetDir);
  const raw = fs.readFileSync(indexPath, 'utf8');
  const html = adaptThemeHtmlPure(raw, entries, urlBase, ui, reqPath, cookieHeader);
  return serveThemeHtml(res, html, needsRelaxedCsp);
}

module.exports = {
  themeRelaxedCsp,
  injectNonce,
  readThemeLanguageCookie,
  applyOfficialHtmlReplacements,
  rewriteRootAbsolutePaths,
  adaptThemeHtmlPure,
  serveThemeHtml,
  readThemeEntries,
  serveThemePage,
};
