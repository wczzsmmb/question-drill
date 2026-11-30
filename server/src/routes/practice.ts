import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest } from '../lib/http.js';
import { uid } from '../lib/scope.js';
import {
  abandonSession,
  completeSession,
  appendRoamQuestions,
  countRoamPool,
  createRoamSession,
  createSession,
  enterQuestion,
  getEvents,
  getResult,
  getSessionView,
  heartbeat,
  leaveQuestion,
  pauseSession,
  previewRoamWeights,
  resumeSession,
  saveDraft,
  selfGradeQuestion,
  setPosition,
  setSelfAssessment,
  submitPaper,
  submitQuestion,
  type RoamWeight,
} from '../services/practiceService.js';
import { listRecords, recentActivity } from '../services/recordService.js';
import { listMistakes, getMistakeStats } from '../services/mistakeService.js';
import { listCollections, listPapers } from '../services/paperService.js';
import { cardStats } from '../services/cardService.js';
import { bool, num, requireNum, type AppContext } from './context.js';

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；'));
  }
  return result.data;
}

/** URL 里传过来的加权规则（JSON 字符串）；格式不对就当没加，不让预览报错 */
function parseWeights(raw?: string): RoamWeight[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as RoamWeight[]) : undefined;
  } catch {
    return undefined;
  }
}

const createSchema = z.object({
  paperId: z.number().optional(),
  collectionId: z.number().optional(),
  kind: z.enum(['full', 'mistakes', 'custom']),
  feedback: z.enum(['per_question', 'whole_paper']),
  questionOrder: z.enum(['original', 'random']),
  optionOrder: z.enum(['original', 'random']),
  questionType: z.enum(['all', 'single', 'multi']).optional(),
  durationMinutes: z.number().nullable().optional(),
  scopeRef: z.object({ sourceSessionId: z.number().optional(), label: z.string().optional() }).optional(),
  questionIds: z.array(z.number()).optional(),
  graded: z.boolean().optional(),
  include: z
    .object({ lucky: z.boolean().optional(), dontKnow: z.boolean().optional(), unanswered: z.boolean().optional() })
    .optional(),
});

