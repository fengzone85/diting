---
title: 架构依赖图与禁止依赖清单
description: diting 服务端模块依赖方向、稳定门面与禁止依赖规则
---

# 架构依赖图与禁止依赖清单

> 本文档描述服务端模块间的依赖方向与禁止规则，由 `architecture-boundaries.test.js` 自动守护。

## 依赖方向总览

```
┌─────────────────────────────────────────────────────┐
│  协议层（routes/、api.js、v1.js、compat*.js）          │
│  只依赖稳定门面，不感知存储实现                         │
└──────────────┬──────────────────────────────────────┘
               │ require
               ▼
┌─────────────────────────────────────────────────────┐
│  应用层（metrics-query.js、metrics-policy.js、         │
│  theme-runtime.js、realtime.js）                      │
│  封装查询语义/策略/渲染/传输，不感知 SQL               │
└──────────────┬──────────────────────────────────────┘
               │ require
               ▼
┌─────────────────────────────────────────────────────┐
│  稳定门面（db.js）                                     │
│  唯一装配点，导出全部存储操作                           │
└──────────────┬──────────────────────────────────────┘
               │ require
               ▼
┌─────────────────────────────────────────────────────┐
│  领域存储层（db/*.js、heavy-queries.js、               │
│  metrics-merge.js、rollup.js）                        │
│  SQL 实现，内部自由引用                                │
└─────────────────────────────────────────────────────┘
```

## 禁止依赖规则

| 规则 | 说明 | 守护测试 |
|---|---|---|
| 领域模块不反向依赖 `db.js` | `db/*.js` 不得 `require('./db')` | `inspectDomain` |
| 领域模块不互相引用 | `db/config.js` 不得 `require('./db/identity')` | `inspectDomain` |
| 外部模块只能经 `db.js` 门面访问领域存储 | `api.js` 不得 `require('./db/config')` | `inspectExternal` |
| DDL 只允许在 `migrations/` | `CREATE TABLE/INDEX` 不得出现在其他位置 | `inspectDdl` |
| 协议层禁直连 `heavy-db`/`heavy-queries`/`metrics-merge` | 走 `MetricsQuery` 稳定门面 | `Q2-5` |
| 业务文件不直连 SQL `.prepare()` | 白名单：`db.js`、`db/*`、`migrations/`、`heavy-queries.js`、`metrics-merge.js`、`rollup.js`、`restore-audit.js` | `H11` |

## 稳定门面清单

| 门面 | 职责 | 消费者 |
|---|---|---|
| `db.js` | 存储操作唯一入口 | 协议层、应用层 |
| `metrics-query.js` | 指标查询语义（load/probes/sparklines/cluster） | 协议层 |
| `metrics-policy.js` | 保留策略（`detailDays()`） | compat、db |
| `theme-runtime.js` | 主题 HTML/CSP 渲染 | server.js |
| `realtime.js` | WS/SSE 传输、限流、广播 | server.js |

## 架构守卫测试

```bash
cd server && node --test test/architecture-boundaries.test.js
```

覆盖 6 类检查：
1. 领域工厂不反向依赖门面、不互相引用
2. 外部模块只能经 `db.js` 门面访问领域存储
3. DDL 只允许出现在 `migrations/`
4. 四类架构违例的合成样本检测
5. 协议层禁直连 `heavy-db`/`heavy-queries`/`metrics-merge`
6. 合成样本：协议层直连可被检测

## 追踪规则

- 从协议层入口（`compat*.js`、`v1.js`、`routes/*.js`）出发，沿 `require` 链追踪本地辅助模块
- 遇到稳定门面（`db.js`、`metrics-query.js`、`metrics-policy.js`）**停止追踪**
- 存储实现层内部引用（`dbworker.js` → `heavy-queries.js`）**允许**
