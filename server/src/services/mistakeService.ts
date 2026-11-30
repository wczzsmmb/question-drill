import { type DB, nowIso } from '../db/index.js';
import { notFound, parseJson } from '../lib/http.js';
import { uid } from '../lib/scope.js';
import type { SelfLevel } from '../types.js';

export interface MistakeFilter {
  collectionId?: number;
  paperId?: number;
  knowledgePointId?: number;
  chapter?: string;
  questionType?: 'single' | 'multi' | 'all';
  minErrors?: number;
  selfLevel?: SelfLevel | null;
  includeLucky?: boolean;
  includeDontKnow?: boolean;
  includeUnanswered?: boolean;
  includeArchived?: boolean;
  sessionId?: number;
  search?: string;
  favorite?: boolean;
  page?: number;
  pageSize?: number;
}

function attemptScope(filter: MistakeFilter): { sql: string; params: unknown[] } {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (filter.paperId) {
    cond.push('a.paper_id = ?');
    params.push(filter.paperId);
  }
  if (filter.collectionId) {
    cond.push('a.paper_id IN (SELECT id FROM papers WHERE collection_id = ?)');
    params.push(filter.collectionId);
  }
  if (filter.sessionId) {
    cond.push('a.session_id = ?');
    params.push(filter.sessionId);
  }
  return { sql: cond.length ? ` AND ${cond.join(' AND ')}` : '', params };
}

function buildWhere(filter: MistakeFilter): { where: string; params: unknown[] } {
  const scope = attemptScope(filter);
  const cond: string[] = [];
  const params: unknown[] = [];
  const inclusions: string[] = [`agg.wrong_count > 0`];
  if (filter.includeLucky) inclusions.push(`COALESCE(self.level, '') = 'lucky'`);
  if (filter.includeDontKnow) inclusions.push(`COALESCE(self.level, '') = 'dont_know'`);
  if (filter.includeUnanswered) inclusions.push(`agg.unanswered_count > 0`);
  if (filter.selfLevel) {
    cond.push('self.level = ?');
    params.push(filter.selfLevel);
  } else {
    cond.push(`(${inclusions.join(' OR ')})`);
  }
  if (filter.knowledgePointId) {
    cond.push(
      'EXISTS (SELECT 1 FROM question_knowledge qk WHERE qk.question_id = q.id AND qk.knowledge_point_id = ?)',
    );
    params.push(filter.knowledgePointId);
  }
  if (filter.chapter) {
    cond.push(
      'EXISTS (SELECT 1 FROM question_knowledge qk JOIN knowledge_points k ON k.id = qk.knowledge_point_id WHERE qk.question_id = q.id AND k.category = ?)',
    );
    params.push(filter.chapter);
  }
  if (filter.questionType && filter.questionType !== 'all') {
    cond.push('q.type = ?');
    params.push(filter.questionType);
  }
  if (filter.minErrors && filter.minErrors > 0) {
    cond.push('agg.wrong_count >= ?');
    params.push(filter.minErrors);
  }
  if (filter.favorite)
    cond.push(`EXISTS (SELECT 1 FROM question_favorites f WHERE f.user_id = ${uid()} AND f.question_id = q.id)`);
  if (filter.search?.trim()) {
    cond.push('(q.stem LIKE ? OR p.full_name LIKE ?)');
    const like = `%${filter.search.trim()}%`;
    params.push(like, like);
  }
  if (!filter.includeArchived) {
    cond.push(
      `(ma.question_id IS NULL OR (glw.last_wrong_at IS NOT NULL AND glw.last_wrong_at > ma.archived_at))`,
    );
  }
  return { where: cond.join(' AND '), params };
}

