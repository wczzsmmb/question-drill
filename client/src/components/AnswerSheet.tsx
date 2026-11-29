import type { PracticeQuestion } from '../types';
import { cn } from '../lib/cn';
import { isBlankQuestion } from '../lib/answerValue';

export type AnswerState = 'correct' | 'wrong' | 'unanswered' | 'answered' | 'blank';

export function answerStateOf(question: PracticeQuestion, reveal: boolean): AnswerState {
  if (reveal && question.result === 'correct') return 'correct';
  if (reveal && question.result === 'wrong') return 'wrong';
  if (reveal && question.result === 'unanswered') return 'unanswered';
  if ((question.answer?.length ?? 0) > 0 || question.draft.length > 0 || question.submitted) return 'answered';
  return 'blank';
}

export function answerCounts(questions: PracticeQuestion[], reveal: boolean) {
  const counts = { answered: 0, blank: 0, correct: 0, wrong: 0, unanswered: 0 };
  for (const question of questions) {
    const state = answerStateOf(question, reveal);
    if (state === 'correct') counts.correct += 1;
    if (state === 'wrong') counts.wrong += 1;
    if (state === 'unanswered') counts.unanswered += 1;
    if (state === 'answered' || state === 'correct' || state === 'wrong') counts.answered += 1;
    else counts.blank += 1;
  }
  return counts;
}

const STATE_LABELS: Record<AnswerState, string> = {
  correct: '答对',
  wrong: '答错',
  unanswered: '未答',
  answered: '已答',
  blank: '未答',
};

/** 答题卡：按填空题 / 单选题 / 多选题分组的题号网格，点题号即跳题 */
export function AnswerSheet({
  questions,
  cards = [],
  currentPosition,
  currentId,
  reveal,
  onJump,
  className,
}: {
  questions: PracticeQuestion[];
  /** 混在里面的知识点卡题号（漫游才有），不参与对错统计 */
  cards?: number[];
  /** 当前所在的题号：卡片题没有 question id，用题号判断高亮 */
  currentPosition?: number;
  currentId?: number;
  reveal: boolean;
  onJump: (position: number) => void;
  className?: string;
}) {
  // 填空题的 type 也是 single，靠 blankCount 区分，不能算进单选题
  const groups = [
    { key: 'blank', label: '填空题', items: questions.filter((question) => isBlankQuestion(question)) },
    {
      key: 'single',
      label: '单选题',
      items: questions.filter((question) => question.type === 'single' && !isBlankQuestion(question)),
    },
    { key: 'multi', label: '多选题', items: questions.filter((question) => question.type === 'multi') },
  ].filter((group) => group.items.length > 0);

  return (
    <div className={cn('space-y-3', className)}>
      {groups.map((group) => (
        <div key={group.key}>
          <div className="flex items-center justify-between text-meta tabular-nums text-muted-foreground">
            <span>{group.label}</span>
            <span>{group.items.length} 题</span>
          </div>
          <div className="mt-1.5 grid grid-cols-7 gap-1.5">
            {group.items.map((question) => {
              const state = answerStateOf(question, reveal);
              const isCurrent = currentPosition !== undefined ? question.position === currentPosition : question.id === currentId;
              const isAnswered = state === 'answered' || state === 'correct' || state === 'wrong';
              // cn 是纯拼接（不是 twMerge），同一属性只能出现一次：当前题单独一套
              const skin = isCurrent
                ? 'border-foreground bg-foreground font-semibold text-background'
                : state === 'correct'
                  ? 'border-success/45 bg-success-soft text-success'
                  : state === 'wrong'
                    ? 'border-destructive/45 bg-destructive-soft text-destructive'
                    : isAnswered
                      ? 'border-border bg-muted text-muted-foreground'
                      : 'border-border bg-card text-muted-foreground';

              return (
                <button
                  key={question.id}
                  type="button"
                  onClick={() => onJump(question.position)}
                  aria-label={`第 ${question.position} 题，${STATE_LABELS[state]}`}
                  aria-current={isCurrent ? 'true' : undefined}
                  className={cn(
                    // 方正的题号格：宽高相等，数字比原来大一号
                    'flex aspect-square w-full items-center justify-center rounded-lg border text-title font-medium tabular-nums transition-[transform,background-color,border-color] duration-150 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/15 focus-visible:ring-offset-2',
                    skin,
                  )}
                >
                  {question.position}
                </button>
              );
            })}
          </div>
        </div>
      ))}

      {cards.length > 0 ? (
        <div>
          <div className="flex items-center justify-between text-meta tabular-nums text-muted-foreground">
            <span>知识点卡</span>
            <span>{cards.length} 张</span>
          </div>
          <div className="mt-1.5 grid grid-cols-7 gap-1.5">
            {cards.map((position) => {
              const isCurrent = currentPosition === position;
              return (
                <button
                  key={`card-${position}`}
                  type="button"
                  onClick={() => onJump(position)}
                  aria-label={`第 ${position} 道，知识点卡`}
                  aria-current={isCurrent ? 'true' : undefined}
                  className={cn(
                    'flex aspect-square w-full items-center justify-center rounded-lg border text-title font-medium tabular-nums transition-[transform,background-color,border-color] duration-150 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/15 focus-visible:ring-offset-2',
                    isCurrent
                      ? 'border-foreground bg-foreground font-semibold text-background'
                      : 'border-dashed border-border bg-card text-muted-foreground',
                  )}
                >
                  {position}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AnswerSheetLegend({ reveal }: { reveal: boolean }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-meta text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] border border-border bg-muted" /> 已答
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] border border-border bg-card" /> 未答
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] border border-foreground bg-foreground" /> 当前
      </span>
      {reveal ? (
        <>
          <span className="inline-flex items-center gap-1.5 text-success">
            <span className="size-2.5 rounded-[3px] border border-success/45 bg-success-soft" /> 答对
          </span>
          <span className="inline-flex items-center gap-1.5 text-destructive">
            <span className="size-2.5 rounded-[3px] border border-destructive/45 bg-destructive-soft" /> 答错
          </span>
        </>
      ) : null}
    </div>
  );
}
