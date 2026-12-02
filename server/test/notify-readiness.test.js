'use strict';
// ============================================================
// 通知「就绪」语义（Batch 0.6 / N1·N2·N3·N5）
//
//   1. 新库种子：mail 启用、telegram 默认禁用，默认组仍绑定两者；
//   2. channelReady：只判配置是否齐全（mail/telegram 凭据、webhook url）；
//   3. deliverAll：启用但未就绪的渠道静默跳过，不写 [notify] 失败日志；
//   4. notifyStatus：只统计「启用且就绪」的渠道；
//   5. 管理列表返回 ready 字段。
// ============================================================
process.env.PORT = '0';
process.env.ADMIN_TOKEN = 'notify-ready-token-0123456789abcdef';
process.env.DB_PATH = '/tmp/diting-notify-readiness.db';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';
process.env.TELEGRAM_BOT_TOKEN = '';
process.env.TELEGRAM_CHAT_ID = '';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const request = require('supertest');

for (const suffix of ['', '-journal', '-wal', '-shm']) {
  try { fs.unlinkSync(process.env.DB_PATH + suffix); } catch { /* 忽略 */ }
}

const { app, server } = require('../server');
const db = require('../src/db');
const notify = require('../src/notify');

const ADMIN = { 'X-Admin-Token': process.env.ADMIN_TOKEN };
const EMPTY_CFG = { smtp_user: '', smtp_pass: '', telegram_bot_token: '', telegram_chat_id: '' };

before(() => {
  db.setConfig('notify_config', JSON.stringify(EMPTY_CFG));
});

after(() => {
  server.close();
});

function channelsByType() {
  const list = db.listNotifyChannels();
  return {
    mail: list.find((c) => c.type === 'mail'),
    telegram: list.find((c) => c.type === 'telegram'),
  };
}

test('N5 种子：mail 启用、telegram 默认禁用，默认组绑定两者', () => {
  const { mail, telegram } = channelsByType();
  assert.ok(mail && telegram, '内置渠道应存在');
  assert.strictEqual(mail.enabled, true);
  assert.strictEqual(telegram.enabled, false, 'telegram 未配置凭据，新库应默认禁用');
  const groups = db.listNotifyGroups();
  assert.ok(groups.length >= 1);
  const ids = groups[0].channel_ids;
  assert.ok(ids.includes(mail.id) && ids.includes(telegram.id), '默认组仍应绑定两条内置渠道');
});

test('N1 channelReady：未配置为 false，配置齐全后为 true', async () => {
  const { mail, telegram } = channelsByType();
  assert.strictEqual(notify.channelReady(mail), false);
  assert.strictEqual(notify.channelReady(telegram), false);

  db.setConfig('notify_config', JSON.stringify({
    smtp_user: 'u@example.com', smtp_pass: 'p', telegram_bot_token: 't', telegram_chat_id: '1',
  }));
  const ready = channelsByType();
  assert.strictEqual(notify.channelReady(ready.mail), true);
  assert.strictEqual(notify.channelReady(ready.telegram), true);

  db.setConfig('notify_config', JSON.stringify(EMPTY_CFG));
});

test('N1 deliverAll：启用但未就绪的渠道静默跳过，不写失败日志', async () => {
  db.setConfig('notify_config', JSON.stringify(EMPTY_CFG));
  const errors = [];
  const orig = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  let ok;
  try {
    ok = await notify.sendEvent('test', { subject: 's', text: 't' });
  } finally {
    console.error = orig;
  }
  assert.strictEqual(ok, false, '无就绪渠道时应返回 false');
  assert.deepStrictEqual(errors.filter((l) => l.includes('[notify]')), [], '不应产生 [notify] 失败日志');
});

test('N2 notifyStatus：只统计就绪渠道', () => {
  db.setConfig('notify_config', JSON.stringify(EMPTY_CFG));
  let st = notify.notifyStatus();
  assert.strictEqual(st.mail, false);
  assert.strictEqual(st.telegram, false);
  assert.strictEqual(st.webhook, 0);
  assert.strictEqual(st.channels, 0);

  db.setConfig('notify_config', JSON.stringify({
    smtp_user: 'u@example.com', smtp_pass: 'p', telegram_bot_token: '', telegram_chat_id: '',
  }));
  st = notify.notifyStatus();
  assert.strictEqual(st.mail, true);
  assert.strictEqual(st.telegram, false);
  assert.strictEqual(st.channels, 1);
});

test('N3 管理列表：返回 ready 字段并随配置变化', async () => {
  let res = await request(app).get('/api/admin/notify/channels').set(ADMIN);
  assert.strictEqual(res.status, 200);
  assert.ok(Array.isArray(res.body));
  for (const ch of res.body) assert.strictEqual(typeof ch.ready, 'boolean');

  const mail = res.body.find((c) => c.type === 'mail');
  assert.strictEqual(mail.ready, true, '已配置 SMTP 的 mail 渠道应就绪');

  // url 为空的 webhook 在创建阶段即被校验拒绝，因此就绪判定用纯对象验证
  assert.strictEqual(notify.channelReady({ type: 'webhook', config: { url: '' } }), false);
  assert.strictEqual(notify.channelReady({ type: 'webhook', config: { url: '   ' } }), false);

  const created = await request(app)
    .post('/api/admin/notify/channels')
    .set(ADMIN)
    .send({
      type: 'webhook',
      name: 'ready-hook',
      enabled: true,
      config: { url: 'http://127.0.0.1:9/hook', method: 'POST', content_type: 'json', headers: {}, body_template: '', verify_tls: true },
    });
  assert.strictEqual(created.status, 201);
  const hookId = created.body.id;

  // ready 只在管理列表返回（创建/更新的响应保持原结构）
  res = await request(app).get('/api/admin/notify/channels').set(ADMIN);
  const hook = res.body.find((c) => c.id === hookId);
  assert.ok(hook);
  assert.strictEqual(hook.ready, true, '配置了 url 的 webhook 应就绪');

  const st = notify.notifyStatus();
  assert.strictEqual(st.webhook, 1);

  await request(app).delete(`/api/admin/notify/channels/${hookId}`).set(ADMIN);
});
