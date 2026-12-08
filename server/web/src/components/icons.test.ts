import { describe, expect, it } from 'vitest';
import { createSSRApp, h, type Component } from 'vue';
import { renderToString } from 'vue/server-renderer';
import * as icons from './icons';

const expectedNames = 'Alarm ApplicationMenu ApplicationTwo ArrowDown ArrowLeft ArrowRight ArrowUp Calendar ChartLine Code Computer Cpu Dashboard DashboardOne Data Delete Down Download FileText Folder GridFour GridTwo HardDisk Home Key LayoutFour LayoutOne LayoutTwo Link ListTwo Log Logout Memory Monitor Refresh Remind Robot Search Server SettingTwo ShoppingBag Speed SpeedOne Star Switch Theme Thermometer Ticket Time Timer TransferData Upload User VideoOne Wallet Wifi Sun Moon'.split(' ');

async function render(component: Component, props: Record<string, unknown> = {}) {
  return renderToString(createSSRApp({ render: () => h(component, props) }));
}

describe('内联 SVG 图标', () => {
  it('导出集合与迁移清单一致', () => {
    expect(Object.keys(icons).sort()).toEqual([...expectedNames].sort());
  });

  it('保留尺寸、描边、颜色继承与旋转类名', async () => {
    const html = await render(icons.Alarm, { size: 26, strokeWidth: 2, spin: true });
    expect(html).toContain('<svg width="26" height="26" viewBox="0 0 48 48" fill="none">');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('stroke-width="2"');
    expect(html).toContain('i-icon-spin');
  });

  it('动态 fill 同时驱动收藏图标的 stroke 与 fill', async () => {
    const html = await render(icons.Star, { fill: '#f5a623', theme: 'filled' });
    expect(html).toContain('stroke="#f5a623"');
    expect(html).toContain('fill="#f5a623"');
  });

  it('同一页面中的 Upload 使用独立 mask id', async () => {
    const html = await renderToString(createSSRApp({
      render: () => h('div', [h(icons.Upload), h(icons.Upload)]),
    }));
    const ids = [...html.matchAll(/id="([^"]+)"/g)].map((match) => match[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(html.match(/url\(#[^)]+\)/g)).toEqual(ids.map((id) => `url(#${id})`));
  });
});
