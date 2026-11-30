'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

let tempDir;

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'diting-env-file-'));
});

afterEach(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function runNode(args, options = {}) {
  const env = { ...process.env };
  delete env.PROBE_DITING_ENV;
  delete env.DITING_ENV_FILE;
  return spawnSync(process.execPath, args, {
    cwd: tempDir,
    env: { ...env, ...options.env },
    encoding: 'utf8',
    timeout: 20000,
  });
}

function readValue(args, options) {
  const result = runNode([...args, '-e', 'process.stdout.write(process.env.PROBE_DITING_ENV || "")'], options);
  assert.strictEqual(result.status, 0, result.stderr);
  return result.stdout;
}

test('--env-file 读取指定文件，且已有环境变量优先', () => {
  const envFile = path.join(tempDir, 'custom.env');
  fs.writeFileSync(envFile, 'PROBE_DITING_ENV=from-file\n');

  assert.strictEqual(readValue([`--env-file=${envFile}`]), 'from-file');
  assert.strictEqual(readValue([`--env-file=${envFile}`], { env: { PROBE_DITING_ENV: 'from-process' } }), 'from-process');
});

test('--env-file-if-exists 在缺文件时继续启动并给出明确警告', () => {
  const missing = path.join(tempDir, 'missing.env');
  const result = runNode([`--env-file-if-exists=${missing}`, '-e', 'process.stdout.write("continued")']);

  assert.strictEqual(result.status, 0, result.stderr);
  assert.strictEqual(result.stdout, 'continued');
  assert.match(result.stderr, /not found\. Continuing without it\./);
});

test('--env-file-if-exists 默认读取工作区 .env', () => {
  fs.writeFileSync(path.join(tempDir, '.env'), 'PROBE_DITING_ENV=from-default-dotenv\n');
  assert.strictEqual(readValue(['--env-file-if-exists=.env']), 'from-default-dotenv');
});

test('复杂值按 Node 策略解析，畸形引号不阻断后续赋值', () => {
  const valid = path.join(tempDir, 'valid.env');
  fs.writeFileSync(valid, '# comment\nPROBE_DITING_ENV="value=with=equals" # trailing comment\n');
  assert.strictEqual(readValue([`--env-file=${valid}`]), 'value=with=equals');

  const lenient = path.join(tempDir, 'lenient.env');
  fs.writeFileSync(lenient, 'BAD="unterminated\nPROBE_DITING_ENV=after-malformed-quote\n');
  assert.strictEqual(readValue([`--env-file=${lenient}`]), 'after-malformed-quote');
});

test('无等号的非法行不触发语法拒绝，已解析值保留', () => {
  const envFile = path.join(tempDir, 'invalid-line.env');
  fs.writeFileSync(envFile, 'PROBE_DITING_ENV=before-invalid-line\nTHIS IS NOT AN ASSIGNMENT\n');
  assert.strictEqual(readValue([`--env-file=${envFile}`]), 'before-invalid-line');
});

test('显式 --env-file 指向不可读路径时拒绝启动', () => {
  const result = runNode([`--env-file=${tempDir}`, '-e', 'process.stdout.write("must-not-start")']);
  assert.notStrictEqual(result.status, 0);
  assert.strictEqual(result.stdout, '');
  assert.match(result.stderr, /EISDIR|illegal operation on a directory|invalid format/i);
});

test('require server 不再隐式读取工作区 .env', () => {
  fs.writeFileSync(path.join(tempDir, '.env'), 'PROBE_DITING_ENV=must-not-load\n');
  const serverPath = path.resolve(__dirname, '../server.js');
  const script = `
    const { server } = require(${JSON.stringify(serverPath)});
    server.closeAllConnections?.();
    server.close(() => process.stdout.write('\\n__RESULT__' + (process.env.PROBE_DITING_ENV || 'not-loaded')));
  `;
  const result = runNode(['-e', script], {
    env: {
      PORT: '0',
      DB_PATH: ':memory:',
      ADMIN_ALLOW_HTTP: '1',
      SESSION_SECRET: 'env-file-test-secret',
      SMTP_USER: '',
      SMTP_PASS: '',
    },
  });

  assert.strictEqual(result.status, 0, result.stderr);
  assert.match(result.stdout, /__RESULT__not-loaded$/);
});
