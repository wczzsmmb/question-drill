import { type DB, nowIso } from '../db/index.js';
import { badRequest, notFound } from '../lib/http.js';

export interface CollectionInput {
  name: string;
  year?: number;
  publisher?: string;
  description?: string;
  sortOrder?: number;
  isDemo?: boolean;
}

export interface PaperInput {
  collectionId: number;
  year: number;
  name: string;
  fullName?: string;
  sequence?: number;
  defaultDurationMinutes?: number;
  isDemo?: boolean;
}

const CLEAN_DEMO_SUFFIX = /（演示）\s*$/;

export function listCollections(db: DB) {
  const rows = db
    .prepare(
      `SELECT c.*,
        (SELECT COUNT(*) FROM papers p WHERE p.collection_id = c.id) AS paper_count,
        (SELECT COUNT(*) FROM questions q JOIN papers p ON p.id = q.paper_id WHERE p.collection_id = c.id) AS question_count,
        (SELECT COUNT(*) FROM cards k WHERE k.collection_id = c.id
           OR EXISTS (SELECT 1 FROM card_questions cq JOIN questions q ON q.id = cq.question_id
             JOIN papers pp ON pp.id = q.paper_id WHERE cq.card_id = k.id AND pp.collection_id = c.id)) AS card_count
       FROM collections c ORDER BY c.year DESC, c.sort_order, c.id`,
    )
    .all();
  return rows.map((r) => ({ ...(r as object), is_demo: !!(r as { is_demo: number }).is_demo }));
}

export function createCollection(db: DB, input: CollectionInput) {
  if (!input.name?.trim()) throw badRequest('题集名称不能为空');
  const info = db
    .prepare(
      'INSERT INTO collections (name, year, publisher, description, is_demo, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      input.name.trim(),
      input.year ?? new Date().getFullYear(),
      input.publisher ?? '',
      input.description ?? '',
      input.isDemo ? 1 : 0,
      input.sortOrder ?? 0,
      nowIso(),
    );
  return { id: Number(info.lastInsertRowid) };
}

export function updateCollection(db: DB, id: number, input: Partial<CollectionInput>) {
  const row = db.prepare('SELECT * FROM collections WHERE id = ?').get(id) as
    | { name: string; year: number; publisher: string; description: string; sort_order: number; is_demo: number }
    | undefined;
  if (!row) throw notFound('题集不存在');
  db.prepare('UPDATE collections SET name=?, year=?, publisher=?, description=?, sort_order=?, is_demo=? WHERE id=?').run(
    input.name ?? row.name,
    input.year ?? row.year,
    input.publisher ?? row.publisher,
    input.description ?? row.description,
    input.sortOrder ?? row.sort_order,
    input.isDemo === undefined ? row.is_demo : input.isDemo ? 1 : 0,
    id,
  );
  return { ok: true };
}

export function deleteCollection(db: DB, id: number): void {
  const info = db.prepare('DELETE FROM collections WHERE id = ?').run(id);
  if (info.changes === 0) throw notFound('题集不存在');
}

/**
 * 卷名统一成「第一套·肖秀荣 2027 八套卷」：套号在前，题集名当大标题。
 * 存的是导入数据里的旧格式，展示一律走这里，避免各处各写一遍。
 */
export function paperLabel(name: unknown, collectionName: unknown): string {
  const set = String(name ?? '').trim();
  const collection = String(collectionName ?? '').trim();
  if (!set) return collection;
  if (!collection) return set;
  if (set === collection) return set;
  return `${set}·${collection}`;
}

export interface PaperListRow {
  id: number;
  collection_id: number;
  year: number;
  name: string;
  full_name: string;
  sequence: number;
  default_duration_minutes: number;
  is_demo: boolean;
  question_count: number;
  single_count: number;
  multi_count: number;
  blank_count: number;
  max_score: number;
  [key: string]: unknown;
}

export function listPapers(db: DB, collectionId?: number): PaperListRow[] {
  const rows = (
    collectionId
      ? db
          .prepare(
            'SELECT p.*, c.name AS collection_name FROM papers p LEFT JOIN collections c ON c.id = p.collection_id WHERE p.collection_id = ? ORDER BY p.sequence, p.id',
          )
          .all(collectionId)
      : db
          .prepare(
            'SELECT p.*, c.name AS collection_name FROM papers p LEFT JOIN collections c ON c.id = p.collection_id ORDER BY p.collection_id, p.sequence, p.id',
          )
          .all()
  ) as Record<string, unknown>[];
  return rows.map((p) => {
    const stats = db
      .prepare(
        `SELECT COUNT(*) AS question_count,
          SUM(CASE WHEN type='single' THEN 1 ELSE 0 END) AS single_count,
          SUM(CASE WHEN type='multi' THEN 1 ELSE 0 END) AS multi_count,
          SUM(CASE WHEN blank_count > 0 THEN 1 ELSE 0 END) AS blank_count,
          COALESCE(SUM(score),0) AS max_score
         FROM questions WHERE paper_id = ?`,
      )
      .get(p.id) as { question_count: number; single_count: number; multi_count: number; blank_count: number; max_score: number };
    return {
      ...p,
      full_name: paperLabel(p.name, p.collection_name),
      is_demo: !!(p as { is_demo: number }).is_demo,
      ...stats,
      single_count: stats.single_count ?? 0,
      multi_count: stats.multi_count ?? 0,
      blank_count: stats.blank_count ?? 0,
    } as PaperListRow;
  });
}

