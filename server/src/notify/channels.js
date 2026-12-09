'use strict';
// 内置通知通道：邮件 / Telegram / Webhook（自 notify.js 机械搬移，行为零变化）。

const https = require('node:https');
const nodemailer = require('nodemailer');
const db = require('../db');
const { parseTarget, resolveHost, requestOnce } = require('./ssrf');
const { PRESET_FORMATS, buildWebhookRequest, parsePresetResponse } = require('./render');

// ---- 内置通道：邮件 / Telegram ---------------------------------------------
let _mailCache = { fp: '', transporter: null };
function mailTransport() {
  const c = db.getNotifyConfig();
  if (!c.smtp_user || !c.smtp_pass) return null;
  const fp = JSON.stringify([c.smtp_host, c.smtp_port, c.smtp_secure, c.smtp_user, c.smtp_pass]);
  if (_mailCache.fp !== fp || !_mailCache.transporter) {
    _mailCache = {
      fp,
      transporter: nodemailer.createTransport({
        host: c.smtp_host || 'smtp.qq.com',
        port: Number(c.smtp_port || 465),
        secure: c.smtp_secure !== false,
        auth: { user: c.smtp_user, pass: c.smtp_pass },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 20000
      })
    };
  }
  return _mailCache.transporter;
}

async function sendMail(text) {
  const c = db.getNotifyConfig();
  const transporter = mailTransport();
  if (!transporter) throw new Error('mail_not_configured');
  await transporter.sendMail({
    from: c.alert_from || c.smtp_user,
    to: c.alert_to || c.smtp_user,
    subject: text.subject,
    text: text.message
  });
  return true;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function sendTelegram(text) {
  return new Promise((resolve, reject) => {
    const c = db.getNotifyConfig();
    if (!c.telegram_bot_token || !c.telegram_chat_id) return reject(new Error('telegram_not_configured'));
    const payload = JSON.stringify({
      chat_id: c.telegram_chat_id,
      text: `<b>${escapeHtml(text.subject)}</b>\n\n${escapeHtml(text.message)}`,
      parse_mode: 'HTML',
      disable_web_page_preview: true
    });
    const req = https.request({
      hostname: 'api.telegram.org',
      path: `/bot${c.telegram_bot_token}/sendMessage`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      timeout: 15000
    }, (res) => {
      res.on('data', () => {});   // 丢弃响应体，仅消费流以触发 end
      res.on('end', () => {
        if (res.statusCode !== 200) {
          const e = new Error(`telegram_http_${res.statusCode}`);
          e.retriable = res.statusCode >= 500;
          return reject(e);
        }
        resolve(true);
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

// ---- Webhook ---------------------------------------------------------------
async function sendWebhook(channel, text) {
  const cfg = channel.config || {};
  const format = cfg.format || 'generic';
  const req = buildWebhookRequest(cfg, text.vars);
  // 预设格式的 method/headers 以构造结果为准（强制 POST + JSON），目标仍走 SSRF 钉 IP 逻辑。
  const target = parseTarget(req.url, Object.assign({}, cfg, { method: req.method, headers: req.headers }));
  const resolved = await resolveHost(target.hostname);
  target.ip = resolved.ip;
  target.family = resolved.family;
  const deliver = async () => {
    const res = await requestOnce(target, req.body);
    // 厂商 2xx 也可能是业务失败（飞书 code / 钉钉·企业微信 errcode 非 0）。
    if (PRESET_FORMATS.has(format)) parsePresetResponse(format, res.body);
  };
  try {
    await deliver();
    return true;
  } catch (e) {
    if (!e.retriable) throw e;
    await new Promise((r) => setTimeout(r, 500));
    // 重试重新解析（应对临时 DNS 故障），但仍逐地址校验。
    const again = await resolveHost(target.hostname);
    target.ip = again.ip;
    target.family = again.family;
    await deliver();
    return true;
  }
}

async function sendToChannel(channel, text) {
  switch (channel.type) {
    case 'mail': return sendMail(text);
    case 'telegram': return sendTelegram(text);
    case 'webhook': return sendWebhook(channel, text);
    default: throw new Error('unknown_channel_type');
  }
}

// 渠道是否「具备发送前提」：只看配置是否齐全，不做连通性探测（测试按钮负责）。
// mail/telegram 的凭据在 notify_config；webhook 要求 config.url 非空。
function channelReady(ch, cfg) {
  if (!ch) return false;
  if (ch.type === 'mail') {
    const c = cfg || db.getNotifyConfig();
    return !!(c.smtp_user && c.smtp_pass);
  }
  if (ch.type === 'telegram') {
    const c = cfg || db.getNotifyConfig();
    return !!(c.telegram_bot_token && c.telegram_chat_id);
  }
  if (ch.type === 'webhook') {
    return !!(ch.config && typeof ch.config.url === 'string' && ch.config.url.trim());
  }
  return false;
}

module.exports = {
  mailTransport, sendMail, escapeHtml, sendTelegram, sendWebhook, sendToChannel, channelReady,
};
