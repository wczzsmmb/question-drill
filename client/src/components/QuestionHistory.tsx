import { Link } from 'react-router-dom';
import { Check, ChevronRight, PencilLine, X } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import type { QuestionHistory } from '../types';
import { SELF_LEVEL_LABELS } from '../types';
import { Button } from './ui/button';
import { Modal } from './ui/responsive-dialog';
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
    <Modal open={open} onClose={onClose} title="历次作答" wide>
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
              <span>{data.question.type === 'single' ? '单选' : '多选'}</span>
              {data.archivedAt ? (
                <>
                  <span className="h-3 w-px bg-border" />
                  <span>已归档</span>
                </>
              ) : null}
            </div>
            <p className="reading-sm mt-1.5 text-foreground">{data.question.stem}</p>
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
              {data.attempts.map((attempt) => (
                <div key={attempt.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 font-medium',
                        attempt.result === 'correct'
                          ? 'text-success'
                          : attempt.result === 'wrong'
                            ? 'text-destructive'
                            : 'text-muted-foreground',
                      )}
                    >
                      {attempt.result === 'correct' ? (
                        <Check className="size-3.5" strokeWidth={2.2} />
                      ) : attempt.result === 'wrong' ? (
                        <X className="size-3.5" strokeWidth={2.2} />
                      ) : null}
                      {attempt.result === 'correct' ? '回答正确' : attempt.result === 'wrong' ? '回答错误' : '未作答'}
                    </span>
                    <span className="h-3 w-px bg-border" />
                    <span className="tabular-nums text-muted-foreground">
                      {attempt.kind === 'full' ? '整卷' : attempt.kind === 'mistakes' ? '错题' : '专项'}第
                      {attempt.sequenceNumber}次
                    </span>
                    {attempt.selfLevel ? (
                      <>
                        <span className="h-3 w-px bg-border" />
                        <span className="text-muted-foreground">{SELF_LEVEL_LABELS[attempt.selfLevel]}</span>
                      </>
                    ) : null}
                    <span className="ml-auto tabular-nums text-muted-foreground">
                      {fmtDateTime(attempt.answeredAt)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-meta tabular-nums text-muted-foreground">
                    <span>我的 {attempt.answerLabels.join('、') || '未选择'}</span>
                    <span>答案 {attempt.correctLabels.join('、')}</span>
                    {attempt.missedLabels.length > 0 ? <span>漏选 {attempt.missedLabels.join('、')}</span> : null}
                    {attempt.extraLabels.length > 0 ? <span>误选 {attempt.extraLabels.join('、')}</span> : null}
                  </div>
                  <Link
                    to={`/records/${attempt.sessionId}`}
                    className="mt-1 inline-flex items-center gap-0.5 text-meta font-medium text-foreground transition-colors hover:text-primary"
                  >
                    查看复盘
                    <ChevronRight className="size-3.5" strokeWidth={2} />
                  </Link>
                </div>
              ))}
            </div>
          )}

          <div>
            <div className="text-label font-medium text-foreground">错因笔记</div>
            <p className="mt-1 whitespace-pre-wrap text-body leading-7 text-muted-foreground">
              {data.note || '—'}
            </p>
          </div>

          <div className="flex justify-end border-t border-border pt-3">
            <Button asChild variant="secondary" size="sm">
              <Link to={`/admin/questions/${questionId}`} onClick={onClose}>
                <PencilLine /> 编辑解析
              </Link>
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
