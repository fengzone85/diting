'use strict';
// 通用数值/字符串收敛工具（原 validate.js 顶部，纯函数）。

const num = (v, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  if (n < min || n > max) return null;
  return n;
};
const optNum = (v, min, max) => (v === null || v === undefined) ? null : num(v, min, max);
const optInt = (v, min, max) => {
  const n = optNum(v, min, max);
  return n === null ? null : Math.floor(n);
};
const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : '');

module.exports = { num, optNum, optInt, str };
