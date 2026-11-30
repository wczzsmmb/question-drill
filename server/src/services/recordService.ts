import { type DB, nowIso } from '../db/index.js';
import { notFound } from '../lib/http.js';
import { uid } from '../lib/scope.js';

export interface RecordFilter {
  paperId?: number;
  collectionId?: number;
  kind?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

export const KIND_LABELS: Record<string, string> = {
  full: '整卷练习',
  mistakes: '错题练习',
  custom: '专项练习',
};

const SUMMARY_SELECT = `
  SELECT s.*, p.full_name AS paper_name, c.name AS collection_name,
    (SELECT COUNT(*) FROM practice_session_questions q WHERE q.session_id = s.id) AS total,
    (SELECT COUNT(*) FROM practice_session_questions q WHERE q.session_id = s.id AND q.submitted_at IS NOT NULL) AS submitted_count,
    (SELECT COUNT(*) FROM practice_session_questions q WHERE q.session_id = s.id AND ((q.answer IS NOT NULL AND q.answer <> '[]') OR (q.draft IS NOT NULL AND q.draft <> '[]'))) AS answered_count,
    (SELECT COUNT(*) FROM practice_session_questions q WHERE q.session_id = s.id AND q.result = 'correct') AS correct_count,
    (SELECT COUNT(*) FROM practice_session_questions q WHERE q.session_id = s.id AND q.result = 'wrong') AS wrong_count,
    (SELECT COUNT(*) FROM practice_session_questions q WHERE q.session_id = s.id AND q.result = 'unanswered') AS unanswered_count,
    (SELECT COUNT(*) FROM practice_session_questions q WHERE q.session_id = s.id AND (q.draft IS NOT NULL AND q.draft <> '[]')) AS draft_count
  FROM practice_sessions s
  LEFT JOIN papers p ON p.id = s.paper_id
  LEFT JOIN collections c ON c.id = COALESCE(s.collection_id, p.collection_id)
`;

export function sessionSummary(db: DB, id: number) {
  const row = db.prepare(`${SUMMARY_SELECT} WHERE s.id = ? AND s.user_id = ${uid()}`).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw notFound('练习记录不存在');
  return serializeSummary(row);
}

export function serializeSummary(row: Record<string, unknown>) {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    paperId: row.paper_id,
    collectionId: row.collection_id,
    paperName: row.paper_name,
    collectionName: row.collection_name,
    sequenceNumber: row.sequence_number,
    feedback: row.feedback,
    questionOrder: row.question_order,
    optionOrder: row.option_order,
    questionType: row.question_type,
    scope: row.scope,
    durationMinutes: row.duration_minutes,
    status: row.status,
    isGraded: !!row.is_graded,
    score: row.score,
    maxScore: row.max_score,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    elapsedMs: row.elapsed_ms,
    lastPosition: row.last_position,
    version: row.version,
    total: row.total ?? 0,
    submittedCount: row.submitted_count ?? 0,
    correctCount: row.correct_count ?? 0,
    wrongCount: row.wrong_count ?? 0,
    unansweredCount: row.unanswered_count ?? 0,
    draftCount: row.draft_count ?? 0,
    answeredCount: row.answered_count ?? 0,
  };
}

export function listRecords(db: DB, filter: RecordFilter) {
  const where: string[] = [`s.user_id = ${uid()}`];
  const params: unknown[] = [];
  if (filter.paperId) {
    where.push('s.paper_id = ?');
    params.push(filter.paperId);
  }
  if (filter.collectionId) {
    where.push('COALESCE(s.collection_id, p.collection_id) = ?');
    params.push(filter.collectionId);
  }
  if (filter.kind && filter.kind !== 'all') {
    where.push('s.kind = ?');
    params.push(filter.kind);
  }
  if (filter.status && filter.status !== 'all') {
    where.push('s.status = ?');
    params.push(filter.status);
  }
  const pageSize = Math.min(Math.max(filter.pageSize ?? 20, 1), 100);
  const page = Math.max(filter.page ?? 1, 1);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM practice_sessions s LEFT JOIN papers p ON p.id = s.paper_id ${whereSql}`,
      )
      .get(...params) as { n: number }
  ).n;
  const rows = db
    .prepare(`${SUMMARY_SELECT} ${whereSql} ORDER BY s.started_at DESC, s.id DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[];
  return {
    items: rows.map(serializeSummary),
    total,
    page,
    pageSize,
    hasMore: page * pageSize < total,
  };
}

export function paperSessionOverview(db: DB, paperId: number) {
  const groups = (['full', 'mistakes', 'custom'] as const).map((kind) => {
    const total = (
      db.prepare('SELECT COUNT(*) AS n FROM practice_sessions WHERE paper_id = ? AND kind = ? AND user_id = ?').get(paperId, kind, uid()) as {
        n: number;
      }
    ).n;
    const inProgress = (
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM practice_sessions WHERE paper_id = ? AND kind = ? AND status = 'in_progress' AND user_id = ?",
        )
        .get(paperId, kind, uid()) as { n: number }
    ).n;
    const items = db
      .prepare(`${SUMMARY_SELECT} WHERE s.user_id = ${uid()} AND s.paper_id = ? AND s.kind = ? ORDER BY s.sequence_number DESC LIMIT 5`)
      .all(paperId, kind) as Record<string, unknown>[];
    return { kind, label: KIND_LABELS[kind], total, inProgress, items: items.map(serializeSummary) };
  });
  const fullScores = db
    .prepare(
      `SELECT score, max_score, completed_at FROM practice_sessions
       WHERE paper_id = ? AND kind = 'full' AND status = 'completed' AND is_graded = 1 AND user_id = ${uid()}
       ORDER BY completed_at DESC`,
    )
    .all(paperId);
  return { groups, fullScores };
}

export function recentActivity(db: DB, limit = 5) {
  const rows = db
    .prepare(`${SUMMARY_SELECT} WHERE s.status = 'completed' AND s.user_id = ${uid()} ORDER BY s.completed_at DESC, s.id DESC LIMIT ?`)
    .all(limit) as Record<string, unknown>[];
  return rows.map(serializeSummary);
}

export function touchSession(db: DB, id: number) {
  db.prepare('UPDATE practice_sessions SET version = version + 1 WHERE id = ? AND user_id = ?').run(id, uid());
}

export function completedAtNow() {
  return nowIso();
}
