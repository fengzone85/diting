'use strict';
// 分发包 artifact 存储（自 distribution.js 机械搬移，行为零变化）。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../db');
const { sha256 } = require('../theme-market');

// ---- 目录与上限 ----
// 与 DB 同级（Docker 下随卷持久），沿用 theme.js 的 THEMES_DIR 先例。
const ARTIFACT_DIR = process.env.AGENT_ARTIFACT_DIR
  ? path.resolve(process.env.AGENT_ARTIFACT_DIR)
  : path.join(path.dirname(db.DB_PATH), 'agent-artifacts');
const PKG_DIR = process.env.AGENT_DISTRIBUTION_DIR
  ? path.resolve(process.env.AGENT_DISTRIBUTION_DIR)
  : path.join(path.dirname(db.DB_PATH), 'agent-distributions');

// 受控端平台白名单（方案 D.3）。darwin 只允许作为 artifact 的平台标注，
// 分发目标仍限 linux / windows（方案 D.3 的 target 口径）。
const PLATFORMS = ['linux-amd64', 'linux-arm64', 'windows-amd64', 'darwin-amd64', 'darwin-arm64'];
const TARGET_OS = ['linux', 'windows'];
const TARGET_ARCH = ['amd64', 'arm64'];

// 单个 artifact 上限 100MB（方案 D.6）；分发包 = 二进制 + 脚本 + manifest，留 20% 余量。
const ARTIFACT_MAX_BYTES = 100 * 1024 * 1024;

function ensureDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 目录不可写时由调用方报错 */ }
}

// windows 平台的二进制带 .exe，其余不带扩展名（Linux 二进制不需要）。
function extOf(platform) {
  return String(platform).startsWith('windows-') ? '.exe' : '.bin';
}
function binaryNameOf(platform) {
  return String(platform).startsWith('windows-') ? 'diting-agent.exe' : 'diting-agent';
}

// ============================================================
// artifact（自定义二进制）上传 / 列表 / 删除
// ============================================================

/**
 * 保存一份自定义受控端二进制。
 * 返回 { ok, artifact, deduped } 或 { ok:false, code, error }。
 */
function saveArtifact({ buf, platform, sourceNote }) {
  if (!PLATFORMS.includes(String(platform || ''))) {
    return { ok: false, code: 400, error: 'invalid_platform', platforms: PLATFORMS };
  }
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return { ok: false, code: 400, error: 'empty_body' };
  }
  if (buf.length > ARTIFACT_MAX_BYTES) {
    return { ok: false, code: 413, error: 'too_large', max_bytes: ARTIFACT_MAX_BYTES };
  }
  const sha = sha256(buf);
  const filename = sha + extOf(platform);
  // 内容寻址：同内容天然去重（sha256 唯一约束）。
  const existing = db.getAgentArtifactBySha(sha);
  if (existing) return { ok: true, artifact: existing, deduped: true };

  ensureDir(ARTIFACT_DIR);
  const full = path.join(ARTIFACT_DIR, filename);
  // 原子落盘：同目录临时文件 + rename（rename 同文件系统内原子）。
  const tmp = `${full}.upload-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmp, buf, { mode: 0o600 });
    fs.renameSync(tmp, full);
    try { fs.chmodSync(full, 0o600); } catch { /* 某些文件系统不支持 chmod */ }
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* 忽略 */ }
    return { ok: false, code: 500, error: 'artifact_write_failed' };
  }
  const id = 'art_' + crypto.randomBytes(6).toString('hex');
  const artifact = db.insertAgentArtifact({
    id,
    sha256: sha,
    platform: String(platform),
    filename,
    size: buf.length,
    source_note: String(sourceNote || '').slice(0, 200),
    created_at: Date.now()
  });
  return { ok: true, artifact, deduped: false };
}

const listArtifacts = () => db.listAgentArtifacts();

/** 删除 artifact（库行 + 磁盘文件）。 */
function deleteArtifact(id) {
  const a = db.getAgentArtifact(id);
  if (!a) return { ok: false, code: 404, error: 'not found' };
  const full = path.join(ARTIFACT_DIR, a.filename);
  // 二次确认目录（文件名虽由服务端生成，仍做一次边界检查）。
  if (path.dirname(path.resolve(full)) === path.resolve(ARTIFACT_DIR)) {
    try { fs.unlinkSync(full); } catch { /* 文件可能已不在 */ }
  }
  db.deleteAgentArtifact(id);
  return { ok: true, id: a.id };
}

module.exports = {
  ARTIFACT_DIR, PKG_DIR, PLATFORMS, TARGET_OS, TARGET_ARCH, ARTIFACT_MAX_BYTES,
  ensureDir, extOf, binaryNameOf,
  saveArtifact, listArtifacts, deleteArtifact,
};