function baseCte(scopeSql: string, sessionId?: number): { sql: string; params: number[] } {
  const assessmentSql = sessionId
    ? `SELECT sa.question_id, sa.level, sa.created_at, sa.id AS rid FROM self_assessments sa
        JOIN (SELECT session_question_id, MAX(id) AS mid FROM self_assessments WHERE session_id = ? AND user_id = ${uid()} GROUP BY session_question_id) latest
          ON latest.mid = sa.id`
    : `SELECT sa.question_id, sa.level, sa.created_at, sa.id AS rid FROM self_assessments sa
        JOIN (SELECT question_id, MAX(id) AS mid FROM self_assessments WHERE user_id = ${uid()} GROUP BY question_id) latest ON latest.mid = sa.id`;
  // 标记表（试题详情页直接改的自评）优先于练习里的自评
  const selfSql = `self AS (
        SELECT question_id, level, created_at FROM (
          SELECT question_id, level, created_at,
            ROW_NUMBER() OVER (PARTITION BY question_id ORDER BY src DESC, created_at DESC, rid DESC) AS rn
          FROM (
            SELECT question_id, level, updated_at AS created_at, 1 AS src, 0 AS rid FROM question_marks WHERE user_id = ${uid()}
            UNION ALL
            SELECT question_id, level, created_at, 0 AS src, rid FROM (${assessmentSql})
          )
        ) WHERE rn = 1
      )`;
  return {
    sql: `
WITH agg AS (
  SELECT a.question_id,
    COUNT(*) AS attempt_count,
    SUM(CASE WHEN a.result = 'wrong' THEN 1 ELSE 0 END) AS wrong_count,
    SUM(CASE WHEN a.result = 'unanswered' THEN 1 ELSE 0 END) AS unanswered_count,
    SUM(CASE WHEN a.result = 'correct' THEN 1 ELSE 0 END) AS correct_count,
    MAX(a.answered_at) AS last_attempt_at,
    MAX(CASE WHEN a.result = 'wrong' THEN a.answered_at END) AS last_wrong_at
  FROM question_attempts a WHERE a.user_id = ${uid()}${scopeSql}
  GROUP BY a.question_id
),
${selfSql},
glw AS (
  SELECT a.question_id, MAX(a.answered_at) AS last_wrong_at FROM question_attempts a
  WHERE a.result = 'wrong' AND a.user_id = ${uid()} GROUP BY a.question_id
)
`,
    params: sessionId ? [sessionId] : [],
  };
}

