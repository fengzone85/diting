// ============================================================
// 后台主题面板冒烟（/admin/template 内的「主题市场」）
//
// 覆盖：面板渲染 → 已安装列表 → 配置/备份弹窗（存在时）→ 市场 tab
//       → URL 导入区 → 来源管理弹窗 → 切回已安装 → 无 JS 异常。
// 只做只读/本地交互：不启用、不更新、不安装、不导入、不删除、不回滚。
//
// 用法：
//   E2E_BASE_URL=https://192.168.0.6 E2E_PLAYWRIGHT_DIR=~/diting-e2e npm run e2e:theme
// 可选 E2E_OUT_DIR 输出截图；退出码 0 通过 / 1 断言失败 / 2 环境缺失。
// ============================================================
import { openAdminPage, createChecks, shot } from './_admin-e2e.mjs';

const { log, check, finish } = createChecks('e2e:theme');
let browser;

try {
  const session = await openAdminPage('e2e:theme');
  browser = session.browser;
  const { base, page, errs } = session;

  await page.goto(base + '/admin/template');
  await page.getByRole('heading', { name: '主题市场', exact: true }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(600);

  check(await page.getByRole('heading', { name: '主题市场', exact: true }).isVisible(), '主题面板已渲染');
  check(await page.getByRole('button', { name: '已安装', exact: true }).isVisible(), '已安装 tab 可见');
  check(await page.getByRole('button', { name: '市场', exact: true }).isVisible(), '市场 tab 可见');

  // 等已安装列表返回（主题链接）或空态出现，最多 15s；超时后由下方断言给出 BAD。
  await page.waitForFunction(() => {
    const hasTheme = !!document.querySelector('a[href^="/?theme="]');
    return hasTheme || (document.body.textContent || '').includes('还没有安装任何主题');
  }, null, { timeout: 15000 }).catch(() => {});
  const previewCount = await page.getByRole('link', { name: '预览', exact: true }).count();
  const emptyCount = await page.getByText('还没有安装任何主题', { exact: true }).count();
  check(previewCount > 0 || emptyCount > 0, '已安装列表已渲染', `themes=${previewCount}`);
  log(`已安装主题 ${previewCount} 个`);

  // ---- 配置弹窗（存在可配置主题时；只开/关）----
  const configBtns = page.getByRole('button', { name: '配置', exact: true });
  if (await configBtns.count() > 0) {
    await configBtns.first().click();
    const dlg = page.locator('.fixed.inset-0').last();
    await dlg.locator('h3').waitFor({ timeout: 10000 });
    const title = ((await dlg.locator('h3').textContent()) || '').trim();
    check(title.startsWith('配置「'), '配置弹窗标题', title);
    await shot(page, 'theme-config-dialog');
    await dlg.getByRole('button', { name: '取消', exact: true }).click();
  } else {
    log('跳过配置弹窗：当前没有可配置主题');
  }

  // ---- 备份弹窗（存在非内置主题时；只开/关）----
  const backupBtns = page.getByRole('button', { name: '备份', exact: true });
  if (await backupBtns.count() > 0) {
    await backupBtns.first().click();
    const dlg = page.locator('.fixed.inset-0').last();
    await dlg.locator('h3').waitFor({ timeout: 10000 });
    const title = ((await dlg.locator('h3').textContent()) || '').trim();
    check(title.includes('备份'), '备份弹窗标题', title);
    await shot(page, 'theme-backups-dialog');
    await dlg.getByRole('button', { name: '关闭', exact: true }).click();
  } else {
    log('跳过备份弹窗：当前只有内置主题或列表为空');
  }

  // ---- 市场 tab ----
  await page.getByRole('button', { name: '市场', exact: true }).click();
  await page.getByText('从 URL / GitHub 导入', { exact: true }).waitFor({ timeout: 10000 });
  check(await page.getByRole('button', { name: '刷新目录', exact: true }).isVisible(), '刷新目录按钮可见');
  check(await page.getByRole('button', { name: '管理来源', exact: true }).isVisible(), '管理来源按钮可见');
  check(await page.getByRole('button', { name: '导入', exact: true }).isVisible(), 'URL 导入区可见');
  await shot(page, 'theme-market-tab');

  // ---- 来源管理弹窗（只开/关）----
  await page.getByRole('button', { name: '管理来源', exact: true }).click();
  const sdlg = page.locator('.fixed.inset-0').last();
  await sdlg.getByRole('heading', { name: '管理来源', exact: true }).waitFor({ timeout: 5000 });
  check(await sdlg.getByText('添加来源', { exact: true }).first().isVisible(), '添加来源区可见');
  check(await sdlg.locator('input[placeholder="https://example.com/v1.json"]').isVisible(), '来源地址输入可见');
  await shot(page, 'theme-source-dialog');
  await sdlg.getByRole('button', { name: '关闭', exact: true }).click();

  // ---- 切回已安装 ----
  await page.getByRole('button', { name: '已安装', exact: true }).click();
  await page.waitForTimeout(300);
  const backCount = await page.getByRole('link', { name: '预览', exact: true }).count();
  check(backCount === previewCount, '切回已安装 tab', `themes=${backCount}`);

  check(errs.length === 0, '无 JS 异常', errs.slice(0, 3).join(' | '));
} catch (e) {
  check(false, '脚本执行', e.message);
} finally {
  if (browser) await browser.close();
}
finish();
