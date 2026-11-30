import { type DB } from '../db/index.js';
import { parseJson } from '../lib/http.js';
import { uid } from '../lib/scope.js';

/**
 * 背诵调度：成熟度档位（唯一引擎）
 *
 * 一张卡只有一套时间：成熟度档位 + 下次到期时间。这里只放纯逻辑，不碰读写。
 *
 *   档位 0        待确认（新卡 / 点过「不会」）
 *   档位 1..N     熟练档，间隔取梯子 [1, 3, 7, 15, 30, 60, 90] 天
 *   档位 >= 3     较稳（第三次掌握起）
 *
 * 评级口径：
 *   掌握 good  —— 每个学习日最多计一次成功；成功一次升一档，到期 = 作答时刻 + 该档天数
 *   模糊 hard  —— 熟练档退一级（最低 0），次日进入待复习
 *   不会 again —— 回到待确认档（0），保留历史；当天可再被回看一次，再次不会留到次日
 *   只翻面     —— 不进这里，档位和到期日都不动
 *
 * 「学习日」按 settings.studyTimezone（默认 Asia/Shanghai）的本地日期算。
 */

export type StoredReviewRating = 'again' | 'hard' | 'good' | 'seen';
export type ReviewRating = Exclude<StoredReviewRating, 'seen'>;

export const DEFAULT_LADDER_DAYS = [1, 3, 7, 15, 30, 60, 90];
/** 到这一档算「较稳」 */
export const STABLE_LEVEL = 3;
export const DEFAULT_TIMEZONE = 'Asia/Shanghai';
export const DAY_MS = 86_400_000;

export interface CardProgressState {
  level: number;
  dueAt: string | null;
  dueDay: string | null;
  lastRating: ReviewRating | null;
  lastRatedAt: string | null;
  /** 当前档位的"成功"已经记在哪一天（每个学习日最多一次） */
  lastSuccessDay: string | null;
  /** 这张卡当天已经被额外回看过一次 */
  lookDay: string | null;
  lapses: number;
  reps: number;
}

export function emptyProgress(): CardProgressState {
  return {
    level: 0,
    dueAt: null,
    dueDay: null,
    lastRating: null,
    lastRatedAt: null,
    lastSuccessDay: null,
    lookDay: null,
    lapses: 0,
    reps: 0,
  };
}

/** 梯子：优先用 settings.reviewIntervals.good（老设置继续生效），坏了就回默认 */
export function getLadder(db: DB, userId: number = uid()): number[] {
  const row = db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'reviewIntervals'").get(userId) as
    | { value: string }
    | undefined;
  const parsed = row ? parseJson<{ good?: unknown }>(row.value, {}) : {};
  const good = Array.isArray(parsed.good)
    ? parsed.good.map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : [];
  return good.length > 0 ? good : [...DEFAULT_LADDER_DAYS];
}

export function getStudyTimezone(db: DB, userId: number = uid()): string {
  const row = db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'studyTimezone'").get(userId) as
    | { value: string }
    | undefined;
  const raw = row ? parseJson<string>(row.value, '') : '';
  return typeof raw === 'string' && raw.trim() ? raw.trim() : DEFAULT_TIMEZONE;
}

/** 档位 N 对应的间隔天数（超出梯子长度就用最后一档） */
export function levelDays(level: number, ladder: number[]): number {
  if (level <= 0) return 0;
  const index = Math.min(level, ladder.length) - 1;
  return ladder[index];
}

const dayFormatters = new Map<string, Intl.DateTimeFormat>();
/** 本地学习日：YYYY-MM-DD */
export function dayKey(at: Date | string, timeZone: string = DEFAULT_TIMEZONE): string {
  const date = typeof at === 'string' ? new Date(at) : at;
  if (!Number.isFinite(date.getTime())) return '';
  let formatter = dayFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dayFormatters.set(timeZone, formatter);
  }
  return formatter.format(date);
}

function tzOffsetMs(at: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = formatter.formatToParts(at);
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(pick('year'), pick('month') - 1, pick('day'), pick('hour') % 24, pick('minute'), pick('second'));
  return asUtc - at.getTime();
}

/** 某个本地日的零点（dayOffset=0 今天，1 次日） */
function localMidnight(at: Date, timeZone: string, dayOffset: number): Date {
  const [y, m, d] = dayKey(at, timeZone).split('-').map(Number);
  const wallClock = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + dayOffset, 0, 0, 0));
  const offset = tzOffsetMs(wallClock, timeZone);
  let result = new Date(wallClock.getTime() - offset);
  const second = tzOffsetMs(result, timeZone);
  if (second !== offset) result = new Date(wallClock.getTime() - second);
  return result;
}

/** 当天零点（本地） */
export function dayStart(at: Date, timeZone: string = DEFAULT_TIMEZONE): Date {
  return localMidnight(at, timeZone, 0);
}

/** 次日零点（本地） */
export function nextDayStart(at: Date, timeZone: string = DEFAULT_TIMEZONE): Date {
  return localMidnight(at, timeZone, 1);
}

export interface RatingOptions {
  ladder: number[];
  timeZone: string;
}

export interface RatingResult {
  state: CardProgressState;
  /** 档位是否变了（掌握每天只升一次，同一天重复不会变） */
  levelChanged: boolean;
  dueChanged: boolean;
}

/**
 * 一次有效评级 → 新的档位与到期时间。
 * at 必须是"作答时刻"：改评级要用原作答时刻重算，不能拿改评级的时间。
 */
