import type { AnswerValue } from '../types';

/**
 * 填空题判定：服务端返回 `blankCount > 0` 就是填空题（type 仍然是 single）。
 * 老数据/老服务端没有这个字段时按 0 处理，走原来的选择/判断逻辑。
 */
export function blankCountOf(question: { blankCount?: number } | null | undefined): number {
  const count = Number(question?.blankCount ?? 0);
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

export function isBlankQuestion(question: { blankCount?: number } | null | undefined): boolean {
  return blankCountOf(question) > 0;
}

/** 题干里空位的写法：两个及以上连续下划线 */
export const BLANK_PATTERN = /_{2,}/g;

/** 按题干里的连续下划线切段，用来把 ______ 原位换成输入框 */
export function splitBlanks(stem: string): { text: string; blank: boolean }[] {
  const parts: { text: string; blank: boolean }[] = [];
  const regex = new RegExp(BLANK_PATTERN.source, 'g');
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(stem))) {
    if (match.index > last) parts.push({ text: stem.slice(last, match.index), blank: false });
    parts.push({ text: match[0], blank: true });
    last = match.index + match[0].length;
  }
  if (last < stem.length) parts.push({ text: stem.slice(last), blank: false });
  return parts.length > 0 ? parts : [{ text: stem, blank: false }];
}

/** 把任意作答值当成文本数组（填空题用） */
export function asTextAnswer(value: AnswerValue | null | undefined): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => (item === null || item === undefined ? '' : String(item)));
}

/** 把任意作答值当成选项 id 数组（选择/判断题用） */
export function asOptionAnswer(value: AnswerValue | null | undefined): number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is number => typeof item === 'number' && Number.isFinite(item));
}

/** 填空题是否每个空都填了非空内容 */
export function blanksFilled(values: string[], blankCount: number): boolean {
  if (blankCount <= 0) return false;
  for (let i = 0; i < blankCount; i += 1) {
    if (!(values[i] ?? '').trim()) return false;
  }
  return true;
}

/** 填空草稿：一个空都没填时按「未作答」存空数组 */
export function blankDraftValues(values: string[], blankCount: number): string[] {
  const slice = Array.from({ length: blankCount }, (_, index) => values[index] ?? '');
  return slice.some((value) => value.trim() !== '') ? slice : [];
}

/** 作答值是否相同：数组顺序也要一致（草稿版本比对用） */
export function answerValuesEqual(
  a: AnswerValue | null | undefined,
  b: AnswerValue | null | undefined,
): boolean {
  const left = Array.isArray(a) ? a : [];
  const right = Array.isArray(b) ? b : [];
  return left.length === right.length && left.every((value, index) => String(value) === String(right[index]));
}

/** 填空题答案的可读文本 */
export function blankAnswerText(value: AnswerValue | null | undefined): string {
  const list = asTextAnswer(value).map((item) => item.trim()).filter(Boolean);
  return list.length ? list.join('；') : '未填写';
}
