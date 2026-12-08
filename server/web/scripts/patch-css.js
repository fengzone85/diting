// Tailwind v4 + Vite esbuild minifier 会丢 backdrop-filter 标准属性，
// 只保留 -webkit-backdrop-filter。本脚本构建后自动补回 .glass 规则。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(__dirname, '../../public/assets');

if (!fs.existsSync(assetsDir)) {
  console.warn('[patch-css] assets dir not found:', assetsDir);
  process.exit(0);
}

/**
 * 扫描所有规则块：凡是有 -webkit-backdrop-filter 但缺标准 backdrop-filter 的，
 * 按 webkit 声明的值补回标准属性（Tailwind v4 / Lightning CSS 的低级化产物
 * 会只剩 -webkit- 前缀，headless Chrome 读取时标准属性仍为外层值）。
 * 原实现只匹配 `.glass` 单选择器，导致 `.glass.stat-surface` 覆盖规则漏补。
 */
function patchAllBlocks(css) {
  return css.replace(/([^{}]+)\{([^{}]*)\}/g, (m, sel, body) => {
    if (!/webkit-backdrop-filter/i.test(body)) return m;
    if (/[^-]backdrop-filter\s*:/i.test(body)) return m;
    const webkitLine = body.match(/(-webkit-backdrop-filter\s*:[^;]+);?/);
    if (!webkitLine) return m;
    const value = webkitLine[1].replace(/-webkit-backdrop-filter\s*:\s*/, '').replace(/\s*!important\s*$/, '').trim();
    const newBody = body.replace(/(-webkit-backdrop-filter\s*:[^;]+;?)/, `backdrop-filter: ${value} !important;\n  ${webkitLine[1]};`);
    return `${sel}{${newBody}}`;
  });
}

const files = fs.readdirSync(assetsDir).filter((f) => /^index-.*\.css$/.test(f));
let patched = 0;
for (const f of files) {
  const p = path.join(assetsDir, f);
  let css = fs.readFileSync(p, 'utf8');
  const before = css;

  // 补全所有仅剩 -webkit-backdrop-filter 的规则（.glass、.stat-surface 等）
  css = patchAllBlocks(css);

  if (css !== before) {
    fs.writeFileSync(p, css);
    patched++;
    console.log(`[patch-css] patched ${f}`);
  }
}
console.log(`[patch-css] ${patched} file(s) patched`);
