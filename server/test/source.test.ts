import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api, adminQuestion, createTestContext, destroyTestContext, type TestContext } from './helpers.js';
import { nowIso } from '../src/db/index.js';
import { seedDemo } from '../src/db/seed.js';
import { createCollection } from '../src/services/paperService.js';

let ctx: TestContext;
let questionId: number;

beforeEach(async () => {
  ctx = await createTestContext();
  const papers = await api(ctx, 'GET', '/api/papers');
  const paper = (papers.body as { id: number }[])[0];
  const detail = await api(ctx, 'GET', `/api/papers/${paper.id}`);
  questionId = (detail.body as { questions: { id: number }[] }).questions[0].id;
  const db = ctx.holder.db;
  db.prepare(
    `INSERT INTO question_source (question_id, exam_year, pdf_page_from, pdf_page_to, page_image,
      stem_status, options_status, answer_status, analysis_status, guide_status, processing_type,
      processing_subtypes, learn_mode, editorial_note, updated_at, proofread_status)
     VALUES (?, 2026, 1, 2, '/api/attachments/source-pages/q-01.jpg', 'ocr_draft', 'ocr_draft',
      'key_table_only', 'ocr_draft', 'none', 'C', '["S"]', 'understand', '测试', ?, 'ocr_draft')`,
  ).run(questionId, nowIso());
  db.prepare(
    `INSERT INTO answer_evidence (question_id, key_table_value, key_table_page, box_value, box_page, box_raw, status, note)
     VALUES (?, 'ABCD', 2, 'ABD', 2, '1. 答案 ABD', 'conflict', '速查表与答案框不一致')`,
  ).run(questionId);
});

afterEach(async () => {
  await destroyTestContext(ctx);
});

describe('题库校对台', () => {
  it('来源总览只统计有来源记录的题目', async () => {
    const result = await api(ctx, 'GET', '/api/source/overview');
    expect(result.status).toBe(200);
    expect(result.body.questions).toHaveLength(1);
    expect(result.body.questions[0].id).toBe(questionId);
    expect(result.body.dimension.guides).toBe(0);
  });

  it('四维状态全部 proofread 才推导为已校对', async () => {
    const partial = await api(ctx, 'PATCH', `/api/source/questions/${questionId}`, {
      stemStatus: 'proofread',
      optionsStatus: 'proofread',
      answerStatus: 'cross_checked',
      analysisStatus: 'proofread',
    });
    expect(partial.status).toBe(200);
    expect(partial.body.source.proofread_status).toBe('auto_checked');

    const complete = await api(ctx, 'PATCH', `/api/source/questions/${questionId}`, {
      answerStatus: 'proofread',
    });
    expect(complete.body.source.proofread_status).toBe('proofread');
    expect(complete.body.question.proofread_status).toBe('proofread');
  });

  it('非法状态被拒绝', async () => {
    const result = await api(ctx, 'PATCH', `/api/source/questions/${questionId}`, {
      stemStatus: 'done',
    });
    expect(result.status).toBe(400);
  });

  it('问题可登记、可解决，解决后保留处理说明', async () => {
    const created = await api(ctx, 'POST', '/api/issues', {
      kind: 'occluded_text',
      severity: 'warning',
      questionId,
      page: 5,
      field: 'analysis',
      evidence: '页脚被水印遮挡',
      suggestion: '换清晰扫描件后补录',
    });
    expect(created.status).toBe(200);
    const open = await api(ctx, 'GET', '/api/issues?status=open');
    expect(open.body.some((i: { id: number }) => i.id === created.body.id)).toBe(true);
    const resolved = await api(ctx, 'PATCH', `/api/issues/${created.body.id}`, {
      status: 'resolved',
      resolution: '已补录并核对源图',
    });
    expect(resolved.body.status).toBe('resolved');
    const detail = await api(ctx, 'GET', `/api/source/questions/${questionId}`);
    const issue = detail.body.issues.find((i: { id: number }) => i.id === created.body.id);
    expect(issue.status).toBe('resolved');
    expect(issue.resolution).toContain('已补录');
  });

  it('辅助讲解按层保存并保留版本历史', async () => {
    const first = await api(ctx, 'PUT', `/api/questions/${questionId}/guides`, {
      layer: 'assisted',
      content: '## 考查点\n第一版',
      status: 'draft',
    });
    expect(first.status).toBe(200);
    const second = await api(ctx, 'PUT', `/api/questions/${questionId}/guides`, {
      layer: 'assisted',
      content: '## 考查点\n第二版',
      status: 'reviewed',
    });
    expect(second.body.version).toBe(2);
    const revisions = await api(ctx, 'GET', `/api/guides/${second.body.id}/revisions`);
    expect(revisions.body).toHaveLength(2);
    expect(revisions.body[0].content).toContain('第二版');
    const detail = await api(ctx, 'GET', `/api/source/questions/${questionId}`);
    expect(detail.body.source.guide_status).toBe('reviewed');
  });

  it('选项分析区分内容判断与是否入选，并拒绝非法理由编码', async () => {
    const question = await adminQuestion(ctx, questionId);
    const wrong = question.options.find((o: { is_correct: boolean }) => !o.is_correct);
    const ok = await api(ctx, 'PUT', `/api/options/${wrong.id}/analysis`, {
      contentJudgement: 'context_dependent',
      reasonCode: 'scope_mismatch',
      evidence: '内容在其他范围成立，但本题所问不同',
    });
    expect(ok.status).toBe(200);
    const detail = await api(ctx, 'GET', `/api/source/questions/${questionId}`);
    const row = detail.body.options.find((o: { label: string }) => o.label === wrong.label);
    expect(row.content_judgement).toBe('context_dependent');
    expect(row.reason_code).toBe('scope_mismatch');
    expect(row.selected).toBe(false);

    const bad = await api(ctx, 'PUT', `/api/options/${wrong.id}/analysis`, {
      reasonCode: 'because_i_said_so',
    });
    expect(bad.status).toBe(400);
  });

  it('存在正式题库时拒绝破坏性重置演示数据', () => {
    createCollection(ctx.holder.db, { name: '正式题库测试', year: 2026, isDemo: false });
    expect(() => seedDemo(ctx.holder.db, { force: true })).toThrow(/正式题库/);
    expect(
      (ctx.holder.db.prepare('SELECT COUNT(*) AS n FROM collections WHERE is_demo = 0').get() as { n: number }).n,
    ).toBe(1);
  });

  it('六类语义角色可保存，非法角色被拒绝', async () => {
    const question = await adminQuestion(ctx, questionId);
    const text = question.default_analysis as string;
    const quote = text.slice(0, 4);
    const created = await api(ctx, 'POST', `/api/questions/${questionId}/annotations`, {
      source: 'default',
      blockId: 'p0',
      startOffset: 0,
      endOffset: 4,
      quote,
      color: 'teal',
      role: 'boundary',
      roles: ['boundary'],
      reason: '条件限定改变命题范围',
      priority: 'primary',
      learnMode: 'understand',
    });
    expect(created.status).toBe(200);
    expect(created.body.role).toBe('boundary');
    expect(created.body.roles).toEqual(['boundary']);

    const bad = await api(ctx, 'POST', `/api/questions/${questionId}/annotations`, {
      source: 'default',
      blockId: 'p0',
      startOffset: 0,
      endOffset: 4,
      quote,
      role: 'highlight',
    });
    expect(bad.status).toBe(400);
  });
});
