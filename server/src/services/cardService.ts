import { type DB, nowIso } from '../db/index.js';
import { badRequest, notFound, parseJson } from '../lib/http.js';

export type CardType = 'qa' | 'cloze' | 'compare' | 'trap';
export type CardRating = 'again' | 'hard' | 'good';

export interface CompareItem {
  label: string;
  content: string;
  basis: string;
}

export interface TrapData {
  statement: string;
  verdict: '正确' | '错误';
  explanation: string;
  correction: string;
}

export interface CardInput {
  type: CardType;
  title?: string;
  front?: string;
  back?: string;
  clozeText?: string;
  compare?: CompareItem[];
  trap?: TrapData | null;
  knowledgePointIds?: number[];
  questionIds?: number[];
  sourceQuestionId?: number | null;
  sourceAnnotationId?: number | null;
  sourceKind?: string;
  studyRequirement?: string | null;
  contentType?: string | null;
}

export interface CardFilter {
  type?: string;
  excludeTypes?: string[];
  studyRequirement?: string;
  knowledgePointId?: number;
  paperId?: number;
  collectionId?: number;
  source?: 'wrong' | 'repeated' | 'lucky' | 'dontknow' | 'due' | 'unseen' | 'reviewed';
  search?: string;
  favorite?: boolean;
  page?: number;
  pageSize?: number;
  /** recent：最近改动优先（列表页）；progress：最久没刷 / 没刷过的优先（背诵页轮转） */
  order?: 'recent' | 'progress';
}

const DEFAULT_INTERVALS = { again: 1, hard: 3, good: [1, 3, 7, 15, 30, 60, 90] };

export function getCardIntervals(db: DB): { again: number; hard: number; good: number[] } {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'reviewIntervals'").get() as
    | { value: string }
    | undefined;
  const parsed = row ? parseJson<Partial<typeof DEFAULT_INTERVALS>>(row.value, {}) : {};
  const good = Array.isArray(parsed.good) && parsed.good.length > 0 ? parsed.good.map(Number).filter((n) => n > 0) : DEFAULT_INTERVALS.good;
  return {
    again: Number(parsed.again) > 0 ? Number(parsed.again) : DEFAULT_INTERVALS.again,
    hard: Number(parsed.hard) > 0 ? Number(parsed.hard) : DEFAULT_INTERVALS.hard,
    good: good.length ? good : DEFAULT_INTERVALS.good,
  };
}

export function currentAnalysisVersion(db: DB, questionId: number): { version: number; text: string } {
  const personal = db
    .prepare('SELECT content, version FROM question_personal_analysis WHERE question_id = ?')
    .get(questionId) as { content: string; version: number } | undefined;
  if (personal) return { version: personal.version, text: personal.content };
  const q = db
    .prepare('SELECT default_analysis, default_analysis_version FROM questions WHERE id = ?')
    .get(questionId) as { default_analysis: string; default_analysis_version: number } | undefined;
  if (!q) return { version: 0, text: '' };
  return { version: q.default_analysis_version, text: q.default_analysis };
}

