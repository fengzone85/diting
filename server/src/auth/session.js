'use strict';
// 签名 Session Cookie 与会话吊销（自 auth.js 机械搬移，行为零变化）。

const crypto = require('crypto');
const db = require('../db');

// ---- 签名 Session Cookie（替代前端长期持有明文 Admin Token）----
// 默认 SESSION_SECRET 随机生成（重启即失效，建议 .env 固定）。Cookie 为 HttpOnly+Secure+SameSite=Strict。
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL = Number(process.env.SESSION_TTL_MS || 12 * 3600 * 1000);
// 「记住此设备」长会话 TTL（§3.4）：仅 password 通道勾选 remember 时签发；其余一律 SESSION_TTL。
const SESSION_REMEMBER_TTL = Number(process.env.SESSION_REMEMBER_TTL_MS || 30 * 24 * 3600 * 1000);
const COOKIE_NAME = 'hm_session';

// ---- 服务端会话吊销 ----
// 纯 HMAC 会话是无状态的：已签发 Cookie 在 TTL 内无法撤销（「注销无效期」问题）。
// 这里用 admin_config 里的水位线实现吊销：水位线之前签发（iat）的会话一律无效。
// 粒度为全局（管理员自己的其他标签页也会被踢下），自托管场景下更安全、实现最简。
const SESSION_REVOKED_BEFORE = 'session_revoked_before';

// S2/F6：DB 故障时的取舍——默认 fail-open（签名有效即放行，记错误日志），
// 避免单机 SQLite 损坏把管理员永久锁死；STRICT_SESSION_DB=1 切换 fail-close。
const STRICT_SESSION_DB = process.env.STRICT_SESSION_DB === '1';

// 会话校验缓存（5s）：sessions 表虽小，但每个管理请求都要查一次；缓存把重复查询压到
// 每 sid 每 5 秒一次。吊销时必须调用 clearSessionCache 立即失效，否则被踢出的会话
// 最多还能用 5 秒。缓存条目数有上限（单管理员场景个位数，超限整表清）。
const SESSION_CACHE_TTL_MS = 5000;
const SESSION_CACHE_MAX = 1000;
const _sessionCache = new Map(); // sid → { valid: boolean, at: number }

function sessionCacheGet(sid) {
  const rec = _sessionCache.get(sid);
  if (!rec) return null;
  if (Date.now() - rec.at > SESSION_CACHE_TTL_MS) { _sessionCache.delete(sid); return null; }
  return rec;
}
function sessionCacheSet(sid, valid) {
  if (_sessionCache.size >= SESSION_CACHE_MAX) _sessionCache.clear();
  _sessionCache.set(sid, { valid: !!valid, at: Date.now() });
}
// 吊销后立即失效缓存（sid 省略 = 清空全部）。
function clearSessionCache(sid) {
  if (sid) _sessionCache.delete(sid);
  else _sessionCache.clear();
}

// 使本时刻之前签发的所有会话失效。安全状态变更（2FA 开关）与「退出所有设备」时调用。
function revokeAllSessions() {
  db.setConfig(SESSION_REVOKED_BEFORE, String(Date.now()));
  // S2/F6：同时吊销会话表记录（水位线是兜底，表状态是权威）。
  let n = 0;
  try { n = db.revokeAllSessionRows(); } catch { /* 表不存在/DB 异常时由水位线兜底 */ }
  // 缓存必须同步失效，否则被全局吊销的会话最多还能用 5 秒。
  clearSessionCache();
  return n;
}

function isRevoked(p) {
  const ts = Number(db.getConfig(SESSION_REVOKED_BEFORE) || 0);
  if (!ts) return false;
  // 旧会话无 iat 视为最早签发，一律失效（更安全；仅水位线非 0 时生效）
  return !p.iat || p.iat < ts;
}

