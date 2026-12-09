'use strict';
// 后台仪表盘布局校验（原 validate.js 布局段，纯函数）。
// 布局是有序数组，元素 = { id, width, height }：
//   id     卡片唯一键（白名单，顺序即渲染顺序）
//   width  compact | wide | full（标准 / 加宽 / 整行）
//   height short | normal | tall（精简 / 标准 / 加高）
// 空数组合法（用户把卡片全部移除，前端显示「暂无卡片」引导）；
// 非法元素整条丢弃而不报 400，避免历史脏数据把整份布局卡死。
const DASHBOARD_WIDGET_IDS = [
  // 单指标卡
  'total', 'online', 'offline', 'monthly_cost', 'remaining_value',
  'avg_cpu', 'avg_mem', 'db_size', 'public_nodes',
  // 复合卡（对齐参考面板：概览 / 资源 / 排行 / 流量 / 到期 / 网络 / 分组 / 快捷操作）
  'overview', 'capacity', 'cpu_rank', 'mem_rank', 'disk_rank',
  'traffic', 'expiry', 'ping', 'groups', 'shortcuts',
];
const DASHBOARD_WIDTHS = ['compact', 'wide', 'full'];
const DASHBOARD_HEIGHTS = ['short', 'normal', 'tall'];

function validateDashboardLayout(input) {
  if (!Array.isArray(input)) return { ok: false, error: 'layout_invalid' };
  const seen = new Set();
  const value = [];
  for (const item of input) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const id = item.id;
    if (typeof id !== 'string' || !DASHBOARD_WIDGET_IDS.includes(id) || seen.has(id)) continue;
    seen.add(id);
    value.push({
      id,
      width: DASHBOARD_WIDTHS.includes(item.width) ? item.width : 'compact',
      height: DASHBOARD_HEIGHTS.includes(item.height) ? item.height : 'short',
    });
  }
  return { ok: true, value };
}

module.exports = {
  DASHBOARD_WIDGET_IDS, DASHBOARD_WIDTHS, DASHBOARD_HEIGHTS, validateDashboardLayout,
};
