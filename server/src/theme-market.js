'use strict';

/**
 * S5/F10 主题市场聚合入口（2026-12-09 拆分，导出签名保持不变）。
 * 子模块：download（安全下载/GitHub release）、catalog（catalog 解析与缓存）、
 * zip（安全解压）、install（安装/导入/更新/回滚）。
 *
 * 安全边界：
 * - 下载不复用 notify 的 requestOnce（4KB/10s/仅空体），download.js 自建 safeDownload，
 *   复用 notify._internal 的 parseTarget / resolveHost / isBlockedIP 做 SSRF 防护；
 * - ZIP 按 entry 逐个解压，单文件/总量按实际字节封顶（不信任 header 声明的 size）；
 * - 拒绝路径穿越、绝对路径、符号链接条目；
 * - 安装过程串行（单飞锁），临时目录必清理。
 */

const download = require('./theme-market/download');
const catalog = require('./theme-market/catalog');
const zip = require('./theme-market/zip');
const install = require('./theme-market/install');

module.exports = {
  // 常量（测试用）
  ZIP_MAX_FILES: zip.ZIP_MAX_FILES, ZIP_MAX_FILE_BYTES: zip.ZIP_MAX_FILE_BYTES,
  ZIP_MAX_TOTAL_BYTES: zip.ZIP_MAX_TOTAL_BYTES,
  PACKAGE_MAX_BYTES: download.PACKAGE_MAX_BYTES, CATALOG_MAX_BYTES: catalog.CATALOG_MAX_BYTES,
  // 下载 / catalog
  safeDownload: download.safeDownload, sha256: download.sha256,
  fetchCatalog: catalog.fetchCatalog, listMarketThemes: catalog.listMarketThemes,
  invalidateCatalog: catalog.invalidateCatalog,
  // 安装
  installFromMarket: install.installFromMarket, installFromZip: install.installFromZip,
  importFromURL: install.importFromURL, updateTheme: install.updateTheme,
  rollbackTheme: install.rollbackTheme,
  // 解析 / 解压（测试用）
  parseCatalog: catalog.parseCatalog, extractZip: zip.extractZip,
  resolveDownloadUrl: download.resolveDownloadUrl, satisfies: install.satisfies,
  // 内部缓存（测试用）
  _cache: catalog._cache
};
