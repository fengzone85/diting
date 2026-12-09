'use strict';
// ============================================================
// S1/F2：统一通知投递聚合入口（2026-12-09 拆分，导出签名保持不变）。
// 子模块：ssrf（SSRF 防护/钉 IP）、render（模板与预设格式）、
// channels（邮件/Telegram/Webhook）、delivery（组路由/串行链/状态）。
//
// 设计要点：
//   1. 渠道与组每次投递时直接查库（组/渠道为个位数，开销可忽略）——
//      管理端修改即时生效，无需热重载钩子。
//   2. 内置 mail/telegram 的凭据仍读 notify_config（单一事实源）；
//      webhook 的 URL/方法/头/模板存 notify_channels.config。
//   3. Webhook 出站做 SSRF 防护：DNS 解析后钉 IP、私网/回环/保留段默认拒绝
//      （ALLOW_PRIVATE_WEBHOOK=1 显式放行内网自托管场景）、禁重定向、
//      http 需 ALLOW_INSECURE_WEBHOOK=1、禁止覆盖 Host/Content-Length 等头。
//   4. 同一 (agent, event) 的告警→恢复串行投递，保证顺序；链完成后清理 Map。
//   5. 单通道失败不影响其它通道；返回是否至少一个通道成功（供告警态回滚）。
// ============================================================
const ssrf = require('./notify/ssrf');
const render = require('./notify/render');
const delivery = require('./notify/delivery');

module.exports = {
  sendEvent: delivery.sendEvent,
  notifyStatus: delivery.notifyStatus,
  channelReady: delivery.channelReady,
  testChannel: delivery.testChannel,
  // 通知组路由是否启用（NOTIFY_GROUPS=0 时为 false，走旧直发路径）
  groupsEnabled: delivery.groupsEnabled,
  // 供测试与审计使用
  _internal: {
    isBlockedIP: ssrf.isBlockedIP, resolveHost: ssrf.resolveHost,
    selectResolvedAddress: ssrf.selectResolvedAddress, render: render.render,
    buildRequestBody: render.buildRequestBody, parseTarget: ssrf.parseTarget,
    pinnedLookup: ssrf.pinnedLookup,
    buildWebhookRequest: render.buildWebhookRequest, parsePresetResponse: render.parsePresetResponse,
    truncatePresetText: render.truncatePresetText,
    pendingChains: () => delivery._chains.size
  }
};
