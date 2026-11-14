import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest } from '../lib/http.js';
import {
  createIssue,
  createUnit,
  getGuides,
  guideRevisions,
  linkQuestionUnits,
  listIssues,
  listUnits,
  resolveIssue,
  saveGuide,
  saveOptionAnalysis,
  sourceOverview,
  sourceQuestion,
  updateQuestionSource,
} from '../services/sourceService.js';
import { num, requireNum, type AppContext } from './context.js';

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；'));
  }
  return result.data;
}

const status = z.enum(['ocr_draft', 'auto_checked', 'cross_checked', 'key_table_only', 'proofread', 'needs_review']);

export function sourceRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = () => ctx.holder.db;

  app.get('/source/overview', (req) => {
    const q = req.query as Record<string, string>;
    return sourceOverview(db(), {
      paperId: num(q.paperId),
      collectionId: num(q.collectionId),
      status: q.status,
      search: q.search,
      issueOnly: q.issueOnly === '1',
    });
  });

  app.get('/source/questions/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    return sourceQuestion(db(), id);
  });

  app.patch('/source/questions/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    const body = parse(
      z.object({
        stemStatus: status.optional(),
        optionsStatus: status.optional(),
        answerStatus: status.optional(),
        analysisStatus: status.optional(),
        guideStatus: z.string().optional(),
        proofreadStatus: status.optional(),
        processingType: z.string().optional(),
        processingSubtypes: z.array(z.string()).optional(),
        learnMode: z.string().optional(),
        editorialNote: z.string().optional(),
        occluded: z.boolean().optional(),
        pageFrom: z.number().optional(),
        pageTo: z.number().optional(),
      }),
      req.body,
    );
    return updateQuestionSource(db(), id, body);
  });

  app.get('/issues', (req) => {
    const q = req.query as Record<string, string>;
    return listIssues(db(), {
      status: q.status,
      severity: q.severity,
      paperId: num(q.paperId),
      questionId: num(q.questionId),
      page: num(q.page),
    });
  });

  app.post('/issues', (req) => {
    const body = parse(
      z.object({
        kind: z.string().min(1),
        severity: z.enum(['error', 'warning', 'info']).optional(),
        questionId: z.number().nullable().optional(),
        page: z.number().nullable().optional(),
        field: z.string().optional(),
        evidence: z.string().min(1),
        suggestion: z.string().optional(),
      }),
      req.body,
    );
    return createIssue(db(), body);
  });

  app.patch('/issues/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '问题');
    const body = parse(
      z.object({ status: z.enum(['open', 'resolved', 'ignored']).optional(), resolution: z.string().optional() }),
      req.body,
    );
    return resolveIssue(db(), id, body);
  });

  app.get('/questions/:id/guides', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    return getGuides(db(), id);
  });

  app.put('/questions/:id/guides', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    const body = parse(
      z.object({
        layer: z.enum(['assisted', 'personal']).optional(),
        content: z.string().min(1),
        status: z.enum(['draft', 'reviewed']).optional(),
        evidence: z.array(z.unknown()).optional(),
        note: z.string().optional(),
      }),
      req.body,
    );
    return saveGuide(db(), id, body);
  });

  app.get('/guides/:id/revisions', (req) => {
    const id = requireNum((req.params as { id: string }).id, '讲解');
    return guideRevisions(db(), id);
  });

  app.put('/options/:id/analysis', (req) => {
    const id = requireNum((req.params as { id: string }).id, '选项');
    const body = parse(
      z.object({
        contentJudgement: z.enum(['true', 'false', 'context_dependent', 'not_assessed']).optional(),
        reasonCode: z.string().optional(),
        evidence: z.string().optional(),
        minimalFix: z.string().optional(),
        scopeNote: z.string().optional(),
      }),
      req.body,
    );
    return saveOptionAnalysis(db(), id, body);
  });

  app.get('/units', (req) => {
    const q = req.query as Record<string, string>;
    return listUnits(db(), q.subject);
  });

  app.post('/units', (req) => {
    const body = parse(
      z.object({
        code: z.string().min(1),
        title: z.string().min(1),
        thesis: z.string().min(1),
        conditions: z.string().optional(),
        subject: z.string().optional(),
        learnMode: z.string().optional(),
        examYear: z.number().optional(),
        verifiedStatus: z.string().optional(),
        sourceNote: z.string().optional(),
      }),
      req.body,
    );
    return createUnit(db(), body);
  });

  app.post('/questions/:id/units', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    const body = parse(
      z.object({
        links: z.array(
          z.object({ unitId: z.number(), relation: z.string().optional(), note: z.string().optional() }),
        ),
      }),
      req.body,
    );
    return linkQuestionUnits(db(), id, body.links);
  });
}
