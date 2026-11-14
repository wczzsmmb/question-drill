import type { Card } from '../types';

export interface ClozeSegment {
  text: string;
  hidden: boolean;
}

export function clozeSegments(text: string): ClozeSegment[] {
  const segments: ClozeSegment[] = [];
  const regex = /\{\{([^}]+)\}\}/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    if (match.index > last) segments.push({ text: text.slice(last, match.index), hidden: false });
    segments.push({ text: match[1], hidden: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last), hidden: false });
  return segments;
}

export function clozeFront(text: string): string {
  return clozeSegments(text)
    .map((segment) => (segment.hidden ? '＿＿＿＿' : segment.text))
    .join('');
}

export function cardPreview(card: Card): string {
  if (card.type === 'qa') return card.front || card.title;
  if (card.type === 'cloze') return clozeFront(card.clozeText);
  if (card.type === 'compare') {
    return card.compare.map((item) => item.label).join(' / ') || card.title;
  }
  return card.trap?.statement ?? card.title;
}

export function truncate(text: string, length = 120): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  return cleaned.length > length ? `${cleaned.slice(0, length)}…` : cleaned;
}
