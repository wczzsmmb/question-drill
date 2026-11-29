import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { adminQuestion, api, createTestContext, destroyTestContext, type TestContext } from './helpers.js';

let ctx: TestContext;

beforeEach(async () => {
  ctx = await createTestContext();
});

afterEach(async () => {
  await destroyTestContext(ctx);
});

async function createBlankQuestion(input: Record<string, unknown> = {}) {
  const result = await api(ctx, 'POST', '/api/papers/1/questions', {
    type: 'single',
    stem: '请填写两个空：____ 和 ____。',
    options: [],
    blankCount: 2,
    blankAnswer: ['答案1', '答案2'],
    score: 2,
    defaultAnalysis: '填空题解析',
    ...input,
  });
  expect(result.status).toBe(200);
  return result.body as any;
}

async function createCustomSession(questionId: number, feedback: 'per_question' | 'whole_paper') {
  const result = await api(ctx, 'POST', '/api/practice-sessions', {
    paperId: 1,
    kind: 'custom',
    feedback,
    questionOrder: 'original',
    optionOrder: 'original',
    questionType: 'all',
    questionIds: [questionId],
    graded: true,
    durationMinutes: null,
  });
  expect(result.status).toBe(200);
  return result.body as { id: number };
}

async function view(sessionId: number) {
  const result = await api(ctx, 'GET', `/api/practice-sessions/${sessionId}`);
  expect(result.status).toBe(200);
  return result.body as any;
}

function attemptCount(sessionId: number) {
  return (
    ctx.holder.db.prepare('SELECT COUNT(*) AS n FROM question_attempts WHERE session_id = ?').get(sessionId) as {
      n: number;
    }
  ).n;
}

