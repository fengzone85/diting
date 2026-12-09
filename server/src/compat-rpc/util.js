'use strict';
// 兼容 RPC 公共小工具（自 compat-rpc.js 机械搬移，行为零变化）。

const db = require('../db');

function clamp(v, min, max) {
  return Math.max(min, Math.min(v, max));
}

// 公开可见性：RPC 与 REST 共用同一判定——隐藏（hidden）或待确认（pending）的节点
// 对游客不可见。返回 null 表示不可访问，调用方按空结果处理，避免暴露节点是否存在。
function publicAgentId(id) {
  if (!id) return null;
  return db.getPublicAgent(String(id)) ? String(id) : null;
}

module.exports = { clamp, publicAgentId };
