import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { adminQuestion, api, createTestContext, destroyTestContext, type TestContext } from './helpers.js';

let ctx: TestContext;

beforeEach(async () => {
  ctx = await createTestContext();
});

afterEach(async () => {
  await destroyTestContext(ctx);
});

async function startRoam(payload: Record<string, unknown> = {}) {
  const result = await api(ctx, 'POST', '/api/roam-sessions', {
    filter: {},
    durationMinutes: null,
    questionOrder: 'random',
    optionOrder: 'original',
    ...payload,
  });
  expect(result.status).toBe(200);
  return result.body as { id: number; sequenceNumber: number };
}

async function preview(query: string) {
  const result = await api(ctx, 'GET', `/api/roam/preview${query}`);
  expect(result.status).toBe(200);
  return (result.body as { total: number }).total;
}

async function previewBoth(query: string) {
  const result = await api(ctx, 'GET', `/api/roam/preview${query}`);
  expect(result.status).toBe(200);
  return result.body as { total: number; cards: number };
}

describe('漫游', () => {
  it('一次只返回 33 题，按 offset 取下一批，索引覆盖整卷', async () => {
    const created = await startRoam();
    const first = await api(ctx, 'GET', `/api/practice-sessions/${created.id}?offset=0&limit=33`);
    expect(first.status).toBe(200);
    expect(first.body.questions).toHaveLength(33);
    // 一次一组：默认只抽 33 题
    expect(first.body.window).toEqual({ offset: 0, limit: 33, total: 33 });
    expect(first.body.total).toBe(33);
    expect(first.body.index).toHaveLength(33);
    expect(first.body.session.scope).toBe('roam');

    // 再做一组：追加 33 题，编号接着往后排
    const appended = await api(ctx, 'POST', `/api/practice-sessions/${created.id}/append`, { count: 33 });
    expect(appended.status).toBe(200);
    expect(appended.body.added).toBe(33);
    expect(appended.body.view.total).toBe(66);

    const second = await api(ctx, 'GET', `/api/practice-sessions/${created.id}?offset=33&limit=33`);
    expect(second.body.questions).toHaveLength(33);
    expect(second.body.window.offset).toBe(33);
    const firstPositions = new Set(first.body.questions.map((q: { position: number }) => q.position));
    expect(second.body.questions.some((q: { position: number }) => firstPositions.has(q.position))).toBe(false);

    // 不传 limit 时返回这一组全部（含追加）
    const whole = await api(ctx, 'GET', `/api/practice-sessions/${created.id}`);
    expect(whole.body.questions).toHaveLength(66);

    // 池子只有 66 题，再追加就该报满了
    const empty = await api(ctx, 'POST', `/api/practice-sessions/${created.id}/append`, { count: 33 });
    expect(empty.status).toBe(400);
  });

  it('随时交卷：满分只算答过的题，正确率按已答计算', async () => {
    const created = await startRoam({ questionOrder: 'original' });
    const view = await api(ctx, 'GET', `/api/practice-sessions/${created.id}?offset=0&limit=33`);
    const target = view.body.questions[0] as { id: number; questionId: number; score: number };
    // 正确答案要走管理接口拿（练习视图在提交前不返回答案）
    const admin = await adminQuestion(ctx, target.questionId);
    const wrongOption = admin.options.find((option: { isCorrect: boolean }) => !option.isCorrect);
    expect(wrongOption).toBeTruthy();

    const draft = await api(ctx, 'PATCH', `/api/practice-sessions/${created.id}/draft`, {
      sessionQuestionId: target.id,
      answer: [wrongOption.id],
    });
    expect(draft.status).toBe(200);

    const submitted = await api(ctx, 'POST', `/api/practice-sessions/${created.id}/submit-paper`, {
      confirmUnanswered: true,
    });
    expect(submitted.status).toBe(200);
    const session = submitted.body.view.session;
    expect(session.status).toBe('completed');
    expect(session.isGraded).toBe(true);
    // 只答了 1 题且答错：得分 0，满分等于这一题的分值，而不是整卷 66 题
    expect(session.score).toBe(0);
    expect(session.maxScore).toBe(target.score);

    const result = await api(ctx, 'GET', `/api/practice-sessions/${created.id}/result?offset=0&limit=33`);
    expect(result.status).toBe(200);
    expect(result.body.session.correctCount).toBe(0);
    expect(result.body.session.wrongCount).toBe(1);
    expect(result.body.session.total).toBe(33);
  });

  it('筛选条件可叠加：题集 + 题型 + 错题次数，预览数一致', async () => {
    // 先制造一道错题
    const whole = await api(ctx, 'POST', '/api/practice-sessions', {
      paperId: 1,
      kind: 'full',
      feedback: 'whole_paper',
      questionOrder: 'original',
      optionOrder: 'original',
      questionType: 'all',
      durationMinutes: null,
    });
    const view = await api(ctx, 'GET', `/api/practice-sessions/${whole.body.id}?limit=1`);
    const target = view.body.questions[0];
    await api(ctx, 'PATCH', `/api/practice-sessions/${whole.body.id}/draft`, {
      sessionQuestionId: target.id,
      answer: [target.options.find((option: { isCorrect: boolean }) => !option.isCorrect).id],
    });
    await api(ctx, 'POST', `/api/practice-sessions/${whole.body.id}/submit-paper`, { confirmUnanswered: true });

    const collectionId = view.body.questions[0].sourcePaperId ? 1 : 1;
    expect(await preview('')).toBe(66);
    expect(await preview(`?collectionIds=${collectionId}`)).toBe(33);
    expect(await preview(`?collectionIds=${collectionId}&questionType=single`)).toBe(16);
    expect(await preview(`?collectionIds=${collectionId}&questionType=multi`)).toBe(17);
    expect(await preview(`?collectionIds=${collectionId}&minWrong=2`)).toBe(0);
    expect(await preview('?minWrong=1')).toBe(1);
    // 整卷提交会把 33 题都记成 attempt（含未答），所以「未练过」只剩另一套
    expect(await preview('?unseenOnly=1')).toBe(33);

    const created = await startRoam({
      filter: { collectionIds: [collectionId], questionType: 'single', minWrong: 1 },
    });
    const roam = await api(ctx, 'GET', `/api/practice-sessions/${created.id}`);
    expect(roam.body.total).toBe(1);
    expect(roam.body.session.title).toContain('漫游');
    // 标题有长度上限，长条件会被截断成「…」
    expect(roam.body.session.title.length).toBeLessThanOrEqual(22);
  });

  it('知识点卡挂在题集上时也能混进漫游（不依赖题目关联）', async () => {
    const db = ctx.holder.db;
    const at = new Date().toISOString();
    // 只放卡、没有题的题集：卡直接挂 collection_id，跟任何题目都没有 card_questions 关联
    const deckId = Number(
      db
        .prepare(
          `INSERT INTO collections (name, year, publisher, description, is_demo, sort_order, created_at)
           VALUES ('只放卡的题集', 2026, '', '', 0, 99, ?)`,
        )
        .run(at).lastInsertRowid,
    );
    const insertCard = db.prepare(
      `INSERT INTO cards (type, title, front, back, cloze_text, compare, collection_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, '', '[]', ?, ?, ?)`,
    );
    insertCard.run('qa', '卡一', '正面一', '背面一', deckId, at, at);
    insertCard.run('qa', '卡二', '正面二', '背面二', deckId, at, at);

    // 没指定卡的来源题集时，这类卡不算进漫游
    const withoutScope = await previewBoth('?cards=1&cardEvery=5');
    expect(withoutScope.total).toBe(66);

    // 指定了来源题集就按 cards.collection_id 直接命中
    const withScope = await previewBoth(`?cards=1&cardEvery=5&cardCollectionIds=${deckId}`);
    expect(withScope.cards).toBe(2);

    // 卡型筛选同样生效
    const withType = await previewBoth(`?cards=1&cardEvery=5&cardCollectionIds=${deckId}&cardTypes=trap`);
    expect(withType.cards).toBe(0);

    const created = await startRoam({ filter: { cards: true, cardEvery: 5, cardCollectionIds: [deckId] } });
    const roam = await api(ctx, 'GET', `/api/practice-sessions/${created.id}`);
    expect(roam.body.cardCount).toBe(2);
    expect(roam.body.cards.map((card: { title: string }) => card.title).sort()).toEqual(['卡一', '卡二']);
    // 卡和题共用一个题号：33 题 + 2 张卡
    expect(roam.body.total).toBe(35);
    expect(roam.body.items.filter((item: { kind: string }) => item.kind === 'card')).toHaveLength(2);
  });

  it('错题来源只包含错过的题', async () => {
    const whole = await api(ctx, 'POST', '/api/practice-sessions', {
      paperId: 1,
      kind: 'full',
      feedback: 'whole_paper',
      questionOrder: 'original',
      optionOrder: 'original',
      questionType: 'all',
      durationMinutes: null,
    });
    const view = await api(ctx, 'GET', `/api/practice-sessions/${whole.body.id}`);
    const target = view.body.questions[0];
    await api(ctx, 'PATCH', `/api/practice-sessions/${whole.body.id}/draft`, {
      sessionQuestionId: target.id,
      answer: [target.options.find((option: { isCorrect: boolean }) => !option.isCorrect).id],
    });
    await api(ctx, 'POST', `/api/practice-sessions/${whole.body.id}/submit-paper`, { confirmUnanswered: true });

    const created = await startRoam({ filter: { minWrong: 1 } });
    const roam = await api(ctx, 'GET', `/api/practice-sessions/${created.id}?offset=0&limit=33`);
    expect(roam.body.total).toBe(1);
    expect(roam.body.questions[0].questionId).toBe(target.questionId);
  });

  it('加权规则会明显改变抽中的题（单选 ×1000）', async () => {
    const created = await startRoam({ filter: { weights: [{ kind: 'type', type: 'single', factor: 1000 }] } });
    const roam = await api(ctx, 'GET', `/api/practice-sessions/${created.id}`);
    const types = (roam.body.questions as { type: string }[]).map((question) => question.type);
    expect(types).toHaveLength(33);
    // 题库里只有 32 道单选，加权后几乎全被抽走
    expect(types.filter((type) => type === 'single').length).toBeGreaterThanOrEqual(30);

    // 同一题库不加权时不会这么偏
    const plain = await startRoam({ filter: {} });
    const plainView = await api(ctx, 'GET', `/api/practice-sessions/${plain.id}`);
    const plainSingle = (plainView.body.questions as { type: string }[]).filter((question) => question.type === 'single').length;
    expect(plainSingle).toBeLessThan(30);
  });

  it('预览会算每一条加权规则命中多少题、每组预计出几道', async () => {
    // 不带权重：只有池子大小
    const plain = await api(ctx, 'GET', '/api/roam/preview');
    expect(plain.body.weights.pool).toBe(plain.body.total);
    expect(plain.body.weights.rules).toEqual([]);

    const weighted = await api(
      ctx,
      'GET',
      `/api/roam/preview?weights=${encodeURIComponent(JSON.stringify([{ kind: 'type', factor: 50, type: 'single' }]))}`,
    );
    expect(weighted.status).toBe(200);
    // 加权不改题库范围，只改概率
    expect(weighted.body.total).toBe(plain.body.total);
    const singles = (
      ctx.holder.db.prepare("SELECT COUNT(*) AS n FROM questions WHERE type = 'single' AND blank_count = 0").get() as {
        n: number;
      }
    ).n;
    const rule = weighted.body.weights.rules[0] as { hit: number; expected: number; baseline: number };
    expect(rule.hit).toBe(singles);
    expect(rule.baseline).toBeCloseTo((33 * singles) / plain.body.total, 5);
    // 倍数 50 后卡在「一组只有 33 题」的上限，所以只能比不加权时明显高，不会超过 33
    expect(rule.expected).toBeGreaterThan(rule.baseline * 1.5);
    expect(rule.expected).toBeLessThanOrEqual(33);
  });

  it('加权规则一道题都没命中时，预览会明确指出它不生效', async () => {
    // 题库里没有收藏过的题，收藏加权必是 0 命中
    const result = await api(
      ctx,
      'GET',
      `/api/roam/preview?weights=${encodeURIComponent(JSON.stringify([{ kind: 'favorite', factor: 50 }]))}`,
    );
    expect(result.status).toBe(200);
    const rule = result.body.weights.rules[0] as { hit: number; expected: number };
    expect(rule.hit).toBe(0);
    expect(rule.expected).toBe(0);
  });

  it('倍数 1 或空规则等于没加，不影响抽样', async () => {
    const created = await startRoam({ filter: { weights: [{ kind: 'type', type: 'single', factor: 1 }] } });
    const roam = await api(ctx, 'GET', `/api/practice-sessions/${created.id}`);
    expect(roam.body.questions).toHaveLength(33);
  });

  it('加权抽完之后可以继续追加，且不会重复出题', async () => {
    const created = await startRoam({ filter: { weights: [{ kind: 'type', type: 'multi', factor: 50 }] } });
    const first = await api(ctx, 'GET', `/api/practice-sessions/${created.id}?offset=0&limit=33`);
    const firstIds = (first.body.questions as { questionId: number }[]).map((question) => question.questionId);
    const appended = await api(ctx, 'POST', `/api/practice-sessions/${created.id}/append`, { count: 33 });
    expect(appended.status).toBe(200);
    const all = await api(ctx, 'GET', `/api/practice-sessions/${created.id}`);
    const allIds = (all.body.questions as { questionId: number }[]).map((question) => question.questionId);
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(allIds.length).toBe(66);
    expect(firstIds.every((id) => allIds.includes(id))).toBe(true);
  });
});
