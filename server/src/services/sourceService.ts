import { type DB, nowIso } from '../db/index.js';
import { badRequest, notFound, parseJson } from '../lib/http.js';
import { blocksOf } from './annotationService.js';

const QUESTION_STATUSES = new Set([
  'ocr_draft',
  'auto_checked',
  'cross_checked',
  'key_table_only',
  'proofread',
  'needs_review',
]);

export interface SourceFilters {
  paperId?: number;
  collectionId?: number;
  status?: string;
  search?: string;
  issueOnly?: boolean;
}

export function sourceOverview(db: DB, filters: SourceFilters) {
  const where: string[] = ['qs.question_id IS NOT NULL'];
  const params: unknown[] = [];
  if (filters.paperId) {
    where.push('p.id = ?');
    params.push(filters.paperId);
  }
  if (filters.collectionId) {
    where.push('c.id = ?');
    params.push(filters.collectionId);
  }
  if (filters.status) {
    where.push('qs.proofread_status = ?');
    params.push(filters.status);
  }
  if (filters.search) {
    where.push('(q.stem LIKE ? OR qs.editorial_note LIKE ? OR q.number = ?)');
    const like = `%${filters.search}%`;
    params.push(like, like, Number(filters.search) || -1);
  }
  if (filters.issueOnly) {
    where.push('EXISTS (SELECT 1 FROM quality_issues qi WHERE qi.question_id = q.id AND qi.status = ?)');
    params.push('open');
  }
  const rows = db
    .prepare(
      `SELECT q.id, q.number, q.type, q.stem, q.stem AS stem_text, p.id AS paper_id, p.full_name AS paper_name,
        c.name AS collection_name, qs.proofread_status, qs.stem_status, qs.options_status, qs.answer_status,
        qs.analysis_status, qs.guide_status, qs.processing_type, qs.editorial_note, qs.pdf_page_from,
        qs.occluded, qs.exam_year,
        (SELECT COUNT(*) FROM quality_issues qi WHERE qi.question_id = q.id AND qi.status = 'open') AS open_issues
       FROM questions q JOIN papers p ON p.id = q.paper_id JOIN collections c ON c.id = p.collection_id
       LEFT JOIN question_source qs ON qs.question_id = q.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY p.sequence, q.number`,
    )
    .all(...params) as Record<string, unknown>[];

  const summary = db
    .prepare(
      `SELECT qs.proofread_status AS status, COUNT(*) AS count
       FROM question_source qs GROUP BY qs.proofread_status ORDER BY count DESC`,
    )
    .all() as { status: string; count: number }[];
  const issueCounts = db
    .prepare("SELECT severity, COUNT(*) AS count FROM quality_issues WHERE status='open' GROUP BY severity")
    .all() as { severity: string; count: number }[];
  const dimension = db
    .prepare(
      `SELECT
        SUM(CASE WHEN qs.answer_status = 'cross_checked' THEN 1 ELSE 0 END) AS answers_cross_checked,
        SUM(CASE WHEN qs.analysis_status = 'proofread' THEN 1 ELSE 0 END) AS analysis_proofread,
        SUM(CASE WHEN qs.guide_status != 'none' THEN 1 ELSE 0 END) AS guides,
        SUM(CASE WHEN qs.occluded = 1 THEN 1 ELSE 0 END) AS occluded
       FROM question_source qs`,
    )
    .get() as Record<string, number>;
  return {
    questions: rows.map((r) => ({
      ...r,
      stem: String(r.stem).slice(0, 90),
      open_issues: Number(r.open_issues ?? 0),
      occluded: !!r.occluded,
    })),
    summary,
    issueCounts,
    dimension,
  };
}