function cardBase(db: DB, row: Record<string, unknown>) {
  const knowledgePoints = db
    .prepare(
      'SELECT k.id, k.name, k.category FROM knowledge_points k JOIN card_knowledge ck ON ck.knowledge_point_id=k.id WHERE ck.card_id=? ORDER BY k.name',
    )
    .all(row.id);
  const questions = db
    .prepare(
      `SELECT q.id, q.number, q.type, p.id AS paperId, p.full_name AS paperName, c.id AS collectionId, c.name AS collectionName
       FROM card_questions cq JOIN questions q ON q.id=cq.question_id
       JOIN papers p ON p.id=q.paper_id JOIN collections c ON c.id=p.collection_id
       WHERE cq.card_id=? ORDER BY p.id, q.number`,
    )
    .all(row.id);
  const lastReview = db
    .prepare('SELECT rating, reviewed_at, next_due_at, interval_days FROM card_reviews WHERE card_id=? ORDER BY id DESC LIMIT 1')
    .get(row.id) as { rating: string; reviewed_at: string; next_due_at: string; interval_days: number } | undefined;
  const nextDue = lastReview?.next_due_at ?? null;
  const needsUpdate = (() => {
    if (!row.source_question_id || !row.source_analysis_version) return false;
    if (!['analysis', 'annotation', 'question'].includes(String(row.source_kind))) return false;
    const current = currentAnalysisVersion(db, row.source_question_id as number);
    return current.version !== row.source_analysis_version;
  })();
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    front: row.front,
    back: row.back,
    clozeText: row.cloze_text,
    compare: parseJson<CompareItem[]>(row.compare as string, []),
    trap: parseJson<TrapData | null>(row.trap as string, null),
    sourceQuestionId: row.source_question_id,
    sourceAnnotationId: row.source_annotation_id,
    sourceKind: row.source_kind,
    sourceAnalysisVersion: row.source_analysis_version,
    edited: !!row.edited,
    favorite: !!row.favorite,
    studyRequirement: row.study_requirement,
    contentType: row.content_type,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    knowledgePoints,
    questions,
    review: {
      lastRating: lastReview?.rating ?? null,
      lastReviewedAt: lastReview?.reviewed_at ?? null,
      nextDueAt: nextDue,
      intervalDays: lastReview?.interval_days ?? null,
      due: !nextDue || nextDue <= nowIso(),
    },
    needsUpdate,
  };
}

function cardWhere(filter: CardFilter): { sql: string; params: unknown[] } {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (filter.type && filter.type !== 'all') {
    cond.push('c.type = ?');
    params.push(filter.type);
  }
  if (filter.excludeTypes && filter.excludeTypes.length > 0) {
    cond.push(`c.type NOT IN (${filter.excludeTypes.map(() => '?').join(',')})`);
    params.push(...filter.excludeTypes);
  }
  if (filter.studyRequirement && filter.studyRequirement !== 'all') {
    cond.push('c.study_requirement = ?');
    params.push(filter.studyRequirement);
  }
  if (filter.knowledgePointId) {
    cond.push('EXISTS (SELECT 1 FROM card_knowledge ck WHERE ck.card_id=c.id AND ck.knowledge_point_id=?)');
    params.push(filter.knowledgePointId);
  }
  if (filter.paperId) {
    cond.push(
      `(EXISTS (SELECT 1 FROM card_questions cq JOIN questions q ON q.id=cq.question_id WHERE cq.card_id=c.id AND q.paper_id=?)
       OR EXISTS (SELECT 1 FROM card_knowledge ck JOIN question_knowledge qk ON qk.knowledge_point_id=ck.knowledge_point_id
         JOIN questions q ON q.id=qk.question_id WHERE ck.card_id=c.id AND q.paper_id=?))`,
    );
    params.push(filter.paperId, filter.paperId);
  }
  if (filter.collectionId) {
    cond.push(
      `(EXISTS (SELECT 1 FROM card_questions cq JOIN questions q ON q.id=cq.question_id JOIN papers p ON p.id=q.paper_id WHERE cq.card_id=c.id AND p.collection_id=?)
       OR EXISTS (SELECT 1 FROM card_knowledge ck JOIN question_knowledge qk ON qk.knowledge_point_id=ck.knowledge_point_id
         JOIN questions q ON q.id=qk.question_id JOIN papers p ON p.id=q.paper_id WHERE ck.card_id=c.id AND p.collection_id=?))`,
    );
    params.push(filter.collectionId, filter.collectionId);
  }
  if (filter.source === 'wrong' || filter.source === 'repeated' || filter.source === 'lucky' || filter.source === 'dontknow') {
    const having =
      filter.source === 'repeated'
        ? 'HAVING SUM(CASE WHEN a.result=\'wrong\' THEN 1 ELSE 0 END) >= 2'
        : filter.source === 'wrong'
          ? "HAVING SUM(CASE WHEN a.result='wrong' THEN 1 ELSE 0 END) >= 1"
          : '';
    const selfLevel = filter.source === 'lucky' ? 'lucky' : filter.source === 'dontknow' ? 'dont_know' : null;
    if (selfLevel) {
      cond.push(
        `EXISTS (SELECT 1 FROM card_questions cq WHERE cq.card_id=c.id AND COALESCE(
          (SELECT m.level FROM question_marks m WHERE m.question_id=cq.question_id),
          (SELECT sa.level FROM self_assessments sa WHERE sa.question_id=cq.question_id ORDER BY sa.id DESC LIMIT 1)
        ) = ?)`,
      );
      params.push(selfLevel);
    } else {
      cond.push(
        `EXISTS (SELECT 1 FROM card_questions cq WHERE cq.card_id=c.id AND cq.question_id IN (
          SELECT a.question_id FROM question_attempts a GROUP BY a.question_id ${having}))`,
      );
    }
  }
  if (filter.source === 'unseen') {
    cond.push('NOT EXISTS (SELECT 1 FROM card_reviews r WHERE r.card_id=c.id)');
  }
  if (filter.source === 'reviewed') {
    cond.push('EXISTS (SELECT 1 FROM card_reviews r WHERE r.card_id=c.id)');
  }
  if (filter.source === 'due') {
    cond.push(
      `COALESCE((SELECT r.next_due_at FROM card_reviews r WHERE r.card_id=c.id ORDER BY r.id DESC LIMIT 1), '1970-01-01') <= ?`,
    );
    params.push(nowIso());
  }
  if (filter.search?.trim()) {
    const like = `%${filter.search.trim()}%`;
    cond.push('(c.title LIKE ? OR c.front LIKE ? OR c.back LIKE ? OR c.cloze_text LIKE ?)');
    params.push(like, like, like, like);
  }
  if (filter.favorite) cond.push('c.favorite = 1');
  return { sql: cond.length ? `WHERE ${cond.join(' AND ')}` : '', params };
}

