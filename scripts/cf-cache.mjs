#!/usr/bin/env node
// 缓存运维工具：公开 URL 巡检 + 按 URL purge（默认 dry-run）。
//
// 只读巡检（无需凭据，直连/nginx/Caddy/其它 CDN 同样适用）：
//   node scripts/cf-cache.mjs check --base https://tz.222.blue
//   node scripts/cf-cache.mjs check --base https://tz.222.blue --json
//   node scripts/cf-cache.mjs check --base https://example.com --dynamic /admin --no-store /custom.css
//
// purge 需要 CF_API_TOKEN（Zone:Cache Purge:Edit）与 CF_ZONE_ID：
//   node scripts/cf-cache.mjs purge --base https://tz.222.blue            # 只打印将清理的 URL
//   node scripts/cf-cache.mjs purge --base https://tz.222.blue --apply    # 真正调用 API
//
// 退出码：0 通过；1 断言失败；2 参数/凭据问题；3 网络不可达（重试后仍失败）。

const DEFAULT_TIMEOUT_MS = 20000;

class NetworkError extends Error {
  constructor(message) {
    super(message);
    this.code = 3;
  }
}

function usage() {
  console.log(`用法:
  node scripts/cf-cache.mjs check --base <url> [--strict] [--json] [--timeout 20]
                                  [--dynamic <path>]... [--no-store <path>]...
  node scripts/cf-cache.mjs purge --base <url> [--apply] [--json] [--timeout 20]

check: /assets/* 是否 immutable、二次访问是否命中边缘、HTML 引用的资源是否仍存在、
       指定路径是否不被缓存（--dynamic）或带 no-store（--no-store）
       --dynamic 默认 /api/version；无 cf-cache-status 时自动跳过边缘命中断言
purge: 默认只打印将清理的 URL；--apply 才调用 CF API（需要 CF_API_TOKEN、CF_ZONE_ID）`);
}

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const opts = {
    cmd,
    base: '',
    strict: false,
    apply: false,
    json: false,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    dynamic: ['/api/version'],
    noStore: [],
  };
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === '--base') opts.base = rest[++i] || '';
    else if (a === '--strict') opts.strict = true;
    else if (a === '--apply') opts.apply = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--dynamic') opts.dynamic.push(rest[++i] || '');
    else if (a === '--no-store') opts.noStore.push(rest[++i] || '');
    else if (a === '--timeout') opts.timeoutMs = Number(rest[++i] || 0) * 1000 || DEFAULT_TIMEOUT_MS;
    else if (a === '-h' || a === '--help') opts.cmd = 'help';
    else throw Object.assign(new Error(`未知参数: ${a}`), { code: 2 });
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
  throw new NetworkError(`请求失败 ${url}: ${lastErr.message}${cause}`);
}

function h(headers, name) {
  return headers.get(name) || '';
}

function isImmutable(cc) {
  return /immutable/i.test(cc) && /max-age=31536000/i.test(cc);
}

function parseIntHeader(headers, name) {
  const v = Number.parseInt(h(headers, name), 10);
  return Number.isFinite(v) ? v : null;
}

