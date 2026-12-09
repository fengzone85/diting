'use strict';
// 分发包生成：tar.gz/zip 容器与 createPackage（自 distribution.js 机械搬移，行为零变化）。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const AdmZip = require('adm-zip');
const db = require('../db');
const { safeDownload, sha256 } = require('../theme-market');
// 官方来源复用签名中继的取件逻辑（验签 + 架构校验已在其中），不另写 GitHub 客户端。
const relay = require('../agent-relay');
const {
  ARTIFACT_DIR, PKG_DIR, TARGET_OS, TARGET_ARCH, ARTIFACT_MAX_BYTES,
  ensureDir, binaryNameOf, saveArtifact,
} = require('./store');
const { renderUpdateSh, renderUpdatePs1, renderReadme } = require('./scripts');

// 分发包 = 二进制 + 脚本 + manifest，留 20% 余量。
const PKG_MAX_BYTES = Math.floor(ARTIFACT_MAX_BYTES * 1.2);
// 一次性下载链接有效期：默认 30 分钟（方案 D.3），上限 24 小时。
const DEFAULT_TTL_MIN = 30;
const MAX_TTL_MIN = 1440;

const SHA256_RE = /^[0-9a-f]{64}$/;

// ============================================================
// tar.gz（手写最小 ustar 容器 + zlib）——零新增依赖
// ============================================================

function tarHeader(name, size, mtimeSec, mode) {
  const h = Buffer.alloc(512);
  h.write(String(name).slice(0, 100), 0, 100, 'utf8');
  h.write((mode & 0o7777).toString(8).padStart(7, '0'), 100, 8, 'utf8');
  h.write('0000000', 108, 8, 'utf8');   // uid
  h.write('0000000', 116, 8, 'utf8');   // gid
  // 注意：八进制转换必须作用在 **number** 上。
  // 写成 String(size).toString(8) 会被字符串的 toString 忽略参数 ⇒ 落盘十进制 ⇒
  // GNU tar 解析 size/mtime 失败（"归档包含 … 而需要数字值 time_t"）。
  h.write(Number(size).toString(8).padStart(11, '0'), 124, 12, 'utf8');
  h.write(Number(Math.floor(mtimeSec)).toString(8).padStart(11, '0'), 136, 12, 'utf8');
  h.write('        ', 148, 8, 'utf8');  // checksum 占位（空格）
  h.write('0', 156, 1, 'utf8');         // typeflag = 普通文件
  h.write('ustar\0', 257, 6, 'utf8');
  h.write('00', 263, 2, 'utf8');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'utf8');
  return h;
}

function buildTarGz(entries, mtimeSec) {
  const chunks = [];
  for (const e of entries) {
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data), 'utf8');
    chunks.push(tarHeader(e.name, data.length, mtimeSec, e.mode || 0o644));
    chunks.push(data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) chunks.push(Buffer.alloc(pad));
  }
  chunks.push(Buffer.alloc(1024)); // 两个空块 = 归档结束标记
  return zlib.gzipSync(Buffer.concat(chunks), { level: 9 });
}

function buildZip(entries) {
  const zip = new AdmZip();
  for (const e of entries) {
    zip.addFile(e.name, Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data), 'utf8'));
  }
  return zip.toBuffer();
}

// ============================================================
// 官方来源（official）：从官方 Release 取受控端二进制
// ============================================================
//
// 为什么复用 agent-relay 而不是自己写 GitHub 客户端：
//   relay.prepare() 已经做完「解 tag → 下载资产 → **ed25519 验签** → **架构校验(fail closed)**
//   → 落盘缓存」这一整套，其中验签与架构校验是安全逻辑，重复实现只会出现两套口径。
//
// 额外一道交叉校验：
//   官方 release 里同时有 <asset>.sha256 资产（CI 生成）。把它与**本地计算**的 sha256 比对，
//   两者必须一致 —— 防御 CDN 内容损坏 / 资产被替换 / 中间人改写。
//   若官方 sha256 资产取不到（老 release 没有），则退化为「只信验签」，并在 manifest 里标记
//   verified=false；此时管理员可用 source.release_sha256 额外指定期望值做人工把关。
//
async function fetchOfficialBinary(os, arch) {
  const key = `${os}/${arch}`;
  if (!relay.ASSETS[key]) {
    return { ok: false, code: 400, error: 'official_platform_unsupported', supported: Object.keys(relay.ASSETS) };
  }
  let bin, tag;
  try {
    const out = await relay.prepare(key, false);
    bin = out.buf;
    tag = out.tag;
  } catch (e) {
    return {
      ok: false,
      code: e.status || 502,
      error: e.code || 'official_fetch_failed',
      message: String((e && e.message) || e),
      hint: '官方 Release 不可达或资产缺失；可改用 source.kind=release_url 或先上传 artifact'
    };
  }
  const local = sha256(bin);
  let officialSha;
  try {
    const out = await relay.prepare(key, true);
    officialSha = out.buf.toString('utf8').trim().split(/\s+/)[0].toLowerCase();
  } catch {
    officialSha = ''; // 老 release 可能没有 .sha256 资产
  }
  if (officialSha) {
    if (!/^[0-9a-f]{64}$/.test(officialSha)) {
      return { ok: false, code: 502, error: 'official_sha_malformed' };
    }
    if (officialSha !== local) {
      return { ok: false, code: 502, error: 'official_sha_mismatch', got: local, want: officialSha };
    }
  }
  return { ok: true, buf: bin, sha256: local, tag, verified: !!officialSha };
}

