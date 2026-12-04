'use strict';
// realtime.js —— 实时传输层（Batch 3B）。
//
// 从 server.js 抽出 WS/SSE 连接状态、限流、背压、广播、清理与 JSON-RPC dispatcher。
// server.js 不再直接管理 wsConns/sseConns/wsHits/sseHits/clientsSockets、
// 广播定时器、RPC 令牌桶及 publicSnapStr/statusSnapStr 等实时快照状态。
//
// 分层：
//   - 连接状态机（本文件）：per-IP 限流、并发控制、广播定时器、清理
//   - 传输协议：WS（noServer WSS + upgrade 分发）、SSE（text/event-stream）
//   - RPC dispatcher：JSON-RPC 2.0 解析、令牌桶、错误信封
//
// 导出 createRealtime() 工厂：注入依赖，便于测试与模块级 close() 清理。

const { rateLimitTouch } = require('./ratelimit');

const WS_MAX_CONCURRENT = 5;
const WS_MAX_PER_MIN = 20;
const WS_RPC_BURST = 20;
const WS_RPC_REFILL_PER_SEC = 10;
const WS_RPC_MAX_VIOLATIONS = 100;
const SSE_MAX_CONCURRENT = 5;
const SSE_MAX_PER_MIN = 20;
const SSE_MAP_CAP = 10000;
const SSE_MAX_BUFFER_BYTES = 16 * 1024 * 1024;

/**
 * @param {Object} deps
 * @param {Function} deps.db - db 门面（getUiSettings）
 * @param {Function} deps.compatSnapshot - () => string（已序列化的公开快照）
 * @param {Function} deps.compatStatus - () => object（节点最新状态）
 * @param {Function} deps.handleRpc - (method, params) => Promise<any>
 * @param {Function} deps.trustProxyResolved - (sockAddr) => boolean
 * @param {Function} deps.wsClientIp - (req) => string（可注入，便于测试）
 */
