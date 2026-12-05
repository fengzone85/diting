const db = require('./db');
const notify = require('./notify');
const { daysUntil } = require('./util');

// 采样窗口判定（S1/F1）：窗口内「超限样本占比 ≥ 触发比例」才触发/恢复。
// - 默认：窗口 5 个采样、触发比例 0.7（对齐参考面板「70% 采样点」语义）。
// - 兼容：显式设置 ALERT_SUSTAIN_SAMPLES=N 时退回旧行为（窗口 N、比例 1.0
//   = 连续 N 次全超限），零重命名风险。
// - known 语义：缺数据（null/undefined）样本直接排除；已知样本 < 2 本轮不判定
//   —— 对齐参考面板 known=false：缺数据既不触发也不恢复。
const LEGACY_SUSTAIN_MODE = process.env.ALERT_SUSTAIN_SAMPLES !== undefined
  && process.env.ALERT_SUSTAIN_SAMPLES !== '';
const WINDOW_SAMPLES = LEGACY_SUSTAIN_MODE
  ? Math.max(1, Math.min(20, Math.floor(Number(process.env.ALERT_SUSTAIN_SAMPLES) || 2)))
  : Math.max(2, Math.min(20, Math.floor(Number(process.env.ALERT_WINDOW_SAMPLES) || 5)));
const TRIGGER_RATIO = LEGACY_SUSTAIN_MODE
  ? 1
  : Math.min(1, Math.max(0.1, Number(process.env.ALERT_TRIGGER_RATIO) || 0.7));
const MIN_KNOWN_SAMPLES = Math.min(WINDOW_SAMPLES, 2);

// 上线通知宽限期（S1/F1）：离线超过该秒数后重连才发「已上线」，防抖动刷屏；0 = 关闭。
const ONLINE_GRACE_SEC = Math.max(0, Number(process.env.ONLINE_NOTIFY_GRACE_SEC || 180));
// 探测目标 TLS 证书到期阈值（F4）：任一 https 目标剩余天数 ≤ 该值即告警，冷却 24h。
// 只对带 cert_days 的目标生效；非 https / 握手未取到证书（null）跳过——known 语义。
const CERT_WARN_DAYS = Math.max(0, Math.floor(Number(process.env.CERT_WARN_DAYS) || 14));
// 内存态离线起点：agent_id -> 首次观测到离线的时刻。
// 进程重启后为空——回退取持久化在线时段的 ended_at（REL-08，见 checkAgent 恢复分支）。
const OFFLINE_SINCE = new Map();
// 性能优化 1.4：停机告警延迟触发（5 分钟容错），
// 防止网络抖动导致频繁误报。恢复通知不受延迟影响。
const DOWN_ALERT_SENT = new Set(); // 已发过告警的节点（避免重复发）
// 恢复通知「已处理」标记（REL-07/08）：上线通知已投递成功或被宽限期抑制。
// 防止回退路径在成功后每轮重发；新离线段开始时重新置位。只需内存态：重启后
// cleanupOnlineSessions 会把当前在线段关闭到 last_seen，回退时长≈0 被宽限期天然抑制。
const RECOVERY_HANDLED = new Set();

// 阈值解析链（S1/F1）：节点覆盖 > 分组覆盖 > 全局（UI/env/默认），字段独立继承。
// ctx 可传入预取的 Map（groupCache/nodeCache），避免逐节点重复查询。
function resolveAgentThresholds(a, ctx) {
  // ctx.global 可由调用方预取（批量场景下一次解析，避免逐节点重复读配置）
  const global = (ctx && ctx.global) || db.resolveAlertThresholds();
  const grp = (a && a.grp) || '';
  const groupCache = ctx && ctx.groupCache;
  const nodeCache = ctx && ctx.nodeCache;
  const gr = groupCache ? (groupCache.get(grp) || null) : db.getGroupAlertOverride(grp);
  const node = nodeCache ? (nodeCache.get(a.id) || null) : db.getAlertOverride(a.id);
  const pick = (key, fallback) => {
    if (node && node[key] !== null && node[key] !== undefined) return node[key];
    if (gr && gr[key] !== null && gr[key] !== undefined) return gr[key];
    return fallback;
  };
  const cooldownEnv = Number(process.env.ALERT_COOLDOWN_SEC || 1800);
  return {
    offlineSec: pick('offline_sec', global.offline_sec),
    cpuAlert: pick('cpu_pct', global.cpu_pct),
    memAlert: pick('mem_pct', global.mem_pct),
    diskAlert: pick('disk_pct', global.disk_pct),
    tempAlert: pick('temp_c', global.temp_c),
    cooldown: pick('cooldown', cooldownEnv),
    // 静音并集语义：节点或分组任一 muted=1 即静音指标类告警；
    // 经营告警（离线/上线/到期/配额/流量不可信）不受 muted 影响。
    muted: !!(node && node.muted) || !!(gr && gr.muted)
  };
}

