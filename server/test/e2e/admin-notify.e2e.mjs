// ============================================================
// 后台通知面板冒烟（/admin/alerting/channels）
//
// 覆盖：页面渲染 → 渠道/通知组两张表 → 新增 Webhook 弹窗（切预设格式的联动）
//       → 新增通知组弹窗（事件 chip 本地切换）→ 无 JS 异常。
// 只做只读/本地交互，不保存、不测试发送、不删除任何数据。
//
// 用法：
//   E2E_BASE_URL=https://192.168.0.6 E2E_PLAYWRIGHT_DIR=~/diting-e2e npm run e2e:notify
// 可选 E2E_OUT_DIR 输出截图；退出码 0 通过 / 1 断言失败 / 2 环境缺失。
// ============================================================
import { openAdminPage, createChecks, shot } from './_admin-e2e.mjs';

const { log, check, finish } = createChecks('e2e:notify');
let browser;

try {
  const session = await openAdminPage('e2e:notify');
  browser = session.browser;
  const { base, page, errs } = session;

  await page.goto(base + '/admin/alerting/channels');
  await page.getByRole('heading', { name: '通知渠道', exact: true }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(700);

  check(await page.getByRole('heading', { name: '通知渠道', exact: true }).isVisible(), '通知渠道面板已渲染');
  check(await page.getByRole('heading', { name: '通知组', exact: true }).isVisible(), '通知组面板已渲染');

  const tables = page.locator('#sec-channels table');
  const tableCount = await tables.count();
  check(tableCount === 2, '渠道/通知组两张表', `tables=${tableCount}`);

  const channelRows = tableCount >= 1 ? await tables.nth(0).locator('tbody tr').count() : 0;
  const groupRows = tableCount >= 2 ? await tables.nth(1).locator('tbody tr').count() : 0;
  log(`渠道 ${channelRows} 条 / 通知组 ${groupRows} 条`);

  const headers = (await page.locator('#sec-channels thead').allTextContents()).join(' ');
  check(/名称/.test(headers) && /类型/.test(headers) && /操作/.test(headers), '渠道表头完整');
  check(/分组名/.test(headers) && /订阅事件/.test(headers) && /投递渠道/.test(headers), '通知组表头完整');

  check(await page.getByRole('button', { name: '新增 Webhook', exact: true }).isVisible(), '新增 Webhook 按钮可见');
  check(await page.getByRole('button', { name: '新增通知组', exact: true }).isVisible(), '新增通知组按钮可见');

  // ---- 新增 Webhook 弹窗（不保存）----
  await page.getByRole('button', { name: '新增 Webhook', exact: true }).click();
  const dlg = page.locator('.fixed.inset-0').last();
  await dlg.getByRole('heading', { name: '新增 Webhook', exact: true }).waitFor({ timeout: 5000 });
  check(await dlg.getByText('Webhook 地址').first().isVisible(), 'Webhook 弹窗字段完整');

  const format = dlg.locator('label').filter({ hasText: '消息格式' }).locator('select');
  await format.selectOption('feishu');
  const method = dlg.locator('label').filter({ hasText: '请求方法' }).locator('select');
  check(await method.isDisabled(), '预设格式锁定请求方法');
  check(await dlg.locator('input[type=password]').isVisible(), '飞书签名密钥输入可见');
  await shot(page, 'notify-webhook-dialog');
  await dlg.getByRole('button', { name: '取消', exact: true }).click();
  await dlg.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});

  // ---- 新增通知组弹窗（不保存）----
  await page.getByRole('button', { name: '新增通知组', exact: true }).click();
  const gdlg = page.locator('.fixed.inset-0').last();
  await gdlg.getByRole('heading', { name: '新增通知组', exact: true }).waitFor({ timeout: 5000 });
  check(await gdlg.getByText('订阅事件').first().isVisible(), '通知组事件区可见');
  check(await gdlg.getByText('投递渠道').first().isVisible(), '通知组渠道区可见');

  const chips = gdlg.locator('button.rounded-full');
  const chipCount = await chips.count();
  check(chipCount > 0, '事件/渠道 chip 已渲染', `chips=${chipCount}`);
  if (chipCount > 0) {
    const first = chips.first();
    const label = ((await first.textContent()) || '').trim();
    const before = (await first.getAttribute('class')) || '';
    await first.click();
    const after = (await first.getAttribute('class')) || '';
    check(before !== after, '事件 chip 可切换（本地状态）', label);
  }
  await shot(page, 'notify-group-dialog');
  await gdlg.getByRole('button', { name: '取消', exact: true }).click();

  check(errs.length === 0, '无 JS 异常', errs.slice(0, 3).join(' | '));
} catch (e) {
  check(false, '脚本执行', e.message);
} finally {
  if (browser) await browser.close();
}
finish();
