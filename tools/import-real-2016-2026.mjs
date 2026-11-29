#!/usr/bin/env node
/**
 * 2016–2026 考研政治真题（只收选择题）入库。
 *
 * 数据来源
 *   本地真题库：Obsidian `学习/995——Sqlite数据库/思想政治理论/思想政治理论——新版题库.sqlite`
 *   q_bank_id=844（【27版】考研政治真题·按年份），2016–2026 共 11 年 × 33 题 = 363 题
 *   （每年 16 单选 + 17 多选，满分 50）。2013–2015 的 99 题不在范围内，不含分析题。
 *
 * 只做「搬运 + 校验」，不改写题干、不生成解析：
 *   - 题干/选项/答案/解析原样入库；
 *   - 答案双路核对（answer_keys 展示字母 vs answer_letter 解析内声明字母）；
 *   - 解析缺失或只剩「选项A」这类断行的，解析留空并登记 quality_issues，状态记 needs_review。
 *
 * 幂等：按（题集, 试卷年份）+（试卷, 卷内题号）定位，重复跑不会重复建题；
 * 已存在的题默认不动（保留个人解析、标注、作答历史），要刷新原文才加 --refresh。
 *
 * 用法
 *   node tools/import-real-2016-2026.mjs                 # 导出数据集 + 入库本地 data/kaoyan.db
 *   node tools/import-real-2016-2026.mjs --dry-run       # 只校验与报告，不写库
 *   node tools/import-real-2016-2026.mjs --export-only   # 只写 data/source/real-2016-2026-dataset.json
 *   node tools/import-real-2016-2026.mjs --refresh       # 原文有变时刷新题干/选项/解析
 *   node tools/import-real-2016-2026.mjs --dataset <json> --db <sqlite>   # 用已导出的数据集（服务器上没有真题库时）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const DEFAULT_SOURCE = '/Users/chuanzhaowang/工程文件/vibe/obsidian/kaoyan/学习/995——Sqlite数据库/思想政治理论/思想政治理论——新版题库.sqlite';
const DEFAULT_DATASET = path.join(ROOT, 'data/source/real-2016-2026-dataset.json');
const BANK_ID = 844;
const FIRST_YEAR = 2016;
const LAST_YEAR = 2026;
const SINGLE_COUNT = 16;
const MULTI_COUNT = 17;

const COLLECTION = {
  name: '考研政治历年真题',
  publisher: '教育部教育考试院',
  year: LAST_YEAR,
  description:
    '2016–2026 年考研政治真题，只收选择题：每年 16 道单选 + 17 道多选，共 33 题、满分 50 分。' +
    '题干、选项、答案、解析取自本地真题库，未二次改写；不含分析题。',
};

const DISCIPLINE = {
  MY: '马原',
  MZT: '毛中特',
  SG: '史纲',
  SXFZ: '思修法治',
  DD: '时政',
};

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const DRY_RUN = flag('--dry-run');
const EXPORT_ONLY = flag('--export-only');
const REFRESH = flag('--refresh');
const SOURCE_DB = path.resolve(value('--source', DEFAULT_SOURCE));
const DATASET_PATH = path.resolve(value('--dataset', DEFAULT_DATASET));
const TARGET_DB = path.resolve(value('--db', process.env.DATABASE_PATH ?? path.join(ROOT, 'data/kaoyan.db')));

const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

/**
 * 题干 + 选项的版本快照。选项 id 必须是真的行 id：练习会话按 id 记选项顺序，
 * 写成 null 会让一题的四个选项全部塌成「最后一个选项」。
 */
function snapshotOf(db, questionId) {
  const question = db
    .prepare('SELECT * FROM questions WHERE id = ?')
    .get(questionId);
  const options = db
    .prepare('SELECT * FROM options WHERE question_id = ? ORDER BY sort_order, id')
    .all(questionId);
  return {
    id: question.id,
    number: question.number,
    type: question.type,
    stem: question.stem,
    imageUrl: question.image_url,
    score: question.score,
    allowOptionShuffle: !!question.allow_option_shuffle,
    defaultAnalysis: question.default_analysis,
    defaultAnalysisVersion: question.default_analysis_version,
    blankCount: Number(question.blank_count ?? 0),
    blankAnswer: JSON.parse(question.blank_answer || '[]'),
    options: options.map((option) => ({
      id: option.id,
      label: option.label,
      content: option.content,
      isCorrect: !!option.is_correct,
      sortOrder: option.sort_order,
    })),
  };
}

