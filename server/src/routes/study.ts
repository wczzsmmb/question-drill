import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest } from '../lib/http.js';
import {
  archiveMistake,
  getMistakeStats,
  questionHistory,
  saveMistakeNote,
  saveQuestionSelfLevel,
} from '../services/mistakeService.js';
import {
  acknowledgeCardSource,
  buildCardDraft,
  cardStats,
  cardProgress,
  resetCardReviews,
  createCard,
  deleteCard,
  getCard,
  listCards,
  updateCard,
  updateSuggestion,
} from '../services/cardService.js';
import { nextCard, startSession, submitAttempt, submitSingleAttempt, type StudyScope } from '../services/scheduler.js';
import { setCardFavorite } from '../services/favoriteService.js';
import { bool, num, requireNum, type AppContext } from './context.js';

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；'));
  }
  return result.data;
}

const compareItem = z.object({ label: z.string(), content: z.string(), basis: z.string() });
const trapData = z.object({
  statement: z.string(),
  verdict: z.enum(['正确', '错误']),
  explanation: z.string(),
  correction: z.string(),
});
const cardSchema = z.object({
  type: z.enum(['qa', 'cloze', 'compare', 'trap']),
  title: z.string().optional(),
  front: z.string().optional(),
  back: z.string().optional(),
  clozeText: z.string().optional(),
  compare: z.array(compareItem).optional(),
  trap: trapData.nullable().optional(),
  knowledgePointIds: z.array(z.number()).optional(),
  questionIds: z.array(z.number()).optional(),
  sourceQuestionId: z.number().nullable().optional(),
  sourceAnnotationId: z.number().nullable().optional(),
  sourceKind: z.string().optional(),
  studyRequirement: z.enum(['memorize', 'understand', 'direct']).nullable().optional(),
  contentType: z.enum(['knowledge', 'confusion', 'wrong_option', 'supplement']).nullable().optional(),
});

const cardResetSchema = z.object({
  type: z.string().optional(),
  excludeTypes: z.array(z.string()).optional(),
  studyRequirement: z.string().optional(),
  knowledgePointId: z.number().nullish(),
  paperId: z.number().nullish(),
  collectionId: z.number().nullish(),
  source: z.enum(['wrong', 'repeated', 'lucky', 'dontknow', 'due', 'unseen', 'reviewed']).nullish(),
  search: z.string().optional(),
  favorite: z.boolean().nullish(),
});

