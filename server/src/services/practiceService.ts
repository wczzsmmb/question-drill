import crypto from 'node:crypto';
import { type DB, nowIso } from '../db/index.js';
import { HttpError, badRequest, conflict, notFound, parseJson } from '../lib/http.js';
import { uid } from '../lib/scope.js';
import { sampleByWeight } from '../lib/weighted-sample.js';
import type { QuestionSnapshot } from '../types.js';
import { listAnnotations, type AnnotationView } from './annotationService.js';
import { selectMistakeQuestionIds } from './mistakeService.js';
import { getPaper } from './paperService.js';
import { sessionSummary } from './recordService.js';

export type FeedbackMode = 'per_question' | 'whole_paper';
export type SessionKind = 'full' | 'mistakes' | 'custom';

export interface CreateSessionInput {
  paperId?: number;
  collectionId?: number;
  kind: SessionKind;
  feedback: FeedbackMode;
  questionOrder: 'original' | 'random';
  optionOrder: 'original' | 'random';
  questionType?: 'all' | 'single' | 'multi';
  durationMinutes?: number | null;
  scopeRef?: { sourceSessionId?: number; label?: string; roamFilter?: unknown };
  questionIds?: number[];
  /** 自定义题目来自漫游/组卷时，成套卷要按整卷计分 */
  graded?: boolean;
  /** 漫游：不计题量、随时交卷，满分按已答算 */
  roam?: boolean;
  /** 混进来的知识点卡（不判分，只占一个题号位置） */
  cardIds?: number[];
  /** 每隔多少道题插一张卡，默认 5 */
  cardEvery?: number;
  include?: { lucky?: boolean; dontKnow?: boolean; unanswered?: boolean };
}

const MAX_SEGMENT_MS = 30_000;
const STALE_MS = 60_000;

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function rawSession(db: DB, id: number) {
  // 别人的练习 id 一律当不存在
  const row = db.prepare('SELECT * FROM practice_sessions WHERE id = ? AND user_id = ?').get(id, uid()) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw notFound('练习记录不存在');
  return row;
}

function logEvent(
  db: DB,
  sessionId: number,
  type: string,
  questionId: number | null = null,
  meta?: unknown,
): void {
  db.prepare('INSERT INTO practice_events (session_id, question_id, type, at, meta) VALUES (?, ?, ?, ?, ?)').run(
    sessionId,
    questionId,
    type,
    nowIso(),
    meta === undefined ? null : JSON.stringify(meta),
  );
}

/**
 * 结算有效时间。按服务器时间戳增量累计，单段最多 30 秒；
 * 客户端每 15 秒心跳，因此正常作答精度足够，而断线/休眠不会被整段计入。
 */
function tick(db: DB, sessionId: number, nextQuestionId?: number | null): void {
  const s = rawSession(db, sessionId);
  const now = Date.now();
  if (Number(s.running) === 1) {
    const last = Date.parse(String(s.last_tick_at ?? s.started_at));
    const delta = Math.max(0, Math.min(now - last, MAX_SEGMENT_MS));
    if (delta > 0) {
      const lastQ = s.last_question_id ? Number(s.last_question_id) : null;
      if (lastQ) {
        const q = db
          .prepare('SELECT submitted_at FROM practice_session_questions WHERE session_id = ? AND question_id = ?')
          .get(sessionId, lastQ) as { submitted_at: string | null } | undefined;
        if (q) {
          const column = q.submitted_at ? 'analysis_ms' : 'answer_ms';
          db.prepare(
            `UPDATE practice_session_questions SET ${column} = ${column} + ? WHERE session_id = ? AND question_id = ?`,
          ).run(delta, sessionId, lastQ);
        }
      }
      db.prepare('UPDATE practice_sessions SET elapsed_ms = elapsed_ms + ?, last_tick_at = ? WHERE id = ?').run(
        delta,
        new Date(now).toISOString(),
        sessionId,
      );
    } else {
      db.prepare('UPDATE practice_sessions SET last_tick_at = ? WHERE id = ?').run(
        new Date(now).toISOString(),
        sessionId,
      );
    }
  } else {
    db.prepare('UPDATE practice_sessions SET last_tick_at = ? WHERE id = ?').run(
      new Date(now).toISOString(),
      sessionId,
    );
  }
  if (nextQuestionId !== undefined) {
    db.prepare('UPDATE practice_sessions SET last_question_id = ? WHERE id = ?').run(nextQuestionId, sessionId);
  }
}

/** 页面异常关闭后回到应用：超过 60 秒没有心跳则自动暂停，不把整段时间计入。 */
function settleStale(db: DB, sessionId: number): void {
  const s = rawSession(db, sessionId);
  if (Number(s.running) !== 1 || s.status !== 'in_progress') return;
  const last = Date.parse(String(s.last_tick_at ?? s.started_at));
  if (Date.now() - last > STALE_MS) {
    tick(db, sessionId, null);
    db.prepare('UPDATE practice_sessions SET running = 0, last_question_id = NULL WHERE id = ?').run(sessionId);
    logEvent(db, sessionId, 'auto_pause', null, { reason: '超过 60 秒未收到心跳' });
  }
}

function nextSequence(db: DB, scope: string): number {
  const row = db
    .prepare('SELECT COALESCE(MAX(sequence_number), 0) + 1 AS n FROM practice_sessions WHERE sequence_scope = ?')
    .get(scope) as { n: number };
  return row.n;
}

function optionIdsInOrder(snapshot: QuestionSnapshot, random: boolean): number[] {
  const ids = snapshot.options.slice().sort((a, b) => a.sortOrder - b.sortOrder).map((o) => o.id);
  return random && snapshot.allowOptionShuffle ? shuffle(ids) : ids;
}

function assertOptionSelection(db: DB, pq: { option_order: string; type: string }, answer: unknown): number[] {
  if (!Array.isArray(answer)) throw badRequest('答案格式无效');
  const allowed = new Set(parseJson<number[]>(pq.option_order, []));
  const unique = Array.from(new Set(answer.map((v) => Number(v))));
  if (unique.length !== answer.length) throw badRequest('答案包含重复选项');
  if (unique.some((id) => !allowed.has(id))) throw badRequest('答案包含不属于本题的选项');
  if (pq.type === 'single' && unique.length > 1) throw badRequest('单选题只能选择一个选项');
  return unique;
}

/** 旧快照没有 blank 字段时按 0/[] 处理，仍然走原来的选择题逻辑。 */
function blankSpec(snapshot: QuestionSnapshot): { count: number; answers: string[] } {
  const raw = snapshot as Partial<QuestionSnapshot>;
  const count = Number(raw.blankCount ?? 0);
  const answers = Array.isArray(raw.blankAnswer) ? raw.blankAnswer.map((item) => String(item)) : [];
  return { count: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0, answers };
}

function assertBlankAnswer(snapshot: QuestionSnapshot, answer: unknown): string[] {
  const { count } = blankSpec(snapshot);
  if (!Array.isArray(answer)) throw badRequest('填空题答案必须是字符串数组');
  if (answer.length !== count) throw badRequest(`填空题需要填写 ${count} 个答案`);
  if (answer.some((item) => typeof item !== 'string')) throw badRequest('填空题答案必须是字符串数组');
  return answer as string[];
}

function loadSnapshot(db: DB, versionId: unknown): QuestionSnapshot {
  const version = db.prepare('SELECT snapshot FROM question_versions WHERE id = ?').get(versionId) as
    | { snapshot: string }
    | undefined;
  if (!version) throw badRequest('题目缺少版本快照，请在题库中重新保存该题');
  return parseJson<QuestionSnapshot>(version.snapshot, {} as QuestionSnapshot);
}

interface LoadedQuestion {
  id: number;
  paper_id: number;
  paper_name: string;
  collection_id: number;
  number: number;
  type: 'single' | 'multi';
  snapshot: QuestionSnapshot;
  versionId: number;
}

function loadQuestion(db: DB, questionId: number): LoadedQuestion {
  const q = db
    .prepare(
      `SELECT q.id, q.paper_id, q.number, q.type, p.full_name AS paper_name, p.collection_id
       FROM questions q JOIN papers p ON p.id=q.paper_id WHERE q.id = ?`,
    )
    .get(questionId) as Record<string, unknown> | undefined;
  if (!q) throw notFound('题目不存在');
  let version = db
    .prepare('SELECT id, snapshot FROM question_versions WHERE question_id = ? ORDER BY version DESC LIMIT 1')
    .get(questionId) as { id: number; snapshot: string } | undefined;
  if (!version) throw badRequest('题目缺少版本快照，请在题库中重新保存该题');
  return {
    id: q.id as number,
    paper_id: q.paper_id as number,
    paper_name: q.paper_name as string,
    collection_id: q.collection_id as number,
    number: q.number as number,
    type: q.type as 'single' | 'multi',
    snapshot: parseJson<QuestionSnapshot>(version.snapshot, {} as QuestionSnapshot),
    versionId: version.id,
  };
}

