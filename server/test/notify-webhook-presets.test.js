'use strict';
// ============================================================
// Webhook 预设格式与签名（Batch 0.6 / W1·W2·W3）
//
//   1. 七种 format 的请求构造（payload、强制 POST/JSON、Content-Type）；
//   2. 飞书/钉钉签名向量（固定 timestamp + secret，独立计算）；
//   3. 文本截断（企业微信 2000 字节、其余 4000 字符）；
//   4. 厂商业务码判定（飞书 code、钉钉/企业微信 errcode）；
//   5. 校验与更新语义（非法 format、预设+GET/form、secret 上限、*** 保留旧值）；
//   6. 投递集成：2xx + code!=0 必须判失败，且错误不含 URL/secret。
// ============================================================
process.env.PORT = '0';
process.env.ADMIN_TOKEN = 'notify-preset-token-0123456789abcdef';
process.env.DB_PATH = '/tmp/diting-notify-presets.db';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';
process.env.TELEGRAM_BOT_TOKEN = '';
process.env.TELEGRAM_CHAT_ID = '';
process.env.ALLOW_PRIVATE_WEBHOOK = '1';
process.env.ALLOW_INSECURE_WEBHOOK = '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const request = require('supertest');

for (const suffix of ['', '-journal', '-wal', '-shm']) {
  try { fs.unlinkSync(process.env.DB_PATH + suffix); } catch { /* 忽略 */ }
}

const { app, server } = require('../server');
const db = require('../src/db');
const notify = require('../src/notify');
const { validateWebhookConfig } = require('../src/validate');

const { buildWebhookRequest, parsePresetResponse, truncatePresetText } = notify._internal;
const ADMIN = { 'X-Admin-Token': process.env.ADMIN_TOKEN };

const FEISHU_SIGN = 'mbm4Y4oluIPQ00qlBIhX8vAZ0EKv3nw0LuTb91jPL84=';
const DINGTALK_SIGN = 'BYMqUCZnSqbfPf1GCfZftO7Rg2g6P+Rp3/4+bLNtSGA=';
const FIXED_NOW = 1700000000000;

// 本地桩：按队列依次返回预设响应体。
let received = [];
let replyQueue = [];
let stubPort = 0;
const stub = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    received.push({ url: req.url, headers: req.headers, body });
    const payload = replyQueue.length ? replyQueue.shift() : '{"code":0}';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(payload);
  });
});

before(async () => {
  db.setConfig('notify_config', JSON.stringify({ smtp_user: '', smtp_pass: '', telegram_bot_token: '', telegram_chat_id: '' }));
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  stubPort = stub.address().port;
});

after(async () => {
  await new Promise((r) => stub.close(r));
  server.close();
});

test('W2 预设 payload：slack / discord / wecom', () => {
  const slack = buildWebhookRequest({ url: 'https://example.com/h', format: 'slack' }, { message: 'hello' });
  assert.strictEqual(slack.method, 'POST');
  assert.strictEqual(slack.headers['Content-Type'], 'application/json');
  assert.deepStrictEqual(JSON.parse(slack.body), { text: 'hello' });

  const discord = JSON.parse(buildWebhookRequest({ url: 'https://example.com/h', format: 'discord' }, { message: 'hi' }).body);
  assert.strictEqual(discord.content, 'hi');
  assert.deepStrictEqual(discord.allowed_mentions, { parse: [] });

  const wecom = JSON.parse(buildWebhookRequest({ url: 'https://example.com/h', format: 'wecom' }, { message: 'hi' }).body);
  assert.deepStrictEqual(wecom, { msgtype: 'text', text: { content: 'hi' } });
});

test('W2 飞书签名：固定 timestamp 的 HMAC 向量', () => {
  const signed = buildWebhookRequest(
    { url: 'https://example.com/h', format: 'feishu', secret: 'test-secret' },
    { message: 'hi' },
    FIXED_NOW,
  );
  const body = JSON.parse(signed.body);
  assert.strictEqual(body.msg_type, 'text');
  assert.strictEqual(body.content.text, 'hi');
  assert.strictEqual(body.timestamp, '1700000000');
  assert.strictEqual(body.sign, FEISHU_SIGN);

  const unsigned = JSON.parse(buildWebhookRequest({ url: 'https://example.com/h', format: 'feishu' }, { message: 'hi' }).body);
  assert.strictEqual(unsigned.timestamp, undefined);
  assert.strictEqual(unsigned.sign, undefined);
});

