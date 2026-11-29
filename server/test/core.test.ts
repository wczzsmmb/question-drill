import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  adminQuestion,
  api,
  correctIds,
  createQuestionSession,
  createTestContext,
  destroyTestContext,
  wrongId,
  type TestContext,
} from './helpers.js';

let ctx: TestContext;

beforeEach(async () => {
  ctx = await createTestContext();
});

afterEach(async () => {
  await destroyTestContext(ctx);
});

async function createWholeSession(paperId: number, extra: Record<string, unknown> = {}) {
  const result = await api(ctx, 'POST', '/api/practice-sessions', {
    paperId,
    kind: 'full',
    feedback: 'whole_paper',
    questionOrder: 'original',
    optionOrder: 'original',
    questionType: 'all',
    durationMinutes: 40,
    ...extra,
  });
  expect(result.status).toBe(200);
  return result.body as { id: number; sequenceNumber: number };
}

async function view(sessionId: number) {
  const result = await api(ctx, 'GET', `/api/practice-sessions/${sessionId}`);
  expect(result.status).toBe(200);
  return result.body as any;
}

describe('练习、判分与幂等', () => {
  it('逐题反馈必须手动提交，单选/多选/未答正确判定，并进入历史', async () => {
    const q1 = await adminQuestion(ctx, 1);
    const q2 = await adminQuestion(ctx, 2);
    const created = await createQuestionSession(ctx, 1, { durationMinutes: null });
    const first = await view(created.id);
    expect(first.questions).toHaveLength(33);
    expect(first.questions[0].analysis).toBeUndefined();
    expect(first.questions[0].correctOptionIds).toBeUndefined();

    // 未提交不能自评
    const earlySelf = await api(ctx, 'POST', `/api/practice-sessions/${created.id}/self-assessment`, {
      sessionQuestionId: first.questions[0].id,
      level: 'understand',
    });
    expect(earlySelf.status).toBe(400);

    const submit1 = await api(
      ctx,
      'POST',
      `/api/practice-sessions/${created.id}/questions/${first.questions[0].id}/submit`,
      { answer: correctIds(q1) },
    );
    expect(submit1.status).toBe(200);
    expect(submit1.body.view.questions[0].result).toBe('correct');
    expect(submit1.body.view.questions[0].analysis).toBeTruthy();

    // 重复提交不重复计分、计次
    const again = await api(
      ctx,
      'POST',
      `/api/practice-sessions/${created.id}/questions/${first.questions[0].id}/submit`,
      { answer: correctIds(q1) },
    );
    expect(again.body.alreadySubmitted).toBe(true);
    const attempts = ctx.holder.db
      .prepare('SELECT COUNT(*) AS n FROM question_attempts WHERE session_id=? AND question_id=?')
      .get(created.id, q1.id) as { n: number };
    expect(attempts.n).toBe(1);

    const submit2 = await api(
      ctx,
      'POST',
      `/api/practice-sessions/${created.id}/questions/${first.questions[1].id}/submit`,
      { answer: [wrongId(q2)] },
    );
    expect(submit2.body.view.questions[1].result).toBe('wrong');

    const self = await api(ctx, 'POST', `/api/practice-sessions/${created.id}/self-assessment`, {
      sessionQuestionId: first.questions[1].id,
      level: 'lucky',
    });
    expect(self.status).toBe(200);
    expect(self.body.level).toBe('lucky');

    const completed = await api(ctx, 'POST', `/api/practice-sessions/${created.id}/complete`);
    expect(completed.status).toBe(200);
    const result = await api(ctx, 'GET', `/api/practice-sessions/${created.id}/result`);
    expect(result.body.session.status).toBe('completed');
    expect(result.body.session.score).toBe(1);
    expect(result.body.session.maxScore).toBe(50);
    expect(result.body.session.correctCount).toBe(1);
    expect(result.body.session.wrongCount).toBe(1);
    expect(result.body.session.unansweredCount).toBe(31);
    expect(result.body.session.total).toBe(33);
    expect(result.body.questions[1].selfLevel).toBe('lucky');
    expect(result.body.questions[1].selfHistory.length).toBe(1);

    const records = await api(ctx, 'GET', '/api/records?paperId=1&kind=full');
    expect(records.body.items[0].sequenceNumber).toBe(1);
    expect(records.body.items[0].answeredCount).toBe(2);
    expect(records.body.items[0].status).toBe('completed');

    const mistakes = await api(ctx, 'GET', '/api/mistakes');
    expect(mistakes.body.total).toBe(1);
    expect(mistakes.body.items[0].questionId).toBe(q2.id);
    expect(mistakes.body.items[0].selfLevel).toBe('lucky');
    expect(mistakes.body.items[0].wrongCount).toBe(1);

    const includeUnanswered = await api(ctx, 'GET', '/api/mistakes?includeUnanswered=true');
    expect(includeUnanswered.body.total).toBe(32);

    const luckyOnly = await api(ctx, 'GET', '/api/mistakes?includeLucky=true');
    expect(luckyOnly.body.total).toBe(1);
  });

  it('整卷评分模式提交前不泄露答案，提交需要确认未答，重复提交幂等', async () => {
    const whole = await createWholeSession(2);
    const before = await view(whole.id);
    expect(before.questions).toHaveLength(33);
    for (const q of before.questions) {
      expect(q.correctOptionIds).toBeUndefined();
      expect(q.analysis).toBeUndefined();
      expect(q.result).toBeUndefined();
      expect(q.selfLevel).toBeNull();
    }

    const q1 = await adminQuestion(ctx, 34);
    const draft = await api(ctx, 'PATCH', `/api/practice-sessions/${whole.id}/draft`, {
      sessionQuestionId: before.questions[0].id,
      answer: correctIds(q1),
      expectedDraftVersion: 0,
    });
    expect(draft.status).toBe(200);

    const stillHidden = await view(whole.id);
    expect(stillHidden.questions[0].correctOptionIds).toBeUndefined();
    expect(stillHidden.questions[0].analysis).toBeUndefined();
    expect(stillHidden.questions[0].draft).toEqual(correctIds(q1));

    const noConfirm = await api(ctx, 'POST', `/api/practice-sessions/${whole.id}/submit-paper`, {
      confirmUnanswered: false,
    });
    expect(noConfirm.status).toBe(400);
    expect(noConfirm.body.error.code).toBe('unanswered_questions');
    expect(noConfirm.body.error.details.unansweredPositions.length).toBe(32);

    // 提交前自评禁止
    const earlySelf = await api(ctx, 'POST', `/api/practice-sessions/${whole.id}/self-assessment`, {
      sessionQuestionId: before.questions[0].id,
      level: 'lucky',
    });
    expect(earlySelf.status).toBe(400);

    const submitted = await api(ctx, 'POST', `/api/practice-sessions/${whole.id}/submit-paper`, {
      confirmUnanswered: true,
    });
    expect(submitted.status).toBe(200);
    expect(submitted.body.view.session.status).toBe('completed');
    expect(submitted.body.view.session.score).toBe(1);
    expect(submitted.body.view.questions[0].result).toBe('correct');
    expect(submitted.body.view.questions[0].analysis).toBeTruthy();
    expect(submitted.body.view.questions[1].result).toBe('unanswered');

    const attemptCount = () =>
      (ctx.holder.db.prepare('SELECT COUNT(*) AS n FROM question_attempts WHERE session_id=?').get(whole.id) as {
        n: number;
      }).n;
    expect(attemptCount()).toBe(33);
    const retry = await api(ctx, 'POST', `/api/practice-sessions/${whole.id}/submit-paper`, {
      confirmUnanswered: true,
    });
    expect(retry.body.alreadyCompleted).toBe(true);
    expect(attemptCount()).toBe(33);

    const lateSelf = await api(ctx, 'POST', `/api/practice-sessions/${whole.id}/self-assessment`, {
      sessionQuestionId: before.questions[0].id,
      level: 'dont_know',
    });
    expect(lateSelf.status).toBe(200);
    expect(lateSelf.body.level).toBe('dont_know');
  });

  it('时间为提醒而非自动交卷；暂停恢复与断线结算', async () => {
    const created = await createQuestionSession(ctx, 1, { durationMinutes: 1 });
    const timer = await api(ctx, 'POST', `/api/practice-sessions/${created.id}/pause`, {
      questionId: created.view.questions[0].questionId,
    });
    expect(timer.status).toBe(200);
    expect(timer.body.timer.running).toBe(false);

    const now = new Date();
    ctx.holder.db
      .prepare('UPDATE practice_sessions SET elapsed_ms=70000, running=1, last_tick_at=? WHERE id=?')
      .run(new Date(now.getTime() - 10 * 60_000).toISOString(), created.id);

    const loaded = await view(created.id);
    expect(loaded.session.status).toBe('in_progress');
    expect(loaded.timer.running).toBe(false);
    // 10 分钟离线只补最多 30 秒，不会整段计入
    expect(loaded.timer.elapsedMs).toBeGreaterThanOrEqual(70000);
    expect(loaded.timer.elapsedMs).toBeLessThanOrEqual(100000);
    expect(loaded.timer.overtimeMs).toBeGreaterThan(0);
    const attempts = (
      ctx.holder.db.prepare('SELECT COUNT(*) AS n FROM question_attempts WHERE session_id=?').get(created.id) as {
        n: number;
      }
    ).n;
    expect(attempts).toBe(0);
    const events = await api(ctx, 'GET', `/api/practice-sessions/${created.id}/events`);
    expect(events.body.some((e: any) => e.type === 'auto_pause')).toBe(true);

    const resumed = await api(ctx, 'POST', `/api/practice-sessions/${created.id}/resume`, {
      questionId: loaded.questions[0].questionId,
    });
    expect(resumed.body.timer.running).toBe(true);
    const beat = await api(ctx, 'POST', `/api/practice-sessions/${created.id}/heartbeat`, {
      questionId: loaded.questions[0].questionId,
    });
    expect(beat.status).toBe(200);
    expect(beat.body.timer.running).toBe(true);
  });
});

