import { type DB } from '../db/index.js';
import { uid } from '../lib/scope.js';
import { cardStats } from './cardService.js';

export function overview(db: DB) {
  const counts = {
    collections: (db.prepare('SELECT COUNT(*) AS n FROM collections').get() as { n: number }).n,
    papers: (db.prepare('SELECT COUNT(*) AS n FROM papers').get() as { n: number }).n,
    questions: (db.prepare('SELECT COUNT(*) AS n FROM questions').get() as { n: number }).n,
    cards: (db.prepare('SELECT COUNT(*) AS n FROM cards').get() as { n: number }).n,
    attempts: (db.prepare(`SELECT COUNT(*) AS n FROM question_attempts WHERE user_id = ${uid()}`).get() as { n: number }).n,
    sessions: (db.prepare(`SELECT COUNT(*) AS n FROM practice_sessions WHERE user_id = ${uid()}`).get() as { n: number }).n,
  };

  const fullScores = db
    .prepare(
      `SELECT s.id, s.title, s.sequence_number, s.score, s.max_score, s.completed_at, s.elapsed_ms,
        (SELECT COUNT(*) FROM practice_session_questions q WHERE q.session_id=s.id AND q.result='correct') AS correct,
        (SELECT COUNT(*) FROM practice_session_questions q WHERE q.session_id=s.id AND q.result='wrong') AS wrong,
        (SELECT COUNT(*) FROM practice_session_questions q WHERE q.session_id=s.id AND q.result='unanswered') AS unanswered
       FROM practice_sessions s
       WHERE s.kind='full' AND s.status='completed' AND s.is_graded=1 AND s.user_id = ${uid()}
       ORDER BY s.completed_at DESC LIMIT 60`,
    )
    .all();

  const byKindType = db
    .prepare(
      `SELECT s.kind, q.type, COUNT(*) AS attempts,
        SUM(CASE WHEN q.result='correct' THEN 1 ELSE 0 END) AS correct,
        SUM(CASE WHEN q.result='wrong' THEN 1 ELSE 0 END) AS wrong,
        SUM(CASE WHEN q.result='unanswered' THEN 1 ELSE 0 END) AS unanswered
       FROM practice_session_questions q JOIN practice_sessions s ON s.id=q.session_id
       WHERE s.status='completed' AND s.user_id = ${uid()}
       GROUP BY s.kind, q.type ORDER BY s.kind, q.type`,
    )
    .all();

  const repeatedErrors = db
    .prepare(
      `SELECT a.question_id, q.stem, q.type, q.number, p.full_name AS paper_name, p.id AS paper_id,
        COUNT(*) AS attempt_count,
        SUM(CASE WHEN a.result='wrong' THEN 1 ELSE 0 END) AS wrong_count,
        MAX(a.answered_at) AS last_wrong_at,
        (SELECT GROUP_CONCAT(k.name, '、') FROM question_knowledge qk JOIN knowledge_points k ON k.id=qk.knowledge_point_id WHERE qk.question_id=q.id) AS kp_names
       FROM question_attempts a JOIN questions q ON q.id=a.question_id JOIN papers p ON p.id=q.paper_id
       WHERE a.user_id = ${uid()}
       GROUP BY a.question_id HAVING wrong_count >= 2
       ORDER BY wrong_count DESC, last_wrong_at DESC LIMIT 20`,
    )
    .all();

  const kpErrors = db
    .prepare(
      `SELECT k.id, k.name, k.category,
        COUNT(a.id) AS attempts,
        SUM(CASE WHEN a.result='wrong' THEN 1 ELSE 0 END) AS wrong,
        SUM(CASE WHEN a.result='unanswered' THEN 1 ELSE 0 END) AS unanswered,
        COUNT(DISTINCT a.question_id) AS question_count
       FROM question_attempts a
       JOIN question_knowledge qk ON qk.question_id=a.question_id
       JOIN knowledge_points k ON k.id=qk.knowledge_point_id
       WHERE a.user_id = ${uid()}
       GROUP BY k.id ORDER BY wrong DESC, attempts DESC`,
    )
    .all();

  const selfLatest = db
    .prepare(
      `SELECT sa.level, COUNT(*) AS n FROM self_assessments sa
       JOIN (SELECT question_id, MAX(id) AS mid FROM self_assessments WHERE user_id = ${uid()} GROUP BY question_id) x ON x.mid=sa.id
       WHERE sa.user_id = ${uid()}
       GROUP BY sa.level`,
    )
    .all();

  const sessionsByKind = db
    .prepare(`SELECT kind, status, COUNT(*) AS n FROM practice_sessions WHERE user_id = ${uid()} GROUP BY kind, status`)
    .all();

  const daily = db
    .prepare(
      `SELECT substr(answered_at, 1, 10) AS day, COUNT(*) AS attempts,
        SUM(CASE WHEN result='correct' THEN 1 ELSE 0 END) AS correct
       FROM question_attempts WHERE user_id = ${uid()} GROUP BY day ORDER BY day DESC LIMIT 14`,
    )
    .all();

  return {
    counts,
    fullScores,
    byKindType,
    repeatedErrors,
    kpErrors,
    selfLatest,
    sessionsByKind,
    practiceDaily: daily,
    cards: cardStats(db),
  };
}