// ---- 通知投递（S1/F2）-------------------------------------------------------
// 统一走 notify.js：渠道 = 邮件 / Telegram / Webhook，按「通知组 × 事件」路由。
// sendAlert 保留旧签名（subject, text）供 ai/report.js 等存量调用方使用；
// 第三参 event 决定路由（默认 'system'，默认组 '*' 可收到），第四参透传节点上下文。
async function sendAlert(subject, text, event, ctx) {
  return notify.sendEvent(event || 'system', Object.assign({}, ctx || {}, { subject, text }));
}

// 审查 D3：带"失败回滚"的告警发送。先同步写 state 占位（冷却即时生效，防定时
// 任务重入重复发信），发送失败立即清除 state——下一轮重试，避免通道故障把
// 后续告警吞掉整个冷却期。
async function sendAlertGuarded(agentId, type, subject, text, agentName) {
  db.setAlertState(agentId, type, Date.now());
  const ok = await sendAlert(subject, text, type, { agentId, agentName });
  if (!ok) db.clearAlertState(agentId, type);
  return ok;
}

async function alertThreshold(agent, type, msg, now, cooldown) {
  const st = db.getAlertState(agent.id, type);
  if (!st || now - st.last_sent > cooldown * 1000) {
    await sendAlertGuarded(agent.id, type, `[监控] ${agent.name} ${type} 告警`, `客户端 ${agent.name}(${agent.id}) ${msg}。`, agent.name);
  }
}

// 单个 agent 的检查。返回 Promise（可能为空）。
// cfg 可显式传入（测试/回放路径，兼容旧签名）；省略时按「节点 > 分组 > 全局」解析。
// ctx 为预取的覆盖表 Map（见 check()），仅在没有显式 cfg 时生效。
// 注意：db.setAlertState 必须在 await sendAlert 之前同步写入 —— better-sqlite3 为同步 API，
// 这样即便定时任务重入也不会重复发信（冷却窗口已在此点生效）。
// F7：在线时段状态机（派生自 checkAgent 的 online 判定，不改 agent 协议）。
// 只在库里真实存在的 agent 上记账——checkAgent 也被单测/回放用于临时对象，
// 否则会给不存在的 agent 留孤儿 session。
function syncOnlineSession(a, online, now) {
  try {
    if (!db.getAgent(a.id)) return;
    const open = db.getOpenOnlineSession(a.id);
    if (!online) {
      if (!open) return;
      // 关闭点取 last_seen（真实失联时刻），钳在 [started_at, now]
      const end = Math.max(open.started_at, Math.min(a.last_seen || now, now));
      db.closeOnlineSession(open.id, end, 'offline');
      return;
    }
    if (open) return;
    // 起点回填一个上报间隔：把「告警轮询发现上线」与「真实恢复上报」之间的
    // 空档算进在线，否则短周期 agent 每次都会被削掉一个轮询间隔。
    const iv = db.observedIntervalSec(a.id) || Number(process.env.AGENT_INTERVAL || 20);
    const last = db.getLastOnlineSession(a.id);
    const back = (a.last_seen || now) - iv * 1000;
    const floor = last && last.ended_at ? last.ended_at : 0;
    const start = Math.min(now, Math.max(back, floor));
    db.openOnlineSession(a.id, start);
  } catch (e) {
    // 在线统计失败绝不影响告警主流程（最坏情况：少记一段在线时长）
    console.error(`[alerts] online session sync failed for ${a.id}:`, e.message);
  }
}