export function listMistakes(db: DB, filter: MistakeFilter) {
  const scope = attemptScope(filter);
  const { where, params } = buildWhere(filter);
  const page = Math.max(filter.page ?? 1, 1);
  const pageSize = Math.min(Math.max(filter.pageSize ?? 20, 1), 100);
  const fromSql = `
    FROM agg
    JOIN questions q ON q.id = agg.question_id
    JOIN papers p ON p.id = q.paper_id
    JOIN collections c ON c.id = p.collection_id
    LEFT JOIN self ON self.question_id = q.id
    LEFT JOIN mistake_notes mn ON mn.user_id = ${uid()} AND mn.question_id = q.id
    LEFT JOIN mistake_archives ma ON ma.user_id = ${uid()} AND ma.question_id = q.id
    LEFT JOIN glw ON glw.question_id = q.id
  `;
  const cte = baseCte(scope.sql, filter.sessionId);
  const total = (
    db
      .prepare(`${cte.sql} SELECT COUNT(*) AS n ${fromSql} WHERE ${where}`)
      .get(...scope.params, ...cte.params, ...params) as { n: number }
  ).n;
  const rows = db
    .prepare(
      `${cte.sql}
       SELECT q.id AS question_id, q.stem, q.image_url, q.number, q.type, q.score,
         p.id AS paper_id, p.full_name AS paper_name, p.collection_id, c.name AS collection_name,
         agg.*, self.level AS self_level, mn.content AS note, ma.archived_at,
         (SELECT GROUP_CONCAT(k.name, '、') FROM question_knowledge qk JOIN knowledge_points k ON k.id = qk.knowledge_point_id WHERE qk.question_id = q.id) AS kp_names
       ${fromSql}
       WHERE ${where}
       ORDER BY agg.wrong_count DESC, agg.last_wrong_at DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...scope.params, ...cte.params, ...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[];

  const items = rows.map((r) => enrichMistake(db, r));
  return { items, total, page, pageSize, hasMore: page * pageSize < total };
}

export function selectMistakeQuestionIds(db: DB, filter: MistakeFilter): number[] {
  const scope = attemptScope(filter);
  const { where, params } = buildWhere(filter);
  const cte = baseCte(scope.sql, filter.sessionId);
  const rows = db
    .prepare(
      `${cte.sql}
       SELECT q.id AS question_id FROM agg
       JOIN questions q ON q.id = agg.question_id
       JOIN papers p ON p.id = q.paper_id
       LEFT JOIN self ON self.question_id = q.id
       LEFT JOIN mistake_notes mn ON mn.user_id = ${uid()} AND mn.question_id = q.id
       LEFT JOIN mistake_archives ma ON ma.user_id = ${uid()} AND ma.question_id = q.id
       LEFT JOIN glw ON glw.question_id = q.id
       WHERE ${where}
       ORDER BY agg.wrong_count DESC, agg.last_wrong_at DESC`,
    )
    .all(...scope.params, ...cte.params, ...params) as { question_id: number }[];
  return rows.map((r) => r.question_id);
}

export function listQuestions(db: DB, filter: MistakeFilter & { wrongOnly?: boolean; includeAll?: boolean }) {
  const cte = baseCte('', undefined);
  const cond: string[] = [];
  const params: unknown[] = [];
  if (filter.selfLevel) {
    cond.push('self.level = ?');
    params.push(filter.selfLevel);
  } else if (filter.wrongOnly !== false) {
    cond.push('COALESCE(agg.wrong_count, 0) > 0');
  }
  if (filter.includeUnanswered) cond.push('COALESCE(agg.unanswered_count, 0) > 0');
  if (filter.paperId) {
    cond.push('p.id = ?');
    params.push(filter.paperId);
  }
  if (filter.collectionId) {
    cond.push('p.collection_id = ?');
    params.push(filter.collectionId);
  }
  if (filter.chapter) {
    cond.push(
      'EXISTS (SELECT 1 FROM question_knowledge qk JOIN knowledge_points k ON k.id = qk.knowledge_point_id WHERE qk.question_id = q.id AND k.category = ?)',
    );
    params.push(filter.chapter);
  }
  if (filter.knowledgePointId) {
    cond.push(
      'EXISTS (SELECT 1 FROM question_knowledge qk WHERE qk.question_id = q.id AND qk.knowledge_point_id = ?)',
    );
    params.push(filter.knowledgePointId);
  }
  if (filter.questionType && filter.questionType !== 'all') {
    cond.push('q.type = ?');
    params.push(filter.questionType);
  }
  if (filter.search?.trim()) {
    cond.push('(q.stem LIKE ? OR p.full_name LIKE ?)');
    const like = `%${filter.search.trim()}%`;
    params.push(like, like);
  }
  if (filter.favorite)
    cond.push(`EXISTS (SELECT 1 FROM question_favorites f WHERE f.user_id = ${uid()} AND f.question_id = q.id)`);
  if (!filter.includeArchived) {
    cond.push('(ma.question_id IS NULL OR (glw.last_wrong_at IS NOT NULL AND glw.last_wrong_at > ma.archived_at))');
  }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  const page = Math.max(filter.page ?? 1, 1);
  const pageSize = Math.min(Math.max(filter.pageSize ?? 20, 1), 100);
  const fromSql = `
    FROM questions q
    JOIN papers p ON p.id = q.paper_id
    JOIN collections c ON c.id = p.collection_id
    LEFT JOIN agg ON agg.question_id = q.id
    LEFT JOIN self ON self.question_id = q.id
    LEFT JOIN mistake_notes mn ON mn.user_id = ${uid()} AND mn.question_id = q.id
    LEFT JOIN mistake_archives ma ON ma.user_id = ${uid()} AND ma.question_id = q.id
    LEFT JOIN glw ON glw.question_id = q.id
  `;
  const total = (
    db
      .prepare(`${cte.sql} SELECT COUNT(*) AS n ${fromSql} ${where}`)
      .get(...cte.params, ...params) as { n: number }
  ).n;
  const rows = db
    .prepare(
      `${cte.sql}
       SELECT q.id AS question_id, q.stem, q.image_url, q.number, q.type, q.score,
         CASE WHEN EXISTS (SELECT 1 FROM question_favorites f WHERE f.user_id = ${uid()} AND f.question_id = q.id) THEN 1 ELSE 0 END AS favorite,
         p.id AS paper_id, p.full_name AS paper_name, p.collection_id, c.name AS collection_name,
         COALESCE(agg.attempt_count, 0) AS attempt_count,
         COALESCE(agg.wrong_count, 0) AS wrong_count,
         COALESCE(agg.unanswered_count, 0) AS unanswered_count,
         COALESCE(agg.correct_count, 0) AS correct_count,
         agg.last_attempt_at, agg.last_wrong_at,
         self.level AS self_level, mn.content AS note, ma.archived_at,
         (SELECT GROUP_CONCAT(k.name, '、') FROM question_knowledge qk JOIN knowledge_points k ON k.id = qk.knowledge_point_id WHERE qk.question_id = q.id) AS kp_names
       ${fromSql}
       ${where}
       ORDER BY p.id, q.number, q.id
       LIMIT ? OFFSET ?`,
    )
    .all(...cte.params, ...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[];
  return { items: rows.map((r) => enrichMistake(db, r)), total, page, pageSize, hasMore: page * pageSize < total };
}

function enrichMistake(db: DB, r: Record<string, unknown>) {
  const questionId = r.question_id as number;
  const latest = db
    .prepare(
      `SELECT a.session_id AS sessionId, a.question_version_id, a.answer, a.correct, a.result, a.missed, a.extra,
        a.answered_at AS answeredAt, s.title AS sessionTitle, s.kind AS sessionKind, s.sequence_number AS sessionSequence
       FROM question_attempts a JOIN practice_sessions s ON s.id = a.session_id AND s.user_id = ${uid()}
       WHERE a.user_id = ${uid()} AND a.question_id = ? ORDER BY a.answered_at DESC, a.id DESC LIMIT 1`,
    )
    .get(questionId) as Record<string, unknown> | undefined;
  const optionRows = db
    .prepare('SELECT id, label FROM options WHERE question_id = ?')
    .all(questionId) as { id: number; label: string }[];
  let labelMap = new Map(optionRows.map((o) => [o.id, o.label]));
  if (latest?.question_version_id) {
    const version = db.prepare('SELECT snapshot FROM question_versions WHERE id = ?').get(latest.question_version_id) as
      | { snapshot: string }
      | undefined;
    if (version) {
      const snapshot = parseJson<{ options?: { id: number; label: string }[] }>(version.snapshot, {});
      if (snapshot.options?.length) {
        labelMap = new Map(snapshot.options.map((o) => [o.id, o.label]));
      }
    }
  }
  const labels = (ids: unknown) => parseJson<number[]>(ids as string, []).map((id) => labelMap.get(id) ?? String(id));
  const kpNames = typeof r.kp_names === 'string' ? r.kp_names.split('、') : [];
  const paperId = r.paper_id as number;
  return {
    questionId,
    stem: r.stem,
    imageUrl: r.image_url,
    number: r.number,
    type: r.type,
    score: r.score,
    paperId,
    paperName: r.paper_name,
    collectionId: r.collection_id,
    collectionName: r.collection_name,
    attemptCount: r.attempt_count,
    wrongCount: r.wrong_count,
    unansweredCount: r.unanswered_count,
    correctCount: r.correct_count,
    lastAttemptAt: r.last_attempt_at,
    lastWrongAt: r.last_wrong_at,
    selfLevel: r.self_level ?? null,
    note: r.note ?? '',
    archivedAt: r.archived_at ?? null,
    favorite: !!r.favorite,
    kpNames,
    latest: latest
      ? {
          sessionId: latest.sessionId,
          sessionTitle: latest.sessionTitle,
          sessionKind: latest.sessionKind,
          sessionSequence: latest.sessionSequence,
          answerLabels: labels(latest.answer),
          correctLabels: labels(latest.correct),
          result: latest.result,
          missedLabels: labels(latest.missed),
          extraLabels: labels(latest.extra),
          answeredAt: latest.answeredAt,
        }
      : null,
  };
}

export function questionHistory(db: DB, questionId: number) {
  const question = db
    .prepare(
      `SELECT q.id, q.stem, q.number, q.type,
         CASE WHEN EXISTS (SELECT 1 FROM question_favorites f WHERE f.user_id = ${uid()} AND f.question_id = q.id) THEN 1 ELSE 0 END AS favorite,
         p.full_name AS paper_name, p.id AS paper_id
       FROM questions q JOIN papers p ON p.id=q.paper_id WHERE q.id = ?`,
    )
    .get(questionId) as Record<string, unknown> | undefined;
  if (!question) throw notFound('题目不存在');
  const options = db
    .prepare('SELECT id, label, content, is_correct FROM options WHERE question_id = ? ORDER BY sort_order, id')
    .all(questionId) as { id: number; label: string; content: string; is_correct: number }[];
  const labelMap = new Map(options.map((o) => [o.id, o.label]));
  const attempts = db
    .prepare(
      `SELECT a.id, a.question_version_id, a.answer, a.correct, a.result, a.missed, a.extra, a.answered_at,
        s.id AS sessionId, s.title AS sessionTitle, s.kind, s.sequence_number, s.feedback, s.status AS sessionStatus,
        (SELECT sa.level FROM self_assessments sa WHERE sa.session_question_id = a.session_question_id AND sa.user_id = ${uid()} ORDER BY sa.id DESC LIMIT 1) AS self_level
       FROM question_attempts a JOIN practice_sessions s ON s.id = a.session_id AND s.user_id = ${uid()}
       WHERE a.user_id = ${uid()} AND a.question_id = ? ORDER BY a.answered_at DESC, a.id DESC`,
    )
    .all(questionId) as Record<string, unknown>[];
  const labels = (ids: unknown) =>
    parseJson<number[]>(ids as string, []).map((id) => labelMap.get(id) ?? String(id));
  const versionLabels = new Map<number, Map<number, string>>();
  const labelsForVersion = (versionId: number, ids: unknown) => {
    let map = versionLabels.get(versionId);
    if (!map) {
      const version = db.prepare('SELECT snapshot FROM question_versions WHERE id = ?').get(versionId) as
        | { snapshot: string }
        | undefined;
      const snapshot = version
        ? parseJson<{ options?: { id: number; label: string }[] }>(version.snapshot, {})
        : {};
      map = new Map((snapshot.options ?? []).map((o) => [o.id, o.label]));
      versionLabels.set(versionId, map);
    }
    return parseJson<number[]>(ids as string, []).map((id) => map!.get(id) ?? labelMap.get(id) ?? String(id));
  };
  const note = db.prepare('SELECT content FROM mistake_notes WHERE user_id = ? AND question_id = ?').get(uid(), questionId) as
    | { content: string }
    | undefined;
  const archive = db.prepare('SELECT archived_at FROM mistake_archives WHERE user_id = ? AND question_id = ?').get(uid(), questionId) as
    | { archived_at: string }
    | undefined;
  const kps = db
    .prepare(
      'SELECT k.id, k.name, k.category FROM knowledge_points k JOIN question_knowledge qk ON qk.knowledge_point_id=k.id WHERE qk.question_id=? ORDER BY k.name',
    )
    .all(questionId);
  const mark = db.prepare('SELECT level FROM question_marks WHERE user_id = ? AND question_id = ?').get(uid(), questionId) as
    | { level: string | null }
    | undefined;
  return {
    question: { ...question, options: options.map((o) => ({ ...o, is_correct: !!o.is_correct })) },
    selfLevel: (mark?.level ?? (attempts[0]?.self_level as string | null) ?? null) as SelfLevel | null,
    favorite: !!question.favorite,
    attempts: attempts.map((a) => ({
      id: a.id,
      sessionId: a.sessionId,
      sessionTitle: a.sessionTitle,
      kind: a.kind,
      sequenceNumber: a.sequence_number,
      feedback: a.feedback,
      answeredAt: a.answered_at,
      answerLabels: labelsForVersion(a.question_version_id as number, a.answer),
      correctLabels: labelsForVersion(a.question_version_id as number, a.correct),
      missedLabels: labelsForVersion(a.question_version_id as number, a.missed),
      extraLabels: labelsForVersion(a.question_version_id as number, a.extra),
      result: a.result,
      selfLevel: a.self_level ?? null,
    })),
    note: note?.content ?? '',
    archivedAt: archive?.archived_at ?? null,
    knowledgePoints: kps,
  };
}

export function getMistakeStats(db: DB, filter: MistakeFilter) {
  const scope = attemptScope(filter);
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT a.question_id) AS question_count,
        COUNT(*) AS attempt_count,
        SUM(CASE WHEN a.result='wrong' THEN 1 ELSE 0 END) AS wrong_count,
        SUM(CASE WHEN a.result='unanswered' THEN 1 ELSE 0 END) AS unanswered_count
       FROM question_attempts a WHERE a.user_id = ${uid()}${scope.sql}`,
    )
    .get(...scope.params) as Record<string, number>;
  return row;
}

