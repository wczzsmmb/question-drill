#!/usr/bin/env node
/**
 * 罗宇水整理 · 整套题 + 背诵卡入库
 *
 * 数据来源：《考研政治史纲时间线+重大会议+一页纸口诀（刷题记忆版）.html》
 * → tools/parse-luoyushui.mjs → data/source/luoyushui-dataset.json
 *
 * 结构：
 * - 题集「罗宇水整理」
 *   ├ 马原 / 政经 / 史纲 / 会议 / 其他（源文件选择、判断题）
 *   └ 重大会议（31 个会议，内容 → 会议名）
 * - 774 张背诵卡，每张挂在自己那一组的题目下（所以背诵页出处会随卡片变化）
 *
 * 幂等：每次先删掉本套题集下的试卷与题目再重建，**卡片和复习记录保留**（按内容指纹复用）。
 *
 * 用法：
 *   npx tsx src/db/import-luoyushui.ts --dry-run
 *   npx tsx src/db/import-luoyushui.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, type DB } from './index.js';
import { createCollection, createPaper } from '../services/paperService.js';
import { createQuestion } from '../services/questionService.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const datasetPath = path.resolve(
  args.includes('--dataset')
    ? args[args.indexOf('--dataset') + 1]
    : path.join(ROOT, 'data/source/luoyushui-dataset.json'),
);
const dbFile = process.env.DATABASE_PATH ?? path.join(ROOT, 'data/kaoyan.db');

const SOURCE_KIND = '罗宇水整理';

interface OptionData {
  content: string;
  isCorrect: boolean;
}
interface QuestionData {
  number: number;
  key: string;
  type: 'single' | 'multi';
  stem: string;
  options: OptionData[];
  analysis: string;
}
interface PaperData {
  name: string;
  fullName: string;
  questions: QuestionData[];
}
interface CardData {
  questionKey: string;
  chapter: string;
  type: 'qa' | 'cloze';
  title: string;
  front: string;
  back: string;
  clozeText?: string;
}

/** 卡片指纹：挖空位置也算（□ 占位），再去掉粗体与标点 */
function fingerprint(type: string, text: string): string {
  return `${type}|${String(text)
    .replace(/\{\{[^}]*\}\}/g, '□')
    .replace(/[*＿_]/g, '')
    .replace(/[\s，。、；：！？“”‘’（）()「」《》·,.;:!?\-—]/g, '')
    .toLowerCase()}`;
}

function ensureCollection(db: DB, input: { name: string; publisher: string; year: number; description: string }) {
  const row = db
    .prepare('SELECT id FROM collections WHERE name = ? AND year = ?')
    .get(input.name, input.year) as { id: number } | undefined;
  if (row) return row.id;
  return createCollection(db, input).id;
}