describe('随机顺序与快照', () => {
  it('随机题目和选项顺序固定保存，选项判分按 ID 且位置依赖题不打乱', async () => {
    const created = await createQuestionSession(ctx, 1, {
      questionOrder: 'random',
      optionOrder: 'random',
      durationMinutes: null,
    });
    const first = await view(created.id);
    const snapshot = first.questions.map((q: any) => ({
      position: q.position,
      questionId: q.questionId,
      originalNumber: q.originalNumber,
      options: q.options.map((o: any) => o.id),
    }));
    const second = await view(created.id);
    expect(
      second.questions.map((q: any) => ({
        position: q.position,
        questionId: q.questionId,
        originalNumber: q.originalNumber,
        options: q.options.map((o: any) => o.id),
      })),
    ).toEqual(snapshot);

    const paperQuestions = await api(ctx, 'GET', '/api/papers/1/questions');
    const q18meta = paperQuestions.body.find((q: any) => q.number === 18);
    const q18 = await adminQuestion(ctx, q18meta.id);
    const sessionQ18 = first.questions.find((q: any) => q.originalNumber === 18);
    expect(sessionQ18.allowOptionShuffle).toBe(false);
    expect(sessionQ18.options.map((o: any) => o.id)).toEqual(q18.options.map((o: any) => o.id));

    // 即使显示顺序变化，也按选项 ID 判分
    const randomQ = first.questions.find((q: any) => q.allowOptionShuffle);
    const adminQ = await adminQuestion(ctx, randomQ.questionId);
    const correct = correctIds(adminQ);
    const submitted = await api(
      ctx,
      'POST',
      `/api/practice-sessions/${created.id}/questions/${randomQ.id}/submit`,
      { answer: correct },
    );
    expect(submitted.body.view.questions.find((q: any) => q.id === randomQ.id).result).toBe('correct');
  });

  it('题目修改生成新版本，旧作答仍使用旧快照与判分依据', async () => {
    const q1 = await adminQuestion(ctx, 1);
    const created = await createQuestionSession(ctx, 1, { durationMinutes: null });
    const first = await view(created.id);
    await api(ctx, 'POST', `/api/practice-sessions/${created.id}/questions/${first.questions[0].id}/submit`, {
      answer: correctIds(q1),
    });
    await api(ctx, 'POST', `/api/practice-sessions/${created.id}/complete`);

    const updated = await api(ctx, 'PATCH', `/api/questions/${q1.id}`, {
      stem: `${q1.stem}（已修订）`,
      type: q1.type,
      score: q1.score,
      defaultAnalysis: `${q1.default_analysis}\n这是新增的解析版本。`,
      allowOptionShuffle: true,
      // 交换前两个选项，验证旧记录标签仍按旧快照展示
      options: [q1.options[1], q1.options[0], ...q1.options.slice(2)].map((o: any) => ({
        id: o.id,
        content: o.content,
        isCorrect: o.is_correct,
      })),
    });
    expect(updated.status).toBe(200);
    expect(updated.body.version).toBe(2);

    const oldResult = await api(ctx, 'GET', `/api/practice-sessions/${created.id}/result`);
    expect(oldResult.body.questions[0].stem).toBe(q1.stem);
    expect(oldResult.body.questions[0].analysis.default.text).toBe(q1.default_analysis);
    expect(oldResult.body.questions[0].result).toBe('correct');
    const oldCorrectLabel = oldResult.body.questions[0].options.find((o: any) =>
      oldResult.body.questions[0].correctOptionIds.includes(o.id),
    ).label;
    const historyAfterEdit = await api(ctx, 'GET', `/api/mistakes/question/${q1.id}/history`);
    expect(historyAfterEdit.body.attempts[0].answerLabels).toContain(oldCorrectLabel);
    const newCorrectLabel = updated.body.question.options.find((o: any) => o.is_correct).label;
    expect(newCorrectLabel).not.toBe(oldCorrectLabel);

    const newSession = await createQuestionSession(ctx, 1, { durationMinutes: null });
    const newQ = newSession.view.questions[0];
    expect(newQ.stem).toContain('已修订');
    expect(newQ.analysis).toBeUndefined();

    const validation = await api(ctx, 'GET', '/api/validation');
    expect(validation.status).toBe(200);
    expect(validation.body.issues).toEqual([]);
  });
});

