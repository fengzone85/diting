'use strict';

process.env.DB_PATH = ':memory:';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/db');

const T = 1700000000000;

after(() => db.db.close());

test('config：保留缺失值、字符串写入、幂等写入与删除返回值', () => {
  const key = 'leaf_config_test';
  assert.equal(db.getConfig(key), null);
  assert.equal(db.setConfigIfAbsent(key, 1), true);
  assert.equal(db.setConfigIfAbsent(key, 2), false);
  assert.equal(db.getConfig(key), '1');
  db.setConfig(key, 3);
  assert.equal(db.getConfig(key), '3');
  assert.equal(db.deleteConfig(key), true);
  assert.equal(db.deleteConfig(key), false);
  assert.equal(db.getConfig(key), null);
});

test('artifacts：返回映射、去重查询、列表与删除行为不变', () => {
  const row = {
    id: 'art_leaf_test', sha256: 'a'.repeat(64), platform: 'linux-amd64',
    filename: 'agent.bin', size: 123, source_note: '', created_at: T,
  };
  assert.deepEqual(db.insertAgentArtifact(row), row);
  assert.deepEqual(db.getAgentArtifact(row.id), row);
  assert.deepEqual(db.getAgentArtifactBySha(row.sha256), row);
  assert.ok(db.listAgentArtifacts().some((item) => item.id === row.id));
  assert.equal(db.deleteAgentArtifact(row.id), true);
  assert.equal(db.deleteAgentArtifact(row.id), false);
  assert.equal(db.getAgentArtifact(row.id), null);
});

test('distributions：保留字段归一、严格过期边界与清理返回值', () => {
  const row = {
    pkg_id: 'pkg_leaf_test', platform: 'linux-amd64', source_kind: 'artifact', source_ref: '',
    sha256: '', filename: 'agent.tar.gz', size: 456, kind: 'tar.gz',
    expires_at: T + 1000, created_at: T,
  };
  assert.deepEqual(db.insertAgentDistribution(row), row);
  assert.deepEqual(db.getAgentDistribution(row.pkg_id), row);
  assert.deepEqual(db.listExpiredDistributions(T + 1000), []);
  assert.deepEqual(db.listExpiredDistributions(T + 1001), [{ filename: row.filename }]);
  assert.equal(db.pruneAgentDistributions(T + 1001), 1);
  assert.equal(db.pruneAgentDistributions(T + 1001), 0);
  assert.equal(db.getAgentDistribution(row.pkg_id), null);
});

test('themes：官方源禁用、源创建幂等、更新删除与配置读写不变', () => {
  const official = db.getThemeMarketSource('official');
  assert.ok(official);
  assert.equal(official.enabled, false);

  const created = db.createThemeMarketSource({ name: 'Leaf', url: 'https://example.test/leaf.json', enabled: false });
  const duplicate = db.createThemeMarketSource({ name: 'Ignored', url: created.url, enabled: true });
  assert.equal(duplicate.id, created.id);
  assert.equal(duplicate.name, 'Leaf');
  assert.equal(duplicate.enabled, false);

  const updated = db.updateThemeMarketSource(created.id, { name: 'Updated', enabled: true });
  assert.equal(updated.name, 'Updated');
  assert.equal(updated.enabled, true);
  assert.equal(db.updateThemeMarketSource('missing', { name: 'Nope' }), null);
  assert.ok(db.listThemeMarketSources().some((item) => item.id === created.id));

  assert.deepEqual(db.getThemeConfig('leaf'), {});
  db.setThemeConfig('leaf', { color: 'red', nested: { enabled: true } });
  assert.deepEqual(db.getThemeConfig('leaf'), { color: 'red', nested: { enabled: true } });
  db.setConfig('theme_config_broken', '{');
  assert.deepEqual(db.getThemeConfig('broken'), {});
  db.deleteConfig('theme_config_broken');
  assert.equal(db.deleteThemeConfig('leaf'), true);
  assert.equal(db.deleteThemeConfig('leaf'), false);
  assert.equal(db.deleteThemeMarketSource(created.id), true);
  assert.equal(db.getThemeMarketSource(created.id), null);
});

test('ai-reports：日报与单节点报告的写入、列表、聚合和清理不变', () => {
  const report = db.insertAiReport({
    period: 'day', risk_level: 'low', summary: 'summary', suggestion: 'suggestion',
    report_json: '{"ok":true}', prompt_version: 'v1', created_at: T,
    prompt_tokens: 10, completion_tokens: 20, total_tokens: 30, duration_ms: 40, degraded: true,
  });
  assert.equal(report.period, 'day');
  assert.equal(report.degraded, 1);
  assert.deepEqual(db.getAiReport(report.id), report);
  const listed = db.listAiReports(10, 0);
  assert.equal(listed[0].id, report.id);
  assert.equal(Object.hasOwn(listed[0], 'report_json'), false);
  assert.equal(db.countAiReports(), 1);
  assert.deepEqual(db.aiUsageDaily(T - 1), [{
    day: Math.floor(T / 86400000), reports: 1,
    prompt_tokens: 10, completion_tokens: 20, total_tokens: 30,
  }]);

  const nodeId = db.insertAiNodeReport({
    agent_id: 'agt_leaf_test', period_hours: 24, status: 'ok', risk_level: 'low',
    report_json: '{}', prompt_version: 'v1', created_at: T,
    prompt_tokens: 1, completion_tokens: 2, total_tokens: 3, duration_ms: 4,
  });
  assert.equal(typeof nodeId, 'number');
  const nodes = db.listAiNodeReports('agt_leaf_test', 10);
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].id, nodeId);
  assert.equal(Object.hasOwn(nodes[0], 'report_json'), false);

  assert.equal(db.pruneAiReports(1), 1);
  assert.equal(db.pruneAiNodeReports(1), 1);
  assert.equal(db.countAiReports(), 0);
  assert.deepEqual(db.listAiNodeReports('agt_leaf_test', 10), []);
});

test('audit：写入归一、倒序分页、计数与清理行为不变', () => {
  db.addAuditLog(T, 'admin', '127.0.0.1', 'first', 'detail', 'api');
  db.addAuditLog(T + 1, 'admin', '::1', 'second', '', '');
  db.addAuditLog(T + 2, 'reader', '10.0.0.1', 'third', null, null);

  const all = db.getAuditLogs(10, 0);
  assert.deepEqual(all.map((item) => item.action), ['third', 'second', 'first']);
  assert.equal(all[0].detail, '');
  assert.equal(all[0].via, '');
  assert.deepEqual(db.getAuditLogs(1, 1).map((item) => item.action), ['second']);
  assert.equal(db.countAudit(), 3);
  assert.equal(db.pruneAudit(1), 3);
  assert.equal(db.countAudit(), 0);
});
