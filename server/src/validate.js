'use strict';
// 上报/通知/主题/仪表盘校验的聚合入口（2026-12-09 拆分，导出签名保持不变）。
// 子模块为纯函数，可独立审计；调用方仍 require('./validate')。
const { num, str } = require('./validation/common');
const { sanitizeCss } = require('./validation/css');
const { validateReport } = require('./validation/report');
const notify = require('./validation/notify');
const theme = require('./validation/theme');
const dashboard = require('./validation/dashboard');

module.exports = {
  num, str, validateReport, sanitizeCss,
  NOTIFY_EVENTS: notify.NOTIFY_EVENTS,
  WEBHOOK_FORMATS: notify.WEBHOOK_FORMATS,
  validateWebhookConfig: notify.validateWebhookConfig,
  validateNotifyChannelInput: notify.validateNotifyChannelInput,
  validateNotifyGroupInput: notify.validateNotifyGroupInput,
  validateThemeShort: theme.validateThemeShort,
  validateThemeMarketSource: theme.validateThemeMarketSource,
  validateManifest: theme.validateManifest,
  mergeThemeConfig: theme.mergeThemeConfig,
  validateThemeConfig: theme.validateThemeConfig,
  DASHBOARD_WIDGET_IDS: dashboard.DASHBOARD_WIDGET_IDS,
  DASHBOARD_WIDTHS: dashboard.DASHBOARD_WIDTHS,
  DASHBOARD_HEIGHTS: dashboard.DASHBOARD_HEIGHTS,
  validateDashboardLayout: dashboard.validateDashboardLayout,
};