export function listCards(db: DB, filter: CardFilter) {
  const { sql, params } = cardWhere(filter);
  const page = Math.max(filter.page ?? 1, 1);
  const pageSize = Math.min(Math.max(filter.pageSize ?? 30, 1), 500);
  const total = (
    db.prepare(`SELECT COUNT(*) AS n FROM cards c ${sql}`).get(...params) as { n: number }
  ).n;
  // progress：没复习过的排最前，其余按上次复习时间从早到晚 —— 每刷一批，这批就沉到队尾，不会总卡在前面
  const orderBy =
    filter.order === 'progress'
      ? `ORDER BY COALESCE((SELECT MAX(r.reviewed_at) FROM card_reviews r WHERE r.card_id=c.id), '') ASC, c.id ASC`
      : 'ORDER BY c.updated_at DESC, c.id DESC';
  const rows = db
    .prepare(`SELECT c.* FROM cards c ${sql} ${orderBy} LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[];
  return {
    items: rows.map((r) => cardBase(db, r)),
    total,
    page,
    pageSize,
    hasMore: page * pageSize < total,
  };
}

export function getCard(db: DB, id: number) {
  const row = db.prepare('SELECT * FROM cards WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) throw notFound('背诵卡不存在');
  const reviews = db
    .prepare('SELECT * FROM card_reviews WHERE card_id=? ORDER BY id DESC LIMIT 20')
    .all(id)
    .map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: row.id,
        rating: row.rating,
        reviewedAt: row.reviewed_at,
        nextDueAt: row.next_due_at,
        intervalDays: row.interval_days,
      };
    });
  return { ...cardBase(db, row), reviews };
}

function validateCard(input: CardInput): void {
  if (!['qa', 'cloze', 'compare', 'trap'].includes(input.type)) throw badRequest('卡片类型无效');
  if (input.type === 'qa' && (!input.front?.trim() || !input.back?.trim())) {
    throw badRequest('问答卡需要正面问题和背面答案');
  }
  if (input.type === 'cloze' && !/\{\{[^}]+\}\}/.test(input.clozeText ?? '')) {
    throw badRequest('挖空卡需要用 {{ }} 标出至少一处挖空内容');
  }
  if (input.type === 'compare') {
    const items = input.compare ?? [];
    if (items.length < 2 || items.some((i) => !i.label?.trim() || !i.content?.trim())) {
      throw badRequest('易混对比卡至少需要两个对比项，并填写名称与内容');
    }
  }
  if (input.type === 'trap') {
    if (!input.trap?.statement?.trim() || !input.trap?.explanation?.trim()) {
      throw badRequest('易错选项卡需要选项表述和原因解释');
    }
    if (!['正确', '错误'].includes(input.trap.verdict)) throw badRequest('请选择该表述的正确或错误');
  }
}

function applyCardFields(db: DB, cardId: number, input: CardInput): void {
  db.prepare(
    `UPDATE cards SET type=?, title=?, front=?, back=?, cloze_text=?, compare=?, trap=?,
      study_requirement=?, content_type=?, edited=1, updated_at=? WHERE id=?`,
  ).run(
    input.type,
    input.title ?? '',
    input.front ?? '',
    input.back ?? '',
    input.clozeText ?? '',
    JSON.stringify(input.compare ?? []),
    input.trap ? JSON.stringify(input.trap) : null,
    input.studyRequirement ?? null,
    input.contentType ?? null,
    nowIso(),
    cardId,
  );
  if (input.knowledgePointIds) {
    db.prepare('DELETE FROM card_knowledge WHERE card_id = ?').run(cardId);
    for (const kpId of new Set(input.knowledgePointIds)) {
      db.prepare('INSERT OR IGNORE INTO card_knowledge (card_id, knowledge_point_id) VALUES (?, ?)').run(cardId, kpId);
    }
  }
  if (input.questionIds) {
    db.prepare('DELETE FROM card_questions WHERE card_id = ?').run(cardId);
    for (const qid of new Set(input.questionIds)) {
      db.prepare('INSERT OR IGNORE INTO card_questions (card_id, question_id) VALUES (?, ?)').run(cardId, qid);
    }
  }
}

export function createCard(db: DB, input: CardInput) {
  validateCard(input);
  return db.transaction(() => {
    const at = nowIso();
    const sourceVersion =
      input.sourceQuestionId && input.sourceKind && input.sourceKind !== 'manual'
        ? currentAnalysisVersion(db, input.sourceQuestionId).version
        : null;
    const info = db
      .prepare(
        `INSERT INTO cards (type, title, front, back, cloze_text, compare, trap, source_question_id, source_annotation_id,
          source_analysis_version, source_kind, edited, study_requirement, content_type, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
      )
      .run(
        input.type,
        input.title ?? '',
        input.front ?? '',
        input.back ?? '',
        input.clozeText ?? '',
        JSON.stringify(input.compare ?? []),
        input.trap ? JSON.stringify(input.trap) : null,
        input.sourceQuestionId ?? null,
        input.sourceAnnotationId ?? null,
        sourceVersion,
        input.sourceKind ?? 'manual',
        input.studyRequirement ?? null,
        input.contentType ?? null,
        at,
        at,
      );
    const id = Number(info.lastInsertRowid);
    if (input.knowledgePointIds) {
      for (const kpId of new Set(input.knowledgePointIds)) {
        db.prepare('INSERT OR IGNORE INTO card_knowledge (card_id, knowledge_point_id) VALUES (?, ?)').run(id, kpId);
      }
    }
    if (input.questionIds) {
      for (const qid of new Set(input.questionIds)) {
        db.prepare('INSERT OR IGNORE INTO card_questions (card_id, question_id) VALUES (?, ?)').run(id, qid);
      }
    }
    return { id };
  })();
}