export interface PaperFullRow {
  id: number;
  collection_id: number;
  collection_name: string;
  is_demo: boolean;
  collection_is_demo: boolean;
  full_name: string;
  default_duration_minutes: number;
  [key: string]: unknown;
}

export function getPaper(db: DB, id: number): PaperFullRow {
  const paper = db
    .prepare(
      `SELECT p.*, c.name AS collection_name, c.is_demo AS collection_is_demo
       FROM papers p JOIN collections c ON c.id = p.collection_id WHERE p.id = ?`,
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!paper) throw notFound('试卷不存在');
  return {
    ...paper,
    full_name: paperLabel(paper.name, paper.collection_name),
    is_demo: !!paper.is_demo,
    collection_is_demo: !!paper.collection_is_demo,
  } as PaperFullRow;
}

export function createPaper(db: DB, input: PaperInput) {
  const collection = db.prepare('SELECT * FROM collections WHERE id = ?').get(input.collectionId) as
    | { id: number; name: string; is_demo: number }
    | undefined;
  if (!collection) throw notFound('题集不存在');
  if (!input.name?.trim()) throw badRequest('试卷名称不能为空');
  const number = db
    .prepare('SELECT COALESCE(MAX(sequence),0) + 1 AS n FROM papers WHERE collection_id = ?')
    .get(input.collectionId) as { n: number };
  const baseName = collection.name.replace(CLEAN_DEMO_SUFFIX, '');
  const at = nowIso();
  const info = db
    .prepare(
      `INSERT INTO papers (collection_id, year, name, full_name, sequence, default_duration_minutes, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.collectionId,
      input.year,
      input.name.trim(),
      paperLabel(input.name.trim(), baseName),
      input.sequence ?? number.n,
      input.defaultDurationMinutes ?? 40,
      (input.isDemo ?? collection.is_demo) ? 1 : 0,
      at,
      at,
    );
  return { id: Number(info.lastInsertRowid) };
}

export function updatePaper(db: DB, id: number, input: Partial<PaperInput> & { fullName?: string }) {
  const row = db.prepare('SELECT * FROM papers WHERE id = ?').get(id) as
    | { collection_id: number; year: number; name: string; full_name: string; sequence: number; default_duration_minutes: number; is_demo: number }
    | undefined;
  if (!row) throw notFound('试卷不存在');
  db.prepare(
    `UPDATE papers SET collection_id=?, year=?, name=?, full_name=?, sequence=?, default_duration_minutes=?, is_demo=?, updated_at=? WHERE id=?`,
  ).run(
    input.collectionId ?? row.collection_id,
    input.year ?? row.year,
    input.name ?? row.name,
    input.fullName ?? row.full_name,
    input.sequence ?? row.sequence,
    input.defaultDurationMinutes ?? row.default_duration_minutes,
    input.isDemo === undefined ? row.is_demo : input.isDemo ? 1 : 0,
    nowIso(),
    id,
  );
  return { ok: true };
}

export function deletePaper(db: DB, id: number): void {
  const info = db.prepare('DELETE FROM papers WHERE id = ?').run(id);
  if (info.changes === 0) throw notFound('试卷不存在');
}

export interface PaperQuestionListItem {
  id: number;
  paper_id: number;
  number: number;
  type: 'single' | 'multi';
  stem: string;
  image_url: string | null;
  default_analysis: string;
  default_analysis_version: number;
  score: number;
  allow_option_shuffle: boolean;
  study_requirement: string | null;
  content_type: string | null;
  tags: string[];
  current_version: number;
  blankCount: number;
  option_count: number;
  correct_count: number;
  knowledgePoints: { id: number; name: string }[];
}

export function listPaperQuestions(db: DB, paperId: number): PaperQuestionListItem[] {
  const rows = db
    .prepare(
      `SELECT q.*,
        (SELECT COUNT(*) FROM options o WHERE o.question_id=q.id) AS option_count,
        (SELECT COUNT(*) FROM options o WHERE o.question_id=q.id AND o.is_correct=1) AS correct_count
       FROM questions q WHERE q.paper_id = ? ORDER BY q.number`,
    )
    .all(paperId) as Record<string, unknown>[];
  return rows.map((q) => ({
    id: q.id as number,
    paper_id: q.paper_id as number,
    number: q.number as number,
    type: q.type as 'single' | 'multi',
    stem: q.stem as string,
    image_url: (q.image_url as string | null) ?? null,
    default_analysis: q.default_analysis as string,
    default_analysis_version: q.default_analysis_version as number,
    score: q.score as number,
    allow_option_shuffle: !!q.allow_option_shuffle,
    study_requirement: (q.study_requirement as string | null) ?? null,
    content_type: (q.content_type as string | null) ?? null,
    tags: JSON.parse((q.tags as string) || '[]') as string[],
    current_version: q.current_version as number,
    blankCount: Number(q.blank_count ?? 0),
    option_count: q.option_count as number,
    correct_count: q.correct_count as number,
    knowledgePoints: db
      .prepare(
        'SELECT k.id, k.name FROM knowledge_points k JOIN question_knowledge qk ON qk.knowledge_point_id=k.id WHERE qk.question_id=? ORDER BY k.name',
      )
      .all(q.id) as { id: number; name: string }[],
  }));
}
