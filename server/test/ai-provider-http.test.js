'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const https = require('https');
const dns = require('dns');
const { EventEmitter } = require('events');
const provider = require('../src/ai/provider');

const originalLookup = dns.promises.lookup;
const originalHttpsRequest = https.request;

afterEach(() => {
  dns.promises.lookup = originalLookup;
  https.request = originalHttpsRequest;
});

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server.address().port;
}

async function close(server) {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

test('base_url 仅允许 http/https，非支持协议归入 AiError', async () => {
  await assert.rejects(
    provider.checkBaseUrl('ftp://localhost:11434/v1'),
    (err) => err instanceof provider.AiError && err.retryable === false && /仅支持 http\/https/.test(err.message),
  );
});

test('DNS 解析异常默认拒绝，且 analyze 不发出 HTTP 请求', async () => {
  dns.promises.lookup = async () => {
    const err = new Error('lookup failed');
    err.code = 'ENOTFOUND';
    throw err;
  };
  let requests = 0;
  const originalHttpRequest = http.request;
  http.request = () => { requests++; throw new Error('must not request'); };
  try {
    await assert.rejects(
      provider.complete({ systemPrompt: 's', userMessage: 'u', model: 'm', baseUrl: 'http://provider.invalid/v1', apiKey: 'k' }),
      (err) => err instanceof provider.AiError && /域名解析失败/.test(err.message),
    );
    assert.equal(requests, 0);
  } finally {
    http.request = originalHttpRequest;
  }
});

test('DNS 空结果默认拒绝', async () => {
  dns.promises.lookup = async () => [];
  await assert.rejects(
    provider.checkBaseUrl('http://provider.invalid/v1'),
    (err) => err instanceof provider.AiError && /结果为空/.test(err.message),
  );
});

test('混合候选地址中任一命中黑名单即拒绝', async () => {
  dns.promises.lookup = async () => [
    { address: '10.0.0.8', family: 4 },
    { address: '169.254.169.254', family: 4 },
  ];
  await assert.rejects(
    provider.checkBaseUrl('http://provider.invalid/v1'),
    (err) => err instanceof provider.AiError && /169\.254\.169\.254/.test(err.message),
  );
});

test('localhost 与 RFC1918 有意放行，并优先钉住 IPv4', async () => {
  dns.promises.lookup = async () => [
    { address: '::1', family: 6 },
    { address: '127.0.0.1', family: 4 },
  ];
  assert.deepEqual(await provider.checkBaseUrl('http://localhost:11434/v1'), { ip: '127.0.0.1', family: 4 });

  dns.promises.lookup = async () => [{ address: '192.168.1.20', family: 4 }];
  assert.deepEqual(await provider.checkBaseUrl('http://vlan-provider/v1'), { ip: '192.168.1.20', family: 4 });
});

test('无法归一化或非 IP 的候选值 fail-closed', () => {
  assert.equal(provider._internal.isDangerousIP('not-an-ip'), true);
  assert.equal(provider._internal.isDangerousIP(''), true);
  assert.equal(provider._internal.isDangerousIP('::ffff:169.254.169.254'), true);
});

test('HTTP 连接钉住已校验 IP，Host 保留原域名', async () => {
  let host;
  const server = http.createServer((req, res) => {
    host = req.headers.host;
    res.end('ok');
  });
  const port = await listen(server);
  try {
    const result = await provider._internal.httpRequest(`http://provider.invalid:${port}/v1`, {
      method: 'POST', headers: {}, body: '', timeoutMs: 2000,
      resolvedIp: '127.0.0.1', resolvedFamily: 4,
    });
    assert.deepEqual(result, { status: 200, body: 'ok' });
    assert.equal(host, `provider.invalid:${port}`);
  } finally {
    await close(server);
  }
});

test('原生 HTTP 不跟随 3xx', async () => {
  let targetHits = 0;
  const target = http.createServer((_req, res) => { targetHits++; res.end('target'); });
  const targetPort = await listen(target);
  const redirect = http.createServer((_req, res) => {
    res.writeHead(302, { Location: `http://127.0.0.1:${targetPort}/` });
    res.end();
  });
  const redirectPort = await listen(redirect);
  try {
    const result = await provider._internal.httpRequest(`http://provider.invalid:${redirectPort}/v1`, {
      method: 'GET', headers: {}, body: '', timeoutMs: 2000,
      resolvedIp: '127.0.0.1', resolvedFamily: 4,
    });
    assert.equal(result.status, 302);
    assert.equal(targetHits, 0);
  } finally {
    await close(redirect);
    await close(target);
  }
});

test('HTTPS 不覆盖 servername，SNI 仍由原始 URL 隐式派生', async () => {
  let captured;
  https.request = (url, opts, callback) => {
    captured = { url, opts };
    const req = new EventEmitter();
    req.setTimeout = () => {};
    req.write = () => {};
    req.destroy = () => {};
    req.end = () => {
      const res = new EventEmitter();
      res.statusCode = 200;
      process.nextTick(() => {
        callback(res);
        res.emit('data', '{}');
        res.emit('end');
      });
    };
    return req;
  };
  const result = await provider._internal.httpRequest('https://provider.invalid/v1', {
    method: 'POST', headers: {}, body: '', timeoutMs: 2000,
    resolvedIp: '192.168.1.20', resolvedFamily: 4,
  });
  assert.equal(result.status, 200);
  assert.equal(captured.url.hostname, 'provider.invalid');
  assert.equal(captured.opts.servername, undefined);
  assert.equal(typeof captured.opts.lookup, 'function');
});

test('响应超过 2MB 上限仍被拒绝', async () => {
  const server = http.createServer((_req, res) => res.end(Buffer.alloc(2 * 1024 * 1024 + 1)));
  const port = await listen(server);
  try {
    await assert.rejects(
      provider._internal.httpRequest(`http://provider.invalid:${port}/v1`, {
        method: 'GET', headers: {}, body: '', timeoutMs: 2000,
        resolvedIp: '127.0.0.1', resolvedFamily: 4,
      }),
      (err) => err instanceof provider.AiError && /2MB/.test(err.message),
    );
  } finally {
    await close(server);
  }
});