function checkAgent(a, now, cfg, ctx) {
  try {
    const c = cfg || resolveAgentThresholds(a, ctx);
    const online = a.last_seen && (now - a.last_seen) < c.offlineSec * 1000;
    syncOnlineSession(a, !!online, now);
    if (!online) {
      // 记录离线起点（内存态）：供上线通知的宽限期判定。
      if (!OFFLINE_SINCE.has(a.id)) OFFLINE_SINCE.set(a.id, now);
      // 新离线段开始：恢复通知重新置位（上一段恢复无论发没发过都作废）
      RECOVERY_HANDLED.delete(a.id);
      // 性能优化 1.4：停机告警延迟 5 分钟触发，防网络抖动误报。
      // 以 last_seen 为基准（agent 实际离线时间），不是首次发现时间——
      // 否则长时离线后服务重启会把「已离线 1 小时」误判为「刚发现，等 5 分钟」。
      const downSec = (now - a.last_seen) / 1000;
      if (downSec < 300) {
        // 还没到 5 分钟，暂不告警（UI 仍显示离线状态）
        return null;
      }
      if (DOWN_ALERT_SENT.has(a.id)) return null; // 已发过，等恢复后再重置
      const st = db.getAlertState(a.id, 'offline');
      if (!st || now - st.last_sent > c.cooldown * 1000) {
        DOWN_ALERT_SENT.add(a.id);
        return sendAlertGuarded(a.id, 'offline', `[监控] ${a.name} 停机`, `客户端 ${a.name}(${a.id}) 已停机 ${Math.round(downSec / 60)} 分钟（超过 5 分钟容错），请检查。`, a.name);
      }
      return null;
    }
    // recovered -> allow future offline alerts
    db.clearAlertState(a.id, 'offline');
    DOWN_ALERT_SENT.delete(a.id); // 恢复后重置，下次停机可再告警
    const jobs = [];
    // 上线通知（S1/F1）：离线时长 ≥ 宽限期才发，防抖动刷屏；不受 muted 压制。
    // REL-07：投递成功才标记「已处理」；失败保留离线起点、下一轮 check 重试，
    // 与触发方向 sendAlertGuarded 的失败回滚对称。恢复重试无独立冷却：每轮重试
    // 直至成功（通道永久故障时两方向同样持续重试，口径对称）。
    let offlineSince = OFFLINE_SINCE.get(a.id);
    if (offlineSince === undefined && !RECOVERY_HANDLED.has(a.id)) {
      // REL-08：进程重启后内存起点丢失，回退取上一「已关闭」在线时段的 ended_at
      //（F7 已持久化）。不能用 getLastOnlineSession：syncOnlineSession 已为本次
      // 恢复新开段，那条查询会取到 ended_at=NULL 的新段。服务端长时间停机同样
      // 会被视为一段离线（口径＝服务端视角的不可见时长）。
      const last = db.getLastClosedOnlineSession(a.id);
      if (last && last.ended_at) offlineSince = last.ended_at;
    }
    if (offlineSince !== undefined) {
      const offlineSec = Math.round((now - offlineSince) / 1000);
      const markHandled = () => {
        RECOVERY_HANDLED.add(a.id);
        // 仅当起点未被新离线段覆盖时才删（防覆盖新离线段）
        if (OFFLINE_SINCE.get(a.id) === offlineSince) OFFLINE_SINCE.delete(a.id);
      };
      if (ONLINE_GRACE_SEC > 0 && offlineSec >= ONLINE_GRACE_SEC) {
        jobs.push(sendAlert(`[监控] ${a.name} 已上线`, `客户端 ${a.name}(${a.id}) 离线约 ${offlineSec}s 后恢复上报。`, 'online', { agentId: a.id, agentName: a.name })
          .then((ok) => { if (ok) markHandled(); }));
      } else {
        // 宽限期内或关闭通知：不发，但仍要标记已处理——否则内存起点清除后，
        // 回退路径会按持久化段重算出不断增长的离线时长，迟早越过宽限期补发。
        markHandled();
      }
    }
    const m = db.getLatestMetric(a.id);
    if (!m) return jobs.length ? Promise.allSettled(jobs) : null;
    // 采样窗口判定（S1/F1）：recent 为 DESC（新→旧），反转为 ASC 后
    // 最后一个元素才是「当前」样本（旧实现 vals[length-1] 实为最旧样本）。
    const windowRows = db.getRecentMetrics(a.id, WINDOW_SAMPLES);
    const checkMetric = (type, field, limit, unit, label) => {
      // 指标类静音：muted 只压制 cpu/mem/disk/temp，经营告警永不静音。
      if (c.muted) return;
      const vals = windowRows.slice().reverse()
        .map((r) => ({ v: r[field], known: typeof r[field] === 'number' }))
        .filter((s) => s.known)
        .map((s) => s.v);
      // known 语义：缺数据样本排除；已知样本不足 2 个 → 本轮不判定（不触发也不恢复）。
      if (vals.length < MIN_KNOWN_SAMPLES) return;
      const exceed = vals.filter((v) => v >= limit).length;
      const below = vals.length - exceed;
      const cur = vals[vals.length - 1];
      const st = db.getAlertState(a.id, type);
      if (exceed / vals.length >= TRIGGER_RATIO) {
        if (!st || now - st.last_sent > c.cooldown * 1000) {
          const detail = LEGACY_SUSTAIN_MODE
            ? `连续 ${vals.length} 个采样 ≥ ${limit}${unit}（当前 ${cur.toFixed(1)}${unit}）`
            : `${vals.length} 个采样中 ${exceed} 个 ≥ ${limit}${unit}（当前 ${cur.toFixed(1)}${unit}）`;
          jobs.push(alertThreshold(a, type, `${label} ${detail}`, now, c.cooldown));
        }
      } else if (st && below / vals.length >= TRIGGER_RATIO) {
        // 持续低于阈值：发一次"已恢复"。REL-07：投递成功才清 state，失败保留
        // → 下轮仍低于阈值时重试；若指标回升，触发路径按 st.last_sent 冷却，语义不变。
        // 恢复与对应指标同事件组投递（不设独立 recovery 事件，避免 '*' 组重复投递）
        jobs.push(sendAlert(`[监控] ${a.name} ${label} 已恢复`, `客户端 ${a.name}(${a.id}) ${label} 已回落至 ${limit}${unit} 以下（当前 ${cur.toFixed(1)}${unit}）。`, type, { agentId: a.id, agentName: a.name })
          .then((ok) => { if (ok) db.clearAlertState(a.id, type); }));
      }
    };
    checkMetric('cpu', 'cpu', c.cpuAlert, '%', 'CPU');
    checkMetric('mem', 'mem_pct', c.memAlert, '%', '内存');
    // 审查 E6：补磁盘/温度告警（disk_pct/temp 一直采集，此前无规则）
    checkMetric('disk', 'disk_pct', c.diskAlert, '%', '磁盘');
    checkMetric('temp', 'temp', c.tempAlert, '°C', '温度');
    return Promise.allSettled(jobs);
  } catch (e) {
    // 单个 agent 异常（如 DB 读取失败）不应中断其余 agent 的告警检查
    console.error(`[alerts] check failed for agent ${a.id}:`, e.message);
    return null;
  }
}

