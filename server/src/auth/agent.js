'use strict';
// Agent 上报鉴权（自 auth.js 机械搬移，行为零变化）。

const db = require('../db');
const { safeEqual } = require('./shared');

function agentAuth(req, res, next) {
  const id = req.header('X-Agent-ID');
  const auth = req.header('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!id || !token) return res.status(401).json({ error: 'unauthorized' });
  const agent = db.getAgent(id);
  if (!agent) return res.status(403).json({ error: 'unknown agent' });
  if (!safeEqual(db.hashToken(token), agent.token_hash)) return res.status(403).json({ error: 'bad token' });
  // 审查 G4：待确认 agent（自助注册后未经管理员批准）禁止上报。
  // 放在 token 校验之后，避免无 token 者探测"某 id 是否待确认"。
  if (agent.pending) return res.status(403).json({ error: 'agent pending approval' });
  req.agent = agent;
  next();
}

module.exports = { agentAuth };
