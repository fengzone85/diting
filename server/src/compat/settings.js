'use strict';
// 兼容层公开属性（自 compat.js 机械搬移，行为零变化）。

const db = require('../db');
const validators = require('../validate');
const themeStore = require('../theme');
const metricsPolicy = require('../metrics-policy');

// 厂商别名：diting 的 merchant → 显示名映射，换算成玻璃拟态设计的
// `Provider:alias1,alias2;...` 格式；未显式映射的 merchant 自动映射为自己，
// 让后台「商家」直接显示为「厂商」而不是「未知厂商」。
// 含分隔符的值跳过（会破坏主题解析格式），管理员可改用主题自身的配置项。
function buildProviderAliases(aliases, merchants) {
  const byDisplay = new Map();
  const add = (display, alias) => {
    const d = String(display || '').trim();
    const a = String(alias || '').trim();
    if (!d || !a || /[:;,]/.test(d) || /[:;,]/.test(a)) return;
    if (!byDisplay.has(d)) byDisplay.set(d, new Set());
    byDisplay.get(d).add(a);
  };
  const map = aliases && typeof aliases === 'object' ? aliases : {};
  for (const [merchant, display] of Object.entries(map)) add(display || merchant, merchant);
  const explicit = new Set(Object.keys(map).map((s) => String(s).trim()));
  for (const merchant of merchants || []) {
    const m = String(merchant || '').trim();
    if (m && !explicit.has(m)) add(m, m);
  }
  return [...byDisplay.entries()].map(([d, set]) => `${d}:${[...set].join(',')}`).join(';');
}

// 官方 GET /api/public 的 data 与 RPC public:getPublicSettings 共用同一真源，
// 避免 REST/RPC 两处各自写死字段导致漂移（方案 C5）。theme_settings 取当前启用
// 主题「manifest 默认值 + 管理员保存值」的合并结果（方案 C6）。
function publicSettings() {
  const ui = db.getUiSettings();
  // 官方默认主题名为 "default"（database/utils.go:42-44）；此前回退 'Mochi' 是历史值。
  // 未配置/默认皮肤时统一回官方值，已配置具体主题时不受影响（Phase 3 C1 决策）。
  const theme = ui.public_theme || 'default';
  let themeSettings = {};
  if (theme && theme !== 'default') {
    const t = themeStore.getTheme(theme);
    if (t && t.configuration) {
      const checked = validators.validateManifest({ short: theme, name: t.name, configuration: t.configuration });
      if (checked.ok && checked.value.configuration) {
        const fields = checked.value.configuration.fields;
        const merged = validators.mergeThemeConfig(fields, db.getThemeConfig(theme));
        // 官方选择器（nodes/pingtasks）底层存 JSON 字符串，公开 API 输出时还原为数组。
        for (const f of fields) {
          if ((f.type === 'nodes' || f.type === 'pingtasks') && typeof merged[f.key] === 'string') {
            try { merged[f.key] = JSON.parse(merged[f.key]); } catch { /* 值非法时保持字符串 */ }
          }
        }
        // 仅对声明了 providerAliases 的主题注入（当前为玻璃拟态设计）：
        // 主题自身配置优先，diting 的 merchant→display 映射与未映射 merchant 追加在后。
        if (fields.some((f) => f.key === 'providerAliases')) {
          const own = String(merged.providerAliases || '').trim();
          const auto = ui.public_show_business !== false
            ? buildProviderAliases(ui.provider_aliases, db.getPublicAgents().map((a) => a.merchant))
            : '';
          merged.providerAliases = [own, auto].filter(Boolean).join(';');
        }
        themeSettings = merged;
      }
    }
  }
  return {
    cors_origin_check_enabled: false,
    // 官方 GET /api/public 暴露站点自定义头/尾与描述（database/utils.go:88-103）。
    // 与主题页字面量替换共用同一份 ui_settings（C5 单一真源）。
    custom_body: ui.custom_body || '', custom_head: ui.custom_head || '',
    description: ui.site_description || '',
    disable_password_login: true,
    oauth_enable: false, oauth_provider: '',
    // 官方语义：record_enabled = retention.AllPositive（database/utils.go:97）。
    // 硬编码 false 会让玻璃拟态设计直接跳过全部 ping 历史请求（首页卡片延迟/丢包恒 "-"）。
    // 保留时长按 diting 实际口径：探测在明细表（METRICS_DETAIL_DAYS，默认 7 天 = 168h），
    // 普通指标走 RETENTION_DAYS（默认 30 天 = 720h）。
    ping_record_preserve_time: metricsPolicy.detailDays() * 24,
    private_site: false,
    record_enabled: true,
    record_preserve_time: db.getRetentionDays() * 24,
    sitename: ui.site_title || 'diting',
    theme,
    theme_settings: themeSettings,
    // 注意：前端 LoadChart/PingChart 的 Y()/Pe()/Qe() 期望 cards 为【短名字符串数组】
    // （如 "cpu"/"load"/"memory"/"disk"/"network"/"ping"），而非 {name} 对象数组。
    // 对象数组会导致 includes/indexOf 永远 false，从而所有卡片不渲染。
    chartDashboardTemplate: {
      // gpu / gpuMemory / connections 已移除：diting 不采集（红线），这三张卡永远没有
      // series（compat-metrics.js 刻意只断映射不删定义），保留只会让主题渲染空图，
      // 用户还得改主题才能去掉。process / temperature 有真实数据源，保留。
      cards: [
        'cpu', 'load', 'memory', 'disk', 'network',
        'temperature', 'process', 'traffic', 'ping', 'pingLoss'
      ]
    }
  };
}

module.exports = { buildProviderAliases, publicSettings };
