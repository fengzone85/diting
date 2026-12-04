'use strict';
// report-renderer.js —— 纯报告渲染（A4-3）。
//
// 从 report.js 抽出：文本渲染不依赖 DB、Provider 或通知投递。
// 纯函数：输入 summary/analysis/locale，输出文本。

const I18N = {
  'zh-CN': {
    stats_header: (n, on, off) => `节点总数：${n}（在线 ${on}，离线 ${off}）`,
    stats_period: (p) => `统计周期：过去 ${p}`,
    all_normal: '所有节点指标正常，无重点关注项。',
    flagged_header: '需关注节点：',
    offline: (name) => `[${name}] 离线`,
    node_label: (name) => `[${name}]`,
    cpu_line: (avg, max, min) => `  CPU：均值 ${avg} / 峰值 ${max} / 超90% ${min}分钟`,
    mem_line: (avg, max, slope) => `  内存：均值 ${avg} / 峰值 ${max}${slope != null ? ` / 周期内变化 ${slope >= 0 ? '+' : ''}${slope}个百分点` : ''}`,
    disk_current: (v) => `  磁盘：当前 ${v}（近 24h 中位）`,
    disk_forecast: (days, lo, hi, win, conf) => ` / 按近 ${win} 天趋势综合估计约 ${days} 天达 90%（${lo}–${hi} 天，置信度${conf}）`,
    disk_forecast_fast: (days, fast, win) => ` / 按近 ${win} 天趋势综合估计约 ${days} 天达 90%（最快 ${fast} 天；存在回落，可能更久）`,
    disk_no_trend: (win) => ` / 近 ${win} 天无增长趋势`,
    disk_insufficient: ' / 趋势数据不足，暂不预测',
    // 区间过宽（§9.7 项三）：不给单点天数，只讲趋势与区间（原「约 13 天（3–226 天）」对用户是弱信息）
    disk_range_wide: (lo, hi, win) => ` / 近 ${win} 天持续上升，但外推区间过宽（${lo}–${hi} 天），暂不给单点天数`,
    // 月流量与配额（§9.7 项一）：仅在设了配额时输出
    traffic_line: (used, quota, p, days) => `  月流量：${used} / ${quota} GB（${p}%${days != null ? `，距月末 ${days} 天` : ''}）`,
    conf_low: '低',
    conf_medium: '中',
    conf_high: '高',
    ai_section: '———— AI 运维分析（仅供参考）————',
    risk_level: (v) => `整体风险：${v}`,
    issue: (v) => `  问题：${v}`,
    reason: (v) => `  可能原因：${v}`,
    suggestion: (v) => `  排查方向：${v}`,
    node_prefix: (v) => `【${v}】`,
    ai_parse_fail: '（AI 返回内容无法解析为结构化结果，已忽略）',
    degraded_section: '———— AI 运维分析 ————',
    degraded_body: (err) => `本次 AI 分析失败，已降级为纯统计版。失败原因：${err}`,
    degraded_hint: '可在「系统设置 → AI 运维分析」检查配置，或稍后手动重试。',
    expire_upcoming: (date, days) => `  到期：${date}（剩 ${days} 天）`,
    expire_overdue: (days) => `  到期：已过期 ${Math.abs(days)} 天`,
    expire_free: (cycle) => `  ${cycle}节点（无到期日）`,
    expire_no_date: (cycle) => `  ${cycle}节点（未设到期日）`,
  },
  en: {
    stats_header: (n, on, off) => `Agents: ${n} total (${on} online, ${off} offline)`,
    stats_period: (p) => `Period: past ${p}`,
    all_normal: 'All agents normal, no issues flagged.',
    flagged_header: 'Flagged agents:',
    offline: (name) => `[${name}] offline`,
    node_label: (name) => `[${name}]`,
    cpu_line: (avg, max, min) => `  CPU: avg ${avg} / peak ${max} / over90% ${min}min`,
    mem_line: (avg, max, slope) => `  Memory: avg ${avg} / peak ${max}${slope != null ? ` / period delta ${slope >= 0 ? '+' : ''}${slope}pp` : ''}`,
    disk_current: (v) => `  Disk: ${v} (24h median)`,
    disk_forecast: (days, lo, hi, win, conf) => ` / ~${days} days to 90% by the ${win}-day trend estimate (${lo}–${hi} days, ${conf} confidence)`,
    disk_forecast_fast: (days, fast, win) => ` / ~${days} days to 90% by the ${win}-day trend estimate (fastest ${fast} days; recent dip, could be longer)`,
    disk_no_trend: (win) => ` / no growth trend over the last ${win} days`,
    disk_insufficient: ' / not enough trend data to forecast',
    disk_range_wide: (lo, hi, win) => ` / rising over the last ${win} days, but the projection range is too wide (${lo}–${hi} days) — no single estimate given`,
    traffic_line: (used, quota, p, days) => `  Monthly traffic: ${used} / ${quota} GB (${p}%${days != null ? `, ${days} days to month end` : ''})`,
    conf_low: 'low',
    conf_medium: 'medium',
    conf_high: 'high',
    ai_section: '———— AI Ops Analysis (for reference) ————',
    risk_level: (v) => `Risk level: ${v}`,
    issue: (v) => `  Issue: ${v}`,
    reason: (v) => `  Possible reason: ${v}`,
    suggestion: (v) => `  Suggestion: ${v}`,
    node_prefix: (v) => `【${v}】`,
    ai_parse_fail: '(AI response could not be parsed as structured JSON; ignored)',
    degraded_section: '———— AI Ops Analysis ————',
    degraded_body: (err) => `AI analysis failed; degraded to stats-only. Reason: ${err}`,
    degraded_hint: 'Check config in Settings → AI Ops Analysis, or retry manually later.',
    expire_upcoming: (date, days) => `  Expires: ${date} (${days}d left)`,
    expire_overdue: (days) => `  Expired ${Math.abs(days)}d ago`,
    expire_free: (cycle) => `  ${cycle} tier (no expiry)`,
    expire_no_date: (cycle) => `  ${cycle} tier (no expiry date set)`,
  },
};
function t(key, locale, ...args) {
  const lang = I18N[locale] || I18N['zh-CN'];
  const fn = lang[key] || I18N['zh-CN'][key];
  return typeof fn === 'function' ? fn(...args) : (fn || key);
}