// 重入保护：check 是 async 的，而 setInterval 会周期性触发。若上一轮因等待 SMTP/Telegram
// 尚未结束（节点多或通知通道超时时可能发生），本轮直接跳过，避免并发叠加放大负载。
let checkRunning = false;

async function check() {
  if (checkRunning) {
    console.warn('[alerts] 上一轮检查尚未结束，跳过本次触发（节点数增长或通知通道超时时可能看到）');
    return false;
  }
  checkRunning = true;
  const t0 = Date.now();
  try {
    // 待确认 agent 尚未获准上报，不参与告警（审查 G4，否则被误判"离线"刷误报）
    const agents = db.getMonitoredAgents();
    const now = Date.now();
    // S1/F1：覆盖表一次预取，避免逐节点 N×2 查询；阈值解析链在 checkAgent 内完成。
    const ctx = {
      global: db.resolveAlertThresholds(),
      groupCache: new Map(db.listGroupAlertOverrides().map((r) => [r.grp, r])),
      nodeCache: new Map(db.listAlertOverrides().map((r) => [r.agent_id, r]))
    };
    // 清理已删除节点的内存离线起点与恢复标记，防 Map/Set 无界增长。
    const alive = new Set(agents.map((a) => a.id));
    for (const k of OFFLINE_SINCE.keys()) if (!alive.has(k)) OFFLINE_SINCE.delete(k);
    for (const k of RECOVERY_HANDLED) if (!alive.has(k)) RECOVERY_HANDLED.delete(k);
    // 限并发而非全并发：SMTP 普遍有速率/连接限制，100 台同时离线时一次性并发易被拒收。
    const CONCURRENCY = Math.max(1, Number(process.env.ALERT_CONCURRENCY || 8));
    for (let i = 0; i < agents.length; i += CONCURRENCY) {
      await Promise.allSettled(agents.slice(i, i + CONCURRENCY).map((a) => checkAgent(a, now, null, ctx)));
    }
    console.log(`[alerts] check done: ${agents.length} agents in ${Date.now() - t0}ms`);
    return true;
  } finally {
    checkRunning = false;
  }
}

