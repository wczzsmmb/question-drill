import type { AppSettings } from '../types';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const DAY_MS = 86_400_000;
const TIME_RE = /^(\d{2}):(\d{2})$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/;

export type HeaderMode = 'date' | 'countdown' | 'custom';
export type HeaderTargetKind = 'date' | 'time';

export interface HeaderDisplay {
  text: string;
  mode: HeaderMode;
  /** 倒计时已到期（显示结束文案） */
  done: boolean;
}

export type HeaderSettings = Pick<
  AppSettings,
  'headerMode' | 'headerLabel' | 'headerTarget' | 'headerDoneText' | 'headerText'
>;

export function formatTodayLabel(now: Date = new Date()): string {
  return `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`;
}

export function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function startOfDay(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

function parseTarget(target: string): { date: Date; hasTime: boolean } | null {
  const matched = DATE_RE.exec(target);
  if (!matched) return null;
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  const hours = matched[4] ? Number(matched[4]) : 0;
  const minutes = matched[5] ? Number(matched[5]) : 0;
  if (hours > 23 || minutes > 59) return null;
  const date = new Date(year, month - 1, day, hours, minutes, 0, 0);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return { date, hasTime: Boolean(matched[4]) };
}

/** 剩余时长 → 「3 天 4 小时」「2 小时 15 分」「18 分钟」 */
export function formatRemaining(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 1) return '不到 1 分钟';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return hours ? `${days} 天 ${hours} 小时` : `${days} 天`;
  if (hours > 0) return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
  return `${rest} 分钟`;
}

/**
 * 顶部那一行的展示文案。
 * - `date`：11月15日 周日
 * - `countdown` + `YYYY-MM-DD`：按自然日算「距离考研还有 35 天」
 * - `countdown` + `YYYY-MM-DDTHH:mm`：按剩余时长算，到点后显示结束文案
 * - `countdown` + `HH:mm`：每日重复，每天到这个时刻为止
 */
export function resolveHeaderDisplay(settings: HeaderSettings, now: Date = new Date()): HeaderDisplay {
  const dateFallback: HeaderDisplay = { text: formatTodayLabel(now), mode: 'date', done: false };
  if (settings.headerMode === 'custom') {
    const custom = (settings.headerText ?? '').trim();
    return custom ? { text: custom, mode: 'custom', done: false } : dateFallback;
  }
  if (settings.headerMode !== 'countdown') return dateFallback;

  const label = (settings.headerLabel ?? '').trim();
  const doneText = (settings.headerDoneText ?? '').trim() || '已结束';
  const target = (settings.headerTarget ?? '').trim();
  const withLabel = (value: string) => (label ? `${label} ${value}` : value);
  const expired = (): HeaderDisplay => ({ text: withLabel(doneText), mode: 'countdown', done: true });

  const daily = TIME_RE.exec(target);
  if (daily) {
    const hours = Number(daily[1]);
    const minutes = Number(daily[2]);
    if (hours > 23 || minutes > 59) return dateFallback;
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes, 0, 0);
    const remaining = at.getTime() - now.getTime();
    if (remaining <= 0) return expired();
    return { text: withLabel(formatRemaining(remaining)), mode: 'countdown', done: false };
  }

  const parsed = parseTarget(target);
  if (!parsed) return dateFallback;

  if (!parsed.hasTime) {
    const days = Math.round((startOfDay(parsed.date) - startOfDay(now)) / DAY_MS);
    if (days < 0) return expired();
    if (days === 0) return { text: withLabel('就是今天'), mode: 'countdown', done: false };
    return { text: withLabel(`${days} 天`), mode: 'countdown', done: false };
  }

  const remaining = parsed.date.getTime() - now.getTime();
  if (remaining <= 0) return expired();
  return { text: withLabel(formatRemaining(remaining)), mode: 'countdown', done: false };
}

/** 目标时刻是否属于「每日 HH:mm」 */
export function headerTargetKind(target: string): HeaderTargetKind {
  return TIME_RE.test((target ?? '').trim()) ? 'time' : 'date';
}

/** 12 月第三个周六，考研初试通常在此时（仅作默认值估算） */
export function thirdSaturdayOfDecember(year: number): string {
  let seen = 0;
  for (let day = 1; day <= 31; day += 1) {
    const date = new Date(year, 11, day);
    if (date.getDay() !== 6) continue;
    seen += 1;
    if (seen === 3) return `${year}-12-${pad2(day)}`;
  }
  return `${year}-12-20`;
}

/** 默认建议的考研日期：今年或明年的 12 月第三个周六 */
export function suggestExamDate(now: Date = new Date()): string {
  const thisYear = thirdSaturdayOfDecember(now.getFullYear());
  const passed = new Date(`${thisYear}T23:59`).getTime() < startOfDay(now);
  return passed ? thirdSaturdayOfDecember(now.getFullYear() + 1) : thisYear;
}
