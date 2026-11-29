import type { AnswerValue } from '../types';

export interface PendingDraft {
  key: string;
  sessionId: number;
  sessionQuestionId: number;
  /** 选择/判断题是 number[]，填空题是 string[] */
  answer: AnswerValue;
  expectedDraftVersion: number;
  position: number;
  savedAt: string;
}

const KEY = 'kaoyan.pendingDrafts.v1';

function read(): PendingDraft[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as PendingDraft[]) : [];
  } catch {
    return [];
  }
}

function write(items: PendingDraft[]): void {
  localStorage.setItem(KEY, JSON.stringify(items));
}

export function queueDraft(item: Omit<PendingDraft, 'key' | 'savedAt'>): void {
  const key = `${item.sessionId}:${item.sessionQuestionId}`;
  const rest = read().filter((d) => d.key !== key);
  rest.push({ ...item, key, savedAt: new Date().toISOString() });
  write(rest);
}

export function pendingDrafts(sessionId?: number): PendingDraft[] {
  const all = read();
  return sessionId ? all.filter((d) => d.sessionId === sessionId) : all;
}

export function removePending(key: string): void {
  write(read().filter((d) => d.key !== key));
}

export function clearSessionPending(sessionId: number): void {
  write(read().filter((d) => d.sessionId !== sessionId));
}
