import { type DB, nowIso } from '../db/index.js';
import { badRequest, notFound, parseJson } from '../lib/http.js';
import { uid } from '../lib/scope.js';

export type AnalysisSource = 'personal' | 'default' | 'stem';

export interface AnnotationRow {
  id: number;
  question_id: number;
  source: string;
  block_id: string;
  start_offset: number;
  end_offset: number;
  quote: string;
  color: string;
  note: string;
  content_type: string;
  role: string;
  roles: string;
  reason: string;
  priority: string;
  learn_mode: string | null;
  layer: string;
  author: string;
  study_requirement: string | null;
  tags: string;
  analysis_version: number;
  status: string;
  orphan_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface AnnotationView extends Omit<AnnotationRow, 'tags' | 'roles'> {
  tags: string[];
  roles: string[];
}

export function blocksOf(text: string): string[] {
  return text.split('\n');
}

export function serializeAnnotation(row: AnnotationRow): AnnotationView {
  return {
    ...row,
    tags: parseJson<string[]>(row.tags, []),
    roles: parseJson<string[]>(row.roles, []),
  };
}

export function questionTexts(db: DB, questionId: number): Record<AnalysisSource, { text: string; version: number }> {
  const q = db
    .prepare('SELECT stem, default_analysis, default_analysis_version FROM questions WHERE id = ?')
    .get(questionId) as { stem: string; default_analysis: string; default_analysis_version: number } | undefined;
  if (!q) throw notFound('题目不存在');
  const personal = db
    .prepare('SELECT content, version FROM question_personal_analysis WHERE user_id = ? AND question_id = ?')
    .get(uid(), questionId) as { content: string; version: number } | undefined;
  return {
    stem: { text: q.stem, version: 0 },
    default: { text: q.default_analysis, version: q.default_analysis_version },
    personal: personal
      ? { text: personal.content, version: personal.version }
      : { text: '', version: 0 },
  };
}

export function listAnnotations(db: DB, questionId: number): AnnotationView[] {
  const rows = db
    .prepare('SELECT * FROM annotations WHERE user_id = ? AND question_id = ? ORDER BY id')
    .all(uid(), questionId) as AnnotationRow[];
  return rows.map(serializeAnnotation);
}

export function createAnnotation(
  db: DB,
  questionId: number,
  input: {
    source: AnalysisSource;
    blockId: string;
    startOffset: number;
    endOffset: number;
    quote: string;
    color?: string;
    note?: string;
    contentType?: string;
    role?: string;
    roles?: string[];
    reason?: string;
    priority?: string;
    learnMode?: string | null;
    layer?: string;
    studyRequirement?: string | null;
    tags?: string[];
  },
): AnnotationView {
  const texts = questionTexts(db, questionId);
  const textInfo = texts[input.source];
  if (input.source === 'personal' && !textInfo.text) throw badRequest('个人解析为空，无法标注');
  const blockIndex = Number(input.blockId.replace(/^p/, ''));
  const block = blocksOf(textInfo.text)[blockIndex];
  if (block === undefined) throw badRequest('标注位置无效：段落不存在');
  const { startOffset, endOffset, quote } = input;
  if (
    startOffset < 0 ||
    endOffset <= startOffset ||
    endOffset > block.length ||
    block.slice(startOffset, endOffset) !== quote
  ) {
    throw badRequest('标注位置与原文不一致，请重新选择文字');
  }
  const at = nowIso();
  const info = db
    .prepare(
      `INSERT INTO annotations (user_id, question_id, source, block_id, start_offset, end_offset, quote, color, note,
       content_type, role, roles, reason, priority, learn_mode, layer, author,
       study_requirement, tags, analysis_version, status, created_at, updated_at)
       VALUES (${uid()}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'editor', ?, ?, ?, 'active', ?, ?)`,
    )
    .run(
      questionId,
      input.source,
      input.blockId,
      startOffset,
      endOffset,
      quote,
      input.color ?? 'blue',
      input.note ?? '',
      input.contentType ?? 'knowledge',
      input.role ?? 'core',
      JSON.stringify(input.roles ?? []),
      input.reason ?? '',
      input.priority ?? 'primary',
      input.learnMode ?? null,
      input.layer ?? 'default',
      input.studyRequirement ?? null,
      JSON.stringify(input.tags ?? []),
      textInfo.version,
      at,
      at,
    );
  return serializeAnnotation(
    db.prepare('SELECT * FROM annotations WHERE id = ? AND user_id = ?').get(info.lastInsertRowid, uid()) as AnnotationRow,
  );
}

export function updateAnnotation(
  db: DB,
  id: number,
  input: {
    note?: string;
    color?: string;
    contentType?: string;
    role?: string;
    roles?: string[];
    reason?: string;
    priority?: string;
    learnMode?: string | null;
    layer?: string;
    studyRequirement?: string | null;
    tags?: string[];
    startOffset?: number;
    endOffset?: number;
    quote?: string;
    source?: AnalysisSource;
    blockId?: string;
  },
): AnnotationView {
  const row = db.prepare('SELECT * FROM annotations WHERE id = ? AND user_id = ?').get(id, uid()) as
    | AnnotationRow
    | undefined;
  if (!row) throw notFound('标注不存在');
  const source = input.source ?? (row.source as AnalysisSource);
  const blockId = input.blockId ?? row.block_id;
  const startOffset = input.startOffset ?? row.start_offset;
  const endOffset = input.endOffset ?? row.end_offset;
  const quote = input.quote ?? row.quote;
  let version = row.analysis_version;
  if (
    source !== row.source ||
    blockId !== row.block_id ||
    startOffset !== row.start_offset ||
    endOffset !== row.end_offset
  ) {
    const texts = questionTexts(db, row.question_id);
    const info = texts[source];
    const block = blocksOf(info.text)[Number(blockId.replace(/^p/, ''))];
    if (block === undefined || block.slice(startOffset, endOffset) !== quote) {
      throw badRequest('标注位置与原文不一致');
    }
    version = info.version;
  }
  const rangeChanged =
    source !== row.source ||
    blockId !== row.block_id ||
    startOffset !== row.start_offset ||
    endOffset !== row.end_offset;
  db.prepare(
    `UPDATE annotations SET source=?, block_id=?, start_offset=?, end_offset=?, quote=?, color=?, note=?,
      content_type=?, role=?, roles=?, reason=?, priority=?, learn_mode=?, layer=?,
      study_requirement=?, tags=?, analysis_version=?, status=?, orphan_reason=?, updated_at=?
      WHERE id=? AND user_id=${uid()}`,
  ).run(
    source,
    blockId,
    startOffset,
    endOffset,
    quote,
    input.color ?? row.color,
    input.note ?? row.note,
    input.contentType ?? row.content_type,
    input.role ?? row.role,
    JSON.stringify(
      input.roles ?? (input.role ? [input.role] : parseJson<string[]>(row.roles, [])),
    ),
    input.reason ?? row.reason,
    input.priority ?? row.priority,
    input.learnMode === undefined ? row.learn_mode : input.learnMode,
    input.layer ?? row.layer,
    input.studyRequirement === undefined ? row.study_requirement : input.studyRequirement,
    JSON.stringify(input.tags ?? parseJson<string[]>(row.tags, [])),
    version,
    rangeChanged ? 'active' : row.status,
    rangeChanged ? null : row.orphan_reason,
    nowIso(),
    id,
  );
  return serializeAnnotation(
    db.prepare('SELECT * FROM annotations WHERE id = ? AND user_id = ?').get(id, uid()) as AnnotationRow,
  );
}

export function deleteAnnotation(db: DB, id: number): void {
  const info = db.prepare('DELETE FROM annotations WHERE id = ? AND user_id = ?').run(id, uid());
  if (info.changes === 0) throw notFound('标注不存在');
}

/** 解析或题干变更后重新锚定标注；无法匹配则标记为待处理，不静默绑定错误文字。 */
export function reanchorAnnotations(
  db: DB,
  questionId: number,
  source: AnalysisSource,
  oldText: string,
  newText: string,
  newVersion: number,
  /**
   * 谁能被重锚定：
   * - 题干/默认解析是所有用户共用的内容，改了要重锚所有人的标注 → 传 null
   * - 个人解析只影响自己的标注 → 默认按当前用户
   */
  userId: number | null = uid(),
): { kept: number; moved: number; orphaned: number } {
  const oldBlocks = blocksOf(oldText);
  const newBlocks = blocksOf(newText);
  const rows = (
    userId === null
      ? db.prepare('SELECT * FROM annotations WHERE question_id = ? AND source = ?').all(questionId, source)
      : db
          .prepare('SELECT * FROM annotations WHERE user_id = ? AND question_id = ? AND source = ?')
          .all(userId, questionId, source)
  ) as AnnotationRow[];
  let kept = 0;
  let moved = 0;
  let orphaned = 0;

  const findInBlocks = (quote: string, preferredOffset: number): { blockId: string; start: number } | null => {
    let bestBlock = '';
    let bestStart = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < newBlocks.length; index++) {
      const block = newBlocks[index];
      let from = 0;
      while (from <= block.length) {
        const pos = block.indexOf(quote, from);
        if (pos === -1) break;
        const distance = Math.abs(index * 1000 + pos - preferredOffset);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestBlock = `p${index}`;
          bestStart = pos;
        }
        from = pos + 1;
      }
    }
    return bestDistance === Number.POSITIVE_INFINITY ? null : { blockId: bestBlock, start: bestStart };
  };

  for (const row of rows) {
    const oldBlockIndex = Number(row.block_id.replace(/^p/, ''));
    const oldBlock = oldBlocks[oldBlockIndex];
    const preferredOffset = oldBlockIndex * 1000 + row.start_offset;
    const newIndex = Number(row.block_id.replace(/^p/, ''));
    const newBlock = newBlocks[newIndex];
    if (newBlock !== undefined && newBlock.slice(row.start_offset, row.end_offset) === row.quote) {
      kept++;
      db.prepare(
        `UPDATE annotations SET analysis_version=?, status='active', orphan_reason=NULL, updated_at=?
         WHERE id=?${userId === null ? '' : ' AND user_id = ?'}`,
      ).run(...(userId === null ? [newVersion, nowIso(), row.id] : [newVersion, nowIso(), row.id, userId]));
      continue;
    }
    const found = findInBlocks(row.quote, preferredOffset);
    if (found) {
      moved++;
      db.prepare(
        `UPDATE annotations SET block_id=?, start_offset=?, end_offset=?, analysis_version=?, status='active',
         orphan_reason=NULL, updated_at=? WHERE id=?${userId === null ? '' : ` AND user_id=${userId}`}`,
      ).run(found.blockId, found.start, found.start + row.quote.length, newVersion, nowIso(), row.id);
    } else {
      orphaned++;
      db.prepare(
        `UPDATE annotations SET status='orphan', orphan_reason=?, updated_at=? WHERE id=?${userId === null ? '' : ` AND user_id=${userId}`}`,
      ).run('解析内容已修改，原文片段无法匹配，请重新标注', nowIso(), row.id);
    }
  }
  return { kept, moved, orphaned };
}

export function refreshOrphanedComment(db: DB, id: number): AnnotationView {
  const row = db.prepare('SELECT * FROM annotations WHERE id = ? AND user_id = ?').get(id, uid()) as
    | AnnotationRow
    | undefined;
  if (!row) throw notFound('标注不存在');
  const texts = questionTexts(db, row.question_id);
  const block = blocksOf(texts[row.source as AnalysisSource].text)[Number(row.block_id.replace(/^p/, ''))];
  if (block !== undefined && block.slice(row.start_offset, row.end_offset) === row.quote) {
    db.prepare(
      "UPDATE annotations SET status='active', orphan_reason=NULL, updated_at=? WHERE id=? AND user_id=?",
    ).run(nowIso(), id, uid());
  }
  return serializeAnnotation(
    db.prepare('SELECT * FROM annotations WHERE id = ? AND user_id = ?').get(id, uid()) as AnnotationRow,
  );
}
