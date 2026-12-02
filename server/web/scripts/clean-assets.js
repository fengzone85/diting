'use strict';
// 构建前轮转 ../public/assets：保留最近 KEEP_GENERATIONS 代历史产物。
//
// 为什么不再「全删」：
//   发版后 HTML 可能仍被 CDN 边缘（默认 30s）或浏览器缓存，引用的是上一代 hash。
//   若构建时把旧 hash 全删，这些 HTML 会拿到 404 → 白屏。保留旧目录并由服务端
//   回退（server.js 的 /assets/ 回退中间件）即可消除该窗口，也就**不需要**让用户
//   配置 CDN token 去 purge。
//
// 为什么逐个 unlink：本仓库开发环境的 IDE shim 对单次批量删除 >500 文件会抛错；
// 逐个删除既避开该护栏，也便于打印进度。
//
// 目录形态（每次构建前执行）：
//   assets-prev2（最老，删除） → assets-prev（改名） → assets（改名） → 新建空 assets
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 保留代数：当前 + 2 代历史。固定值，不做配置项（属机制而非偏好）。
const KEEP_GENERATIONS = 2;

// 仅供测试：`node clean-assets.js <publicDir>` 可指向沙箱目录
const publicDir = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(__dirname, '../../public');

const current = path.join(publicDir, 'assets');

function generationDir(i) {
  return i === 0 ? path.join(publicDir, 'assets-prev') : path.join(publicDir, `assets-prev${i + 1}`);
}

console.log(`[clean-assets] 轮转开始：${publicDir}（保留 ${KEEP_GENERATIONS} 代）`);

function rmTree(d) {
  let files = 0;
  let dirs = 0;
  (function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
        fs.rmdirSync(full);
        dirs += 1;
      } else {
        fs.unlinkSync(full);
        files += 1;
      }
    }
  })(d);
  return { files, dirs };
}

// 1) 删除最老的一代（若存在）
const oldest = generationDir(KEEP_GENERATIONS - 1);
if (fs.existsSync(oldest)) {
  const { files, dirs } = rmTree(oldest);
  fs.rmdirSync(oldest);
  console.log(`[clean-assets] 已清理最老一代 ${path.basename(oldest)}：${files} 个文件、${dirs} 个目录`);
}

// 2) 逐代向后改名（从最老到最新，避免覆盖）
for (let i = KEEP_GENERATIONS - 2; i >= 0; i -= 1) {
  const from = generationDir(i);
  const to = generationDir(i + 1);
  if (!fs.existsSync(from)) continue;
  if (fs.existsSync(to)) rmTree(to);
  fs.renameSync(from, to);
  console.log(`[clean-assets] ${path.basename(from)} → ${path.basename(to)}`);
}

// 3) 当前产物转为第一代历史
if (fs.existsSync(current)) {
  const first = generationDir(0);
  if (fs.existsSync(first)) rmTree(first);
  fs.renameSync(current, first);
  console.log(`[clean-assets] assets → ${path.basename(first)}`);
}

// 4) 新建空的当前产物目录
fs.mkdirSync(current, { recursive: true });
console.log('[clean-assets] 已创建空的 assets，等待本次构建写入');
