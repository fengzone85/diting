'use strict';
// ============================================================
// D 阶段：一键批量分发聚合入口（2026-12-09 拆分，导出签名保持不变）。
// 子模块：store（artifact 存储）、token（一次性下载签名/清理）、
// scripts（update.sh/ps1/README 模板）、package（tar.gz/zip 与 createPackage）。
//
// 方案：dev-docs/AGENT_DISTRIBUTION_PLAN_2026-10-21.md §3（D.1–D.6）
//
// 红线（沿用方案 §0.2，本模块逐条落地）：
//   1. 不新增 agent 出站目标：agent 仍只上报服务端一个地址；
//   2. 不解析 agent 上报响应（单向上报模型不变）；
//   3. 不扩 agent 权限：替换二进制由**管理员以 root 在节点上执行脚本**完成，
//      与既有 `diting.sh --update-agent` 是同一个模型，不是新机制；
//   4. 不建立服务端→agent 指令通道：服务端只生成文本/文件，不主动推送；
//   5. 不破坏 agent 身份：分发脚本**只替换二进制**，绝不写
//      /etc/diting/agent.env（Linux）或 run_scheduled.bat（Windows）
//      ⇒ AGENT_ID/AGENT_TOKEN/PROBE_TARGETS/MONTH_ROTATE 原样保留；
//   6. 不引重量级依赖：tar.gz 用 node:zlib 手写最小 tar 容器，zip 复用既有 adm-zip。
//
// 安全要点：
//   - artifact 文件名由服务端按内容哈希生成（<sha256>.bin|.exe），**不含任何用户输入**；
//   - 生成脚本时所有动态值走白名单 + 引号转义（sha256/文件名/pkg_id 均为受控字面量）；
//   - 下载链接用一次性 HMAC 签名 token（默认 30 分钟过期、用后即焚），
//     **绝不把 X-Admin-Token 放进 URL**（URL 会进 shell 历史与 access log）；
//   - sha256 校验必须在替换二进制**之前**，失败路径必须回滚。
// ============================================================
const path = require('path');
const db = require('./db');
const store = require('./distribution/store');
const token = require('./distribution/token');
const scripts = require('./distribution/scripts');
const pkg = require('./distribution/package');

/**
 * 校验并消费一次性下载 token。
 * 返回 { ok:true, pkg, path } 或 { ok:false, code, error }。
 */
function authorizeDownload(pkgId, tokenStr) {
  const p = db.getAgentDistribution(pkgId);
  if (!p) return { ok: false, code: 404, error: 'not_found' };
  if (p.expires_at < Date.now()) return { ok: false, code: 410, error: 'expired' };
  if (token.isPackageUsed(p.pkg_id)) return { ok: false, code: 410, error: 'token_used' };
  if (!token.verifyToken(p.pkg_id, p.expires_at, tokenStr)) return { ok: false, code: 403, error: 'invalid_token' };
  const full = path.join(store.PKG_DIR, p.filename);
  // 二次确认目录（文件名由服务端生成，仍做边界检查）。
  if (path.dirname(path.resolve(full)) !== path.resolve(store.PKG_DIR)) {
    return { ok: false, code: 404, error: 'not_found' };
  }
  token.consumePackage(p.pkg_id, p.expires_at);
  return { ok: true, pkg: p, path: full };
}

module.exports = {
  ARTIFACT_DIR: store.ARTIFACT_DIR, PKG_DIR: store.PKG_DIR,
  PLATFORMS: store.PLATFORMS, TARGET_OS: store.TARGET_OS, TARGET_ARCH: store.TARGET_ARCH,
  ARTIFACT_MAX_BYTES: store.ARTIFACT_MAX_BYTES,
  DEFAULT_TTL_MIN: pkg.DEFAULT_TTL_MIN, MAX_TTL_MIN: pkg.MAX_TTL_MIN,
  saveArtifact: store.saveArtifact, listArtifacts: store.listArtifacts, deleteArtifact: store.deleteArtifact,
  createPackage: pkg.createPackage, authorizeDownload,
  pruneExpired: token.pruneExpired,
  signToken: token.signToken, verifyToken: token.verifyToken,
  isPackageUsed: token.isPackageUsed, consumePackage: token.consumePackage,
  buildTarGz: pkg.buildTarGz, buildZip: pkg.buildZip,
  renderUpdateSh: scripts.renderUpdateSh, renderUpdatePs1: scripts.renderUpdatePs1,
  binaryNameOf: store.binaryNameOf, extOf: store.extOf,
};