describe('解析、标注与卡片', () => {
  it('默认解析与个人解析互不覆盖，标注重锚定与恢复默认', async () => {
    const q1 = await adminQuestion(ctx, 1);
    const firstPersonal =
      '第一段：物质的唯一特性是客观实在性。\n第二段：运动是物质的根本属性，注意区分。';
    const saved = await api(ctx, 'POST', `/api/questions/${q1.id}/analysis`, { content: firstPersonal });
    expect(saved.status).toBe(200);
    expect(saved.body.question.default_analysis).toBe(q1.default_analysis);
    expect(saved.body.question.personalAnalysis.content).toBe(firstPersonal);

    const secondLine = firstPersonal.split('\n')[1];
    const quote = '客观实在性';
    const start = firstPersonal.split('\n')[0].indexOf(quote);
    const annotation = await api(ctx, 'POST', `/api/questions/${q1.id}/annotations`, {
      source: 'personal',
      blockId: 'p0',
      startOffset: start,
      endOffset: start + quote.length,
      quote,
      note: '注意唯一特性',
      contentType: 'confusion',
      studyRequirement: 'memorize',
      tags: ['易混'],
    });
    expect(annotation.status).toBe(200);
    expect(annotation.body.quote).toBe(quote);

    const shifted = `${firstPersonal}\n补充：实践是检验真理的唯一标准。`;
    const resaved = await api(ctx, 'POST', `/api/questions/${q1.id}/analysis`, { content: shifted });
    expect(resaved.status).toBe(200);
    const afterShift = resaved.body.question.annotations.find((a: any) => a.id === annotation.body.id);
    expect(afterShift.status).toBe('active');
    expect(afterShift.quote).toBe(quote);

    const removed = await api(ctx, 'POST', `/api/questions/${q1.id}/analysis`, {
      content: '这里不再包含原句。\n另一段内容。',
    });
    expect(removed.status).toBe(200);
    const afterRemove = removed.body.question.annotations.find((a: any) => a.id === annotation.body.id);
    expect(afterRemove.status).toBe('orphan');
    expect(afterRemove.orphan_reason).toBeTruthy();

    // 编辑批注不能把待处理标注静默激活
    const noteOnly = await api(ctx, 'PATCH', `/api/annotations/${annotation.body.id}`, {
      note: '仍待处理',
    });
    expect(noteOnly.body.status).toBe('orphan');

    const restored = await api(ctx, 'POST', `/api/questions/${q1.id}/analysis/restore`);
    expect(restored.status).toBe(200);
    expect(restored.body.question.personalAnalysis).toBeNull();
    expect(restored.body.question.default_analysis).toBe(q1.default_analysis);
    expect(restored.body.question.analysisEdits.length).toBeGreaterThanOrEqual(3);
  });

  it('四种卡片、复习计划、解析更新提示与错题状态互不影响', async () => {
    const cards = await api(ctx, 'GET', '/api/cards?pageSize=100');
    expect(cards.status).toBe(200);
    expect(cards.body.total).toBe(12);
    const types = new Set(cards.body.items.map((c: any) => c.type));
    expect([...types].sort()).toEqual(['cloze', 'compare', 'qa', 'trap']);
    expect(cards.body.items.every((c: any) => c.questions.length > 0)).toBe(true);

    const dueCard = cards.body.items.find((c: any) => c.title === '新发展理念');
    expect(dueCard.review.due).toBe(true);
    // 掌握一次：升到熟练档 1（间隔 1 天），到期日往后推
    const review = await api(ctx, 'POST', `/api/cards/${dueCard.id}/review`, { rating: 'good' });
    expect(review.status).toBe(200);
    expect(review.body.review.level).toBe(1);
    expect(review.body.review.days).toBeGreaterThan(0);
    expect(new Date(review.body.review.dueAt).getTime()).toBeGreaterThan(Date.now());
    const reviewed = await api(ctx, 'GET', `/api/cards/${dueCard.id}`);
    expect(reviewed.body.reviews.length).toBeGreaterThanOrEqual(1);
    expect(reviewed.body.review.level).toBe(1);
    // 同一天再点掌握不重复计成功，档位不动
    const again = await api(ctx, 'POST', `/api/cards/${dueCard.id}/review`, { rating: 'good' });
    expect(again.body.review.level).toBe(1);
    // 只点下一张：不动档位与到期日
    const seen = await api(ctx, 'POST', `/api/cards/${dueCard.id}/review`, { rating: 'seen' });
    expect(seen.body.review.level).toBe(1);
    expect(seen.body.review.dueAt).toBe(again.body.review.dueAt);

    // 背诵复习不改变错题
    const beforeMistakes = await api(ctx, 'GET', '/api/mistakes');
    await api(ctx, 'POST', `/api/cards/${dueCard.id}/review`, { rating: 'again' });
    const afterMistakes = await api(ctx, 'GET', '/api/mistakes');
    expect(afterMistakes.body.total).toBe(beforeMistakes.body.total);

    // 从解析片段生成卡片先返回草稿，不直接保存
    const draft = await api(ctx, 'POST', '/api/cards/draft', {
      questionId: 1,
      quote: '客观实在性是物质的唯一特性',
      type: 'qa',
    });
    expect(draft.status).toBe(200);
    expect(draft.body.type).toBe('qa');
    expect(draft.body.back).toContain('客观实在性');
    const countBefore = (await api(ctx, 'GET', '/api/cards?pageSize=1')).body.total;
    const createdCard = await api(ctx, 'POST', '/api/cards', {
      ...draft.body,
      type: 'qa',
      title: '新生成的卡片',
      front: '物质唯一特性？',
      back: '客观实在性',
    });
    expect(createdCard.status).toBe(200);
    expect((await api(ctx, 'GET', '/api/cards?pageSize=1')).body.total).toBe(countBefore + 1);

    // 来源解析更新提示，不自动覆盖卡片
    const seeded = cards.body.items.find((c: any) => c.sourceKind === 'annotation');
    expect(seeded).toBeTruthy();
    const q = await adminQuestion(ctx, seeded.sourceQuestionId);
    await api(ctx, 'POST', `/api/questions/${q.id}/analysis`, {
      content: (q.personalAnalysis?.content ?? q.default_analysis) + '\n新增一段解析。',
    });
    const suggestion = await api(ctx, 'GET', `/api/cards/${seeded.id}/update-suggestion`);
    expect(suggestion.body.needsUpdate).toBe(true);
    const cardAfter = await api(ctx, 'GET', `/api/cards/${seeded.id}`);
    expect(cardAfter.body.back).toBe(seeded.back);
    expect(cardAfter.body.needsUpdate).toBe(true);
    const acknowledged = await api(ctx, 'POST', `/api/cards/${seeded.id}/acknowledge-source`);
    expect(acknowledged.body.needsUpdate).toBe(false);
  });
});

