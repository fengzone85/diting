'use strict';
// 通知模板渲染与 Webhook 预设格式（自 notify.js 机械搬移，行为零变化）。

const crypto = require('node:crypto');

// ---- 模板渲染 --------------------------------------------------------------
function jsonEscape(v) {
  return JSON.stringify(String(v === undefined || v === null ? '' : v)).slice(1, -1);
}

function render(template, vars, mode) {
  return String(template).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (m, key) => {
    const v = Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : '';
    if (mode === 'json') return jsonEscape(v);
    if (mode === 'form') return encodeURIComponent(String(v === undefined || v === null ? '' : v));
    return String(v);
  });
}

const DEFAULT_BODY_JSON = '{"title":"{{title}}","message":"{{message}}","event":"{{event}}","agent":"{{agent}}","agent_id":"{{agent_id}}","time":"{{time}}"}';
const DEFAULT_BODY_FORM = 'title={{title}}&message={{message}}&event={{event}}&agent={{agent}}&agent_id={{agent_id}}&time={{time}}';

function buildRequestBody(cfg, vars) {
  if (String(cfg.method || 'POST').toUpperCase() === 'GET') return undefined;
  const tpl = cfg.body_template || (cfg.content_type === 'form' ? DEFAULT_BODY_FORM : DEFAULT_BODY_JSON);
  return render(tpl, vars, cfg.content_type === 'form' ? 'form' : 'json');
}

// ---- Webhook 预设格式（飞书/钉钉/企业微信/Slack/Discord）--------------------
const PRESET_FORMATS = new Set(['slack', 'discord', 'feishu', 'dingtalk', 'wecom']);

// 厂商对文本长度有硬上限：企业微信 2000 字节，其余按 4000 字符保守截断。
function truncatePresetText(format, text) {
  const s = String(text === undefined || text === null ? '' : text);
  if (format === 'wecom') {
    const buf = Buffer.from(s, 'utf8');
    if (buf.length <= 2000) return s;
    return buf.subarray(0, 2000).toString('utf8').replace(/\uFFFD+$/, '');
  }
  if (!PRESET_FORMATS.has(format)) return s; // generic/custom 维持原样
  return s.length > 4000 ? s.slice(0, 4000) : s;
}

function hmacBase64(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest('base64');
}

// 返回 { url, method, headers, body }；generic/custom 与改前完全一致。
function buildWebhookRequest(cfg, vars, nowMs) {
  const format = cfg.format || 'generic';
  if (!PRESET_FORMATS.has(format)) {
    return {
      url: cfg.url,
      method: String(cfg.method || 'POST').toUpperCase(),
      headers: (cfg.headers && typeof cfg.headers === 'object') ? cfg.headers : {},
      body: buildRequestBody(cfg, vars)
    };
  }
  const text = truncatePresetText(format, vars && (vars.message !== undefined ? vars.message : vars.title));
  const ts = nowMs === undefined ? Date.now() : Number(nowMs);
  const headers = Object.assign({}, cfg.headers);
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = 'application/json';
  }
  let url = cfg.url;
  let payload;
  switch (format) {
    case 'slack':
      payload = { text };
      break;
    case 'discord':
      payload = { content: text, allowed_mentions: { parse: [] } };
      break;
    case 'feishu':
      payload = { msg_type: 'text', content: { text } };
      if (cfg.secret) {
        const t = Math.floor(ts / 1000);
        payload.timestamp = String(t);
        // 飞书：key = timestamp + "\n" + secret，data 为空
        payload.sign = hmacBase64(`${t}\n${cfg.secret}`, '');
      }
      break;
    case 'dingtalk':
      payload = { msgtype: 'text', text: { content: text } };
      if (cfg.secret) {
        const t = String(ts);
        // 钉钉：key = secret，data = timestamp + "\n" + secret，sign 放 URL
        // searchParams 会自动做 URL 编码，这里传原始 base64，避免二次编码
        const sign = hmacBase64(cfg.secret, `${t}\n${cfg.secret}`);
        const u = new URL(url);
        u.searchParams.set('timestamp', t);
        u.searchParams.set('sign', sign);
        url = u.toString();
      }
      break;
    case 'wecom':
      payload = { msgtype: 'text', text: { content: text } };
      break;
    default:
      payload = { text };
  }
  return { url, method: 'POST', headers, body: JSON.stringify(payload) };
}

// 厂商 2xx 也可能是业务失败：飞书看 code，钉钉/企业微信看 errcode。错误串不含 URL/secret。
function parsePresetResponse(format, body) {
  if (!body) return;
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return; // 非 JSON 响应按 2xx 成功（宽容）
  }
  if (!data || typeof data !== 'object') return;
  if (format === 'feishu' && data.code !== undefined && Number(data.code) !== 0) {
    throw new Error(`provider_error_${data.code}`);
  }
  if ((format === 'dingtalk' || format === 'wecom') && data.errcode !== undefined && Number(data.errcode) !== 0) {
    throw new Error(`provider_error_${data.errcode}`);
  }
}

module.exports = {
  jsonEscape, render, buildRequestBody, PRESET_FORMATS,
  truncatePresetText, hmacBase64, buildWebhookRequest, parsePresetResponse,
};
