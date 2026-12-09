'use strict';
// 兼容 RPC 传输层：请求校验与批量分发（自 compat-rpc.js 机械搬移，行为零变化）。

const { publicOpen } = require('../compat');
const {
  handleRpc, rpcSuccess, rpcError, HEAVY_METHODS, MAX_RPC_BATCH, MAX_HEAVY_PER_BATCH,
} = require('./meta');

// 官方请求体校验（上游/pkg/rpc/request.go:34-45）：版本必须为 2.0、method 非空。
function validateRpcMessage(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return 'invalid request';
  if (msg.jsonrpc !== '2.0') return 'invalid jsonrpc version';
  if (typeof msg.method !== 'string' || !msg.method.trim()) return 'method required';
  return null;
}

function rpcMiddleware(req, res) {
  if (!publicOpen()) {
    return res.status(403).json({ status: 'error', message: 'public page disabled' });
  }
  // Express 已通过 express.json() 中间件解析 body 到 req.body。
  // 切勿再用 req.on('data')/'end' 读 stream——stream 已被 Express 消费，
  // 'end' 事件不会再触发，会导致请求永久挂起。
  const body = req.body;
  const messages = Array.isArray(body) ? body : [body];
  // 请求体校验阶段：任一条校验失败 → 整批拒（官方 parse.go:22-56），
  // 且官方返回 HTTP 400（transport.go:129），不是 diting 此前的 200。
  if (messages.length === 0) return res.status(400).json(rpcError(null, -32600, 'empty batch'));
  if (messages.length > MAX_RPC_BATCH) return res.status(400).json(rpcError(null, -32600, 'batch too large'));
  let heavyCount = 0;
  for (const msg of messages) {
    const err = validateRpcMessage(msg);
    if (err) return res.status(400).json(rpcError(null, -32600, err));
    if (HEAVY_METHODS.has(msg.method)) heavyCount++;
  }
  // E2：heavy 配额超限 → 整批拒（与批校验同语义 -32600/400），不做部分执行，
  // 避免攻击者用「轻+重混批」绕过，也避免半批结果让主题难以对账。
  if (heavyCount > MAX_HEAVY_PER_BATCH) {
    return res.status(400).json(rpcError(null, -32600, 'too many heavy queries in batch'));
  }
  // 方法执行阶段：逐条独立 dispatch，错误只落在自身的 error 对象上（transport.go:133-141）。
  // notification（无 id）也回包：response.go 注释说不回，但 servePost 无条件 append，
  // 以实现为准（方案 A4 登记「注释与实现不一致」）。
  const dispatchOne = (msg) => handleRpc(msg.method, msg.params).then(
    (result) => rpcSuccess(msg.id, result),
    (err) => rpcError(msg.id, err?.code || -32603, err?.message || 'internal error')
  );
  Promise.all(messages.map(dispatchOne)).then((responses) => {
    // 官方按 responses 长度决定形状：1 条返单对象，多条返数组。
    res.status(200).json(responses.length === 1 ? responses[0] : responses);
  });
}

module.exports = { validateRpcMessage, rpcMiddleware };
