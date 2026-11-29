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

describe('漫游', () => {
  it('一次只返回 33 题，按 offset 取下一批，索引覆盖整卷', async () => {
    const created = await startRoam();
    const first = await api(ctx, 'GET', `/api/practice-sessions/${created.id}?offset=0&limit=33`);
    expect(first.status).toBe(200);
    expect(first.body.questions).toHaveLength(33);
    expect(first.body.window).toEqual({ offset: 0, limit: 33, total: 66 });
    expect(first.body.total).toBe(66);
    expect(first.body.index).toHaveLength(66);
    expect(first.body.session.scope).toBe('roam');

    const second = await api(ctx, 'GET', `/api/practice-sessions/${created.id}?offset=33&limit=33`);
    expect(second.body.questions).toHaveLength(33);
    expect(second.body.window.offset).toBe(33);
    const firstPositions = new Set(first.body.questions.map((q: { position: number }) => q.position));
    expect(second.body.questions.some((q: { position: number }) => firstPositions.has(q.position))).toBe(false);

    // 不传 limit 时保持原来的整卷返回，老调用方不受影响
    const whole = await api(ctx, 'GET', `/api/practice-sessions/${created.id}`);
    expect(whole.body.questions).toHaveLength(66);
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
    expect(result.body.session.total).toBe(66);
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
    expect(roam.body.session.title).toContain('单选');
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
});
