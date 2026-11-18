import type { DB } from '../db/index.js';
import { notFound } from '../lib/http.js';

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
  const value = favorite ? 1 : 0;
  if (target.questions.length) {
    db.prepare(
      `UPDATE questions SET favorite = ? WHERE id IN (${target.questions.map(() => '?').join(',')})`,
    ).run(value, ...target.questions);
  }
  if (target.cards.length) {
    db.prepare(`UPDATE cards SET favorite = ? WHERE id IN (${target.cards.map(() => '?').join(',')})`).run(
      value,
      ...target.cards,
    );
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
