'use strict';
// 公开元信息 / 访客信息 / 排序 / 主题列表（自 routes/public.js 机械搬移，行为零变化）。

const express = require('express');
const db = require('../../db');
const theme = require('../../theme');
const { adminOnly, agentScope } = require('../../auth');
const { agentGlobalOnly } = require('../_shared');

const router = express.Router();

// 游客视图元信息（无需登录）：站点标题、是否开放、首页默认布局、卡片排序。
router.get('/public/meta', (req, res) => {
  const ui = db.getUiSettings();
  let agentOrder = [];
  try { agentOrder = JSON.parse(db.getConfig('public_order') || '[]'); } catch {}
  res.json({
    site_title: ui.site_title || '',
    site_url: ui.site_url || '',
    logo_url: ui.logo_url || '/logo.png',
    public_enabled: !!ui.public_enabled,
    home_layout: ui.home_layout || 'grid',
    agent_order: Array.isArray(agentOrder) ? agentOrder : [],
    social_email: ui.social_email || '',
    social_telegram: ui.social_telegram || '',
    social_qq: ui.social_qq || '',
    social_website: ui.social_website || '',
    // 主题可视化配置（对齐玻璃拟态主题）
    glass_preset: ui.glass_preset || 'emerald',
    glass_custom: ui.glass_custom || {},
    color_vision: ui.color_vision || 'normal',
    card_scheme: ui.card_scheme || 'official',
    card_size: ui.card_size || 'comfortable',
    // 暗/亮两套背景配置（兼容旧版单 background 字段作为暗色回退）
    background_dark: ui.background_dark || ui.background || { enabled: false, type: 'image', url: '', blur: 8, overlay: 50 },
    background_light: ui.background_light || { enabled: false, type: 'image', url: '', blur: 8, overlay: 50 },
    announcement: ui.announcement || { enabled: false, title: '', content: '' },
    provider_aliases: ui.provider_aliases || {},
    custom_tags: ui.custom_tags || {},
    visitor_info: !!ui.visitor_info
  });
});

// 访客信息条（对齐上游主题的 visitorInfoEnabled）：返回访客 IP 与 UA 摘要。
router.get('/public/visitor', (req, res) => {
  const fwd = req.headers['x-forwarded-for'];
  let ip = req.ip || (typeof fwd === 'string' ? fwd.split(',')[0].trim() : '') || '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  const ua = req.headers['user-agent'] || '';
  let browser = 'Unknown';
  if (/Edg\//.test(ua)) browser = 'Edge';
  else if (/Chrome\//.test(ua)) browser = 'Chrome';
  else if (/Firefox\//.test(ua)) browser = 'Firefox';
  else if (/Safari\//.test(ua)) browser = 'Safari';
  res.json({ ip, browser, ua: ua.slice(0, 80) });
});

// 游客页卡片自定义排序（需管理员会话，避免游客随意更改全局顺序）。
// 管理员在前台拖拽后调用此接口，所有人访问即看到固定顺序。
router.post('/public/order', adminOnly, agentScope, agentGlobalOnly, (req, res) => {
  const order = (req.body && Array.isArray(req.body.order))
    ? req.body.order.filter(x => typeof x === 'string').slice(0, 2000)
    : [];
  db.setConfig('public_order', JSON.stringify(order));
  res.json({ ok: true });
});

// 列出可用主题（安装目录 + 只读内置目录）供后台「皮肤模板」选择。无需登录。
// 保持历史契约：id = short，name/description 已归一化为字符串（不返回 i18n map）。
// 刻意不做 public_enabled 门控：public_enabled=false 时后台主题下拉仍依赖本接口，
// 且这里只暴露主题名/版本，无监控业务数据。
router.get('/public/themes', (req, res) => {
  res.json(theme.listInstalledThemes().map((t) => ({
    id: t.short,
    short: t.short,
    name: t.name,
    description: t.description,
    version: t.version,
    author: t.author,
    preview: t.preview,
    bundled: t.bundled,
    configurable: t.configurable
  })));
});

module.exports = router;
