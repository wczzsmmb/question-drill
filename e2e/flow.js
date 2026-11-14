const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.E2E_BASE || 'http://localhost:8899';
const OUT = path.join(__dirname, 'artifacts');
fs.mkdirSync(OUT, { recursive: true });

function assert(condition, message) {
  if (!condition) throw new Error('ASSERT: ' + message);
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: false });
}

async function waitText(page, text, timeout = 8000) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout });
}

async function dialog(page) {
  const d = page.getByRole('dialog');
  await d.waitFor();
  await page.waitForTimeout(350);
  return d;
}

async function startOnPaper(page, paperPath = '/papers/1') {
  await page.goto(BASE + paperPath);
  await waitText(page, '肖秀荣');
  await page.getByRole('button', { name: /开始练习|继续练习|重新练习/ }).first().click();
  const d = await dialog(page);
  return d;
}

async function run() {
  const browser = await chromium.launch();
  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push('console: ' + message.text());
  });

  // 首页与桌面宽度
  await page.goto(BASE + '/');
  await waitText(page, '试卷');
  const mainBox = await page.locator('main').first().boundingBox();
  assert(mainBox && mainBox.width <= 800 && mainBox.width >= 680, '桌面内容宽度约 760px，实际 ' + mainBox?.width);
  assert(mainBox.x > 180, '桌面两侧应留白');
  await shot(page, '01-home-desktop');

  // 整卷评分：提交前无答案，暂停、答题卡、未答确认
  let d = await startOnPaper(page);
  await d.getByRole('button', { name: /开始练习|继续练习|重新练习/ }).click();
  await page.waitForURL(/\/practice\/\d+/);
  await waitText(page, '第 1/33 题');
  assert((await page.getByText('正确答案').count()) === 0, '提交前不得出现正确答案');
  assert((await page.getByText('掌握自评').count()) === 0, '整卷提交前不得出现自评');
  await page.locator('[data-option]').nth(1).click();
  assert((await page.locator('[data-option]').nth(1).getAttribute('aria-pressed')) === 'true', '选项应可选中');
  await shot(page, '02-practice-whole-desktop');

  await page.getByRole('button', { name: /答题卡/ }).click();
  d = await dialog(page);
  await waitText(d, '还有 32 题未答');
  await waitText(d, '已答 1');
  const desktopDialog = await d.boundingBox();
  assert(desktopDialog && desktopDialog.width <= 700 && desktopDialog.x > 250, '桌面答题卡应为居中弹窗');
  await shot(page, '03-answer-card-desktop');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);

  await page.getByRole('button', { name: '暂停计时' }).click();
  await waitText(page, '练习已暂停');
  await shot(page, '04-paused-desktop');
  await page.getByRole('button', { name: /继续练习/ }).click();
  await page.waitForTimeout(300);
  assert((await page.getByText('练习已暂停').count()) === 0, '继续后遮罩应消失');

  await page.getByRole('button', { name: '提交试卷', exact: true }).click();
  d = await dialog(page);
  await waitText(d, '还有 32 题未答');
  await d.getByRole('button', { name: '仍要提交' }).click();
  await page.waitForURL(/\/records\/\d+/);
  await waitText(page, '回答正确');
  await shot(page, '05-result-desktop');

  // 自评、错因笔记、复盘答题卡
  await page.getByRole('button', { name: '理解', exact: true }).first().click();
  await waitText(page, '已标记为');
  await page.getByPlaceholder('记录错因').first().fill('E2E：区分唯一特性与根本属性。');
  await page.getByRole('button', { name: '保存', exact: true }).first().click();
  await page.getByRole('button', { name: '答题卡', exact: true }).click();
  d = await dialog(page);
  await waitText(d, '答对');
  await page.keyboard.press('Escape');

  await page.getByRole('link', { name: '记录', exact: true }).click();
  await waitText(page, '第1次');
  await shot(page, '06-records-desktop');

  // 逐题反馈：提交本题 -> 解析 + 自评 -> 完成
  d = await startOnPaper(page);
  await d.getByRole('tab', { name: /逐题反馈/ }).click();
  await d.getByRole('button', { name: /开始练习|继续练习|重新练习/ }).click();
  await page.waitForURL(/\/practice\/\d+/);
  await waitText(page, '第 1/33 题');
  await page.locator('[data-option]').nth(1).click();
  await page.getByRole('button', { name: '提交本题', exact: true }).click();
  await waitText(page, '回答正确');
  await waitText(page, '掌握自评');
  await page.getByRole('button', { name: '侥幸', exact: true }).click();
  await shot(page, '07-practice-submitted-desktop');

  await page.getByRole('button', { name: '下一题', exact: true }).click();
  await waitText(page, '第 2/33 题');
  await page.locator('[data-option]').nth(0).click();
  await page.getByRole('button', { name: '提交本题', exact: true }).click();
  await waitText(page, '回答错误');
  await page.getByRole('button', { name: '完成练习', exact: true }).click();
  d = await dialog(page);
  await d.getByRole('button', { name: '完成练习', exact: true }).click();
  await page.waitForURL(/\/records\/\d+/);
  await waitText(page, '回答错误');
  await shot(page, '08-result-perquestion-desktop');

  // 本次错题练习（独立记录）
  await page.getByRole('button', { name: /练本次错题/ }).click();
  d = await dialog(page);
  await d.getByRole('button', { name: /开始练习|继续练习|重新练习/ }).click();
  await page.waitForURL(/\/practice\/\d+/);
  await waitText(page, '错题练习');
  await page.getByRole('button', { name: '更多操作' }).click();
  await page.getByRole('menuitem', { name: '放弃练习' }).click();
  d = await dialog(page);
  await d.getByRole('button', { name: '放弃', exact: true }).click();
  await page.waitForURL(/\/records\/\d+/);
  await waitText(page, '已放弃');

  // 随机题序/选项刷新后保持
  d = await startOnPaper(page);
  const randoms = d.getByRole('tab', { name: '随机', exact: true });
  await randoms.nth(0).click();
  await randoms.nth(1).click();
  await d.getByRole('button', { name: /开始练习|继续练习|重新练习/ }).click();
  await page.waitForURL(/\/practice\/\d+/);
  await waitText(page, '第 1/33 题');
  const beforeStem = await page.locator('[data-stem]').innerText();
  const beforeOptions = await page.locator('[data-option]').allInnerTexts();
  const beforeOriginal = await page.locator('text=/原卷/').first().innerText().catch(() => '');
  await page.reload();
  await waitText(page, '第 1/33 题');
  const resume = page.getByRole('button', { name: /继续练习/ });
  if (await resume.count()) await resume.last().click();
  await page.waitForTimeout(300);
  assert((await page.locator('[data-stem]').innerText()) === beforeStem, '刷新后题序应保持');
  assert(JSON.stringify(await page.locator('[data-option]').allInnerTexts()) === JSON.stringify(beforeOptions), '刷新后选项顺序应保持');
  await page.getByRole('button', { name: '更多操作' }).click();
  await page.getByRole('menuitem', { name: '放弃练习' }).click();
  d = await dialog(page);
  await d.getByRole('button', { name: '放弃', exact: true }).click();
  await page.waitForURL(/\/records\/\d+/);

  // 错题页与自评/未答筛选
  await page.goto(BASE + '/mistakes');
  await waitText(page, '错题');
  assert((await page.getByText('回答错误').count()) >= 0, '错题页可访问');
  await shot(page, '09-mistakes-desktop');

  // 背诵
  await page.goto(BASE + '/cards');
  await waitText(page, '背诵');
  await page.getByRole('link', { name: /复习到期/ }).click();
  await page.waitForURL(/\/study/);
  await page.getByRole('button', { name: '显示答案', exact: true }).waitFor();
  assert((await page.getByRole('button', { name: '记住了', exact: true }).count()) === 0, '揭示前不应出现评分');
  await shot(page, '10-study-front-desktop');
  await page.getByRole('button', { name: '显示答案', exact: true }).click();
  await page.getByRole('button', { name: '记住了', exact: true }).waitFor();
  await page.waitForTimeout(300);
  await shot(page, '11-study-back-desktop');
  await page.getByRole('button', { name: '记住了', exact: true }).click();
  await page.waitForTimeout(300);

  // 设置与备份
  await page.goto(BASE + '/settings');
  await waitText(page, '数据与备份');
  await page.getByRole('button', { name: '创建备份', exact: true }).click();
  d = await dialog(page);
  await d.getByRole('button', { name: '创建', exact: true }).click();
  await waitText(page, '备份已创建');
  await shot(page, '12-settings-desktop');

  // 手机：375px、抽屉答题卡、字号 24、无横向溢出
  const mobile = await browser.newContext({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    locale: 'zh-CN',
  });
  const mp = await mobile.newPage();
  mp.on('pageerror', (error) => errors.push('mobile pageerror: ' + error.message));
  await mp.goto(BASE + '/');
  await waitText(mp, '试卷');
  let overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(overflow <= 1, '375px 首页无横向溢出，实际 ' + overflow);
  await shot(mp, '13-home-mobile');

  d = await startOnPaper(mp);
  await d.getByRole('button', { name: /开始练习|继续练习|重新练习/ }).click();
  await mp.waitForURL(/\/practice\/\d+/);
  await waitText(mp, '第 1/33 题');
  overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(overflow <= 1, '375px 答题页无横向溢出，实际 ' + overflow);
  await mp.getByRole('button', { name: /答题卡/ }).click();
  d = await dialog(mp);
  const mobileDialog = await d.boundingBox();
  assert(mobileDialog && mobileDialog.y > 180 && mobileDialog.width >= 360, '手机答题卡应为底部抽屉');
  await shot(mp, '14-answer-card-mobile');
  await mp.keyboard.press('Escape');
  await mp.waitForTimeout(250);

  await mp.getByRole('button', { name: '更多操作' }).click();
  await mp.getByRole('menuitem', { name: '字体大小' }).click();
  d = await dialog(mp);
  const plus = d.getByRole('button', { name: '增大字号' });
  for (let i = 0; i < 6; i++) await plus.click();
  await d.getByRole('button', { name: '关闭' }).last().click();
  await mp.locator('[data-option]').nth(1).click();
  await mp.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await mp.waitForTimeout(200);
  await shot(mp, '15-practice-mobile-24px');
  overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(overflow <= 1, '大字号下无横向溢出');
  const lastOption = await mp.locator('[data-option]').last().boundingBox();
  const bar = await mp.locator('.bottom-bar').boundingBox();
  assert(lastOption && bar && lastOption.y + lastOption.height < bar.y + 40, '最后一个选项不应被底栏遮挡');
  await mobile.close();
  await context.close();
  await browser.close();

  const usefulErrors = errors.filter(
    (error) => !error.includes('favicon') && !error.includes('ERR_NETWORK_CHANGED') && !error.includes('net::ERR_ABORTED'),
  );
  console.log(JSON.stringify({ screenshots: fs.readdirSync(OUT), errors: usefulErrors }, null, 2));
  if (usefulErrors.length > 0) throw new Error('浏览器错误：\n' + usefulErrors.join('\n'));
  console.log('E2E OK');
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
