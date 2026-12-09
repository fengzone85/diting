'use strict';
// 一次性下载 token 与过期清理（自 distribution.js 机械搬移，行为零变化）。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../db');
const { SESSION_SECRET } = require('../auth');
const { PKG_DIR } = require('./store');

// 从 SESSION_SECRET 派生专用 key（方案 D.3 修正：ADMIN_TOKEN 库中只有哈希、明文不可得，
// 不能用作 HMAC 密钥）。SESSION_SECRET 未配置时 auth.js 会随机生成 ⇒ 进程重启后旧链接失效。
const TOKEN_KEY = crypto.createHmac('sha256', SESSION_SECRET).update('diting-agent-distribution-v1').digest();

function signToken(pkgId, expiresAt) {
  return crypto.createHmac('sha256', TOKEN_KEY).update(`${pkgId}:${expiresAt}`).digest('hex');
}

function verifyToken(pkgId, expiresAt, token) {
  const expect = Buffer.from(signToken(pkgId, expiresAt), 'hex');
  let given;
  try { given = Buffer.from(String(token || ''), 'hex'); } catch { return false; }
  if (given.length !== expect.length || given.length === 0) return false;
  return crypto.timingSafeEqual(expect, given);
}

// 已用过的包（一次性）：pkg_id → 该包的过期时间戳。进程内 Map，重启即清空（链接随之失效）。
// 注意存的是**过期时间**而不是「用掉的时间」：判定重放时先看标记是否存在，
// 若包已过期则连同标记一起清理（此时链接本来就该失效）。
const usedPackages = new Map();

function isPackageUsed(pkgId) {
  const expiresAt = usedPackages.get(String(pkgId));
  if (expiresAt === undefined) return false;
  if (expiresAt < Date.now()) { usedPackages.delete(String(pkgId)); return false; }
  return true;
}

function consumePackage(pkgId, expiresAt) {
  usedPackages.set(String(pkgId), Number(expiresAt) || Date.now());
}

// 清理过期包：库行 + 磁盘文件 + 已用标记。
// 顺序约束（F-3）：先取文件名 → 删文件 → 最后清库行。若先清行，
// listExpiredDistributions 会查空，孤儿文件就永久残留。
function pruneExpired() {
  const now = Date.now();
  const fileCutoff = now - 24 * 3600 * 1000;
  try {
    // 只取 filename（不再 SELECT *）；路径守卫保留在文件系统职责一侧。
    for (const r of db.listExpiredDistributions(fileCutoff)) {
      const full = path.join(PKG_DIR, r.filename);
      if (path.dirname(path.resolve(full)) === path.resolve(PKG_DIR)) {
        try { fs.unlinkSync(full); } catch { /* 忽略 */ }
      }
    }
  } catch { /* 忽略 */ }
  // 清行用 now（不带 24h 宽限），与取文件 cutoff 不合并，保持原口径。
  try { db.pruneAgentDistributions(now); } catch { /* 忽略 */ }
  for (const [k, v] of usedPackages) if (v < now) usedPackages.delete(k);
}

module.exports = {
  signToken, verifyToken, isPackageUsed, consumePackage, pruneExpired,
  _usedPackages: usedPackages,
};
