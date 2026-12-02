---
title: 静态资源与缓存
description: /assets/* 一年 immutable；HTML 与 API 保持不缓存；直连、nginx、Caddy 与各类 CDN 的等价配置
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

正确性依据：`server/web/scripts/clean-assets.js` 在每次构建前清空 `public/assets/`，该目录只放本次构建的产物；旧文件不会再被新 HTML 引用。因此长缓存不会导致「改了不生效」。

## 2. 直连 Node（无反代）

不用做任何事。浏览器会按上面的头部缓存资源，HTML 每次校验（304，1.5 KB 级别的往返）。

## 3. nginx / OpenResty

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

## 4. Caddy

```caddyfile
example.com {
    reverse_proxy 127.0.0.1:8081
    # 不要写 header Cache-Control ...：会覆盖源站头
    encode gzip zstd
}
```

Caddy 默认透传上游 `Cache-Control`，保持默认即可。

## 5. 其它 CDN / 对象存储前置

规则与 Cloudflare 一致，只是配置入口不同：

| 平台 | `/assets/*` | HTML |
|---|---|---|
| CloudFront | 缓存策略 TTL 31536000，命中 `immutable` 头即可 | 短 TTL（30–60 s）或不缓存；发版后创建 invalidation `/`、`/index.html` |
| Fastly | `Cache-Control` 直通即可 | 同上，用 `purge` API |
| 阿里云 / 腾讯云 CDN | 缓存过期时间 1 年 + 忽略参数 | 不缓存或短 TTL；发版后刷新 URL |
| Cloudflare | 默认即可（源站头已够） | 可选 Cache Rule 30 s，见 [Cloudflare CDN 与 WAF](/diting/cloudflare/) 第 10 节 |

通用原则：

1. **只对 `/assets/` 开长缓存**，不要「缓存全部」；
2. HTML 若要缓存，必须短 TTL 且具备按 URL 刷新能力；
3. 发版后旧 hash 文件会被删除，缓存 HTML 的窗口期内可能 404——刷新要跟部署绑在一起。

## 6. 验证

最快的方式是用仓库内的巡检脚本（只读、无需凭据）：

```bash
node scripts/cf-cache.mjs check --base https://你的域名
```

- 有 CDN 且支持 `cf-cache-status`：额外断言「asset 二次访问命中边缘」。
- 直连或其它反代：自动跳过该断言，输出 `[INFO] 未检测到 Cloudflare 缓存头`，不会误报失败。

直连场景输出示例：

```text
[OK  ] asset 为 immutable — cache-control="public, max-age=31536000, immutable"
[INFO] 未检测到 Cloudflare 缓存头 — 直连或其它反代：跳过边缘命中断言
[OK  ] /custom.css 为 no-store — cache-control="no-store, must-revalidate"
结果：13/13 通过｜HTML TTFB 183 ms｜asset TTFB 25 ms
```

也可以直接看头：

```bash
curl -sI https://你的域名/assets/<真实hash>.js | grep -i cache-control   # 应为 immutable
curl -sI https://你的域名/ | grep -i cache-control                       # 应为 max-age=0
curl -sI https://你的域名/api/version | grep -i cache-control            # 不应有长缓存
```

## 7. 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 资源每次回源、CDN 显示 `BYPASS` | 源站头是 `no-store`，或 CDN 规则排除了 `/assets/` | 确认源站返回 `immutable`；检查 CDN 缓存规则 |
| 响应里出现两条 `Cache-Control` | 反代又加了一条 `add_header` | 删掉反代那一条，只保留源站头 |
| 发版后页面白屏 / 资源 404 | HTML 被缓存且旧 hash 已被删除 | 部署后立即刷新 HTML；或缩短 HTML TTL |
| 主题样式没更新 | 主题 CSS 属 `no-store`，但 CDN 强行缓存了 | 检查 CDN 是否对全站开了缓存 |

## 8. 回滚

服务端改动集中在 `server/server.js` 的 `express.static` 一处：把 `setHeaders` 去掉即回到全部 `no-store`。已缓存到浏览器的一年资源因 hash 不再被引用，无需清理。
