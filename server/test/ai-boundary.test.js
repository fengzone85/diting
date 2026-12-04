'use strict';
// ai-boundary.test.js —— AI Provider 接口契约与纯渲染测试（Batch 4 A4-5）。
//
// A4-5：接口契约与纯渲染测试（新增覆盖，不冒称既有回归）。
// 记录实施前缺失覆盖：Provider 接口签名、parseAnalysis 容错、report-renderer 纯函数。

const { test } = require('node:test');
const assert = require('node:assert/strict');

// ---- A4-1：Provider 接口契约 ----

test('A4-1：provider 导出 complete（非 analyze），不导出 summary 依赖', () => {
  const provider = require('../src/ai/provider');
  assert.strictEqual(typeof provider.complete, 'function', '应导出 complete');
  assert.strictEqual(provider.analyze, undefined, '不应导出 analyze（已收窄）');
  assert.strictEqual(typeof provider.checkBaseUrl, 'function', '应保留 checkBaseUrl（SSRF）');
  assert.strictEqual(typeof provider.resolveApiKey, 'function', '应保留 resolveApiKey');
  assert.ok(provider.AiError, '应保留 AiError');
});

test('A4-1：provider 不 import prompt.js', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../src/ai/provider.js'), 'utf8');
  assert.ok(!src.includes("require('./prompt')"), 'Provider 不应依赖 prompt 模块');
  assert.ok(!src.includes('SYSTEM_PROMPT'), 'Provider 不应引用 SYSTEM_PROMPT');
  assert.ok(!src.includes('buildUserMessage'), 'Provider 不应引用 buildUserMessage');
});

test('A4-1：complete 缺 apiKey/model 时抛 AiError', async () => {
  const { complete, AiError } = require('../src/ai/provider');
  await assert.rejects(
    () => complete({ systemPrompt: 's', userMessage: 'u' }),
    (e) => e instanceof AiError && /API Key/.test(e.message),
    '缺 apiKey 应抛 AiError'
  );
  await assert.rejects(
    () => complete({ systemPrompt: 's', userMessage: 'u', apiKey: 'k' }),
    (e) => e instanceof AiError && /模型名称/.test(e.message),
    '缺 model 应抛 AiError'
  );
});

// ---- A4-2：parseAnalysis 容错 ----

test('A4-2：parseAnalysis 从 analysis-parser 导出，provider re-export', () => {
  const parser = require('../src/ai/analysis-parser');
  const provider = require('../src/ai/provider');
  assert.strictEqual(typeof parser.parseAnalysis, 'function', 'analysis-parser 应导出 parseAnalysis');
  assert.strictEqual(provider.parseAnalysis, parser.parseAnalysis, 'provider 应 re-export 同一函数');
});

test('A4-2：parseAnalysis 容错解析', () => {
  const { parseAnalysis } = require('../src/ai/analysis-parser');
  // 标准 JSON
  assert.deepStrictEqual(parseAnalysis('{"risk_level":"low"}'), { risk_level: 'low' });
  // markdown 围栏
  assert.deepStrictEqual(parseAnalysis('```json\n{"a":1}\n```'), { a: 1 });
  // 前后废话
  assert.deepStrictEqual(parseAnalysis('Here is the result: {"b":2} done'), { b: 2 });
  // 无效 JSON
  assert.strictEqual(parseAnalysis('not json'), null);
  // 空输入
  assert.strictEqual(parseAnalysis(''), null);
  assert.strictEqual(parseAnalysis(null), null);
});

// ---- A4-3：纯报告渲染 ----

test('A4-3：report-renderer 导出纯函数，不依赖 DB/Provider', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../src/ai/report-renderer.js'), 'utf8');
  assert.ok(!src.includes("require('../db')"), '渲染不应依赖 DB');
  assert.ok(!src.includes("require('./provider')"), '渲染不应依赖 Provider');
  assert.ok(!src.includes("require('../alerts')"), '渲染不应依赖通知投递');

  const renderer = require('../src/ai/report-renderer');
  assert.strictEqual(typeof renderer.renderStatsText, 'function');
  assert.strictEqual(typeof renderer.renderFullText, 'function');
  assert.strictEqual(typeof renderer.renderDegradedText, 'function');
  assert.strictEqual(typeof renderer.renderExpireSection, 'function');
  assert.strictEqual(typeof renderer.renderDiskLine, 'function');
});

test('A4-3：renderStatsText 纯函数输出', () => {
  const { renderStatsText } = require('../src/ai/report-renderer');
  const summary = {
    agent_count: 2, online_count: 2, offline_count: 0, period: '24h',
    agents: [
      { name: 'node-a', online: true, cpu: { avg: 80, max: 95, over_threshold_minutes: 10 } },
      { name: 'node-b', online: true },
    ]
  };
  const text = renderStatsText(summary, 'zh-CN');
  assert.ok(text.includes('节点总数：2'), '应包含节点总数');
  assert.ok(text.includes('node-a'), '应包含异常节点名');
  assert.ok(!text.includes('node-b'), '正常节点不应列出');
});

test('A4-3：renderFullText 包含 AI 分析段', () => {
  const { renderFullText } = require('../src/ai/report-renderer');
  const summary = { agent_count: 1, online_count: 1, offline_count: 0, period: '24h', agents: [] };
  const analysis = { risk_level: 'low', summary: 'All good', highlights: [] };
  const text = renderFullText(summary, analysis, 'zh-CN');
  assert.ok(text.includes('All good'), '应包含 AI 总结');
  assert.ok(text.includes('low'), '应包含风险级别');
});

test('A4-3：renderDegradedText 包含降级说明', () => {
  const { renderDegradedText } = require('../src/ai/report-renderer');
  const summary = { agent_count: 1, online_count: 1, offline_count: 0, period: '24h', agents: [] };
  const text = renderDegradedText(summary, 'timeout', 'zh-CN');
  assert.ok(text.includes('timeout'), '应包含失败原因');
  assert.ok(text.includes('降级'), '应包含降级说明');
});

// ---- A4-6：SSRF 行为不回归（接口重构后） ----

test('A4-6：checkBaseUrl 仍拒绝云元数据地址', async () => {
  const { checkBaseUrl } = require('../src/ai/provider');
  await assert.rejects(
    () => checkBaseUrl('http://169.254.169.254/latest/meta-data/'),
    /禁止|危险|blocked|metadata|元数据/i,
    '应拒绝 IMDS 地址'
  );
});

test('A4-6：isDangerousIP 仍拒绝 link-local', () => {
  const { _internal } = require('../src/ai/provider');
  assert.ok(_internal.isDangerousIP('169.254.169.254'), '应拒绝 link-local');
  assert.ok(!_internal.isDangerousIP('127.0.0.1'), 'localhost 应放行（管理员配置的 RFC1918/localhost 有意允许）');
  assert.ok(!_internal.isDangerousIP('10.0.0.1'), 'RFC1918 应放行');
});