export function sourceQuestion(db: DB, id: number) {
  const q = db
    .prepare(
      `SELECT q.*, p.full_name AS paper_name, p.sequence AS paper_sequence, c.name AS collection_name
       FROM questions q JOIN papers p ON p.id = q.paper_id JOIN collections c ON c.id = p.collection_id
       WHERE q.id = ?`,
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!q) throw notFound('题目不存在');
  const source = db.prepare('SELECT * FROM question_source WHERE question_id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  const evidence = db.prepare('SELECT * FROM answer_evidence WHERE question_id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  const fragments = db
    .prepare('SELECT * FROM source_fragments WHERE question_id = ? ORDER BY id')
    .all(id) as Record<string, unknown>[];
  const options = db
    .prepare(
      `SELECT o.*, oa.selected, oa.content_judgement, oa.reason_code, oa.evidence, oa.minimal_fix, oa.scope_note
       FROM options o LEFT JOIN option_analysis oa ON oa.option_id = o.id
       WHERE o.question_id = ? ORDER BY o.sort_order`,
    )
    .all(id) as Record<string, unknown>[];
  const issues = db
    .prepare('SELECT * FROM quality_issues WHERE question_id = ? ORDER BY status, severity, id')
    .all(id) as Record<string, unknown>[];
  const units = db
    .prepare(
      `SELECT u.*, qu.relation, qu.note AS link_note FROM knowledge_units u
       JOIN question_units qu ON qu.unit_id = u.id WHERE qu.question_id = ? ORDER BY u.code`,
    )
    .all(id) as Record<string, unknown>[];
  const guides = db
    .prepare('SELECT * FROM question_guides WHERE question_id = ? ORDER BY layer')
    .all(id) as Record<string, unknown>[];
  const corrections = db
    .prepare(
      `SELECT id, field, page, before, after, count, reason, created_at FROM content_revisions
       WHERE question_id = ? ORDER BY id`,
    )
    .all(id) as Record<string, unknown>[];
  return {
    question: {
      ...q,
      tags: parseJson<string[]>(String(q.tags), []),
      dateSource: source?.exam_year ?? q.exam_year ?? 2026,
    },
    source: source ?? null,
    evidence: evidence ?? null,
    fragments,
    options: options.map((o) => ({ ...o, is_correct: !!o.is_correct, selected: !!o.selected })),
    issues,
    units,
    guides: guides.map((g) => ({ ...g, evidence: parseJson<unknown[]>(String(g.evidence_json), []) })),
    corrections,
  };
}

export function updateQuestionSource(
  db: DB,
  id: number,
  input: Partial<{
    stemStatus: string;
    optionsStatus: string;
    answerStatus: string;
    analysisStatus: string;
    guideStatus: string;
    processingType: string;
    processingSubtypes: string[];
    learnMode: string;
    editorialNote: string;
    occluded: boolean;
    proofreadStatus: string;
    pageFrom: number;
    pageTo: number;
  }>,
) {
  const row = db.prepare('SELECT * FROM question_source WHERE question_id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw notFound('题目来源记录不存在');
  for (const key of ['stemStatus', 'optionsStatus', 'answerStatus', 'analysisStatus', 'proofreadStatus']) {
    const value = input[key as keyof typeof input];
    if (value !== undefined && !QUESTION_STATUSES.has(String(value))) throw badRequest('校对状态无效');
  }
  const at = nowIso();
  db.prepare(
    `UPDATE question_source SET stem_status=?, options_status=?, answer_status=?, analysis_status=?,
      guide_status=?, processing_type=?, processing_subtypes=?, learn_mode=?, editorial_note=?,
      occluded=?, pdf_page_from=?, pdf_page_to=?, updated_at=? WHERE question_id=?`,
  ).run(
    input.stemStatus ?? row.stem_status,
    input.optionsStatus ?? row.options_status,
    input.answerStatus ?? row.answer_status,
    input.analysisStatus ?? row.analysis_status,
    input.guideStatus ?? row.guide_status,
    input.processingType ?? row.processing_type,
    JSON.stringify(input.processingSubtypes ?? parseJson<string[]>(String(row.processing_subtypes), [])),
    input.learnMode === undefined ? row.learn_mode : input.learnMode,
    input.editorialNote ?? row.editorial_note,
    input.occluded === undefined ? row.occluded : input.occluded ? 1 : 0,
    input.pageFrom ?? row.pdf_page_from,
    input.pageTo ?? row.pdf_page_to,
    at,
    id,
  );
  // 按四维状态推导总状态：只有四维都 proofread 才算 proofread。
  const next = db.prepare('SELECT * FROM question_source WHERE question_id = ?').get(id) as Record<string, unknown>;
  const allProofread = ['stem_status', 'options_status', 'answer_status', 'analysis_status'].every(
    (k) => next[k] === 'proofread',
  );
  const anyNeeds = ['stem_status', 'options_status', 'answer_status', 'analysis_status'].some(
    (k) => next[k] === 'needs_review',
  );
  const derived = input.proofreadStatus ?? (anyNeeds ? 'needs_review' : allProofread ? 'proofread' : 'auto_checked');
  db.prepare('UPDATE question_source SET proofread_status=?, updated_at=? WHERE question_id=?').run(derived, at, id);
  db.prepare('UPDATE questions SET proofread_status=? WHERE id=?').run(derived, id);
  return sourceQuestion(db, id);
}

export function listIssues(
  db: DB,
  filters: { status?: string; paperId?: number; questionId?: number; severity?: string; page?: number },
) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.status) {
    where.push('qi.status = ?');
    params.push(filters.status);
  }
  if (filters.severity) {
    where.push('qi.severity = ?');
    params.push(filters.severity);
  }
  if (filters.paperId) {
    where.push('q.paper_id = ?');
    params.push(filters.paperId);
  }
  if (filters.questionId) {
    where.push('qi.question_id = ?');
    params.push(filters.questionId);
  }
  if (filters.page) {
    where.push('qi.page = ?');
    params.push(filters.page);
  }
  const rows = db
    .prepare(
      `SELECT qi.*, q.number, q.stem, p.full_name AS paper_name, p.id AS paper_id
       FROM quality_issues qi
       LEFT JOIN questions q ON q.id = qi.question_id
       LEFT JOIN papers p ON p.id = q.paper_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY CASE qi.status WHEN 'open' THEN 0 ELSE 1 END, CASE qi.severity WHEN 'error' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, qi.id`,
    )
    .all(...params) as Record<string, unknown>[];
  return rows.map((r) => ({ ...r, stem: r.stem ? String(r.stem).slice(0, 80) : null }));
}

