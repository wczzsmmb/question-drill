import { type DB } from '../db/index.js';
import { parseJson } from '../lib/http.js';

/**
 * 复习调度策略（独立模块，方便修改与扩展）
 *
 * 这里只放"什么时候该再刷一遍"的纯逻辑，不碰数据库读写：
 *  - 间隔配置从哪里来（settings.reviewIntervals）
 *  - 一次复习该排到多少天后（ReviewPolicy.schedule）
 *  - 卡片是否到期（ReviewPolicy.isDue）
 *
 * 想换算法：实现一个 ReviewPolicy，注册进 POLICIES，再把 settings 里的
 * `reviewPolicy` 设成它的 name 即可，其它代码不用动。
 */

/** 写进 card_reviews.rating 的取值：seen = 只翻看、没点评级 */
export type StoredReviewRating = 'again' | 'hard' | 'good' | 'seen';
/** 用户主动点的评级（不含 seen） */
export type ReviewRating = Exclude<StoredReviewRating, 'seen'>;

/** 复习间隔（天）。again/hard/seen 是固定值，good 是逐级上升的阶梯 */
export interface ReviewIntervals {
  again: number;
  hard: number;
  good: number[];
  seen: number;
}

export const DEFAULT_REVIEW_INTERVALS: ReviewIntervals = {
  again: 1,
  hard: 3,
  good: [1, 3, 7, 15, 30, 60, 90],
  seen: 1,
};

/** 一条历史复习记录（最新的在前） */
export interface ReviewHistoryEntry {
  rating: string;
  intervalDays: number | null;
}

export interface ScheduleInput {
  rating: StoredReviewRating;
  /** 该卡的历史复习记录，最新在前 */
  history: ReviewHistoryEntry[];
  intervals: ReviewIntervals;
  now: Date;
}

export interface ScheduleResult {
  intervalDays: number;
  nextDueAt: string;
}

export interface ReviewPolicy {
  name: string;
  description: string;
  /** 算下一次复习时间 */
  schedule(input: ScheduleInput): ScheduleResult;
  /** 是否到期需要复习 */
  isDue(nextDueAt: string | null, now: Date): boolean;
}

const DAY_MS = 86_400_000;

/** 阶梯里找"比上次更长"的一档，找不到就用最后一档 */
function nextGoodInterval(good: number[], prev: number): number {
  const ladder = good.length > 0 ? good : DEFAULT_REVIEW_INTERVALS.good;
  return ladder.find((value) => value > prev) ?? ladder[ladder.length - 1];
}

/** 默认策略：评级给固定间隔，掌握沿阶梯递进，未评级的翻看走自己的间隔 */
export const defaultPolicy: ReviewPolicy = {
  name: 'default',
  description: 'again/hard/seen 固定间隔；good 按阶梯递进（阶梯只在 good/hard 之间累计）',
  schedule({ rating, history, intervals, now }) {
    let intervalDays: number;
    if (rating === 'again') {
      intervalDays = intervals.again;
    } else if (rating === 'hard') {
      intervalDays = intervals.hard;
    } else if (rating === 'seen') {
      intervalDays = intervals.seen;
    } else {
      // 只用"真正评过级"的记录推算阶梯：again 从头开始，seen 不打断进度
      const prevEntry = history.find((entry) => entry.rating === 'good' || entry.rating === 'hard');
      const prev = prevEntry && prevEntry.intervalDays ? Number(prevEntry.intervalDays) : 0;
      intervalDays = nextGoodInterval(intervals.good, prev);
    }
    return {
      intervalDays,
      nextDueAt: new Date(now.getTime() + intervalDays * DAY_MS).toISOString(),
    };
  },
  isDue(nextDueAt, now) {
    return !nextDueAt || nextDueAt <= now.toISOString();
  },
};

/** 策略注册表：新增算法时在这里加一项即可 */
const POLICIES: Record<string, ReviewPolicy> = {
  [defaultPolicy.name]: defaultPolicy,
};

export const REVIEW_POLICY_NAMES = Object.keys(POLICIES);

export function resolveReviewPolicy(name?: string | null): ReviewPolicy {
  return (name && POLICIES[name]) || defaultPolicy;
}

/** settings.reviewIntervals 里没写的字段用默认值兜底，损坏的值也忽略 */
export function getReviewIntervals(db: DB): ReviewIntervals {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'reviewIntervals'").get() as
    | { value: string }
    | undefined;
  const parsed = row ? parseJson<Partial<ReviewIntervals>>(row.value, {}) : {};
  const positives = (value: unknown, fallback: number) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  const good = Array.isArray(parsed.good)
    ? parsed.good.map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : [];
  return {
    again: positives(parsed.again, DEFAULT_REVIEW_INTERVALS.again),
    hard: positives(parsed.hard, DEFAULT_REVIEW_INTERVALS.hard),
    seen: positives(parsed.seen, DEFAULT_REVIEW_INTERVALS.seen),
    good: good.length > 0 ? good : DEFAULT_REVIEW_INTERVALS.good,
  };
}

/** 当前生效的策略：settings.reviewPolicy 指定，缺省用 default */
export function getReviewPolicy(db: DB): ReviewPolicy {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'reviewPolicy'").get() as
    | { value: string }
    | undefined;
  const name = row ? parseJson<string>(row.value, '') : '';
  return resolveReviewPolicy(typeof name === 'string' ? name : '');
}
