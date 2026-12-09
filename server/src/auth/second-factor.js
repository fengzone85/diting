'use strict';
// 统一第二因子（自 auth.js 机械搬移，行为零变化）。

const db = require('../db');
const { recoveryCodeHash } = require('../password');
const { verifyTotpOnce } = require('./totp');
const { auditLog } = require('./audit');

// 统一第二因子（§3.3）：TOTP 优先（防重放），未命中按恢复码格式试消费（消费即删行）。
// 返回 'totp' | 'recovery' | false。恢复码是一次性因子——调用方必须对 'recovery'
// 强制短会话、拒绝 remember 长会话（r1/P0-5），否则一次泄露＝30 天免 2FA。
function verifySecondFactor(code, req) {
  if (!code || typeof code !== 'string') return false;
  const trimmed = code.trim();
  const secret = db.get2FASecret();
  if (secret && /^\d{6}$/.test(trimmed) && verifyTotpOnce(secret, trimmed)) return 'totp';
  const hash = recoveryCodeHash(trimmed);
  if (hash && db.consumeRecoveryCode(hash)) {
    try { auditLog(req || {}, 'recovery_code_used', ''); } catch { /* 审计失败不影响认证 */ }
    return 'recovery';
  }
  return false;
}

module.exports = { verifySecondFactor };