/** 补写历史版本快照里写坏的选项 id（幂等；已在正确状态的题不受影响）。 */
function repairSnapshots(db) {
  const rows = db
    .prepare(
      `SELECT v.id, v.question_id FROM question_versions v JOIN questions q ON q.id = v.question_id
        WHERE q.source_kind = 'real-2016-2026' AND v.snapshot LIKE '%"id":null%'`,
    )
    .all();
  const update = db.prepare('UPDATE question_versions SET snapshot = ? WHERE id = ?');
  for (const row of rows) update.run(JSON.stringify(snapshotOf(db, row.question_id)), row.id);
  return rows.length;
}

/** 解析断行：只剩「选项A」「选项B、选项C、选项D」这类指向，没有实际讲解。 */
function analysisIsStub(text) {
  const body = String(text ?? '').trim();
  if (!body) return true;
  if (body.length < 20 && /^[选项A-Da-d、，。\s]+$/.test(body)) return true;
  return false;
}

/* ────────────────────────────── 导出：真题库 → 数据集 ────────────────────────────── */

function buildDataset(sourceFile) {
  if (!fs.existsSync(sourceFile)) throw new Error(`找不到真题库：${sourceFile}`);
  const src = new Database(sourceFile, { readonly: true, fileMustExist: true });
  const rows = src
    .prepare(
      `SELECT q.question_id, q.chapter_path, q.question_type, q.seq, q.score, q.stem_text,
              q.answer_keys, q.answer_letter, q.analysis_body, q.exam_point, q.discipline_code
         FROM questions q
        WHERE q.q_bank_id = ?
          AND q.chapter_path >= ? AND q.chapter_path < ?
        ORDER BY q.chapter_path, CASE q.question_type WHEN '单选题' THEN 0 ELSE 1 END, q.seq`,
    )
    .all(BANK_ID, `${FIRST_YEAR}年`, `${LAST_YEAR + 1}年`);
  const optionStmt = src.prepare(
    'SELECT option_key, content_text, is_answer FROM question_options WHERE question_id = ? ORDER BY sort_order',
  );

  const problems = [];
  const papers = new Map();
  const seen = new Set();

  for (const row of rows) {
    const year = Number(String(row.chapter_path).slice(0, 4));
    if (!Number.isFinite(year) || year < FIRST_YEAR || year > LAST_YEAR) continue;
    const isSingle = row.question_type === '单选题';
    if (!isSingle && row.question_type !== '多选题') {
      problems.push({ bank_question_id: row.question_id, kind: 'unknown-question-type' });
      continue;
    }
    const number = (isSingle ? 1 : SINGLE_COUNT + 1) + (Number(row.seq) - 1);

    const options = optionStmt.all(row.question_id).map((o) => ({
      label: o.option_key,
      content: String(o.content_text ?? '').trim(),
      isCorrect: !!o.is_answer,
    }));
    const correct = options.filter((o) => o.isCorrect).map((o) => o.label).join('');

    const notes = [];
    if (options.length !== 4) notes.push(`选项数=${options.length}`);
    if (isSingle && options.filter((o) => o.isCorrect).length !== 1) notes.push('单选正确项不等于 1');
    if (!isSingle && options.filter((o) => o.isCorrect).length < 2) notes.push('多选正确项少于 2');
    if (String(row.answer_keys).trim() !== correct) notes.push('答案速查与选项标记不一致');
    if (String(row.answer_letter).trim() !== String(row.answer_keys).trim()) notes.push('解析内声明字母与答案不一致');
    if (!String(row.stem_text ?? '').trim()) notes.push('题干为空');
    if (options.some((o) => !o.content)) notes.push('选项内容为空');

    const stub = analysisIsStub(row.analysis_body);
    if (stub) notes.push('解析缺失或断行');

    for (const note of notes) problems.push({ bank_question_id: row.question_id, year, number, kind: note });

    const key = `${year}-${number}`;
    if (seen.has(key)) {
      problems.push({ bank_question_id: row.question_id, year, number, kind: '同年同号重复' });
      continue;
    }
    seen.add(key);

    if (!papers.has(year)) {
      papers.set(year, {
        year,
        name: `${year} 年`,
        fullName: `${year} 考研政治真题（选择题）`,
        defaultDurationMinutes: 40,
        questions: [],
      });
    }
    const tags = [DISCIPLINE[row.discipline_code] ?? row.discipline_code].filter(Boolean);
    if (row.exam_point) tags.push(String(row.exam_point).trim());

    papers.get(year).questions.push({
      number,
      type: isSingle ? 'single' : 'multi',
      score: Number(row.score) || (isSingle ? 1 : 2),
      stem: String(row.stem_text ?? '').trim(),
      options,
      // 断行解析不入库正文，留空给「补解析」；原始状态记在 issues 里
      analysis: stub ? '' : String(row.analysis_body ?? '').trim(),
      analysisStub: stub,
      // 「补解析」脚本会把断行题的解析填回来，并写清来源（原卷/讲真题/补充）
      analysisSource: '',
      answer: correct,
      discipline: row.discipline_code || '',
      tags,
      bankQuestionId: row.question_id,
    });
  }
  src.close();

  const years = [...papers.keys()].sort((a, b) => a - b);
  for (const year of years) {
    const paper = papers.get(year);
    paper.questions.sort((a, b) => a.number - b.number);
    const singles = paper.questions.filter((q) => q.type === 'single').length;
    const multis = paper.questions.filter((q) => q.type === 'multi').length;
    if (singles !== SINGLE_COUNT || multis !== MULTI_COUNT) {
      problems.push({ year, kind: `结构异常：${singles} 单选 / ${multis} 多选` });
    }
  }

  return {
    meta: {
      collection: COLLECTION.name,
      sourceBankId: BANK_ID,
      sourceDb: SOURCE_DB,
      scope: `${FIRST_YEAR}–${LAST_YEAR}`,
      years: years.length,
      questions: years.reduce((sum, year) => sum + papers.get(year).questions.length, 0),
      exportedAt: nowIso(),
      problems,
    },
    collection: COLLECTION,
    papers: years.map((year) => papers.get(year)),
  };
}

