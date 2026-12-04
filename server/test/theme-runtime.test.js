'use strict';
// theme-runtime.test.js —— 主题 HTML/CSP 纯函数快照与负向断言（Batch 3A S3A-3/S3A-5）。

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  themeRelaxedCsp,
  injectNonce,
  readThemeLanguageCookie,
  applyOfficialHtmlReplacements,
  rewriteRootAbsolutePaths,
  adaptThemeHtmlPure,
  serveThemeHtml,
} = require('../src/theme-runtime');

// ---- S3A-3：纯函数快照 ----

test('themeRelaxedCsp：包含 nonce 与关键指令', () => {
  const csp = themeRelaxedCsp('test-nonce-abc');
  assert.ok(csp.includes("script-src 'self' 'nonce-test-nonce-abc'"), '必须含 nonce');
  assert.ok(csp.includes("default-src 'self'"), '必须含 default-src');
  assert.ok(csp.includes("style-src 'self' 'unsafe-inline'"), '必须含 style-src');
  assert.ok(csp.includes("connect-src 'self' https://api.iconify.design"), '必须含 connect-src 白名单');
  assert.ok(!csp.includes('unsafe-eval'), '不得含 unsafe-eval');
});

test('injectNonce：只注入 inline script，外部脚本不受影响', () => {
  const html = '<html><body><script>inline()</script><script src="/a.js"></script><script type="module">mod()</script></body></html>';
  const result = injectNonce(html, 'n1');
  assert.ok(result.includes('<script nonce="n1">inline()</script>'), 'inline script 应注入 nonce');
  assert.ok(result.includes('<script src="/a.js"></script>'), '外部脚本不应注入 nonce');
  assert.ok(result.includes('<script nonce="n1" type="module">mod()</script>'), 'type=module 的 inline 也应注入');
});

test('readThemeLanguageCookie：合法/非法语言码', () => {
  assert.strictEqual(readThemeLanguageCookie('language=en'), 'en');
  assert.strictEqual(readThemeLanguageCookie('language=zh-CN'), 'zh-CN');
  assert.strictEqual(readThemeLanguageCookie('language=zh_CN'), 'zh-CN', '下划线转连字符（保留大小写）');
  assert.strictEqual(readThemeLanguageCookie('language=a'), '', '太短');
  assert.strictEqual(readThemeLanguageCookie('language=' + 'a'.repeat(33)), '', '太长');
  assert.strictEqual(readThemeLanguageCookie('language=<>'), '', '非法字符');
  assert.strictEqual(readThemeLanguageCookie(''), '', '空 cookie');
  assert.strictEqual(readThemeLanguageCookie('other=1'), '', '无 language cookie');
});

test('applyOfficialHtmlReplacements：标题/描述/自定义 HTML/语言', () => {
  const ui = { site_title: 'My Monitor', site_description: 'Desc', custom_head: '<meta name="x">', custom_body: '<div id="b"></div>' };
  const html = '<html lang="en"><head><title>Komari Monitor</title></head><body>A simple server monitor tool.</body></html>';
  const result = applyOfficialHtmlReplacements(html, ui, '/', 'language=zh-CN');
  assert.ok(result.includes('<title>My Monitor</title>'), '标题应替换');
  assert.ok(result.includes('Desc'), '描述应替换');
  assert.ok(result.includes('<meta name="x">'), 'custom_head 应注入');
  assert.ok(result.includes('<div id="b"></div>'), 'custom_body 应注入');
  assert.ok(result.includes('<html lang="zh-CN">'), '语言应替换');
});

test('applyOfficialHtmlReplacements：/admin 与 /terminal 不替换', () => {
  const ui = { site_title: 'X' };
  const html = '<html><head><title>Komari Monitor</title></head></html>';
  assert.ok(applyOfficialHtmlReplacements(html, ui, '/admin', '').includes('Komari Monitor'), '/admin 不替换');
  assert.ok(applyOfficialHtmlReplacements(html, ui, '/terminal/x', '').includes('Komari Monitor'), '/terminal 不替换');
});

test('rewriteRootAbsolutePaths：只重写主题目录内的一级条目', () => {
  const entries = new Set(['assets', 'favicon.ico']);
  const html = '<img src="/assets/a.png"><link href="/favicon.ico"><a href="/instance/abc">link</a><img src="//cdn.example.com/x.png">';
  const result = rewriteRootAbsolutePaths(html, entries, '/themes/test/');
  assert.ok(result.includes('src="/themes/test/assets/a.png"'), 'assets 应重写');
  assert.ok(result.includes('href="/themes/test/favicon.ico"'), 'favicon 应重写');
  assert.ok(result.includes('href="/instance/abc"'), 'SPA 深链不重写');
  assert.ok(result.includes('src="//cdn.example.com/x.png"'), '协议相对 URL 不重写');
});

test('adaptThemeHtmlPure：组合变换的快照', () => {
  const entries = new Set(['assets']);
  const html = '<html lang="en"><head><title>Komari Monitor</title></head><body><script>x()</script><img src="/assets/a.png"><img src="/nope.png"></body></html>';
  const result = adaptThemeHtmlPure(html, entries, '/themes/t/', { site_title: 'T' }, '/', '');
  assert.ok(result.includes('<title>T</title>'), '标题替换');
  assert.ok(result.includes('src="/themes/t/assets/a.png"'), '资源重写');
  assert.ok(result.includes('src="/nope.png"'), '目录外不重写');
  assert.ok(result.includes('<script>x()</script>'), 'adaptThemeHtmlPure 不注入 nonce（由 serveThemeHtml 负责）');
});

// ---- S3A-5：CSP 策略负向断言 ----

test('S3A-5：默认主题/普通 SPA 不生成 nonce、不放宽 CSP', () => {
  // 无需放宽 CSP 时，serveThemeHtml 直接发送 HTML，不设 CSP 头
  let cspSet = false;
  let sentHtml = '';
  const mockRes = {
    setHeader(name, _value) { if (name === 'Content-Security-Policy') cspSet = true; },
    send(html) { sentHtml = html; },
  };
  serveThemeHtml(mockRes, '<html><body>plain</body></html>', false);
  assert.strictEqual(cspSet, false, '不需要放宽时不应设 CSP 头');
  assert.strictEqual(sentHtml, '<html><body>plain</body></html>', 'HTML 原样发送');
});

test('S3A-5：needsRelaxedCsp=true 时才生成 nonce 并放宽 CSP', () => {
  let cspSet = false;
  let cspValue = '';
  let sentHtml = '';
  const mockRes = {
    setHeader(name, value) { if (name === 'Content-Security-Policy') { cspSet = true; cspValue = value; } },
    send(html) { sentHtml = html; },
  };
  serveThemeHtml(mockRes, '<html><body><script>inline()</script></body></html>', true);
  assert.strictEqual(cspSet, true, 'needsRelaxedCsp 时应设 CSP 头');
  assert.ok(cspValue.includes('nonce-'), 'CSP 应含 nonce');
  assert.ok(sentHtml.includes('nonce='), 'HTML 应注入 nonce');
});

test('S3A-5：nonce 每次请求随机（两次调用不同）', () => {
  const nonces = new Set();
  for (let i = 0; i < 10; i++) {
    let cspValue = '';
    const mockRes = { setHeader(n, v) { if (n === 'Content-Security-Policy') cspValue = v; }, send() {} };
    serveThemeHtml(mockRes, '<html></html>', true);
    const m = /nonce-([^']+)/.exec(cspValue);
    if (m) nonces.add(m[1]);
  }
  assert.strictEqual(nonces.size, 10, '每次 nonce 应不同');
});