test('W2 钉钉签名：保留原 query，URL 追加 timestamp/sign', () => {
  const r = buildWebhookRequest(
    { url: 'https://example.com/robot/send?access_token=abc', format: 'dingtalk', secret: 'test-secret' },
    { message: 'hi' },
    FIXED_NOW,
  );
  const u = new URL(r.url);
  assert.strictEqual(u.searchParams.get('access_token'), 'abc');
  assert.strictEqual(u.searchParams.get('timestamp'), String(FIXED_NOW));
  assert.strictEqual(u.searchParams.get('sign'), DINGTALK_SIGN);
  assert.deepStrictEqual(JSON.parse(r.body), { msgtype: 'text', text: { content: 'hi' } });
});

test('W2 generic/custom 保持模板语义', () => {
  const cfg = {
    url: 'https://example.com/h', format: 'generic', method: 'POST', content_type: 'json',
    headers: {}, body_template: '{"m":"{{message}}"}',
  };
  const r = buildWebhookRequest(cfg, { message: 'x"y' });
  assert.strictEqual(r.body, '{"m":"x\\"y"}');
  const custom = buildWebhookRequest(Object.assign({}, cfg, { format: 'custom' }), { message: 'z' });
  assert.strictEqual(custom.body, '{"m":"z"}');
  // 自定义 headers 不被覆盖
  const withHeader = buildWebhookRequest(Object.assign({}, cfg, { headers: { 'content-type': 'application/json; charset=utf-8' } }), { message: 'z' });
  assert.strictEqual(withHeader.headers['content-type'], 'application/json; charset=utf-8');
  assert.strictEqual(withHeader.headers['Content-Type'], undefined);
});

test('W2 文本截断：企业微信 2000 字节、其余 4000 字符、generic 不截断', () => {
  assert.strictEqual(Buffer.byteLength(truncatePresetText('wecom', 'a'.repeat(3000))), 2000);
  assert.strictEqual(truncatePresetText('slack', 'a'.repeat(5000)).length, 4000);
  assert.strictEqual(truncatePresetText('generic', 'a'.repeat(5000)).length, 5000);
});

test('W2 业务码判定：飞书 code / 钉钉·企业微信 errcode 非 0 失败', () => {
  assert.doesNotThrow(() => parsePresetResponse('feishu', '{"code":0}'));
  assert.throws(() => parsePresetResponse('feishu', '{"code":19021,"msg":"sign error"}'), /provider_error_19021/);
  assert.doesNotThrow(() => parsePresetResponse('dingtalk', '{"errcode":0}'));
  assert.throws(() => parsePresetResponse('dingtalk', '{"errcode":310000}'), /provider_error_310000/);
  assert.throws(() => parsePresetResponse('wecom', '{"errcode":40058}'), /provider_error_40058/);
  assert.doesNotThrow(() => parsePresetResponse('feishu', 'not-json'));
});

test('W1 校验：非法 format、预设+GET/form、secret 上限与 generic 清空', () => {
  const base = { url: 'https://example.com/h', method: 'POST', content_type: 'json' };
  assert.strictEqual(validateWebhookConfig(Object.assign({}, base, { format: 'nope' })).error, 'format_invalid');
  assert.strictEqual(validateWebhookConfig(Object.assign({}, base, { format: 'feishu', method: 'GET' })).error, 'preset_requires_json_post');
  assert.strictEqual(validateWebhookConfig(Object.assign({}, base, { format: 'wecom', content_type: 'form' })).error, 'preset_requires_json_post');
  assert.strictEqual(validateWebhookConfig(Object.assign({}, base, { format: 'slack', secret: 'a'.repeat(300) })).error, 'secret_too_long');

  const preset = validateWebhookConfig(Object.assign({}, base, { format: 'feishu', secret: ' s ' }));
  assert.strictEqual(preset.ok, true);
  assert.strictEqual(preset.config.secret, 's');
  assert.strictEqual(preset.config.body_template, '');

  const generic = validateWebhookConfig(Object.assign({}, base, { secret: 'kept?' }));
  assert.strictEqual(generic.config.secret, '');
  assert.strictEqual(generic.config.format, 'generic');
});

