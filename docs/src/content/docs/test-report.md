---
title: 最终测试报告
description: diting 服务端与前端测试用例数、覆盖率、未测项及原因
---

# 最终测试报告

> 更新时间：2026-12-17，基于 `0c984b1`。本表统计服务端、前端与部署脚本；Go 受控端测试由 CI 的 `go` job 单独覆盖，不计入合计。

## 测试总览

| 维度 | 用例数 | 通过 | 失败 | 跳过 |
|---|---|---|---|---|
| 服务端（node:test） | **969** | 969 | 0 | 0 |
| 前端（vitest） | **533** | 533 | 0 | 0 |
| 部署脚本（bash harness） | **18** | 18 | 0 | 0 |
| **合计** | **1520** | **1520** | **0** | **0** |

## 前端覆盖率（v8）

| 指标 | 覆盖率 |
|---|---|
| Statements | 93.12% |
| Branches | 83.81% |
| Functions | 93.87% |
| Lines | 95.34% |

## 测试分布

### 服务端（969 用例）

| 模块 | 测试文件数 | 主要覆盖 |
|---|---|---|
| `src/ai/` | 6 | Provider 接口、报告渲染、调度器、统计、摘要、解析器、边界 |
| `test/` | 116 | API、认证、告警、备份、兼容层、部署脚本、迁移、安全、流量、架构守卫 |

### 前端（533 用例）

| 模块 | 测试文件数 | 主要覆盖 |
|---|---|---|
| `src/composables/` | 24 | 数据加载、轮询、状态管理、表单与拖拽交互 |
| `src/utils/` | 14 | i18n、格式化、计费、配置、主题错误 |
| `src/services/` | 8 | API、认证、安装、管理接口 |
| `src/components/` | 1 | 节点卡片等 UI 组件 |
| `src/router/` | 2 | 路由与权限 |
| 其它（`src/lib/`、根级） | 2 | 配置一致性、lib 工具 |

### 部署脚本（18 断言）

| 场景 | 断言数 |
|---|---|
| 暂存成功 → 激活 | 5 |
| rsync/npm/语法失败 | 6 |
| 暂存失败不 restart | 3 |
| 综合 | 4 |

## 架构守卫（6 用例）

| 检查项 | 结果 |
|---|---|
| 领域工厂不反向依赖门面 | ✅ |
| 外部模块经门面访问领域存储 | ✅ |
| DDL 只在 migrations | ✅ |
| 协议层禁直连 heavy-db/metrics-merge | ✅ |
| 合成样本检测（四类违例） | ✅ |
| 合成样本检测（协议层直连） | ✅ |

## 未测项及原因

| 未测项 | 原因 |
|---|---|
| 真实飞书/钉钉机器人投递 | 需外部凭据；签名/业务码路径由本地桩覆盖 |
| TypeScript 7 兼容性 | 上游未适配（typescript-eslint/vue-tsc） |
| 浏览器 E2E（Playwright） | 按需手动执行，非 CI 常驻 |
| Windows agent 真机 | 需 Windows 环境；交叉编译已验证 |

## 复现命令

```bash
# 服务端
cd server && npm test

# 前端
cd server/web && npm run test:cov

# 部署脚本
bash scripts/tests/diting-deploy.test.sh

# 架构守卫
cd server && node --test test/architecture-boundaries.test.js

# Go 受控端
cd agent-go && go test ./...
```
