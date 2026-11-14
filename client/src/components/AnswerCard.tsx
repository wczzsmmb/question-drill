import { Check, X } from 'lucide-react';
import type { PracticeQuestion, SelfLevel } from '../types';
import { SELF_LEVEL_LABELS } from '../types';
import { cn } from '../lib/cn';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Modal } from './ui/responsive-dialog';
import { SelfAssessment } from './SelfAssessment';

export function AnswerCard({
  open,
  onClose,
  questions,
  currentId,
  reveal,
  onJump,
  onSelf,
  selfBusy = false,
  selfAllAllowed = false,
  unanswered,
  feedback,
  onRequestSubmitPaper,
  onRequestComplete,
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  questions: PracticeQuestion[];
  currentId: number;
  reveal: boolean;
  onJump: (position: number) => void;
  onSelf?: (question: PracticeQuestion, level: SelfLevel | null) => void;
  selfBusy?: boolean;
  selfAllAllowed?: boolean;
  unanswered: number;
  feedback: 'per_question' | 'whole_paper';
  onRequestSubmitPaper?: () => void;
  onRequestComplete?: () => void;
  busy?: boolean;
}) {
  const current = questions.find((question) => question.id === currentId) ?? questions[0];
  const counts = { answered: 0, blank: 0, correct: 0, wrong: 0 };
  for (const question of questions) {
    const answered = (question.answer?.length ?? question.draft.length) > 0 || question.submitted;
    if (answered) counts.answered += 1;
    else counts.blank += 1;
    if (reveal && question.result === 'correct') counts.correct += 1;
    if (reveal && question.result === 'wrong') counts.wrong += 1;
  }

  function stateOf(question: PracticeQuestion) {
    if (reveal && question.result === 'correct') return 'correct';
    if (reveal && question.result === 'wrong') return 'wrong';
    if (reveal && question.result === 'unanswered') return 'unanswered';
    if ((question.answer?.length ?? 0) > 0 || question.draft.length > 0 || question.submitted) return 'answered';
    return 'blank';
  }

  const labelsOf = (ids: number[] | undefined) =>
    (ids ?? [])
      .map((id) => current.options.find((option) => option.id === id)?.label ?? '?')
      .sort()
      .join('、') || '未选择';

  const footerAction =
    feedback === 'whole_paper' && onRequestSubmitPaper ? (
      <Button onClick={onRequestSubmitPaper} disabled={busy} className="font-semibold">
        提交试卷
      </Button>
    ) : feedback === 'per_question' && onRequestComplete ? (
      <Button onClick={onRequestComplete} disabled={busy} className="font-semibold">
        完成练习
      </Button>
    ) : (
      <Button variant="secondary" onClick={onClose}>
        关闭
      </Button>
    );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="答题卡"
      wide
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-label tabular-nums text-muted-foreground">{unanswered} 题未答</span>
          {footerAction}
        </div>
      }
    >
      <div className="pb-1">
        <div className="flex items-center justify-between gap-3">
          <span className="text-label tabular-nums text-muted-foreground">
            已答 <span className="font-medium text-foreground">{counts.answered}</span> / {questions.length}
          </span>
          {reveal ? (
            <span className="text-meta tabular-nums text-muted-foreground">
              对 {counts.correct} · 错 {counts.wrong}
            </span>
          ) : null}
        </div>

        <div className="mt-3 grid grid-cols-6 gap-1.5 sm:gap-2">
          {questions.map((question) => {
            const state = stateOf(question);
            const isCurrent = question.id === current.id;
            const isAnswered = state === 'answered' || state === 'correct' || state === 'wrong';
            const background =
              state === 'correct'
                ? 'bg-success-soft'
                : state === 'wrong'
                  ? 'bg-destructive-soft'
                  : isAnswered
                    ? 'bg-muted'
                    : 'bg-card';
            const tone = isCurrent
              ? 'border-primary text-primary font-semibold'
              : state === 'correct'
                ? 'border-success/40 text-success'
                : state === 'wrong'
                  ? 'border-destructive/40 text-destructive'
                  : 'border-border text-muted-foreground';

            return (
              <button
                key={question.id}
                type="button"
                onClick={() => {
                  onJump(question.position);
                  onClose();
                }}
                aria-label={`第 ${question.position} 题，原卷第 ${question.originalNumber} 题，${
                  state === 'correct'
                    ? '答对'
                    : state === 'wrong'
                      ? '答错'
                      : state === 'unanswered'
                        ? '未答'
                        : state === 'answered'
                          ? '已答'
                          : '未答'
                }`}
                className={cn(
                  'flex h-9 items-center justify-center rounded-lg border text-meta tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2',
                  background,
                  tone,
                )}
              >
                {question.position}
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-meta text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] border border-border bg-muted" /> 已答
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] border border-border bg-card" /> 未答
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] border border-primary bg-card" /> 当前
          </span>
          {reveal ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-success">
                <span className="size-2.5 rounded-[3px] border border-success/40 bg-success-soft" /> 答对
              </span>
              <span className="inline-flex items-center gap-1.5 text-destructive">
                <span className="size-2.5 rounded-[3px] border border-destructive/40 bg-destructive-soft" /> 答错
              </span>
            </>
          ) : null}
        </div>

        {reveal ? (
          <div className="mt-4 rounded-lg border border-border px-3.5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-label font-medium text-foreground">第 {current.position} 题</span>
              <span className="text-meta text-muted-foreground">
                {current.type === 'single' ? '单选' : '多选'} · 原卷 {current.originalNumber}
              </span>
              {current.result ? (
                <Badge
                  tone={current.result === 'correct' ? 'correct' : current.result === 'wrong' ? 'wrong' : 'neutral'}
                >
                  {current.result === 'correct' ? '答对' : current.result === 'wrong' ? '答错' : '未答'}
                </Badge>
              ) : null}
            </div>
            <p className="mt-1 line-clamp-2 text-meta leading-5 text-muted-foreground">{current.stem}</p>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-meta text-muted-foreground">
              <span>我的 {labelsOf(current.answer)}</span>
              <span>正确 {labelsOf(current.correctOptionIds)}</span>
            </div>
          </div>
        ) : null}

        {reveal && onSelf && (selfAllAllowed || current.submitted) ? (
          <div className="mt-3">
            <SelfAssessment
              allowed
              current={current.selfLevel}
              history={current.selfHistory}
              onChange={(level) => onSelf(current, level)}
              compact
              busy={selfBusy}
            />
          </div>
        ) : null}

        {feedback === 'whole_paper' && !reveal && unanswered > 0 ? (
          <p className="mt-3 text-meta text-muted-foreground">还有 {unanswered} 题未答，提交时会再次确认。</p>
        ) : null}
      </div>
    </Modal>
  );
}
