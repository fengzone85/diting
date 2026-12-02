---
title: 静态资源与缓存
description: /assets/* 一年 immutable；构建保留两代旧产物，发版不会 404；直连、nginx、Caddy 与各类 CDN 的等价配置
---

# 静态资源与缓存

DiTing 的缓存策略只有一条核心规则：**文件名带内容哈希的构建产物长期缓存，其余一律不缓存**。这与用不用 CDN、用哪家 CDN 无关，源站已经用标准 `Cache-Control` 表达清楚。

## 1. 源站返回什么

| 路径 | `Cache-Control` | 说明 |
|---|---|---|
| `/assets/*`（Vite 构建产物，文件名带 hash） | `public, max-age=31536000, immutable` | 内容变则文件名变，可安全缓存一年 |
| `/`、`/admin`、`/node/*` 等 HTML | `public, max-age=0` | 每次导航向源站/边缘校验，保证发版立即可见 |
| `/api/*` | 不设长缓存 | 实时数据，任何 CDN 都不应缓存 |
| `/custom.css`、`/themes/*`、`*.svg` | `no-store, must-revalidate` | 可被用户/主题随时替换 |
| 其它根静态图（`logo.png` 等） | `public, max-age=0` | 与 HTML 同级的可协商缓存 |
| 404 | `no-store` | 不会被记住 |

## 2. 构建产物保留两代（`assets-prev`）——发版不会 404

### 2.1 为什么需要

`/assets/*` 被缓存一年后，**旧 HTML 仍可能被缓存**：CDN 边缘默认可能缓存 30 s～几分钟，浏览器前进/后退缓存可能更久。如果新版本构建时把旧 hash 文件删干净，这段时间里用户拿到的 HTML 会引用**已不存在的文件** → 页面白屏。

要避免这一点，常见做法是「部署后 purge CDN」。但那要求每个用户去申请并配置 CDN API Token——对自托管用户不现实，也是本功能的明确设计前提：**不要求任何凭据、不要求任何 CDN 特性**。

### 2.2 机制

构建脚本 `server/web/scripts/clean-assets.js` 在每次 `npm run build` 开始时**轮转**产物目录，而不是清空：

```text
构建前：
  public/assets        （上一版产物）→ 改名为 public/assets-prev
  public/assets-prev   （上上版产物）→ 改名为 public/assets-prev2
  public/assets-prev2  （更老的产物）→ 删除
  public/assets        （新建空目录）→ 本次构建写入

构建后：
  public/assets        本次构建（当前版本）
  public/assets-prev   上一版
  public/assets-prev2  上上版
```

保留代数是**固定常量 `KEEP_GENERATIONS = 2`**，不做配置项、不进后台：它是正确性下限，不是用户偏好。单代产物实测约 **1.4 MB / 40 个文件**，两代合计约 2.8 MB。

### 2.3 运行时回退

`server/server.js` 在 `express.static` 之后加了一层只针对 `/assets/` 的回退：

1. 先查 `public/assets/`（当前版本，`express.static` 处理）；
2. 未命中则依次查 `public/assets-prev/`、`public/assets-prev2/`；
3. 命中即以 `public, max-age=31536000, immutable` 返回（与当前产物一致，并移除 `Pragma`/`Expires`）；
4. 都没命中才走 404，仍由既有 `no-store` 中间件兜住。

安全约束：回退只接受**单层安全文件名**（`[A-Za-z0-9][A-Za-z0-9._-]*`，不含 `/`、`\`、`%`），并用 `startsWith(dir + path.sep)` 二次确认，路径穿越请求直接落 404。

### 2.4 因此不需要 purge / token

- 发版后即使边缘还缓存着旧 HTML，它引用的旧 hash 仍在 `assets-prev*` 里可取，**不会 404**。
- 所以：**不需要 Cloudflare API Token，不需要部署后 purge，也不依赖任何 CDN 厂商能力**。Cloudflare 用户若想立刻看到新 HTML，仍可手动 purge（见 [Cloudflare 章节](/diting/cloudflare/)），但那是「更快」，不是「必需」。
- HTML 的边缘 TTL 可以放宽到分钟级（例如 5 分钟），命中率更高。

### 2.5 边界与手工清理

- 只覆盖**两个发版周期**。如果你把 HTML 缓存配到比「两次发版的间隔 × 2」还长（例如一天发 3 版却缓存 HTML 一天），仍可能取不到。常规部署频率下不会触发。
- **Docker / 镜像部署不保留历史产物**：镜像每次都在干净层里构建前端，构建完成时不存在「上一版」，因此 `assets-prev*` 为空，此机制退化为原行为（等价于只有当前版本）。原生 / systemd 部署（源码树里构建、`diting.sh --update-server` 同步）完整生效。Docker 用户若也要这层保障，可选：把 `public/assets-prev*` 放到持久卷并在启动时由旧容器保留，或继续依赖 CDN 侧 purge。
- 想立刻清掉历史产物：`rm -rf server/public/assets-prev server/public/assets-prev2`（运行副本同理），只影响更早的缓存 HTML，当前版本不受影响。
- 这两个目录已被 `.gitignore` 忽略（`server/public/assets-prev*/`），不会进入仓库。

## 3. 直连 Node（无反代）

不用做任何事。浏览器会按上面的头部缓存资源，HTML 每次校验（304，1.5 KB 级别的往返）。

## 4. nginx / OpenResty

- **不要**再 `add_header Cache-Control`：会与 Node 的响应头重复或互相覆盖。`nginx/monitor.conf.example` 里已加注释提醒。
- 不要在 `location /assets/` 写 `expires` / `add_header Cache-Control no-cache`。
- 开启 gzip（示例配置已含 `gzip_proxied any`，覆盖 API 等无缓存头的响应）。
- 可选：对 `/assets/` 做一层本地 `proxy_cache`（hash 文件名天然安全），HTML 与 API 必须绕过；旧 hash 会在缓存目录累积，注意容量。

```nginx
# 可选示例：只缓存带 hash 的构建产物
proxy_cache_path /var/cache/diting/assets levels=1:2 keys_zone=diting_assets:10m inactive=30d max_size=1g;

