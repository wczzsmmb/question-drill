import { type DB, nowIso } from '../db/index.js';
import { badRequest, notFound, parseJson } from '../lib/http.js';
import { uid } from '../lib/scope.js';
import type { OptionSnapshot, QuestionSnapshot } from '../types.js';
import { listAnnotations, reanchorAnnotations } from './annotationService.js';

export interface OptionInput {
  id?: number;
  content: string;
  isCorrect: boolean;
}

export interface QuestionInput {
  number?: number;
  type: 'single' | 'multi';
  stem: string;
  imageUrl?: string | null;
  score?: number;
  allowOptionShuffle?: boolean;
  defaultAnalysis?: string;
  studyRequirement?: string | null;
  contentType?: string | null;
  tags?: string[];
  options: OptionInput[];
  /** 填空题的空的个数；>0 时不再走选择题的选项校验 */
  blankCount?: number;
  /** 每空一个参考答案，长度必须等于 blankCount */
  blankAnswer?: string[];
  knowledgePointIds?: number[];
}

function parseBlankAnswer(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item));
}

function normalizeBlank(
  input: { blankCount?: number; blankAnswer?: string[] },
  fallback: { count: number; answer: string[] },
): { count: number; answer: string[] } {
  let count: number;
  if (input.blankCount !== undefined) {
    count = Number(input.blankCount);
  } else if (fallback.count > 0) {
    count = fallback.count;
  } else if (input.blankAnswer !== undefined) {
    count = input.blankAnswer.length;
  } else {
    count = 0;
  }
  if (!Number.isInteger(count) || count < 0) throw badRequest('填空数量必须是非负整数');
  const answer = input.blankAnswer !== undefined ? input.blankAnswer : count === fallback.count ? fallback.answer : [];
  if (answer.some((item) => typeof item !== 'string')) throw badRequest('填空题参考答案必须是字符串数组');
  if (count === 0) return { count: 0, answer: input.blankAnswer ?? [] };
  if (answer.length !== count) throw badRequest('填空题参考答案数量必须与填空数量一致');
  return { count, answer };
}

export function snapshotFromRow(questionId: number, db: DB): QuestionSnapshot {
  const q = db.prepare('SELECT * FROM questions WHERE id = ?').get(questionId) as
    | {
        id: number;
        number: number;
        type: 'single' | 'multi';
        stem: string;
        image_url: string | null;
        score: number;
        allow_option_shuffle: number;
        default_analysis: string;
        default_analysis_version: number;
        blank_count: number;
        blank_answer: string;
      }
    | undefined;
  if (!q) throw notFound('题目不存在');
  const options = db
    .prepare('SELECT * FROM options WHERE question_id = ? ORDER BY sort_order, id')
    .all(questionId) as { id: number; label: string; content: string; is_correct: number; sort_order: number }[];
  return {
    id: q.id,
    number: q.number,
    type: q.type,
    stem: q.stem,
    imageUrl: q.image_url,
    score: q.score,
    allowOptionShuffle: !!q.allow_option_shuffle,
    defaultAnalysis: q.default_analysis,
    defaultAnalysisVersion: q.default_analysis_version,
    blankCount: Number(q.blank_count ?? 0),
    blankAnswer: parseBlankAnswer(parseJson<unknown>(q.blank_answer, [])),
    options: options.map((o) => ({
      id: o.id,
      label: o.label,
      content: o.content,
      isCorrect: !!o.is_correct,
      sortOrder: o.sort_order,
    })),
  };
}

