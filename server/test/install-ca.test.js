'use strict';
// 安装命令自动下发本地 CA：下载地址 + SHA-256 指纹必须成对出现；
// HTTP 本机安装不注入（不走 TLS）；CA 文件缺失时不生成相关参数。
process.env.DB_PATH = `/tmp/diting-install-ca-${process.pid}.db`;

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { getAgentCa } = require('../src/agent-ca');
const { buildInstallCommands } = require('../src/routes/_shared');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'diting-ca-test-'));
const PEM = '-----BEGIN CERTIFICATE-----\nMIIBfakecertificate\n-----END CERTIFICATE-----\n';
const PEM_SHA = crypto.createHash('sha256').update(PEM).digest('hex');
const PEM_FILE = path.join(DIR, 'ca.pem');
fs.writeFileSync(PEM_FILE, PEM, { mode: 0o644 });

after(() => {
  delete process.env.AGENT_CA_FILE;
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 忽略 */ }
});

test('getAgentCa：读取 AGENT_CA_FILE 并计算指纹；缺失时返回 null', () => {
  process.env.AGENT_CA_FILE = PEM_FILE;
  assert.deepEqual(getAgentCa(), { pem: PEM, sha256: PEM_SHA });

  process.env.AGENT_CA_FILE = path.join(DIR, 'missing.pem');
  assert.equal(getAgentCa(), null);
});

test('buildInstallCommands：https 安装命令携带 CA 下载与指纹（Linux/Windows/Docker）', () => {
  process.env.AGENT_CA_FILE = PEM_FILE;
  const r = buildInstallCommands('https://h', 'agt_x', 'tok', 20, '', 0);
  assert.ok(r.native_cmd.includes(`--ca-url 'https://h/api/ca.pem'`), 'native 应带 CA 地址');
  assert.ok(r.native_cmd.includes(`--ca-sha256 '${PEM_SHA}'`), 'native 应带 CA 指纹');
  assert.ok(r.docker_cmd.includes(`'${PEM_SHA}  /tmp/diting-ca.pem'`), 'docker 应校验 CA 指纹');
  assert.ok(r.docker_cmd.includes('-e SSL_CERT_FILE=/etc/diting/ca.pem'), 'docker 应注入 SSL_CERT_FILE');
  assert.ok(r.windows_cmd.includes(`-CaUrl 'https://h/api/ca.pem'`), 'windows 应带 CA 地址');
  assert.ok(r.windows_cmd.includes(`-CaSha256 '${PEM_SHA}'`), 'windows 应带 CA 指纹');
});

test('buildInstallCommands：本机 HTTP 安装不注入 CA（无需 TLS 信任）', () => {
  process.env.AGENT_CA_FILE = PEM_FILE;
  const r = buildInstallCommands('http://127.0.0.1:8081', 'agt_x', 'tok', 20, '', 0);
  assert.ok(!r.native_cmd.includes('--ca-url'), 'http 本机安装不应带 CA 参数');
  assert.ok(!r.docker_cmd.includes('SSL_CERT_FILE'), 'http 本机安装不应挂载 CA');
  assert.ok(!r.windows_cmd.includes('-CaUrl'), 'http 本机安装不应带 CA 参数');
});

test('buildInstallCommands：无 CA 文件时不生成 CA 参数', () => {
  process.env.AGENT_CA_FILE = path.join(DIR, 'missing.pem');
  const r = buildInstallCommands('https://h', 'agt_x', 'tok', 20, '', 0);
  assert.ok(!r.native_cmd.includes('--ca-url'));
  assert.ok(!r.windows_cmd.includes('-CaUrl'));
  assert.ok(!r.docker_cmd.includes('SSL_CERT_FILE'));
});