// 格式化百分比，null 显示「-」。
function pct(v) {
  return (typeof v === 'number' && Number.isFinite(v)) ? v.toFixed(1) + '%' : '-';
}

// 渲染单个节点的计费/到期信息行（若有）。纯文本，双语。
// 逻辑：白嫖(cycle=0) 不显示到期；无 expire_at 显示「未设到期日」；
// 已过期显示「已过期 N 天」；否则「剩 N 天」。
function renderExpireSection(s, locale) {
  const b = s.billing;
  if (!b) return '';
  const cycle = b.cycle_label || '';
  if (b.billing_cycle === 0) return t('expire_free', locale, cycle);
  // expire_at 为空时不要打印「undefined/null（剩 N 天）」：只设了周期未填到期日属常见情形
  if (b.days_until_expire == null || !b.expire_at) return t('expire_no_date', locale, cycle);
  if (b.days_until_expire < 0) return t('expire_overdue', locale, b.days_until_expire);
  return t('expire_upcoming', locale, b.expire_at, b.days_until_expire);
}

// 渲染【统计版】正文（纯文本，用于邮件 & 作为降级基底）。
function renderStatsText(summary, locale) {
  const lines = [];
  lines.push(t('stats_header', locale, summary.agent_count, summary.online_count, summary.offline_count));
  lines.push(t('stats_period', locale, summary.period));
  lines.push('');
  // 只列出有状况的节点（CPU/内存/磁盘偏高、离线、或临期/已过期），避免日报过长。
  const flagged = summary.agents.filter(s => {
    if (!s.online) return true;
    if (s.cpu && (s.cpu.avg >= 70 || (s.cpu.max || 0) >= 90)) return true;
    if (s.memory && (s.memory.avg >= 70 || (s.memory.max || 0) >= 90)) return true;
    if (s.disk && (s.disk.current_pct || 0) >= 80) return true;
    // 月流量接近配额（§9.7 项一）：超量会直接断网或产生费用，纳入关注
    if (s.traffic && s.traffic.quota_gb > 0 && (s.traffic.quota_pct || 0) >= 80) return true;
    // 临期(<=7天)或已过期也纳入关注，避免续费风险被忽略。
    if (s.billing && s.billing.days_until_expire != null && s.billing.days_until_expire <= 7) return true;
    return false;
  });

  if (!flagged.length) {
    lines.push(t('all_normal', locale));
    return lines.join('\n');
  }

  lines.push(t('flagged_header', locale));
  for (const s of flagged) {
    lines.push('');
    if (!s.online) { lines.push(t('offline', locale, s.name)); continue; }
    lines.push(t('node_label', locale, s.name));
    if (s.cpu && s.cpu.avg != null) lines.push(t('cpu_line', locale, pct(s.cpu.avg), pct(s.cpu.max), s.cpu.over_threshold_minutes));
    if (s.memory && s.memory.avg != null) {
      const slope = s.memory.slope_pct;
      lines.push(t('mem_line', locale, pct(s.memory.avg), pct(s.memory.max), slope));
    }
    if (s.disk && s.disk.current_pct != null) lines.push(renderDiskLine(s.disk, locale));
    if (s.traffic && s.traffic.quota_gb > 0) {
      lines.push(t('traffic_line', locale, s.traffic.total_month_gb, s.traffic.quota_gb, pct(s.traffic.quota_pct), s.traffic.days_to_cycle_end));
    }
    const expireLine = renderExpireSection(s, locale);
    if (expireLine) lines.push(expireLine);
  }
  return lines.join('\n');
}