export function createIssue(
  db: DB,
  input: {
    kind: string;
    severity?: string;
    questionId?: number | null;
    page?: number | null;
    field?: string;
    evidence?: string;
    suggestion?: string;
  },
) {
  if (!input.kind?.trim()) throw badRequest('问题类型不能为空');
  if (!input.evidence?.trim()) throw badRequest('问题需要说明证据或现象');
  const at = nowIso();
  const info = db
    .prepare(
      `INSERT INTO quality_issues (kind, severity, question_id, page, field, evidence, suggestion, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
    )
    .run(
      input.kind.trim(),
      input.severity ?? 'warning',
      input.questionId ?? null,
      input.page ?? null,
      input.field ?? '',
      input.evidence.trim(),
      input.suggestion ?? '',
      at,
    );
  return { id: Number(info.lastInsertRowid) };
}

export function resolveIssue(db: DB, id: number, input: { status?: string; resolution?: string }) {
  const row = db.prepare('SELECT * FROM quality_issues WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw notFound('问题记录不存在');
  const status = input.status ?? 'resolved';
  if (!['open', 'resolved', 'ignored'].includes(status)) throw badRequest('问题状态无效');
  const at = nowIso();
  db.prepare('UPDATE quality_issues SET status=?, resolution=?, resolved_at=? WHERE id=?').run(
    status,
    input.resolution ?? row.resolution ?? '',
    status === 'open' ? null : at,
    id,
  );
  return { ok: true, status };
}

export function getGuides(db: DB, questionId: number) {
  const guides = db
    .prepare('SELECT * FROM question_guides WHERE question_id = ? ORDER BY layer')
    .all(questionId) as Record<string, unknown>[];
  return guides.map((g) => ({ ...g, evidence: parseJson<unknown[]>(String(g.evidence_json), []) }));
}

export function saveGuide(
  db: DB,
  questionId: number,
  input: { layer?: string; content: string; status?: string; evidence?: unknown[]; note?: string },
) {
  if (!input.content?.trim()) throw badRequest('讲解内容不能为空');
  const layer = input.layer === 'personal' ? 'personal' : 'assisted';
  const status = ['draft', 'reviewed'].includes(input.status ?? '') ? String(input.status) : 'draft';
  const at = nowIso();
  return db.transaction(() => {
    const existing = db
      .prepare('SELECT * FROM question_guides WHERE question_id = ? AND layer = ?')
      .get(questionId, layer) as Record<string, unknown> | undefined;
    if (existing) {
      const version = Number(existing.version) + 1;
      db.prepare(
        'UPDATE question_guides SET content=?, version=?, status=?, evidence_json=?, updated_at=? WHERE id=?',
      ).run(input.content, version, status, JSON.stringify(input.evidence ?? []), at, existing.id);
      db.prepare(
        'INSERT INTO guide_revisions (guide_id, version, content, status, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(existing.id, version, input.content, status, input.note ?? '', at);
      db.prepare(
        "UPDATE question_source SET guide_status=?, updated_at=? WHERE question_id=?",
      ).run(status === 'reviewed' ? 'reviewed' : 'draft', at, questionId);
      return { id: existing.id, version, status };
    }
    const info = db
      .prepare(
        `INSERT INTO question_guides (question_id, layer, content, version, status, evidence_json, created_at, updated_at)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?)`,
      )
      .run(questionId, layer, input.content, status, JSON.stringify(input.evidence ?? []), at, at);
    const guideId = Number(info.lastInsertRowid);
    db.prepare(
      'INSERT INTO guide_revisions (guide_id, version, content, status, note, created_at) VALUES (?, 1, ?, ?, ?, ?)',
    ).run(guideId, input.content, status, input.note ?? '', at);
    db.prepare("UPDATE question_source SET guide_status=?, updated_at=? WHERE question_id=?").run(
      status === 'reviewed' ? 'reviewed' : 'draft',
      at,
      questionId,
    );
    return { id: guideId, version: 1, status };
  })();
}

export function guideRevisions(db: DB, guideId: number) {
  return db
    .prepare('SELECT id, version, content, status, note, created_at FROM guide_revisions WHERE guide_id = ? ORDER BY version DESC')
    .all(guideId);
}

export function saveOptionAnalysis(
  db: DB,
  optionId: number,
  input: {
    contentJudgement?: string;
    reasonCode?: string;
    evidence?: string;
    minimalFix?: string;
    scopeNote?: string;
  },
) {
  const option = db.prepare('SELECT o.*, q.id AS qid FROM options o JOIN questions q ON q.id = o.question_id WHERE o.id = ?').get(optionId) as
    | { id: number; qid: number; is_correct: number }
    | undefined;
  if (!option) throw notFound('选项不存在');
  const judgements = ['true', 'false', 'context_dependent', 'not_assessed'];
  if (input.contentJudgement && !judgements.includes(input.contentJudgement)) {
    throw badRequest('内容判断无效');
  }
  const reasonCodes = [
    'supported',
    'false_claim',
    'pairing_mismatch',
    'scope_mismatch',
    'time_mismatch',
    'condition_missing',
    'overgeneralized',
    'relation_reversed',
    'not_supported',
    'unresolved',
  ];
  if (input.reasonCode && !reasonCodes.includes(input.reasonCode)) throw badRequest('理由编码无效');
  const at = nowIso();
  db.prepare(
    `INSERT INTO option_analysis (option_id, selected, content_judgement, reason_code, evidence, minimal_fix, scope_note, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(option_id) DO UPDATE SET selected=excluded.selected, content_judgement=excluded.content_judgement,
      reason_code=excluded.reason_code, evidence=excluded.evidence, minimal_fix=excluded.minimal_fix,
      scope_note=excluded.scope_note, updated_at=excluded.updated_at`,
  ).run(
    optionId,
    option.is_correct,
    input.contentJudgement ?? 'not_assessed',
    input.reasonCode ?? (option.is_correct ? 'supported' : 'unresolved'),
    input.evidence ?? '',
    input.minimalFix ?? '',
    input.scopeNote ?? '',
    at,
  );
  return { ok: true };
}

export function listUnits(db: DB, subject?: string) {
  const rows = (
    subject
      ? db.prepare('SELECT * FROM knowledge_units WHERE subject = ? ORDER BY code').all(subject)
      : db.prepare('SELECT * FROM knowledge_units ORDER BY subject, code').all()
  ) as Record<string, unknown>[];
  return rows.map((u) => ({
    ...u,
    questionCount: (
      db.prepare('SELECT COUNT(*) AS c FROM question_units WHERE unit_id = ?').get(u.id) as { c: number }
    ).c,
    cardCount: (db.prepare('SELECT COUNT(*) AS c FROM card_units WHERE unit_id = ?').get(u.id) as { c: number }).c,
  }));
}

export function createUnit(
  db: DB,
  input: {
    code: string;
    title: string;
    thesis: string;
    conditions?: string;
    subject?: string;
    learnMode?: string;
    examYear?: number;
    verifiedStatus?: string;
    sourceNote?: string;
  },
) {
  if (!input.code?.trim() || !input.title?.trim() || !input.thesis?.trim()) {
    throw badRequest('知识单元需要编码、标题和命题');
  }
  try {
    const info = db
      .prepare(
        `INSERT INTO knowledge_units (code, title, thesis, conditions, subject, learn_mode, exam_year, verified_status, source_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.code.trim(),
        input.title.trim(),
        input.thesis.trim(),
        input.conditions ?? '',
        input.subject ?? '综合',
        input.learnMode ?? 'understand',
        input.examYear ?? 2026,
        input.verifiedStatus ?? 'draft',
        input.sourceNote ?? '',
        nowIso(),
      );
    return { id: Number(info.lastInsertRowid) };
  } catch {
    throw badRequest('知识单元编码已存在');
  }
}

export function linkQuestionUnits(
  db: DB,
  questionId: number,
  links: { unitId: number; relation?: string; note?: string }[],
) {
  db.transaction(() => {
    for (const link of links) {
      db.prepare(
        `INSERT INTO question_units (question_id, unit_id, relation, note) VALUES (?, ?, ?, ?)
         ON CONFLICT(question_id, unit_id) DO UPDATE SET relation=excluded.relation, note=excluded.note`,
      ).run(questionId, link.unitId, link.relation ?? 'related', link.note ?? '');
    }
  })();
  return { ok: true };
}

/** 校验标注引用能在指定版本中唯一定位，返回块与偏移（UTF-16，与前端一致）。 */
export function locateQuote(text: string, quote: string): { blockId: string; start: number; end: number } | null {
  const blocks = blocksOf(text);
  let found: { blockId: string; start: number; end: number } | null = null;
  blocks.forEach((block, index) => {
    let from = 0;
    while (from <= block.length) {
      const pos = block.indexOf(quote, from);
      if (pos === -1) break;
      if (found) return;
      found = { blockId: `p${index}`, start: pos, end: pos + quote.length };
      from = pos + 1;
    }
  });
  return found;
}