export function practiceRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = () => ctx.holder.db;

  /** 漫游做完一组后继续再来一组：按建卷时存下的条件再抽一批 */
  app.post('/practice-sessions/:id/append', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const body = parse(z.object({ count: z.number().optional() }), req.body ?? {});
    const result = appendRoamQuestions(db(), id, body.count ?? 33);
    return { ...result, view: getSessionView(db(), id, { offset: Math.max(result.added - 1, 0), limit: 33 }) };
  });

  app.post('/practice-sessions', (req) => {
    const body = parse(createSchema, req.body);
    const created = createSession(db(), body);
    return { ...created, session: getSessionView(db(), created.id).session };
  });

  app.get('/practice-sessions/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const q = req.query as Record<string, string>;
    return getSessionView(db(), id, { offset: num(q.offset), limit: num(q.limit) });
  });

  const roamFilterSchema = z.object({
    wrongOnly: z.boolean().optional(),
    minWrong: z.number().optional(),
    unseenOnly: z.boolean().optional(),
    selfLevels: z.array(z.enum(['understand', 'lucky', 'dont_know'])).optional(),
    collectionIds: z.array(z.number()).optional(),
    paperIds: z.array(z.number()).optional(),
    questionType: z.enum(['all', 'single', 'multi']).optional(),
    questionTypes: z.array(z.enum(['single', 'multi', 'blank'])).optional(),
    favorite: z.boolean().optional(),
    search: z.string().optional(),
    balanced: z.boolean().optional(),
    cards: z.boolean().optional(),
    cardEvery: z.number().optional(),
    cardTypes: z.array(z.string()).optional(),
    cardCollectionIds: z.array(z.number()).optional(),
    maxQuestions: z.number().optional(),
    feedback: z.enum(['whole_paper', 'per_question']).optional(),
    weights: z
      .array(
        z.object({
          kind: z.enum(['wrong', 'self', 'unseen', 'favorite', 'type', 'collection', 'paper']),
          factor: z.number(),
          minWrong: z.number().optional(),
          level: z.enum(['understand', 'lucky', 'dont_know']).optional(),
          type: z.enum(['single', 'multi', 'blank']).optional(),
          ids: z.array(z.number()).optional(),
        }),
      )
      .optional(),
  });

  /** 漫游筛选条件命中多少题（带 weights 时额外算出加权到底改变了多少） */
  app.get('/roam/preview', (req) => {
    const q = req.query as Record<string, string | undefined>;
    const list = (value?: string) =>
      value
        ? value
            .split(',')
            .map((item) => Number(item))
            .filter((item) => Number.isFinite(item))
        : undefined;
    const filter = {
      minWrong: num(q.minWrong),
      unseenOnly: bool(q.unseenOnly),
      selfLevels: q.selfLevels ? (q.selfLevels.split(',') as ('understand' | 'lucky' | 'dont_know')[]) : undefined,
      collectionIds: list(q.collectionIds),
      paperIds: list(q.paperIds),
      questionTypes: q.questionTypes
        ? (q.questionTypes.split(',') as ('single' | 'multi' | 'blank')[])
        : [],
      questionType: (q.questionType as 'all' | 'single' | 'multi') || undefined,
      favorite: bool(q.favorite),
      search: q.search || undefined,
      balanced: bool(q.balanced),
      cards: bool(q.cards),
      cardEvery: num(q.cardEvery),
      cardTypes: q.cardTypes ? q.cardTypes.split(',') : undefined,
      cardCollectionIds: list(q.cardCollectionIds),
      maxQuestions: num(q.maxQuestions),
      weights: parseWeights(q.weights),
    };
    return { ...countRoamPool(db(), filter), weights: previewRoamWeights(db(), filter) };
  });

  /** 漫游：把筛选条件命中的题随机抽成一条长卷，不限题量、随时交卷 */
  app.post('/roam-sessions', (req) => {
    const body = parse(
      z.object({
        filter: roamFilterSchema.optional(),
        durationMinutes: z.number().nullable().optional(),
        questionOrder: z.enum(['original', 'random']).optional(),
        optionOrder: z.enum(['original', 'random']).optional(),
      }),
      req.body,
    );
    const created = createRoamSession(db(), body);
    return { ...created, session: getSessionView(db(), created.id).session };
  });

  app.patch('/practice-sessions/:id/draft', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const body = parse(
      z.object({
        sessionQuestionId: z.number(),
        // 选择题/判断题是选项 id 数组；填空题是字符串数组
        answer: z.union([z.array(z.number()), z.array(z.string())]),
        expectedDraftVersion: z.number().optional(),
      }),
      req.body,
    );
    return saveDraft(db(), id, body);
  });

  app.patch('/practice-sessions/:id/position', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const body = parse(z.object({ position: z.number().int().positive() }), req.body);
    setPosition(db(), id, body.position);
    return { ok: true };
  });

  app.post('/practice-sessions/:id/enter', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const body = parse(z.object({ questionId: z.number() }), req.body);
    return enterQuestion(db(), id, body.questionId);
  });

  app.post('/practice-sessions/:id/leave', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const body = parse(z.object({ questionId: z.number() }), req.body);
    return leaveQuestion(db(), id, body.questionId);
  });

  app.post('/practice-sessions/:id/heartbeat', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const body = parse(z.object({ questionId: z.number().nullable().optional() }), req.body ?? {});
    return heartbeat(db(), id, body.questionId ?? null);
  });

  app.post('/practice-sessions/:id/pause', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const body = parse(z.object({ questionId: z.number().nullable().optional() }), req.body ?? {});
    return pauseSession(db(), id, body.questionId ?? null);
  });

  app.post('/practice-sessions/:id/resume', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const body = parse(z.object({ questionId: z.number().nullable().optional() }), req.body ?? {});
    return resumeSession(db(), id, body.questionId ?? null);
  });

  app.post('/practice-sessions/:id/questions/:sqId/submit', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const sqId = requireNum((req.params as { sqId: string }).sqId, '题目');
    const body = parse(
      z.object({ answer: z.union([z.array(z.number()), z.array(z.string())]) }),
      req.body,
    );
    return submitQuestion(db(), id, sqId, body.answer);
  });

  /** 填空题对照参考答案自评；已判过直接返回当前视图（幂等） */
  app.post('/practice-sessions/:id/questions/:sqId/self-grade', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const sqId = requireNum((req.params as { sqId: string }).sqId, '题目');
    const body = parse(z.object({ result: z.enum(['correct', 'wrong']) }), req.body);
    return selfGradeQuestion(db(), id, sqId, body.result);
  });

  app.post('/practice-sessions/:id/submit-paper', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const body = parse(z.object({ confirmUnanswered: z.boolean().optional() }), req.body ?? {});
    return submitPaper(db(), id, body.confirmUnanswered ?? false);
  });

  app.post('/practice-sessions/:id/complete', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    return completeSession(db(), id);
  });

  app.post('/practice-sessions/:id/abandon', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    return abandonSession(db(), id);
  });

  app.post('/practice-sessions/:id/self-assessment', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const body = parse(
      z.object({
        sessionQuestionId: z.number(),
        level: z.enum(['understand', 'lucky', 'dont_know']).nullable(),
      }),
      req.body,
    );
    return setSelfAssessment(db(), id, body.sessionQuestionId, body.level);
  });

  app.get('/practice-sessions/:id/result', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    const q = req.query as Record<string, string>;
    return getResult(db(), id, { offset: num(q.offset), limit: num(q.limit) });
  });

  app.get('/practice-sessions/:id/events', (req) => {
    const id = requireNum((req.params as { id: string }).id, '练习');
    return getEvents(db(), id);
  });

  app.get('/records', (req) => {
    const q = req.query as Record<string, string>;
    return listRecords(db(), {
      paperId: num(q.paperId),
      collectionId: num(q.collectionId),
      kind: q.kind,
      status: q.status,
      page: num(q.page),
      pageSize: num(q.pageSize),
    });
  });

  app.get('/home', () => {
    const collections = listCollections(db());
    const papers = listPapers(db());
    const inProgress = listRecords(db(), { status: 'in_progress', pageSize: 5 });
    const recent = recentActivity(db(), 5);
    const dueCards = cardStats(db()).due;
    const sessionCount = (db().prepare('SELECT COUNT(*) AS n FROM practice_sessions WHERE user_id = ?').get(uid()) as {
      n: number;
    }).n;
    const mistakes = listMistakes(db(), { pageSize: 1 });
    const mistakeStats = getMistakeStats(db(), {});
    const sessionRows = db()
      .prepare(
        `SELECT paper_id, kind, status, COUNT(*) AS n,
          (SELECT score FROM practice_sessions x WHERE x.user_id = ${uid()} AND x.paper_id = practice_sessions.paper_id AND x.kind='full' AND x.status='completed' ORDER BY x.sequence_number DESC LIMIT 1) AS last_score,
          (SELECT max_score FROM practice_sessions x WHERE x.user_id = ${uid()} AND x.paper_id = practice_sessions.paper_id AND x.kind='full' AND x.status='completed' ORDER BY x.sequence_number DESC LIMIT 1) AS last_max,
          (SELECT sequence_number FROM practice_sessions x WHERE x.user_id = ${uid()} AND x.paper_id = practice_sessions.paper_id AND x.kind='full' AND x.status='completed' ORDER BY x.sequence_number DESC LIMIT 1) AS last_seq
         FROM practice_sessions WHERE user_id = ${uid()} AND paper_id IS NOT NULL GROUP BY paper_id, kind, status`,
      )
      .all() as { paper_id: number; kind: string; status: string; n: number; last_score: number | null; last_max: number | null; last_seq: number | null }[];
    const copies = papers.map((p) => {
      const rows = sessionRows.filter((row) => row.paper_id === p.id);
      const full = rows.filter((row) => row.kind === 'full');
      const last = full.find((row) => row.last_seq !== null) ?? full[0];
      return {
        ...p,
        demo: !!(p as { is_demo?: boolean }).is_demo,
        fullCount: full.reduce((sum, row) => sum + Number(row.n), 0),
        mistakeCount: rows.filter((row) => row.kind === 'mistakes').reduce((sum, row) => sum + Number(row.n), 0),
        inProgressCount: rows.filter((row) => row.status === 'in_progress').reduce((sum, row) => sum + Number(row.n), 0),
        lastScore: last?.last_score ?? null,
        lastMax: last?.last_max ?? null,
        lastSeq: last?.last_seq ?? null,
      };
    });
    return {
      collections,
      papers: copies,
      inProgress: inProgress.items,
      recent,
      dueCards,
      sessionCount,
      mistakesTotal: mistakes.total,
      mistakeStats,
      demo: collections.some((c) => (c as { is_demo?: boolean }).is_demo),
    };
  });

  app.get('/ping', () => ({ ok: true, now: new Date().toISOString() }));
}