/* ────────────────────────────── 入库：数据集 → 应用库 ────────────────────────────── */

function importDataset(db, dataset) {
  const report = {
    collectionId: 0,
    papersNew: 0,
    papersReused: 0,
    questionsNew: 0,
    questionsReused: 0,
    refreshed: 0,
    resolved: 0,
    issues: 0,
  };

  const hasSource = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='question_source'")
    .get();

  const run = db.transaction(() => {
    const at = nowIso();

    // 1. 题集
    const existingCollection = db
      .prepare('SELECT id FROM collections WHERE name = ? ORDER BY id LIMIT 1')
      .get(COLLECTION.name);
    if (existingCollection) {
      report.collectionId = existingCollection.id;
      db.prepare('UPDATE collections SET publisher=?, description=?, year=? WHERE id=?').run(
        COLLECTION.publisher,
        COLLECTION.description,
        COLLECTION.year,
        report.collectionId,
      );
    } else {
      const info = db
        .prepare(
          `INSERT INTO collections (name, publisher, description, is_demo, sort_order, created_at, year)
           VALUES (?, ?, ?, 0, 0, ?, ?)`,
        )
        .run(COLLECTION.name, COLLECTION.publisher, COLLECTION.description, at, COLLECTION.year);
      report.collectionId = Number(info.lastInsertRowid);
    }

    const insertPaper = db.prepare(
      `INSERT INTO papers (collection_id, year, name, full_name, sequence, default_duration_minutes, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    );
    const insertQuestion = db.prepare(
      `INSERT INTO questions (paper_id, number, type, stem, image_url, default_analysis, default_analysis_version,
         score, allow_option_shuffle, study_requirement, content_type, tags, current_version, created_at, updated_at,
         exam_year, source_kind, proofread_status, favorite)
       VALUES (?, ?, ?, ?, NULL, ?, 1, ?, 0, NULL, NULL, ?, 1, ?, ?, ?, 'real-2016-2026', ?, 0)`,
    );
    const insertOption = db.prepare(
      'INSERT INTO options (question_id, label, content, is_correct, sort_order) VALUES (?, ?, ?, ?, ?)',
    );
    const insertVersion = db.prepare(
      'INSERT INTO question_versions (question_id, version, snapshot, reason, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    const insertSource = hasSource
      ? db.prepare(
          `INSERT INTO question_source (question_id, exam_year, stem_status, options_status, answer_status,
             analysis_status, guide_status, editorial_note, occluded, updated_at, proofread_status)
           VALUES (?, ?, ?, ?, ?, ?, 'none', ?, 0, ?, ?)`,
        )
      : null;
    const insertIssue = db.prepare(
      `INSERT INTO quality_issues (kind, severity, question_id, page, field, evidence, suggestion, status, created_at)
       SELECT ?, ?, ?, NULL, ?, ?, ?, 'open', ?
        WHERE NOT EXISTS (
          SELECT 1 FROM quality_issues WHERE kind = ? AND question_id IS ? AND status = 'open'
        )`,
    );

    for (const paper of dataset.papers) {
      const sequence = paper.year - FIRST_YEAR + 1;
      let paperRow = db
        .prepare('SELECT id FROM papers WHERE collection_id = ? AND name = ?')
        .get(report.collectionId, paper.name);
      if (paperRow) {
        report.papersReused += 1;
        db.prepare('UPDATE papers SET year=?, full_name=?, sequence=?, default_duration_minutes=?, updated_at=? WHERE id=?').run(
          paper.year,
          paper.fullName,
          sequence,
          paper.defaultDurationMinutes,
          at,
          paperRow.id,
        );
      } else {
        const info = insertPaper.run(
          report.collectionId,
          paper.year,
          paper.name,
          paper.fullName,
          sequence,
          paper.defaultDurationMinutes,
          at,
          at,
        );
        paperRow = { id: Number(info.lastInsertRowid) };
        report.papersNew += 1;
      }
      const paperId = paperRow.id;

      for (const question of paper.questions) {
        const status = question.analysisStub ? 'needs_review' : 'cross_checked';
        const existing = db
          .prepare('SELECT id, stem, default_analysis FROM questions WHERE paper_id = ? AND number = ?')
          .get(paperId, question.number);

        if (!existing) {
          const info = insertQuestion.run(
            paperId,
            question.number,
            question.type,
            question.stem,
            question.analysis,
            question.score,
            JSON.stringify(question.tags),
            at,
            at,
            paper.year,
            status,
          );
          const questionId = Number(info.lastInsertRowid);
          question.options.forEach((option, index) => {
            insertOption.run(questionId, option.label, option.content, option.isCorrect ? 1 : 0, index);
          });
          insertVersion.run(
            questionId,
            1,
            JSON.stringify(snapshotOf(db, questionId)),
            'import-real-2016-2026',
            at,
          );
          if (insertSource) {
            insertSource.run(
              questionId,
              paper.year,
              'cross_checked',
              'cross_checked',
              'cross_checked',
              question.analysisStub ? 'needs_review' : 'cross_checked',
              question.analysisStub
                ? '真题库解析断行（只有「选项A」这类指向），解析留空，待补。'
                : question.analysisSource
                  ? `解析来源：${question.analysisSource}`
                  : '',
              at,
              status,
            );
          }
          if (question.analysisStub) {
            insertIssue.run(
              'analysis_missing',
              'warning',
              questionId,
              'default_analysis',
              '真题库该题解析断行',
              '按原卷解析补齐',
              at,
              'analysis_missing',
              questionId,
            );
            report.issues += 1;
          }
          report.questionsNew += 1;
          continue;
        }

        report.questionsReused += 1;
        if (REFRESH) {
          const options = db
            .prepare('SELECT id, label, content, is_correct FROM options WHERE question_id = ? ORDER BY sort_order')
            .all(existing.id);
          const changed =
            existing.stem !== question.stem ||
            existing.default_analysis !== question.analysis ||
            options.length !== question.options.length ||
            options.some(
              (o, i) =>
                o.label !== question.options[i].label ||
                o.content !== question.options[i].content ||
                !!o.is_correct !== question.options[i].isCorrect,
            );
          if (changed) {
            const before = db
              .prepare('SELECT current_version FROM questions WHERE id = ?')
              .get(existing.id);
            db.prepare(
              `UPDATE questions SET stem=?, default_analysis=?, default_analysis_version=default_analysis_version+1,
                score=?, tags=?, exam_year=?, source_kind='real-2016-2026', current_version=current_version+1,
                updated_at=? WHERE id=?`,
            ).run(
              question.stem,
              question.analysis,
              question.score,
              JSON.stringify(question.tags),
              paper.year,
              at,
              existing.id,
            );
            question.options.forEach((option, index) => {
              if (options[index]) {
                db.prepare('UPDATE options SET label=?, content=?, is_correct=? WHERE id=?').run(
                  option.label,
                  option.content,
                  option.isCorrect ? 1 : 0,
                  options[index].id,
                );
              } else {
                insertOption.run(existing.id, option.label, option.content, option.isCorrect ? 1 : 0, index);
              }
            });
            const version = Number(before?.current_version ?? 1) + 1;
            db.prepare(
              'INSERT OR REPLACE INTO question_versions (question_id, version, snapshot, reason, created_at) VALUES (?, ?, ?, ?, ?)',
            ).run(existing.id, version, JSON.stringify(snapshotOf(db, existing.id)), 'import-real-2016-2026', at);
            report.refreshed += 1;
            // 解析补齐后：四维状态升到 cross_checked，并关掉「解析缺失」的待核对条目
            if (insertSource && question.analysis && !question.analysisStub) {
              db.prepare(
                `UPDATE question_source SET analysis_status='cross_checked', proofread_status='cross_checked',
                  editorial_note=?, updated_at=? WHERE question_id=?`,
              ).run(
                question.analysisSource ? `解析来源：${question.analysisSource}` : '',
                at,
                existing.id,
              );
              db.prepare('UPDATE questions SET proofread_status=? WHERE id=?').run('cross_checked', existing.id);
              const closed = db
                .prepare(
                  `UPDATE quality_issues SET status='resolved', resolution=?, resolved_at=?
                    WHERE kind='analysis_missing' AND question_id=? AND status='open'`,
                )
                .run(
                  question.analysisSource ? `已补解析（${question.analysisSource}）` : '已补解析',
                  at,
                  existing.id,
                );
              if (closed.changes) report.resolved += closed.changes;
            }
          }
        }
      }
    }
  });
  run();
  return report;
}

/* ────────────────────────────── 入口 ────────────────────────────── */

function main() {
  let dataset;
  if (args.includes('--dataset') && fs.existsSync(DATASET_PATH)) {
    dataset = JSON.parse(fs.readFileSync(DATASET_PATH, 'utf8'));
    console.log(`数据集：${DATASET_PATH}`);
  } else {
    dataset = buildDataset(SOURCE_DB);
    fs.mkdirSync(path.dirname(DATASET_PATH), { recursive: true });
    fs.writeFileSync(DATASET_PATH, `${JSON.stringify(dataset, null, 2)}\n`);
    console.log(`数据集已导出：${DATASET_PATH}`);
  }

  const meta = dataset.meta;
  const perYear = dataset.papers.map((paper) => `${paper.year}:${paper.questions.length}`).join(' ');
  const stubCount = dataset.papers.reduce(
    (sum, paper) => sum + paper.questions.filter((q) => q.analysisStub).length,
    0,
  );
  console.log(`范围 ${meta.scope}：${meta.years} 套 / ${meta.questions} 题  ${perYear}`);
  console.log(`解析断行（留空待补）：${stubCount} 题；校验问题：${meta.problems.length} 条`);
  for (const problem of meta.problems.slice(0, 20)) {
    console.log(`  · ${problem.year ? `${problem.year} 年第 ${problem.number} 题 ` : ''}${problem.kind}`);
  }
  if (EXPORT_ONLY) return;

  const db = new Database(TARGET_DB);
  db.pragma('foreign_keys = ON');
  const version = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get();
  console.log(`目标库：${TARGET_DB}（schema v${version?.v ?? '?'}）`);

  if (DRY_RUN) {
    const count = db
      .prepare("SELECT COUNT(*) AS n FROM questions WHERE source_kind = 'real-2016-2026'")
      .get();
    console.log(`dry-run：不写库。库里已有真题 ${count.n} 题`);
    db.close();
    return;
  }

  const report = importDataset(db, dataset);
  const repaired = repairSnapshots(db);
  if (repaired) console.log(`补齐历史快照：${repaired} 条`);
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS questions, SUM(type='single') AS singles, SUM(type='multi') AS multis,
              ROUND(SUM(score), 1) AS max_score
         FROM questions WHERE source_kind = 'real-2016-2026'`,
    )
    .get();
  const statuses = db
    .prepare(
      "SELECT proofread_status, COUNT(*) AS n FROM questions WHERE source_kind = 'real-2016-2026' GROUP BY 1",
    )
    .all();
  const issues = db
    .prepare("SELECT COUNT(*) AS n FROM quality_issues WHERE status = 'open'")
    .get();
  const papers = db
    .prepare(
      `SELECT p.year, COUNT(q.id) AS n FROM papers p JOIN questions q ON q.paper_id = p.id
        WHERE p.collection_id = ? GROUP BY p.id ORDER BY p.sequence`,
    )
    .all(report.collectionId);

  console.log(
    `入库：题集 #${report.collectionId}，试卷新增 ${report.papersNew} / 复用 ${report.papersReused}；` +
      `题目新增 ${report.questionsNew} / 已存在 ${report.questionsReused}；刷新 ${report.refreshed}；登记问题 ${report.issues}`,
  );
  if (report.resolved) console.log(`关闭待核对解析条目：${report.resolved}`);
  console.log(`库内真题：${totals.questions} 题（单选 ${totals.singles} / 多选 ${totals.multis}，满分 ${totals.max_score}）`);
  console.log(`状态：${statuses.map((row) => `${row.proofread_status} ${row.n}`).join(' / ')}`);
  console.log(`试卷：${papers.map((row) => `${row.year}:${row.n}`).join(' ')}`);
  console.log(`待核对问题合计：${issues.n}`);
  db.close();
}

main();