describe('错题、记录编号与归档', () => {
  it('错题练习独立编号；归档保留历史，再错自动回到范围', async () => {
    const q1 = await adminQuestion(ctx, 1);
    const q2 = await adminQuestion(ctx, 2);

    const session1 = await createQuestionSession(ctx, 1, { durationMinutes: null });
    await api(ctx, 'POST', `/api/practice-sessions/${session1.id}/questions/${session1.view.questions[0].id}/submit`, {
      answer: [wrongId(q1)],
    });
    await api(ctx, 'POST', `/api/practice-sessions/${session1.id}/complete`);

    const before = await api(ctx, 'GET', '/api/mistakes');
    expect(before.body.total).toBe(1);
    const mistake = before.body.items[0];
    expect(mistake.wrongCount).toBe(1);
    expect(mistake.unansweredCount).toBe(0);
    expect(mistake.kpNames.length).toBeGreaterThan(0);

    const note = await api(ctx, 'PUT', `/api/mistakes/question/${mistake.questionId}/note`, {
      content: '把唯一特性和根本属性混了',
    });
    expect(note.status).toBe(200);

    const archive = await api(ctx, 'POST', `/api/mistakes/question/${mistake.questionId}/archive`, {
      archived: true,
    });
    expect(archive.status).toBe(200);
    expect((await api(ctx, 'GET', '/api/mistakes')).body.total).toBe(0);
    expect((await api(ctx, 'GET', '/api/mistakes?includeArchived=true')).body.total).toBe(1);

    // 再做一次仍然错 -> 自动重新进入
    const session2 = await createQuestionSession(ctx, 1, { durationMinutes: null });
    await api(ctx, 'POST', `/api/practice-sessions/${session2.id}/questions/${session2.view.questions[0].id}/submit`, {
      answer: [wrongId(q1)],
    });
    await api(ctx, 'POST', `/api/practice-sessions/${session2.id}/complete`);
    const reentered = await api(ctx, 'GET', '/api/mistakes');
    expect(reentered.body.total).toBe(1);
    expect(reentered.body.items[0].wrongCount).toBe(2);
    expect(reentered.body.items[0].archivedAt).toBeTruthy();

    // 错题练习编号从第 1 次开始，且不影响整卷编号
    const mistakePractice = await api(ctx, 'POST', '/api/practice-sessions', {
      paperId: 1,
      kind: 'mistakes',
      feedback: 'per_question',
      questionOrder: 'original',
      optionOrder: 'original',
      questionType: 'all',
      include: { unanswered: true },
    });
    expect(mistakePractice.status).toBe(200);
    expect(mistakePractice.body.sequenceNumber).toBe(1);
    const mistakeRecords = await api(ctx, 'GET', '/api/records?paperId=1&kind=mistakes');
    expect(mistakeRecords.body.total).toBe(1);

    const fullRecords = await api(ctx, 'GET', '/api/records?paperId=1&kind=full');
    expect(fullRecords.body.items.map((r: any) => r.sequenceNumber).sort()).toEqual([1, 2]);

    // 历史包含逐次答案、漏选/误选与自评
    const history = await api(ctx, 'GET', `/api/mistakes/question/${mistake.questionId}/history`);
    expect(history.status).toBe(200);
    expect(history.body.attempts.length).toBe(2);
    expect(history.body.note).toContain('唯一特性');
    expect(history.body.attempts[0].correctLabels.length).toBeGreaterThan(0);

    // 同一题错误作答不会生成重复 attempt
    const count = ctx.holder.db
      .prepare('SELECT COUNT(*) AS n FROM question_attempts WHERE question_id=?')
      .get(mistake.questionId) as { n: number };
    expect(count.n).toBe(2);
  });

  it('某一次练习的错题范围只使用该次自评，不混入其他练习', async () => {
    const q1 = await adminQuestion(ctx, 1);
    const q2 = await adminQuestion(ctx, 2);
    const q3 = await adminQuestion(ctx, 3);

    const first = await createQuestionSession(ctx, 1, { durationMinutes: null });
    await api(ctx, 'POST', `/api/practice-sessions/${first.id}/questions/${first.view.questions[0].id}/submit`, {
      answer: [wrongId(q1)],
    });
    await api(ctx, 'POST', `/api/practice-sessions/${first.id}/questions/${first.view.questions[1].id}/submit`, {
      answer: correctIds(q2),
    });
    await api(ctx, 'POST', `/api/practice-sessions/${first.id}/self-assessment`, {
      sessionQuestionId: first.view.questions[1].id,
      level: 'lucky',
    });
    await api(ctx, 'POST', `/api/practice-sessions/${first.id}/complete`);

    const second = await createQuestionSession(ctx, 1, { durationMinutes: null });
    await api(ctx, 'POST', `/api/practice-sessions/${second.id}/questions/${second.view.questions[2].id}/submit`, {
      answer: correctIds(q3),
    });
    await api(ctx, 'POST', `/api/practice-sessions/${second.id}/self-assessment`, {
      sessionQuestionId: second.view.questions[2].id,
      level: 'lucky',
    });
    await api(ctx, 'POST', `/api/practice-sessions/${second.id}/complete`);

    const practice = await api(ctx, 'POST', '/api/practice-sessions', {
      kind: 'mistakes',
      paperId: 1,
      feedback: 'per_question',
      questionOrder: 'original',
      optionOrder: 'original',
      questionType: 'all',
      scopeRef: { sourceSessionId: first.id },
      include: { lucky: true, unanswered: false },
    });
    expect(practice.status).toBe(200);
    const view = await api(ctx, 'GET', `/api/practice-sessions/${practice.body.id}`);
    const ids = view.body.questions.map((q: any) => q.questionId);
    expect(ids).toContain(q1.id);
    expect(ids).toContain(q2.id);
    expect(ids).not.toContain(q3.id);

    const unansweredPractice = await api(ctx, 'POST', '/api/practice-sessions', {
      kind: 'mistakes',
      paperId: 1,
      feedback: 'per_question',
      questionOrder: 'original',
      optionOrder: 'original',
      questionType: 'all',
      scopeRef: { sourceSessionId: first.id },
      include: { lucky: false, unanswered: true },
    });
    expect(unansweredPractice.status).toBe(200);
    const unansweredView = await api(ctx, 'GET', `/api/practice-sessions/${unansweredPractice.body.id}`);
    expect(unansweredView.body.questions.length).toBe(32);
  });

  it('放弃与重练保留稳定编号，未完成记录可继续', async () => {
    const first = await createWholeSession(1);
    const abandoned = await api(ctx, 'POST', `/api/practice-sessions/${first.id}/abandon`);
    expect(abandoned.status).toBe(200);
    expect(abandoned.body.view.session.status).toBe('abandoned');
    expect((await api(ctx, 'POST', `/api/practice-sessions/${first.id}/abandon`)).status).toBe(200);

    const second = await createWholeSession(1);
    expect(second.sequenceNumber).toBe(2);
    const secondView = await view(second.id);
    expect(secondView.session.status).toBe('in_progress');
    expect(secondView.questions.length).toBe(33);

    const third = await createWholeSession(1);
    expect(third.sequenceNumber).toBe(3);
    const records = await api(ctx, 'GET', '/api/records?paperId=1&kind=full');
    expect(records.body.items.map((r: any) => r.sequenceNumber)).toEqual([3, 2, 1]);
    expect(records.body.items.find((r: any) => r.sequenceNumber === 1).status).toBe('abandoned');
    expect(records.body.items.find((r: any) => r.sequenceNumber === 2).status).toBe('in_progress');

    const completeAbandoned = await api(ctx, 'POST', `/api/practice-sessions/${first.id}/complete`);
    expect(completeAbandoned.status).toBe(400);
  });
});

