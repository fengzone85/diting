'use strict';
// 通知事件投递：旧直发路径 / 组路由 / 串行链 / 状态与单渠道测试（自 notify.js 机械搬移，行为零变化）。

const db = require('../db');
const {
  mailTransport, sendMail, sendTelegram, sendToChannel, channelReady,
} = require('./channels');

const CONCURRENCY = Math.max(1, Math.min(32, Number(process.env.NOTIFY_CONCURRENCY || 8)));

// S2/F2 回退开关：NOTIFY_GROUPS=0 → 整体退回 F2 之前的「邮件 + Telegram 直发」路径
// （忽略通知组与事件路由）。按方案 §8 的灰度要求保留一个版本用于紧急回退；
// 默认 1 = 走通知组路由（种子化保证 default 组行为与升级前一致）。
const NOTIFY_GROUPS_ENABLED = process.env.NOTIFY_GROUPS !== '0';

// ---- 事件投递 --------------------------------------------------------------
const EMOTICONS = {
  offline: '🔴', online: '🟢', cpu: '⚠️', mem: '⚠️', disk: '⚠️', temp: '🌡️',
  cert: '🔐', expire: '⏰', expired: '⛔', quota: '📊', traffic_untrusted: '❓',
  ai_daily: '🤖', login: '👤', system: 'ℹ️', test: '🧪'
};

function buildVars(event, ctx) {
  const now = new Date();
  return {
    event,
    title: ctx.subject || '',
    message: ctx.text || '',
    agent: ctx.agentName || '',
    agent_id: ctx.agentId || '',
    time: now.toISOString(),
    emoji: EMOTICONS[event] || 'ℹ️'
  };
}

// 旧路径（F2 之前的 sendAlert 行为）：按 notify_config 里的凭据直发邮件与 Telegram，
// 完全不看通知组、渠道表与事件匹配。任一通道成功即返回 true（供调用方回滚 alert state）。
// 仅在 NOTIFY_GROUPS=0 时启用，作为通知组路由的紧急回退。
async function deliverLegacy(event, ctx) {
  const vars = buildVars(event, ctx);
  const text = { subject: ctx.subject || '', message: ctx.text || '', vars };
  let ok = false;
  if (mailTransport()) {
    try {
      await sendMail(text);
      ok = true;
    } catch (e) {
      console.error('[notify] legacy mail error:', e.message);
    }
  }
  const c = db.getNotifyConfig();
  if (c.telegram_bot_token && c.telegram_chat_id) {
    try {
      await sendTelegram(text);
      ok = true;
    } catch (e) {
      console.error('[notify] legacy telegram error:', e.message);
    }
  }
  return ok;
}

async function deliverAll(event, ctx) {
  if (!NOTIFY_GROUPS_ENABLED) return deliverLegacy(event, ctx);
  // 发送前按「就绪」过滤：缺凭据的渠道静默跳过，避免每轮告警都刷 not_configured 日志。
  const channels = db.listEnabledChannelsForEvent(event).filter((ch) => channelReady(ch));
  if (!channels.length) return false;
  const vars = buildVars(event, ctx);
  const text = { subject: ctx.subject || '', message: ctx.text || '', vars };
  let ok = false;
  for (let i = 0; i < channels.length; i += CONCURRENCY) {
    const batch = channels.slice(i, i + CONCURRENCY);
    const results = await Promise.allSettled(batch.map((ch) => sendToChannel(ch, text)));
    results.forEach((r, idx) => {
      if (r.status === 'fulfilled') {
        ok = true;
      } else {
        // 只记录渠道名与错误类型，绝不打印 URL/请求头（可能含凭据）。
        console.error(`[notify] channel "${batch[idx].name}" failed: ${r.reason && r.reason.message}`);
      }
    });
  }
  return ok;
}

// 同一 (agent, event) 串行：保证「告警 → 恢复」的到达顺序。
// 链在完成后立即移除（内存有界：键空间 = 节点数 × 事件数）。
const chains = new Map();

function sendEvent(event, ctx) {
  const key = `${(ctx && ctx.agentId) || ''}|${event}`;
  const prev = chains.get(key) || Promise.resolve(false);
  const p = prev.catch(() => false).then(() => deliverAll(event, ctx || {}));
  chains.set(key, p);
  // deliverAll 不抛异常（内部全捕获），finally 仅做清理。
  p.then(() => {
    if (chains.get(key) === p) chains.delete(key);
  }, () => {
    if (chains.get(key) === p) chains.delete(key);
  });
  return p;
}

// 渠道状态：只统计「启用且就绪」的渠道，避免把启用未配置的渠道算作可用。
function notifyStatus() {
  const cfg = db.getNotifyConfig();
  const channels = db.listNotifyChannels().filter((ch) => ch.enabled && channelReady(ch, cfg));
  return {
    mail: channels.some((ch) => ch.type === 'mail'),
    telegram: channels.some((ch) => ch.type === 'telegram'),
    webhook: channels.filter((ch) => ch.type === 'webhook').length,
    channels: channels.length,
    groups: db.listNotifyGroups().filter((g) => g.enabled).length
  };
}

// 单渠道测试（管理端「测试」按钮）。
async function testChannel(channelId) {
  const ch = db.getNotifyChannel(channelId);
  if (!ch) throw new Error('channel_not_found');
  if (!ch.enabled) throw new Error('channel_disabled');
  const vars = buildVars('test', { subject: '[diting] 测试消息', text: '这是一条测试消息，用于验证通知渠道是否配置正确。' });
  await sendToChannel(ch, { subject: vars.title, message: vars.message, vars });
  return true;
}

module.exports = {
  sendEvent, notifyStatus, channelReady, testChannel,
  groupsEnabled: () => NOTIFY_GROUPS_ENABLED,
  _chains: chains,
};
