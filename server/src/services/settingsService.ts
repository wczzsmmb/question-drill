import { type DB, nowIso } from '../db/index.js';
import { badRequest } from '../lib/http.js';
import { uid } from '../lib/scope.js';

export type HeaderMode = 'date' | 'countdown' | 'custom';

export interface AppSettings {
  readingFontSize: number;
  /** 正文行距（倍数） */
  readingLineHeight: number;
  /** 正文字间距（em） */
  readingLetterSpacing: number;
  timerMinutes: number;
  autoPauseOnHidden: boolean;
  reviewIntervals: { again: number; hard: number; good: number[]; seen: number };
  showDemoNotice: boolean;
  /** 答题、交卷提示音 */
  soundEnabled: boolean;
  /** 首页顶部那一行：日期或倒计时 */
  headerMode: HeaderMode;
  /** 倒计时前缀，如「距离考研还有」 */
  headerLabel: string;
  /** 倒计时目标：`2026-12-19`、`2026-12-19T08:30` 或每日时刻 `20:00` */
  headerTarget: string;
  /** 倒计时到期后的文案 */
  headerDoneText: string;
  /** 自定义内容（headerMode 为 custom 时使用） */
  headerText: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  readingFontSize: 18,
  readingLineHeight: 1.72,
  readingLetterSpacing: 0,
  timerMinutes: 40,
  autoPauseOnHidden: true,
  reviewIntervals: { again: 1, hard: 3, good: [1, 3, 7, 15, 30, 60, 90], seen: 1 },
  showDemoNotice: true,
  soundEnabled: true,
  headerMode: 'date',
  headerLabel: '距离考研还有',
  headerTarget: '',
  headerDoneText: '已结束',
  headerText: '',
};

const DAILY_TARGET_RE = /^(\d{2}):(\d{2})$/;
const DATE_TARGET_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/;

function isValidHeaderTarget(value: string): boolean {
  const daily = DAILY_TARGET_RE.exec(value);
  if (daily) return Number(daily[1]) < 24 && Number(daily[2]) < 60;
  const full = DATE_TARGET_RE.exec(value);
  if (!full) return false;
  const year = Number(full[1]);
  const month = Number(full[2]);
  const day = Number(full[3]);
  const hours = full[4] ? Number(full[4]) : 0;
  const minutes = full[5] ? Number(full[5]) : 0;
  if (hours > 23 || minutes > 59) return false;
  const date = new Date(year, month - 1, day, hours, minutes);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/** 设置是按人存的：字号、梯子、倒计时这些每个人可以不一样 */
export function getSettings(db: DB, userId = uid()): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings WHERE user_id = ?').all(userId) as {
    key: string;
    value: string;
  }[];
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const merged: AppSettings = { ...DEFAULT_SETTINGS, reviewIntervals: { ...DEFAULT_SETTINGS.reviewIntervals } };
  for (const [key, raw] of map) {
    try {
      const value = JSON.parse(raw);
      if (key in merged && value !== null && value !== undefined) {
        // 复习间隔是老数据也可能缺新字段（如 seen），合并默认值再落
        (merged as unknown as Record<string, unknown>)[key] =
          key === 'reviewIntervals' && typeof value === 'object'
            ? { ...merged.reviewIntervals, ...(value as Partial<AppSettings['reviewIntervals']>) }
            : value;
      }
    } catch {
      /* 忽略损坏的设置值 */
    }
  }
  return merged;
}

export function updateSettings(db: DB, patch: Partial<AppSettings>, userId = uid()): AppSettings {
  const current = getSettings(db, userId);
  const next: AppSettings = {
    ...current,
    ...patch,
    reviewIntervals: {
      ...current.reviewIntervals,
      ...(patch.reviewIntervals ?? {}),
    },
  };
  const size = Number(next.readingFontSize);
  if (!Number.isFinite(size) || size < 14 || size > 24) throw badRequest('阅读字号需在 14–24 之间');
  const leading = Number(next.readingLineHeight);
  if (!Number.isFinite(leading) || leading < 1.2 || leading > 2.6) throw badRequest('行距需在 1.2–2.6 之间');
  const tracking = Number(next.readingLetterSpacing);
  if (!Number.isFinite(tracking) || tracking < 0 || tracking > 0.2) throw badRequest('字间距需在 0–0.2em 之间');
  const minutes = Number(next.timerMinutes);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 600) throw badRequest('计时提醒需在 1–600 分钟之间');
  if (
    !Number.isFinite(Number(next.reviewIntervals.again)) ||
    !Number.isFinite(Number(next.reviewIntervals.hard)) ||
    !Number.isFinite(Number(next.reviewIntervals.seen)) ||
    !Array.isArray(next.reviewIntervals.good) ||
    next.reviewIntervals.good.some((n) => !Number.isFinite(Number(n)) || Number(n) <= 0)
  ) {
    throw badRequest('复习间隔设置无效');
  }
  next.readingFontSize = Math.round(size);
  next.readingLineHeight = Math.round(leading * 100) / 100;
  next.readingLetterSpacing = Math.round(tracking * 1000) / 1000;
  next.timerMinutes = Math.round(minutes);
  next.reviewIntervals.again = Number(next.reviewIntervals.again);
  next.reviewIntervals.hard = Number(next.reviewIntervals.hard);
  next.reviewIntervals.seen = Number(next.reviewIntervals.seen);
  next.reviewIntervals.good = next.reviewIntervals.good.map(Number);
  if (next.headerMode !== 'date' && next.headerMode !== 'countdown' && next.headerMode !== 'custom') {
    throw badRequest('顶部标题模式无效');
  }
  next.headerLabel = String(next.headerLabel ?? '').trim().slice(0, 24);
  next.headerDoneText = String(next.headerDoneText ?? '').trim().slice(0, 12) || '已结束';
  next.headerText = String(next.headerText ?? '').trim().slice(0, 40);
  next.soundEnabled = next.soundEnabled !== false;
  const headerTarget = String(next.headerTarget ?? '').trim();
  if (headerTarget && !isValidHeaderTarget(headerTarget)) {
    throw badRequest('倒计时目标需为 2026-12-19、2026-12-19T08:30 或每日时刻 20:00');
  }
  next.headerTarget = headerTarget;
  const at = nowIso();
  const stmt = db.prepare(
    `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
  );
  for (const key of Object.keys(next) as (keyof AppSettings)[]) {
    stmt.run(userId, key, JSON.stringify(next[key]), at);
  }
  return next;
}