describe('题库管理、备份与恢复', () => {
  it('题库校验拦截无效答案与重复编号', async () => {
    const paperQuestions = await api(ctx, 'GET', '/api/papers/1/questions');
    const first = paperQuestions.body[0];
    const invalidAnswer = await api(ctx, 'POST', '/api/papers/1/questions', {
      number: 99,
      type: 'single',
      stem: '测试题',
      options: [
        { content: 'A', isCorrect: true },
        { content: 'B', isCorrect: true },
        { content: 'C', isCorrect: false },
        { content: 'D', isCorrect: false },
      ],
    });
    expect(invalidAnswer.status).toBe(400);

    const duplicate = await api(ctx, 'POST', '/api/papers/1/questions', {
      number: first.number,
      type: 'single',
      stem: '重复题号',
      options: [
        { content: 'A', isCorrect: true },
        { content: 'B', isCorrect: false },
      ],
    });
    expect(duplicate.status).toBe(400);

    const created = await api(ctx, 'POST', '/api/papers/1/questions', {
      number: 99,
      type: 'multi',
      stem: '新建的多选题',
      score: 2,
      defaultAnalysis: '解析',
      options: [
        { content: 'A', isCorrect: true },
        { content: 'B', isCorrect: true },
        { content: 'C', isCorrect: false },
      ],
      knowledgePointIds: [1],
    });
    expect(created.status).toBe(200);
    expect(created.body.options.length).toBe(3);
    const updated = await api(ctx, 'PATCH', `/api/questions/${created.body.id}`, {
      stem: '修改后的多选题',
      type: 'multi',
      score: 2,
      options: created.body.options.map((o: any) => ({ id: o.id, content: o.content, isCorrect: o.is_correct })),
    });
    expect(updated.status).toBe(200);
    expect(updated.body.version).toBe(2);
    const deleted = await api(ctx, 'DELETE', `/api/questions/${created.body.id}`);
    expect(deleted.status).toBe(200);
  });

  it('备份包含数据库和附件，恢复后记录完整并保留恢复前备份', async () => {
    const q1 = await adminQuestion(ctx, 1);
    const session1 = await createQuestionSession(ctx, 1, { durationMinutes: null });
    await api(ctx, 'POST', `/api/practice-sessions/${session1.id}/questions/${session1.view.questions[0].id}/submit`, {
      answer: [wrongId(q1)],
    });
    await api(ctx, 'POST', `/api/practice-sessions/${session1.id}/complete`);

    const backup = await api(ctx, 'POST', '/api/backups', { note: '恢复测试' });
    expect(backup.status).toBe(200);
    expect(backup.body.counts.practice_sessions).toBe(1);
    expect(backup.body.attachments.length).toBeGreaterThan(0);
    const backupName = backup.body.name;

    const session2 = await createQuestionSession(ctx, 1, { durationMinutes: null });
    await api(ctx, 'POST', `/api/practice-sessions/${session2.id}/complete`);
    expect((await api(ctx, 'GET', '/api/records?paperId=1')).body.total).toBe(2);

    const restored = await api(ctx, 'POST', `/api/backups/${backupName}/restore`, { confirm: true });
    expect(restored.status).toBe(200);
    expect(restored.body.preRestoreBackup).toMatch(/^pre-restore/);
    expect((await api(ctx, 'GET', '/api/records?paperId=1')).body.total).toBe(1);

    const list = await api(ctx, 'GET', '/api/backups');
    expect(list.body.some((b: any) => b.name === restored.body.preRestoreBackup)).toBe(true);
    expect(fs.existsSync(path.join(ctx.attachments, 'demo-society.svg'))).toBe(true);
    const health = await api(ctx, 'GET', '/api/health');
    expect(health.body.integrity).toEqual(['ok']);
    const noConfirm = await api(ctx, 'POST', `/api/backups/${backupName}/restore`, { confirm: false });
    expect(noConfirm.status).toBe(400);
  });
});