export function saveMistakeNote(db: DB, questionId: number, content: string) {
  const q = db.prepare('SELECT id FROM questions WHERE id = ?').get(questionId);
  if (!q) throw notFound('题目不存在');
  if (!content.trim()) {
    db.prepare('DELETE FROM mistake_notes WHERE user_id = ? AND question_id = ?').run(uid(), questionId);
    return { content: '' };
  }
  db.prepare(
    `INSERT INTO mistake_notes (user_id, question_id, content, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, question_id) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at`,
  ).run(uid(), questionId, content, nowIso());
  return { content };
}

export function saveQuestionSelfLevel(db: DB, questionId: number, level: SelfLevel | null) {
  const q = db.prepare('SELECT id FROM questions WHERE id = ?').get(questionId);
  if (!q) throw notFound('题目不存在');
  if (level === null) {
    db.prepare('DELETE FROM question_marks WHERE user_id = ? AND question_id = ?').run(uid(), questionId);
    return { level: null };
  }
  db.prepare(
    `INSERT INTO question_marks (user_id, question_id, level, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, question_id) DO UPDATE SET level=excluded.level, updated_at=excluded.updated_at`,
  ).run(uid(), questionId, level, nowIso());
  return { level };
}

export function archiveMistake(db: DB, questionId: number, archived: boolean) {
  const q = db.prepare('SELECT id FROM questions WHERE id = ?').get(questionId);
  if (!q) throw notFound('题目不存在');
  if (archived) {
    db.prepare(
      'INSERT INTO mistake_archives (user_id, question_id, archived_at) VALUES (?, ?, ?) ON CONFLICT(user_id, question_id) DO UPDATE SET archived_at=excluded.archived_at',
    ).run(uid(), questionId, nowIso());
  } else {
    db.prepare('DELETE FROM mistake_archives WHERE user_id = ? AND question_id = ?').run(uid(), questionId);
  }
  return { archived };
}
