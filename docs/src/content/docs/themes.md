---
title: 主题与主题市场
description: 主题目录规则、manifest 格式、市场与 ZIP/GitHub 导入、主题配置、备份回滚与安全边界
---

# 主题与主题市场

DiTing 的前端默认外观由内置主题提供，也可以安装社区兼容主题。主题只影响公开页的展示层，
不会改动服务端的鉴权、接口与数据口径。

## 1. 主题目录

| 目录 | 用途 | 可写 |
|---|---|---|
| `THEMES_DIR`（默认 `<DB_PATH 同级>/themes`） | 安装后的主题，随数据卷持久化 | 是 |
| `server/public/themes/` | 随镜像/代码发布的内置主题 | 否（只读） |

查找顺序是「安装目录 → 内置目录」。同名主题以安装目录为准；内置主题不能被更新或删除，
后台会返回 `theme_bundled_readonly`。

主题通过 `/themes/<short>/` 访问，深链形如 `/themes/<short>/#/instance/<agent-id>`。
每个主题的配置文件位于 `/themes/<short>/config`，受公开页开关 `public_enabled` 门控。

## 2. manifest

目录内按以下顺序查找清单，命中第一个即用：

1. `diting-theme.json`
2. `komari-theme.json`
3. `manifest.json`（旧格式）

最小示例：

```json
{
  "short": "my-theme",
  "name": { "zh_CN": "我的主题", "en": "My Theme" },
  "description": { "zh_CN": "示例主题" },
  "version": "1.0.0",
  "author": { "name": "you" },
  "preview": "https://example.com/preview.png",
  "url": "https://github.com/you/my-theme",
  "configuration": {
    "type": "managed",
    "fields": [
      { "key": "site_title", "type": "string", "label": "站点标题", "default": "DiTing" }
    ]
  },
  "diting": { "needsRelaxedCsp": true }
}
```

约定：

- `short` 与 `id` 等价，只允许字母、数字、`_`、`-`，且不能是 `default`。
- 名称与描述的多语言字段优先取 `zh_CN`，其次 `en`，最后取首个可用值。
- manifest 文件本身不能超过 1 MiB。
- 使用 `komari-theme.json` 的包默认视为需要放宽 CSP；`diting-theme.json` 需显式写
  `diting.needsRelaxedCsp: true`。放宽只作用于该主题页，后台与 API 仍走严格 CSP。

## 3. 安装与更新

后台「模板 / 主题」页提供三种来源：

| 方式 | 输入 | 说明 |
|---|---|---|
| 主题市场 | 选择市场源中的主题 | 从源目录安装，校验 `short` 与版本 |
| ZIP 地址 | 直链 `.zip` | 服务端下载并解压安装 |
| GitHub 仓库 | `https://github.com/<owner>/<repo>` | 取 latest release 中第一个 `.zip` 资产；没有 zip 资产直接报 `no_zip_asset` |

更新时优先级为：显式 URL > `git_owner`/`git_repo` > manifest 里的 `url`。
安装前可先调用预览模式（`preview=1`）检查清单与兼容性，不落盘。

主题市场源在后台维护，地址必须是可直接拉取 JSON 目录的 URL（如 raw.githubusercontent.com），
不要使用会产生 3xx 跳转的网页地址。单个源失败不影响其它源，失败原因随目录接口返回。

> **兼容性说明**：komari 主题兼容仍在收尾。大部分主题可直接使用；个别主题的统计卡和曲线还需要联调。原则是改服务端适配主题，不改主题代码。

## 4. 主题配置

仅支持 `configuration.type = managed` 的表单配置：

- 字段类型支持 `string`、`number`、`boolean`/`switch`、`select`、`nodes`、`pingtasks`、`richtext`；
- 字段值由服务端按 manifest 声明的类型与范围做白名单校验，未知键直接拒绝；
- 配置存放在 `admin_config` 的 `theme_config_<short>` 键下，不新建表；
- 保存接口为 `POST /api/admin/theme/settings?theme=<short>`（旧路径 `/admin/theme/config` 等价），
  body 就是 `{ key: value }`，不接受 `{ values: {...} }` 包装；
- `type` 为 `raw` / `redirect` 的主题不生成表单，后台会标注「当前不支持」。

## 5. 备份与回滚

- **安装/更新同名主题前**，会把当前目录改名备份为 `<short>.bak-<时间戳>`，存放在
  `THEMES_DIR` 同级的 `theme-backups/` 下；每个主题最多保留 3 份，更旧的自动清理。
- **删除主题不会自动备份**：删除前如需保留，请先复制目录或依赖已有的更新备份。
- 回滚会用所选备份**直接覆盖**当前主题目录，覆盖前不再额外备份当前版本；回滚后校验
  manifest 失败会自动删除并报错，不留下半成品目录。
- 内置主题既不备份也不允许更新/删除。

## 6. 安全边界

主题包来自外部，安装链路默认按「不可信输入」处理：

| 限制 | 值 |
|---|---|
| 目录清单体积 | ≤ 1 MiB |
| 单包体积 | ≤ 100 MiB |
| 单文件解压后 | ≤ 128 MiB |
| 解压总大小 | ≤ 512 MiB |
| 文件总数 | ≤ 10000 |
| 条目类型 | 拒绝符号链接、硬链接与路径穿越 |
| 下载跳转 | 禁止跟随 3xx |
| 私网地址 | 默认拒绝；内网自建源需显式设 `ALLOW_PRIVATE_WEBHOOK=1` |
| 明文 HTTP | 默认拒绝；确需使用需设 `ALLOW_INSECURE_WEBHOOK=1` |

解压完成后会再用 `lstat` 复核每个路径，确认没有借压缩包突破目标目录。

## 7. 常见错误码

| 错误码 | 含义 |
|---|---|
| `theme_manifest_missing` | 包内没有可识别的 manifest |
| `theme_manifest_invalid` | manifest 字段不合法 |
| `theme_incompatible` | 主题声明的兼容版本与当前服务端不匹配 |
| `theme_not_found` | 指定 `short` 未安装 |
| `theme_bundled_readonly` | 试图更新或删除内置主题 |
| `theme_zip_symlink_forbidden` | 包内含符号链接/硬链接 |
| `theme_zip_too_many_files` / `theme_zip_too_large` | 超出体积或数量上限 |
| `zip_unsafe_path` | 条目路径越界 |
| `theme_backup_not_found` | 回滚目标备份不存在 |

后台会把这些错误码转换为可操作的中文提示；排查时以接口返回的 `error` 字段为准。
