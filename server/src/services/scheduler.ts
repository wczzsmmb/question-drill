import { type DB, nowIso } from '../db/index.js';
import { badRequest, notFound } from '../lib/http.js';
import { uid } from '../lib/scope.js';
import { cardWhere, getCard, type CardFilter } from './cardService.js';
import {
  applyRating,
  dayKey,
  emptyProgress,
  getLadder,
  getStudyTimezone,
  levelDays,
  isDue,
  progressFromRow,
  STABLE_LEVEL,
  type CardProgressState,
  type ReviewRating,
  type StoredReviewRating,
} from './reviewPolicy.js';

/**
 * 本轮快刷调度（只管眼下出哪张，不管跨天记忆）
 *
 * 两个候选集合：
 *   - 首次覆盖：本轮成员里还没主动过完的卡，按本轮稳定顺序往前推
 *   - 回看：本轮已过、已到期、且当天还没被额外看过一次的卡
 *
 * 出卡规则（每组 10 次为默认）：
 *   1. 有首次覆盖就推进；每过 4 张可以穿插 1 张到期的回看卡
 *   2. 回看名额 = 组长的 20%（10→2、20→4），「全部」按每 10 次 2 次滚动
 *   3. 一张卡在一组里只展示一次；没到期的回看不强凑，继续往前
 *   4. 首次覆盖耗尽即收尾，遗留给后面的组和跨天排期
 */

export type StudyMode = 'study' | 'review';
export type AttemptHost = 'study' | 'single' | 'roam';

export interface StudyScope extends CardFilter {
  /** study：本轮快刷（首次覆盖为主）；review：只刷到期卡 */
  mode?: StudyMode;
  /** 随机顺序：只在本轮创建时洗一次，之后固定 */
  random?: boolean;
}

export const DEFAULT_GROUP_SIZE = 10;
/** 回看名额比例与节奏 */
export const LOOKBACK_RATIO = 0.2;
export const LOOKBACK_EVERY = 4;

const SCOPE_KEYS: (keyof StudyScope)[] = [
  'type',
  'excludeTypes',
  'studyRequirement',
  'knowledgePointId',
  'paperId',
  'collectionId',
  'source',
  'search',
  'favorite',
];

/** 范围的稳定标识：同一筛选范围重新进来就接同一轮 */
export function scopeKeyOf(scope: StudyScope): string {
  const filter: [string, unknown][] = [];
  for (const key of SCOPE_KEYS) {
    const value = scope[key];
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value) && value.length === 0) continue;
    filter.push([key, value]);
  }
  return JSON.stringify({ mode: scope.mode ?? 'study', filter });
}

interface RoundRow {
  id: number;
  scope_key: string;
  mode: StudyMode;
  order_mode: string;
  seed: number | null;
  completed_at: string | null;
  invalidated_at: string | null;
}