// 渲染【完整版】正文（统计 + AI 分析）。
function renderFullText(summary, analysis, locale) {
  const lines = [];
  lines.push(renderStatsText(summary, locale));
  lines.push('');
  lines.push(t('ai_section', locale));
  if (analysis) {
    if (analysis.risk_level) lines.push(t('risk_level', locale, analysis.risk_level));
    if (analysis.summary) lines.push(analysis.summary); // AI 返回的总结按模型输出语言，不强转
    if (Array.isArray(analysis.highlights) && analysis.highlights.length) {
      lines.push('');
      for (const h of analysis.highlights) {
        lines.push(t('node_prefix', locale, h.agent_name || '-'));
        if (h.issue) lines.push(t('issue', locale, h.issue));
        if (h.reason) lines.push(t('reason', locale, h.reason));
        if (h.suggestion) lines.push(t('suggestion', locale, h.suggestion));
      }
    }
  } else {
    lines.push(t('ai_parse_fail', locale));
  }
  return lines.join('\n');
}

// 渲染【降级版】正文（统计 + 失败原因）。
function renderDegradedText(summary, errMsg, locale) {
  const lines = [];
  lines.push(renderStatsText(summary, locale));
  lines.push('');
  lines.push(t('degraded_section', locale));
  lines.push(t('degraded_body', locale, errMsg));
  lines.push(t('degraded_hint', locale));
  return lines.join('\n');
}

// ---- 磁盘行渲染（统计正文用）----
// 与 prompt 的「引用数字必须带区间/不确定性」规则保持一致：若统计段给裸数字、AI 段给区间，
// 同一份报告里两种口径会互相打架。
function renderDiskLine(disk, locale) {
  const head = t('disk_current', locale, pct(disk.current_pct));
  const note = disk.trend_note;
  const win = disk.trend_window_days || 7;
  if (note === 'insufficient') return head + t('disk_insufficient', locale);
  if (note === 'no_growth') return head + t('disk_no_trend', locale, win);
  // 区间过宽（§9.7 项三）：只报趋势与区间，不给单点天数——与 prompt 的规则一致
  if (note === 'range_too_wide') {
    const r = Array.isArray(disk.estimated_full_days_range) ? disk.estimated_full_days_range : [];
    const rlo = Number.isFinite(r[0]) ? Math.round(r[0]) : null;
    const rhi = Number.isFinite(r[1]) ? Math.round(r[1]) : null;
    return head + t('disk_range_wide', locale, rlo == null ? '?' : rlo, rhi == null ? '?' : rhi, win);
  }
  const days = disk.estimated_full_days;
  if (typeof days !== 'number' || days <= 0) return head;
  const rng = Array.isArray(disk.estimated_full_days_range) ? disk.estimated_full_days_range : [];
  const lo = Number.isFinite(rng[0]) ? rng[0] : null;
  const hi = Number.isFinite(rng[1]) ? rng[1] : null;
  if (hi == null) return head + t('disk_forecast_fast', locale, days, lo == null ? days : lo, win);
  const conf = disk.trend_confidence === 'medium' ? t('conf_medium', locale)
    : (disk.trend_confidence === 'high' ? t('conf_high', locale) : t('conf_low', locale));
  return head + t('disk_forecast', locale, days, lo, hi, win, conf);
}

module.exports = { t, pct, renderExpireSection, renderStatsText, renderFullText, renderDegradedText, renderDiskLine };
