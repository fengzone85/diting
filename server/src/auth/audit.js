'use strict';
// 审计日志与操作者标识（自 auth.js 机械搬移，行为零变化）。

const db = require('../db');
const { getSession } = require('./session');
const { resolveRole } = require('./roles');

// ---- 审计日志：记录管理员写操作 ----
// 操作者标识（与审计 admin 列同款格式）。F8.6 的恢复请求要把它写进请求文件，
// 由宿主脚本在恢复完成后回写审计 —— 否则「谁发起了恢复」会随旧库一起消失。
function actorLabel(req) {
  const sess = getSession(req);
  const r = resolveRole(req);
  // r1/P0-4：会话标签带登录通道（admin(password)/admin(token)）；旧会话无 via 保持 admin(session)。
  let who = 'unknown';
  if (sess?.role === 'admin') {
    const via = sess.via === 'password' ? 'password' : (sess.via === 'token' ? 'token' : 'session');
    who = `admin(${via})`;
  } else if (r?.via === 'token') {
    who = 'admin(token)';
  }
  const ip = String(req.ip || req.socket?.remoteAddress || '');
  return ip ? `${who} ${ip}` : who;
}

// 从 req 提取操作者身份和 IP 并落库。
function auditLog(req, action, detail) {
  try {
    const r = resolveRole(req);
    const via = r?.via || '';
    const ip = String(req.ip || req.socket?.remoteAddress || '');
    db.addAuditLog(Date.now(), actorLabel(req), ip, action, detail, via);
  } catch { /* 审计失败不影响主流程 */ }
}

module.exports = { actorLabel, auditLog };
