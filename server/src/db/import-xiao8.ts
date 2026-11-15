#!/usr/bin/env node
/**
 * 2027 肖八（选择题）入库 / 替换（幂等、可回滚）。
 *
 * 数据来源：模拟卷提取/修订稿 的 8 套 Markdown 解析出的 dataset（见 xiao8-dataset.json）。
 * 不导入“整理结果/”旧稿；不重新 OCR；不抓取平台。
 *
 * 行为：
 * - 按 (题集, 试卷 sequence, 题号) 定位题目，不重复建题。
 * - 默认 --add-only：目标题号已存在时跳过，绝不覆盖已有用户内容。
 * - --replace：仅用于替换旧肖八；保留 question.id（因此练习记录/自评/标注仍指向同一题），
 *   只更新题干/选项/答案/解析，并重建该题的解析标注与来源卡（个人层标注/个人解析不删除）。
 * - 整个导入在一个事务里，抛错即回滚。
 *
 * 用法：
 *   npx tsx src/db/import-xiao8.ts --dry-run
 *   npx tsx src/db/import-xiao8.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, type DB } from './index.js';
import { createCollection, createPaper } from '../services/paperService.js';
import { createQuestion, updateQuestion } from '../services/questionService.js';
import { createCard } from '../services/cardService.js';
import { createAnnotation } from '../services/annotationService.js';
import { locateQuote } from '../services/sourceService.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const replace = args.includes('--replace');
const datasetPath = path.resolve(
  args.includes('--dataset') ? args[args.indexOf('--dataset') + 1] : path.join(ROOT, 'data/source/xiao8-dataset.json'),
);
const dbFile = process.env.DATABASE_PATH ?? path.join(ROOT, 'data/kaoyan.db');

const COLLECTION = {
  name: '肖秀荣2027考研政治冲刺8套卷',
  publisher: '肖秀荣',
  year: 2027,
  description: '2027 肖秀荣八套卷，选择题（第 1—16 单选、第 17—33 多选）。来源：题库导出稿件，经内容审核修订。',
};
const CN = ['一', '二', '三', '四', '五', '六', '七', '八'];

interface CardData {
  kind: 'qa' | 'cloze';
  q?: string;
  a?: string;
  content?: string;
  blanks?: [number, string][];
}
interface QuestionData {
  number: number;
  type: 'single' | 'multi';
  stem: string;
  options: string[];
  answer: string;
  analysis: string;
  bolds: string[];
  cards: CardData[];
}
interface PaperData {
  sequence: number;
  name: string;
  questions: QuestionData[];
}

const report = {
  collection: '' as string,
  papers: 0,
  questions: 0,
  skipped: 0,
  replaced: 0,
  annotations: 0,
  cards: 0,
  conflicts: [] as string[],
};

/** 在解析正文里按顺序定位每个加粗片段的偏移，避免同一片段重复命中同一处 */
function boldRanges(text: string, bolds: string[]) {
  const blocks = text.split('\n');
  const used = new Set<string>();
  const out: { blockId: string; start: number; end: number; quote: string }[] = [];
  for (const quote of bolds) {
    let hit: { blockId: string; start: number; end: number; quote: string } | null = null;
    for (let i = 0; i < blocks.length && !hit; i += 1) {
      let from = 0;
      while (from <= blocks[i].length) {
        const pos = blocks[i].indexOf(quote, from);
        if (pos === -1) break;
        const key = `p${i}:${pos}`;
        if (!used.has(key)) {
          hit = { blockId: `p${i}`, start: pos, end: pos + quote.length, quote };
          used.add(key);
          break;
        }
        from = pos + 1;
      }
    }
    if (hit) out.push(hit);
    else {
      const viaService = locateQuote(text, quote);
      if (viaService) out.push({ ...viaService, quote });
    }
  }
  return out;
}

function clozeText(card: CardData): string {
  let text = card.content ?? '';
  for (const [idx, value] of [...(card.blanks ?? [])].sort((a, b) => b[0] - a[0])) {
    text = text.replace(`【空${idx}】`, `{{${value}}}`);
  }
  return text;
}

