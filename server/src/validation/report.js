'use strict';
// 上报负载校验（原 validate.js 主体，纯函数，无 I/O）。
const { validateMetricPayload } = require('../metric-schema');
const { num, optNum, optInt, str } = require('./common');

// Report payload validation. Rejects malformed/implausible data.
const validateReport = (b) => {
  if (typeof b !== 'object' || b === null) return null;
  const netValid = b.net_valid === false;
  const metrics = validateMetricPayload(b);
  if (netValid) {
    metrics.net_rx_rate = null;
    metrics.net_tx_rate = null;
  }
  return {
    // metrics 指标列（cpu/mem/disk/load/net/uptime/temp/swap/进程数/间隔）的裁剪区间
    // 由 metric-schema.js 统一定义，避免上报校验与建表列维护两套数字。
    ...metrics,
    net_valid: !netValid,
    // CPU 核数（§9 T18）：1–1024 的整数；非法或缺省 → 0（"未上报"，不可当 1 用）
    cores: Math.floor(num(b.cores, 1, 1024) || 0),
    // P1 流量口径：绝对计数器与重置日仅 Go 端上报；缺字段=null（legacy），超限=null（退回 legacy 透传）。
    net_rx: optNum(b.net_rx, 0, Number.MAX_SAFE_INTEGER),
    net_tx: optNum(b.net_tx, 0, Number.MAX_SAFE_INTEGER),
    month_rotate: optInt(b.month_rotate, 0, 31),
    // S1：接口集指纹（bootID/digest）。必须**恒返回字符串**：
    //   - undefined 会让 upsertTrafficState 绑定时抛 TypeError（每轮 flush 崩一次）；
    //   - '' !== undefined 又会让老 agent 每报都进异常分支（永不累加）。
    // 字符集刻意不含 {}：Windows GUID 在 agent 侧拼 bootID 前已 Trim 花括号，
    // 放宽会让同一台机器带/不带花括号产生两个 epoch、周期性触发基线对齐。
    // 字母仅放行小写 w：Windows 去 MachineGuid 后 boot 段是 w<开机秒>（bootid_windows.go），
    // 不放行会让 epoch 永远归空、unseenBoot/epochChanged 在 Windows 上失效。
    net_epoch: (() => {
      const s = str(b.net_epoch, 80);
      return /^[0-9a-fA-Fw@/_-]*$/.test(s) ? s : '';
    })(),
    // V.1 构建元信息（agent_meta，可选）。缺失即全空 = 「未知」，绝不因缺字段拒绝上报。
    // 三个字段各自严格清洗：sha 必须 7–40 hex（防注入进后续 URL/脚本拼接）、
    // time 必须 UTC RFC3339、platform 白名单字形 goos-goarch。
    agent_meta: (() => {
      const a = b.agent_meta;
      if (!a || typeof a !== 'object' || Array.isArray(a)) return null;
      const sha = String(a.build_sha || '').toLowerCase();
      const tm = String(a.build_time || '');
      const pf = String(a.platform || '').toLowerCase();
      return {
        version: str(a.version, 32),
        build_sha: /^[0-9a-f]{7,40}$/.test(sha) ? sha : '',
        build_time: /^\d{4}-\d{2}-\d{2}T[\d:]+Z$/.test(tm) ? tm : '',
        platform: /^[a-z0-9]{2,10}-[a-z0-9]{2,10}$/.test(pf) ? pf : '',
      };
    })(),
    // 网络质量自测结果（固定公共目标，Agent 本地写死，服务端不可下发）。
    // 校验为受控对象：键≤8、label≤24 字符，值含 ms(0..100000 或 null) 与 ok(bool)。
    probes: (() => {
      const p = b.probes;
      if (!p || typeof p !== 'object' || Array.isArray(p)) return '{}';
      const out = {};
      let n = 0;
      for (const k of Object.keys(p)) {
        if (n >= 8) break;
        if (typeof k !== 'string' || k.length > 24) continue;
        const v = p[k];
        if (!v || typeof v !== 'object') continue;
        const ms = (v.ms === null || v.ms === undefined) ? null : num(v.ms, 0, 100000);
        // S3 三态：正常 {number,true,0-100} / 不可达 {null,false,100} / 无采样 {null,null,null}。
        // 无采样（解析超时等）必须保留 null，不能压成 100——否则 DNS 故障期会被显示成
        // 100% 丢包，且 AI 日报把它计成失败样本。
        let loss;
        if (v.loss === null) loss = null;
        else if (v.loss === undefined) loss = v.ok === false ? 100 : (v.ok === null || v.ok === undefined ? null : 0);
        else loss = Math.round(num(v.loss, 0, 100));
        let ok = (v.ok === null || v.ok === undefined) ? null : v.ok === true;
        if (ms === null && loss === null) ok = null;
        else if (ok === null) ok = loss === 100 ? false : (ms !== null ? true : null);
        // F4：探测类型 + HTTP 状态码 + TLS 剩余天数。
        // 三项都是可选，非法值降级为缺省（不因单个字段丢掉整条探测结果）。
        // type 只在 http 时落库：tcp 是缺省语义，写入会让全部历史行的 JSON 变长，
        // 也破坏既有「{ms,ok,loss}」形状（security.test.js 锁死了老格式）。
        const code = optInt(v.code, 100, 599);
        const certDays = optInt(v.cert_days, 0, 3650);
        out[k] = { ms, ok, loss };
        if (v.type === 'http') out[k].type = 'http';
        if (code !== null) out[k].code = code;
        if (certDays !== null) out[k].cert_days = certDays;
        n++;
      }
      return JSON.stringify(out);
    })(),
    os: str(b.os, 200),
    hostname: str(b.hostname, 200),
    // 多盘使用率（可选）：Agent 遍历 /proc/mounts 上报，每项含 mount/used/total/pct。
    // 宽松校验，非法项丢弃，最多 32 块盘，避免异常负载撑爆数据库。
    disks: (() => {
      const d = b.disks;
      if (!Array.isArray(d)) return '[]';
      const out = [];
      for (const it of d) {
        if (!it || typeof it !== 'object') continue;
        const mount = typeof it.mount === 'string' ? it.mount.slice(0, 200) : '';
        const used = num(it.used, 0, 1024 * 1024 * 1024 * 1024 * 1024);
        const total = num(it.total, 0, 1024 * 1024 * 1024 * 1024 * 1024);
        const pct = num(it.pct, 0, 100);
        if (used === null || total === null || pct === null) continue;
        out.push({ mount, used, total, pct: +pct.toFixed(2) });
        if (out.length >= 32) break;
      }
      return JSON.stringify(out);
    })()
  };
};

module.exports = { validateReport };