export function applyRating(
  state: CardProgressState,
  rating: ReviewRating,
  at: Date,
  options: RatingOptions,
): RatingResult {
  const { ladder, timeZone } = options;
  const today = dayKey(at, timeZone);
  const atIso = at.toISOString();
  const next: CardProgressState = { ...state, reps: state.reps + 1, lastRating: rating, lastRatedAt: atIso };
  const beforeLevel = state.level;

  if (rating === 'again') {
    // 回到待确认档，保留历史；当天只看这一次，看完还不会就留到次日
    next.level = 0;
    next.lapses = state.lapses + 1;
    next.dueAt = state.lookDay === today ? nextDayStart(at, timeZone).toISOString() : atIso;
  } else if (rating === 'hard') {
    // 熟练档退一级，最低 0；次日再来
    next.level = Math.max(0, state.level - 1);
    next.dueAt = nextDayStart(at, timeZone).toISOString();
  } else {
    // 掌握：每个学习日最多计一次成功
    if (state.lastSuccessDay === today) {
      next.level = state.level;
      next.dueAt = state.dueAt && state.dueAt > atIso ? state.dueAt : nextDayStart(at, timeZone).toISOString();
    } else {
      next.level = Math.min(ladder.length, state.level + 1);
      next.lastSuccessDay = today;
      next.dueAt = new Date(at.getTime() + levelDays(next.level, ladder) * DAY_MS).toISOString();
    }
  }

  next.dueDay = next.dueAt ? dayKey(next.dueAt, timeZone) : null;
  return {
    state: next,
    levelChanged: next.level !== beforeLevel,
    dueChanged: next.dueAt !== state.dueAt,
  };
}

export function isDue(state: Pick<CardProgressState, 'dueAt'>, now: Date | string = new Date()): boolean {
  if (!state.dueAt) return true;
  const nowIso = typeof now === 'string' ? now : now.toISOString();
  return state.dueAt <= nowIso;
}

export function isStable(level: number): boolean {
  return level >= STABLE_LEVEL;
}

/** 从 card_progress 行（可能不存在）还原纯状态 */
export function progressFromRow(row: Record<string, unknown> | undefined): CardProgressState {
  if (!row) return emptyProgress();
  return {
    level: Number(row.level ?? 0),
    dueAt: (row.due_at as string | null) ?? null,
    dueDay: (row.due_day as string | null) ?? null,
    lastRating: (row.last_rating as ReviewRating | null) ?? null,
    lastRatedAt: (row.last_rated_at as string | null) ?? null,
    lastSuccessDay: (row.last_success_day as string | null) ?? null,
    lookDay: (row.look_day as string | null) ?? null,
    lapses: Number(row.lapses ?? 0),
    reps: Number(row.reps ?? 0),
  };
}

/**
 * v15 数据迁移：把旧的 card_reviews（again/hard/good）按真实时间顺序回放成档位。
 * 「seen」只当浏览历史，不产生档位、不推进到期日。
 * 迁移过程里不追加 attempts（那是作答流水，历史记录留在 card_reviews 里查）。
 */
/** 迁移期的设置读取：v15 跑的时候 settings 还没有 user_id 列，不能走 getLadder */
function legacySetting(db: DB, key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? '';
}

export function replayCardReviews(db: DB): void {
  // 迁移期调用（v15，早于多用户改造）：settings 还是旧结构、老数据全部归 1 号账号
  const parsedLadder = parseJson<{ good?: unknown }>(legacySetting(db, 'reviewIntervals'), {});
  const good = Array.isArray(parsedLadder.good)
    ? parsedLadder.good.map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : [];
  const ladder = good.length > 0 ? good : [...DEFAULT_LADDER_DAYS];
  const rawTimezone = parseJson<string>(legacySetting(db, 'studyTimezone'), '');
  const timeZone = typeof rawTimezone === 'string' && rawTimezone.trim() ? rawTimezone.trim() : DEFAULT_TIMEZONE;
  const cards = db
    .prepare(
      `SELECT DISTINCT card_id FROM card_reviews WHERE rating IN ('again','hard','good') ORDER BY card_id`,
    )
    .all() as { card_id: number }[];

  const rowsFor = db.prepare(
    `SELECT rating, reviewed_at FROM card_reviews
     WHERE card_id = ? AND rating IN ('again','hard','good')
     ORDER BY reviewed_at ASC, id ASC`,
  );
  const insert = db.prepare(
    `INSERT INTO card_progress (card_id, level, due_at, due_day, last_rating, last_rated_at,
       last_success_day, look_day, lapses, reps, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(card_id) DO UPDATE SET level=excluded.level, due_at=excluded.due_at, due_day=excluded.due_day,
       last_rating=excluded.last_rating, last_rated_at=excluded.last_rated_at,
       last_success_day=excluded.last_success_day, look_day=excluded.look_day,
       lapses=excluded.lapses, reps=excluded.reps, updated_at=excluded.updated_at`,
  );

  for (const { card_id: cardId } of cards) {
    const rows = rowsFor.all(cardId) as { rating: ReviewRating; reviewed_at: string }[];
    let state = emptyProgress();
    for (const row of rows) {
      const at = new Date(row.reviewed_at);
      if (!Number.isFinite(at.getTime())) continue;
      state = applyRating(state, row.rating, at, { ladder, timeZone }).state;
    }
    insert.run(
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
      new Date().toISOString(),
    );
  }
}
