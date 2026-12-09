'use strict';
// 协议白名单与 IP 白名单 / CIDR（自 auth.js 机械搬移，行为零变化）。

const db = require('../db');
// IPv6 解析为 128 位 BigInt（S4 起 ratelimit.js 也用它做 /64 归桶，故放 util.js）。
const { ip6ToBits } = require('../util');

// 协议白名单：仅允许经反向代理且原始请求为 HTTPS 时携带管理类凭证。
// 直连 :8081（无 X-Forwarded-Proto 头、或伪造为 http）一律拒绝，
// 杜绝伪造该头绕过、以及误暴露 8081 端口的情况。
// 本地开发/快速测试如需直连 http，可显式设置 ADMIN_ALLOW_HTTP=1（生产切勿设置）。
//
// 例外：安装向导的 SSH 隧道入口。请求**来自本机或内网**且**没有任何代理头**时放行——
// 公网流量必然经过 nginx，而 nginx 一定会写 X-Forwarded-Proto / X-Real-IP / X-Forwarded-For
// （见 nginx/monitor.conf.example），因此"内网来源 + 零代理头"不可能是公网直连。
// 反向可证：带 X-Forwarded-Proto: http 的请求（即 nginx 转发的明文请求）仍被拒绝。
//
// 为什么不止 127.0.0.1：Docker 部署下端口发布（127.0.0.1:PORT->PORT）经 DNAT 后，
// 容器里看到的来源是**网桥网关 172.17.0.1**，而不是 127.0.0.1。只认回环会让
// 安装器打印的 `ssh -L PORT:127.0.0.1:PORT` 隧道在 Docker 部署下必然 403（T1.9 实测）。
function isPrivateSource(addr) {
  const a = String(addr || '').replace(/^::ffff:/, '');
  if (!a) return false;
  if (a === '::1') return true;
  if (/^127\./.test(a)) return true;                    // 回环
  if (/^10\./.test(a)) return true;                     // 10/8
  if (/^192\.168\./.test(a)) return true;               // 192.168/16
  if (/^169\.254\./.test(a)) return true;               // 链路本地
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(a)) return true; // 172.16/12（含 docker 网桥）
  if (/^f[cd][0-9a-f]{2}:/i.test(a)) return true;       // IPv6 ULA fc00::/7
  return false;
}

function requireProto(req, res) {
  const proto = (req.header('X-Forwarded-Proto') || '').toLowerCase();
  if (proto === 'https' || process.env.ADMIN_ALLOW_HTTP === '1') return true;
  const h = req.headers || {};
  const viaProxy = h['x-forwarded-for'] || h['x-real-ip'] || h['forwarded'] || h['x-forwarded-proto'];
  if (!viaProxy && isPrivateSource(req.socket && req.socket.remoteAddress)) return true;
  res.status(403).json({ error: 'https required' });
  return false;
}

// IP 白名单中间件。从 DB uiSettings.admin_allow_ips 读取，支持逗号分隔 IP/CIDR，空则全放行。
// 同时支持 IPv4 和 IPv6（含 IPv4-mapped IPv6 如 ::ffff:192.168.1.1）。
function ipWhitelist(req, res, next) {
  const raw = (db.getUiSettings().admin_allow_ips || '').trim();
  if (!raw) return next();
  const entries = raw.split(',').map(s => s.trim()).filter(Boolean);
  if (entries.length === 0) return next();
  const ip = normalizeIp(req.ip || req.socket.remoteAddress || '');
  if (!ip) return res.status(403).json({ error: 'ip not allowed' });
  // 精确匹配（同时比较原始形态与归一化形态）
  for (const entry of entries) {
    if (ip === normalizeIp(entry) || ip === entry) return next();
  }
  // CIDR 匹配
  for (const entry of entries) {
    if (entry.includes('/')) {
      if (ipInCIDR(ip, entry)) return next();
    }
  }
  return res.status(403).json({ error: 'ip not allowed' });
}

// 归一化 IP：剥除 IPv4-mapped IPv6 前缀（::ffff:），小写，便于比对。
function normalizeIp(ip) {
  if (!ip) return '';
  let s = String(ip).toLowerCase().trim();
  if (s.startsWith('::ffff:')) s = s.slice(7);
  return s;
}

// CIDR 匹配：自动识别 IPv4 / IPv6，调用对应实现。
function ipInCIDR(ip, cidrEntry) {
  const parts = cidrEntry.split('/');
  if (parts.length !== 2) return false;
  const range = parts[0].toLowerCase().trim();
  const bits = parseInt(parts[1], 10);
  if (isNaN(bits) || bits < 0) return false;
  if (range.includes(':')) {
    // IPv6 CIDR
    return ip6InCIDR(ip, range, bits);
  }
  // IPv4 CIDR
  return ip4InCIDR(ip, range, bits);
}

function ip4InCIDR(ip, cidr, bits) {
  const ipN = ip4ToInt(ip);
  const cidrN = ip4ToInt(cidr);
  if (ipN === null || cidrN === null || bits > 32) return false;
  const mask = bits === 0 ? 0 : ~(2 ** (32 - bits) - 1);
  return (ipN & mask) === (cidrN & mask);
}

function ip4ToInt(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(n => isNaN(n) || n < 0 || n > 255)) return null;
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
}

// IPv6 CIDR 匹配：将地址解析为 128 位 BigInt，按前缀长度比较。
function ip6InCIDR(ip, cidr, bits) {
  if (bits > 128) return false; // BUG 1 修复：防止 bits 过大导致 BigInt >> 负数抛 RangeError
  const ipBits = ip6ToBits(ip);
  const cidrBits = ip6ToBits(cidr);
  if (ipBits === null || cidrBits === null) return false;
  if (bits === 0) return true;
  if (bits === 128) return ipBits === cidrBits;
  const shift = 128n - BigInt(bits);
  return (ipBits >> shift) === (cidrBits >> shift);
}

module.exports = {
  isPrivateSource, requireProto, ipWhitelist,
  normalizeIp, ipInCIDR, ip4InCIDR, ip4ToInt, ip6InCIDR,
};
