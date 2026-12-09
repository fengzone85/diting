// 外观设置纯函数：颜色解析/转换与背景归一化。
import { describe, expect, it } from 'vitest';
import { normalizeBg, parseColor, rgbToHex, toRgba } from './appearance';

describe('parseColor', () => {
  it('#rrggbbaa 解析出 hex 与 alpha 百分比', () => {
    expect(parseColor('#0d111ad9')).toEqual({ hex: '#0d111a', alpha: 85 });
  });

  it('#rrggbb 视为不透明', () => {
    expect(parseColor('#ffffff')).toEqual({ hex: '#ffffff', alpha: 100 });
  });

  it('rgba/rgb 解析，rgba 带 alpha', () => {
    expect(parseColor('rgba(13, 17, 26, 0.85)')).toEqual({ hex: '#0d111a', alpha: 85 });
    expect(parseColor('rgb(255, 0, 16)')).toEqual({ hex: '#ff0010', alpha: 100 });
  });

  it('无法识别时回退默认色', () => {
    expect(parseColor('')).toEqual({ hex: '#0a0e16', alpha: 5 });
    expect(parseColor('not-a-color')).toEqual({ hex: '#0a0e16', alpha: 5 });
  });
});

describe('rgbToHex / toRgba', () => {
  it('通道值夹紧到 0-255 并补零', () => {
    expect(rgbToHex(0, 128, 255)).toBe('#0080ff');
    expect(rgbToHex(-5, 300, 1)).toBe('#00ff01');
  });

  it('hex + alpha 百分比转 rgba', () => {
    expect(toRgba('#0d111a', 85)).toBe('rgba(13,17,26,0.850)');
    expect(toRgba('#ffffff', 100)).toBe('rgba(255,255,255,1.000)');
  });
});

describe('normalizeBg', () => {
  it('缺省值、video 类型与数值转换', () => {
    expect(normalizeBg()).toEqual({ enabled: false, type: 'image', url: '', blur: 8, overlay: 50 });
    expect(normalizeBg({ enabled: true, type: 'video', url: 'u', blur: 3, overlay: 20 }))
      .toEqual({ enabled: true, type: 'video', url: 'u', blur: 3, overlay: 20 });
    expect(normalizeBg({ type: 'image', blur: '5' as unknown as number })).toEqual({
      enabled: false, type: 'image', url: '', blur: 5, overlay: 50,
    });
  });
});
