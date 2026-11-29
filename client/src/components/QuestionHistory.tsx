import { Link } from 'react-router-dom';
import { Check, ChevronRight, X } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import type { QuestionHistory } from '../types';
import { Modal } from './ui/responsive-dialog';
import { MathText } from './MathText';
import { ErrorState, LoadingState } from './ui/states';
import { fmtDateTime } from '../lib/format';
import { cn } from '../lib/cn';

export function QuestionHistoryModal({
  open,
  questionId,
  onClose,
}: {
  open: boolean;
  questionId: number;
  onClose: () => void;
}) {
  const { data, loading, error, reload } = useAsync<QuestionHistory>(
    () => api.get(`/mistakes/question/${questionId}/history`),
    [questionId, open],
  );

  return (
    <Modal open={open} onClose={onClose} title="历史作答">
      {loading ? <LoadingState lines={5} /> : null}
      {error ? <ErrorState error={error} onRetry={reload} /> : null}
      {data ? (
        <div className="space-y-5 pb-1">
          <div>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-meta tabular-nums text-muted-foreground">
              <span>{data.question.paper_name}</span>
              <span className="h-3 w-px bg-border" />
              <span>第 {data.question.number} 题</span>
              <span className="h-3 w-px bg-border" />
              <span>{data.question.type === 'single' ? '单选题' : '多选题'}</span>
              {data.archivedAt ? (
                <>
                  <span className="h-3 w-px bg-border" />
                  <span>已归档</span>
                </>
              ) : null}
            </div>
            <div className="reading-sm mt-1.5 text-foreground">
              <MathText text={data.question.stem} />
            </div>
            {data.knowledgePoints.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-meta text-muted-foreground">
                {data.knowledgePoints.map((point) => (
                  <span key={point.id}>{point.name}</span>
                ))}
              </div>
            ) : null}
          </div>

          {data.attempts.length === 0 ? (
            <p className="py-6 text-center text-label text-muted-foreground">还没有正式作答记录</p>
          ) : (
            <div className="divide-y divide-border border-y border-border">
              {data.attempts.map((attempt) => {
                const verdict =
                  attempt.result === 'correct' ? '对' : attempt.result === 'wrong' ? '错' : '未答';
                return (
                  <div
                    key={attempt.id}
                    className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2.5 text-meta tabular-nums"
                  >
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 font-semibold',
                        attempt.result === 'correct'
                          ? 'text-success'
                          : attempt.result === 'wrong'
                            ? 'text-destructive'
                            : 'text-muted-foreground',
                      )}
                    >
                      {attempt.result === 'correct' ? (
                        <Check className="size-3.5" strokeWidth={2.6} />
                      ) : attempt.result === 'wrong' ? (
                        <X className="size-3.5" strokeWidth={2.6} />
                      ) : null}
                      {verdict}
                    </span>
                    <span className="h-3 w-px bg-border" />
                    <span className="text-muted-foreground">
                      {attempt.kind === 'full' ? '整卷' : attempt.kind === 'mistakes' ? '错题' : '专项'}第
                      {attempt.sequenceNumber}次
                    </span>
                    <span className="text-muted-foreground">{fmtDateTime(attempt.answeredAt)}</span>
                    <Link
                      to={`/records/${attempt.sessionId}`}
                      className="ml-auto inline-flex items-center gap-0.5 font-medium text-foreground transition-colors hover:text-foreground"
                    >
                      复盘
                      <ChevronRight className="size-3.5" strokeWidth={2} />
                    </Link>
                  </div>
                );
              })}
            </div>
          )}

        </div>
      ) : null}
    </Modal>
  );
}
