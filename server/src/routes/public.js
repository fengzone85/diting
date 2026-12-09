'use strict';
// 游客视图域（/public/*）聚合入口：全部只读，受 ui_settings.public_enabled 控制。
// 2026-12-09 按子域拆分为 routes/public/{overview,sparklines,history,meta}.js；
// 对外路径、响应与挂载顺序保持不变（子路由互不重叠，顺序无影响）。

const express = require('express');

const router = express.Router();

// 性能优化：所有公开 API 响应加 Cache-Control: no-store，
// 防止 CF/浏览器缓存动态数据（参考 Komari 的 noStoreAPIResponses 中间件）。
router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

router.use(require('./public/overview'));
router.use(require('./public/sparklines'));
router.use(require('./public/history'));
router.use(require('./public/meta'));

module.exports = router;
