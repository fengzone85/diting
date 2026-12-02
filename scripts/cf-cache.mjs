#!/usr/bin/env node
// CF 缓存运维工具：公开 URL 巡检 + 按 URL purge（默认 dry-run）。
//
// 只读部分无需凭据：
//   node scripts/cf-cache.mjs check --base https://tz.222.blue
//
// purge 需要 CF_API_TOKEN（Zone:Cache Purge:Edit）与 CF_ZONE_ID：
//   node scripts/cf-cache.mjs purge --base https://tz.222.blue            # 只打印将清理的 URL
//   node scripts/cf-cache.mjs purge --base https://tz.222.blue --apply    # 真正调用 API
//
// 退出码：0 通过；1 硬断言失败；2 参数/凭据问题。

const DEFAULT_TIMEOUT_MS = 20000;

function usage() {
  console.log(`用法:
  node scripts/cf-cache.mjs check --base <https://域名> [--strict] [--timeout 20]
  node scripts/cf-cache.mjs purge --base <https://域名> [--apply] [--timeout 20]

check: 校验 /assets/* 为 immutable 且二次命中、HTML 引用的资源仍存在、/api/version 仍 DYNAMIC
purge: 默认只打印将清理的 URL；--apply 才调用 CF API（需要 CF_API_TOKEN、CF_ZONE_ID）`);
}

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const opts = { cmd, base: '', strict: false, apply: false, timeoutMs: DEFAULT_TIMEOUT_MS };
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === '--base') opts.base = rest[++i] || '';
    else if (a === '--strict') opts.strict = true;
    else if (a === '--apply') opts.apply = true;
    else if (a === '--timeout') opts.timeoutMs = Number(rest[++i] || 0) * 1000 || DEFAULT_TIMEOUT_MS;
    else if (a === '-h' || a === '--help') opts.cmd = 'help';
    else throw new Error(`未知参数: ${a}`);
  }
  if (opts.base) opts.base = opts.base.replace(/\/+$/, '');
  return opts;
}

