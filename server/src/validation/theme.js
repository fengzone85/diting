'use strict';
// 主题源 / short / manifest / 配置值校验（原 validate.js 主题段，纯函数）。

const THEME_SHORT_RE = /^[A-Za-z0-9_-]+$/;
// 官方托管配置项类型（上游.wiki 主题开发指南）：title/textbox 是无 key 的展示项，
// 只用于分组标题与说明文字，不进入配置表单；其余为可保存字段。
const THEME_CONFIG_TYPES = [
  'text', 'textarea', 'number', 'select', 'boolean', 'color',
  'switch', 'string', 'richtext', 'nodes', 'pingtasks'
];
const THEME_DISPLAY_ONLY_TYPES = new Set(['title', 'textbox']);

function validateThemeShort(short) {
  if (typeof short !== 'string' || !THEME_SHORT_RE.test(short) || short === 'default') {
    return { ok: false, error: 'short_invalid' };
  }
  return { ok: true, value: short };
}

function validateThemeMarketSource(input) {
  const b = input || {};
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 64) : '';
  if (!name) return { ok: false, error: 'name_required' };
  if (typeof b.url !== 'string' || b.url.length > 2048) return { ok: false, error: 'url_invalid' };
  let u;
  try { u = new URL(b.url); } catch { return { ok: false, error: 'url_invalid' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'url_scheme_invalid' };
  if (u.username || u.password) return { ok: false, error: 'url_userinfo_forbidden' };
  if (!u.hostname) return { ok: false, error: 'url_invalid' };
  return { ok: true, value: { name, url: u.toString(), enabled: b.enabled !== false } };
}

const themeText = (v) => {
  if (typeof v === 'string') return v.trim();
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of ['zh_CN', 'zh', 'en', 'en_US']) {
      if (typeof v[k] === 'string' && v[k].trim()) return v[k].trim();
    }
    for (const x of Object.values(v)) if (typeof x === 'string' && x.trim()) return x.trim();
  }
  return '';
};

/**
 * 严格校验 manifest（安装/导入时使用）。列表场景用 theme.readManifest 的容错解析。
 * 返回值中的 configuration 已做结构清洗，供 validateThemeConfig 使用。
 */
function validateManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'manifest_invalid' };
  const short = String(raw.short || raw.id || '');
  const vs = validateThemeShort(short);
  if (!vs.ok) return { ok: false, error: 'short_invalid' };
  if (!themeText(raw.name)) return { ok: false, error: 'name_required' };

  const version = typeof raw.version === 'string' ? raw.version.slice(0, 64) : '';
  const diting = raw.diting && typeof raw.diting === 'object' ? raw.diting : {};
  const compatibility = typeof diting.compatibility === 'string' ? diting.compatibility.slice(0, 64) : '';

  let configuration = null;
  if (raw.configuration !== undefined && raw.configuration !== null) {
    const c = raw.configuration;
    if (typeof c !== 'object' || Array.isArray(c)) return { ok: false, error: 'configuration_invalid' };
    // 官方：未声明 type 按 managed；支持 managed/raw/redirect 三种。
    // D3：raw/redirect 只接受安装，不执行主题自带 HTML、不跳转、不生成表单字段。
    const type = String(c.type || 'managed');
    if (!['managed', 'raw', 'redirect'].includes(type)) {
      return { ok: false, error: 'configuration_type_unsupported' };
    }
    const managed = type === 'managed';
    const data = managed && Array.isArray(c.data) ? c.data : [];
    // 玻璃拟态设计 v3.4.4 声明 63 项；旧上限 50 会整包拒绝，导致 theme_settings 全空
    // （主题侧表现为所有配置项都是默认值，本次厂商别名注入也依赖该合并结果）。
    if (data.length > 128) return { ok: false, error: 'configuration_too_many_fields' };
    const fields = [];
    for (const item of data) {
      if (!item || typeof item !== 'object') return { ok: false, error: 'configuration_field_invalid' };
      const key = typeof item.key === 'string' ? item.key.trim() : '';
      // 官方 managed 示例含无 key 的 title/textbox 展示项：跳过，不能伪造 key 或拒绝整包。
      if (!key && THEME_DISPLAY_ONLY_TYPES.has(String(item.type || ''))) continue;
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(key)) return { ok: false, error: 'configuration_field_key_invalid' };
      const ftype = THEME_CONFIG_TYPES.includes(item.type) ? item.type : 'text';
      const options = ftype === 'select'
        ? (Array.isArray(item.options) ? item.options : String(item.options || '').split(/[|,]/))
          .map((x) => String(x).trim()).filter(Boolean).slice(0, 50)
        : [];
      if (ftype === 'select' && !options.length) return { ok: false, error: 'configuration_field_options_required' };
      fields.push({
        key,
        name: themeText(item.name) || key,
        type: ftype,
        options,
        default: item.default !== undefined ? item.default : '',
        required: item.required === true,
        help: typeof item.help === 'string' ? item.help.slice(0, 500) : ''
      });
    }
    configuration = { type, fields };
  }

  return {
    ok: true,
    value: {
      short,
      version,
      compatibility,
      needsRelaxedCsp: diting.needsRelaxedCsp === true,
      configuration
    }
  };
}

/** 把存储值与默认值合并成完整配置（GET 返回 / POST 落库都用它）。 */
function mergeThemeConfig(fields, stored) {
  const out = {};
  const src = stored && typeof stored === 'object' ? stored : {};
  for (const f of fields) {
    out[f.key] = Object.prototype.hasOwnProperty.call(src, f.key) ? src[f.key] : f.default;
  }
  return out;
}

/**
 * 服务端配置值校验：只接受 manifest 白名单内的 key，按类型收敛并限制长度。
 * 前端校验只是即时提示，这里才是边界。
 */
function validateThemeConfig(configuration, body) {
  if (!configuration || configuration.type !== 'managed') return { ok: false, error: 'not_configurable' };
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'config_invalid' };
  const byKey = new Map(configuration.fields.map((f) => [f.key, f]));
  const patch = {};
  for (const [k, raw] of Object.entries(body)) {
    const f = byKey.get(k);
    if (!f) return { ok: false, error: 'config_key_unknown' };
    if (f.type === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) return { ok: false, error: 'config_value_invalid' };
      patch[k] = n;
    } else if (f.type === 'boolean' || f.type === 'switch') {
      patch[k] = raw === true || raw === 'true' || raw === 1 || raw === '1';
    } else if (f.type === 'select') {
      const s = String(raw);
      if (!f.options.includes(s)) return { ok: false, error: 'config_value_invalid' };
      patch[k] = s;
    } else if (f.type === 'nodes' || f.type === 'pingtasks') {
      // 官方选择器：底层保存 JSON 字符串数组，公开 API 输出时再还原为数组。
      const s = Array.isArray(raw) ? JSON.stringify(raw) : String(raw);
      if (s.length > 2000) return { ok: false, error: 'config_value_too_long' };
      patch[k] = s;
    } else {
      if (typeof raw !== 'string') return { ok: false, error: 'config_value_invalid' };
      const limit = f.type === 'richtext' ? 20000 : 2000;
      if (raw.length > limit) return { ok: false, error: 'config_value_too_long' };
      patch[k] = raw;
    }
    if (f.required && (patch[k] === '' || patch[k] === null || patch[k] === undefined)) {
      return { ok: false, error: 'config_value_required' };
    }
  }
  return { ok: true, value: patch };
}

module.exports = {
  validateThemeShort, validateThemeMarketSource, validateManifest, mergeThemeConfig, validateThemeConfig,
};
