import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest } from '../lib/http.js';
import {
  createQuestion,
  deleteQuestion,
  getQuestionAdmin,
  listKnowledgePoints,
  updateQuestion,
  validatePapers,
  createKnowledgePoint,
  deleteKnowledgePoint,
  updateKnowledgePoint,
  restoreDefaultAnalysis,
  savePersonalAnalysis,
} from '../services/questionService.js';
import {
  createCollection,
  createPaper,
  deleteCollection,
  deletePaper,
  getPaper,
  listCollections,
  listPaperQuestions,
  listPapers,
  updateCollection,
  updatePaper,
} from '../services/paperService.js';
import {
  createAnnotation,
  deleteAnnotation,
  listAnnotations,
  refreshOrphanedComment,
  updateAnnotation,
} from '../services/annotationService.js';
import { paperSessionOverview, listRecords } from '../services/recordService.js';
import { listMistakes, listQuestions, getMistakeStats, questionHistory } from '../services/mistakeService.js';
import { setQuestionFavorite } from '../services/favoriteService.js';
import { relatedCardsForQuestion } from '../services/cardService.js';
import { bool, num, requireNum, type AppContext } from './context.js';

const optionSchema = z.object({
  id: z.number().optional(),
  content: z.string(),
  isCorrect: z.boolean(),
});

const questionSchema = z.object({
  number: z.number().int().positive().optional(),
  type: z.enum(['single', 'multi']),
  stem: z.string(),
  imageUrl: z.string().nullable().optional(),
  score: z.number().positive().optional(),
  allowOptionShuffle: z.boolean().optional(),
  defaultAnalysis: z.string().optional(),
  studyRequirement: z.enum(['memorize', 'understand', 'direct']).nullable().optional(),
  contentType: z.enum(['knowledge', 'confusion', 'wrong_option', 'supplement']).nullable().optional(),
  tags: z.array(z.string()).optional(),
  /** 填空题：type 仍为 single，blankCount > 0 时 options 可为空 */
  blankCount: z.number().int().nonnegative().optional(),
  blankAnswer: z.array(z.string()).optional(),
  options: z.array(optionSchema),
  knowledgePointIds: z.array(z.number()).optional(),
  reason: z.string().optional(),
});

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；'));
  }
  return result.data;
}

function sqliteGuard<T>(fn: () => T, message: string): T {
  try {
    return fn();
  } catch (error) {
    if ((error as { code?: string }).code?.startsWith('SQLITE_CONSTRAINT')) throw badRequest(message);
    throw error;
  }
}

