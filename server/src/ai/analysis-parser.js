'use strict';
// analysis-parser.js —— 模型输出解析（A4-2）。
//
// 从 provider.js 移出：解析容错是应用层职责，Provider 只负责原始补全请求。
// 模型输出常带 markdown 围栏 / 前后废话，需容错解析。

function parseAnalysis(text) {
  if (!text) return null;
  let t = String(text).trim();
  // 去掉可能的 ```json ... ``` 围栏（即便要求了不输出，模型偶尔还是会加）
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  // 截取首个 { 到末尾 }（容错模型在 JSON 前后加了废话）
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) t = t.slice(start, end + 1);
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

module.exports = { parseAnalysis };