async function req(url, { method = 'GET', timeoutMs } = {}) {
  // 跨境链路偶发 connect timeout，重试两次再判失败
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, { method, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
      return { status: res.status, headers: res.headers, res };
    } catch (e) {
      lastErr = e;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  const cause = lastErr && lastErr.cause ? `（${lastErr.cause.code || lastErr.cause.message}）` : '';
  throw new Error(`请求失败 ${url}: ${lastErr.message}${cause}`);
}

function h(headers, name) {
  return headers.get(name) || '';
}

function isImmutable(cc) {
  return /immutable/i.test(cc) && /max-age=31536000/i.test(cc);
}

async function cmdCheck(opts) {
  if (!opts.base) throw Object.assign(new Error('缺少 --base'), { code: 2 });
  const results = [];
  const note = (name, ok, detail, hard = true) => {
    results.push({ name, ok, detail, hard });
  };

  // 1) HTML 仍为可协商缓存（max-age=0），且未被错误地长缓存
  const home = await req(`${opts.base}/`, { timeoutMs: opts.timeoutMs });
  const homeCC = h(home.headers, 'cache-control');
  note('HTML 状态 200', home.status === 200, `status=${home.status}`);
  note('HTML 保持 max-age=0', /max-age=0/.test(homeCC), `cache-control="${homeCC}"`);
  note('HTML 未被边缘长缓存', !isImmutable(homeCC), `cache-control="${homeCC}"`);

  const html = await home.res.text();
  const asset = (html.match(/\/assets\/[A-Za-z0-9._-]+\.js/) || [])[0];
  note('HTML 含 /assets 引用', Boolean(asset), asset || '未找到');
  if (!asset) {
    return finish(results, opts);
  }

  // 2) asset 头与二次命中
  const a1 = await req(`${opts.base}${asset}`, { method: 'HEAD', timeoutMs: opts.timeoutMs });
  const a1cc = h(a1.headers, 'cache-control');
  const a1cf = h(a1.headers, 'cf-cache-status') || 'n/a';
  note('asset 200', a1.status === 200, `status=${a1.status}`);
  note('asset 为 immutable', isImmutable(a1cc), `cache-control="${a1cc}"`);
  note('asset 无 Pragma/Expires', !h(a1.headers, 'pragma') && !h(a1.headers, 'expires'), 'pragma/expires 均为空');

  await new Promise((r) => setTimeout(r, 1200));
  const a2 = await req(`${opts.base}${asset}`, { method: 'HEAD', timeoutMs: opts.timeoutMs });
  const a2cf = h(a2.headers, 'cf-cache-status') || 'n/a';
  const hit = /HIT/i.test(a2cf);
  note('asset 二次访问命中边缘', hit, `cf-cache-status=${a2cf}（首次 ${a1cf}）`, opts.strict);
  if (!hit) {
    results.push({ name: '提示', ok: true, hard: false, detail: '不同边缘节点首次回源会 MISS，加 --strict 可视为失败' });
  }

  // 3) HTML 引用的资源必须仍存在（防「缓存了旧 HTML、旧 hash 已删」）
  note('HTML 引用的 asset 仍可访问', a1.status === 200, `${asset} status=${a1.status}`);

  // 4) API 不应被缓存
  const api = await req(`${opts.base}/api/version`, { timeoutMs: opts.timeoutMs });
  const apiCF = h(api.headers, 'cf-cache-status') || 'n/a';
  note('/api/version 200', api.status === 200, `status=${api.status}`);
  note('/api/version 未命中缓存', !/HIT/i.test(apiCF), `cf-cache-status=${apiCF}`);

  return finish(results, opts);
}

function finish(results, opts) {
  let failed = 0;
  for (const r of results) {
    const tag = r.ok ? 'OK  ' : r.hard ? 'FAIL' : 'WARN';
    if (!r.ok && r.hard) failed += 1;
    console.log(`[${tag}] ${r.name} — ${r.detail}`);
  }
  console.log(`\n结果：${results.length - failed}/${results.length} 通过${opts.strict ? '（strict）' : ''}`);
  return failed === 0 ? 0 : 1;
}

async function cmdPurge(opts) {
  if (!opts.base) throw Object.assign(new Error('缺少 --base'), { code: 2 });
  const files = [`${opts.base}/`, `${opts.base}/index.html`];
  if (!opts.apply) {
    console.log('[dry-run] 将清理以下 URL（加 --apply 才真正调用）：');
    for (const f of files) console.log(`  ${f}`);
    return 0;
  }
  const token = process.env.CF_API_TOKEN || '';
  const zone = process.env.CF_ZONE_ID || '';
  if (!token || !zone) {
    throw Object.assign(new Error('缺少 CF_API_TOKEN / CF_ZONE_ID 环境变量'), { code: 2 });
  }
  const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${zone}/purge_cache`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ files }),
    signal: AbortSignal.timeout(opts.timeoutMs),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) {
    const errors = (body.errors || []).map((e) => `${e.code}:${e.message}`).join('; ') || `HTTP ${res.status}`;
    console.error(`[error] purge 失败：${errors}`);
    return 1;
  }
  console.log(`[ok] 已提交 purge：${files.join(', ')}`);
  return 0;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`[error] ${e.message}`);
    usage();
    return 2;
  }
  if (!opts.cmd || opts.cmd === 'help') {
    usage();
    return opts.cmd === 'help' ? 0 : 2;
  }
  try {
    if (opts.cmd === 'check') return await cmdCheck(opts);
    if (opts.cmd === 'purge') return await cmdPurge(opts);
    console.error(`[error] 未知子命令: ${opts.cmd}`);
    usage();
    return 2;
  } catch (e) {
    console.error(`[error] ${e.message}`);
    return e.code || 1;
  }
}

process.exitCode = await main();
