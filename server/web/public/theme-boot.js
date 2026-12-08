/* diting 首屏外观启动脚本（外链，符合 script-src 'self' CSP）。
 * 只做两件事：按 ?theme= / localStorage 预设 data-theme；按 localStorage 预设 data-palette。
 * 站点玻璃默认值需要等 /api/public/meta，首屏不写 data-glass。
 */
(function () {
  try {
    var root = document.documentElement;
    var queryTheme = null;
    try {
      queryTheme = new URLSearchParams(window.location.search).get('theme');
    } catch (e) {
      queryTheme = null;
    }

    var theme = (queryTheme === 'light' || queryTheme === 'dark' || queryTheme === 'auto')
      ? queryTheme
      : null;
    if (!theme) {
      try { theme = window.localStorage.getItem('diting-theme'); } catch (e) { theme = null; }
    }

    if (theme === 'light') root.setAttribute('data-theme', 'light');
    else root.removeAttribute('data-theme');

    var palette = null;
    try { palette = window.localStorage.getItem('diting-palette'); } catch (e) { palette = null; }
    if (palette === 'emerald' || palette === 'soft' || palette === 'high-contrast' || palette === 'midnight' || palette === 'red') {
      root.setAttribute('data-palette', palette);
    }
  } catch (e) {
    /* 隐私模式或异常环境下静默失败，交给运行时兜底 */
  }
})();
