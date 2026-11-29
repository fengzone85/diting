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
