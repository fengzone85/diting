// 外观设置的颜色/背景纯函数（2026-12-09 从 TemplateView.vue 拆出，逻辑原样搬移）。

export interface BgCfg {
  enabled: boolean;
  type: 'image' | 'video';
  url: string;
  blur: number;
  overlay: number;
}

export interface Announcement {
  enabled: boolean;
  title: string;
  content: string;
}

export interface UiSettings {
  glass_preset?: string;
  glass_custom?: { dark?: string[]; light?: string[] };
  background_dark?: BgCfg;
  background_light?: BgCfg;
  background?: Partial<BgCfg>; // 旧版单背景字段兼容
  color_vision?: string;
  card_scheme?: string;
  card_size?: string;
  visitor_info?: boolean;
  announcement?: Announcement;
  provider_aliases?: Record<string, string>;
  custom_tags?: Record<string, string[]>;
}

// 暗/亮各自的 5 色调色板（对齐 useTheme 的 glass_custom 顺序）：
// [0] tint(卡片底色 rgba) [1] saturate [2] blur [3] border [4] shadow
// 对齐 Glassmorphism 默认玻璃：亮 74% 冷灰 / 暗 85% 蓝黑
export const defaultDark = ['#0d111ad9', '145%', '14px', '#ffffff2e', '0 8px 30px #0000007a'];
export const defaultLight = ['#f1f5f9bd', '145%', '14px', '#cbd5e199', '0 8px 28px #0f172a2e'];

// 内置默认背景：对齐玻璃拟态设计的多层 aurora 光斑，与 useTheme 的兜底 SVG、
// main.css 的 body 渐变同色系（三处口径一致，避免「恢复默认」后又变回旧背景）。
export const BG_DARK =
  'data:image/svg+xml,' +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='1920' height='1080'>" +
    '<defs>' +
    "<radialGradient id='a'><stop offset='0' stop-color='#7c3aed' stop-opacity='.55'/><stop offset='1' stop-color='#7c3aed' stop-opacity='0'/></radialGradient>" +
    "<radialGradient id='b'><stop offset='0' stop-color='#3b6bff' stop-opacity='.45'/><stop offset='1' stop-color='#3b6bff' stop-opacity='0'/></radialGradient>" +
    "<radialGradient id='c'><stop offset='0' stop-color='#14b8a6' stop-opacity='.35'/><stop offset='1' stop-color='#14b8a6' stop-opacity='0'/></radialGradient>" +
    "<radialGradient id='d'><stop offset='0' stop-color='#a855f7' stop-opacity='.28'/><stop offset='1' stop-color='#a855f7' stop-opacity='0'/></radialGradient>" +
    '</defs>' +
    "<rect width='1920' height='1080' fill='#070b18'/>" +
    "<ellipse cx='300' cy='120' rx='950' ry='760' fill='url(#a)'/>" +
    "<ellipse cx='1750' cy='180' rx='820' ry='640' fill='url(#b)'/>" +
    "<ellipse cx='1580' cy='1010' rx='900' ry='720' fill='url(#c)'/>" +
    "<ellipse cx='160' cy='980' rx='720' ry='600' fill='url(#d)'/>" +
    '</svg>'
  );
export const BG_LIGHT =
  'data:image/svg+xml,' +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='1920' height='1080'>" +
    '<defs>' +
    "<radialGradient id='a'><stop offset='0' stop-color='#a78bfa' stop-opacity='.55'/><stop offset='1' stop-color='#a78bfa' stop-opacity='0'/></radialGradient>" +
    "<radialGradient id='b'><stop offset='0' stop-color='#f472b6' stop-opacity='.42'/><stop offset='1' stop-color='#f472b6' stop-opacity='0'/></radialGradient>" +
    "<radialGradient id='c'><stop offset='0' stop-color='#67e8f9' stop-opacity='.50'/><stop offset='1' stop-color='#67e8f9' stop-opacity='0'/></radialGradient>" +
    "<radialGradient id='d'><stop offset='0' stop-color='#c7d2fe' stop-opacity='.60'/><stop offset='1' stop-color='#c7d2fe' stop-opacity='0'/></radialGradient>" +
    '</defs>' +
    "<rect width='1920' height='1080' fill='#eef2f9'/>" +
    "<ellipse cx='240' cy='60' rx='1000' ry='780' fill='url(#d)'/>" +
    "<ellipse cx='1780' cy='140' rx='800' ry='620' fill='url(#b)'/>" +
    "<ellipse cx='1620' cy='1020' rx='880' ry='700' fill='url(#c)'/>" +
    "<ellipse cx='420' cy='260' rx='760' ry='620' fill='url(#a)'/>" +
    '</svg>'
  );

export function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((x) => Math.max(0, Math.min(255, x)).toString(16).padStart(2, '0')).join('');
}

// 把 rgba / #rrggbbaa 字符串解析为 {hex, alpha}
export function parseColor(c: string): { hex: string; alpha: number } {
  c = (c || '').trim();
  if (c.startsWith('#')) {
    if (c.length === 9) {
      const r = parseInt(c.slice(1, 3), 16);
      const g = parseInt(c.slice(3, 5), 16);
      const b = parseInt(c.slice(5, 7), 16);
      const a = parseInt(c.slice(7, 9), 16) / 255;
      return { hex: rgbToHex(r, g, b), alpha: Math.round(a * 100) };
    }
    if (c.length === 7) return { hex: c, alpha: 100 };
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const p = m[1].split(',').map((s) => s.trim());
    const r = Number(p[0]), g = Number(p[1]), b = Number(p[2]);
    const a = p[3] !== undefined ? parseFloat(p[3]) : 1;
    return { hex: rgbToHex(r, g, b), alpha: Math.round(a * 100) };
  }
  return { hex: '#0a0e16', alpha: 5 };
}

export function toRgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${(alpha / 100).toFixed(3)})`;
}

export function normalizeBg(b?: Partial<BgCfg> | null): BgCfg {
  return {
    enabled: !!b?.enabled,
    type: b?.type === 'video' ? 'video' : 'image',
    url: b?.url || '',
    blur: Number(b?.blur ?? 8),
    overlay: Number(b?.overlay ?? 50),
  };
}
