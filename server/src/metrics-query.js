'use strict';
// metrics-query.js —— 应用层 MetricsQuery（Q2-1）。
//
// 目标：让协议层（compat/compat-rpc/routes）只依赖查询语义，不感知 Worker、
// Merge 和水位实现。heavyQuery 的 Worker/主线程回退对调用方透明。
//
// 构造时注入 heavyQuery 函数（由 db.js 或测试提供），不直接 require heavy-db，
// 避免协议层→存储实现层的直连。
//
// diskTrend 留在 AI 专用查询（db.js 的 heavyQuerySync 已有 diskTrendAll），
// 不进入本模块——AI 是独立消费者，不是协议层。

/**
 * @param {Function} heavyQuery - (fn, args) => Promise<any>，Worker 或主线程回退
 */
function createMetricsQuery(heavyQuery) {
  if (typeof heavyQuery !== 'function') {
    throw new Error('createMetricsQuery requires a heavyQuery function');
  }

  return {
    /** 单节点负载时序（untilTs 可选） */
    loadOne(agentId, sinceTs, maxPoints, untilTs) {
      return heavyQuery('loadOne', agentId, sinceTs, maxPoints, untilTs);
    },

    /** 全部节点负载时序（untilTs 可选） */
    loadAll(sinceTs, maxPoints, untilTs) {
      return heavyQuery('loadAll', sinceTs, maxPoints, untilTs);
    },

    /** 单节点探测时序（untilTs 可选） */
    probesOne(agentId, sinceTs, maxPoints, untilTs) {
      return heavyQuery('probesOne', agentId, sinceTs, maxPoints, untilTs);
    },

    /** 全部节点探测时序 */
    probesAll(sinceTs, maxPoints) {
      return heavyQuery('probesAll', sinceTs, maxPoints);
    },

    /** 全部节点 sparkline 采样（untilTs 可选） */
    sparklinesAllSampled(sinceTs, maxPoints, untilTs) {
      return heavyQuery('sparklinesAllSampled', sinceTs, maxPoints, untilTs);
    },

    /** 集群平均（spanMs 为时间跨度） */
    clusterAvg(sinceTs, spanMs, maxPoints) {
      return heavyQuery('clusterAvg', sinceTs, spanMs, maxPoints);
    },
  };
}

// 默认实例：内部使用 heavyQuery（Worker/主线程回退对调用方透明）。
// 协议层只依赖本模块的 loadOne/loadAll/probesOne/probesAll/sparklinesAllSampled/clusterAvg，
// 不感知 heavyQuery/Worker/merge 等存储实现细节。
const { heavyQuery } = require('./heavy-db');
const metricsQuery = createMetricsQuery(heavyQuery);

module.exports = { createMetricsQuery, metricsQuery };