interface SessionRow {
  id: number;
  round_id: number;
  group_size: number;
  shown: number;
  forward_count: number;
  lookback_count: number;
  since_lookback: number;
  finished_at: string | null;
  finish_reason: string | null;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], seed: number): T[] {
  const random = mulberry32(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function loadRound(db: DB, roundId: number): RoundRow {
  const row = db.prepare('SELECT * FROM study_rounds WHERE id = ? AND user_id = ?').get(roundId, uid()) as
    | RoundRow
    | undefined;
  if (!row) throw notFound('背诵轮次不存在');
  return row;
}

function loadSession(db: DB, sessionId: number): SessionRow {
  const row = db.prepare('SELECT * FROM study_sessions WHERE id = ?').get(sessionId) as SessionRow | undefined;
  if (!row) throw notFound('背诵会话不存在');
  return row;
}

function roundMembers(db: DB, roundId: number): { card_id: number; position: number; covered_at: string | null }[] {
  return db
    .prepare(
      `SELECT m.card_id, m.position, m.covered_at FROM study_round_members m
       JOIN cards c ON c.id = m.card_id
       WHERE m.round_id = ? ORDER BY m.position ASC`,
    )
    .all(roundId) as { card_id: number; position: number; covered_at: string | null }[];
}

function roundCounts(db: DB, roundId: number): { covered: number; total: number } {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total,
        SUM(CASE WHEN m.covered_at IS NULL THEN 0 ELSE 1 END) AS covered
       FROM study_round_members m JOIN cards c ON c.id = m.card_id
       WHERE m.round_id = ?`,
    )
    .get(roundId) as { total: number; covered: number | null };
  return { covered: Number(row.covered ?? 0), total: Number(row.total ?? 0) };
}

function groupState(session: SessionRow) {
  const limit = session.group_size > 0 ? session.group_size : null;
  return {
    shown: session.shown,
    limit,
    forward: session.forward_count,
    lookback: session.lookback_count,
    finished: !!session.finished_at,
    reason: session.finish_reason,
  };
}

/** 建立（或复用）这一轮：成员快照 + 稳定顺序 */
function ensureRound(db: DB, scope: StudyScope, now: Date): RoundRow {
  const mode: StudyMode = scope.mode === 'review' ? 'review' : 'study';
  const scopeKey = scopeKeyOf(scope);
  const existing = db
    .prepare(
      `SELECT * FROM study_rounds
       WHERE user_id = ? AND scope_key = ? AND mode = ? AND completed_at IS NULL AND invalidated_at IS NULL`,
    )
    .get(uid(), scopeKey, mode) as RoundRow | undefined;
  if (existing) return existing;

  const { sql, params } = cardWhere(scope);
  let ids: number[];
  if (mode === 'review') {
    // 只复习：直接取已经到期的卡，最早的先来；同一天收藏卡靠前，其次按上次复习时间
    ids = (
      db
        .prepare(
          `SELECT c.id FROM cards c JOIN card_progress p ON p.user_id = ? AND p.card_id = c.id
           ${sql ? `${sql} AND` : 'WHERE'} p.due_at IS NOT NULL AND p.due_at <= ?
           ORDER BY COALESCE(p.due_day, '') ASC, CASE WHEN EXISTS (SELECT 1 FROM card_favorites f WHERE f.user_id = ${uid()} AND f.card_id = c.id) THEN 0 ELSE 1 END ASC, COALESCE(p.last_rated_at, '') ASC, c.id ASC`,
        )
        .all(uid(), ...params, now.toISOString()) as { id: number }[]
    ).map((row) => row.id);
  } else {
    // 首次覆盖按稳定顺序：卡片 id，不依赖任何会随评级变化的排序
    ids = (db.prepare(`SELECT c.id FROM cards c ${sql} ORDER BY c.id ASC`).all(...params) as { id: number }[]).map(
      (row) => row.id,
    );
  }

  const orderMode = scope.random && mode === 'study' ? 'random' : 'stable';
  const seed = orderMode === 'random' ? Math.floor(Math.random() * 2 ** 31) : null;
  const ordered = seed === null ? ids : shuffle(ids, seed);

  return db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO study_rounds (user_id, scope_key, scope_json, mode, order_mode, seed, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(uid(), scopeKey, JSON.stringify(scope), mode, orderMode, seed, now.toISOString());
    const roundId = Number(info.lastInsertRowid);
    const insert = db.prepare(
      'INSERT INTO study_round_members (round_id, card_id, position) VALUES (?, ?, ?)',
    );
    ordered.forEach((cardId, index) => insert.run(roundId, cardId, index));
    return loadRound(db, roundId);
  })();
}

export interface SessionStart {
  roundId: number;
  sessionId: number;
  mode: StudyMode;
  groupSize: number;
  total: number;
  covered: number;
  remaining: number;
  group: ReturnType<typeof groupState>;
}

/** 开始（或重开）一组。改每组张数不清覆盖进度，只开一个新会话 */
export function startSession(
  db: DB,
  scope: StudyScope,
  options: { groupSize?: number; now?: Date } = {},
): SessionStart {
  const now = options.now ?? new Date();
  const round = ensureRound(db, scope, now);
  const groupSize = Math.max(0, Math.min(Math.floor(options.groupSize ?? DEFAULT_GROUP_SIZE), 500));
  const info = db
    .prepare('INSERT INTO study_sessions (round_id, group_size, created_at) VALUES (?, ?, ?)')
    .run(round.id, groupSize, now.toISOString());
  const sessionId = Number(info.lastInsertRowid);
  const session = loadSession(db, sessionId);
  const counts = roundCounts(db, round.id);
  return {
    roundId: round.id,
    sessionId,
    mode: round.mode,
    groupSize,
    total: counts.total,
    covered: counts.covered,
    remaining: counts.total - counts.covered,
    group: groupState(session),
  };
}

export interface NextOutcome {
  done: boolean;
  reason?: 'group_full' | 'round_complete' | 'no_candidate';
  card?: ReturnType<typeof getCard>;
  attemptId?: string;
  kind?: 'forward' | 'lookback';
  group?: ReturnType<typeof groupState>;
  round?: { covered: number; total: number };
}

/**
 * 取下一张。传 shown 时是幂等重放：位置不变就不重复推进。
 * 打开卡片本身不算覆盖，只有提交评级或点「下一张」才算。
 */
export function nextCard(
  db: DB,
  sessionId: number,
  options: { shown?: number; now?: Date } = {},
): NextOutcome {
  const now = options.now ?? new Date();
  const session = loadSession(db, sessionId);
  const round = loadRound(db, session.round_id);
  const counts = roundCounts(db, round.id);

  // 幂等重放：客户端手里还是第 N 张（shown=N），就把它原样再给一次
  if (options.shown !== undefined && options.shown >= 1 && options.shown <= session.shown) {
    const position = options.shown;
    const row = db
      .prepare('SELECT * FROM study_session_shows WHERE session_id = ? AND position = ?')
      .get(sessionId, position) as
      | { card_id: number; kind: 'forward' | 'lookback'; attempt_id: string }
      | undefined;
    if (row) {
      return {
        done: false,
        card: getCard(db, row.card_id),
        attemptId: row.attempt_id,
        kind: row.kind,
        group: groupState(session),
        round: counts,
      };
    }
  }

  if (session.finished_at) {
    return { done: true, reason: (session.finish_reason as NextOutcome['reason']) ?? 'group_full', group: groupState(session), round: counts };
  }

  const finish = (reason: NonNullable<NextOutcome['reason']>): NextOutcome => {
    db.prepare('UPDATE study_sessions SET finished_at = ?, finish_reason = ? WHERE id = ?').run(
      now.toISOString(),
      reason,
      sessionId,
    );
    if (reason === 'round_complete' && counts.total > 0 && counts.covered >= counts.total) {
      db.prepare('UPDATE study_rounds SET completed_at = ? WHERE id = ? AND user_id = ? AND completed_at IS NULL').run(
        now.toISOString(),
        round.id,
        uid(),
      );
    }
    return { done: true, reason, group: groupState(loadSession(db, sessionId)), round: counts };
  };

  const limit = session.group_size > 0 ? session.group_size : Infinity;
  if (session.shown >= limit) return finish('group_full');

  const shownIds = new Set(
    (db.prepare('SELECT card_id FROM study_session_shows WHERE session_id = ?').all(sessionId) as {
      card_id: number;
    }[]).map((row) => row.card_id),
  );

  const members = roundMembers(db, round.id);
  const uncovered = members.filter((m) => !m.covered_at && !shownIds.has(m.card_id));
  if (uncovered.length === 0) {
    // 只有确实每张都盖过才算整轮完成；否则只是这一组没卡可出
    return finish(counts.total > 0 && counts.covered >= counts.total ? 'round_complete' : 'group_full');
  }

  const timeZone = getStudyTimezone(db);
  const today = dayKey(now, timeZone);
  let pick: { cardId: number; kind: 'forward' | 'lookback' } | null = null;

  if (round.mode === 'review') {
    // 只复习：所有展示都是到期卡本身，不设 20% 限制
    pick = { cardId: uncovered[0].card_id, kind: 'forward' };
  } else {
    const lookbackQuota =
      session.group_size > 0 ? Math.floor(session.group_size * LOOKBACK_RATIO) : Math.floor((session.shown + 1) / 5);
    const lookbacks = (
      db
        .prepare(
          `SELECT m.card_id, m.position, p.due_day, p.look_day
           FROM study_round_members m
           JOIN cards c ON c.id = m.card_id
           JOIN card_progress p ON p.user_id = ? AND p.card_id = m.card_id
           WHERE m.round_id = ? AND m.covered_at IS NOT NULL
             AND p.due_at IS NOT NULL AND p.due_at <= ?
           ORDER BY COALESCE(p.due_day, '') ASC, CASE WHEN EXISTS (SELECT 1 FROM card_favorites f WHERE f.user_id = ${uid()} AND f.card_id = c.id) THEN 0 ELSE 1 END ASC, COALESCE(p.last_rated_at, '') ASC, m.position ASC`,
        )
        .all(uid(), round.id, now.toISOString()) as { card_id: number; look_day: string | null }[]
    ).filter((row) => !shownIds.has(row.card_id) && row.look_day !== today);

    const canLookback =
      lookbacks.length > 0 &&
      session.lookback_count < lookbackQuota &&
      session.since_lookback >= LOOKBACK_EVERY;
    pick = canLookback
      ? { cardId: lookbacks[0].card_id, kind: 'lookback' }
      : { cardId: uncovered[0].card_id, kind: 'forward' };
  }

  if (!pick) return finish('no_candidate');

  const position = session.shown + 1;
  const attemptId = `s${sessionId}#${position}`;
  const shownAt = now.toISOString();
  db.transaction(() => {
    db.prepare(
      `UPDATE study_sessions SET shown = ?, forward_count = ?, lookback_count = ?, since_lookback = ?
       WHERE id = ?`,
    ).run(
      position,
      session.forward_count + (pick.kind === 'forward' ? 1 : 0),
      session.lookback_count + (pick.kind === 'lookback' ? 1 : 0),
      pick.kind === 'lookback' ? 0 : session.since_lookback + 1,
      sessionId,
    );
    db.prepare(
      'INSERT INTO study_session_shows (session_id, card_id, position, kind, attempt_id, shown_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(sessionId, pick.cardId, position, pick.kind, attemptId, shownAt);
    if (pick.kind === 'lookback') {
      // 当天这张卡的额外回看名额用掉了
      db.prepare('UPDATE card_progress SET look_day = ? WHERE user_id = ? AND card_id = ?').run(today, uid(), pick.cardId);
    }
  })();

  return {
    done: false,
    card: getCard(db, pick.cardId),
    attemptId,
    kind: pick.kind,
    group: groupState(loadSession(db, sessionId)),
    round: roundCounts(db, round.id),
  };
}

function readProgress(db: DB, cardId: number): { state: CardProgressState; exists: boolean } {
  const row = db.prepare('SELECT * FROM card_progress WHERE user_id = ? AND card_id = ?').get(uid(), cardId) as
    | Record<string, unknown>
    | undefined;
  return { state: progressFromRow(row), exists: !!row };
}

function saveProgress(db: DB, cardId: number, state: CardProgressState, at: string): void {
  db.prepare(
    `INSERT INTO card_progress (user_id, card_id, level, due_at, due_day, last_rating, last_rated_at,
       last_success_day, look_day, lapses, reps, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, card_id) DO UPDATE SET
       level = excluded.level, due_at = excluded.due_at, due_day = excluded.due_day,
       last_rating = excluded.last_rating, last_rated_at = excluded.last_rated_at,
       last_success_day = excluded.last_success_day, look_day = excluded.look_day,
       lapses = excluded.lapses, reps = excluded.reps, updated_at = excluded.updated_at`,
  ).run(
    uid(),
    cardId,
    state.level,
    state.dueAt,
    state.dueDay,
    state.lastRating,
    state.lastRatedAt,
    state.lastSuccessDay,
    state.lookDay,
    state.lapses,
    state.reps,
    at,
  );
}

function progressSummary(db: DB, cardId: number) {
  const { state, exists } = readProgress(db, cardId);
  const ladder = getLadder(db);
  return {
    exists,
    level: state.level,
    stable: state.level >= STABLE_LEVEL,
    dueAt: state.dueAt,
    due: !exists || isDue(state),
    lastRating: state.lastRating,
    lastRatedAt: state.lastRatedAt,
    days: levelDays(state.level, ladder),
    lapses: state.lapses,
    reps: state.reps,
  };
}

export interface AttemptInput {
  cardId: number;
  rating: StoredReviewRating;
  sessionId?: number;
  attemptId?: string;
  host?: AttemptHost;
  now?: Date;
}

export interface AttemptOutcome {
  attemptId: string;
  effectiveRating: StoredReviewRating;
  duplicate: boolean;
  stale: boolean;
  review: ReturnType<typeof progressSummary>;
  group?: ReturnType<typeof groupState>;
  round?: { covered: number; total: number };
}

/**
 * 提交一次作答（批量、单卡、漫游共用）。
 *
 * - attemptId 幂等：同一展示重复提交只更新那一行
 * - 改评级：按「作答前的档位快照 + 最终评级」用原作答时刻重算，等于一开始就点那个评级
 * - seen（只点下一张）：只标记本轮已过，不动档位与到期日
 * - 迟到的旧作答不会覆盖更新的作答
 */
export function submitAttempt(db: DB, input: AttemptInput): AttemptOutcome {
  const rating = input.rating;
  if (!['again', 'hard', 'good', 'seen'].includes(rating)) throw badRequest('复习评价无效');
  const card = db.prepare('SELECT id FROM cards WHERE id = ?').get(input.cardId) as { id: number } | undefined;
  if (!card) throw notFound('背诵卡不存在');

  const now = input.now ?? new Date();
  const host: AttemptHost = input.host ?? (input.sessionId ? 'study' : 'single');
  let roundId: number | null = null;
  if (input.sessionId) {
    const session = loadSession(db, input.sessionId);
    roundId = session.round_id;
  }
  const attemptId =
    input.attemptId?.trim() ||
    `${host}:${input.cardId}:${now.getTime()}:${Math.floor(Math.random() * 1e6)}`;

  const ladder = getLadder(db);
  const timeZone = getStudyTimezone(db);

  const existing = (
    roundId === null
      ? db
          .prepare('SELECT * FROM card_attempts WHERE user_id = ? AND round_id IS NULL AND attempt_id = ?')
          .get(uid(), attemptId)
      : db
          .prepare('SELECT * FROM card_attempts WHERE round_id = ? AND attempt_id = ?')
          .get(roundId, attemptId)
  ) as Record<string, unknown> | undefined;

  const outcome = db.transaction((): AttemptOutcome => {
    // ── 已有这条作答：改评级 / 重复请求 ────────────────────────────
    if (existing) {
      if (Number(existing.card_id) !== input.cardId) throw badRequest('attemptId 与卡片不匹配');
      const answeredAt = new Date(String(existing.answered_at));
      const before = existing.progress_before
        ? (JSON.parse(String(existing.progress_before)) as CardProgressState)
        : emptyProgress();
      const current = readProgress(db, input.cardId);
      // 已有更新的作答生效时，迟到的修改不许回滚
      const stale = !!current.state.lastRatedAt && current.state.lastRatedAt > answeredAt.toISOString();
      const recomputed =
        rating === 'seen'
          ? before
          : applyRating(before, rating, answeredAt, { ladder, timeZone }).state;
      const effective = stale ? current.state : recomputed;
      if (!stale && rating !== 'seen') saveProgress(db, input.cardId, effective, nowIso());
      db.prepare(
        `UPDATE card_attempts SET effective_rating = ?, revisions = revisions + 1, stale = ?,
           graded_at = ?, progress_after = ? WHERE id = ?`,
      ).run(rating, stale ? 1 : 0, now.toISOString(), JSON.stringify(effective), Number(existing.id));
      if (roundId !== null) {
        db.prepare(
          `UPDATE study_round_members SET covered_at = COALESCE(covered_at, ?), covered_rating = ?
           WHERE round_id = ? AND card_id = ?`,
        ).run(answeredAt.toISOString(), rating, roundId, input.cardId);
      }
      return {
        attemptId,
        effectiveRating: rating,
        duplicate: true,
        stale,
        review: progressSummary(db, input.cardId),
        round: roundId === null ? undefined : roundCounts(db, roundId),
      };
    }

    // ── 新的一次作答 ────────────────────────────────────────────
    const before = readProgress(db, input.cardId).state;
    const after = rating === 'seen' ? before : applyRating(before, rating, now, { ladder, timeZone }).state;
    if (rating !== 'seen') saveProgress(db, input.cardId, after, now.toISOString());

    db.prepare(
      `INSERT INTO card_attempts (user_id, round_id, attempt_id, card_id, host, answered_at, graded_at,
         effective_rating, revisions, stale, progress_before, progress_after)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
    ).run(
      uid(),
      roundId,
      attemptId,
      input.cardId,
      host,
      now.toISOString(),
      now.toISOString(),
      rating,
      JSON.stringify(before),
      JSON.stringify(after),
    );

    if (roundId !== null) {
      db.prepare(
        `UPDATE study_round_members SET covered_at = COALESCE(covered_at, ?), covered_rating = ?
         WHERE round_id = ? AND card_id = ?`,
      ).run(now.toISOString(), rating, roundId, input.cardId);
      const counts = roundCounts(db, roundId);
      if (counts.total > 0 && counts.covered >= counts.total) {
        db.prepare('UPDATE study_rounds SET completed_at = ? WHERE id = ? AND user_id = ? AND completed_at IS NULL').run(
          now.toISOString(),
          roundId,
          uid(),
        );
      }
      return {
        attemptId,
        effectiveRating: rating,
        duplicate: false,
        stale: false,
        review: progressSummary(db, input.cardId),
        round: roundCounts(db, roundId),
      };
    }

    return {
      attemptId,
      effectiveRating: rating,
      duplicate: false,
      stale: false,
      review: progressSummary(db, input.cardId),
    };
  })();

  const session = input.sessionId ? loadSession(db, input.sessionId) : null;
  return { ...outcome, group: session ? groupState(session) : undefined };
}

/** 单卡 / 漫游入口：不消耗批量快刷的覆盖位置 */
export function submitSingleAttempt(
  db: DB,
  cardId: number,
  rating: StoredReviewRating,
  options: { attemptId?: string; host?: AttemptHost; now?: Date } = {},
): AttemptOutcome {
  return submitAttempt(db, {
    cardId,
    rating,
    attemptId: options.attemptId,
    host: options.host ?? 'single',
    now: options.now,
  });
}