function signSession(payload) {
  // iat：签发时间，吊销判断依赖它
  const body = Buffer.from(JSON.stringify(Object.assign({ iat: Date.now() }, payload))).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return body + '.' + sig;
}
function verifySession(cookieVal) {
  if (!cookieVal || !cookieVal.includes('.')) return null;
  const [body, sig] = cookieVal.split('.');
  let expected;
  try { expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url'); }
  catch { return null; }
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!p.exp || p.exp < Date.now()) return null;
    if (isRevoked(p)) return null;
    // S2/F6：会话表校验（单会话踢出）。旧 Cookie 无 sid → 放行至自然过期（兼容）。
    if (p.sid) {
      const cached = sessionCacheGet(p.sid);
      if (cached) {
        // 缓存命中：valid=false 表示该会话已被踢出，直接拒绝
        if (!cached.valid) return null;
      } else {
        try {
          const row = db.getSessionRow(p.sid);
          if (!row || row.revoked) { sessionCacheSet(p.sid, false); return null; }
          db.touchSession(p.sid);
          sessionCacheSet(p.sid, true);
        } catch (e) {
          if (STRICT_SESSION_DB) return null;
          console.error('[auth] session lookup failed (fail-open):', e.message);
        }
      }
    }
    return p;
  } catch { return null; }
}
function parseCookies(req) {
  const h = req.headers.cookie || '';
  const out = {};
  h.split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) {
      try { out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); }
      catch { /* 畸形 cookie 值（如 %ZZ）跳过，避免 URIError 导致 500 */ }
    }
  });
  return out;
}
function getSession(req) {
  return verifySession(parseCookies(req)[COOKIE_NAME]);
}
// Cookie 属性**唯一**构造点：登录与注销必须逐字一致，否则浏览器会视为「另一个 cookie」，
// 拒绝用注销响应覆盖登录时下发的那一个。
//
// 真实缺陷（2026-10-26 核实）：注销原先硬编码 `Secure;`，而登录在
// `ADMIN_ALLOW_HTTP=1`（http 部署，如内网直接用 http://IP:8081）下不附加 Secure
// ⇒ 点「退出登录」后浏览器只收到一个带 Secure 的空 cookie，原来那个不带 Secure 的
// 会话 cookie **原封不动留在浏览器里**，会话实际仍然有效（服务端也没被通知清 cookie）。
// 用 http 部署时这就是一个「点了退出却没退出」的安全问题。
function sessionCookieAttrs(maxAgeSec) {
  // ADMIN_ALLOW_HTTP=1（仅本地开发直连 http 时启用）下不附加 Secure，
  // 使浏览器可在 http 上下文持有登录态；生产环境不设该变量，cookie 仍强制 Secure。
  const secure = process.env.ADMIN_ALLOW_HTTP === '1' ? '' : 'Secure; ';
  return `HttpOnly; ${secure}SameSite=Strict; Path=/; Max-Age=${maxAgeSec}`;
}
function setSessionCookie(res, payload) {
  const cookie = signSession(payload);
  // r1/P0-3 不变量：Max-Age 必须与 payload.exp 同源推导，否则 remember 长会话
  // 会在浏览器侧按旧 TTL（12h）提前消失、服务端却以为还有效。
  // 无 exp 的旧调用兜底回 SESSION_TTL（避免 Max-Age=NaN）。
  const exp = Number(payload && payload.exp);
  const maxAgeSec = Number.isFinite(exp) && exp > 0
    ? Math.max(1, Math.ceil((exp - Date.now()) / 1000))
    : Math.floor(SESSION_TTL / 1000);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${cookie}; ${sessionCookieAttrs(maxAgeSec)}`);
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; ${sessionCookieAttrs(0)}`);
}

module.exports = {
  SESSION_SECRET, SESSION_TTL, SESSION_REMEMBER_TTL, COOKIE_NAME,
  clearSessionCache, revokeAllSessions, isRevoked,
  signSession, verifySession, parseCookies, getSession,
  sessionCookieAttrs, setSessionCookie, clearSessionCookie,
};