// 检查节点到期预警：白嫖(cycle=0)跳过；临期(<=7天)或已过期触发，冷却 24h。
async function checkExpiringAgents(now) {
  const agents = db.getMonitoredAgents();
  for (const a of agents) {
    try {
      // 白嫖节点无到期概念，跳过
      if (a.billing_cycle === 0) continue;
      if (!a.expire_at) continue;
      const days = daysUntil(a.expire_at);
      if (days == null) continue;
      if (days <= 7) {
        // 审查 E4：已过期改独立终态——单独 type + 7 天冷却。此前已过期节点与
        // 临期共用 24h 冷却，"已过期 N 天"每 24h 永动且 N 无限增长；恢复有效期
        // 则清除终态，允许未来重新提醒。
        const expired = days < 0;
        const type = expired ? 'expired' : 'expire';
        const cooldownMs = expired ? 7 * 24 * 3600 * 1000 : 24 * 3600 * 1000;
        const st = db.getAlertState(a.id, type);
        if (!st || now - st.last_sent > cooldownMs) {
          const when = expired ? '已过期' : `将于 ${days} 天后到期`;
          await sendAlertGuarded(a.id, type,
            `[监控] ${a.name} ${expired ? '已过期' : '即将到期'}`,
            `客户端 ${a.name}(${a.id}) ${when}${expired ? '' : `，到期日 ${a.expire_at}`}。请及时处理续费或下线，避免服务中断。`, a.name);
        }
        if (!expired) db.clearAlertState(a.id, 'expired');
      } else {
        // 远离到期则清除状态，允许未来再次提醒
        db.clearAlertState(a.id, 'expire');
        db.clearAlertState(a.id, 'expired');
      }
    } catch (e) {
      console.error(`[alerts] checkExpiringAgents failed for ${a.id}:`, e.message);
    }
  }
}

