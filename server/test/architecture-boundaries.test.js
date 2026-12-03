'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');
const FACADE = path.join(SRC, 'db.js');
const DOMAIN_DIR = path.join(SRC, 'db');
const MIGRATIONS_DIR = path.join(SRC, 'migrations');
const DOMAINS = new Set([
  'config', 'artifacts', 'themes', 'ai-reports', 'audit',
  'identity', 'notifications', 'settings', 'restore-queries',
  'metrics', 'agents', 'traffic-state',
]);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function requireTargets(source, file) {
  const targets = [];
  const re = /\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g;
  for (const match of source.matchAll(re)) {
    const spec = match[2];
    if (!spec.startsWith('.')) continue;
    let target = path.resolve(path.dirname(file), spec);
    if (!path.extname(target)) target += '.js';
    targets.push(target);
  }
  return targets;
}

function domainName(file) {
  if (path.dirname(file) !== DOMAIN_DIR) return null;
  const name = path.basename(file, '.js');
  return DOMAINS.has(name) ? name : null;
}

function inspectDomain(file, source) {
  const violations = [];
  for (const target of requireTargets(source, file)) {
    if (target === FACADE) violations.push('domain-facade');
    const targetDomain = domainName(target);
    if (targetDomain && targetDomain !== domainName(file)) violations.push('domain-cross');
  }
  return violations;
}

function inspectExternal(file, source) {
  return requireTargets(source, file)
    .filter((target) => domainName(target))
    .map(() => 'facade-bypass');
}

function inspectDdl(file, source) {
  if (path.dirname(file) === MIGRATIONS_DIR) return [];
  return /\bCREATE\s+(?:TABLE|INDEX)\b/i.test(source) ? ['ddl-outside-migrations'] : [];
}

test('真实源码：领域工厂不反向依赖门面、不互相引用', () => {
  for (const name of DOMAINS) {
    const file = path.join(DOMAIN_DIR, `${name}.js`);
    const source = fs.readFileSync(file, 'utf8');
    assert.deepEqual(inspectDomain(file, source), [], `${name} 领域依赖越界`);
  }
});

test('真实源码：外部模块只能经 db.js 门面访问领域存储', () => {
  const files = walk(SRC).filter((file) => file.endsWith('.js') && file !== FACADE && path.dirname(file) !== DOMAIN_DIR);
  for (const file of files) {
    assert.deepEqual(inspectExternal(file, fs.readFileSync(file, 'utf8')), [], `${path.relative(SRC, file)} 绕过门面`);
  }
});

test('真实源码：DDL 只允许出现在 migrations', () => {
  const files = walk(SRC).filter((file) => file.endsWith('.js'));
  for (const file of files) {
    assert.deepEqual(inspectDdl(file, fs.readFileSync(file, 'utf8')), [], `${path.relative(SRC, file)} 含越界 DDL`);
  }
});

test('合成样本：四类架构违例均可被检测', () => {
  const domainFile = path.join(DOMAIN_DIR, 'audit.js');
  assert.deepEqual(inspectDomain(domainFile, "require('../db');"), ['domain-facade']);
  assert.deepEqual(inspectDomain(domainFile, "require('./config');"), ['domain-cross']);
  assert.deepEqual(inspectExternal(path.join(SRC, 'api.js'), "require('./db/config');"), ['facade-bypass']);
  assert.deepEqual(inspectDdl(FACADE, "db.exec('CREATE TABLE demo (id TEXT)');"), ['ddl-outside-migrations']);
  assert.deepEqual(inspectDdl(path.join(MIGRATIONS_DIR, '999-demo.js'), 'CREATE TABLE demo (id TEXT);'), []);
});

// ---- Q2-5：协议层禁直连 heavy-db / heavy-queries / metrics-merge ----
// 扫描 routes/**/*.js（含 _shared.js）、compat*.js、v1.js 及其本地辅助传递依赖，
// 禁止直连或转手 heavy-db/heavy-queries/metrics-merge；遇到 db.js/MetricsQuery 等
// 稳定门面即停止向下追踪，允许 Worker/存储实现层内部引用。

const PROTOCOL_ENTRY = [
  path.join(SRC, 'compat.js'),
  path.join(SRC, 'compat-rpc.js'),
  path.join(SRC, 'v1.js'),
];
const FORBIDDEN_MODULES = new Set([
  path.join(SRC, 'heavy-db.js'),
  path.join(SRC, 'heavy-queries.js'),
  path.join(SRC, 'metrics-merge.js'),
]);
const STABLE_FACADES = new Set([
  path.join(SRC, 'db.js'),
  path.join(SRC, 'metrics-query.js'),
  path.join(SRC, 'metrics-policy.js'),
]);

function collectProtocolFiles() {
  const files = new Set(PROTOCOL_ENTRY);
  const routesDir = path.join(SRC, 'routes');
  for (const f of walk(routesDir)) {
    if (f.endsWith('.js')) files.add(f);
  }
  // 传递依赖：从入口出发，沿 require 链追踪本地辅助模块，在稳定门面处停止
  const queue = [...files];
  while (queue.length > 0) {
    const file = queue.pop();
    if (!fs.existsSync(file)) continue;
    const source = fs.readFileSync(file, 'utf8');
    for (const target of requireTargets(source, file)) {
      if (STABLE_FACADES.has(target)) continue; // 稳定门面，停止追踪
      if (FORBIDDEN_MODULES.has(target)) continue; // 违例由扫描报告，不递归
      if (!files.has(target)) {
        files.add(target);
        queue.push(target);
      }
    }
  }
  return files;
}

test('Q2-5：协议层不直连 heavy-db / heavy-queries / metrics-merge', () => {
  const files = collectProtocolFiles();
  for (const file of files) {
    if (FORBIDDEN_MODULES.has(file)) continue;
    const source = fs.readFileSync(file, 'utf8');
    for (const target of requireTargets(source, file)) {
      if (FORBIDDEN_MODULES.has(target)) {
        assert.fail(`${path.relative(SRC, file)} 直连 ${path.basename(target)}（协议层应走 MetricsQuery）`);
      }
    }
  }
});

test('Q2-5 合成样本：协议层直连 heavy-db 可被检测', () => {
  const fake = path.join(SRC, 'routes', '_fake.js');
  const violations = [];
  const source = "require('../heavy-db');";
  for (const target of requireTargets(source, fake)) {
    if (FORBIDDEN_MODULES.has(target)) violations.push(path.basename(target));
  }
  assert.deepEqual(violations, ['heavy-db.js']);
});
