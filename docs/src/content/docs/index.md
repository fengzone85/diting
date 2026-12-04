---
<<<<<<< HEAD
<<<<<<< HEAD
<<<<<<< HEAD
title: 谛听 · DiTing
description: 自托管 VPS 监控 · 受控端零入站 · 无指令通道
template: splash
hero:
  tagline: 自托管 VPS 监控 · 受控端零入站 · 无指令通道
<<<<<<< HEAD
  image:
    file: ../../assets/logo.png
  actions:
    - text: 快速开始
      link: /diting/quick-start/
      icon: right-arrow
      variant: primary
    - text: 安全设计
      link: /diting/security/
      icon: seti:shield
=======
=======
title: 谛听 DiTing
description: 自托管 VPS 监控 - 受控端零入站 - 无指令通道
template: splash
hero:
  tagline: 自托管 VPS 监控 - 受控端零入站 - 无指令通道
>>>>>>> docs/boundary-debt-closeout
  actions:
    - text: 快速开始
      link: /diting/quick-start/
      variant: primary
    - text: 安全设计
      link: /diting/security/
<<<<<<< HEAD
>>>>>>> docs/boundary-debt-closeout
=======
>>>>>>> docs/boundary-debt-closeout
=======
title: 首页
description: DiTing 文档
redirect: /diting/intro/
>>>>>>> docs/boundary-debt-closeout
---

import { Card, CardGrid } from '@astrojs/starlight/components';

<CardGrid stagger>
  <Card title="🔒 零指令通道" icon="seti:lock">
    受控端仅出站上报，服务端无法下发任何指令。从架构层面杜绝 RCE。
  </Card>
  <Card title="🪶 轻量低耗" icon="seti:rocket">
    Go 受控端 <10MB 单文件二进制，零外部依赖。服务端 Node.js + SQLite。
  </Card>
  <Card title="🛡️ 安全优先" icon="seti:shield">
    TOTP 2FA、CSP、IP 白名单、恒定时间比较、签名 Cookie、发布链 ed25519 验签。
  </Card>
  <Card title="📊 实用仪表盘" icon="seti:graph">
    CPU/内存/磁盘/温度/Swap/网络质量折线图，实时流量，Sparkline 趋势缩略。
  </Card>
  <Card title="🎨 社区主题兼容" icon="seti:theme">
    komari 社区皮肤免改即用，运行时重写 HTML，不改模板产物。
  </Card>
  <Card title="🔔 丰富告警" icon="seti:bell">
=======
title: 谛听 DiTing
description: 自托管 VPS 监控 - 受控端零入站 - 无指令通道
template: splash
---

import { Card, CardGrid, Hero } from '@astrojs/starlight/components';

<Hero
  title="谛听 DiTing"
  tagline="自托管 VPS 监控 - 受控端零入站 - 无指令通道"
>
  <div>
    <a href="/diting/quick-start/" class="sl-link-button primary">快速开始</a>
    <a href="/diting/security/" class="sl-link-button">安全设计</a>
  </div>
</Hero>

<CardGrid stagger>
  <Card title="🔒 零指令通道">
    受控端仅出站上报，服务端无法下发任何指令。从架构层面杜绝 RCE。
  </Card>
  <Card title="🪶 轻量低耗">
    Go 受控端 <10MB 单文件二进制，零外部依赖。服务端 Node.js + SQLite。
  </Card>
  <Card title="🛡️ 安全优先">
    TOTP 2FA、CSP、IP 白名单、恒定时间比较、签名 Cookie、发布链 ed25519 验签。
  </Card>
  <Card title="📊 实用仪表盘">
    CPU/内存/磁盘/温度/Swap/网络质量折线图，实时流量，Sparkline 趋势缩略。
  </Card>
  <Card title="🎨 社区主题兼容">
    komari 社区皮肤免改即用，运行时重写 HTML，不改模板产物。
  </Card>
  <Card title="🔔 丰富告警">
>>>>>>> docs/boundary-debt-closeout
    邮件 / Telegram / Webhook / 飞书 / 钉钉 / 企业微信 / Slack / Discord。
  </Card>
</CardGrid>