// 检查月流量配额：基于 metrics 最近一条的 net_rx_month+net_tx_month（字节），超 monthly_quota_gb 触发，冷却 24h。
async function checkTrafficQuota(now) {
  const agents = db.getMonitoredAgents();
  const GIB = 1024 * 1024 * 1024;
  for (const a of agents) {
    try {
      if (!a.monthly_quota_gb || a.monthly_quota_gb <= 0) continue;
      const m = db.getLatestMetric(a.id);
      if (!m) continue;
      const usedGb = ((Number(m.net_rx_month) || 0) + (Number(m.net_tx_month) || 0)) / GIB;
      // P3/E5：Go 节点月值已由服务端累加器回写，继续用“服务端速率积分 vs 月值”会变成自校验；
      // 双源交叉校验仅保留给 legacy（Python/无计数器）节点。Go 节点直接清除旧 traffic_untrusted 状态。
      try {
        if (db.hasTrafficCounter(a.id)) {
          db.clearAlertState(a.id, 'traffic_untrusted');
        } else {
          const est = db.trafficEstimateBucketed(a.id, now - 30 * 86400000);
          const estGb = (est.rx + est.tx) / GIB;
          if (estGb > 1 && usedGb < estGb * 0.5) {
            const st = db.getAlertState(a.id, 'traffic_untrusted');
            if (!st || now - st.last_sent > 24 * 3600 * 1000) {
              await sendAlertGuarded(a.id, 'traffic_untrusted',
                `[监控] ${a.name} 月流量计数不可信`,
                `客户端 ${a.name}(${a.id}) 上报本月 ${usedGb.toFixed(2)}GB，服务端按速率积分估算约 ${estGb.toFixed(2)}GB，偏差过大——可能接口计数已重置或本地状态丢失，配额告警可能漏报，请人工核对。`, a.name);
            }
          } else {
            db.clearAlertState(a.id, 'traffic_untrusted');
          }
        }
      } catch { /* 交叉校验失败不影响配额主流程 */ }
      if (usedGb >= a.monthly_quota_gb) {
        const st = db.getAlertState(a.id, 'quota');
        if (!st || now - st.last_sent > 24 * 3600 * 1000) {
          await sendAlertGuarded(a.id, 'quota',
            `[监控] ${a.name} 月流量超额`,
            `客户端 ${a.name}(${a.id}) 本月已用 ${usedGb.toFixed(2)} GB，超过配额 ${a.monthly_quota_gb} GB。请关注是否产生额外费用或被限速。`, a.name
          );
        }
      } else {
        db.clearAlertState(a.id, 'quota');
      }
    } catch (e) {
      console.error(`[alerts] checkTrafficQuota failed for ${a.id}:`, e.message);
    }
  }
}

// 检查探测目标 TLS 证书剩余天数（F4）：数据取最近一条 metrics.probes 快照。
//
// cert_days 是「上报时刻」的剩余天数，必须按上报时间衰减——否则：
//   - 一份旧快照会在阈值内每 24h 重复告警（证书已续签也照报）；
//   - 数据库停写（容量保险丝）时快照停在过去，不衰减就永远算不出真实剩余天数。
// 任一目标触发即发一条聚合告警（含全部待处理目标），恢复（全部高于阈值）清 state。
async function checkCertExpiry(now) {
  for (const a of db.getMonitoredAgents()) {
    try {
      const m = db.getLatestMetric(a.id);
      if (!m || !m.probes) continue;
      let probes;
      try { probes = JSON.parse(m.probes); } catch { continue; }
      if (!probes || typeof probes !== 'object') continue;

      const elapsedDays = Math.max(0, Math.floor((now - (m.ts || now)) / 86400000));
      const warned = [];
      for (const [label, p] of Object.entries(probes)) {
        if (!p || typeof p !== 'object' || typeof p.cert_days !== 'number') continue;
        const left = Math.max(0, p.cert_days - elapsedDays);
        if (left <= CERT_WARN_DAYS) warned.push({ label, left });
      }
      if (!warned.length) {
        db.clearAlertState(a.id, 'cert');
        continue;
      }

      const st = db.getAlertState(a.id, 'cert');
      if (st && now - st.last_sent <= 24 * 3600 * 1000) continue;
      const detail = warned
        .map((w) => `${w.label}（剩 ${w.left} 天${w.left === 0 ? '，已过期或当天到期' : ''}）`)
        .join('、');
      await sendAlertGuarded(a.id, 'cert',
        `[监控] ${a.name} TLS 证书即将到期`,
        `客户端 ${a.name}(${a.id}) 的探测目标证书剩余天数已低于 ${CERT_WARN_DAYS} 天：${detail}。请及时续签，避免 HTTPS 探测与应用访问中断。`,
        a.name);
    } catch (e) {
      console.error(`[alerts] checkCertExpiry failed for ${a.id}:`, e.message);
    }
  }
}

function notifyStatus() {
  // S1/F2：渠道状态由 notify 统一计算（含 webhook 数量、启用组数）。
  return notify.notifyStatus();
}

