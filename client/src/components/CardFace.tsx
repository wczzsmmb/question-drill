import type { ReactNode } from 'react';
import { OverlayScroll } from './ui/overlay-scroll';
import { richText } from './RichText';
import { cn } from '../lib/cn';
import { clozeSegments } from '../lib/cards';
import type { CardRating, CompareItem, TrapData } from '../types';

/** 卡面只依赖这几个字段：知识点页的 Card 和漫游里的卡都能直接喂进来 */
export interface CardFaceData {
  type: string;
  title: string;
  front: string;
  back: string;
  clozeText: string;
  compare: CompareItem[];
  trap: TrapData | null;
}

/**
 * 卡内容里混进来的原始 HTML（题库导入时留下的 <span class="yincang">中文释义</span> 之类），
 * 一律按纯文本处理：去掉标记、保留文字，换行标签转 \n。内容不是富文本编辑器，不渲染这些标签。
 */
export function cleanCardText(text: string): string {
  if (!text) return '';
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 答案首句作高亮句，其余为正文 */
export function splitAnswer(text: string): [string, string] {
  const trimmed = text.trim();
  const idx = trimmed.indexOf('。');
  if (idx < 0 || idx > 80 || idx === trimmed.length - 1) return [trimmed, ''];
  return [trimmed.slice(0, idx + 1), trimmed.slice(idx + 1).trim()];
}

export const CARD_RATINGS: { value: CardRating; label: string }[] = [
  { value: 'again', label: '不会' },
  { value: 'hard', label: '模糊' },
  { value: 'good', label: '掌握' },
];

/**
 * 知识点卡的卡面：点一下翻面（cloze 卡原地补全），翻面用 3D 旋转。
 * 知识点页和漫游里混进来的卡共用这一份，样式完全一致。
 */
export function CardFace({
  card,
  revealed,
  flippable,
  onToggle,
  onScroll,
  footer,
  actions,
  className,
}: {
  card: CardFaceData;
  revealed: boolean;
  /** 能翻面：点卡片查看/收起答案 */
  flippable: boolean;
  onToggle?: () => void;
  onScroll?: () => void;
  /** 卡片底部：出处、收藏之类 */
  footer?: ReactNode;
  /** 卡片内部底部的操作区（漫游里的三个评级就放这里，卡的外框高度才稳定） */
  actions?: ReactNode;
  /** 外框额外样式：不传就贴着容器排（练习页要和题目卡对齐） */
  className?: string;
}) {
  const isCloze = card.type === 'cloze';
  const title = cleanCardText(card.title);
  const frontText = cleanCardText(card.front);
  const backText = cleanCardText(card.back);
  const cloze = isCloze ? clozeSegments(cleanCardText(card.clozeText)) : [];
  const [answerLead, answerRest] = card.type === 'qa' ? splitAnswer(backText) : ['', ''];
  const question = card.type === 'qa' || card.type === 'compare' ? frontText || title : title;
  // 词条约定（不做任何猜测）：正面整块就是一段 **词条** 时按「词条卡」放大显示，
  // 例如「**perch**」。其余卡一律用正常正文号，中文题干、长句都不会被误放大。
  const wordLike = !isCloze && /^\*\*[^*\n]{1,40}\*\*$/.test(question.trim());
  const trapData: TrapData | null = card.trap
    ? {
        statement: cleanCardText(card.trap.statement),
        verdict: card.trap.verdict,
        explanation: cleanCardText(card.trap.explanation),
        correction: cleanCardText(card.trap.correction),
      }
    : null;
  const compareItems = card.compare.map((item) => ({
    ...item,
    label: cleanCardText(item.label),
    content: cleanCardText(item.content),
  }));

  const frontFace = (
    <div className="flex w-full flex-col items-center">
      <div
        className={cn(
          'reading reading-strong w-full whitespace-pre-wrap text-center text-foreground',
          wordLike && 'text-[calc(var(--reading-size)+14px)] leading-tight',
        )}
      >
        {richText(question)}
        {card.type === 'trap' && trapData ? <span>“{richText(trapData.statement)}”</span> : null}
      </div>
    </div>
  );

  const backStem =
    isCloze ? '' : card.type === 'trap' && trapData?.statement ? `“${trapData.statement}”` : question;

  const backFace = (
    <div className="flex min-h-full w-full flex-col justify-center gap-3 text-left">
      {backStem ? (
        <p
          className={cn(
            'w-full shrink-0 whitespace-pre-wrap border-b border-border pb-2.5 text-left font-medium text-foreground',
            wordLike ? 'text-[calc(var(--reading-size)+6px)] leading-snug' : 'reading-sm',
          )}
        >
          {richText(backStem)}
        </p>
      ) : null}
      <div className="flex flex-col gap-3">
        {card.type === 'qa' && answerRest ? (
          <>
            <p className="reading reading-strong w-full whitespace-pre-wrap text-left text-[calc(var(--reading-size)+1px)] text-foreground">
              {richText(answerLead)}
            </p>
            <p className="reading w-full whitespace-pre-wrap text-left text-foreground">{richText(answerRest)}</p>
          </>
        ) : null}
        {card.type === 'qa' && !answerRest ? (
          <p className="reading w-full whitespace-pre-wrap text-left text-foreground">{richText(answerLead)}</p>
        ) : null}
        {card.type === 'compare' ? (
          <div className="w-full divide-y divide-border">
            {compareItems.map((item, i) => (
              <div key={i} className="py-3 text-left first:pt-0 last:pb-0">
                <div className="reading reading-strong text-left text-foreground">{richText(item.label)}</div>
                <p className="reading-sm mt-1 whitespace-pre-wrap text-left text-foreground">{richText(item.content)}</p>
              </div>
            ))}
          </div>
        ) : null}
        {card.type === 'trap' && trapData ? (
          <div className="flex w-full flex-col gap-2 text-left">
            <p className="reading reading-strong text-left text-foreground">{richText(trapData.verdict)}</p>
            <p className="reading-sm whitespace-pre-wrap text-left text-foreground">{richText(trapData.explanation)}</p>
            {trapData.correction ? (
              <p className="text-left text-label leading-6 text-muted-foreground">{richText(trapData.correction)}</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className={cn('app-card flex min-h-0 flex-1 flex-col overflow-hidden p-0', className)}>
      <div className="relative min-h-0 flex-1 [perspective:1600px]">
        <div
          role={flippable ? 'button' : undefined}
          tabIndex={flippable ? 0 : undefined}
          aria-label={flippable ? (revealed ? '收起答案' : '查看答案') : undefined}
          onClick={flippable ? onToggle : undefined}
          onKeyDown={
            flippable
              ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onToggle?.();
                  }
                }
              : undefined
          }
          className={cn(
            'absolute inset-0 h-full w-full [transform-style:preserve-3d] focus-visible:outline-none',
            flippable && 'cursor-pointer transition-transform duration-500',
            flippable && revealed && !isCloze && '[transform:rotateY(180deg)]',
          )}
        >
          <span
            className={cn(
              'absolute inset-0 flex flex-col rounded-2xl bg-card p-6 [backface-visibility:hidden]',
              isCloze && '[backface-visibility:visible]',
            )}
          >
            <OverlayScroll className="w-full flex-1" innerClassName="px-1" onScroll={onScroll}>
              {isCloze ? (
                <div className="flex min-h-full w-full flex-col justify-center">
                  <p
                    className={cn(
                      'reading whitespace-pre-wrap text-foreground',
                      revealed || !flippable ? 'text-left' : 'text-center',
                    )}
                  >
                    {cloze.map((segment, i) =>
                      segment.hidden ? (
                        revealed ? (
                          <mark key={i} className="mx-0.5 rounded bg-success-soft px-1 font-semibold text-success">
                            {segment.text}
                          </mark>
                        ) : (
                          <span
                            key={i}
                            aria-hidden
                            className="mx-0.5 inline-block w-[3.5em] border-b border-foreground/40 align-middle"
                          />
                        )
                      ) : (
                        <span key={i}>{segment.text}</span>
                      ),
                    )}
                  </p>
                </div>
              ) : flippable ? (
                <div className="flex min-h-full w-full flex-col justify-center">{frontFace}</div>
              ) : (
                <div className="flex min-h-full w-full flex-col">{backFace}</div>
              )}
            </OverlayScroll>
          </span>

          {isCloze || !flippable ? null : (
            <span className="absolute inset-0 flex flex-col rounded-2xl bg-card p-6 [backface-visibility:hidden] [transform:rotateY(180deg)]">
              <OverlayScroll className="w-full flex-1" innerClassName="px-1" onScroll={onScroll}>
                {backFace}
              </OverlayScroll>
            </span>
          )}
        </div>
      </div>
      {footer ? <div className="flex shrink-0 items-center justify-center gap-1.5 px-4 py-2">{footer}</div> : null}
      {actions ? <div className="shrink-0 border-t border-border px-3 pb-2.5 pt-2">{actions}</div> : null}
    </div>
  );
}

/** 不会 / 模糊 / 掌握：翻面后自评，知识点页与漫游共用 */
export function CardRatingButtons({
  value,
  busy,
  onRate,
}: {
  value: CardRating | null;
  busy?: boolean;
  onRate: (rating: CardRating) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {CARD_RATINGS.map((rating) => {
        const active = value === rating.value;
        return (
          <button
            key={rating.value}
            type="button"
            disabled={busy}
            aria-pressed={active}
            onClick={() => onRate(rating.value)}
            className={cn(
              'h-11 rounded-xl border text-body font-semibold transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.98] disabled:opacity-60',
              active
                ? 'border-foreground bg-foreground text-background'
                : 'border-border bg-card text-foreground [@media(hover:hover)]:hover:bg-muted/60',
            )}
          >
            {rating.label}
          </button>
        );
      })}
    </div>
  );
}
