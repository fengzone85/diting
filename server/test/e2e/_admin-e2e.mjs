// ============================================================
// 后台面板 e2e 公共引导（2026-12-09）
//
// 供 admin-notify.e2e.mjs / admin-theme.e2e.mjs 复用：
// 读取凭据 → 加载仓库外 Playwright → 登录 → 采集 JS 异常。
// Playwright 不进入项目依赖，安装方式见 admin-pages.e2e.mjs 顶部说明。
//
// 环境变量：
//   E2E_BASE_URL        服务地址（默认 https://127.0.0.1）
//   E2E_ADMIN_TOKEN     管理员 Token（缺省读 server/.env 的 ADMIN_TOKEN）
//   E2E_PLAYWRIGHT_DIR  Playwright 安装目录（可选）
//   E2E_OUT_DIR         截图输出目录（可选）
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(HERE, '..', '..');

export function readEnvFile(file) {
  try {
    const out = {};
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const i = line.indexOf('=');
      if (i > 0 && !line.trim().startsWith('#')) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    return out;
  } catch { return {}; }
}

export async function loadPlaywright(tag) {
  const dir = process.env.E2E_PLAYWRIGHT_DIR;
  try {
    if (dir) return createRequire(pathToFileURL(path.join(dir, 'noop.js')))('playwright');
    return await import('playwright');
  } catch (e) {
    console.error([
      `[${tag}] 找不到 playwright，请在仓库外安装后重试：`,
      '  mkdir -p ~/diting-e2e && cd ~/diting-e2e && npm i playwright && npx playwright install chromium',
      `  E2E_PLAYWRIGHT_DIR=~/diting-e2e npm run ${tag}`,
      `  （原始错误：${e.message}）`,
    ].join('\n'));
    process.exit(2);
  }
}

export function createChecks(tag) {
  const log = (...a) => console.log(`[${tag}]`, ...a);
  let failed = 0;
  function check(ok, label, detail = '') {
    if (!ok) failed++;
    log(`${ok ? 'OK ' : 'BAD'} ${label}${detail ? ` (${detail})` : ''}`);
  }
  function finish() {
    if (failed) {
      console.error(`\n${tag.toUpperCase()} FAIL (${failed})`);
      process.exitCode = 1;
    } else {
      console.log(`\n${tag.toUpperCase()} PASS`);
    }
  }
  return { log, check, finish };
}

/**
 * 打开后台会话：启动 Chromium → 登录 → 返回 page/browser/errs。
 * 登录使用 Token 登录（LoginView 默认 tab），与现有 e2e 脚本一致。
 */
export async function openAdminPage(tag) {
  const base = (process.env.E2E_BASE_URL || 'https://127.0.0.1').replace(/\/+$/, '');
  const token = process.env.E2E_ADMIN_TOKEN
    || readEnvFile(path.join(SERVER_DIR, '.env')).ADMIN_TOKEN
    || '';
  if (!token) {
    console.error(`[${tag}] 缺少管理员 Token：设置 E2E_ADMIN_TOKEN，或确保 server/.env 有 ADMIN_TOKEN。`);
    process.exit(2);
  }

  const { chromium } = await loadPlaywright(tag);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: 'zh-CN',
    viewport: { width: 1440, height: 900 },
  });
  const page = await ctx.newPage();

  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e));
  // 资源加载失败（含关闭页时的 aborted）属预期噪声；只把真正的 JS 异常算失败。
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console: ' + m.text());
  });

  await page.goto(base + '/login');
  await page.fill('input[type=password]', token);
  await page.click('button[type=submit]');
  await page.waitForURL('**/admin**', { timeout: 20000 });

  return { base, page, browser, errs };
}

export async function shot(page, name) {
  const dir = process.env.E2E_OUT_DIR;
  if (dir) await page.screenshot({ path: path.join(dir, name + '.png') });
}