let timer = null;
let dailyTimer = null;
// 审查 D2：daily 任务同样加重入保护（此前只有主 check 有）——慢 SMTP 下多轮
// 叠加会重复发信。跳过轮次计数写日志，便于观测通道健康状况。
let dailyRunning = false;
let dailySkips = 0;
async function runDailyChecks() {
  if (dailyRunning) {
    dailySkips++;
    console.warn(`[alerts] 上一轮 daily 检查尚未结束，跳过本次（累计跳过 ${dailySkips} 次）`);
    return;
  }
  dailyRunning = true;
  const now = Date.now();
  try {
    try { await checkExpiringAgents(now); } catch (e) { console.error('[alerts] checkExpiringAgents error:', e.message); }
    try { await checkTrafficQuota(now); } catch (e) { console.error('[alerts] checkTrafficQuota error:', e.message); }
    try { await checkCertExpiry(now); } catch (e) { console.error('[alerts] checkCertExpiry error:', e.message); }
  } finally {
    dailyRunning = false;
  }
}
// 审查 E2：离线阈值 vs 观测上报间隔的一致性自检（启动时执行一次）。
// 服务端无法读取 agent 侧 SLOW_INTERVAL（agent 侧 env），改用观测到的相邻 ts 中位数：
// 阈值 < 2× 观测间隔时平稳期必然周期性误报离线——显式告警而非静默误报。
function checkOfflineThresholdSanity() {
  let offlineSec;
  try { offlineSec = db.resolveAlertThresholds().offline_sec; } catch { return; }
  for (const a of db.getMonitoredAgents()) {
    let sec;
    try { sec = db.observedIntervalSec(a.id); } catch { continue; }
    if (sec && offlineSec < sec * 2) {
      console.warn(`[alerts] 离线阈值 ${offlineSec}s 小于 agent ${a.name}(${a.id}) 观测上报间隔 ${sec}s 的 2 倍——平稳期将周期性误报离线。请调大「设置中心离线阈值」或 OFFLINE_THRESHOLD_SEC。`);
    }
  }
}
function start() {
  // F7：启动时清理在线时段（崩溃安全）——孤儿 session 删除；无法继续的上报
  // 证明「还活着」的 open session 关闭到 last_seen，避免一次崩溃留下永久 open 段。
  try {
    const r = db.cleanupOnlineSessions();
    if (r.removed || r.closed) console.log(`[alerts] online sessions cleaned: removed=${r.removed} closed=${r.closed}`);
  } catch (e) {
    console.error('[alerts] cleanupOnlineSessions error:', e.message);
  }
  // 检查节奏同样按生效的离线阈值推导（阈值收敛后与告警判定同源）
  let offlineSec = 60;
  try { offlineSec = db.resolveAlertThresholds().offline_sec; } catch {}
  const interval = Math.max(10000, (offlineSec * 1000) / 2);
  // unref：定时器不阻止进程退出（对集成测试进程尤其重要）
  timer = setInterval(check, interval);
  timer.unref();
  // 到期/流量为低频事件，每 6 小时检查一次即可，避免与秒级 check 互相干扰。
  dailyTimer = setInterval(runDailyChecks, 6 * 3600 * 1000);
  dailyTimer.unref();
  // 启动后立即跑一次，确保配置生效无需等 6h。
  runDailyChecks();
  // 审查 E2：阈值 vs 观测间隔一致性自检（显式告警，不阻断启动）
  try { checkOfflineThresholdSanity(); } catch { /* 自检失败不影响主流程 */ }
  console.log('[alerts] checker started');
}

function stop() { if (timer) clearInterval(timer); if (dailyTimer) clearInterval(dailyTimer); }

// 导出 check / checkAgent：便于单测与手动排查（此前未导出，只能靠定时触发观察）。
// checkAgent 供 E1（连续 N 采样 / 恢复通知）与 E6（disk/temp 告警）的回归断言直接驱动。
module.exports = {
  start, stop, check, checkAgent, sendAlert, notifyStatus, checkExpiringAgents, checkTrafficQuota, checkCertExpiry,
  resolveAgentThresholds,
  // 供测试断言窗口配置（S1/F1）
  getAlertWindowConfig: () => ({
    window: WINDOW_SAMPLES,
    ratio: TRIGGER_RATIO,
    legacy: LEGACY_SUSTAIN_MODE
  })
};
