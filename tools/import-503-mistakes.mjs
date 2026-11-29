#!/usr/bin/env node
/**
 * 把 503 工作台的「思政错题 + 运筹判断/选择/填空」只读快照导入本 App。
 *
 * 内容口径：只导题干/选项/答案/解析，不建练习记录、不建错题流水、不建问答卡。
 * 幂等：按 questions.tags 里的 "503:<external_id>" 去重；重复跑不会重复建题。
 *
 * 用法：
 *   node tools/import-503-mistakes.mjs --dry-run
 *   node tools/import-503-mistakes.mjs
 *   node tools/import-503-mistakes.mjs --db /path/to/kaoyan.db
 *
 * 数据源：data/source/503-mistakes-staging.json（由 503 只读抽取器生成）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const DRY = flag('--dry-run');
const DATASET = path.resolve(value('--dataset', path.join(ROOT, 'data/source/503-mistakes-staging.json')));
const DB = path.resolve(value('--db', process.env.DATABASE_PATH ?? path.join(ROOT, 'data/kaoyan.db')));
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const COLLECTION_NAME = '503错题集';
const COLLECTION_DESC =
  '503 工作台里的思政错题（706 道，选择题）＋运筹判断/选择（430 道）＋运筹填空（62 道）。' +
  '只搬内容，不含作答历史；判断题统一 A 正确 / B 错误。';

if (!fs.existsSync(DATASET)) {
  console.error('缺少数据快照：' + DATASET);
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(DATASET, 'utf8'));
if (!Array.isArray(data.pol) || !Array.isArray(data.or_objective) || !Array.isArray(data.or_fill)) {
  console.error('快照结构不对：需要 pol / or_objective / or_fill 三个数组');
  process.exit(1);
}

const db = new Database(DB);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

/* 填空题两列由 App 的 migration 13（question-blanks）负责。
   先启动一次新版 App 让迁移跑完，再导入；这里只校验，不替 migration 建列。 */
const cols = new Set(db.prepare('PRAGMA table_info(questions)').all().map((row) => row.name));
if (!cols.has('blank_count') || !cols.has('blank_answer')) {
  console.error('目标库还没有 blank_count/blank_answer：请先用新版 App 启动一次（migration 13）再导入。');
  db.close();
  process.exit(1);
}

const paperKey = (item) => {
  if (item.source === '503-pol') return '思政·' + item.subject;
  if (item.chapter) return item.chapter + ' ' + (item.chapter_name || '');
  return '运筹填空·40套卷';
};
const paperName = (key) => {
  if (key.startsWith('思政·')) return key.slice(3);
  if (key.startsWith('运筹填空')) return '运筹填空·40套卷';
  return key.replace(/^OR\d\d\s+/, '');
};
const paperOrder = (key) => {
  const pol = ['马原', '毛中特', '新思想', '史纲', '思修法基'];
  const i = pol.indexOf(key.slice(3));
  if (key.startsWith('思政·') && i >= 0) return i + 1;
  const m = key.match(/^OR(\d\d)/);
  if (m) return 10 + Number(m[1]);
  return 30;
};

const groups = new Map();
for (const item of [...data.pol, ...data.or_objective, ...data.or_fill]) {
  const key = paperKey(item);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(item);
}
for (const [key, list] of groups) {
  list.sort((a, b) => String(a.external_id).localeCompare(String(b.external_id), 'zh'));
  if (list.length === 0) groups.delete(key);
}
const orderedPapers = [...groups.keys()].sort((a, b) => paperOrder(a) - paperOrder(b) || a.localeCompare(b, 'zh'));

console.log(`[503] 快照 ${data.pol.length} 思政 + ${data.or_objective.length} 运筹客观 + ${data.or_fill.length} 填空`);
console.log(`[503] 目标库 ${DB}`);
console.log(`[503] 题集 ${COLLECTION_NAME}，试卷 ${orderedPapers.length} 份：`);
for (const key of orderedPapers) console.log(`  - ${paperName(key)}：${groups.get(key).length} 题`);