describe('设置：顶部标题与倒计时', () => {
  it('默认显示日期，可切换为倒计时并校验目标格式', async () => {
    const initial = await api(ctx, 'GET', '/api/settings');
    expect(initial.status).toBe(200);
    expect(initial.body.headerMode).toBe('date');
    expect(initial.body.headerTarget).toBe('');
    expect(initial.body.soundEnabled).toBe(true);

    expect(initial.body.readingLineHeight).toBe(1.72);
    expect(initial.body.readingLetterSpacing).toBe(0);

    const spaced = await api(ctx, 'PUT', '/api/settings', { readingLineHeight: 1.9, readingLetterSpacing: 0.03 });
    expect(spaced.status).toBe(200);
    expect(spaced.body.readingLineHeight).toBe(1.9);
    expect(spaced.body.readingLetterSpacing).toBe(0.03);
    for (const bad of [{ readingLineHeight: 0.5 }, { readingLineHeight: 3 }, { readingLetterSpacing: -1 }, { readingLetterSpacing: 0.5 }]) {
      expect((await api(ctx, 'PUT', '/api/settings', bad)).status).toBe(400);
    }

    const muted = await api(ctx, 'PUT', '/api/settings', { soundEnabled: false });
    expect(muted.status).toBe(200);
    expect(muted.body.soundEnabled).toBe(false);
    expect((await api(ctx, 'GET', '/api/settings')).body.soundEnabled).toBe(false);

    const saved = await api(ctx, 'PUT', '/api/settings', {
      headerMode: 'countdown',
      headerLabel: '距离考研还有',
      headerTarget: '2026-12-19',
      headerDoneText: '开考了',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.headerMode).toBe('countdown');
    expect(saved.body.headerTarget).toBe('2026-12-19');

    const daily = await api(ctx, 'PUT', '/api/settings', { headerTarget: '20:00' });
    expect(daily.status).toBe(200);
    expect(daily.body.headerTarget).toBe('20:00');
    expect((await api(ctx, 'GET', '/api/settings')).body.headerTarget).toBe('20:00');

    const withTime = await api(ctx, 'PUT', '/api/settings', { headerTarget: '2026-12-19T08:30' });
    expect(withTime.status).toBe(200);

    for (const bad of ['25:00', '2026-13-01', '2026-12-19T24:10', '明天', '12/19']) {
      const rejected = await api(ctx, 'PUT', '/api/settings', { headerTarget: bad });
      expect(rejected.status, bad).toBe(400);
    }

    const badMode = await api(ctx, 'PUT', '/api/settings', { headerMode: 'clock' });
    expect(badMode.status).toBe(400);

    const trimmed = await api(ctx, 'PUT', '/api/settings', { headerLabel: '  距离初试还有  ', headerDoneText: '  ' });
    expect(trimmed.body.headerLabel).toBe('距离初试还有');
    expect(trimmed.body.headerDoneText).toBe('已结束');

    // 自定义内容
    const custom = await api(ctx, 'PUT', '/api/settings', {
      headerMode: 'custom',
      headerText: '  肖四大题背第 3 遍  ',
    });
    expect(custom.status).toBe(200);
    expect(custom.body.headerMode).toBe('custom');
    expect(custom.body.headerText).toBe('肖四大题背第 3 遍');
    expect((await api(ctx, 'GET', '/api/settings')).body.headerText).toBe('肖四大题背第 3 遍');

    const longText = await api(ctx, 'PUT', '/api/settings', { headerText: '字'.repeat(60) });
    expect(longText.body.headerText.length).toBe(40);
  });
});