function createRealtime(deps) {
  const { db, compatSnapshot, compatStatus, handleRpc, trustProxyResolved } = deps;

  // ---- 连接状态 ----
  const wsConns = new Map();     // ip -> Set(ws)
  const wsHits = new Map();      // ip -> { reset, count }
  const sseConns = new Map();    // ip -> Set(res)
  const sseHits = new Map();     // ip -> { reset, count }
  const clientsSockets = new Set();

  // ---- 共享快照 ----
  let publicSnapStr = '';
  let statusSnapStr = '';

  function refreshPublicSnapshot() {
    try { publicSnapStr = compatSnapshot(); } catch { /* 保留上次快照 */ }
  }
  function refreshStatusSnapshot() {
    try {
      statusSnapStr = JSON.stringify({ jsonrpc: '2.0', result: compatStatus(), id: null });
    } catch { /* 保留上次快照 */ }
  }

  // ---- IP 提取 ----
  function wsClientIp(req) {
    if (deps.wsClientIp) return deps.wsClientIp(req);
    const sock = (req.socket && req.socket.remoteAddress) || 'unknown';
    if (typeof trustProxyResolved === 'function' && trustProxyResolved(sock)) {
      const real = req.headers['x-real-ip'];
      if (real) return String(real).trim();
    }
    return sock;
  }

  // ---- WS 限流 ----
  function wsRateLimit(ip) {
    if (!rateLimitTouch(wsHits, ip, 60000, WS_MAX_PER_MIN)) return false;
    let set = wsConns.get(ip);
    if (!set) { set = new Set(); wsConns.set(ip, set); }
    if (set.size >= WS_MAX_CONCURRENT) return false;
    return set;
  }

  // ---- SSE 限流 ----
  function sseRateLimit(ip) {
    const now = Date.now();
    if (sseHits.size >= SSE_MAP_CAP) {
      for (const [k, v] of sseHits) { if (now > v.reset) sseHits.delete(k); }
      if (sseHits.size >= SSE_MAP_CAP) return false;
    }
    let rec = sseHits.get(ip);
    if (!rec || now > rec.reset) rec = { reset: now + 60000, count: 0 };
    rec.count++;
    sseHits.set(ip, rec);
    if (rec.count > SSE_MAX_PER_MIN) return false;
    let set = sseConns.get(ip);
    if (!set) { set = new Set(); sseConns.set(ip, set); }
    if (set.size >= SSE_MAX_CONCURRENT) return false;
    return set;
  }

  // ---- WS 连接公共逻辑 ----
  function attachCommon(ws, req) {
    ws.on('error', () => {});
    if (!db.getUiSettings().public_enabled) {
      try { ws.close(1008, 'public disabled'); } catch {}
      return;
    }
    const ip = wsClientIp(req);
    const set = wsRateLimit(ip);
    if (!set) {
      try { ws.close(1008, 'rate limited'); } catch {}
      return;
    }
    set.add(ws);
    return set;
  }

  // ---- 定时器 ----
  let publicSnapTimer = null;
  let statusSnapTimer = null;
  let clientsBroadcastTimer = null;

  function startTimers() {
    publicSnapTimer = setInterval(refreshPublicSnapshot, 5000);
    publicSnapTimer.unref?.();
    refreshPublicSnapshot();

    statusSnapTimer = setInterval(refreshStatusSnapshot, 5000);
    statusSnapTimer.unref?.();
    refreshStatusSnapshot();

    clientsBroadcastTimer = setInterval(() => {
      if (!publicSnapStr) return;
      for (const c of clientsSockets) {
        try { c.send(publicSnapStr); } catch {}
      }
    }, 5000);
    clientsBroadcastTimer.unref?.();
  }

  function stopTimers() {
    if (publicSnapTimer) { clearInterval(publicSnapTimer); publicSnapTimer = null; }
    if (statusSnapTimer) { clearInterval(statusSnapTimer); statusSnapTimer = null; }
    if (clientsBroadcastTimer) { clearInterval(clientsBroadcastTimer); clientsBroadcastTimer = null; }
  }

  // ---- WS 路由 ----
  function attachWss(wss) {
    // /api/clients：社区主题公开快照
    wss.on('connection', (ws, req, pathname) => {
      if (pathname !== '/api/clients') return;
      const set = attachCommon(ws, req);
      if (!set) return;
      const send = () => { if (publicSnapStr) { try { ws.send(publicSnapStr); } catch {} } };
      clientsSockets.add(ws);
      send();
      ws.on('message', () => send());
      ws.on('close', () => {
        clientsSockets.delete(ws);
        set.delete(ws);
        if (set.size === 0) wsConns.delete(wsClientIp(req));
      });
    });

    // /api/rpc2：社区主题 JSON-RPC 网关
    wss.on('connection', (ws, req, pathname) => {
      if (pathname !== '/api/rpc2') return;
      const set = attachCommon(ws, req);
      if (!set) return;

      const pushStatus = () => { if (statusSnapStr) { try { ws.send(statusSnapStr); } catch {} } };
      pushStatus();

      let rpcTokens = WS_RPC_BURST;
      let rpcLastRefill = Date.now();
      let rpcViolations = 0;

      ws.on('message', (data) => {
        const now = Date.now();
        rpcTokens = Math.min(WS_RPC_BURST, rpcTokens + (now - rpcLastRefill) / 1000 * WS_RPC_REFILL_PER_SEC);
        rpcLastRefill = now;
        if (rpcTokens < 1) {
          rpcViolations++;
          if (rpcViolations > WS_RPC_MAX_VIOLATIONS) {
            try { ws.close(1008, 'rate limited'); } catch {}
            return;
          }
          try { ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'rate limited' }, id: null })); } catch {}
          return;
        }
        rpcTokens -= 1;
        let msg = null;
        try {
          msg = JSON.parse(data.toString());
        } catch {
          try { ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null })); } catch {}
          return;
        }
        if (Array.isArray(msg)) {
          try { ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: -32600, message: 'batch not supported over WebSocket' }, id: null })); } catch {}
          return;
        }
        Promise.resolve()
          .then(() => handleRpc(msg.method, msg.params))
          .then((result) => {
            try { ws.send(JSON.stringify({ jsonrpc: '2.0', result, id: msg.id })); } catch {}
          })
          .catch((err) => {
            try {
              ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: err.code || -32603, message: err.message || 'error' }, id: msg ? msg.id : null })); } catch {}
          });
      });

      ws.on('close', () => {
        set.delete(ws);
        if (set.size === 0) wsConns.delete(wsClientIp(req));
      });
    });
  }

  // ---- SSE 端点 ----
  function attachSse(app) {
    app.get('/api/clients/sse', (req, res) => {
      if (!db.getUiSettings().public_enabled) {
        return res.status(403).json({ status: 'error', message: 'public page disabled' });
      }
      const ip = wsClientIp(req);
      const set = sseRateLimit(ip);
      if (!set) {
        return res.status(429).json({ status: 'error', message: 'too many sse connections' });
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      let timer = null;
      let closed = false;
      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (timer) clearInterval(timer);
        set.delete(res);
        if (set.size === 0) sseConns.delete(ip);
      };
      const send = () => {
        if (closed || res.writableEnded || !publicSnapStr) return;
        let ok;
        try { ok = res.write('data: ' + publicSnapStr + '\n\n'); } catch { ok = false; }
        if (!ok && res.socket && res.socket.writableLength > SSE_MAX_BUFFER_BYTES) {
          try { res.destroy(); } catch {}
          cleanup();
        }
      };
      send();
      timer = setInterval(send, 5000);
      req.on('close', cleanup);
      res.on('close', cleanup);
      set.add(res);
    });
  }

  // ---- 升级分发 ----
  function attachUpgrade(server, wss) {
    server.on('upgrade', (req, socket, head) => {
      let pathname = req.url || '/';
      const q = pathname.indexOf('?');
      if (q >= 0) pathname = pathname.slice(0, q);
      if (pathname !== '/api/clients' && pathname !== '/api/rpc2') {
        try { socket.destroy(); } catch {}
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, pathname);
      });
    });
  }

  // ---- 模块级关闭 ----
  function close() {
    stopTimers();
    wsConns.clear();
    sseConns.clear();
    clientsSockets.clear();
    wsHits.clear();
    sseHits.clear();
    publicSnapStr = '';
    statusSnapStr = '';
  }

  return {
    startTimers,
    stopTimers,
    attachWss,
    attachSse,
    attachUpgrade,
    close,
    // 测试可观测
    _state: { wsConns, sseConns, clientsSockets, wsHits, sseHits },
    _getPublicSnap: () => publicSnapStr,
    _getStatusSnap: () => statusSnapStr,
  };
}

module.exports = { createRealtime, WS_MAX_CONCURRENT, WS_MAX_PER_MIN, WS_RPC_BURST, WS_RPC_REFILL_PER_SEC, WS_RPC_MAX_VIOLATIONS, SSE_MAX_CONCURRENT, SSE_MAX_PER_MIN, SSE_MAP_CAP, SSE_MAX_BUFFER_BYTES };