function titleOf(s: string, max = 18): string {
  const clean = s.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max)}…`;
}

function ensureCollection(db: DB): number {
  const row = db
    .prepare('SELECT id FROM collections WHERE name = ? AND year = ? AND publisher = ?')
    .get(COLLECTION.name, COLLECTION.year, COLLECTION.publisher) as { id: number } | undefined;
  if (row) return row.id;
  const { id } = createCollection(db, COLLECTION);
  return id;
}

function main() {
  const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8')) as { papers: PaperData[] };
  const db = openDatabase(dbFile);

  const totals = dataset.papers.reduce(
    (acc, p) => {
      acc.q += p.questions.length;
      for (const q of p.questions) {
        acc.cards += q.cards.length;
        acc.anno += q.bolds.length;
      }
      return acc;
    },
    { q: 0, cards: 0, anno: 0 },
  );
  console.log(
    `dataset: ${dataset.papers.length} 套 / ${totals.q} 题 / ${totals.cards} 张知识点卡 / ${totals.anno} 个加粗片段`,
  );

  if (dryRun) {
    const existing = db
      .prepare('SELECT id FROM collections WHERE name = ? AND year = ?')
      .get(COLLECTION.name, COLLECTION.year) as { id: number } | undefined;
    console.log(`dry-run: 题集「${COLLECTION.name}」${existing ? `已存在 id=${existing.id}` : '将新建'}`);
    const old = db
      .prepare(
        `SELECT c.id, c.name, c.is_demo, count(q.id) n FROM collections c
         JOIN papers p ON p.collection_id = c.id JOIN questions q ON q.paper_id = p.id
         WHERE c.name LIKE '%八套卷%' GROUP BY c.id`,
      )
      .all() as { id: number; name: string; is_demo: number; n: number }[];
    for (const o of old) console.log(`现有八套卷相关题集: id=${o.id} ${o.name} is_demo=${o.is_demo} 题数=${o.n}`);
    console.log('dry-run 结束，未写入。');
    return;
  }

  const run = db.transaction(() => {
    const collectionId = ensureCollection(db);
    report.collection = `${COLLECTION.name} (id=${collectionId})`;
    for (const paper of dataset.papers) {
      const existingPaper = db
        .prepare('SELECT id FROM papers WHERE collection_id = ? AND sequence = ?')
        .get(collectionId, paper.sequence) as { id: number } | undefined;
      const paperId = existingPaper
        ? existingPaper.id
        : createPaper(db, {
            collectionId,
            year: COLLECTION.year,
            name: paper.name,
            fullName: `${COLLECTION.name}·${paper.name}`,
            sequence: paper.sequence,
            defaultDurationMinutes: 40,
          }).id;
      report.papers += 1;

      for (const q of paper.questions) {
        const tag = `${paper.name} 第${q.number}题`;
        const existing = db
          .prepare('SELECT id FROM questions WHERE paper_id = ? AND number = ?')
          .get(paperId, q.number) as { id: number } | undefined;

        const hasUserLayer = existing
          ? Boolean(
              db.prepare('SELECT 1 FROM question_personal_analysis WHERE question_id = ?').get(existing.id) ||
                db
                  .prepare(
                    "SELECT 1 FROM annotations WHERE question_id = ? AND (layer = 'personal' OR author = 'user') LIMIT 1",
                  )
                  .get(existing.id),
            )
          : false;

        if (existing && !replace) {
          report.skipped += 1;
          continue;
        }
        if (existing && replace && hasUserLayer) {
          report.conflicts.push(`${tag}: 存在个人解析/个人标注，未替换（需人工确认）`);
          continue;
        }

        const options = q.options.map((content, i) => ({
          content,
          isCorrect: q.answer.includes(String.fromCharCode(65 + i)),
        }));
        const input = {
          number: q.number,
          type: q.type,
          stem: q.stem,
          options,
          defaultAnalysis: q.analysis,
          score: q.type === 'single' ? 1 : 2,
          studyRequirement: null,
          contentType: 'knowledge',
        } as const;

        let questionId: number;
        if (existing) {
          questionId = existing.id;
          updateQuestion(db, questionId, { ...input, reason: '肖八修订稿替换' });
          // 仅清掉默认层（editor/解析来源）的标注与来源卡，个人层保留
          db.prepare(
            "DELETE FROM annotations WHERE question_id = ? AND source = 'default' AND author = 'editor' AND layer = 'default'",
          ).run(questionId);
          db.prepare("DELETE FROM cards WHERE source_question_id = ? AND layer = 'default' AND edited = 0").run(questionId);
          report.replaced += 1;
        } else {
          questionId = createQuestion(db, paperId, input);
          report.questions += 1;
        }

        for (const range of boldRanges(q.analysis, q.bolds)) {
          createAnnotation(db, questionId, {
            source: 'default',
            blockId: range.blockId,
            startOffset: range.start,
            endOffset: range.end,
            quote: range.quote,
            color: 'blue',
            contentType: 'knowledge',
            role: 'core',
            priority: 'primary',
            layer: 'default',
          });
          report.annotations += 1;
        }

        for (const card of q.cards) {
          if (card.kind === 'qa') {
            createCard(db, {
              type: 'qa',
              title: titleOf(card.q ?? ''),
              front: card.q ?? '',
              back: card.a ?? '',
              sourceQuestionId: questionId,
              sourceKind: 'analysis',
              studyRequirement: 'understand',
              contentType: 'knowledge',
              questionIds: [questionId],
            });
          } else {
            createCard(db, {
              type: 'cloze',
              title: titleOf((card.content ?? '').split('【')[0]),
              clozeText: clozeText(card),
              sourceQuestionId: questionId,
              sourceKind: 'analysis',
              studyRequirement: 'memorize',
              contentType: 'knowledge',
              questionIds: [questionId],
            });
          }
          report.cards += 1;
        }
      }
    }
  });

  run();
  console.log('完成：', JSON.stringify(report, null, 1));
  db.close();
}

main();