export function contentRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = () => ctx.holder.db;

  app.get('/collections', () => listCollections(db()));

  app.post('/collections', (req) => {
    const body = parse(
      z.object({
        name: z.string().min(1),
        year: z.number().optional(),
        publisher: z.string().optional(),
        description: z.string().optional(),
        sortOrder: z.number().optional(),
        isDemo: z.boolean().optional(),
      }),
      req.body,
    );
    return createCollection(db(), body);
  });

  app.patch('/collections/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题集');
    return updateCollection(db(), id, req.body as never);
  });

  app.delete('/collections/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题集');
    sqliteGuard(() => deleteCollection(db(), id), '该题集下仍有试卷或练习记录，不能直接删除');
    return { ok: true };
  });

  app.get('/papers', (req) => {
    const query = req.query as { collectionId?: string };
    return listPapers(db(), num(query.collectionId));
  });

  app.get('/papers/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '试卷');
    const paper = getPaper(db(), id);
    const questions = listPaperQuestions(db(), id);
    const overview = paperSessionOverview(db(), id);
    const mistakeStats = getMistakeStats(db(), { paperId: id });
    return {
      paper,
      collection: { id: paper.collection_id, name: paper.collection_name, isDemo: !!paper.collection_is_demo },
      questions: questions.map((q) => ({
        id: q.id,
        number: q.number,
        type: q.type,
        stem: q.stem,
        score: q.score,
        optionCount: q.option_count,
        correctCount: q.correct_count,
        blankCount: q.blankCount,
        defaultAnalysis: q.default_analysis,
        knowledgePoints: q.knowledgePoints,
      })),
      stats: {
        questionCount: questions.length,
        singleCount: questions.filter((q) => q.type === 'single').length,
        multiCount: questions.filter((q) => q.type === 'multi').length,
        maxScore: questions.reduce((s, q) => s + Number(q.score), 0),
        mistakeStats,
      },
      overview,
      recentRecords: listRecords(db(), { paperId: id, pageSize: 5 }),
    };
  });

  app.post('/papers', (req) => {
    const body = parse(
      z.object({
        collectionId: z.number(),
        year: z.number(),
        name: z.string().min(1),
        fullName: z.string().optional(),
        sequence: z.number().optional(),
        defaultDurationMinutes: z.number().optional(),
        isDemo: z.boolean().optional(),
      }),
      req.body,
    );
    return createPaper(db(), body);
  });

  app.patch('/papers/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '试卷');
    return updatePaper(db(), id, req.body as never);
  });

  app.delete('/papers/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '试卷');
    sqliteGuard(() => deletePaper(db(), id), '该试卷已有练习记录，不能删除');
    return { ok: true };
  });

  app.get('/papers/:id/questions', (req) => {
    const id = requireNum((req.params as { id: string }).id, '试卷');
    getPaper(db(), id);
    return listPaperQuestions(db(), id);
  });

  app.post('/papers/:id/questions', (req) => {
    const paperId = requireNum((req.params as { id: string }).id, '试卷');
    const body = parse(questionSchema, req.body);
    const id = createQuestion(db(), paperId, body);
    return getQuestionAdmin(db(), id);
  });

  app.get('/questions/search', (req) => {
    const q = req.query as { q?: string; limit?: string };
    const term = `%${(q.q ?? '').trim()}%`;
    const limit = Math.min(Math.max(Number(q.limit ?? 20), 1), 50);
    return db()
      .prepare(
        `SELECT q.id, q.number, q.type, q.stem, p.id AS paperId, p.full_name AS paperName,
          c.id AS collectionId, c.name AS collectionName
         FROM questions q JOIN papers p ON p.id=q.paper_id JOIN collections c ON c.id=p.collection_id
         WHERE q.stem LIKE ? OR p.full_name LIKE ?
         ORDER BY p.id, q.number LIMIT ?`,
      )
      .all(term, term, limit);
  });

  app.get('/questions', (req) => {
    const q = req.query as Record<string, string>;
    return listQuestions(db(), {
      collectionId: num(q.collectionId),
      paperId: num(q.paperId),
      chapter: q.chapter || undefined,
      knowledgePointId: num(q.knowledgePointId),
      questionType: (q.questionType as 'single' | 'multi' | 'all') ?? 'all',
      selfLevel: (q.selfLevel as 'understand' | 'lucky' | 'dont_know') ?? null,
      includeUnanswered: bool(q.includeUnanswered),
      includeArchived: bool(q.includeArchived),
      includeAll: bool(q.all),
      wrongOnly: q.wrongOnly === undefined ? undefined : bool(q.wrongOnly),
      favorite: q.favorite === undefined ? undefined : bool(q.favorite),
      search: q.search,
      page: num(q.page),
      pageSize: num(q.pageSize),
    });
  });

  app.get('/questions/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    return getQuestionAdmin(db(), id);
  });

  app.patch('/questions/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    const body = parse(questionSchema.partial(), req.body);
    const version = updateQuestion(db(), id, body);
    return { version, question: getQuestionAdmin(db(), id) };
  });

  app.put('/questions/:id/favorite', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    const body = parse(z.object({ favorite: z.boolean() }), req.body);
    return setQuestionFavorite(db(), id, body.favorite);
  });

  app.delete('/questions/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    sqliteGuard(() => deleteQuestion(db(), id), '该题已有作答记录，不能删除；可以修改内容或归档相关错题');
    return { ok: true };
  });

  app.post('/questions/:id/analysis', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    const body = parse(z.object({ content: z.string() }), req.body);
    const saved = savePersonalAnalysis(db(), id, body.content);
    return { ...saved, question: getQuestionAdmin(db(), id) };
  });

  app.post('/questions/:id/analysis/restore', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    const result = restoreDefaultAnalysis(db(), id);
    return { ...result, question: getQuestionAdmin(db(), id) };
  });

  app.get('/questions/:id/analysis/history', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    const question = getQuestionAdmin(db(), id);
    return {
      defaultAnalysis: question.defaultAnalysis,
      defaultAnalysisVersion: question.defaultAnalysisVersion,
      personalAnalysis: question.personalAnalysis,
      edits: question.analysisEdits,
      versions: question.versions,
    };
  });

  app.get('/questions/:id/annotations', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    return listAnnotations(db(), id);
  });

  app.post('/questions/:id/annotations', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    const body = parse(
      z.object({
        source: z.enum(['personal', 'default', 'stem']),
        blockId: z.string(),
        startOffset: z.number(),
        endOffset: z.number(),
        quote: z.string(),
        color: z.string().optional(),
        note: z.string().optional(),
        contentType: z.enum(['knowledge', 'confusion', 'wrong_option', 'supplement']).optional(),
        role: z.enum(['core', 'reasoning', 'boundary', 'distinction', 'fact', 'background']).optional(),
        roles: z.array(z.enum(['core', 'reasoning', 'boundary', 'distinction', 'fact', 'background'])).optional(),
        reason: z.string().optional(),
        priority: z.enum(['primary', 'secondary', 'reference']).optional(),
        learnMode: z.enum(['understand', 'understand_memorize', 'direct_memory', 'memorize', 'direct']).nullable().optional(),
        layer: z.enum(['default', 'personal', 'assisted']).optional(),
        studyRequirement: z.enum(['memorize', 'understand', 'direct']).nullable().optional(),
        tags: z.array(z.string()).optional(),
      }),
      req.body,
    );
    return createAnnotation(db(), id, body);
  });

  app.patch('/annotations/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '标注');
    const body = parse(
      z.object({
        note: z.string().optional(),
        color: z.string().optional(),
        contentType: z.enum(['knowledge', 'confusion', 'wrong_option', 'supplement']).optional(),
        role: z.enum(['core', 'reasoning', 'boundary', 'distinction', 'fact', 'background']).optional(),
        roles: z.array(z.enum(['core', 'reasoning', 'boundary', 'distinction', 'fact', 'background'])).optional(),
        reason: z.string().optional(),
        priority: z.enum(['primary', 'secondary', 'reference']).optional(),
        learnMode: z.enum(['understand', 'understand_memorize', 'direct_memory', 'memorize', 'direct']).nullable().optional(),
        layer: z.enum(['default', 'personal', 'assisted']).optional(),
        studyRequirement: z.enum(['memorize', 'understand', 'direct']).nullable().optional(),
        tags: z.array(z.string()).optional(),
        startOffset: z.number().optional(),
        endOffset: z.number().optional(),
        quote: z.string().optional(),
        source: z.enum(['personal', 'default', 'stem']).optional(),
        blockId: z.string().optional(),
      }),
      req.body,
    );
    return updateAnnotation(db(), id, body);
  });

  app.post('/annotations/:id/refresh', (req) => {
    const id = requireNum((req.params as { id: string }).id, '标注');
    return refreshOrphanedComment(db(), id);
  });

  app.delete('/annotations/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '标注');
    deleteAnnotation(db(), id);
    return { ok: true };
  });

  app.get('/knowledge-points', () => listKnowledgePoints(db()));

  app.post('/knowledge-points', (req) => {
    const body = parse(
      z.object({ name: z.string().min(1), category: z.string().optional(), description: z.string().optional() }),
      req.body,
    );
    return createKnowledgePoint(db(), body);
  });

  app.patch('/knowledge-points/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '考点');
    return updateKnowledgePoint(db(), id, req.body as never);
  });

  app.delete('/knowledge-points/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '考点');
    deleteKnowledgePoint(db(), id);
    return { ok: true };
  });

  app.get('/validation', (req) => {
    const query = req.query as { paperId?: string };
    return validatePapers(db(), num(query.paperId));
  });

  app.get('/questions/:id/history', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    return questionHistory(db(), id);
  });

  app.get('/questions/:id/cards', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    return relatedCardsForQuestion(db(), id);
  });

  app.get('/mistakes', (req) => {
    const q = req.query as Record<string, string>;
    return listMistakes(db(), {
      collectionId: num(q.collectionId),
      paperId: num(q.paperId),
      knowledgePointId: num(q.knowledgePointId),
      chapter: q.chapter || undefined,
      questionType: (q.questionType as 'single' | 'multi' | 'all') ?? 'all',
      minErrors: num(q.minErrors),
      selfLevel: (q.selfLevel as 'understand' | 'lucky' | 'dont_know') ?? null,
      includeLucky: bool(q.includeLucky),
      includeDontKnow: bool(q.includeDontKnow),
      includeUnanswered: bool(q.includeUnanswered),
      includeArchived: bool(q.includeArchived),
      search: q.search,
      page: num(q.page),
      pageSize: num(q.pageSize),
    });
  });
}
