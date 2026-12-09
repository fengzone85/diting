'use strict';
// 主题 ZIP 安全解压（自 theme-market.js 机械搬移，行为零变化）。

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const AdmZip = require('adm-zip');

const { fail } = require('./download');

const ZIP_MAX_FILES = 10000;
const ZIP_MAX_FILE_BYTES = 128 * 1024 * 1024;
const ZIP_MAX_TOTAL_BYTES = 512 * 1024 * 1024;

// ---- ZIP 安全解压 -----------------------------------------------------------
function normalizeEntryName(name) {
  return String(name || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function assertSafeEntryName(name) {
  if (!name || name === '/') return false;
  if (name.includes('\0')) throw fail('zip_unsafe_path');
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) throw fail('zip_unsafe_path');
  if (name.split('/').some((seg) => seg === '..')) throw fail('zip_unsafe_path');
  return true;
}

function entryMode(entry) {
  const attr = Number(entry.header && entry.header.attr) || 0;
  return (attr >>> 16) & 0xFFFF;
}

/** 读出一个 entry 的解压数据，用 maxOutputLength 硬顶住伪造 size 的 bomb。 */
function readEntryData(entry, limit) {
  const method = Number(entry.header && entry.header.method);
  const compressed = entry.getCompressedData();
  if (method === 0) {
    if (compressed.length > limit) throw fail('theme_zip_too_large');
    return compressed;
  }
  if (method !== 8) throw fail('theme_zip_compression_unsupported');
  try {
    return zlib.inflateRawSync(compressed, { maxOutputLength: limit });
  } catch (e) {
    if (e && (e.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength/i.test(String(e.message)))) {
      throw fail('theme_zip_too_large');
    }
    throw fail('theme_zip_corrupt');
  }
}

/**
 * 校验并解压 ZIP 到 dest（调用方保证 dest 是新建临时目录）。
 * 返回 { files, bytes }。
 */
function extractZip(buf, dest) {
  let zip;
  try { zip = new AdmZip(buf); } catch { throw fail('theme_zip_invalid'); }
  let entries;
  try { entries = zip.getEntries(); } catch { throw fail('theme_zip_invalid'); }
  if (!entries.length) throw fail('theme_zip_empty');
  if (entries.length > ZIP_MAX_FILES) throw fail('theme_zip_too_many_files');

  // 第一遍：结构校验（不落盘）
  let declaredTotal = 0;
  for (const entry of entries) {
    const name = normalizeEntryName(entry.entryName);
    if (!assertSafeEntryName(name)) continue;
    const mode = entryMode(entry);
    const fileType = mode & 0xF000;
    // 0xA000 = symlink；符号链接一旦落盘，静态路由可把 /themes/<short>/x 指向任意文件。
    if (fileType === 0xA000) throw fail('theme_zip_symlink_forbidden');
    if (entry.isDirectory || name.endsWith('/')) continue;
    const size = Number(entry.header && entry.header.size) || 0;
    if (size > ZIP_MAX_FILE_BYTES) throw fail('theme_zip_too_large');
    declaredTotal += size;
    if (declaredTotal > ZIP_MAX_TOTAL_BYTES) throw fail('theme_zip_too_large');
  }

  // 第二遍：逐 entry 解压，按实际字节再封顶一次
  let actualTotal = 0;
  let files = 0;
  for (const entry of entries) {
    const name = normalizeEntryName(entry.entryName);
    if (!assertSafeEntryName(name)) continue;
    if (entry.isDirectory || name.endsWith('/')) continue;

    const fp = path.resolve(dest, name);
    if (!fp.startsWith(dest + path.sep)) throw fail('zip_unsafe_path');

    const data = readEntryData(entry, ZIP_MAX_FILE_BYTES);
    actualTotal += data.length;
    if (actualTotal > ZIP_MAX_TOTAL_BYTES) throw fail('theme_zip_too_large');

    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, data);
    files++;
  }
  if (!files) throw fail('theme_zip_empty');

  // 第三遍：复核落盘结果无符号链接（防御未来解压实现变化）
  try {
    for (const ent of fs.readdirSync(dest, { recursive: true, withFileTypes: true })) {
      if (ent.isSymbolicLink()) throw fail('theme_zip_symlink_forbidden');
    }
  } catch (e) {
    if (e && e.code === 'theme_zip_symlink_forbidden') throw e;
    // readdir recursive 在旧 Node 上不支持：忽略
  }
  return { files, bytes: actualTotal };
}

module.exports = {
  normalizeEntryName, assertSafeEntryName, entryMode, readEntryData, extractZip,
  ZIP_MAX_FILES, ZIP_MAX_FILE_BYTES, ZIP_MAX_TOTAL_BYTES,
};