export function createSession(db: DB, input: CreateSessionInput) {
  if (!['per_question', 'whole_paper'].includes(input.feedback)) throw badRequest('反馈方式无效');
  let duration =
    input.durationMinutes === undefined
      ? undefined
      : input.durationMinutes === null
        ? null
        : Math.round(Number(input.durationMinutes));
  if (duration !== undefined && duration !== null && (duration < 1 || duration > 600)) {
    throw badRequest('计时时长需在 1–600 分钟之间');
  }

  let paper: Record<string, unknown> | null = null;
  let collectionId: number | null = input.collectionId ?? null;
  let questionIds: number[] = [];
  let kind = input.kind;
  let scope = 'whole';
  let title = '';
  let sequenceScope = '';
  let isGraded = 0;
  let sessionPaperId: number | null = input.paperId ?? null;
  let questionType = input.questionType ?? 'all';

  if (kind === 'full') {
    if (!input.paperId) throw badRequest('整卷练习需要指定试卷');
    paper = getPaper(db, input.paperId);
    if (questionType !== 'all') throw badRequest('只练单选或多选属于专项练习，请选择专项练习');
    const all = db
      .prepare('SELECT id FROM questions WHERE paper_id = ? ORDER BY number')
      .all(input.paperId) as { id: number }[];
    if (all.length === 0) throw badRequest('该试卷还没有题目');
    questionIds = all.map((q) => q.id);
    title = String(paper.full_name);
    sequenceScope = `paper:${input.paperId}:full`;
    isGraded = 1;
    collectionId = paper.collection_id as number;
    scope = 'whole';
  } else if (kind === 'mistakes') {
    let source: Record<string, unknown> | undefined;
    if (input.scopeRef?.sourceSessionId) {
      source = rawSession(db, input.scopeRef.sourceSessionId);
      if (!source.paper_id && !source.collection_id) throw badRequest('来源练习没有可用的试卷信息');
      sessionPaperId = (source.paper_id as number | null) ?? null;
      collectionId = (source.collection_id as number | null) ?? collectionId;
    }
    if (sessionPaperId) {
      paper = getPaper(db, sessionPaperId);
      collectionId = paper.collection_id as number;
    }
    if (!sessionPaperId && !collectionId) throw badRequest('错题练习需要指定试卷或题集');
    if (collectionId && !paper) {
      const col = db.prepare('SELECT id, name FROM collections WHERE id = ?').get(collectionId) as
        | { id: number; name: string }
        | undefined;
      if (!col) throw notFound('题集不存在');
    }
    const mistakeFilter = {
      paperId: sessionPaperId ?? undefined,
      collectionId: sessionPaperId ? undefined : (collectionId ?? undefined),
      sessionId: input.scopeRef?.sourceSessionId,
      questionType: questionType as 'single' | 'multi' | 'all',
      includeLucky: input.include?.lucky ?? false,
      includeDontKnow: input.include?.dontKnow ?? false,
      includeUnanswered: input.include?.unanswered ?? false,
    };
    questionIds = selectMistakeQuestionIds(db, mistakeFilter);
    if (questionIds.length === 0) throw badRequest('当前筛选范围内没有错题');
    const baseTitle = paper
      ? String(paper.full_name)
      : String(
          (
            db.prepare('SELECT name FROM collections WHERE id = ?').get(collectionId) as { name: string }
          ).name,
        );
    title = `${baseTitle} · ${input.scopeRef?.sourceSessionId ? '本次错题' : '错题练习'}`;
    sequenceScope = sessionPaperId
      ? `paper:${sessionPaperId}:mistakes`
      : `collection:${collectionId}:mistakes`;
    scope = input.scopeRef?.sourceSessionId ? 'session_mistakes' : sessionPaperId ? 'paper_mistakes' : 'collection_mistakes';
    isGraded = 0;
  } else {
    const requested = Array.from(new Set(input.questionIds ?? []));
    if (requested.length === 0) throw badRequest('请先选择要练习的题目');
    const placeholders = requested.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT q.id, q.type, p.id AS paper_id, p.full_name AS paper_name, p.collection_id, c.name AS collection_name
         FROM questions q JOIN papers p ON p.id = q.paper_id JOIN collections c ON c.id = p.collection_id
         WHERE q.id IN (${placeholders})`,
      )
      .all(...requested) as {
      id: number;
      type: string;
      paper_id: number;
      paper_name: string;
      collection_id: number;
      collection_name: string;
    }[];
    if (rows.length !== requested.length) throw badRequest('所选题目中有不存在的题');
    const rowMap = new Map(rows.map((row) => [row.id, row]));
    questionIds = requested;
    if (input.paperId) {
      // 单套卷内组卷：保持原来的校验口径
      paper = getPaper(db, input.paperId);
      for (const id of requested) {
        const row = rowMap.get(id)!;
        if (row.paper_id !== input.paperId) throw badRequest('所选题目不属于该试卷');
        if (questionType !== 'all' && row.type !== questionType) throw badRequest('所选题目与题型筛选不符');
      }
      collectionId = paper.collection_id as number;
      title = `${paper.full_name} · 专项练习`;
      sequenceScope = `paper:${input.paperId}:custom`;
    } else if (collectionId) {
      // 整个题集内组卷
      const collectionName = rows[0].collection_name;
      for (const row of rows) {
        if (row.collection_id !== collectionId) throw badRequest('所选题目不属于该题集');
        if (questionType !== 'all' && row.type !== questionType) throw badRequest('所选题目与题型筛选不符');
      }
      title = `${collectionName} · ${input.scopeRef?.label ?? '专项练习'}`;
      sequenceScope = `collection:${collectionId}:custom`;
    } else {
      // 跨题集：漫游从整个题库/多套卷抽题，题目不属于同一张卷
      title = input.scopeRef?.label ?? '专项练习';
      sequenceScope = 'mixed:custom';
    }
    isGraded = input.graded ? 1 : 0;
    scope = input.roam ? 'roam' : 'custom';
  }

  if (duration === undefined) {
    const fallback = paper ? Number(paper.default_duration_minutes) : 40;
    duration = Number.isFinite(fallback) && fallback > 0 ? fallback : 40;
  }

  const loaded = questionIds.map((id) => loadQuestion(db, id));
  const ordered = input.questionOrder === 'random' ? shuffle(loaded) : loaded;
  const at = nowIso();

  return db.transaction(() => {
    // 编号按人递增：scope 前缀用户，全局 UNIQUE(sequence_scope, sequence_number) 天然按人分
    const userScope = `u${uid()}:${sequenceScope}`;
    const sequence = nextSequence(db, userScope);
    const maxScore = isGraded
      ? loaded.reduce((sum, q) => sum + Number(q.snapshot.score ?? 0), 0)
      : null;
    const info = db
      .prepare(
        `INSERT INTO practice_sessions
        (user_id, paper_id, collection_id, kind, title, sequence_scope, sequence_number, feedback, question_order,
         option_order, question_type, scope, scope_ref, duration_minutes, status, is_graded, max_score, last_position,
         elapsed_ms, last_tick_at, running, started_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_progress', ?, ?, 1, 0, ?, 1, ?, ?)`,
      )
      .run(
        uid(),
        sessionPaperId,
        collectionId,
        kind,
        title,
        userScope,
        sequence,
        input.feedback,
        input.questionOrder,
        input.optionOrder,
        questionType,
        scope,
        input.scopeRef ? JSON.stringify(input.scopeRef) : null,
        duration,
        isGraded,
        maxScore,
        at,
        at,
        at,
      );
    const sessionId = Number(info.lastInsertRowid);

    // 题目和知识点卡混排：每 cardEvery 道题后面插一张卡，卡不判分，只占一个「第几道」的位置
    const cardIds = Array.from(new Set(input.cardIds ?? []));
    const every = Math.max(1, Math.round(input.cardEvery ?? 5));
    const slots: ({ kind: 'question'; question: (typeof ordered)[number] } | { kind: 'card'; cardId: number })[] = [];
    let cardCursor = 0;
    ordered.forEach((question, index) => {
      slots.push({ kind: 'question', question });
      if (cardIds.length > 0 && (index + 1) % every === 0 && cardCursor < cardIds.length) {
        slots.push({ kind: 'card', cardId: cardIds[cardCursor++] });
      }
    });
    while (cardCursor < cardIds.length) slots.push({ kind: 'card', cardId: cardIds[cardCursor++] });

    slots.forEach((slot, index) => {
      if (slot.kind === 'card') {
        db.prepare(
          'INSERT OR IGNORE INTO practice_session_cards (session_id, card_id, position) VALUES (?, ?, ?)',
        ).run(sessionId, slot.cardId, index + 1);
        return;
      }
      const q = slot.question;
      db.prepare(
        `INSERT INTO practice_session_questions
          (session_id, question_id, question_version_id, source_paper_id, source_paper_name, position,
           original_number, type, score, option_order, answer_ms, analysis_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
      ).run(
        sessionId,
        q.id,
        q.versionId,
        q.paper_id,
        q.paper_name,
        index + 1,
        q.number,
        q.type,
        q.snapshot.score,
        JSON.stringify(optionIdsInOrder(q.snapshot, input.optionOrder === 'random')),
      );
    });
    logEvent(db, sessionId, 'create', null, {
      kind,
      feedback: input.feedback,
      questionOrder: input.questionOrder,
      optionOrder: input.optionOrder,
    });
    return { id: sessionId, sequenceNumber: sequence };
  })();
}

export interface RoamFilter {
  /** 只看错过的题；minWrong 是错误次数下限（1/2/3…） */
  wrongOnly?: boolean;
  minWrong?: number;
  /** 只看没练过的题 */
  unseenOnly?: boolean;
  /** 按最近一次自评筛 */
  selfLevels?: ('understand' | 'lucky' | 'dont_know')[];
  collectionIds?: number[];
  paperIds?: number[];
  questionType?: 'all' | 'single' | 'multi';
  /** 题型多选：single 排除填空（填空在库里也是 single），blank 只取填空 */
  questionTypes?: ('single' | 'multi' | 'blank')[];
  favorite?: boolean;
  search?: string;
  /** 平衡作答：作答次数少的先来（会关掉随机题序） */
  balanced?: boolean;
  /** 混入知识点卡（不判分） */
  cards?: boolean;
  /** 每多少道题插一张卡，默认 5 */
  cardEvery?: number;
  /** 卡的范围：卡型（qa/cloze/compare/trap）与来源题集 */
  cardTypes?: string[];
  cardCollectionIds?: number[];
  /** 这一组抽多少题，默认 33 */
  maxQuestions?: number;
  /** 整卷评分（交卷才看解析）或逐题反馈（答完立即看答案） */
  feedback?: 'whole_paper' | 'per_question';
  /**
   * 加权规则：命中的题被抽中的概率乘以 factor（可以叠加，连乘）。
   * 只影响抽样概率，不改变题库范围。
   */
  weights?: RoamWeight[];
}

/** 一条加权规则：某个范围命中时把权重乘以 factor */
export interface RoamWeight {
  kind: 'wrong' | 'self' | 'unseen' | 'favorite' | 'type' | 'collection' | 'paper';
  /** 命中时的权重乘数；1 等于不加权 */
  factor: number;
  minWrong?: number;
  level?: 'understand' | 'lucky' | 'dont_know';
  type?: 'single' | 'multi' | 'blank';
  ids?: number[];
}

export interface RoamSessionInput {
  filter?: RoamFilter;
  durationMinutes?: number | null;
  questionOrder?: 'original' | 'random';
  optionOrder?: 'original' | 'random';
}

const SELF_LABELS: Record<string, string> = { understand: '掌握', lucky: '侥幸', dont_know: '不会' };

function roamCondition(filter: RoamFilter): { sql: string; params: unknown[]; label: string; orderBy: string } {
  const cond: string[] = [];
  const params: unknown[] = [];
  const parts: string[] = [];

  const minWrong = filter.minWrong && filter.minWrong > 0 ? filter.minWrong : filter.wrongOnly ? 1 : 0;
  if (minWrong > 0) {
    cond.push('COALESCE(att.wrong, 0) >= ?');
    params.push(minWrong);
    parts.push(minWrong > 1 ? `错 ≥${minWrong} 次` : '错题');
  }
  if (filter.unseenOnly) {
    cond.push('COALESCE(att.attempts, 0) = 0');
    parts.push('未练过');
  }
  if (filter.selfLevels?.length) {
    cond.push(`qm.level IN (${filter.selfLevels.map(() => '?').join(', ')})`);
    params.push(...filter.selfLevels);
    parts.push(filter.selfLevels.map((level) => SELF_LABELS[level] ?? level).join('/'));
  }
  if (filter.collectionIds?.length) {
    cond.push(`p.collection_id IN (${filter.collectionIds.map(() => '?').join(', ')})`);
    params.push(...filter.collectionIds);
  }
  if (filter.paperIds?.length) {
    cond.push(`q.paper_id IN (${filter.paperIds.map(() => '?').join(', ')})`);
    params.push(...filter.paperIds);
  }
  const types = new Set(filter.questionTypes ?? []);
  if (types.size === 0 && filter.questionType && filter.questionType !== 'all') types.add(filter.questionType);
  if (types.size > 0) {
    const branches: string[] = [];
    if (types.has('single')) branches.push("(q.type = 'single' AND q.blank_count = 0)");
    if (types.has('multi')) branches.push("q.type = 'multi'");
    if (types.has('blank')) branches.push('q.blank_count > 0');
    if (branches.length > 0) {
      cond.push(`(${branches.join(' OR ')})`);
      parts.push(
        [...types]
          .map((type) => (type === 'single' ? '单选' : type === 'multi' ? '多选' : '填空'))
          .join('/'),
      );
    }
  }
  if (filter.favorite) {
    cond.push(`EXISTS (SELECT 1 FROM question_favorites f WHERE f.user_id = ${uid()} AND f.question_id = q.id)`);
    parts.push('收藏');
  }
  if (filter.search?.trim()) {
    cond.push('q.stem LIKE ?');
    params.push(`%${filter.search.trim()}%`);
    parts.push(`搜索「${filter.search.trim()}」`);
  }

  const orderBy = filter.balanced ? 'ORDER BY COALESCE(att.attempts, 0) ASC, COALESCE(att.wrong, 0) DESC, q.id' : '';
  const sql = `SELECT q.id
     FROM questions q
     JOIN papers p ON p.id = q.paper_id
     LEFT JOIN (
       SELECT question_id,
         COUNT(*) AS attempts,
         SUM(CASE WHEN result = 'wrong' THEN 1 ELSE 0 END) AS wrong
       FROM question_attempts WHERE user_id = ${uid()} GROUP BY question_id
     ) att ON att.question_id = q.id
     LEFT JOIN question_marks qm ON qm.user_id = ${uid()} AND qm.question_id = q.id
     WHERE ${cond.length ? cond.join(' AND ') : '1 = 1'}`;

  const labels = parts.length ? parts.join(' · ') : '全部题库';
  return { sql, params, label: filter.balanced ? `平衡作答 · ${labels}` : labels, orderBy };
}

/**
 * 漫游取卡的条件：卡可以直接挂在题集上（cards.collection_id），
 * 也可以由题集里的题反查出来（card_questions / card_knowledge）。
 * 给了卡片「来源题集」就按题集走，没给就取跟当前题库关联的卡。
 */
function roamCardCond(filter: RoamFilter, poolSql: string, poolParams: unknown[]) {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (filter.cardTypes?.length) {
    cond.push(`c.type IN (${filter.cardTypes.map(() => '?').join(', ')})`);
    params.push(...filter.cardTypes);
  }
  const collectionIds = filter.cardCollectionIds ?? [];
  if (collectionIds.length) {
    const ph = collectionIds.map(() => '?').join(', ');
    cond.push(
      `(c.collection_id IN (${ph})
        OR EXISTS (SELECT 1 FROM card_questions cq JOIN questions q ON q.id = cq.question_id
          JOIN papers p ON p.id = q.paper_id WHERE cq.card_id = c.id AND p.collection_id IN (${ph}))
        OR EXISTS (SELECT 1 FROM card_knowledge ck JOIN question_knowledge qk ON qk.knowledge_point_id = ck.knowledge_point_id
          JOIN questions q ON q.id = qk.question_id JOIN papers p ON p.id = q.paper_id
          WHERE ck.card_id = c.id AND p.collection_id IN (${ph})))`,
    );
    params.push(...collectionIds, ...collectionIds, ...collectionIds);
  } else {
    cond.push(`EXISTS (SELECT 1 FROM card_questions cq WHERE cq.card_id = c.id AND cq.question_id IN (${poolSql}))`);
    params.push(...poolParams);
  }
  return { cond, params };
}

/** 筛选条件命中多少题、能带出多少张知识点卡（给漫游页实时显示用，不建卷） */
export function countRoamPool(db: DB, filter: RoamFilter = {}): { total: number; cards: number } {
  const { sql, params } = roamCondition(filter);
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM (${sql})`).get(...params) as { n: number }).n;
  if (!filter.cards) return { total, cards: 0 };
  const every = Math.max(1, Math.round(filter.cardEvery ?? 5));
  const { cond, params: cardParams } = roamCardCond(filter, sql, params);
  const cards = (
    db.prepare(`SELECT COUNT(*) AS n FROM cards c WHERE ${cond.join(' AND ')}`).get(...cardParams) as { n: number }
  ).n;
  return { total, cards: Math.min(cards, Math.max(Math.floor(total / every), total > 0 ? 1 : 0)) };
}

/**
 * 漫游：把筛选条件命中的所有题当成一条长卷，默认打乱题序、随时交卷。
 * 条件可叠加（错题次数 / 未练过 / 自评 / 题集多选 / 套卷多选 / 题型 / 收藏 / 关键词），
 * 前端一次只向服务端要 33 题，不会一次卸下几百道题。
 */
/** 从条件命中的题里挑出关联的知识点卡（可按卡型、题集收窄） */
function roamCards(db: DB, poolSql: string, poolParams: unknown[], filter: RoamFilter, limit: number, excludeSessionId?: number) {
  const { cond, params } = roamCardCond(filter, poolSql, poolParams);
  if (excludeSessionId) {
    cond.push('c.id NOT IN (SELECT card_id FROM practice_session_cards WHERE session_id = ?)');
    params.push(excludeSessionId);
  }
  // 漫游里混进来的卡也走背诵的成熟度排期：到期的先来（到期日早的优先、同日收藏靠前），
  // 其余随机——否则档位在漫游里等于没生效。
  const nowIso = new Date().toISOString();
  params.push(nowIso, limit);
  return (
    db
      .prepare(
        `SELECT c.id FROM cards c
         LEFT JOIN card_progress p ON p.user_id = ${uid()} AND p.card_id = c.id
         WHERE ${cond.join(' AND ')}
         ORDER BY CASE WHEN p.due_at IS NOT NULL AND p.due_at <= ? THEN 0 ELSE 1 END,
           COALESCE(p.due_day, '9999-12-31') ASC,
           CASE WHEN EXISTS (SELECT 1 FROM card_favorites f WHERE f.user_id = ${uid()} AND f.card_id = c.id) THEN 0 ELSE 1 END ASC,
           RANDOM()
         LIMIT ?`,
      )
      .all(...params) as { id: number }[]
  ).map((row) => row.id);
}

/** 当前题库里每道题的「加权判断依据」：错题次数 / 自评 / 收藏 / 所属题集套卷 / 题型 */
interface RoamPoolRow {
  id: number;
  wrong: number;
  attempts: number;
  level: string | null;
  favorite: number;
  paper_id: number;
  collection_id: number;
  type: string;
  blank_count: number;
}

function roamPoolRows(db: DB, poolSql: string, poolParams: unknown[]): RoamPoolRow[] {
  return db
    .prepare(
      `SELECT q.id, COALESCE(att.wrong, 0) AS wrong, COALESCE(att.attempts, 0) AS attempts, qm.level AS level,
         CASE WHEN EXISTS (SELECT 1 FROM question_favorites f WHERE f.user_id = ${uid()} AND f.question_id = q.id) THEN 1 ELSE 0 END AS favorite,
         q.paper_id AS paper_id, p.collection_id AS collection_id,
         q.type AS type, q.blank_count AS blank_count
       FROM questions q
       JOIN papers p ON p.id = q.paper_id
       LEFT JOIN (
         SELECT question_id, COUNT(*) AS attempts,
           SUM(CASE WHEN result = 'wrong' THEN 1 ELSE 0 END) AS wrong
         FROM question_attempts WHERE user_id = ${uid()} GROUP BY question_id
       ) att ON att.question_id = q.id
       LEFT JOIN question_marks qm ON qm.user_id = ${uid()} AND qm.question_id = q.id
       WHERE q.id IN (${poolSql})`,
    )
    .all(...poolParams) as RoamPoolRow[];
}

/** 一条加权规则是否命中这道题 */
function roamWeightHit(row: RoamPoolRow, rule: RoamWeight): boolean {
  switch (rule.kind) {
    case 'wrong':
      return row.wrong >= Math.max(1, Math.round(rule.minWrong ?? 1));
    case 'self':
      return !!rule.level && row.level === rule.level;
    case 'unseen':
      return row.attempts === 0;
    case 'favorite':
      return Number(row.favorite) === 1;
    case 'type':
      if (rule.type === 'blank') return row.blank_count > 0;
      if (rule.type === 'multi') return row.type === 'multi';
      if (rule.type === 'single') return row.type === 'single' && row.blank_count === 0;
      return false;
    case 'collection':
      return (rule.ids ?? []).includes(row.collection_id);
    case 'paper':
      return (rule.ids ?? []).includes(row.paper_id);
    default:
      return false;
  }
}

/** 只留下真正会改变概率的规则（倍数 1 等同于没加） */
function activeWeights(filter: RoamFilter): RoamWeight[] {
  return (filter.weights ?? []).filter((rule) => Number.isFinite(rule.factor) && rule.factor > 0 && rule.factor !== 1);
}

/** 每题权重 = 命中规则的倍数连乘；没命中任何规则就是 1 */
function scoredRows(rows: RoamPoolRow[], weights: RoamWeight[], exclude?: Set<number>) {
  return rows
    .filter((row) => !exclude?.has(row.id))
    .map((row) => ({
      id: row.id,
      weight: weights.reduce((weight, rule) => (roamWeightHit(row, rule) ? weight * rule.factor : weight), 1),
    }));
}

/**
 * 从命中的题库里抽一组题：
 * - 没加权重：原来的口径（平衡作答按作答次数升序，否则纯随机）；
 * - 加了权重：先算每题权重（命中多条规则就连乘），再做加权随机抽样。
 * 加权时忽略「平衡作答」的顺序，避免两套排序打架。
 */
function pickRoamIds(
  db: DB,
  poolSql: string,
  poolParams: unknown[],
  filter: RoamFilter,
  count: number,
  orderBy: string,
  exclude?: Set<number>,
): number[] {
  const weights = activeWeights(filter);
  if (weights.length === 0) {
    const rows = db.prepare(`${poolSql} ${filter.balanced ? orderBy : 'ORDER BY RANDOM()'}`).all(...poolParams) as {
      id: number;
    }[];
    const free = exclude?.size ? rows.filter((row) => !exclude.has(row.id)) : rows;
    return free.slice(0, Math.max(1, Math.round(count))).map((row) => row.id);
  }
  return sampleByWeight(
    scoredRows(roamPoolRows(db, poolSql, poolParams), weights, exclude),
    Math.max(1, Math.round(count)),
  );
}

/** 一条加权规则的实际效果：命中多少题，每组能出几道（对比不加权时的期望） */
export interface RoamWeightStat {
  /** 规则命中的题数 */
  hit: number;
  /** 按现在的倍数，一组里预计出几道这类题 */
  expected: number;
  /** 不加权时一组里预计出几道（用来对比「到底有没有变」） */
  baseline: number;
}

export interface RoamWeightPreview {
  pool: number;
  /** 这一组实际会抽多少题（池子不够时就是池子大小） */
  draw: number;
  groupSize: number;
  rules: RoamWeightStat[];
  /** 命中任意一条规则的题：题数与每组期望 */
  boosted: { hit: number; expected: number; baseline: number };
}

/**
 * 加权到底改变了多少出题概率——把物理解释算给前端看。
 *
 * 加权是「相对」的：如果一条规则命中了大半个题库（比如未练过），
 * 或者一道题都没命中（比如题库里根本没有自评「不会」的题），
 * 倍数再大也看不出区别。这里直接把命中数与每组期望算出去，前端好提示。
 */
export function previewRoamWeights(db: DB, filter: RoamFilter = {}): RoamWeightPreview {
  const { sql, params } = roamCondition(filter);
  const rows = roamPoolRows(db, sql, params);
  const weights = activeWeights(filter);
  const scored = scoredRows(rows, weights);
  const groupSize = Math.max(1, Math.round(filter.maxQuestions ?? 33));
  const k = Math.min(groupSize, scored.length);
  const totalWeight = scored.reduce((sum, row) => sum + row.weight, 0);

  const stat = (hitIds: Set<number>): RoamWeightStat => {
    const hit = hitIds.size;
    // 期望 = 抽 k 张时，这 k 张里落在这批题上的张数（按权重占比算）；
    // 不放回抽样下再多也只能把这批题抽完，所以封顶在命中题数
    const weightSum = scored.reduce((sum, row) => (hitIds.has(row.id) ? sum + row.weight : sum), 0);
    const weighted = totalWeight > 0 ? (k * weightSum) / totalWeight : 0;
    return {
      hit,
      expected: Math.min(weighted, hit),
      baseline: scored.length > 0 ? (k * hit) / scored.length : 0,
    };
  };

  const rules = weights.map((rule) =>
    stat(new Set(rows.filter((row) => roamWeightHit(row, rule)).map((row) => row.id))),
  );
  const boostedIds = new Set(scored.filter((row) => row.weight > 1).map((row) => row.id));

  return { pool: scored.length, draw: k, groupSize, rules, boosted: stat(boostedIds) };
}

export function createRoamSession(db: DB, input: RoamSessionInput) {
  const filter = input.filter ?? {};
  const { sql, params, label, orderBy } = roamCondition(filter);
  // 一次一组：默认只抽 33 题，做完可以「继续」再抽 33 题
  const groupSize = Math.max(1, Math.round(filter.maxQuestions ?? 33));
  const questionIds = pickRoamIds(db, sql, params, filter, groupSize, orderBy);
  if (questionIds.length === 0) throw badRequest('当前筛选条件没有题目');
  const cardEvery = filter.cards ? Math.max(1, Math.round(filter.cardEvery ?? 5)) : 0;
  const cardIds =
    cardEvery > 0
      ? roamCards(db, sql, params, filter, Math.min(Math.max(Math.floor(questionIds.length / cardEvery), 1), 100))
      : [];

  const nameParts: string[] = [];
  if (filter.collectionIds?.length) {
    const names = db
      .prepare(`SELECT name FROM collections WHERE id IN (${filter.collectionIds.map(() => '?').join(', ')}) ORDER BY sort_order, id`)
      .all(...filter.collectionIds) as { name: string }[];
    if (names.length) nameParts.push(names.map((row) => row.name).join('、'));
  }
  if (filter.paperIds?.length) {
    const names = db
      .prepare(`SELECT full_name FROM papers WHERE id IN (${filter.paperIds.map(() => '?').join(', ')}) ORDER BY year, sequence`)
      .all(...filter.paperIds) as { full_name: string }[];
    if (names.length) nameParts.push(names.map((row) => row.full_name).join('、'));
  }
  const suffix = [nameParts.join(' / '), label === '全部题库' && nameParts.length > 0 ? null : label]
    .filter(Boolean)
    .join(' · ');
  const rawTitle = `漫游 · ${suffix || '全部题库'}`;
  const title = rawTitle.length > 22 ? `${rawTitle.slice(0, 21)}…` : rawTitle;

  return createSession(db, {
    kind: 'custom',
    // 题集名已经写进 title，这里不再传 collectionId（否则标题会重复一遍题集名）
    feedback: filter.feedback === 'per_question' ? 'per_question' : 'whole_paper',
    // 平衡作答要看「少的先来」，这时不再打乱题序
    questionOrder: filter.balanced ? 'original' : (input.questionOrder ?? 'random'),
    optionOrder: input.optionOrder ?? 'original',
    durationMinutes: input.durationMinutes,
    questionIds,
    cardIds,
    cardEvery,
    graded: true,
    roam: true,
    scopeRef: { label: title, roamFilter: filter },
  });
}

/** 继续再来一组：按建卷时存下的条件再抽一批，追加到同一份卷子里 */
export function appendRoamQuestions(db: DB, sessionId: number, count = 33) {
  const session = rawSession(db, sessionId);
  if (session.scope !== 'roam') throw badRequest('只有漫游可以继续追加');
  if (session.status !== 'in_progress') throw badRequest('练习已结束，无法继续');
  const scopeRef = parseJson<{ roamFilter?: RoamFilter }>(session.scope_ref as string, {});
  const filter = scopeRef.roamFilter ?? {};
  const { sql, params, orderBy } = roamCondition(filter);
  const existing = new Set(
    (db.prepare('SELECT question_id FROM practice_session_questions WHERE session_id = ?').all(sessionId) as {
      question_id: number;
    }[]).map((row) => row.question_id),
  );
  const picked = pickRoamIds(db, sql, params, filter, count, orderBy, existing).map((id) => ({ id }));
  if (picked.length === 0) throw badRequest('符合条件的题已经全部刷完了');

  const cardEvery = filter.cards ? Math.max(1, Math.round(filter.cardEvery ?? 5)) : 0;
  const cardIds =
    cardEvery > 0
      ? roamCards(db, sql, params, filter, Math.min(Math.max(Math.floor(picked.length / cardEvery), 1), 100), sessionId)
      : [];

  const maxPos = (table: string) =>
    (db.prepare(`SELECT COALESCE(MAX(position), 0) AS n FROM ${table} WHERE session_id = ?`).get(sessionId) as {
      n: number;
    }).n;
  const base = Math.max(maxPos('practice_session_questions'), maxPos('practice_session_cards'));

  const insertedQuestionIds: number[] = [];
  db.transaction(() => {
    const slots: ({ kind: 'question'; id: number } | { kind: 'card'; cardId: number })[] = [];
    let cardCursor = 0;
    picked.forEach((row, index) => {
      slots.push({ kind: 'question', id: row.id });
      if ((index + 1) % cardEvery === 0 && cardCursor < cardIds.length) {
        slots.push({ kind: 'card', cardId: cardIds[cardCursor++] });
      }
    });
    while (cardCursor < cardIds.length) slots.push({ kind: 'card', cardId: cardIds[cardCursor++] });

    slots.forEach((slot, index) => {
      const position = base + index + 1;
      if (slot.kind === 'card') {
        db.prepare('INSERT OR IGNORE INTO practice_session_cards (session_id, card_id, position) VALUES (?, ?, ?)').run(
          sessionId,
          slot.cardId,
          position,
        );
        return;
      }
      const q = loadQuestion(db, slot.id);
      db.prepare(
        `INSERT INTO practice_session_questions
          (session_id, question_id, question_version_id, source_paper_id, source_paper_name, position,
           original_number, type, score, option_order, answer_ms, analysis_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
      ).run(
        sessionId,
        q.id,
        q.versionId,
        q.paper_id,
        q.paper_name,
        position,
        q.number,
        q.type,
        q.snapshot.score,
        JSON.stringify(optionIdsInOrder(q.snapshot, session.option_order === 'random')),
      );
      insertedQuestionIds.push(q.id);
    });

    if (Number(session.is_graded)) {
      const max = (
        db.prepare('SELECT COALESCE(SUM(score), 0) AS n FROM practice_session_questions WHERE session_id = ?').get(
          sessionId,
        ) as { n: number }
      ).n;
      db.prepare('UPDATE practice_sessions SET max_score = ?, version = version + 1 WHERE id = ?').run(max, sessionId);
    }
    logEvent(db, sessionId, 'append', null, { questions: insertedQuestionIds.length, cards: cardIds.length });
  })();

  return { added: insertedQuestionIds.length, cards: cardIds.length };
}

/** 漫游里混进来的知识点卡：只读、不判分、不写复习进度 */
function cardPracticeView(db: DB, pc: Record<string, unknown>, position: number) {
  const row = db
    .prepare(
      `SELECT c.id, c.type, c.title, c.front, c.back, c.cloze_text, c.compare, c.trap,
        CASE WHEN EXISTS (SELECT 1 FROM card_favorites f WHERE f.user_id = ${uid()} AND f.card_id = c.id) THEN 1 ELSE 0 END AS favorite,
        (SELECT GROUP_CONCAT(k.name, '、') FROM card_knowledge ck JOIN knowledge_points k ON k.id = ck.knowledge_point_id WHERE ck.card_id = c.id) AS kp_names,
        (SELECT q.stem FROM card_questions cq JOIN questions q ON q.id = cq.question_id WHERE cq.card_id = c.id ORDER BY q.id LIMIT 1) AS source_stem
       FROM cards c WHERE c.id = ?`,
    )
    .get(pc.card_id as number) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    kind: 'card' as const,
    position,
    cardId: row.id as number,
    type: row.type as string,
    title: (row.title as string) ?? '',
    front: (row.front as string) ?? '',
    back: (row.back as string) ?? '',
    clozeText: (row.cloze_text as string) ?? '',
    compare: parseJson<unknown[]>(row.compare as string, []),
    trap: parseJson<Record<string, unknown> | null>(row.trap as string, null),
    kpNames: ((row.kp_names as string) ?? '').split('、').filter(Boolean),
    sourceStem: (row.source_stem as string) ?? '',
    favorite: Number(row.favorite) === 1,
    revealed: !!pc.revealed_at,
  };
}

function buildQuestionView(
  db: DB,
  session: Record<string, unknown>,
  pq: Record<string, unknown>,
  revealAll: boolean,
  annotationCache: Map<number, AnnotationView[]>,
): Record<string, unknown> {
  const snapshot = loadSnapshot(db, pq.question_version_id);
  const blank = blankSpec(snapshot);
  const isBlank = blank.count > 0;
  const optionIds = parseJson<number[]>(pq.option_order as string, []);
  const optionMap = new Map(snapshot.options.map((o) => [o.id, o]));
  const options = optionIds
    .map((id) => optionMap.get(id))
    .filter((o): o is NonNullable<typeof o> => !!o)
    .map((o) => ({ id: o.id, label: o.label, content: o.content }));
  const submitted = !!pq.submitted_at;
  const reveal = revealAll || submitted;
  const answer = isBlank
    ? parseJson<string[]>(pq.answer as string, [])
    : parseJson<number[]>(pq.answer as string, []);
  const draft = isBlank ? parseJson<string[]>(pq.draft as string, []) : parseJson<number[]>(pq.draft as string, []);
  const missed = parseJson<number[]>(pq.missed as string, []);
  const extra = parseJson<number[]>(pq.extra as string, []);
  const selfRows = reveal
    ? (db
        .prepare(
          'SELECT level, created_at FROM self_assessments WHERE session_question_id = ? ORDER BY id ASC',
        )
        .all(pq.id) as { level: string | null; created_at: string }[])
    : [];
  const currentSelf = selfRows.length ? selfRows[selfRows.length - 1].level : null;
  const favoriteRow = db
    .prepare('SELECT 1 AS favorite FROM question_favorites WHERE user_id = ? AND question_id = ?')
    .get(uid(), pq.question_id) as { favorite: number } | undefined;

  const base: Record<string, unknown> = {
    id: pq.id,
    questionId: pq.question_id,
    position: pq.position,
    originalNumber: pq.original_number,
    sourcePaperId: pq.source_paper_id,
    sourcePaperName: pq.source_paper_name,
    type: pq.type,
    score: pq.score,
    stem: snapshot.stem,
    imageUrl: snapshot.imageUrl,
    allowOptionShuffle: snapshot.allowOptionShuffle,
    options,
    optionOrder: session.option_order,
    blankCount: blank.count,
    submitted,
    submittedAt: pq.submitted_at,
    needsSelfGrade: isBlank && submitted && (pq.result ?? null) === null,
    draft,
    draftVersion: pq.draft_version,
    draftUpdatedAt: pq.draft_updated_at,
    answerMs: pq.answer_ms,
    analysisMs: pq.analysis_ms,
    enterCount: pq.enter_count,
    selfLevel: reveal ? currentSelf : null,
    selfHistory: reveal ? selfRows.map((r) => ({ level: r.level, at: r.created_at })) : [],
    canAssess: reveal,
    favorite: !!favoriteRow?.favorite,
  };

  if (!reveal) return base;

  const personal = db
    .prepare('SELECT content, version FROM question_personal_analysis WHERE user_id = ? AND question_id = ?')
    .get(uid(), pq.question_id) as { content: string; version: number } | undefined;
  const annotations = annotationCache.get(pq.question_id as number) ?? [];
  const kps = db
    .prepare(
      'SELECT k.id, k.name, k.category FROM knowledge_points k JOIN question_knowledge qk ON qk.knowledge_point_id = k.id WHERE qk.question_id = ? ORDER BY k.name',
    )
    .all(pq.question_id);
  const correctIds = snapshot.options.filter((o) => o.isCorrect).map((o) => o.id);
  const result = pq.result ?? null;
  const note = db.prepare('SELECT content FROM mistake_notes WHERE user_id = ? AND question_id = ?').get(
    uid(),
    pq.question_id,
  ) as
    | { content: string }
    | undefined;
  const optionAnalysis = db
    .prepare(
      `SELECT o.label, oa.selected, oa.content_judgement, oa.reason_code, oa.evidence, oa.minimal_fix, oa.scope_note
       FROM options o LEFT JOIN option_analysis oa ON oa.option_id = o.id
       WHERE o.question_id = ? ORDER BY o.sort_order`,
    )
    .all(pq.question_id) as Record<string, unknown>[];
  const guides = db
    .prepare("SELECT id, layer, content, version, status FROM question_guides WHERE question_id = ? AND layer IN ('assisted','personal')")
    .all(pq.question_id) as { id: number; layer: string; content: string; version: number; status: string }[];
  const source = db
    .prepare(
      `SELECT proofread_status, stem_status, options_status, answer_status, analysis_status, guide_status,
        processing_type, processing_subtypes, learn_mode, editorial_note, pdf_page_from, occluded, exam_year
       FROM question_source WHERE question_id = ?`,
    )
    .get(pq.question_id) as Record<string, unknown> | undefined;
  return {
    ...base,
    optionAnalysis,
    guides,
    source: source ?? null,
    mistakeNote: note?.content ?? '',
    result,
    reveal,
    correctOptionIds: correctIds,
    ...(isBlank ? { referenceAnswer: blank.answers } : {}),
    answer,
    missed,
    extra,
    awardedScore: result === 'correct' ? pq.score : 0,
    analysis: {
      default: { text: snapshot.defaultAnalysis, version: snapshot.defaultAnalysisVersion },
      personal: personal ? { text: personal.content, version: personal.version } : null,
    },
    annotations,
    knowledgePoints: kps,
    hasPersonalAnalysis: !!personal,
  };
}

function timerView(session: Record<string, unknown>, serverNow: string) {
  const elapsed = Number(session.elapsed_ms ?? 0);
  const duration = session.duration_minutes === null ? null : Number(session.duration_minutes);
  const limitMs = duration ? duration * 60_000 : null;
  return {
    elapsedMs: elapsed,
    running: Number(session.running) === 1,
    serverNow,
    startedAt: session.started_at,
    lastTickAt: session.last_tick_at,
    durationMinutes: duration,
    limitMs,
    overtimeMs: limitMs ? Math.max(0, elapsed - limitMs) : 0,
    status: session.status,
  };
}

export function getSessionView(db: DB, id: number, opts: { offset?: number; limit?: number } = {}) {
  settleStale(db, id);
  const session = rawSession(db, id);
  const serverNow = nowIso();
  const allPsqs = db
    .prepare('SELECT * FROM practice_session_questions WHERE session_id = ? ORDER BY position')
    .all(id) as Record<string, unknown>[];
  const allCards = db
    .prepare('SELECT * FROM practice_session_cards WHERE session_id = ? ORDER BY position')
    .all(id) as Record<string, unknown>[];
  // 题目和知识点卡在同一个「第几道」编号里混排
  const entries: ({ kind: 'question'; position: number; pq: Record<string, unknown> } | { kind: 'card'; position: number; pc: Record<string, unknown> })[] = [
    ...allPsqs.map((pq) => ({ kind: 'question' as const, position: pq.position as number, pq })),
    ...allCards.map((pc) => ({ kind: 'card' as const, position: pc.position as number, pc })),
  ].sort((a, b) => a.position - b.position);
  const total = entries.length;
  const offset = Math.max(Math.min(opts.offset ?? 0, Math.max(total - 1, 0)), 0);
  const limit = opts.limit && opts.limit > 0 ? Math.min(Math.round(opts.limit), 200) : total;
  // 漫游这类长卷一次只取一窗（默认 33 题），避免一次把几百道题的题干+选项全塞进首屏
  const windowEntries = offset === 0 && limit >= total ? entries : entries.slice(offset, offset + limit);
  const psqs = windowEntries.flatMap((entry) => (entry.kind === 'question' ? [entry.pq] : []));
  const revealAll = session.status === 'completed';
  const annotationCache = new Map<number, AnnotationView[]>();
  if (revealAll) {
    for (const pq of psqs) {
      annotationCache.set(pq.question_id as number, listAnnotations(db, pq.question_id as number));
    }
  } else if (session.feedback === 'per_question') {
    for (const pq of psqs) {
      if (pq.submitted_at) {
        annotationCache.set(pq.question_id as number, listAnnotations(db, pq.question_id as number));
      }
    }
  }
  const summary = sessionSummary(db, id);
  const paper = session.paper_id
    ? (db
        .prepare('SELECT p.*, c.name AS collection_name FROM papers p JOIN collections c ON c.id=p.collection_id WHERE p.id = ?')
        .get(session.paper_id) as Record<string, unknown> | undefined)
    : undefined;
  return {
    session: {
      ...summary,
      title: session.title,
      lastPosition: session.last_position,
      scopeRef: parseJson<Record<string, unknown> | null>(session.scope_ref as string, null),
      isGraded: !!session.is_graded,
      running: Number(session.running) === 1,
      feedback: session.feedback,
      questionOrder: session.question_order,
      optionOrder: session.option_order,
      questionType: session.question_type,
      durationMinutes: session.duration_minutes,
      score: session.score,
      maxScore: session.max_score,
    },
    paper: paper
      ? {
          id: paper.id,
          fullName: paper.full_name,
          name: paper.name,
          collectionId: paper.collection_id,
          collectionName: paper.collection_name,
          isDemo: !!paper.is_demo,
        }
      : null,
    timer: timerView(session, serverNow),
    questions: psqs.map((pq) => buildQuestionView(db, session, pq, revealAll, annotationCache)),
    /** 本窗里的知识点卡（不判分，只读） */
    cards: windowEntries.flatMap((entry) =>
      entry.kind === 'card' ? [cardPracticeView(db, entry.pc, entry.position)] : [],
    ),
    /** 本窗的混排顺序：题目和卡都在里面，前端按 position 走「上一道/下一道」 */
    items: windowEntries.map((entry) =>
      entry.kind === 'question'
        ? { kind: 'question' as const, position: entry.position, questionId: entry.pq.question_id as number }
        : { kind: 'card' as const, position: entry.position, cardId: entry.pc.card_id as number },
    ),
    /** 全卷题号索引（只含题号/题型/作答状态），答题卡靠它显示整卷，不受分页影响 */
    index: entries.map((entry) =>
      entry.kind === 'question'
        ? {
            kind: 'question' as const,
            position: entry.position,
            id: entry.pq.id as number,
            questionId: entry.pq.question_id as number,
            type: entry.pq.type as 'single' | 'multi',
            result: (entry.pq.result as string | null) ?? null,
            submitted: !!entry.pq.submitted_at,
            // 填空题提交后 result 先为 null（待自评），仍应算作已答
            answered: entry.pq.submitted_at
              ? entry.pq.result !== 'unanswered'
              : parseJson<unknown[]>(entry.pq.draft as string, []).length > 0,
          }
        : {
            kind: 'card' as const,
            position: entry.position,
            id: null,
            questionId: null,
            cardId: entry.pc.card_id as number,
            type: null,
            result: null,
            submitted: true,
            answered: true,
          },
    ),
    window: { offset, limit: windowEntries.length, total },
    total,
    cardCount: allCards.length,
    summary,
    permissions: {
      canDraft: session.status === 'in_progress',
      canSubmitQuestion: session.status === 'in_progress' && session.feedback === 'per_question',
      canSubmitPaper: session.status === 'in_progress' && session.feedback === 'whole_paper',
      canComplete: session.status === 'in_progress' && session.feedback === 'per_question',
      canPause: session.status === 'in_progress',
      canAssess: session.status === 'completed' || session.feedback === 'per_question',
    },
  };
}

export function saveDraft(
  db: DB,
  sessionId: number,
  input: { sessionQuestionId: number; answer: number[] | string[]; expectedDraftVersion?: number },
): { draftVersion: number; draft: number[] | string[] } {
  const session = rawSession(db, sessionId);
  if (session.status !== 'in_progress') throw badRequest('练习已结束，不能修改草稿');
  const pq = db
    .prepare('SELECT * FROM practice_session_questions WHERE id = ? AND session_id = ?')
    .get(input.sessionQuestionId, sessionId) as Record<string, unknown> | undefined;
  if (!pq) throw notFound('题目不在本次练习中');
  if (pq.submitted_at) throw badRequest('本题已提交，答案已锁定');
  const snapshot = loadSnapshot(db, pq.question_version_id);
  const isBlank = blankSpec(snapshot).count > 0;
  const answer = isBlank
    ? assertBlankAnswer(snapshot, input.answer)
    : assertOptionSelection(db, pq as { option_order: string; type: string }, input.answer);
  if (
    input.expectedDraftVersion !== undefined &&
    Number(input.expectedDraftVersion) !== Number(pq.draft_version)
  ) {
    throw conflict('这份草稿已在其他设备更新', {
      draft: isBlank
        ? parseJson<string[]>(pq.draft as string, [])
        : parseJson<number[]>(pq.draft as string, []),
      draftVersion: pq.draft_version,
      draftUpdatedAt: pq.draft_updated_at,
    });
  }
  const version = Number(pq.draft_version) + 1;
  db.prepare(
    'UPDATE practice_session_questions SET draft = ?, draft_version = ?, draft_updated_at = ? WHERE id = ?',
  ).run(JSON.stringify(answer), version, nowIso(), pq.id);
  db.prepare('UPDATE practice_sessions SET last_position = ? WHERE id = ?').run(pq.position, sessionId);
  return { draftVersion: version, draft: answer };
}

export function setPosition(db: DB, sessionId: number, position: number): void {
  const session = rawSession(db, sessionId);
  const total = (
    db.prepare('SELECT COUNT(*) AS n FROM practice_session_questions WHERE session_id = ?').get(sessionId) as {
      n: number;
    }
  ).n;
  if (!Number.isInteger(position) || position < 1 || position > total) throw badRequest('题目位置无效');
  if (session.status !== 'in_progress') return;
  db.prepare('UPDATE practice_sessions SET last_position = ? WHERE id = ?').run(position, sessionId);
}

function computeResult(type: string, selected: number[], correct: number[]) {
  const selectedSet = new Set(selected);
  const correctSet = new Set(correct);
  let status: 'correct' | 'wrong' | 'unanswered';
  if (selected.length === 0) {
    return { status: 'unanswered' as const, missed: [], extra: [] };
  }
  if (selected.length === correct.length && selected.every((id) => correctSet.has(id))) {
    status = 'correct';
  } else status = 'wrong';
  const missed = correct.filter((id) => !selectedSet.has(id));
  const extra = selected.filter((id) => !correctSet.has(id));
  return { status, missed, extra };
}

function insertAttempt(
  db: DB,
  session: Record<string, unknown>,
  pq: Record<string, unknown>,
  snapshot: QuestionSnapshot,
  answer: number[],
): void {
  const correct = snapshot.options.filter((o) => o.isCorrect).map((o) => o.id);
  const { status, missed, extra } = computeResult(pq.type as string, answer, correct);
  db.prepare(
    `INSERT OR IGNORE INTO question_attempts
      (user_id, session_id, session_question_id, question_id, paper_id, kind, question_version_id, answer, correct, result, missed, extra, answered_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    uid(),
    session.id,
    pq.id,
    pq.question_id,
    pq.source_paper_id,
    session.kind,
    pq.question_version_id,
    JSON.stringify(answer),
    JSON.stringify(correct),
    status,
    JSON.stringify(missed),
    JSON.stringify(extra),
    nowIso(),
  );
}

function insertBlankAttempt(
  db: DB,
  session: Record<string, unknown>,
  pq: Record<string, unknown>,
  answer: string[],
  result: 'correct' | 'wrong' | 'unanswered',
): void {
  db.prepare(
    `INSERT OR IGNORE INTO question_attempts
      (user_id, session_id, session_question_id, question_id, paper_id, kind, question_version_id, answer, correct, result, missed, extra, answered_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, '[]', '[]', ?)`,
  ).run(
    uid(),
    session.id,
    pq.id,
    pq.question_id,
    pq.source_paper_id,
    session.kind,
    pq.question_version_id,
    JSON.stringify(answer),
    result,
    nowIso(),
  );
}

export function submitQuestion(
  db: DB,
  sessionId: number,
  sessionQuestionId: number,
  answerInput: number[] | string[],
) {
  return db.transaction(() => {
    const session = rawSession(db, sessionId);
    if (session.feedback !== 'per_question') throw badRequest('整卷评分模式请在答完后提交试卷');
    if (session.status !== 'in_progress') throw badRequest('练习已结束');
    const pq = db
      .prepare('SELECT * FROM practice_session_questions WHERE id = ? AND session_id = ?')
      .get(sessionQuestionId, sessionId) as Record<string, unknown> | undefined;
    if (!pq) throw notFound('题目不在本次练习中');
    if (pq.submitted_at) {
      return { alreadySubmitted: true, view: getSessionView(db, sessionId) };
    }
    const snapshot = loadSnapshot(db, pq.question_version_id);
    if (blankSpec(snapshot).count > 0) {
      // 填空题：先落答案并挂起，等用户对照参考答案自评后再写 result / attempt
      const answer = assertBlankAnswer(snapshot, answerInput);
      tick(db, sessionId, pq.question_id as number);
      db.prepare(
        `UPDATE practice_session_questions SET answer = ?, submitted_at = ?, result = NULL, missed = '[]', extra = '[]'
         WHERE id = ?`,
      ).run(JSON.stringify(answer), nowIso(), pq.id);
      logEvent(db, sessionId, 'submit_question', pq.question_id as number, { result: 'pending_self_grade' });
      db.prepare('UPDATE practice_sessions SET last_question_id = ? WHERE id = ?').run(pq.question_id, sessionId);
      return { alreadySubmitted: false, view: getSessionView(db, sessionId) };
    }
    const answer = assertOptionSelection(db, pq as { option_order: string; type: string }, answerInput);
    if (answer.length === 0) throw badRequest('请先选择答案再提交本题');
    tick(db, sessionId, pq.question_id as number);
    const correct = snapshot.options.filter((o) => o.isCorrect).map((o) => o.id);
    const { status, missed, extra } = computeResult(pq.type as string, answer, correct);
    db.prepare(
      `UPDATE practice_session_questions SET answer = ?, submitted_at = ?, result = ?, missed = ?, extra = ?
       WHERE id = ?`,
    ).run(JSON.stringify(answer), nowIso(), status, JSON.stringify(missed), JSON.stringify(extra), pq.id);
    insertAttempt(db, session, pq, snapshot, answer);
    logEvent(db, sessionId, 'submit_question', pq.question_id as number, { result: status });
    // 提交后开始累计解析阅读时间
    db.prepare('UPDATE practice_sessions SET last_question_id = ? WHERE id = ?').run(pq.question_id, sessionId);
    return { alreadySubmitted: false, view: getSessionView(db, sessionId) };
  })();
}

export function selfGradeQuestion(
  db: DB,
  sessionId: number,
  sessionQuestionId: number,
  result: 'correct' | 'wrong',
) {
  if (result !== 'correct' && result !== 'wrong') throw badRequest('自评结果只能是 correct 或 wrong');
  return db.transaction(() => {
    const session = rawSession(db, sessionId);
    const pq = db
      .prepare('SELECT * FROM practice_session_questions WHERE id = ? AND session_id = ?')
      .get(sessionQuestionId, sessionId) as Record<string, unknown> | undefined;
    if (!pq) throw notFound('题目不在本次练习中');
    const snapshot = loadSnapshot(db, pq.question_version_id);
    if (blankSpec(snapshot).count === 0) throw badRequest('只有填空题需要自评');
    if (!pq.submitted_at) throw badRequest('请先提交答案再自评');
    if (pq.result !== null) {
      return { alreadyGraded: true, view: getSessionView(db, sessionId) };
    }
    db.prepare('UPDATE practice_session_questions SET result = ?, missed = ?, extra = ? WHERE id = ?').run(
      result,
      '[]',
      '[]',
      pq.id,
    );
    insertBlankAttempt(db, session, pq, parseJson<string[]>(pq.answer as string, []), result);
    finalizeScore(db, sessionId);
    logEvent(db, sessionId, 'self_grade', pq.question_id as number, { result });
    return { alreadyGraded: false, view: getSessionView(db, sessionId) };
  })();
}

function finalizeScore(db: DB, sessionId: number): void {
  const session = rawSession(db, sessionId);
  if (!Number(session.is_graded)) {
    db.prepare('UPDATE practice_sessions SET score = NULL WHERE id = ?').run(sessionId);
    return;
  }
  const row = db
    .prepare(
      session.scope === 'roam'
        ? // 漫游随时交卷：满分只算答过的题，没答的不扣分也不计分母
          `SELECT COALESCE(SUM(CASE WHEN result='correct' THEN score ELSE 0 END),0) AS score,
            COALESCE(SUM(CASE WHEN result IN ('correct','wrong') THEN score ELSE 0 END),0) AS max
           FROM practice_session_questions WHERE session_id = ?`
        : `SELECT COALESCE(SUM(CASE WHEN result='correct' THEN score ELSE 0 END),0) AS score,
            COALESCE(SUM(score),0) AS max FROM practice_session_questions WHERE session_id = ?`,
    )
    .get(sessionId) as { score: number; max: number };
  db.prepare('UPDATE practice_sessions SET score = ?, max_score = ? WHERE id = ?').run(
    row.score,
    row.max,
    sessionId,
  );
}

function createMissingAttempts(db: DB, session: Record<string, unknown>, psqs: Record<string, unknown>[]) {
  for (const pq of psqs) {
    if (pq.submitted_at) continue;
    const snapshot = loadSnapshot(db, pq.question_version_id);
    const isBlank = blankSpec(snapshot).count > 0;
    const existing = db
      .prepare('SELECT id FROM question_attempts WHERE user_id = ? AND session_id = ? AND question_id = ?')
      .get(uid(), session.id, pq.question_id);
    if (!existing) {
      db.prepare(
        "UPDATE practice_session_questions SET answer='[]', result='unanswered', missed='[]', extra='[]' WHERE id=?",
      ).run(pq.id);
      const correct = isBlank ? [] : snapshot.options.filter((o) => o.isCorrect).map((o) => o.id);
      db.prepare(
        `INSERT OR IGNORE INTO question_attempts
          (user_id, session_id, session_question_id, question_id, paper_id, kind, question_version_id, answer, correct, result, missed, extra, answered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, 'unanswered', ?, '[]', ?)`,
      ).run(
        uid(),
        session.id,
        pq.id,
        pq.question_id,
        pq.source_paper_id,
        session.kind,
        pq.question_version_id,
        JSON.stringify(correct),
        '[]',
        nowIso(),
      );
    }
  }
}

/**
 * 填空题提交后 result 先挂空，等用户对照参考答案自评。
 * 交卷/完成时仍未自评的，默认按 wrong 收尾，避免练习卡在待自评。
 */
function finalizePendingBlankQuestions(
  db: DB,
  session: Record<string, unknown>,
  psqs: Record<string, unknown>[],
): number {
  let count = 0;
  for (const pq of psqs) {
    if (!pq.submitted_at || pq.result !== null) continue;
    const snapshot = loadSnapshot(db, pq.question_version_id);
    if (blankSpec(snapshot).count === 0) continue;
    db.prepare("UPDATE practice_session_questions SET result = 'wrong' WHERE id = ? AND result IS NULL").run(pq.id);
    insertBlankAttempt(db, session, pq, parseJson<string[]>(pq.answer as string, []), 'wrong');
    logEvent(db, Number(session.id), 'self_grade_default', pq.question_id as number, { result: 'wrong' });
    count += 1;
  }
  return count;
}

export function submitPaper(db: DB, sessionId: number, confirmUnanswered: boolean) {
  return db.transaction(() => {
    const session = rawSession(db, sessionId);
    if (session.feedback !== 'whole_paper') throw badRequest('逐题反馈模式请使用完成练习');
    if (session.status !== 'in_progress') {
      return { alreadyCompleted: true, view: getSessionView(db, sessionId) };
    }
    const unanswered = db
      .prepare(
        `SELECT position FROM practice_session_questions
         WHERE session_id = ? AND submitted_at IS NULL AND (draft IS NULL OR draft = '[]')
         ORDER BY position`,
      )
      .all(sessionId) as { position: number }[];
    if (unanswered.length > 0 && !confirmUnanswered) {
      throw new HttpError(400, `还有 ${unanswered.length} 题未作答`, 'unanswered_questions', {
        unansweredPositions: unanswered.map((u) => u.position),
      });
    }
    tick(db, sessionId, null);
    const psqs = db
      .prepare('SELECT * FROM practice_session_questions WHERE session_id = ? ORDER BY position')
      .all(sessionId) as Record<string, unknown>[];
    finalizePendingBlankQuestions(db, session, psqs);
    for (const pq of psqs) {
      if (pq.submitted_at) continue;
      const snapshot = loadSnapshot(db, pq.question_version_id);
      if (blankSpec(snapshot).count > 0) {
        // 整卷提交时填空题没有自动判分：填了就按 wrong 记一次待复盘，没填记 unanswered
        const draft = parseJson<string[]>(pq.draft as string, []);
        const status = draft.length > 0 ? 'wrong' : 'unanswered';
        db.prepare(
          'UPDATE practice_session_questions SET answer = ?, submitted_at = ?, result = ?, missed = ?, extra = ? WHERE id = ?',
        ).run(JSON.stringify(draft), nowIso(), status, '[]', '[]', pq.id);
        const updated = db
          .prepare('SELECT * FROM practice_session_questions WHERE id = ?')
          .get(pq.id) as Record<string, unknown>;
        insertBlankAttempt(db, session, updated, draft, status);
        continue;
      }
      const draft = parseJson<number[]>(pq.draft as string, []);
      const correct = snapshot.options.filter((o) => o.isCorrect).map((o) => o.id);
      const { status, missed, extra } = computeResult(pq.type as string, draft, correct);
      db.prepare(
        'UPDATE practice_session_questions SET answer = ?, submitted_at = ?, result = ?, missed = ?, extra = ? WHERE id = ?',
      ).run(JSON.stringify(draft), nowIso(), status, JSON.stringify(missed), JSON.stringify(extra), pq.id);
      const updated = db
        .prepare('SELECT * FROM practice_session_questions WHERE id = ?')
        .get(pq.id) as Record<string, unknown>;
      insertAttempt(db, session, updated, snapshot, draft);
    }
    const at = nowIso();
    const changes = db
      .prepare(
        "UPDATE practice_sessions SET status='completed', completed_at=?, submitted_at=?, running=0, last_question_id=NULL WHERE id=? AND status='in_progress'",
      )
      .run(at, at, sessionId).changes;
    if (changes === 0) return { alreadyCompleted: true, view: getSessionView(db, sessionId) };
    finalizeScore(db, sessionId);
    db.prepare('UPDATE practice_sessions SET version = version + 1 WHERE id = ?').run(sessionId);
    logEvent(db, sessionId, 'submit_paper', null, { unanswered: unanswered.length });
    return { alreadyCompleted: false, view: getSessionView(db, sessionId) };
  })();
}

export function completeSession(db: DB, sessionId: number) {
  return db.transaction(() => {
    const session = rawSession(db, sessionId);
    if (session.feedback !== 'per_question') throw badRequest('整卷评分模式请使用提交试卷');
    if (session.status !== 'in_progress') {
      return { alreadyCompleted: true, view: getSessionView(db, sessionId) };
    }
    tick(db, sessionId, null);
    const psqs = db
      .prepare('SELECT * FROM practice_session_questions WHERE session_id = ? ORDER BY position')
      .all(sessionId) as Record<string, unknown>[];
    finalizePendingBlankQuestions(db, session, psqs);
    createMissingAttempts(db, session, psqs);
    const at = nowIso();
    const changes = db
      .prepare(
        "UPDATE practice_sessions SET status='completed', completed_at=?, running=0, last_question_id=NULL WHERE id=? AND status='in_progress'",
      )
      .run(at, sessionId).changes;
    if (changes === 0) return { alreadyCompleted: true, view: getSessionView(db, sessionId) };
    finalizeScore(db, sessionId);
    db.prepare('UPDATE practice_sessions SET version = version + 1 WHERE id = ?').run(sessionId);
    logEvent(db, sessionId, 'complete', null, {});
    return { alreadyCompleted: false, view: getSessionView(db, sessionId) };
  })();
}

export function abandonSession(db: DB, sessionId: number) {
  const session = rawSession(db, sessionId);
  if (session.status === 'abandoned') return { view: getSessionView(db, sessionId) };
  if (session.status !== 'in_progress') throw badRequest('已完成的练习不能放弃');
  tick(db, sessionId, null);
  db.prepare(
    "UPDATE practice_sessions SET status='abandoned', completed_at=?, running=0, last_question_id=NULL, version=version+1 WHERE id=?",
  ).run(nowIso(), sessionId);
  logEvent(db, sessionId, 'abandon', null, {});
  return { view: getSessionView(db, sessionId) };
}

export function pauseSession(db: DB, sessionId: number, questionId?: number | null) {
  const session = rawSession(db, sessionId);
  if (session.status !== 'in_progress') throw badRequest('练习已结束');
  if (Number(session.running) === 0) return { timer: timerView(rawSession(db, sessionId), nowIso()) };
  tick(db, sessionId, questionId ?? null);
  db.prepare('UPDATE practice_sessions SET running = 0, last_question_id = NULL WHERE id = ?').run(sessionId);
  logEvent(db, sessionId, 'pause', questionId ?? null, {});
  return { timer: timerView(rawSession(db, sessionId), nowIso()) };
}

export function resumeSession(db: DB, sessionId: number, questionId?: number | null) {
  const session = rawSession(db, sessionId);
  if (session.status !== 'in_progress') throw badRequest('练习已结束');
  if (Number(session.running) === 1) return { timer: timerView(session, nowIso()) };
  db.prepare('UPDATE practice_sessions SET running = 1, last_tick_at = ?, last_question_id = ? WHERE id = ?').run(
    nowIso(),
    questionId ?? null,
    sessionId,
  );
  logEvent(db, sessionId, 'resume', questionId ?? null, {});
  return { timer: timerView(rawSession(db, sessionId), nowIso()) };
}

export function heartbeat(db: DB, sessionId: number, questionId?: number | null) {
  const session = rawSession(db, sessionId);
  if (session.status !== 'in_progress') throw badRequest('练习已结束');
  if (Number(session.running) === 1) {
    if (questionId) {
      const pq = db
        .prepare('SELECT id FROM practice_session_questions WHERE session_id = ? AND question_id = ?')
        .get(sessionId, questionId);
      tick(db, sessionId, pq ? questionId : undefined);
    } else {
      tick(db, sessionId, undefined);
    }
  }
  return { timer: timerView(rawSession(db, sessionId), nowIso()) };
}

export function enterQuestion(db: DB, sessionId: number, questionId: number) {
  const session = rawSession(db, sessionId);
  if (session.status !== 'in_progress') throw badRequest('练习已结束');
  const pq = db
    .prepare('SELECT * FROM practice_session_questions WHERE session_id = ? AND question_id = ?')
    .get(sessionId, questionId) as Record<string, unknown> | undefined;
  if (!pq) throw notFound('题目不在本次练习中');
  tick(db, sessionId, questionId);
  db.prepare(
    'UPDATE practice_session_questions SET enter_count = enter_count + 1 WHERE id = ?',
  ).run(pq.id);
  db.prepare('UPDATE practice_sessions SET last_position = ? WHERE id = ?').run(pq.position, sessionId);
  logEvent(db, sessionId, 'enter', questionId, { position: pq.position });
  return { ok: true };
}

export function leaveQuestion(db: DB, sessionId: number, questionId: number) {
  const session = rawSession(db, sessionId);
  if (session.status !== 'in_progress') return { ok: true };
  logEvent(db, sessionId, 'leave', questionId, {});
  tick(db, sessionId, null);
  return { ok: true };
}

export function setSelfAssessment(
  db: DB,
  sessionId: number,
  sessionQuestionId: number,
  level: 'understand' | 'lucky' | 'dont_know' | null,
) {
  if (level !== null && !['understand', 'lucky', 'dont_know'].includes(level)) {
    throw badRequest('掌握自评选项无效');
  }
  return db.transaction(() => {
    const session = rawSession(db, sessionId);
    const pq = db
      .prepare('SELECT * FROM practice_session_questions WHERE id = ? AND session_id = ?')
      .get(sessionQuestionId, sessionId) as Record<string, unknown> | undefined;
    if (!pq) throw notFound('题目不在本次练习中');
    if (session.feedback === 'whole_paper') {
      if (session.status !== 'completed') throw badRequest('整卷提交后才能进行掌握自评');
    } else if (!pq.submitted_at && session.status !== 'completed') {
      throw badRequest('提交本题并显示答案后才能自评');
    }
    db.prepare(
      'INSERT INTO self_assessments (user_id, session_id, session_question_id, question_id, level, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(uid(), sessionId, pq.id, pq.question_id, level, nowIso());
    const history = db
      .prepare(
        'SELECT level, created_at FROM self_assessments WHERE session_question_id = ? ORDER BY id ASC',
      )
      .all(pq.id) as { level: string | null; created_at: string }[];
    return {
      level,
      history: history.map((h) => ({ level: h.level, at: h.created_at })),
    };
  })();
}

export function getEvents(db: DB, sessionId: number) {
  rawSession(db, sessionId);
  return db
    .prepare('SELECT * FROM practice_events WHERE session_id = ? ORDER BY id ASC')
    .all(sessionId)
    .map((e) => ({ ...(e as object), meta: parseJson((e as { meta: string }).meta, null) }));
}

export function getResult(db: DB, id: number, opts: { offset?: number; limit?: number } = {}) {
  const session = rawSession(db, id);
  if (session.status === 'in_progress') throw badRequest('练习尚未结束，暂不能查看完整结果');
  const view = getSessionView(db, id, opts);
  const byType = db
    .prepare(
      `SELECT type, COUNT(*) AS total,
        SUM(CASE WHEN result='correct' THEN 1 ELSE 0 END) AS correct,
        SUM(CASE WHEN result='wrong' THEN 1 ELSE 0 END) AS wrong,
        SUM(CASE WHEN result='unanswered' THEN 1 ELSE 0 END) AS unanswered
       FROM practice_session_questions WHERE session_id = ? GROUP BY type`,
    )
    .all(id);
  const selfCounts = db
    .prepare(
      `SELECT level, COUNT(*) AS n FROM (
        SELECT sa.level FROM self_assessments sa
        JOIN (SELECT session_question_id, MAX(id) AS mid FROM self_assessments WHERE session_id = ? GROUP BY session_question_id) x
        ON x.mid = sa.id
      ) GROUP BY level`,
    )
    .all(id);
  return { ...view, result: { byType, selfCounts } };
}
