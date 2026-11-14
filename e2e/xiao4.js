const { chromium } = require('playwright');

const BASE = process.env.E2E_BASE || 'http://localhost:8902';
const PAPER_ID = Number(process.env.E2E_PAPER_ID || 3);

function assert(condition, message) {
  if (!condition) throw new Error('ASSERT: ' + message);
}

async function main() {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push('console: ' + message.text());
  });
  const results = {};

  // 1. 校对台：132 题，已校对 11，待核对 1
  await page.goto(BASE + '/admin/source', { waitUntil: 'networkidle' });
  await page.getByText('题库校对台').waitFor();
  const cards = await page.locator('a[href^="/admin/source/"]').count();
  assert(cards === 132, '校对台应列出 132 题，实际 ' + cards);
  const summary = await page.locator('section').first().innerText();
  assert(summary.includes('132'), '总题数应为 132');
  assert(summary.includes('11'), '已校对应为 11');
  const filtered = await page.evaluate(async () => {
    const data = await fetch('/api/source/overview?status=proofread').then((r) => r.json());
    return data.questions.length;
  });
  assert(filtered === 11, '筛选已校对应为 11 题，实际 ' + filtered);
  results.proofreadFilter = filtered;

  // 2. 单题校对：页面图加载、四维状态、答案双路、问题与选项分析
  await page.goto(BASE + '/admin/source/86', { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: '校对状态' }).waitFor();
  const images = page.locator('img[alt="题目页"], img[alt="解析页"]');
  await page.waitForTimeout(800);
  const sizes = await images.evaluateAll((nodes) => nodes.map((n) => ({ w: n.naturalWidth, h: n.naturalHeight })));
  assert(sizes.length === 2 && sizes.every((s) => s.w > 500 && s.h > 500), '题目页/解析页原图应加载');
  assert((await page.getByText('水印/裁切遮挡').count()) >= 1, '1-20 应显示遮挡问题');
  assert((await page.getByText('速查表', { exact: false }).count()) >= 1, '应显示答案速查表证据');
  assert((await page.getByText('逐题答案框', { exact: false }).count()) >= 1, '应显示逐题答案框证据');
  results.imageSizes = sizes;

  // 3. 待核对清单
  await page.goto(BASE + '/review', { waitUntil: 'networkidle' });
  await page.getByText('待核对清单').waitFor();
  const issueRows = await page.locator('div.rounded-lg.border').filter({ hasText: '待核对' }).count();
  assert(issueRows >= 10, '待核对至少 10 条，实际 ' + issueRows);
  results.issueRows = issueRows;

  // 4. 六类语义角色编辑器
  await page.goto(BASE + '/admin/questions/86', { waitUntil: 'networkidle' });
  await page.getByText('来源与校对状态').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const editButtons = page.getByRole('button', { name: '编辑', exact: true });
  assert((await editButtons.count()) > 0, '应有可编辑的标注');
  await editButtons.first().click();
  await page.getByText('语义角色', { exact: true }).waitFor();
  await page.getByRole('combobox').filter({ hasText: /核心结论|理解依据|条件范围/ }).first().click();
  await page.waitForTimeout(300);
  const roleOptions = await page.getByRole('option').count();
  assert(roleOptions === 6, '语义角色应为 6 类，实际 ' + roleOptions);
  await page.keyboard.press('Escape');
  await page.getByText('标注原因', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  results.roleOptions = roleOptions;

  // 5. 练习：整卷提交前不泄露，提交后显示逐项分析与辅助讲解
  const session = await page.evaluate(async (paperId) => {
    const created = await fetch('/api/practice-sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        paperId,
        kind: 'full',
        feedback: 'whole_paper',
        questionOrder: 'original',
        optionOrder: 'original',
        durationMinutes: 40,
      }),
    }).then((r) => r.json());
    const view = await fetch(`/api/practice-sessions/${created.id}`).then((r) => r.json());
    return { id: created.id, first: view.questions[0], total: view.questions.length, leak: 'analysis' in view.questions[0] };
  }, PAPER_ID);
  assert(session.total === 33, '整卷应为 33 题');
  assert(session.leak === false, '提交前不得返回解析');
  results.sessionBeforeSubmit = { total: session.total, leak: session.leak };

  await page.evaluate(async (sessionId) => {
    const view = await fetch(`/api/practice-sessions/${sessionId}`).then((r) => r.json());
    for (const q of view.questions.slice(0, 2)) {
      const detail = await fetch(`/api/questions/${q.questionId}`).then((r) => r.json());
      const correct = detail.options.filter((o) => o.is_correct).map((o) => o.id);
      await fetch(`/api/practice-sessions/${sessionId}/draft`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionQuestionId: q.id, answer: correct }),
      });
    }
    await fetch(`/api/practice-sessions/${sessionId}/submit-paper`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirmUnanswered: true }),
    });
  }, session.id);

  await page.goto(`${BASE}/records/${session.id}`, { waitUntil: 'networkidle' });
  await page.getByText('本次成绩', { exact: false }).first().waitFor().catch(() => {});
  const guideButtons = page.getByText('辅助讲解', { exact: false });
  assert((await guideButtons.count()) >= 1, '复盘页应显示辅助讲解入口');
  await page.getByText('逐项分析', { exact: false }).first().waitFor();
  const legend = page.locator('[title*="条件"], [title*="核心"], [title*="辨析"]');
  results.legendCount = await legend.count();
  await guideButtons.first().click();
  await page.waitForTimeout(300);
  assert((await page.getByText('AI 草稿').count()) >= 1, '辅助讲解应标明 AI 草稿');

  // 6. 手机端无横向溢出
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  for (const path of ['/admin/source', '/admin/source/86', '/review', `/records/${session.id}`]) {
    await mobile.goto(BASE + path, { waitUntil: 'networkidle' });
    await mobile.waitForTimeout(500);
    const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(overflow <= 1, path + ' 手机端横向溢出 ' + overflow + 'px');
  }

  await browser.close();
  console.log(JSON.stringify({ ok: true, results, errors }, null, 2));
  if (errors.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