// ============================================================
// 分发包生成
// ============================================================

/**
 * 生成分发包。
 * opts: { agentIds, target:{os,arch}, source:{kind,artifact_id?,release_url?,release_sha256?}, expiresInMinutes }
 * 返回 { ok, pkg } 或 { ok:false, code, error }。
 */
async function createPackage(opts = {}) {
  const agentIds = Array.isArray(opts.agentIds) ? opts.agentIds.map(String).slice(0, 200) : [];
  const os = String((opts.target && opts.target.os) || '');
  const arch = String((opts.target && opts.target.arch) || '');
  if (!TARGET_OS.includes(os)) return { ok: false, code: 400, error: 'invalid_target_os' };
  if (!TARGET_ARCH.includes(arch)) return { ok: false, code: 400, error: 'invalid_target_arch' };
  const platform = `${os}-${arch}`;

  const source = opts.source || {};
  const kind = String(source.kind || '');
  let binary;      // Buffer：包内二进制
  let binarySha;     // 二进制 sha256
  let sourceRef;     // 库中记录的来源标识（artifact_id 或 官方 tag#artifact_id）
  let sourceNote;
  let officialVerified = false;

  if (kind === 'artifact') {
    const art = db.getAgentArtifact(source.artifact_id);
    if (!art) return { ok: false, code: 404, error: 'artifact_not_found' };
    if (art.platform !== platform) {
      return { ok: false, code: 400, error: 'artifact_platform_mismatch', artifact_platform: art.platform };
    }
    const full = path.join(ARTIFACT_DIR, art.filename);
    try { binary = fs.readFileSync(full); } catch { return { ok: false, code: 404, error: 'artifact_file_missing' }; }
    binarySha = art.sha256;
    sourceRef = art.id;
    sourceNote = art.source_note || '';
  } else if (kind === 'release_url') {
    const url = String(source.release_url || '');
    const want = String(source.release_sha256 || '').toLowerCase();
    if (!/^https?:\/\//i.test(url)) return { ok: false, code: 400, error: 'invalid_release_url' };
    if (!SHA256_RE.test(want)) return { ok: false, code: 400, error: 'invalid_release_sha256' };
    let buf;
    try {
      // 复用主题市场的安全下载（钉 IP / 私网拦截 / 禁 3xx / 体积与超时上限）。
      buf = await safeDownload(url, { maxBytes: ARTIFACT_MAX_BYTES });
    } catch (e) {
      return { ok: false, code: 400, error: 'release_download_failed', message: String(e && e.message || e) };
    }
    const got = sha256(buf);
    if (got !== want) return { ok: false, code: 400, error: 'release_sha256_mismatch', got };
    // 校验通过后转存为 artifact（content-addressed）⇒ 分发包与 artifact 同源。
    const saved = saveArtifact({ buf, platform, sourceNote: `release_url ${new URL(url).host}` });
    if (!saved.ok) return { ok: false, code: saved.code || 500, error: saved.error };
    binary = buf;
    binarySha = got;
    sourceRef = saved.artifact.id;
    sourceNote = saved.artifact.source_note || '';
  } else if (kind === 'official') {
    const r = await fetchOfficialBinary(os, arch);
    if (!r.ok) {
      return { ok: false, code: r.code || 502, error: r.error, supported: r.supported, message: r.message, hint: r.hint };
    }
    // 管理员若额外指定了期望 sha，则必须与官方资产一致（人工把关的二次保险）
    const want = String(source.release_sha256 || '').toLowerCase();
    if (want && want !== r.sha256) {
      return { ok: false, code: 400, error: 'release_sha256_mismatch', got: r.sha256 };
    }
    binary = r.buf;
    binarySha = r.sha256;
    sourceNote = `official ${r.tag || ''}${r.verified ? ' (sha256 已交叉校验)' : ' (仅验签)'}`;
    officialVerified = !!r.verified;
    // 官方资产同样转存为 artifact ⇒ 分发包与 artifact 同源，内容寻址天然去重
    const saved = saveArtifact({ buf: binary, platform, sourceNote });
    if (!saved.ok) return { ok: false, code: saved.code || 500, error: saved.error };
    sourceRef = `${r.tag || ''}#${saved.artifact.id}`;
  } else {
    return { ok: false, code: 400, error: 'unsupported_source', supported: ['artifact', 'release_url', 'official'] };
  }

  const ttlMin = Math.max(1, Math.min(MAX_TTL_MIN, Number(opts.expiresInMinutes) || DEFAULT_TTL_MIN));
  const now = Date.now();
  const expiresAt = now + ttlMin * 60 * 1000;
  const pkgId = 'pkg_' + crypto.randomBytes(8).toString('hex');
  const binName = binaryNameOf(platform);
  const generatedAt = new Date(now).toISOString().replace(/\.\d+Z$/, 'Z');

  const manifest = {
    pkg_id: pkgId,
    generated_at: generatedAt,
    expires_at: new Date(expiresAt).toISOString().replace(/\.\d+Z$/, 'Z'),
    source: { kind, ref: sourceRef, note: sourceNote, sha256_cross_checked: officialVerified },
    target: { os, arch, platform },
    binary: { name: binName, sha256: binarySha },
    agent_ids: agentIds,
    notice: '本包只含替换受控端二进制所需的最小内容，不含任何身份凭据；节点身份仍保留在本机。'
  };

  const shaFile = `${binarySha}  ${binName}\n`;
  const entries = [
    { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) + '\n' },
    { name: 'README.txt', data: renderReadme(manifest, ttlMin) },
    { name: `${binName}.sha256`, data: shaFile },
    { name: binName, data: binary }
  ];
  if (os === 'windows') {
    entries.push({
      name: 'update.ps1',
      data: renderUpdatePs1({ pkgId, platform, generatedAt, agentId: agentIds[0] || '' })
    });
  } else {
    entries.push({
      name: 'update.sh',
      data: renderUpdateSh({ pkgId, platform, generatedAt }),
      // 脚本必须带可执行位：README 里的用法是 `sudo sh ./update.sh`（双保险：不依赖可执行位）。
      // 真机验证发现漏掉 0755 会直接报「权限不够」。
      mode: 0o755
    });
  }

  const kindName = os === 'windows' ? 'zip' : 'tar.gz';
  const payload = kindName === 'zip'
    ? buildZip(entries)
    : buildTarGz(entries, Math.floor(now / 1000));
  if (payload.length > PKG_MAX_BYTES) {
    return { ok: false, code: 413, error: 'package_too_large' };
  }

  ensureDir(PKG_DIR);
  const filename = `${pkgId}.${kindName}`;
  const full = path.join(PKG_DIR, filename);
  try {
    fs.writeFileSync(full, payload, { mode: 0o600 });
    fs.chmodSync(full, 0o600);
  } catch {
    return { ok: false, code: 500, error: 'package_write_failed' };
  }
  db.insertAgentDistribution({
    pkg_id: pkgId,
    platform,
    source_kind: kind,
    source_ref: sourceRef,
    sha256: binarySha,
    filename,
    size: payload.length,
    kind: kindName,
    expires_at: expiresAt,
    created_at: now
  });
  return {
    ok: true,
    pkg: {
      pkg_id: pkgId,
      kind: kindName,
      platform,
      size: payload.length,
      sha256: binarySha,
      expires_at: expiresAt,
      manifest,
      filename
    }
  };
}

module.exports = {
  buildTarGz, buildZip, fetchOfficialBinary, createPackage,
  PKG_MAX_BYTES, DEFAULT_TTL_MIN, MAX_TTL_MIN, SHA256_RE,
};
