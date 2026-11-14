#!/usr/bin/env node
/**
 * 2026 肖四题库导入（幂等）。
 *
 * - 题目按 (试卷 sequence, 原卷题号) 定位，不重复建题。
 * - 已有作答、个人解析、个人标注、个人卡片时，不覆盖用户内容；只补来源与状态。
 * - 草稿题可重复导入刷新，校对稿默认不覆盖。
 * - 用户可在“校对台”单独改状态后再导入，不会被静默改回。
 *
 * 用法：npm -w server run import:xiao4 [-- --dataset ../../data/source/dataset.json] [--force-refresh]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, nowIso, type DB } from './index.js';
import { createPaper, createCollection } from '../services/paperService.js';
import { createQuestion, updateQuestion, snapshotFromRow } from '../services/questionService.js';
import { createCard } from '../services/cardService.js';
import { createAnnotation, listAnnotations } from '../services/annotationService.js';
import { locateQuote } from '../services/sourceService.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const args = process.argv.slice(2);
const datasetPath = path.resolve(
  args.includes('--dataset') ? args[args.indexOf('--dataset') + 1] : path.join(ROOT, 'data/source/dataset.json'),
);
const forceRefresh = args.includes('--force-refresh');
const dbFile = process.env.DATABASE_PATH ?? path.join(ROOT, 'data/kaoyan.db');

interface DatasetOption {
  label: string;
  content: string;
}
interface GuideBlock {
  heading: string;
  kind: string;
  text: string;
  ref?: string;
}
interface CuratedCard {
  type: 'qa' | 'cloze' | 'compare' | 'trap';
  title: string;
  front?: string;
  back?: string;
  clozeText?: string;
  compare?: { label: string; content: string; basis: string }[];
  trap?: { statement: string; verdict: '正确' | '错误'; explanation: string; correction: string };
}
interface DatasetQuestion {
  key: string;
  paper: number;
  number: number;
  type: 'single' | 'multi';
  stem: string;
  options: DatasetOption[];
  answer: string;
  answerEvidence: {
    keyTable: string;
    keyTablePage: number;
    box: string;
    boxPage: number | null;
    boxRaw: string | null;
    status: string;
    note: string;
  };
  analysis: string;
  pages: { stem: number; analysis: number | null; answerKey: number };
  statuses: Record<string, string>;
  proofreadStatus: string;
  guideStatus: string;
  processing: { type: string; subtypes: string[]; learnMode: string };
  learnModeLabel: string;
  topic: string;
  editorialFocus: string;
  corrections: { field: string; page: number; before: string; after: string; count: number; reason: string }[];
  guide: GuideBlock[];
  annotations: {
    source: 'stem' | 'default' | 'personal';
    quote: string;
    role: string;
    priority: string;
    learnMode?: string;
    reason: string;
  }[];
  optionAnalysis: Record<
    string,
    { judgement: string; reason: string; evidence?: string; fix?: string; scope?: string }
  >;
  cards: CuratedCard[];
  units: string[];
  occluded: boolean;
  raw: { stem: string; options: DatasetOption[]; analysis: string };
}
interface Dataset {
  collection: { name: string; publisher: string; year: number; description: string };
  documents: Record<string, { code: string; filename: string; sha256: string; pdfPages: number; examYear: number }>;
  units: {
    code: string;
    title: string;
    thesis: string;
    conditions?: string;
    subject?: string;
    learnMode?: string;
    verified?: string;
    source?: string;
  }[];
  papers: {
    sequence: number;
    name: string;
    fullName: string;
    qPages: number[];
    aPages: number[];
    questions: DatasetQuestion[];
  }[];
  issues: {
    kind: string;
    severity: string;
    key: string;
    page: number | null;
    field: string;
    evidence: string;
    suggestion: string;
  }[];
}

const ROLE_COLOR: Record<string, string> = {
  core: 'yellow',
  reasoning: 'blue',
  boundary: 'teal',
  distinction: 'rose',
  fact: 'purple',
  background: 'gray',
};
const ROLE_LEGACY_TYPE: Record<string, string> = {
  core: 'knowledge',
  reasoning: 'supplement',
  boundary: 'knowledge',
  distinction: 'confusion',
  fact: 'knowledge',
  background: 'supplement',
};

function must<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

function hasUserContent(db: DB, questionId: number): boolean {
  const personal = db.prepare('SELECT 1 FROM question_personal_analysis WHERE question_id = ?').get(questionId);
  if (personal) return true;
  const annotated = db
    .prepare("SELECT 1 FROM annotations WHERE question_id = ? AND (layer = 'personal' OR author = 'user')")
    .get(questionId);
  if (annotated) return true;
  // 作答记录保存的是当时题目的版本快照，不阻止内容更新；个人层内容才阻止覆盖。
  const card = db
    .prepare("SELECT 1 FROM cards WHERE source_question_id = ? AND (layer = 'personal' OR edited = 1) LIMIT 1")
    .get(questionId);
  return !!card;
}

function guideToText(blocks: GuideBlock[]): string {
  return blocks.map((b) => `## ${b.heading}\n${b.text}`).join('\n\n');
}

function insertRevision(
  db: DB,
  questionId: number,
  row: { field: string; page: number; before: string; after: string; count: number; reason: string },
) {
  const exists = db
    .prepare(
      'SELECT 1 FROM content_revisions WHERE question_id = ? AND field = ? AND before = ? AND after = ? LIMIT 1',
    )
    .get(questionId, row.field, row.before, row.after);
  if (exists) return;
  db.prepare(
    'INSERT INTO content_revisions (question_id, field, page, before, after, count, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(questionId, row.field, row.page, row.before, row.after, row.count, row.reason, nowIso());
}

function upsertSourceDocument(db: DB, doc: Dataset['documents'][string]): number {
  const existing = db.prepare('SELECT id FROM source_documents WHERE code = ?').get(doc.code) as
    | { id: number }
    | undefined;
  if (existing) {
    db.prepare('UPDATE source_documents SET filename=?, sha256=?, pdf_pages=?, exam_year=? WHERE id=?').run(
      doc.filename,
      doc.sha256,
      doc.pdfPages,
      doc.examYear,
      existing.id,
    );
    return existing.id;
  }
  const info = db
    .prepare(
      'INSERT INTO source_documents (code, filename, sha256, pdf_pages, exam_year, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(doc.code, doc.filename, doc.sha256, doc.pdfPages, doc.examYear, nowIso());
  return Number(info.lastInsertRowid);
}

function upsertFragments(
  db: DB,
  docs: Record<string, number>,
  questionId: number,
  row: {
    role: string;
    doc: string;
    page: number;
    raw: string;
    corrected: string;
    status: string;
    occluded?: boolean;
  },
) {
  const existing = db
    .prepare(
      'SELECT id FROM source_fragments WHERE question_id = ? AND role = ? AND pdf_page = ? LIMIT 1',
    )
    .get(questionId, row.role, row.page) as { id: number } | undefined;
  if (existing) {
    db.prepare(
      'UPDATE source_fragments SET raw_ocr=?, corrected_text=?, status=?, occluded=?, document_id=? WHERE id=?',
    ).run(row.raw, row.corrected, row.status, row.occluded ? 1 : 0, docs[row.doc], existing.id);
    return;
  }
  db.prepare(
    `INSERT INTO source_fragments (document_id, question_id, role, pdf_page, raw_ocr, corrected_text, occluded, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(docs[row.doc], questionId, row.role, row.page, row.raw, row.corrected, row.occluded ? 1 : 0, row.status, nowIso());
}

function main() {
  if (!fs.existsSync(datasetPath)) throw new Error(`找不到数据集：${datasetPath}`);
  const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8')) as Dataset;
  const db = openDatabase(dbFile);
  const report = {
    startedAt: nowIso(),
    dataset: path.relative(ROOT, datasetPath),
    collectionId: 0,
    papers: [] as { id: number; sequence: number; created: boolean; questions: number }[],
    createdQuestions: 0,
    updatedQuestions: 0,
    skippedQuestions: 0,
    preservedUserContent: 0,
    annotations: 0,
    guides: 0,
    cards: 0,
    units: 0,
    issues: 0,
    fragments: 0,
    skipped: [] as { key: string; reason: string }[],
    finishedAt: '',
  };

  const docs: Record<string, number> = {};
  for (const doc of Object.values(dataset.documents)) docs[doc.code] = upsertSourceDocument(db, doc);

  let collection = db
    .prepare('SELECT * FROM collections WHERE name = ? AND year = ?')
    .get(dataset.collection.name, dataset.collection.year) as { id: number } | undefined;
  if (!collection) {
    collection = createCollection(db, {
      name: dataset.collection.name,
      year: dataset.collection.year,
      publisher: dataset.collection.publisher,
      description: dataset.collection.description,
      sortOrder: 0,
    });
  }
  const collectionId = collection.id;
  report.collectionId = collectionId;

  const unitIds = new Map<string, number>();
  for (const unit of dataset.units) {
    const existing = db.prepare('SELECT id FROM knowledge_units WHERE code = ?').get(unit.code) as
      | { id: number }
      | undefined;
    if (existing) {
      unitIds.set(unit.code, existing.id);
      db.prepare(
        'UPDATE knowledge_units SET title=?, thesis=?, conditions=?, subject=?, learn_mode=?, exam_year=?, verified_status=?, source_note=? WHERE id=?',
      ).run(
        unit.title,
        unit.thesis,
        unit.conditions ?? '',
        unit.subject ?? '综合',
        unit.learnMode ?? 'understand',
        2026,
        unit.verified ?? 'draft',
        unit.source ?? '',
        existing.id,
      );
    } else {
      const info = db
        .prepare(
          `INSERT INTO knowledge_units (code, title, thesis, conditions, subject, learn_mode, exam_year, verified_status, source_note, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 2026, ?, ?, ?)`,
        )
        .run(
          unit.code,
          unit.title,
          unit.thesis,
          unit.conditions ?? '',
          unit.subject ?? '综合',
          unit.learnMode ?? 'understand',
          unit.verified ?? 'draft',
          unit.source ?? '',
          nowIso(),
        );
      unitIds.set(unit.code, Number(info.lastInsertRowid));
    }
    report.units++;
  }

  const questionIds = new Map<string, { id: number; paperId: number }>();

  for (const paper of dataset.papers) {
    let paperRow = db
      .prepare('SELECT id FROM papers WHERE collection_id = ? AND sequence = ?')
      .get(collectionId, paper.sequence) as { id: number } | undefined;
    let created = false;
    if (!paperRow) {
      paperRow = createPaper(db, {
        collectionId,
        year: 2026,
        name: paper.name,
        fullName: paper.fullName,
        sequence: paper.sequence,
        defaultDurationMinutes: 40,
      });
      created = true;
    } else {
      db.prepare('UPDATE papers SET year=?, name=?, full_name=? WHERE id=?').run(
        2026,
        paper.name,
        paper.fullName,
        paperRow.id,
      );
    }
    const paperId = paperRow.id;
    const paperReport = { id: paperId, sequence: paper.sequence, created, questions: 0 };

    for (const q of paper.questions) {
      const existing = db
        .prepare('SELECT * FROM questions WHERE paper_id = ? AND number = ?')
        .get(paperId, q.number) as Record<string, unknown> | undefined;
      let questionId: number;
      const optionInputs = q.options.map((o) => ({
        content: o.content,
        isCorrect: q.answer.includes(o.label),
      }));

      if (!existing) {
        questionId = createQuestion(db, paperId, {
          number: q.number,
          type: q.type,
          stem: q.stem,
          defaultAnalysis: q.analysis,
          score: q.type === 'single' ? 1 : 2,
          options: optionInputs,
          allowOptionShuffle: q.type === 'multi' ? true : true,
        });
        report.createdQuestions++;
      } else if (existing.source_kind !== 'pdf-2026-xiao4') {
        report.skippedQuestions++;
        report.skipped.push({ key: q.key, reason: '同题号已有非本来源题目，未覆盖' });
        continue;
      } else if (hasUserContent(db, existing.id as number)) {
        questionId = existing.id as number;
        report.skippedQuestions++;
        report.preservedUserContent++;
        report.skipped.push({ key: q.key, reason: '已有作答/个人解析/个人标注/个人卡片，仅更新来源与状态' });
      } else if (forceRefresh || existing.proofread_status !== 'proofread') {
        const currentOptions = db
          .prepare('SELECT id, content, is_correct FROM options WHERE question_id = ? ORDER BY sort_order, id')
          .all(existing.id) as { id: number; content: string; is_correct: number }[];
        questionId = existing.id as number;
        updateQuestion(db, questionId, {
          number: q.number,
          type: q.type,
          stem: q.stem,
          defaultAnalysis: q.analysis,
          options: optionInputs.map((o, index) => ({
            id: currentOptions[index]?.id,
            content: o.content,
            isCorrect: o.isCorrect,
          })),
          reason: 'source-import',
        });
        report.updatedQuestions++;
      } else {
        questionId = existing.id as number;
        report.skippedQuestions++;
        report.skipped.push({ key: q.key, reason: '已是校对稿，未覆盖（可用 --force-refresh）' });
      }

      questionIds.set(q.key, { id: questionId, paperId });
      paperReport.questions++;

      db.prepare(
        "UPDATE questions SET exam_year=?, source_kind='pdf-2026-xiao4', proofread_status=? WHERE id=?",
      ).run(2026, q.proofreadStatus, questionId);

      const pageImage = `/api/attachments/source-pages/q-${String(q.pages.stem).padStart(2, '0')}.jpg`;
      const pageFrom = q.pages.stem;
      const pageTo = q.pages.analysis ?? q.pages.stem;
      const sourceExisting = db
        .prepare('SELECT question_id FROM question_source WHERE question_id = ?')
        .get(questionId);
      const sourceValues = [
        Math.min(pageFrom, pageTo),
        Math.max(pageFrom, pageTo),
        pageImage,
        q.statuses.stem,
        q.statuses.options,
        q.statuses.answer,
        q.statuses.analysis,
        q.guideStatus,
        q.processing.type,
        JSON.stringify(q.processing.subtypes),
        q.processing.learnMode,
        q.editorialFocus,
        q.occluded ? 1 : 0,
        nowIso(),
        q.proofreadStatus,
        q.proofreadStatus === 'proofread' ? nowIso() : null,
        questionId,
      ] as const;
      if (sourceExisting) {
        db.prepare(
          `UPDATE question_source SET exam_year=2026, pdf_page_from=?, pdf_page_to=?, page_image=?,
            stem_status=?, options_status=?, answer_status=?, analysis_status=?, guide_status=?,
            processing_type=?, processing_subtypes=?, learn_mode=?, editorial_note=?, occluded=?, updated_at=?,
            proofread_status=?, proofread_at=? WHERE question_id=?`,
        ).run(...sourceValues);
      } else {
        db.prepare(
          `INSERT INTO question_source (exam_year, pdf_page_from, pdf_page_to, page_image, stem_status, options_status,
            answer_status, analysis_status, guide_status, processing_type, processing_subtypes, learn_mode,
            editorial_note, occluded, updated_at, proofread_status, proofread_at, question_id)
           VALUES (2026, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(...sourceValues);
      }

      const evidence = q.answerEvidence;
      db.prepare(
        `INSERT INTO answer_evidence (question_id, key_table_value, key_table_page, key_table_source,
          box_value, box_page, box_raw, status, note, reviewed_at)
         VALUES (?, ?, ?, 'assistant_image_transcription', ?, ?, ?, ?, ?, ?)
         ON CONFLICT(question_id) DO UPDATE SET key_table_value=excluded.key_table_value,
          key_table_page=excluded.key_table_page, box_value=excluded.box_value, box_page=excluded.box_page,
          box_raw=excluded.box_raw, status=excluded.status, note=excluded.note, reviewed_at=excluded.reviewed_at`,
      ).run(
        questionId,
        evidence.keyTable,
        evidence.keyTablePage,
        evidence.box || null,
        evidence.boxPage,
        evidence.boxRaw,
        evidence.status,
        evidence.note,
        q.statuses.answer === 'proofread' || q.statuses.answer === 'cross_checked' ? nowIso() : null,
      );

      // 来源片段：题干、选项、解析（原 OCR 与校对文本分开）
      upsertFragments(db, docs, questionId, {
        role: 'stem',
        doc: 'Q',
        page: q.pages.stem,
        raw: q.raw.stem,
        corrected: q.stem,
        status: q.statuses.stem,
        occluded: false,
      });
      report.fragments++;
      for (const opt of q.options) {
        const rawOpt = q.raw.options.find((o) => o.label === opt.label)?.content ?? '';
        upsertFragments(db, docs, questionId, {
          role: `option:${opt.label}`,
          doc: 'Q',
          page: q.pages.stem,
          raw: rawOpt,
          corrected: opt.content,
          status: q.statuses.options,
        });
      }
      if (q.pages.analysis) {
        upsertFragments(db, docs, questionId, {
          role: 'analysis',
          doc: 'A',
          page: q.pages.analysis,
          raw: q.raw.analysis,
          corrected: q.analysis,
          status: q.statuses.analysis,
          occluded: q.occluded,
        });
      }

      // 选项分析
      const optionRows = db
        .prepare('SELECT id, label, is_correct FROM options WHERE question_id = ? ORDER BY sort_order')
        .all(questionId) as { id: number; label: string; is_correct: number }[];
      for (const row of optionRows) {
        const curated = q.optionAnalysis[row.label];
        db.prepare(
          `INSERT INTO option_analysis (option_id, selected, content_judgement, reason_code, evidence, minimal_fix, scope_note, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(option_id) DO UPDATE SET selected=excluded.selected, content_judgement=excluded.content_judgement,
            reason_code=excluded.reason_code, evidence=excluded.evidence, minimal_fix=excluded.minimal_fix,
            scope_note=excluded.scope_note, updated_at=excluded.updated_at`,
        ).run(
          row.id,
          row.is_correct,
          curated?.judgement ?? (row.is_correct ? 'true' : 'not_assessed'),
          curated?.reason ?? (row.is_correct ? 'supported' : 'unresolved'),
          curated?.evidence ?? '',
          curated?.fix ?? '',
          curated?.scope ?? '',
          nowIso(),
        );
      }

      // 修订记录
      for (const revision of q.corrections) insertRevision(db, questionId, revision);

      // 辅助讲解（草稿层，不冒充原书）
      if (q.guide.length) {
        const content = guideToText(q.guide);
        const existingGuide = db
          .prepare("SELECT id, content FROM question_guides WHERE question_id = ? AND layer = 'assisted'")
          .get(questionId) as { id: number; content: string } | undefined;
        if (!existingGuide) {
          const info = db
            .prepare(
              `INSERT INTO question_guides (question_id, layer, content, version, status, evidence_json, created_at, updated_at)
               VALUES (?, 'assisted', ?, 1, 'draft', ?, ?, ?)`,
            )
            .run(
              questionId,
              content,
              JSON.stringify(q.guide.map((b) => ({ heading: b.heading, kind: b.kind, ref: b.ref ?? null }))),
              nowIso(),
              nowIso(),
            );
          db.prepare(
            'INSERT INTO guide_revisions (guide_id, version, content, status, note, created_at) VALUES (?, 1, ?, ?, ?, ?)',
          ).run(Number(info.lastInsertRowid), content, 'draft', 'import', nowIso());
          report.guides++;
        }
      }

      // 标注：先确认 quote 在绑定版本中唯一
      for (const annotation of q.annotations) {
        const targetText =
          annotation.source === 'stem'
            ? q.stem
            : annotation.source === 'default'
              ? q.analysis
              : '';
        const located = locateQuote(targetText, annotation.quote);
        if (!located) {
          db.prepare(
            `INSERT INTO quality_issues (kind, severity, question_id, page, field, evidence, suggestion, status, created_at)
             VALUES ('annotation_anchor_missing', 'warning', ?, ?, 'annotation', ?, '标注引用无法在文本中唯一定位，未导入。', 'open', ?)`,
          ).run(questionId, q.pages.analysis, annotation.quote.slice(0, 60), nowIso());
          continue;
        }
        const duplicate = db
          .prepare(
            "SELECT 1 FROM annotations WHERE question_id = ? AND source = ? AND quote = ? AND role = ? LIMIT 1",
          )
          .get(questionId, annotation.source, annotation.quote, annotation.role);
        if (duplicate) continue;
        createAnnotation(db, questionId, {
          source: annotation.source,
          blockId: located.blockId,
          startOffset: located.start,
          endOffset: located.end,
          quote: annotation.quote,
          color: ROLE_COLOR[annotation.role] ?? 'yellow',
          note: '',
          contentType: ROLE_LEGACY_TYPE[annotation.role] ?? 'knowledge',
          role: annotation.role,
          roles: [annotation.role],
          reason: annotation.reason,
          priority: annotation.priority,
          learnMode: annotation.learnMode ?? q.processing.learnMode,
          layer: 'default',
          tags: [],
        });
        report.annotations++;
      }

      // 卡片
      for (const card of q.cards) {
        const existingCard = db
          .prepare('SELECT id FROM cards WHERE source_question_id = ? AND title = ?')
          .get(questionId, card.title) as { id: number } | undefined;
        let cardId = existingCard?.id;
        if (!cardId) {
          const created = createCard(db, {
            type: card.type,
            title: card.title,
            front: card.front ?? '',
            back: card.back ?? '',
            clozeText: card.clozeText ?? '',
            compare: card.compare,
            trap: card.trap ?? null,
            sourceQuestionId: questionId,
            sourceKind: 'guide',
            studyRequirement: q.processing.learnMode,
            contentType: 'knowledge',
            questionIds: [questionId],
          });
          cardId = created.id;
          db.prepare("UPDATE cards SET review_status='reviewed', layer='default' WHERE id=?").run(cardId);
          report.cards++;
        }
        for (const unitCode of q.units) {
          const unitId = unitIds.get(unitCode);
          if (unitId) db.prepare('INSERT OR IGNORE INTO card_units (card_id, unit_id) VALUES (?, ?)').run(cardId, unitId);
        }
      }

      // 知识单元关联
      for (const unitCode of q.units) {
        const unitId = unitIds.get(unitCode);
        if (!unitId) continue;
        db.prepare(
          'INSERT OR IGNORE INTO question_units (question_id, unit_id, relation, note) VALUES (?, ?, ?, ?)',
        ).run(questionId, unitId, 'topic', '');
      }

    }
    report.papers.push(paperReport);
  }

  // 问题清单
  for (const issue of dataset.issues) {
    const qid = questionIds.get(issue.key)?.id ?? null;
    const exists = db
      .prepare(
        'SELECT id FROM quality_issues WHERE kind=? AND evidence=? AND (question_id IS ? OR question_id = ?) LIMIT 1',
      )
      .get(issue.kind, issue.evidence, qid, qid) as { id: number } | undefined;
    if (exists) continue;
    db.prepare(
      `INSERT INTO quality_issues (kind, severity, question_id, page, field, evidence, suggestion, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
    ).run(issue.kind, issue.severity, qid, issue.page, issue.field, issue.evidence, issue.suggestion, nowIso());
    report.issues++;
  }

  report.finishedAt = nowIso();
  const reportPath = path.join(ROOT, 'data/source/import-report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  console.log(`\n导入完成：${path.relative(ROOT, reportPath)}`);
}

main();