describe('填空题', () => {
  it('快照带 blank 字段，练习提交后挂起，自评 correct 后计分且 attempt 正确', async () => {
    const admin = await createBlankQuestion();
    expect(admin.blankCount).toBe(2);
    expect(admin.blankAnswer).toEqual(['答案1', '答案2']);
    expect(admin.versions[0].snapshot.blankCount).toBe(2);
    expect(admin.versions[0].snapshot.blankAnswer).toEqual(['答案1', '答案2']);

    // 试卷列表也带 blankCount，但不泄参考答案
    const listed = await api(ctx, 'GET', '/api/papers/1/questions');
    const item = (listed.body as any[]).find((q) => q.id === admin.id);
    expect(item.blankCount).toBe(2);
    expect(item.blankAnswer).toBeUndefined();

    // 更新参考答案会写进新快照
    const updated = await api(ctx, 'PATCH', `/api/questions/${admin.id}`, {
      blankAnswer: ['答案甲', '答案乙'],
    });
    expect(updated.status).toBe(200);
    expect(updated.body.question.blankCount).toBe(2);
    expect(updated.body.question.blankAnswer).toEqual(['答案甲', '答案乙']);
    expect(updated.body.question.versions[0].snapshot.blankCount).toBe(2);
    expect(updated.body.question.versions[0].snapshot.blankAnswer).toEqual(['答案甲', '答案乙']);

    const session = await createCustomSession(admin.id, 'per_question');
    const before = await view(session.id);
    const q = before.questions[0];
    expect(q.blankCount).toBe(2);
    expect(q.referenceAnswer).toBeUndefined();
    expect(q.blankAnswer).toBeUndefined();
    expect(q.needsSelfGrade).toBe(false);
    expect(q.draft).toEqual([]);

    const badLength = await api(
      ctx,
      'POST',
      `/api/practice-sessions/${session.id}/questions/${q.id}/submit`,
      { answer: ['只有一个'] },
    );
    expect(badLength.status).toBe(400);
    const badType = await api(ctx, 'POST', `/api/practice-sessions/${session.id}/questions/${q.id}/submit`, {
      answer: [1, 2],
    });
    expect(badType.status).toBe(400);
    const badDraft = await api(ctx, 'PATCH', `/api/practice-sessions/${session.id}/draft`, {
      sessionQuestionId: q.id,
      answer: [1, 2],
    });
    expect(badDraft.status).toBe(400);

    const draft = await api(ctx, 'PATCH', `/api/practice-sessions/${session.id}/draft`, {
      sessionQuestionId: q.id,
      answer: ['写的甲', '写的乙'],
    });
    expect(draft.status).toBe(200);
    expect(draft.body.draft).toEqual(['写的甲', '写的乙']);
    expect((await view(session.id)).questions[0].draft).toEqual(['写的甲', '写的乙']);

    const submitted = await api(
      ctx,
      'POST',
      `/api/practice-sessions/${session.id}/questions/${q.id}/submit`,
      { answer: ['写的甲', '写的乙'] },
    );
    expect(submitted.status).toBe(200);
    const pending = submitted.body.view.questions[0];
    expect(pending.answer).toEqual(['写的甲', '写的乙']);
    expect(pending.result).toBeNull();
    expect(pending.needsSelfGrade).toBe(true);
    expect(pending.referenceAnswer).toEqual(['答案甲', '答案乙']);
    expect(attemptCount(session.id)).toBe(0);

    const graded = await api(
      ctx,
      'POST',
      `/api/practice-sessions/${session.id}/questions/${q.id}/self-grade`,
      { result: 'correct' },
    );
    expect(graded.status).toBe(200);
    expect(graded.body.alreadyGraded).toBe(false);
    expect(graded.body.view.questions[0].result).toBe('correct');
    expect(graded.body.view.questions[0].needsSelfGrade).toBe(false);
    expect(graded.body.view.session.score).toBe(2);
    expect(graded.body.view.session.maxScore).toBe(2);
    expect(attemptCount(session.id)).toBe(1);
    const attempt = ctx.holder.db
      .prepare('SELECT answer, correct, result, missed, extra FROM question_attempts WHERE session_id = ?')
      .get(session.id) as { answer: string; correct: string; result: string; missed: string; extra: string };
    expect(JSON.parse(attempt.answer)).toEqual(['写的甲', '写的乙']);
    expect(JSON.parse(attempt.correct)).toEqual([]);
    expect(attempt.result).toBe('correct');
    expect(JSON.parse(attempt.missed)).toEqual([]);
    expect(JSON.parse(attempt.extra)).toEqual([]);

    // 重复自评幂等：不改结果、不重复 attempt
    const again = await api(
      ctx,
      'POST',
      `/api/practice-sessions/${session.id}/questions/${q.id}/self-grade`,
      { result: 'wrong' },
    );
    expect(again.status).toBe(200);
    expect(again.body.alreadyGraded).toBe(true);
    expect(again.body.view.questions[0].result).toBe('correct');
    expect(attemptCount(session.id)).toBe(1);

    const completed = await api(ctx, 'POST', `/api/practice-sessions/${session.id}/complete`);
    expect(completed.status).toBe(200);
    expect(completed.body.view.session.score).toBe(2);
  });

  it('自评 wrong 得 0 分；未自评就 complete 时默认按 wrong 收尾', async () => {
    const wrongQ = await createBlankQuestion({ stem: '错题填空', blankAnswer: ['甲', '乙'] });
    const wrongSession = await createCustomSession(wrongQ.id, 'per_question');
    const wrongView = await view(wrongSession.id);
    const sq = wrongView.questions[0];
    await api(ctx, 'POST', `/api/practice-sessions/${wrongSession.id}/questions/${sq.id}/submit`, {
      answer: ['乱写1', '乱写2'],
    });
    const graded = await api(
      ctx,
      'POST',
      `/api/practice-sessions/${wrongSession.id}/questions/${sq.id}/self-grade`,
      { result: 'wrong' },
    );
    expect(graded.status).toBe(200);
    expect(graded.body.view.questions[0].result).toBe('wrong');
    expect(graded.body.view.session.score).toBe(0);
    expect(graded.body.view.session.maxScore).toBe(2);
    expect(attemptCount(wrongSession.id)).toBe(1);

    const pendingQ = await createBlankQuestion({ stem: '待自评填空', blankAnswer: ['丙', '丁'] });
    const pendingSession = await createCustomSession(pendingQ.id, 'per_question');
    const pendingView = await view(pendingSession.id);
    const pendingSq = pendingView.questions[0];
    await api(ctx, 'POST', `/api/practice-sessions/${pendingSession.id}/questions/${pendingSq.id}/submit`, {
      answer: ['待1', '待2'],
    });
    expect(attemptCount(pendingSession.id)).toBe(0);

    const completed = await api(ctx, 'POST', `/api/practice-sessions/${pendingSession.id}/complete`);
    expect(completed.status).toBe(200);
    expect(completed.body.view.questions[0].result).toBe('wrong');
    expect(completed.body.view.questions[0].needsSelfGrade).toBe(false);
    expect(completed.body.view.session.score).toBe(0);
    expect(attemptCount(pendingSession.id)).toBe(1);
  });

  it('整卷提交时填空题草稿按 wrong 收尾，选择题判分保持不变', async () => {
    const blank = await createBlankQuestion({ stem: '整卷填空', blankAnswer: ['甲', '乙'] });
    const session = await createCustomSession(blank.id, 'whole_paper');
    const before = await view(session.id);
    const sq = before.questions[0];
    expect(sq.referenceAnswer).toBeUndefined();

    await api(ctx, 'PATCH', `/api/practice-sessions/${session.id}/draft`, {
      sessionQuestionId: sq.id,
      answer: ['甲', '错'],
    });
    const submitted = await api(ctx, 'POST', `/api/practice-sessions/${session.id}/submit-paper`, {
      confirmUnanswered: true,
    });
    expect(submitted.status).toBe(200);
    expect(submitted.body.view.questions[0].result).toBe('wrong');
    expect(submitted.body.view.questions[0].referenceAnswer).toEqual(['甲', '乙']);
    expect(submitted.body.view.session.score).toBe(0);
    expect(attemptCount(session.id)).toBe(1);

    // 选择题回归：仍用选项 id 数组提交，判分逻辑不变
    const choiceSession = await api(ctx, 'POST', '/api/practice-sessions', {
      paperId: 1,
      kind: 'custom',
      feedback: 'per_question',
      questionOrder: 'original',
      optionOrder: 'original',
      questionType: 'all',
      questionIds: [1],
      graded: true,
      durationMinutes: null,
    });
    expect(choiceSession.status).toBe(200);
    const choiceView = await view(choiceSession.body.id);
    const choiceQ = choiceView.questions[0];
    expect(choiceQ.blankCount).toBe(0);
    expect(choiceQ.referenceAnswer).toBeUndefined();
    const adminChoice = await adminQuestion(ctx, choiceQ.questionId);
    const correct = adminChoice.options.filter((o: any) => o.is_correct).map((o: any) => o.id);
    const choiceSubmitted = await api(
      ctx,
      'POST',
      `/api/practice-sessions/${choiceSession.body.id}/questions/${choiceQ.id}/submit`,
      { answer: correct },
    );
    expect(choiceSubmitted.status).toBe(200);
    expect(choiceSubmitted.body.view.questions[0].result).toBe('correct');
  });
});
