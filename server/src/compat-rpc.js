'use strict';
// 第三方主题 JSON-RPC 2.0 网关聚合入口（2026-12-09 拆分，导出签名保持不变）。
// 子模块：util（公共判定）、ping（探针记录/统计）、records（负载记录/节点过滤）、
// meta（方法表注册与响应构造）、transport（请求校验与批量分发）。
const {
  handleRpc: _handleRpc, registerMethod: _registerMethod,
  METHODS: _METHODS, HEAVY_METHODS: _HEAVY_METHODS, MAX_HEAVY_PER_BATCH: _MAX_HEAVY_PER_BATCH,
} = require('./compat-rpc/meta');
const { officialPingTasks: _officialPingTasks } = require('./compat-rpc/ping');
const { rpcMiddleware: _rpcMiddleware } = require('./compat-rpc/transport');

module.exports = {
  handleRpc: _handleRpc,
  registerMethod: _registerMethod,
  rpcMiddleware: _rpcMiddleware,
  METHODS: _METHODS,
  HEAVY_METHODS: _HEAVY_METHODS,
  MAX_HEAVY_PER_BATCH: _MAX_HEAVY_PER_BATCH,
  officialPingTasks: _officialPingTasks,
};
