'use strict';
// 角色解析与鉴权中间件（自 auth.js 机械搬移，行为零变化）。

const db = require('../db');
// Admin Token 唯一来源：环境变量 ADMIN_TOKEN（.env / Docker / K8s Secret）。
// 废弃 DB / 文件兜底，避免多源不同步导致 Token 架空或残留泄露。
// 强度判定（占位符 / <16 位视为不可用）收敛在 ./token-policy，此处仅再导出。
const { verifyAdminToken } = require('../token-policy');
const { getSession } = require('./session');
const { totpGuard, recordTotpFailure, verifyTotpHeader } = require('./totp');
const { requireProto } = require('./ip');
const { safeEqual } = require('./shared');

// 解析请求角色。返回 {role, totp, via, token?} 或 null。
// 优先级：签名 Session Cookie > X-API-Token > X-Admin-Token > X-Readonly-Token。
//
// S2/F5 认证分流（安全边界）：API Token 只认 X-API-Token 头，绝不接受
// Authorization: Bearer —— 后者是 Agent 上报专用通道（agentAuth，X-Agent-ID+Bearer）。
// 从协议层杜绝「同一 Bearer 到底是 Admin 还是 Agent」的歧义：
// Agent Token 泄露无法用于管理路由，反之亦然。
function resolveRole(req) {
  const sess = getSession(req);
  // r1/P0-4：cookie 会话透传登录通道（payload.via: 'password'|'token'，旧 cookie 无 via 回落 'cookie'），
  // 供审计 via 列记上真实通道；历史会话仍标 cookie，不追溯。
  if (sess && sess.role === 'admin') return { role: 'admin', totp: !!sess.totp, via: sess.via || 'cookie' };
  const apiTok = req.header('X-API-Token');
  if (apiTok) {
    const rec = db.findApiTokenByHash(db.hashToken(apiTok));
    if (rec && !rec.revoked && (!rec.expires_at || rec.expires_at > Date.now())) {
      db.touchApiToken(rec.id, req.ip);
      return {
        role: rec.scope === 'admin' ? 'admin' : 'readonly',
        totp: false,
        via: 'api_token',
        token: { id: rec.id, name: rec.name, scope: rec.scope, agentIds: rec.agent_ids }
      };
    }
    // 未命中静默落入后续分支（不额外报错，避免 Token 枚举信号）。
  }
  const at = req.header('X-Admin-Token');
  // P0：Token 只存哈希，校验改为「明文 → sha256 → 与库中哈希恒时比较」。
  if (at && verifyAdminToken(at)) return { role: 'admin', totp: false, via: 'token' };
  const rt = req.header('X-Readonly-Token');
  const roTok = process.env.READONLY_TOKEN;
  if (rt && roTok && safeEqual(rt, roTok)) return { role: 'readonly', totp: false, via: 'token' };
  return null;
}

// S2/F5：可选节点白名单中间件。挂在鉴权中间件之后、具体 handler 之前。
// agent_ids 为空数组 = 不限制；非空时由 handler 用 inAgentScope(req, id) 判定。
function agentScope(req, res, next) {
  const tok = req.auth && req.auth.token;
  if (tok && Array.isArray(tok.agentIds) && tok.agentIds.length > 0) {
    req.agentScope = new Set(tok.agentIds.map(String));
  }
  next();
}

function inAgentScope(req, id) {
  if (!req.agentScope) return true;
  return req.agentScope.has(String(id));
}

function adminAuth(req, res, next) {
  const r = resolveRole(req);
  if (!r || r.role !== 'admin') return res.status(401).json({ error: 'unauthorized' });
  if (!requireProto(req, res)) return;
  req.role = r.role;
  req.auth = r;
  next();
}

// 读接口：admin 或 readonly 均可访问（查看数据）。不强制 2FA，兼容 Grafana / 只读 Token / /metrics 拉取。
function adminOrReadonly(req, res, next) {
  const r = resolveRole(req);
  if (!r) return res.status(401).json({ error: 'unauthorized' });
  if (!requireProto(req, res)) return;
  req.role = r.role;
  req.auth = r;
  next();
}

// 写接口：仅 admin 可访问；若已启用 2FA，则要求 TOTP 已验证（cookie 内含 totp 标志）或本次提供 X-TOTP 头。
// 静态 Admin Token 单独调用写接口将被拒绝（need_totp），真正保护危险写操作。
function adminOnly(req, res, next) {
  const r = resolveRole(req);
  if (!r) return res.status(401).json({ error: 'unauthorized' });
  if (r.role !== 'admin') return res.status(403).json({ error: 'admin required' });
  if (db.is2FAEnabled()) {
    // 失败节流（L-2）：锁定期内直接 429，避免在线枚举 TOTP。
    if (!totpGuard(req)) {
      return res.status(429).json({ error: 'too many totp failures', need_totp: true });
    }
    const ok = r.totp || verifyTotpHeader(req);
    if (!ok) {
      recordTotpFailure(req);
      return res.status(401).json({ error: 'totp required', need_totp: true });
    }
  }
  if (!requireProto(req, res)) return;
  req.role = r.role;
  req.auth = r;
  next();
}

// 仅 admin（不强制 2FA），供 2FA 管理端点使用；这些端点自身会校验 TOTP code，避免被静态 Token 绕过。
function requireAdmin(req, res, next) {
  const r = resolveRole(req);
  if (!r) return res.status(401).json({ error: 'unauthorized' });
  if (r.role !== 'admin') return res.status(403).json({ error: 'admin required' });
  if (!requireProto(req, res)) return;
  req.role = r.role;
  req.auth = r;
  next();
}

module.exports = {
  resolveRole, agentScope, inAgentScope,
  adminAuth, adminOrReadonly, adminOnly, requireAdmin,
};