export function updateCard(db: DB, id: number, input: CardInput) {
  const existing = db.prepare('SELECT * FROM cards WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) throw notFound('背诵卡不存在');
  validateCard(input);
  db.transaction(() => {
    applyCardFields(db, id, input);
  })();
  return getCard(db, id);
}

export function acknowledgeCardSource(db: DB, id: number) {
  const card = db.prepare('SELECT source_question_id FROM cards WHERE id = ?').get(id) as
    | { source_question_id: number | null }
    | undefined;
  if (!card) throw notFound('背诵卡不存在');
  if (card.source_question_id) {
    db.prepare('UPDATE cards SET source_analysis_version = ?, updated_at = ? WHERE id = ?').run(
      currentAnalysisVersion(db, card.source_question_id).version,
      nowIso(),
      id,
    );
  }
  return getCard(db, id);
}

export function deleteCard(db: DB, id: number): void {
  const info = db.prepare('DELETE FROM cards WHERE id = ?').run(id);
  if (info.changes === 0) throw notFound('背诵卡不存在');
}

export function setCardFavorite(db: DB, id: number, favorite: boolean) {
  const info = db.prepare('UPDATE cards SET favorite = ? WHERE id = ?').run(favorite ? 1 : 0, id);
  if (info.changes === 0) throw notFound('背诵卡不存在');
  return { favorite };
}

export function reviewCard(db: DB, id: number, rating: CardRating) {
  if (!['again', 'hard', 'good'].includes(rating)) throw badRequest('复习评价无效');
  const intervals = getCardIntervals(db);
  const card = db.prepare('SELECT id FROM cards WHERE id = ?').get(id);
  if (!card) throw notFound('背诵卡不存在');
  const history = db
    .prepare("SELECT interval_days, rating FROM card_reviews WHERE card_id=? AND rating<>'again' ORDER BY id DESC LIMIT 1")
    .get(id) as { interval_days: number; rating: string } | undefined;
  let intervalDays: number;
  if (rating === 'again') intervalDays = intervals.again;
  else if (rating === 'hard') intervalDays = intervals.hard;
  else {
    const prev = history ? Number(history.interval_days) : 0;
    const next = intervals.good.find((v) => v > prev);
    intervalDays = next ?? intervals.good[intervals.good.length - 1];
  }
  const reviewedAt = nowIso();
  const nextDue = new Date(Date.now() + intervalDays * 86_400_000).toISOString();
  db.prepare(
    'INSERT INTO card_reviews (card_id, rating, reviewed_at, next_due_at, interval_days, prev_interval_days) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, rating, reviewedAt, nextDue, intervalDays, history?.interval_days ?? null);
  return {
    rating,
    intervalDays,
    nextDueAt: nextDue,
    reviewedAt,
    scheduleRule: intervals,
  };
}

export interface CardProgress {
  total: number;
  unseen: number;
  reviewed: number;
  due: number;
  ratings: { again: number; hard: number; good: number };
}

/** 某筛选范围内的复习进度：未复习 / 已复习 / 到期，以及最近一次评级的分布 */
export function cardProgress(db: DB, filter: CardFilter): CardProgress {
  const { sql, params } = cardWhere(filter);
  const row = db
    .prepare(
      `WITH last AS (
         SELECT r.card_id, r.rating, r.next_due_at
         FROM card_reviews r
         JOIN (SELECT card_id, MAX(id) AS mid FROM card_reviews GROUP BY card_id) m ON m.mid = r.id
       )
       SELECT COUNT(*) AS total,
         SUM(CASE WHEN l.card_id IS NULL THEN 1 ELSE 0 END) AS unseen,
         SUM(CASE WHEN l.card_id IS NOT NULL THEN 1 ELSE 0 END) AS reviewed,
         SUM(CASE WHEN l.card_id IS NOT NULL AND l.next_due_at <= ? THEN 1 ELSE 0 END) AS due,
         SUM(CASE WHEN l.rating = 'again' THEN 1 ELSE 0 END) AS again,
         SUM(CASE WHEN l.rating = 'hard' THEN 1 ELSE 0 END) AS hard,
         SUM(CASE WHEN l.rating = 'good' THEN 1 ELSE 0 END) AS good
       FROM cards c LEFT JOIN last l ON l.card_id = c.id
       ${sql}`,
    )
    .get(nowIso(), ...params) as Record<string, number | null>;
  const n = (key: string) => Number(row[key] ?? 0);
  return {
    total: n('total'),
    unseen: n('unseen'),
    reviewed: n('reviewed'),
    due: n('due'),
    ratings: { again: n('again'), hard: n('hard'), good: n('good') },
  };
}

/** 清空某筛选范围内的复习记录（卡片内容不动），返回清掉的条数 */
export function resetCardReviews(db: DB, filter: CardFilter): { cleared: number } {
  const { sql, params } = cardWhere(filter);
  const info = db
    .prepare(`DELETE FROM card_reviews WHERE card_id IN (SELECT c.id FROM cards c ${sql})`)
    .run(...params);
  return { cleared: info.changes };
}

export function cardStats(db: DB) {
  const total = (db.prepare('SELECT COUNT(*) AS n FROM cards').get() as { n: number }).n;
  const due = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM cards c WHERE COALESCE(
          (SELECT r.next_due_at FROM card_reviews r WHERE r.card_id=c.id ORDER BY r.id DESC LIMIT 1), '1970-01-01') <= ?`,
      )
      .get(nowIso()) as { n: number }
  ).n;
  const reviews = db
    .prepare(
      `SELECT rating, COUNT(*) AS n FROM card_reviews WHERE reviewed_at >= ? GROUP BY rating`,
    )
    .all(new Date(Date.now() - 30 * 86_400_000).toISOString()) as { rating: string; n: number }[];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const reviewedToday = (
    db.prepare('SELECT COUNT(*) AS n FROM card_reviews WHERE reviewed_at >= ?').get(today.toISOString()) as {
      n: number;
    }
  ).n;
  return { total, due, reviewedToday, ratingsLast30Days: reviews };
}

export function buildCardDraft(
  db: DB,
  questionId: number,
  quote: string,
  type: CardType,
  annotationId?: number,
): CardInput {
  const q = db
    .prepare('SELECT q.id, q.stem, q.default_analysis, p.full_name FROM questions q JOIN papers p ON p.id=q.paper_id WHERE q.id=?')
    .get(questionId) as { id: number; stem: string; default_analysis: string; full_name: string } | undefined;
  if (!q) throw notFound('题目不存在');
  const kps = db
    .prepare('SELECT knowledge_point_id FROM question_knowledge WHERE question_id=?')
    .all(questionId) as { knowledge_point_id: number }[];
  const base: CardInput = {
    type,
    sourceQuestionId: questionId,
    sourceAnnotationId: annotationId ?? null,
    sourceKind: annotationId ? 'annotation' : 'analysis',
    knowledgePointIds: kps.map((k) => k.knowledge_point_id),
    questionIds: [questionId],
  };
  const shortStem = q.stem.length > 48 ? `${q.stem.slice(0, 48)}…` : q.stem;
  if (type === 'qa') {
    return {
      ...base,
      type,
      title: `${q.full_name} · 第 ${q.id} 题要点`,
      front: `【${shortStem}】\n这道题涉及的解析要点是什么？`,
      back: quote,
      studyRequirement: 'memorize',
      contentType: 'knowledge',
    };
  }
  if (type === 'cloze') {
    return {
      ...base,
      type,
      title: `${q.full_name} · 挖空记忆`,
      clozeText: (() => {
        let count = 0;
        return quote.replace(/[\u4e00-\u9fa5]{2,12}/g, (m) => {
          if (count >= 3 || m.length < 4) return m;
          count += 1;
          return `{{${m}}}`;
        });
      })(),
      front: '补全下面被遮挡的内容',
      studyRequirement: 'memorize',
      contentType: 'knowledge',
    };
  }
  if (type === 'compare') {
    return {
      ...base,
      type,
      title: `${q.full_name} · 易混对比`,
      compare: [
        { label: '概念 / 观点 A', content: quote, basis: '' },
        { label: '概念 / 观点 B', content: '', basis: '' },
      ],
      studyRequirement: 'understand',
      contentType: 'confusion',
    };
  }
  return {
    ...base,
    type,
    title: `${q.full_name} · 易错选项`,
    trap: {
      statement: quote,
      verdict: '错误',
      explanation: '（补充该表述错误或正确的原因）',
      correction: '',
    },
    studyRequirement: 'understand',
    contentType: 'wrong_option',
  };
}

export function updateSuggestion(db: DB, id: number) {
  const row = db.prepare('SELECT * FROM cards WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) throw notFound('背诵卡不存在');
  if (!row.source_question_id) return { needsUpdate: false, suggested: null };
  const current = currentAnalysisVersion(db, row.source_question_id as number);
  if (!row.source_analysis_version || current.version === row.source_analysis_version) {
    return { needsUpdate: false, suggested: null };
  }
  return {
    needsUpdate: true,
    suggested: {
      version: current.version,
      text: current.text,
      preview: current.text.slice(0, 400),
    },
  };
}

export function relatedCardsForQuestion(db: DB, questionId: number) {
  const rows = db
    .prepare(
      `SELECT c.* FROM cards c WHERE c.source_question_id=? OR c.id IN (SELECT card_id FROM card_questions WHERE question_id=?)
       ORDER BY c.id`,
    )
    .all(questionId) as Record<string, unknown>[];
  return rows.map((r) => cardBase(db, r));
}