function main() {
  if (!fs.existsSync(datasetPath)) {
    throw new Error(`找不到数据集：${datasetPath}，先跑 node tools/parse-luoyushui.mjs`);
  }
  const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8')) as {
    collection: { name: string; publisher: string; year: number; description: string };
    papers: PaperData[];
    cards: CardData[];
  };
  const db = openDatabase(dbFile);

  const totalQuestions = dataset.papers.reduce((sum, paper) => sum + paper.questions.length, 0);
  console.log(
    `数据集：${dataset.papers.length} 套 / ${totalQuestions} 题 / ${dataset.cards.length} 张卡`,
  );

  const known = new Map<string, number>();
  for (const row of db.prepare('SELECT id, type, front, cloze_text FROM cards').all() as {
    id: number;
    type: string;
    front: string;
    cloze_text: string;
  }[]) {
    known.set(fingerprint(row.type, row.front || row.cloze_text), row.id);
  }

  const insertCard = db.prepare(
    `INSERT INTO cards (type, title, front, back, cloze_text, compare, trap, source_kind, edited,
       review_status, layer, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '[]', NULL, ?, 0, 'reviewed', 'default', ?, ?)`,
  );
  const retitle = db.prepare('UPDATE cards SET title = ? WHERE title <> ? AND id = ?');
  const link = db.prepare('INSERT OR IGNORE INTO card_questions (card_id, question_id) VALUES (?, ?)');

  const now = new Date().toISOString();
  const report = { papers: 0, questions: 0, cardsNew: 0, cardsReused: 0, linked: 0 };

  const run = db.transaction(() => {
    const collectionId = ensureCollection(db, dataset.collection);

    // 1. 重建本套题集下的试卷（题目、选项随之清掉；练习记录跟着题目一起走，卡片不受影响）
    const oldPapers = db
      .prepare('SELECT id, name FROM papers WHERE collection_id = ?')
      .all(collectionId) as { id: number; name: string }[];
    if (!dryRun) {
      for (const paper of oldPapers) {
        // 题目被这些表引用且没有级联，重建前先清干净（本套集是重生成的，旧练习记录一并作废）
        const qIds = (
          db.prepare('SELECT id FROM questions WHERE paper_id = ?').all(paper.id) as { id: number }[]
        ).map((row) => row.id);
        const sIds = (
          db.prepare('SELECT id FROM practice_sessions WHERE paper_id = ?').all(paper.id) as { id: number }[]
        ).map((row) => row.id);
        const marks = (ids: number[]) => (ids.length ? `(${ids.join(',')})` : '(NULL)');
        db.prepare(`DELETE FROM practice_events WHERE question_id IN ${marks(qIds)} OR session_id IN ${marks(sIds)}`).run();
        db.prepare(
          `DELETE FROM practice_session_questions WHERE question_id IN ${marks(qIds)} OR session_id IN ${marks(sIds)}`,
        ).run();
        for (const table of [
          'question_attempts',
          'self_assessments',
          'mistake_notes',
          'annotations',
          'answer_evidence',
          'question_guides',
        ]) {
          db.prepare(`DELETE FROM ${table} WHERE question_id IN ${marks(qIds)}`).run();
        }
        db.prepare('DELETE FROM practice_sessions WHERE paper_id = ?').run(paper.id);
        db.prepare('DELETE FROM papers WHERE id = ?').run(paper.id);
      }
    }
    console.log(
      `${dryRun ? 'dry-run' : '重建'}：清掉旧试卷 ${oldPapers.length} 套（${oldPapers.map((p) => p.name).join('、') || '无'}）`,
    );

    // 2. 建试卷 + 题目
    const questionIds = new Map<string, number>();
    for (const paperData of dataset.papers) {
      const minutes = Math.max(10, Math.ceil(paperData.questions.length * 1.1));
      if (dryRun) {
        for (const question of paperData.questions) questionIds.set(question.key, -1);
        report.papers += 1;
        report.questions += paperData.questions.length;
        continue;
      }
      const paper = createPaper(db, {
        collectionId,
        name: paperData.name,
        fullName: paperData.fullName,
        year: dataset.collection.year,
        defaultDurationMinutes: Math.min(Math.max(minutes, 20), 180),
      });
      report.papers += 1;
      for (const question of paperData.questions) {
        const id = createQuestion(db, paper.id, {
          number: question.number,
          type: question.type,
          stem: question.stem,
          options: question.options,
          defaultAnalysis: question.analysis,
          score: 1,
        });
        questionIds.set(question.key, id);
        report.questions += 1;
      }
    }

    // 3. 卡片：已有的复用（保留复习记录），没有的新建，然后挂到自己的题目下
    for (const card of dataset.cards) {
      const key = fingerprint(card.type, card.front || card.clozeText || '');
      let cardId = known.get(key);
      if (cardId) {
        report.cardsReused += 1;
        if (!dryRun) retitle.run(card.title ?? '', card.title ?? '', cardId);
      } else {
        report.cardsNew += 1;
        if (dryRun) continue;
        const info = insertCard.run(
          card.type,
          card.title ?? '',
          card.front ?? '',
          card.back ?? '',
          card.clozeText ?? '',
          SOURCE_KIND,
          now,
          now,
        );
        cardId = Number(info.lastInsertRowid);
        known.set(key, cardId);
      }
      const questionId = questionIds.get(card.questionKey);
      if (!questionId || questionId < 0) continue;
      link.run(cardId, questionId);
      report.linked += 1;
    }
  });
  run();

  const counts = db
    .prepare(
      `SELECT p.name, COUNT(q.id) AS n FROM papers p LEFT JOIN questions q ON q.paper_id = p.id
       WHERE p.collection_id = (SELECT id FROM collections WHERE name = ? ORDER BY id DESC LIMIT 1)
       GROUP BY p.id ORDER BY p.sequence`,
    )
    .all(dataset.collection.name) as { name: string; n: number }[];
  const cards = (
    db.prepare("SELECT COUNT(*) AS n FROM cards WHERE source_kind = ?").get(SOURCE_KIND) as { n: number }
  ).n;

  console.log(
    `${dryRun ? 'dry-run' : '完成'}：${report.papers} 套 / ${report.questions} 题，` +
      `卡片新增 ${report.cardsNew}、复用 ${report.cardsReused}，挂靠 ${report.linked} 次`,
  );
  console.log(`库内：${counts.map((row) => `${row.name} ${row.n} 题`).join(' / ')}；本套卡片 ${cards} 张`);
}

main();