export function studyRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = () => ctx.holder.db;

  app.get('/mistakes/stats', (req) => {
    const q = req.query as Record<string, string>;
    return getMistakeStats(db(), {
      paperId: num(q.paperId),
      collectionId: num(q.collectionId),
      sessionId: num(q.sessionId),
    });
  });

  app.get('/mistakes/question/:id/history', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    return questionHistory(db(), id);
  });

  app.put('/mistakes/question/:id/note', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    const body = parse(z.object({ content: z.string() }), req.body);
    return saveMistakeNote(db(), id, body.content);
  });

  app.put('/mistakes/question/:id/self-level', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    const body = parse(z.object({ level: z.enum(['understand', 'lucky', 'dont_know']).nullable() }), req.body);
    return saveQuestionSelfLevel(db(), id, body.level);
  });

  app.post('/mistakes/question/:id/archive', (req) => {
    const id = requireNum((req.params as { id: string }).id, '题目');
    const body = parse(z.object({ archived: z.boolean() }), req.body);
    return archiveMistake(db(), id, body.archived);
  });

  app.get('/cards', (req) => {
    const q = req.query as Record<string, string>;
    return listCards(db(), {
      type: q.type,
      excludeTypes: q.excludeTypes ? q.excludeTypes.split(',').filter(Boolean) : undefined,
      studyRequirement: q.studyRequirement,
      knowledgePointId: num(q.knowledgePointId),
      paperId: num(q.paperId),
      collectionId: num(q.collectionId),
      source: q.source as never,
      search: q.search,
      favorite: q.favorite === undefined ? undefined : bool(q.favorite),
      page: num(q.page),
      pageSize: num(q.pageSize),
      order: q.order === 'progress' ? 'progress' : 'recent',
    });
  });

  app.get('/cards/stats', () => cardStats(db()));

  app.get('/cards/progress', (req) => {
    const q = req.query as Record<string, string>;
    return cardProgress(db(), {
      type: q.type,
      excludeTypes: q.excludeTypes ? q.excludeTypes.split(',').filter(Boolean) : undefined,
      studyRequirement: q.studyRequirement,
      knowledgePointId: num(q.knowledgePointId),
      paperId: num(q.paperId),
      collectionId: num(q.collectionId),
      source: q.source as never,
      search: q.search,
      favorite: q.favorite === undefined ? undefined : bool(q.favorite),
    });
  });

  // 重置复习进度：只删 card_reviews，卡片本身与题目关联不动
  app.post('/cards/reviews/reset', (req) => {
    const body = parse(cardResetSchema, req.body ?? {});
    return resetCardReviews(db(), {
      type: body.type,
      excludeTypes: body.excludeTypes,
      studyRequirement: body.studyRequirement,
      knowledgePointId: body.knowledgePointId ?? undefined,
      paperId: body.paperId ?? undefined,
      collectionId: body.collectionId ?? undefined,
      source: (body.source ?? undefined) as never,
      search: body.search,
      favorite: body.favorite ?? undefined,
    });
  });

  app.get('/cards/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '卡片');
    return getCard(db(), id);
  });

  app.post('/cards', (req) => {
    const body = parse(cardSchema, req.body);
    const created = createCard(db(), body);
    return getCard(db(), created.id);
  });

  app.patch('/cards/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '卡片');
    const body = parse(cardSchema, req.body);
    return updateCard(db(), id, body);
  });

  app.put('/cards/:id/favorite', (req) => {
    const id = requireNum((req.params as { id: string }).id, '卡片');
    const body = parse(z.object({ favorite: z.boolean() }), req.body);
    return setCardFavorite(db(), id, body.favorite);
  });

  app.delete('/cards/:id', (req) => {
    const id = requireNum((req.params as { id: string }).id, '卡片');
    deleteCard(db(), id);
    return { ok: true };
  });

  app.post('/cards/:id/review', (req) => {
    const id = requireNum((req.params as { id: string }).id, '卡片');
    const body = parse(
      z.object({
        rating: z.enum(['again', 'hard', 'good', 'seen']),
        attemptId: z.string().min(1).optional(),
        host: z.enum(['single', 'roam']).optional(),
      }),
      req.body,
    );
    return submitSingleAttempt(db(), id, body.rating, { attemptId: body.attemptId, host: body.host ?? 'single' });
  });

  // ── 背诵会话：本轮快刷 / 只复习 ────────────────────────────────
  const scopeSchema = z.object({
    mode: z.enum(['study', 'review']).optional(),
    random: z.boolean().optional(),
    type: z.string().optional(),
    excludeTypes: z.array(z.string()).optional(),
    studyRequirement: z.string().optional(),
    knowledgePointId: z.number().nullish(),
    paperId: z.number().nullish(),
    collectionId: z.number().nullish(),
    source: z.enum(['wrong', 'repeated', 'lucky', 'dontknow', 'due', 'unseen', 'reviewed']).nullish(),
    search: z.string().optional(),
    favorite: z.boolean().nullish(),
  });

  function toScope(body: z.infer<typeof scopeSchema>): StudyScope {
    return {
      mode: body.mode,
      random: body.random,
      type: body.type,
      excludeTypes: body.excludeTypes,
      studyRequirement: body.studyRequirement,
      knowledgePointId: body.knowledgePointId ?? undefined,
      paperId: body.paperId ?? undefined,
      collectionId: body.collectionId ?? undefined,
      source: (body.source ?? undefined) as never,
      search: body.search,
      favorite: body.favorite ?? undefined,
    };
  }

  app.post('/study/session', (req) => {
    const body = parse(
      z.object({ scope: scopeSchema.default({}), groupSize: z.number().optional() }),
      req.body ?? {},
    );
    return startSession(db(), toScope(body.scope), { groupSize: body.groupSize });
  });

  app.get('/study/next', (req) => {
    const q = req.query as Record<string, string>;
    const sessionId = requireNum(q.sessionId, '会话');
    return nextCard(db(), sessionId, { shown: num(q.shown) });
  });

  app.post('/study/attempt', (req) => {
    const body = parse(
      z.object({
        sessionId: z.number(),
        attemptId: z.string().min(1),
        cardId: z.number(),
        rating: z.enum(['again', 'hard', 'good', 'seen']),
      }),
      req.body,
    );
    return submitAttempt(db(), {
      sessionId: body.sessionId,
      attemptId: body.attemptId,
      cardId: body.cardId,
      rating: body.rating,
      host: 'study',
    });
  });

  // 「只复习」直接刷到期卡时用：不带会话也能看一眼还有多少到期
  app.get('/study/due', (req) => {
    const q = req.query as Record<string, string>;
    return cardProgress(db(), {
      type: q.type,
      excludeTypes: q.excludeTypes ? q.excludeTypes.split(',').filter(Boolean) : undefined,
      studyRequirement: q.studyRequirement,
      collectionId: num(q.collectionId),
      paperId: num(q.paperId),
      source: 'due',
    });
  });

  app.post('/cards/:id/acknowledge-source', (req) => {
    const id = requireNum((req.params as { id: string }).id, '卡片');
    return acknowledgeCardSource(db(), id);
  });

  app.get('/cards/:id/update-suggestion', (req) => {
    const id = requireNum((req.params as { id: string }).id, '卡片');
    return updateSuggestion(db(), id);
  });

  app.post('/cards/draft', (req) => {
    const body = parse(
      z.object({
        questionId: z.number(),
        quote: z.string().min(1),
        type: z.enum(['qa', 'cloze', 'compare', 'trap']),
        annotationId: z.number().optional(),
      }),
      req.body,
    );
    return buildCardDraft(db(), body.questionId, body.quote, body.type, body.annotationId);
  });
}