location /assets/ {
    proxy_pass http://127.0.0.1:8081;
    proxy_cache diting_assets;
    proxy_cache_valid 200 30d;
    add_header X-Cache-Status $upstream_cache_status;
}
```

## 5. Caddy

```caddyfile
example.com {
    reverse_proxy 127.0.0.1:8081
    # 不要写 header Cache-Control ...：会覆盖源站头
    encode gzip zstd
}
```

Caddy 默认透传上游 `Cache-Control`，保持默认即可。

## 6. 其它 CDN / 对象存储前置

规则与 Cloudflare 一致，只是配置入口不同：

| 平台 | `/assets/*` | HTML |
|---|---|---|
| CloudFront | 缓存策略 TTL 31536000，命中 `immutable` 头即可 | 短 TTL（30–300 s）或不缓存；有 `assets-prev` 兜底，不刷新也不会 404 |
| Fastly | `Cache-Control` 直通即可 | 同上 |
| 阿里云 / 腾讯云 CDN | 缓存过期时间 1 年 + 忽略参数 | 不缓存或短 TTL |
| Cloudflare | 默认即可（源站头已够） | 可选 Cache Rule，见 [Cloudflare CDN 与 WAF](/diting/cloudflare/) 第 10 节 |

通用原则：

1. **只对 `/assets/` 开长缓存**，不要「缓存全部」；
2. HTML 若要缓存，短 TTL 即可——旧 hash 有 `assets-prev` 兜底，不必依赖 purge；
3. 发版后旧 hash 文件会进入历史目录，两个发版周期内都仍可访问。

## 7. 验证

最快的方式是用仓库内的巡检脚本（只读、无需凭据）：

```bash
node scripts/cf-cache.mjs check --base https://你的域名
```

- 有 CDN 且支持 `cf-cache-status`：额外断言「asset 二次访问命中边缘」。
- 直连或其它反代：自动跳过该断言，输出 `[INFO] 未检测到 Cloudflare 缓存头`，不会误报失败。

也可以直接看头：

```bash
# 当前版本资源
curl -sI https://你的域名/assets/<当前hash>.js | grep -i cache-control   # immutable
# 上一代资源（发版后才存在；命中回退时同样是 immutable）
curl -sI https://你的域名/assets/<上一代hash>.js | grep -i cache-control
curl -sI https://你的域名/assets/not-exist.js | grep -i cache-control     # no-store + 404
curl -sI https://你的域名/ | grep -i cache-control                        # max-age=0
curl -sI https://你的域名/api/version | grep -i cache-control             # 不应有长缓存
```

直连场景输出示例：

```text
[OK  ] asset 为 immutable — cache-control="public, max-age=31536000, immutable"
[INFO] 未检测到 Cloudflare 缓存头 — 直连或其它反代：跳过边缘命中断言
[OK  ] /custom.css 为 no-store — cache-control="no-store, must-revalidate"
结果：13/13 通过｜HTML TTFB 183 ms｜asset TTFB 25 ms
```

## 8. 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 资源每次回源、CDN 显示 `BYPASS` | 源站头是 `no-store`，或 CDN 规则排除了 `/assets/` | 确认源站返回 `immutable`；检查 CDN 缓存规则 |
| 响应里出现两条 `Cache-Control` | 反代又加了一条 `add_header` | 删掉反代那一条，只保留源站头 |
| 发版后偶尔白屏 / 资源 404 | HTML 缓存超过两个发版周期，旧 hash 已被轮转掉 | 缩短 HTML TTL，或提高发版间隔 |
| 磁盘里出现 `assets-prev*` | 正常机制（保留两代历史产物） | 无需处理；要回收可手工删除 |
| 主题样式没更新 | 主题 CSS 属 `no-store`，但 CDN 强行缓存了 | 检查 CDN 是否对全站开了缓存 |

## 9. 回滚

- 缓存头本身：还原 `server/server.js` 的 `express.static` 一处即回到全部 `no-store`。
- 产物保留：还原 `server/web/scripts/clean-assets.js` 为清空逻辑，并删掉运行时回退中间件；已生成的 `assets-prev*` 可手工删除，不影响当前版本。
