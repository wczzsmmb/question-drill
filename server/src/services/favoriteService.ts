import { type DB, nowIso } from '../db/index.js';
import { notFound } from '../lib/http.js';
import { uid } from '../lib/scope.js';

/**
 * 收藏按「题–知识点」连通块为单位：
 * 一道题收藏了，它关联的知识点（卡）一起收藏；一个知识点收藏了，
 * 关联的题目一起收藏，那些题目的其他知识点也一起收藏（传递闭包）。
 * 取消收藏同样作用于整块，保证两边状态始终一致。
 */
export interface FavoriteResult {
  favorite: boolean;
  questions: number[];
  cards: number[];
}

function component(db: DB, seed: { kind: 'q' | 'c'; id: number }): { questions: number[]; cards: number[] } {
  const rows = db
    .prepare(
      `WITH RECURSIVE node(kind, id) AS (
         SELECT ?, ?
         UNION
         SELECT 'c', cq.card_id FROM card_questions cq JOIN node n ON n.kind='q' AND n.id=cq.question_id
         UNION
         SELECT 'c', c.id FROM cards c JOIN node n ON n.kind='q' AND n.id=c.source_question_id WHERE c.source_question_id IS NOT NULL
         UNION
         SELECT 'q', cq.question_id FROM card_questions cq JOIN node n ON n.kind='c' AND n.id=cq.card_id
         UNION
         SELECT 'q', c.source_question_id FROM cards c JOIN node n ON n.kind='c' AND n.id=c.id WHERE c.source_question_id IS NOT NULL
       )
       SELECT kind, id FROM node`,
    )
    .all(seed.kind, seed.id) as { kind: 'q' | 'c'; id: number }[];
  const questions: number[] = [];
  const cards: number[] = [];
  for (const row of rows) {
    if (row.kind === 'q') questions.push(row.id);
    else cards.push(row.id);
  }
  return { questions, cards };
}

function applyFavorite(db: DB, target: { questions: number[]; cards: number[] }, favorite: boolean): void {
  if (target.questions.length) {
    const placeholders = target.questions.map(() => '?').join(',');
    if (favorite) {
      const stmt = db.prepare(
        'INSERT OR IGNORE INTO question_favorites (user_id, question_id, created_at) VALUES (?, ?, ?)',
      );
      const at = nowIso();
      for (const id of target.questions) stmt.run(uid(), id, at);
    } else {
      db.prepare(
        `DELETE FROM question_favorites WHERE user_id = ? AND question_id IN (${placeholders})`,
      ).run(uid(), ...target.questions);
    }
  }
  if (target.cards.length) {
    const placeholders = target.cards.map(() => '?').join(',');
    if (favorite) {
      const stmt = db.prepare(
        'INSERT OR IGNORE INTO card_favorites (user_id, card_id, created_at) VALUES (?, ?, ?)',
      );
      const at = nowIso();
      for (const id of target.cards) stmt.run(uid(), id, at);
    } else {
      db.prepare(
        `DELETE FROM card_favorites WHERE user_id = ? AND card_id IN (${placeholders})`,
      ).run(uid(), ...target.cards);
    }
  }
}

export function setQuestionFavorite(db: DB, questionId: number, favorite: boolean): FavoriteResult {
  const row = db.prepare('SELECT id FROM questions WHERE id = ?').get(questionId) as { id: number } | undefined;
  if (!row) throw notFound('题目不存在');
  return db.transaction(() => {
    const target = component(db, { kind: 'q', id: questionId });
    applyFavorite(db, target, favorite);
    return { favorite, ...target };
  })();
}

export function setCardFavorite(db: DB, cardId: number, favorite: boolean): FavoriteResult {
  const row = db.prepare('SELECT id FROM cards WHERE id = ?').get(cardId) as { id: number } | undefined;
  if (!row) throw notFound('背诵卡不存在');
  return db.transaction(() => {
    const target = component(db, { kind: 'c', id: cardId });
    applyFavorite(db, target, favorite);
    return { favorite, ...target };
  })();
}