function writeVersion(db: DB, questionId: number, version: number, reason: string): void {
  const snapshot = snapshotFromRow(questionId, db);
  db.prepare(
    'INSERT INTO question_versions (question_id, version, snapshot, reason, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(questionId, version, JSON.stringify(snapshot), reason, nowIso());
}

function validateOptions(type: 'single' | 'multi', options: OptionInput[]): void {
  if (options.length < 2) throw badRequest('至少需要两个选项');
  if (options.some((o) => !o.content.trim())) throw badRequest('选项内容不能为空');
  const correct = options.filter((o) => o.isCorrect).length;
  if (correct === 0) throw badRequest('缺少正确答案');
  if (type === 'single' && correct !== 1) throw badRequest('单选题必须且只能有一个正确选项');
  if (type === 'multi' && correct < 2) throw badRequest('多选题至少需要两个正确选项');
}

export function createQuestion(db: DB, paperId: number, input: QuestionInput): number {
  const paper = db.prepare('SELECT id FROM papers WHERE id = ?').get(paperId);
  if (!paper) throw notFound('试卷不存在');
  const blank = normalizeBlank(input, { count: 0, answer: [] });
  if (blank.count === 0) validateOptions(input.type, input.options);
  let number = input.number;
  if (!number) {
    const row = db
      .prepare('SELECT COALESCE(MAX(number), 0) AS n FROM questions WHERE paper_id = ?')
      .get(paperId) as { n: number };
    number = row.n + 1;
  }
  const exists = db
    .prepare('SELECT id FROM questions WHERE paper_id = ? AND number = ?')
    .get(paperId, number);
  if (exists) throw badRequest(`第 ${number} 题已存在`);

  return db.transaction(() => {
    const at = nowIso();
    const info = db
      .prepare(
        `INSERT INTO questions (paper_id, number, type, stem, image_url, default_analysis, default_analysis_version,
          score, allow_option_shuffle, study_requirement, content_type, tags, current_version, created_at, updated_at,
          blank_count, blank_answer)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      )
      .run(
        paperId,
        number,
        input.type,
        input.stem,
        input.imageUrl ?? null,
        input.defaultAnalysis ?? '',
        input.score ?? (input.type === 'single' ? 1 : 2),
        input.allowOptionShuffle === false ? 0 : 1,
        input.studyRequirement ?? null,
        input.contentType ?? null,
        JSON.stringify(input.tags ?? []),
        at,
        at,
        blank.count,
        JSON.stringify(blank.answer),
      );
    const qid = Number(info.lastInsertRowid);
    input.options.forEach((o, index) => {
      db.prepare(
        'INSERT INTO options (question_id, label, content, is_correct, sort_order) VALUES (?, ?, ?, ?, ?)',
      ).run(qid, String.fromCharCode(65 + index), o.content, o.isCorrect ? 1 : 0, index);
    });
    for (const kpId of new Set(input.knowledgePointIds ?? [])) {
      db.prepare(
        'INSERT OR IGNORE INTO question_knowledge (question_id, knowledge_point_id) VALUES (?, ?)',
      ).run(qid, kpId);
    }
    writeVersion(db, qid, 1, 'create');
    return qid;
  })();
}

export function updateQuestion(db: DB, id: number, input: Partial<QuestionInput> & { reason?: string }): number {
  const old = db.prepare('SELECT * FROM questions WHERE id = ?').get(id) as
    | {
        id: number;
        paper_id: number;
        number: number;
        type: 'single' | 'multi';
        stem: string;
        image_url: string | null;
        score: number;
        allow_option_shuffle: number;
        study_requirement: string | null;
        content_type: string | null;
        tags: string;
        default_analysis: string;
        default_analysis_version: number;
        current_version: number;
        blank_count: number;
        blank_answer: string;
      }
    | undefined;
  if (!old) throw notFound('题目不存在');

  return db.transaction(() => {
    const type = input.type ?? old.type;
    const currentOptions = db
      .prepare('SELECT * FROM options WHERE question_id = ? ORDER BY sort_order, id')
      .all(id) as { id: number; content: string; is_correct: number }[];
    const options: OptionInput[] =
      input.options ??
      currentOptions.map((o) => ({ id: o.id, content: o.content, isCorrect: !!o.is_correct }));
    const blank = normalizeBlank(input, {
      count: Number(old.blank_count ?? 0),
      answer: parseBlankAnswer(parseJson<unknown>(old.blank_answer, [])),
    });
    if (blank.count === 0) validateOptions(type, options);
    if (input.number !== undefined && input.number !== old.number) {
      const dup = db
        .prepare('SELECT id FROM questions WHERE paper_id = ? AND number = ? AND id <> ?')
        .get(old.paper_id, input.number, id);
      if (dup) throw badRequest(`第 ${input.number} 题已存在`);
    }

    const at = nowIso();
    const nextVersion = old.current_version + 1;
    const newStem = input.stem ?? old.stem;
    const newDefaultAnalysis = input.defaultAnalysis ?? old.default_analysis;
    const newDefaultVersion =
      newDefaultAnalysis !== old.default_analysis
        ? old.default_analysis_version + 1
        : old.default_analysis_version;

    db.prepare(
      `UPDATE questions SET number=?, type=?, stem=?, image_url=?, score=?, allow_option_shuffle=?,
        default_analysis=?, default_analysis_version=?, study_requirement=?, content_type=?, tags=?,
        current_version=?, updated_at=?, blank_count=?, blank_answer=? WHERE id=?`,
    ).run(
      input.number ?? old.number,
      type,
      newStem,
      input.imageUrl === undefined ? old.image_url : input.imageUrl,
      input.score ?? old.score,
      input.allowOptionShuffle === undefined ? old.allow_option_shuffle : input.allowOptionShuffle ? 1 : 0,
      newDefaultAnalysis,
      newDefaultVersion,
      input.studyRequirement === undefined ? old.study_requirement : input.studyRequirement,
      input.contentType === undefined ? old.content_type : input.contentType,
      JSON.stringify(input.tags ?? parseJson<string[]>(old.tags, [])),
      nextVersion,
      at,
      blank.count,
      JSON.stringify(blank.answer),
      id,
    );

    // 同步选项：保留传入 id，删除多余项，新选项追加。
    options.forEach((o, index) => {
      if (o.id) {
        const owned = currentOptions.some((c) => c.id === o.id);
        if (!owned) throw badRequest('选项不属于该题目');
        db.prepare(
          'UPDATE options SET label=?, content=?, is_correct=?, sort_order=? WHERE id=? AND question_id=?',
        ).run(String.fromCharCode(65 + index), o.content, o.isCorrect ? 1 : 0, index, o.id, id);
      } else {
        db.prepare(
          'INSERT INTO options (question_id, label, content, is_correct, sort_order) VALUES (?, ?, ?, ?, ?)',
        ).run(id, String.fromCharCode(65 + index), o.content, o.isCorrect ? 1 : 0, index);
      }
    });
    const keptExisting = new Set(options.map((o) => o.id).filter(Boolean));
    for (const o of currentOptions) {
      if (!keptExisting.has(o.id)) db.prepare('DELETE FROM options WHERE id = ?').run(o.id);
    }

    if (input.knowledgePointIds) {
      db.prepare('DELETE FROM question_knowledge WHERE question_id = ?').run(id);
      for (const kpId of new Set(input.knowledgePointIds)) {
        db.prepare(
          'INSERT OR IGNORE INTO question_knowledge (question_id, knowledge_point_id) VALUES (?, ?)',
        ).run(id, kpId);
      }
    }

    writeVersion(db, id, nextVersion, input.reason ?? 'edit');

    if (newStem !== old.stem) {
      reanchorAnnotations(db, id, 'stem', old.stem, newStem, 0, null);
    }
    if (newDefaultAnalysis !== old.default_analysis) {
      reanchorAnnotations(db, id, 'default', old.default_analysis, newDefaultAnalysis, newDefaultVersion, null);
    }
    return nextVersion;
  })();
}

export function deleteQuestion(db: DB, id: number): void {
  const info = db.prepare('DELETE FROM questions WHERE id = ?').run(id);
  if (info.changes === 0) throw notFound('题目不存在');
}

export function getQuestionAdmin(db: DB, id: number) {
  const q = db.prepare('SELECT * FROM questions WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!q) throw notFound('题目不存在');
  const paper = db
    .prepare('SELECT p.*, c.name AS collection_name FROM papers p JOIN collections c ON c.id = p.collection_id WHERE p.id = ?')
    .get(q.paper_id) as Record<string, unknown>;
  const options = db
    .prepare('SELECT * FROM options WHERE question_id = ? ORDER BY sort_order, id')
    .all(id) as { id: number; label: string; content: string; is_correct: number }[];
  const knowledgePoints = db
    .prepare(
      'SELECT k.* FROM knowledge_points k JOIN question_knowledge qk ON qk.knowledge_point_id = k.id WHERE qk.question_id = ? ORDER BY k.name',
    )
    .all(id);
  const personal = db
    .prepare('SELECT content, version, updated_at FROM question_personal_analysis WHERE user_id = ? AND question_id = ?')
    .get(uid(), id) as { content: string; version: number; updated_at: string } | undefined;
  const favorite = !!db
    .prepare('SELECT 1 AS favorite FROM question_favorites WHERE user_id = ? AND question_id = ?')
    .get(uid(), id);
  const versions = db
    .prepare('SELECT id, version, reason, created_at, snapshot FROM question_versions WHERE question_id = ? ORDER BY version DESC')
    .all(id) as { id: number; version: number; reason: string; created_at: string; snapshot: string }[];
  const analysisEdits = db
    .prepare('SELECT id, content, version, action, created_at FROM analysis_edits WHERE question_id = ? ORDER BY id DESC LIMIT 30')
    .all(id);
  const cards = db
    .prepare('SELECT id, type, title FROM cards WHERE source_question_id = ? ORDER BY id')
    .all(id);
  const source = db.prepare('SELECT * FROM question_source WHERE question_id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  const answerEvidence = db.prepare('SELECT * FROM answer_evidence WHERE question_id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  const optionAnalysis = db
    .prepare(
      `SELECT oa.* FROM option_analysis oa JOIN options o ON o.id = oa.option_id WHERE o.question_id = ?`,
    )
    .all(id) as Record<string, unknown>[];
  const guides = db
    .prepare('SELECT * FROM question_guides WHERE question_id = ? ORDER BY layer')
    .all(id) as Record<string, unknown>[];
  const units = db
    .prepare(
      `SELECT u.*, qu.relation FROM knowledge_units u JOIN question_units qu ON qu.unit_id = u.id WHERE qu.question_id = ? ORDER BY u.code`,
    )
    .all(id) as Record<string, unknown>[];
  const corrections = db
    .prepare('SELECT * FROM content_revisions WHERE question_id = ? ORDER BY id')
    .all(id);
  const issues = db
    .prepare('SELECT * FROM quality_issues WHERE question_id = ? ORDER BY status, id')
    .all(id);
  return {
    ...q,
    defaultAnalysis: q.default_analysis,
    defaultAnalysisVersion: q.default_analysis_version,
    blankCount: Number(q.blank_count ?? 0),
    blankAnswer: parseBlankAnswer(parseJson<unknown>(q.blank_answer as string, [])),
    tags: parseJson<string[]>(q.tags as string, []),
    favorite,
    allow_option_shuffle: !!q.allow_option_shuffle,
    paper: {
      id: paper.id,
      fullName: paper.full_name,
      collectionId: paper.collection_id,
      collectionName: paper.collection_name,
    },
    options: options.map((o) => ({ ...o, is_correct: !!o.is_correct })),
    knowledgePoints,
    personalAnalysis: personal
      ? { content: personal.content, version: personal.version, updatedAt: personal.updated_at }
      : null,
    annotations: listAnnotations(db, id),
    versions: versions.map((v) => ({
      id: v.id,
      version: v.version,
      reason: v.reason,
      createdAt: v.created_at,
      snapshot: parseJson<QuestionSnapshot | null>(v.snapshot, null),
    })),
    analysisEdits,
    cards,
    source: source ?? null,
    answerEvidence: answerEvidence ?? null,
    optionAnalysis,
    guides: guides.map((g) => ({ ...g, evidence: parseJson<unknown[]>(String(g.evidence_json), []) })),
    units,
    corrections,
    issues,
  };
}

export function savePersonalAnalysis(db: DB, questionId: number, content: string) {
  return db.transaction(() => {
    const q = db.prepare('SELECT default_analysis, default_analysis_version FROM questions WHERE id = ?').get(questionId) as
      | { default_analysis: string; default_analysis_version: number }
      | undefined;
    if (!q) throw notFound('题目不存在');
    const existing = db
      .prepare('SELECT content, version FROM question_personal_analysis WHERE user_id = ? AND question_id = ?')
      .get(uid(), questionId) as { content: string; version: number } | undefined;
    const oldText = existing?.content ?? '';
    const version = (existing?.version ?? 0) + 1;
    const at = nowIso();
    db.prepare(
      `INSERT INTO question_personal_analysis (user_id, question_id, content, version, updated_at) VALUES (${uid()}, ?, ?, ?, ?)
       ON CONFLICT(user_id, question_id) DO UPDATE SET content=excluded.content, version=excluded.version, updated_at=excluded.updated_at`,
    ).run(questionId, content, version, at);
    db.prepare(
      'INSERT INTO analysis_edits (question_id, content, version, action, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(questionId, content, version, 'edit', at);
    reanchorAnnotations(db, questionId, 'personal', oldText, content, version);
    return { content, version, updatedAt: at };
  })();
}

export function restoreDefaultAnalysis(db: DB, questionId: number) {
  return db.transaction(() => {
    const existing = db
      .prepare('SELECT content, version FROM question_personal_analysis WHERE user_id = ? AND question_id = ?')
      .get(uid(), questionId) as { content: string; version: number } | undefined;
    if (!existing) return { restored: false };
    const version = existing.version + 1;
    const at = nowIso();
    db.prepare('DELETE FROM question_personal_analysis WHERE user_id = ? AND question_id = ?').run(
      uid(),
      questionId,
    );
    db.prepare(
      "INSERT INTO analysis_edits (question_id, content, version, action, created_at) VALUES (?, '', ?, 'restore_default', ?)",
    ).run(questionId, version, at);
    reanchorAnnotations(db, questionId, 'personal', existing.content, '', version);
    return { restored: true };
  })();
}

export function nextDefaultAnalysis(db: DB, questionId: number): { text: string } {
  const q = db.prepare('SELECT default_analysis FROM questions WHERE id = ?').get(questionId) as
    | { default_analysis: string }
    | undefined;
  if (!q) throw notFound('题目不存在');
  return { text: q.default_analysis };
}

export function listKnowledgePoints(db: DB) {
  return db
    .prepare(
      `SELECT k.*, (SELECT COUNT(*) FROM question_knowledge qk WHERE qk.knowledge_point_id = k.id) AS question_count,
        (SELECT COUNT(*) FROM card_knowledge ck WHERE ck.knowledge_point_id = k.id) AS card_count
       FROM knowledge_points k ORDER BY k.category, k.name`,
    )
    .all();
}

export function createKnowledgePoint(
  db: DB,
  input: { name: string; category?: string; description?: string },
) {
  if (!input.name?.trim()) throw badRequest('考点名称不能为空');
  const at = nowIso();
  try {
    const info = db
      .prepare('INSERT INTO knowledge_points (name, category, description, created_at) VALUES (?, ?, ?, ?)')
      .run(input.name.trim(), input.category ?? '综合', input.description ?? '', at);
    return { id: Number(info.lastInsertRowid) };
  } catch {
    throw badRequest('考点名称已存在');
  }
}

export function updateKnowledgePoint(
  db: DB,
  id: number,
  input: { name?: string; category?: string; description?: string },
) {
  const row = db.prepare('SELECT * FROM knowledge_points WHERE id = ?').get(id) as
    | { name: string; category: string; description: string }
    | undefined;
  if (!row) throw notFound('考点不存在');
  db.prepare('UPDATE knowledge_points SET name=?, category=?, description=? WHERE id=?').run(
    input.name ?? row.name,
    input.category ?? row.category,
    input.description ?? row.description,
    id,
  );
  return { ok: true };
}

export function deleteKnowledgePoint(db: DB, id: number): void {
  db.prepare('DELETE FROM knowledge_points WHERE id = ?').run(id);
}

export function validatePapers(db: DB, paperId?: number): {
  issues: { paperId: number; paperName: string; questionId?: number; number?: number; level: 'error' | 'warning'; message: string }[];
} {
  const papers = (
    paperId
      ? db.prepare('SELECT id, full_name FROM papers WHERE id = ?').all(paperId)
      : db.prepare('SELECT id, full_name FROM papers ORDER BY id').all()
  ) as { id: number; full_name: string }[];
  const issues: {
    paperId: number;
    paperName: string;
    questionId?: number;
    number?: number;
    level: 'error' | 'warning';
    message: string;
  }[] = [];
  for (const paper of papers) {
    const qs = db
      .prepare('SELECT * FROM questions WHERE paper_id = ? ORDER BY number')
      .all(paper.id) as {
        id: number;
        number: number;
        type: string;
        default_analysis: string;
        blank_count: number;
      }[];
    const counts = new Map<number, number>();
    for (const q of qs) {
      counts.set(q.number, (counts.get(q.number) ?? 0) + 1);
      if (Number(q.blank_count ?? 0) > 0) {
        // 填空题没有选项，跳过选择题的选项/正确项校验
        if (!q.default_analysis.trim()) {
          issues.push({ paperId: paper.id, paperName: paper.full_name, questionId: q.id, number: q.number, level: 'warning', message: '默认解析为空' });
        }
        continue;
      }
      const options = db
        .prepare('SELECT * FROM options WHERE question_id = ? ORDER BY sort_order')
        .all(q.id) as { id: number; content: string; is_correct: number }[];
      const correct = options.filter((o) => o.is_correct).length;
      if (options.length < 2) {
        issues.push({ paperId: paper.id, paperName: paper.full_name, questionId: q.id, number: q.number, level: 'error', message: '选项少于两个' });
      }
      if (options.some((o) => !o.content.trim())) {
        issues.push({ paperId: paper.id, paperName: paper.full_name, questionId: q.id, number: q.number, level: 'error', message: '存在空选项' });
      }
      if (correct === 0) {
        issues.push({ paperId: paper.id, paperName: paper.full_name, questionId: q.id, number: q.number, level: 'error', message: '缺少正确答案' });
      } else if (q.type === 'single' && correct !== 1) {
        issues.push({ paperId: paper.id, paperName: paper.full_name, questionId: q.id, number: q.number, level: 'error', message: '单选题正确选项数量不为 1' });
      } else if (q.type === 'multi' && correct < 2) {
        issues.push({ paperId: paper.id, paperName: paper.full_name, questionId: q.id, number: q.number, level: 'warning', message: '多选题正确选项少于 2 个' });
      }
      if (!q.default_analysis.trim()) {
        issues.push({ paperId: paper.id, paperName: paper.full_name, questionId: q.id, number: q.number, level: 'warning', message: '默认解析为空' });
      }
    }
    for (const [num, count] of counts) {
      if (count > 1) {
        issues.push({ paperId: paper.id, paperName: paper.full_name, number: num, level: 'error', message: `题号 ${num} 重复 ${count} 次` });
      }
    }
  }
  return { issues };
}
