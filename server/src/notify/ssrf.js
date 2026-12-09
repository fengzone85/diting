'use strict';
// Webhook 出站 SSRF 防护：IP 段判定 / DNS 解析钉 IP / 单次请求（自 notify.js 机械搬移，行为零变化）。

const dns = require('node:dns');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');

const ALLOW_INSECURE = process.env.ALLOW_INSECURE_WEBHOOK === '1';
const ALLOW_PRIVATE = process.env.ALLOW_PRIVATE_WEBHOOK === '1';
const WEBHOOK_TIMEOUT_MS = 10000;

// ---- IP 段判定（SSRF 防护）--------------------------------------------------
function isBlockedIPv4(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = p;
  if (a === 0) return true;                              // 0.0.0.0/8
  if (a === 10) return true;                             // 10/8
  if (a === 127) return true;                            // loopback
  if (a === 169 && b === 254) return true;               // link-local（含云元数据）
  if (a === 172 && b >= 16 && b <= 31) return true;      // 172.16/12
  if (a === 192 && b === 168) return true;               // 192.168/16
  if (a === 100 && b >= 64 && b <= 127) return true;     // CGNAT
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 0 && c === 2) return true;      // TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true;  // benchmarking
  if (a === 198 && b === 51 && c === 100) return true;   // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true;    // TEST-NET-3
  if (a >= 224) return true;                             // multicast/reserved/broadcast
  return false;
}

function isBlockedIPv6(ip) {
  const s = String(ip).toLowerCase();
  if (s === '::' || s === '::1') return true;
  if (s.startsWith('::ffff:')) {
    const v4 = s.slice(7);
    return net.isIPv4(v4) ? isBlockedIPv4(v4) : true;
  }
  if (/^f[cd]/.test(s)) return true;        // fc00::/7 ULA
  if (/^fe[89ab]/.test(s)) return true;     // fe80::/10 link-local
  if (/^ff/.test(s)) return true;           // multicast
  if (s.startsWith('2001:db8')) return true; // documentation
  if (s.startsWith('64:ff9b:')) return true; // NAT64
  return false;
}

function isBlockedIP(ip) {
  const fam = net.isIP(ip);
  if (fam === 4) return isBlockedIPv4(ip);
  if (fam === 6) return isBlockedIPv6(ip);
  return true;
}

// 部分 DNS 会对 AAAA 查询返回 ::（或对 A 返回 0.0.0.0）这类不可路由的伪答案。
// 它们不是可用目标，也不应单独否决一个确实有公网地址的主机名。
function isUnspecifiedIP(ip) {
  return ip === '0.0.0.0' || String(ip).toLowerCase() === '::';
}

// 从 dns.lookup 的结果里选出要钉住的地址。
// - 默认（ALLOW_PRIVATE 未开）：忽略 unspecified 伪答案后，任一剩余地址受限即拒绝，
//   保留「多 A 记录混入私网」的严格策略；只剩伪答案时同样拒绝。
// - ALLOW_PRIVATE=1：放行私网，但仍优先选非 unspecified 地址（否则会连到 ::）。
function selectResolvedAddress(addrs, allowPrivate) {
  if (!addrs || !addrs.length) throw new Error('dns_empty');
  const usable = addrs.filter((a) => !isUnspecifiedIP(a.address));
  if (allowPrivate) return (usable.length ? usable : addrs)[0];
  if (!usable.length) throw new Error('blocked_target');
  if (usable.some((a) => isBlockedIP(a.address))) throw new Error('blocked_target');
  return usable[0];
}

function resolveHost(hostname) {
  return new Promise((resolve, reject) => {
    dns.lookup(hostname, { all: true, verbatim: true }, (err, addrs) => {
      if (err) return reject(new Error('dns_failed'));
      try {
        const picked = selectResolvedAddress(addrs, ALLOW_PRIVATE);
        resolve({ ip: picked.address, family: picked.family });
      } catch (e) {
        reject(e);
      }
    });
  });
}

function parseTarget(urlStr, cfg) {
  let u;
  try { u = new URL(urlStr); } catch { throw new Error('url_invalid'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('scheme_invalid');
  if (u.protocol === 'http:' && !ALLOW_INSECURE) throw new Error('insecure_scheme');
  return {
    protocol: u.protocol,
    hostname: u.hostname,
    port: u.port || (u.protocol === 'https:' ? 443 : 80),
    path: `${u.pathname || '/'}${u.search || ''}`,
    method: String(cfg.method || 'POST').toUpperCase(),
    headers: (cfg.headers && typeof cfg.headers === 'object') ? cfg.headers : {},
    verify_tls: cfg.verify_tls !== false
  };
}

// 钉 IP 的 lookup：主机名仅用于 SNI/Host，DNS 重绑定无效。
// Node 20+ 默认开启 autoSelectFamily，会以 { all: true } 调用 lookup 并期望地址数组；
// 只返回单个字符串会触发 ERR_INVALID_IP_ADDRESS（IP 字面量不触发 lookup，故测试易漏）。
function pinnedLookup(ip, family) {
  return (_host, options, cb) => {
    if (options && options.all) return cb(null, [{ address: ip, family }]);
    return cb(null, ip, family);
  };
}

function requestOnce(target, body) {
  return new Promise((resolve, reject) => {
    const isHttps = target.protocol === 'https:';
    const mod = isHttps ? https : http;
    const headers = Object.assign({ 'User-Agent': 'diting-webhook/1.0' }, target.headers);
    if (target.method === 'POST' && body !== undefined) {
      headers['Content-Length'] = Buffer.byteLength(body);
    }
    const opts = {
      protocol: target.protocol,
      hostname: target.hostname,
      port: Number(target.port),
      path: target.path,
      method: target.method,
      headers,
      timeout: WEBHOOK_TIMEOUT_MS,
      rejectUnauthorized: target.verify_tls !== false,
      agent: false, // 不复用连接，避免跨目标 keep-alive
      // 钉 IP 的 lookup：主机名仅用于 SNI/Host，DNS 重绑定无效。
      lookup: pinnedLookup(target.ip, target.family)
    };
    const req = mod.request(opts, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { if (data.length < 4096) data += chunk; });
      res.on('end', () => {
        const code = res.statusCode || 0;
        if (code >= 200 && code < 300) return resolve({ status: code, body: data });
        const e = new Error(`http_${code}`);
        e.retriable = code >= 500;
        reject(e);
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => {
      if (!e.retriable) e.retriable = true;
      reject(e);
    });
    if (target.method === 'POST' && body !== undefined) req.write(body);
    req.end();
  });
}

module.exports = {
  isBlockedIPv4, isBlockedIPv6, isBlockedIP, isUnspecifiedIP,
  selectResolvedAddress, resolveHost, parseTarget, pinnedLookup, requestOnce,
  ALLOW_INSECURE, ALLOW_PRIVATE, WEBHOOK_TIMEOUT_MS,
};