test('W3 API：secret 掩码、更新省略/***保留、显式替换', async () => {
  const created = await request(app).post('/api/admin/notify/channels').set(ADMIN).send({
    type: 'webhook', name: 'preset-hook', enabled: true,
    config: { url: `http://127.0.0.1:${stubPort}/hook`, method: 'POST', content_type: 'json', headers: {}, format: 'feishu', secret: 's3cret' },
  });
  assert.strictEqual(created.status, 201);
  assert.strictEqual(created.body.config.secret, '***', '编辑回显必须掩码');
  const id = created.body.id;

  // 省略 secret：保留旧值
  let res = await request(app).put(`/api/admin/notify/channels/${id}`).set(ADMIN).send({
    name: 'preset-hook', enabled: true,
    config: { url: `http://127.0.0.1:${stubPort}/hook`, method: 'POST', content_type: 'json', headers: {}, format: 'feishu' },
  });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(db.getNotifyChannel(id).config.secret, 's3cret');

  // 回传 ***：保留旧值
  res = await request(app).put(`/api/admin/notify/channels/${id}`).set(ADMIN).send({
    name: 'preset-hook', enabled: true,
    config: { url: `http://127.0.0.1:${stubPort}/hook`, method: 'POST', content_type: 'json', headers: {}, format: 'feishu', secret: '***' },
  });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(db.getNotifyChannel(id).config.secret, 's3cret');

  // 显式新值：替换
  res = await request(app).put(`/api/admin/notify/channels/${id}`).set(ADMIN).send({
    name: 'preset-hook', enabled: true,
    config: { url: `http://127.0.0.1:${stubPort}/hook`, method: 'POST', content_type: 'json', headers: {}, format: 'feishu', secret: 'new-secret' },
  });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(db.getNotifyChannel(id).config.secret, 'new-secret');

  await request(app).delete(`/api/admin/notify/channels/${id}`).set(ADMIN);
});

test('W2 投递集成：2xx + code!=0 判失败且错误不含 URL/secret', async () => {
  const created = await request(app).post('/api/admin/notify/channels').set(ADMIN).send({
    type: 'webhook', name: 'deliver-hook', enabled: true,
    config: { url: `http://127.0.0.1:${stubPort}/deliver`, method: 'POST', content_type: 'json', headers: {}, format: 'feishu', secret: 's3cret' },
  });
  const id = created.body.id;
  const group = db.listNotifyGroups()[0];
  db.updateNotifyGroup(group.id, { channel_ids: [id] });

  const errors = [];
  const orig = console.error;
  console.error = (...args) => errors.push(args.join(' '));

  received = [];
  replyQueue = ['{"code":0}'];
  let ok;
  try {
    ok = await notify.sendEvent('test', { subject: 's', text: 'body' });
  } finally { /* keep spy */ }
  assert.strictEqual(ok, true, 'code=0 应成功');
  const sent = received[0];
  assert.ok(sent.headers['content-type'].includes('application/json'));
  assert.strictEqual(JSON.parse(sent.body).content.text, 'body');

  received = [];
  replyQueue = ['{"code":19021,"msg":"sign error"}'];
  try {
    ok = await notify.sendEvent('test', { subject: 's', text: 'body' });
  } finally {
    console.error = orig;
  }
  assert.strictEqual(ok, false, 'code!=0 必须判失败');
  const failed = errors.filter((l) => l.includes('deliver-hook'));
  assert.strictEqual(failed.length, 1);
  assert.ok(failed[0].includes('provider_error_19021'));
  assert.ok(!failed[0].includes('s3cret') && !failed[0].includes('/deliver'), '错误串不得含 secret 或 URL');

  await request(app).delete(`/api/admin/notify/channels/${id}`).set(ADMIN);
});
