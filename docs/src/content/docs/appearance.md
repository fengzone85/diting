---
title: 外观与配色预设
description: 五套配色预设、自定义玻璃、亮暗模式、首屏防闪烁与图表配色跟随
---

# 外观与配色预设

DiTing 的外观分两层：**配色（palette）** 与 **玻璃材质（glass）**。站点管理员设定默认值，
访客可以在自己的浏览器里覆盖配色，但玻璃材质始终跟随站点。

## 1. 五套配色

| 预设 | 风格 |
|---|---|
| `emerald` | 翡翠绿，默认预设 |
| `soft` | 低饱和青绿，柔和 |
| `high-contrast` | 近黑/纯白 + 亮绿，高对比 |
| `midnight` | 午夜蓝 |
| `red` | 红色强调 |

每套预设同时定义背景光晕、卡片、文字、边框、主色与图表配色，切换后整站一致变化。
CPU/内存/磁盘等**指标固定色**不随预设漂移，保证同一个指标在任何配色下都同色。

## 2. 玻璃材质

后台「模板设置」中：

- **预设外观**：`glass_preset` 取五套预设之一，或 `custom`；
- **自定义玻璃**：选择 `custom` 后，分别为暗色与亮色各配置 5 个颜色值（RGBA 数组），
  保存在 `ui_settings.glass_custom`。

保存逻辑：选择预设时保存预设名并保留服务器上已有的 `glass_custom`；选择自定义时才提交
自定义值。不会再把所有选择都改写成 `custom`。

## 3. 访客本地覆盖

访客在顶栏「配色预设」菜单里可以选择：

- **跟随站点**（默认，清除本地偏好）；
- 五套预设中的任意一套。

本地偏好存放在 `localStorage` 的 `diting-palette`：

- 只覆盖**配色**，不覆盖玻璃材质与站点版式；
- 多个标签页之间通过 `storage` 事件同步；
- 清除浏览器数据后回到跟随站点。

亮暗模式单独存储于 `diting-theme`，取值为 `auto` / `light` / `dark`，默认 `auto`
（跟随系统 `prefers-color-scheme`）。

## 4. 首屏防闪烁

外观在 HTML 解析阶段由外链脚本 `theme-boot.js` 先应用：

1. 读取 `?theme=` 查询参数（`light` / `dark` / `auto`），优先于本地存储；
2. 读取 `localStorage` 的 `diting-theme` 与 `diting-palette`，写入 `<html>` 的
   `data-theme` / `data-palette`；
3. 站点玻璃默认值需要等 `/api/public/meta`，首屏不写 `data-glass`，避免先错后正。

因此显式选过亮色或本地配色的用户不会先看到暗色再被切换。

## 5. 深链指定外观

公开页支持用查询参数强制外观：

```
https://your-host/?theme=light
https://your-host/?theme=dark
https://your-host/?theme=auto
```

`?theme=` 优先于本地存储，用于分享或预览链接；它本身不会在首屏写入 `localStorage`。
但页面内随后进行的亮暗切换仍会按正常逻辑持久化，需要长期生效请用顶栏菜单。

## 6. 图表配色

图表组件监听 `data-palette`，颜色统一读取 `--chart-*` 令牌，与页面配色同源。
切换预设后无需刷新，已渲染的图表会重取主题色。ECharts 的图例色取自顶层
`option.color`，色板只有 `PALETTE` 一个真源。

## 7. 第三方主题

第三方主题（`/themes/<short>/`）不受本站配色预设影响：主题自带样式与配色，
服务端只负责路由、CSP 与主题配置注入。需要放宽 CSP 的主题在 manifest 中声明
`diting.needsRelaxedCsp`，详见[主题与主题市场](/diting/themes/)。
