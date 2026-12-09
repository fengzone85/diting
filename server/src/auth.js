'use strict';
// 鉴权聚合入口（2026-12-09 拆分，导出签名保持不变）。
// 子模块分层：session/totp/ip/shared 为底层，roles 依赖前三者，
// audit 依赖 session+roles，second-factor 依赖 totp+audit，agent 依赖 shared。
const { safeEqual } = require('./auth/shared');
const session = require('./auth/session');
const totp = require('./auth/totp');
const ip = require('./auth/ip');
const roles = require('./auth/roles');
const audit = require('./auth/audit');
const secondFactor = require('./auth/second-factor');
const { agentAuth } = require('./auth/agent');
const { verifyAdminToken } = require('./token-policy');

module.exports = {
  agentAuth, adminAuth: roles.adminAuth, adminOrReadonly: roles.adminOrReadonly,
  adminOnly: roles.adminOnly, requireAdmin: roles.requireAdmin,
  ipWhitelist: ip.ipWhitelist, requireProto: ip.requireProto,
  resolveRole: roles.resolveRole, agentScope: roles.agentScope, inAgentScope: roles.inAgentScope,
  safeEqual, signSession: session.signSession, verifySession: session.verifySession,
  getSession: session.getSession, verifyAdminToken,
  setSessionCookie: session.setSessionCookie, clearSessionCookie: session.clearSessionCookie,
  COOKIE_NAME: session.COOKIE_NAME, SESSION_TTL: session.SESSION_TTL,
  SESSION_REMEMBER_TTL: session.SESSION_REMEMBER_TTL, SESSION_SECRET: session.SESSION_SECRET,
  revokeAllSessions: session.revokeAllSessions, verifyTotpHeader: totp.verifyTotpHeader,
  auditLog: audit.auditLog, actorLabel: audit.actorLabel,
  clearSessionCache: session.clearSessionCache,
  verifyTotpOnce: totp.verifyTotpOnce, totpGuard: totp.totpGuard,
  recordTotpFailure: totp.recordTotpFailure, clearTotpFailures: totp.clearTotpFailures,
  verifySecondFactor: secondFactor.verifySecondFactor,
};
