---
title: 简介
description: DiTing — 轻量、安全、自托管的服务器监控系统
---

import { Card, CardGrid } from '@astrojs/starlight/components';

# DiTing

**轻量、安全、自托管的服务器监控系统。**

DiTing 是一个纯状态监控方案，专注于「在线/负载/CPU/内存/硬盘/流量」等核心指标，
不带远程控制、不带指令通道，从架构层面消除 RCE 风险。

## 核心特性

<CardGrid stagger>
  <Card title="🔒 零指令通道" icon="seti:lock">
    受控端仅出站上报，服务端无法向 Agent 下发任何指令。从架构层面杜绝 RCE。
  </Card>
  <Card title="🪶 轻量低耗" icon="seti:rocket">
    原生部署的服务端约 65-150MB（视节点数）、Go 受控端 <10MB；受控端为单文件静态二进制，零外部依赖。
  </Card>
  <Card title="🛡️ 安全优先" icon="seti:shield">
    TOTP 2FA、CSP、HTTPS 白名单、恒定时间比较、可选只读 Token（`READONLY_TOKEN`）、Prometheus `/metrics`。
  </Card>
  <Card title="📊 实用仪表盘" icon="seti:graph">
    CPU/内存/磁盘/温度/Swap/网络质量/Ping 折线图，3 秒实时流量，Sparkline 趋势缩略。兼容大部分 komari 社区皮肤。
  </Card>
  <Card title="🐳 双形态部署" icon="seti:docker">
    Docker 容器化或原生 systemd 部署，同一套代码零改动，用户按需选择。
  </Card>
  <Card title="🔌 告警通知" icon="seti:bell">
    邮件 / Telegram / Webhook / 飞书 / 钉钉 / 企业微信 / Slack / Discord，离线检测、阈值触发、告警隔离与自动清理。
  </Card>
</CardGrid>

## 设计理念

1. **无指令通道** — Agent 不监听任何端口，服务端无下发能力
2. **Agent 零耦合** — Agent 之间互不通信，一个被攻破不影响其他
3. **数据最小化** — 采集仅限系统状态，不含进程列表/配置/密钥等可利用信息

## 适用于

- 🔐 安全偏执型运维 — 不接受任何远程控制能力
- 💾 小内存机器用户（512MB 起；只跑 Agent 可到 256MB）— 资源占用极低
- 🕵️ 隐私优先者 — 数据完全自主，不经过第三方
- 📋 代码审计/合规需求 — 核心受控端纯标准库、零依赖，服务端结构清晰可审计

## 不适用于

- 需要 Web 终端 / SSH 远程控制（可考虑指令通道型监控）
- 需要 SSL 证书到期 / 网站拨测监控
- 需要开箱即用的零运维 SaaS 监控

## 功能手册

- [主题与主题市场](/diting/themes/) — 安装、配置、更新与回滚第三方主题
- [外观与配色预设](/diting/appearance/) — 五套配色、自定义玻璃与亮暗模式
- [计费、配额与汇率](/diting/billing/) — 剩余价值、月均支出与多币种折算
- [通知渠道](/diting/notifications/) — 邮件、Telegram、Webhook 与厂商预设
- [AI 日报](/diting/ai-reports/) — 配置模型、定时生成与数据范围

## 下一步

- [快速开始](/diting/quick-start/) — 5 分钟部署
- [安全设计](/diting/security/) — 了解威胁模型
