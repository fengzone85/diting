'use strict';
// 管理员自定义 CSS 清洗（原 validate.js 中段，纯函数）。
// 威胁模型（见安全审计 M-1）：admin 角色可写入 custom_css，需防止
//   - @import / @font-face 外链、字体指纹追踪
//   - url() 加载远程资源 / 数据外泄
//   - expression() / javascript: 等历史 XSS 向量
//   - behavior / -moz-binding 等危险属性
// 做法：先剥离外链与脚本向量，再逐条声明校验属性名，丢弃非法/危险项。

const CSS_MAX = 20000;
const CSS_DANGEROUS_PROP = /^(|-moz-)?(behavior|binding)$/i;
function sanitizeCss(input) {
  if (typeof input !== 'string') return '';
  let css = input.slice(0, CSS_MAX);
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');          // 注释
  css = css.replace(/@import\b[^;]*;?/gi, '');          // @import 外链
  css = css.replace(/@charset\b[^;]*;?/gi, '');         // @charset
  css = css.replace(/@namespace\b[^;]*;?/gi, '');       // @namespace
  css = css.replace(/@font-face\s*\{[^}]*\}/gi, '');    // @font-face 块（字体指纹）
  css = css.replace(/url\(\s*[^)]*\)/gi, '');           // 所有 url(...) 外链/数据
  css = css.replace(/expression\s*\(/gi, '');           // IE expression 向量
  return sanitizeCssBlocks(css, 0).slice(0, CSS_MAX);
}

// SEC-08/G2：递归括号匹配清洗。@media/@keyframes/@supports 等嵌套 at-rule 的内层
// 声明必须走与普通规则同一套逐条校验——旧版按 '}' 切块并对 @ 块整体放行，致
// javascript:/data: 值与 behavior/binding 属性在 @media 内绕过。零新依赖；
// 引号感知防 content:"}" 误配括号，深度上限防病态嵌套栈溢出。
const CSS_NESTED_ATRULE = /^@(?:media|supports|container|layer|(?:-webkit-|-moz-)?keyframes)\b/i;
const CSS_MAX_DEPTH = 10;

function sanitizeCssDecls(text) {
  return text.split(';')
    .map(s => s.trim()).filter(Boolean)
    .map((decl) => {
      const c = decl.indexOf(':');
      if (c < 0) return null;
      const prop = decl.slice(0, c).trim().toLowerCase();
      const value = decl.slice(c + 1).trim();
      if (!/^-?[a-z][a-z0-9-]*$/.test(prop)) return null;   // 非法属性名
      if (CSS_DANGEROUS_PROP.test(prop)) return null;       // 危险属性
      if (/javascript:|vbscript:|data:\s*(?!image\/)/i.test(value)) return null; // 危险值
      return decl;
    }).filter(Boolean)
    .join(';');
}

function sanitizeCssBlocks(css, depth) {
  if (depth > CSS_MAX_DEPTH) return '';
  const out = [];
  const n = css.length;
  let i = 0;
  while (i < n) {
    while (i < n && /\s/.test(css[i])) i++;
    if (i >= n) break;
    let j = i;
    while (j < n && css[j] !== '{' && css[j] !== ';') j++;
    if (j >= n) break;                          // 游离片段（无块）：丢弃
    if (css[j] === ';') { i = j + 1; continue; } // 游离语句：丢弃
    const selector = css.slice(i, j).trim();
    let k = j + 1, d = 1, quote = null;         // 匹配平衡闭括号（跳过引号串内花括号）
    while (k < n && d > 0) {
      const ch = css[k];
      if (quote) {
        if (ch === '\\') { k += 2; continue; }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '{') {
        d++;
      } else if (ch === '}') {
        d--; if (d === 0) break;
      }
      k++;
    }
    const inner = css.slice(j + 1, k);
    i = k + 1;
    if (!selector) continue;
    if (CSS_NESTED_ATRULE.test(selector)) {
      const innerClean = sanitizeCssBlocks(inner, depth + 1);
      if (innerClean) out.push(`${selector}{${innerClean}}`);
    } else {
      const decls = sanitizeCssDecls(inner);
      if (decls) out.push(`${selector}{${decls}}`);
    }
  }
  return out.join(' ');
}

module.exports = { sanitizeCss };
