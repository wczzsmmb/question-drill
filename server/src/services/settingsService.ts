import { type DB, nowIso } from '../db/index.js';
import { badRequest } from '../lib/http.js';

export interface AppSettings {
  readingFontSize: number;
  timerMinutes: number;
  autoPauseOnHidden: boolean;
  reviewIntervals: { again: number; hard: number; good: number[] };
  showDemoNotice: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  readingFontSize: 18,
  timerMinutes: 40,
  autoPauseOnHidden: true,
  reviewIntervals: { again: 1, hard: 3, good: [1, 3, 7, 15, 30, 60, 90] },
  showDemoNotice: true,
};

export function getSettings(db: DB): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const merged: AppSettings = { ...DEFAULT_SETTINGS, reviewIntervals: { ...DEFAULT_SETTINGS.reviewIntervals } };
  for (const [key, raw] of map) {
    try {
      const value = JSON.parse(raw);
      if (key in merged && value !== null && value !== undefined) {
        (merged as unknown as Record<string, unknown>)[key] = value;
      }
    } catch {
      /* 忽略损坏的设置值 */
    }
  }
  return merged;
}

export function updateSettings(db: DB, patch: Partial<AppSettings>): AppSettings {
  const current = getSettings(db);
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
  const minutes = Number(next.timerMinutes);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 600) throw badRequest('计时提醒需在 1–600 分钟之间');
  if (
    !Number.isFinite(Number(next.reviewIntervals.again)) ||
    !Number.isFinite(Number(next.reviewIntervals.hard)) ||
    !Array.isArray(next.reviewIntervals.good) ||
    next.reviewIntervals.good.some((n) => !Number.isFinite(Number(n)) || Number(n) <= 0)
  ) {
    throw badRequest('复习间隔设置无效');
  }
  next.readingFontSize = Math.round(size);
  next.timerMinutes = Math.round(minutes);
  next.reviewIntervals.again = Number(next.reviewIntervals.again);
  next.reviewIntervals.hard = Number(next.reviewIntervals.hard);
  next.reviewIntervals.good = next.reviewIntervals.good.map(Number);
  const at = nowIso();
  const stmt = db.prepare(
    'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at',
  );
  for (const key of Object.keys(next) as (keyof AppSettings)[]) {
    stmt.run(key, JSON.stringify(next[key]), at);
  }
  return next;
}
