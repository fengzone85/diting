---
title: 通知渠道
description: 邮件 / Telegram / Webhook 三类渠道、厂商预设与签名、未配置跳过、通知组路由与告警冷却
---

# 通知渠道

告警、恢复、日报与登录事件都可以推送到外部。通知渠道与告警规则分开管理：
告警负责「何时发」，渠道负责「发到哪里」。

## 1. 渠道类型

| 类型 | 凭据 | 说明 |
|---|---|---|
| `mail` | SMTP 主机、端口、加密、账号、密码 | 内置渠道，凭据在「通知设置」里维护 |
| `telegram` | Bot Token、Chat ID | 内置渠道，凭据在「通知设置」里维护 |
| `webhook` | URL + 可选请求头/模板/密钥 | 可建多个，支持厂商预设 |

内置的 `mail` 与 `telegram` 各只有一个实例，后台只提供开关与测试；`webhook` 可以按用途
建多个（例如运维群、值班群各一个）。

## 2. Webhook 预设

创建 Webhook 时选择「消息格式」：

| 格式 | 行为 |
|---|---|
| `generic` | 按默认 JSON/表单模板发送 |
| `custom` | 使用自定义 `body_template` |
| `slack` / `discord` | 按对应机器人协议组装消息 |
| `feishu` | 飞书自定义机器人；支持签名密钥 |
| `dingtalk` | 钉钉自定义机器人；支持签名密钥 |
| `wecom` | 企业微信群机器人 |

选择厂商预设后固定使用 POST + JSON，模板输入不再生效。飞书返回 `code ≠ 0`、
钉钉/企业微信返回 `errcode ≠ 0` 时，即使 HTTP 是 2xx 也判为投递失败，不会误报成功。

模板可用变量：`{{title}}`、`{{message}}`、`{{event}}`、`{{agent}}`、`{{agent_id}}`、
`{{time}}`、`{{emoji}}`。

## 3. 未配置渠道

「已启用但缺少凭据」的渠道会在列表里标为**未配置**，发送时静默跳过，不再每轮刷失败日志。
判定规则：

- `mail`：需要 `smtp_user` 与 `smtp_pass`；
- `telegram`：需要 Bot Token 与 Chat ID；
- `webhook`：需要合法 URL。

新装数据库中 Telegram 默认禁用，避免未配置时假装可用。

## 4. 通知组与事件路由

通知组把「哪些事件发给哪些渠道」组合起来：

- 一个组可订阅多个事件，也可用 `*` 表示全部；
- 节点可以按分组覆盖阈值与冷却（见下节）；
- 后台可单独启用/禁用组；
- 事件列表：`offline`、`online`、`cpu`、`mem`、`disk`、`temp`、`cert`、`expire`、
  `expired`、`quota`、`traffic_untrusted`、`ai_daily`、`login`、`system`、`test`、`capacity`。

紧急回退：设置 `NOTIFY_GROUPS=0` 可退回旧版「邮件 + Telegram 直发」路径，不经过组路由。

## 5. 告警冷却与覆盖

- 同一节点同一事件默认冷却 **1800 秒**（`ALERT_COOLDOWN_SEC` 可改）；
- 节点分组可覆盖离线阈值、CPU/内存/磁盘/温度阈值、冷却时间，并可整体静默（`muted`）；
- 「告警 → 恢复」按 `(节点, 事件)` 串行投递，保证顺序不会颠倒；
- 到期类告警分两个状态：临期（≤7 天）每 24 小时提醒一次；已过期每 7 天提醒一次，
  续期后清除过期状态，未来可重新提醒。

## 6. 测试发送

每个渠道都有「测试」按钮，发送一条 `test` 事件。测试会真实调用外部接口，
失败时返回具体原因（如 `not_configured`、`http_403`、`timeout`）。

## 7. 安全边界

Webhook 目标由管理员填写，但服务端仍按不可信输入处理：

- 默认拒绝私网、回环、链路本地与云元数据地址；
- 内网自建接收端需显式设置 `ALLOW_PRIVATE_WEBHOOK=1`；
- 明文 `http://` 默认拒绝，需设置 `ALLOW_INSECURE_WEBHOOK=1`；
- 禁止跟随 3xx 重定向；
- 解析后钉住首个合法 IP，防止 DNS 重绑定；
- 禁止覆盖 `Host`、`Content-Length`、`Connection` 等请求头。

相关环境变量见[环境变量](/diting/env/)。
