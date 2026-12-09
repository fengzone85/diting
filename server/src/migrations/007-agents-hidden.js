'use strict';
// 007：agents 增加公开可见性列（0 = 公开，1 = 从游客出口隐藏）。只增不删。
const { addColumnsIfMissing } = require('./util');

const COLS = [
  // 公开页可见性：0 = 正常公开（默认，历史 agent 不受影响）；1 = 从 /public、兼容层与 v1 隐藏。
  // 仅影响游客出口；后台、告警、AI 与计费仍按 getMonitoredAgents() 统计。
  ['hidden', 'INTEGER DEFAULT 0'],
];

module.exports = {
  version: 7,
  name: 'agents-hidden',
  up(db) {
    addColumnsIfMissing(db, 'agents', COLS);
  },
};