async function cmdCheck(opts) {
  if (!opts.base) throw Object.assign(new Error('缺少 --base'), { code: 2 });
  const results = [];
  const metrics = {};
  const note = (name, ok, detail, { hard = true, kind = 'assert' } = {}) => {
    results.push({ name, ok, detail, hard, kind });
    return ok;
  };
  const info = (name, detail) => results.push({ name, ok: true, hard: false, kind: 'info', detail });

  // 1) HTML：仍为可协商缓存（max-age=0），且未被错误地长缓存
  const t0 = Date.now();
  const home = await req(`${opts.base}/`, { timeoutMs: opts.timeoutMs });
  metrics.html_ttfb_ms = Date.now() - t0;
  const homeCC = h(home.headers, 'cache-control');
  note('HTML 状态 200', home.status === 200, `status=${home.status}`);
  note('HTML 保持 max-age=0', /max-age=0/.test(homeCC), `cache-control="${homeCC}"`);
  note('HTML 未被边缘长缓存', !isImmutable(homeCC), `cache-control="${homeCC}"`);

  const html = await home.res.text();
  const asset = (html.match(/\/assets\/[A-Za-z0-9._-]+\.js/) || [])[0];
  if (!note('HTML 含 /assets 引用', Boolean(asset), asset || '未找到')) {
    return finish(results, opts, metrics);
  }

  // 2) asset 头 + 二次访问
  const t1 = Date.now();
  const a1 = await req(`${opts.base}${asset}`, { method: 'HEAD', timeoutMs: opts.timeoutMs });
  metrics.asset_ttfb_ms = Date.now() - t1;
  const a1cc = h(a1.headers, 'cache-control');
  note('asset 200', a1.status === 200, `status=${a1.status}`);
  note('asset 为 immutable', isImmutable(a1cc), `cache-control="${a1cc}"`);
  note('asset 无 Pragma/Expires', !h(a1.headers, 'pragma') && !h(a1.headers, 'expires'), 'pragma/expires 均为空');

  await new Promise((r) => setTimeout(r, 1200));
  const a2 = await req(`${opts.base}${asset}`, { method: 'HEAD', timeoutMs: opts.timeoutMs });
  const a2cf = h(a2.headers, 'cf-cache-status');
  metrics.asset_age = parseIntHeader(a2.headers, 'age');

  // CDN 识别：无 Cloudflare 缓存头 ⇒ 直连或其它反代，跳过边缘断言（不误报）
  const cdnDetected = Boolean(a2cf || h(a1.headers, 'cf-cache-status'));
  metrics.cdn = cdnDetected ? 'cloudflare' : null;
  if (cdnDetected) {
    note(
      'asset 二次访问命中边缘',
      /HIT/i.test(a2cf),
      `cf-cache-status=${a2cf || 'n/a'}（首次 ${h(a1.headers, 'cf-cache-status') || 'n/a'}，age=${metrics.asset_age ?? 'n/a'}）`,
      { hard: opts.strict },
    );
    if (!/HIT/i.test(a2cf)) {
      info('提示', '不同边缘节点首次回源会 MISS；加 --strict 可视为失败');
    }
  } else {
    info('未检测到 Cloudflare 缓存头', '直连或其它反代：跳过边缘命中断言（--strict 也不生效）');
  }

  // 3) HTML 引用的资源必须仍存在（防「缓存旧 HTML、旧 hash 已删」）
  note('HTML 引用的 asset 仍可访问', a1.status === 200, `${asset} status=${a1.status}`);

  // 4) 指定路径：不应被边缘缓存 / 应带 no-store
  for (const p of opts.dynamic.filter(Boolean)) {
    const r = await req(`${opts.base}${p.startsWith('/') ? p : `/${p}`}`, { timeoutMs: opts.timeoutMs });
    const cf = h(r.headers, 'cf-cache-status');
    note(`${p} 状态 200`, r.status === 200, `status=${r.status}`);
    if (cdnDetected) note(`${p} 未被缓存`, !/HIT/i.test(cf), `cf-cache-status=${cf || 'n/a'}`);
  }
  for (const p of opts.noStore.filter(Boolean)) {
    const r = await req(`${opts.base}${p.startsWith('/') ? p : `/${p}`}`, { timeoutMs: opts.timeoutMs });
    const cc = h(r.headers, 'cache-control');
    note(`${p} 状态 200`, r.status === 200, `status=${r.status}`);
    note(`${p} 为 no-store`, /no-store/i.test(cc), `cache-control="${cc}"`);
  }

  return finish(results, opts, metrics);
}

function finish(results, opts, metrics) {
  const failed = results.filter((r) => !r.ok && r.hard).length;
  const exitCode = failed === 0 ? 0 : 1;
  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: exitCode === 0,
          exit_code: exitCode,
          base: opts.base,
          checked_at: new Date().toISOString(),
          strict: opts.strict,
          cdn: { detected: Boolean(metrics.cdn), vendor: metrics.cdn },
          metrics,
          checks: results.map((r) => ({
            name: r.name,
            status: r.ok ? (r.kind === 'info' ? 'info' : 'ok') : r.hard ? 'fail' : 'warn',
            detail: r.detail,
          })),
        },
        null,
        2,
      ),
    );
    return exitCode;
  }
  for (const r of results) {
    const tag = r.ok ? (r.kind === 'info' ? 'INFO' : 'OK  ') : r.hard ? 'FAIL' : 'WARN';
    console.log(`[${tag}] ${r.name} — ${r.detail}`);
  }
  console.log(
    `\n结果：${results.length - failed}/${results.length} 通过${opts.strict ? '（strict）' : ''}` +
      (metrics.html_ttfb_ms !== undefined ? `｜HTML TTFB ${metrics.html_ttfb_ms} ms` : '') +
      (metrics.asset_ttfb_ms !== undefined ? `｜asset TTFB ${metrics.asset_ttfb_ms} ms` : '') +
      (metrics.asset_age !== null && metrics.asset_age !== undefined ? `｜age ${metrics.asset_age} s` : ''),
  );
  return exitCode;
}

async function cmdPurge(opts) {
  if (!opts.base) throw Object.assign(new Error('缺少 --base'), { code: 2 });
  const files = [`${opts.base}/`, `${opts.base}/index.html`];
  if (!opts.apply) {
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, dry_run: true, files }, null, 2));
      return 0;
    }
    console.log('[dry-run] 将清理以下 URL（加 --apply 才真正调用）：');
    for (const f of files) console.log(`  ${f}`);
    return 0;
  }
  const token = process.env.CF_API_TOKEN || '';
  const zone = process.env.CF_ZONE_ID || '';
  if (!token || !zone) {
    throw Object.assign(new Error('缺少 CF_API_TOKEN / CF_ZONE_ID 环境变量'), { code: 2 });
  }
  let res;
  try {
    res = await fetch(`https://api.cloudflare.com/client/v4/zones/${zone}/purge_cache`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ files }),
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
  } catch (e) {
    throw new NetworkError(`purge 请求失败：${e.message}`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) {
    const errors = (body.errors || []).map((e) => `${e.code}:${e.message}`).join('; ') || `HTTP ${res.status}`;
    console.error(`[error] purge 失败：${errors}`);
    return 1;
  }
  if (opts.json) {
    console.log(JSON.stringify({ ok: true, dry_run: false, files }, null, 2));
    return 0;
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