if (DRY) {
  let exist = 0;
  const tagStmt = db.prepare("SELECT id FROM questions WHERE source_kind='503-mistakes' AND tags LIKE ?");
  for (const list of groups.values()) for (const item of list) {
    if (tagStmt.get(`%"503:${item.external_id}"%`)) exist += 1;
  }
  console.log(`[dry] 已存在 ${exist} 题；将新增 ${data.pol.length + data.or_objective.length + data.or_fill.length - exist} 题。未写库。`);
  db.close();
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const backup = DB + `.bak-503-${stamp}`;
db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
console.log('备份：' + backup);

const at = nowIso();
const run = db.transaction(() => {
  let collection = db.prepare('SELECT id FROM collections WHERE name = ?').get(COLLECTION_NAME);
  if (!collection) {
    const info = db.prepare(
      `INSERT INTO collections (name, publisher, description, is_demo, sort_order, created_at, year)
       VALUES (?, ?, ?, 0, 100, ?, ?)`,
    ).run(COLLECTION_NAME, '503 工作台', COLLECTION_DESC, at, 2026);
    collection = { id: Number(info.lastInsertRowid) };
  }
  const collectionId = Number(collection.id);

  const paperIds = new Map();
  let seq = 0;
  const insertPaper = db.prepare(
    `INSERT INTO papers (collection_id, year, name, full_name, sequence, default_duration_minutes, is_demo, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  );
  for (const key of orderedPapers) {
    seq += 1;
    const count = groups.get(key).length;
    const name = `${paperName(key)}（${count}）`;
    const full = `${COLLECTION_NAME}·${name}`;
    /* 用 sequence 做稳定标识：改名（补题量、去掉 OR 前缀）不会把卷重复建出来 */
    let row = db.prepare('SELECT id FROM papers WHERE collection_id = ? AND sequence = ?').get(collectionId, seq);
    if (row) {
      db.prepare('UPDATE papers SET name = ?, full_name = ?, year = ? WHERE id = ?').run(name, full, 2026, row.id);
    } else {
      const info = insertPaper.run(collectionId, 2026, name, full, seq, 0, at, at);
      row = { id: Number(info.lastInsertRowid) };
    }
    paperIds.set(key, Number(row.id));
  }

  const exists = db.prepare("SELECT id FROM questions WHERE source_kind='503-mistakes' AND tags LIKE ?");
  const insertQuestion = db.prepare(
    `INSERT INTO questions
      (paper_id, number, type, stem, image_url, default_analysis, default_analysis_version,
       score, allow_option_shuffle, study_requirement, content_type, tags, current_version,
       created_at, updated_at, exam_year, source_kind, proofread_status, favorite,
       blank_count, blank_answer)
     VALUES (?, ?, ?, ?, NULL, ?, 1, 1, 0, NULL, 'knowledge', ?, 1, ?, ?, NULL, '503-mistakes', 'manual', 0, ?, ?)`,
  );
  const insertOption = db.prepare(
    'INSERT INTO options (question_id, label, content, is_correct, sort_order) VALUES (?, ?, ?, ?, ?)',
  );
  const insertVersion = db.prepare(
    'INSERT INTO question_versions (question_id, version, snapshot, reason, created_at) VALUES (?, 1, ?, ?, ?)',
  );

  let added = 0;
  let skipped = 0;
  for (const key of orderedPapers) {
    const paperId = paperIds.get(key);
    let number = 0;
    for (const item of groups.get(key)) {
      const tag = `503:${item.external_id}`;
      if (exists.get(`%"${tag}"%`)) { skipped += 1; continue; }
      number += 1;
      const type = item.kind === 'multi' ? 'multi' : 'single';
      const blankCount = Number(item.blank_count || 0);
      const blankAnswer = Array.isArray(item.blank_answers) ? item.blank_answers : [];
      const analysis = String(item.analysis || '');
      const tags = JSON.stringify(['503错题', '503', tag]);
      const qinfo = insertQuestion.run(
        paperId, number, type, String(item.stem || ''), analysis, tags, at, at,
        blankCount, JSON.stringify(blankAnswer),
      );
      const qid = Number(qinfo.lastInsertRowid);
      const opts = [];
      (item.options || []).forEach((option, index) => {
        const isCorrect = option.is_answer ? 1 : 0;
        const oinfo = insertOption.run(qid, option.key, option.text, isCorrect, index);
        opts.push({ id: Number(oinfo.lastInsertRowid), label: option.key, content: option.text, isCorrect: !!isCorrect, sortOrder: index });
      });
      const snapshot = {
        id: qid,
        number,
        type,
        stem: item.stem,
        imageUrl: null,
        score: 1,
        allowOptionShuffle: false,
        defaultAnalysis: analysis,
        defaultAnalysisVersion: 1,
        blankCount,
        blankAnswer,
        options: opts,
      };
      insertVersion.run(qid, JSON.stringify(snapshot), '503-import', at);
      added += 1;
    }
  }
  return { added, skipped };
});

const result = run();
console.log(`[503] 新增 ${result.added} 题，跳过已存在 ${result.skipped} 题。`);
console.log('[503] 不建练习记录、不建错题流水、不建问答卡。');
db.close();
