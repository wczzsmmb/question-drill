import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Check, ChevronRight, Clock3, History, PencilLine, X } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { AnswerCard } from '../components/AnswerCard';
import { PageHeader, PageShell, SessionStatusBadge } from '../components/Layout';
import { PracticeSetupModal } from '../components/PracticeSetup';
import { QuestionAnalysis } from '../components/QuestionAnalysis';
import { QuestionHistoryModal } from '../components/QuestionHistory';
import { SelfAssessment } from '../components/SelfAssessment';
import { Button } from '../components/ui/button';
import { Textarea } from '../components/ui/textarea';
import { ErrorState, LoadingState } from '../components/ui/states';
import { useToast } from '../context/ToastContext';
import { cn } from '../lib/cn';
import { fmtDateTime, fmtDuration, ordinal } from '../lib/format';
import {
  FEEDBACK_LABELS,
  KIND_LABELS,
  SELF_LEVEL_LABELS,
  type PracticeQuestion,
  type PracticeView,
  type SelfLevel,
  type SessionKind,
} from '../types';

type Filter = 'all' | 'wrong' | 'unanswered' | 'self';

export default function ResultPage() {
  const { id } = useParams();
  const sessionId = Number(id);
  const navigate = useNavigate();
  const { show } = useToast();
  const { data, setData, loading, error, reload } = useAsync<PracticeView>(
    () => api.get(`/practice-sessions/${sessionId}/result`),
    [sessionId],
  );
  const [filter, setFilter] = useState<Filter>('all');
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [savingNote, setSavingNote] = useState<number | null>(null);
  const [selfBusy, setSelfBusy] = useState(false);
  const [setup, setSetup] = useState<{ kind: SessionKind; sourceSessionId?: number; questionIds?: number[] } | null>(null);
  const [historyQuestion, setHistoryQuestion] = useState<number | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [activeQuestionId, setActiveQuestionId] = useState<number | null>(null);

  useEffect(() => {
    if (data && data.session.status === 'in_progress') navigate(`/practice/${sessionId}`, { replace: true });
  }, [data, navigate, sessionId]);

  useEffect(() => {
    if (!data || Object.keys(notes).length > 0) return;
    const next: Record<number, string> = {};
    for (const question of data.questions) next[question.questionId] = question.mistakeNote ?? '';
    setNotes(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const questions = data?.questions ?? [];
  const revealedAny = questions.some((question) => question.reveal);
  const counts = useMemo(
    () => ({
      all: questions.length,
      wrong: questions.filter((question) => question.result === 'wrong').length,
      unanswered: questions.filter((question) => question.result === 'unanswered').length,
      self: questions.filter((question) => !!question.selfLevel).length,
    }),
    [questions],
  );
  const filtered = questions.filter((question) => {
    if (filter === 'wrong') return question.result === 'wrong';
    if (filter === 'unanswered') return question.result === 'unanswered';
    if (filter === 'self') return !!question.selfLevel;
    return true;
  });
  const selfCounts = useMemo(() => {
    const result: Record<string, number> = { understand: 0, lucky: 0, dont_know: 0 };
    for (const question of questions) if (question.selfLevel) result[question.selfLevel] += 1;
    return result;
  }, [questions]);

  async function updateSelf(question: PracticeQuestion, level: SelfLevel | null) {
    setSelfBusy(true);
    try {
      const result = await api.post<{ level: SelfLevel | null; history: { level: SelfLevel | null; at: string }[] }>(
        `/practice-sessions/${sessionId}/self-assessment`,
        { sessionQuestionId: question.id, level },
      );
      if (data) {
        setData({
          ...data,
          questions: data.questions.map((item) =>
            item.id === question.id ? { ...item, selfLevel: result.level, selfHistory: result.history } : item,
          ),
        });
      }
      show(level ? `已标记为“${SELF_LEVEL_LABELS[level]}”` : '已清除自评', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setSelfBusy(false);
    }
  }

  async function saveNote(questionId: number) {
    setSavingNote(questionId);
    try {
      await api.put(`/mistakes/question/${questionId}/note`, { content: notes[questionId] ?? '' });
      show('已保存', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setSavingNote(null);
    }
  }

  if (loading) {
    return (
      <PageShell>
        <PageHeader title="复盘" back="/records" />
        <LoadingState lines={8} />
      </PageShell>
    );
  }
  if (error) {
    return (
      <PageShell>
        <PageHeader title="复盘" back="/records" />
        <ErrorState error={error} onRetry={reload} />
      </PageShell>
    );
  }
  if (!data) return null;

  const session = data.session;
  const graded = session.isGraded && session.status === 'completed';
  const labelsOf = (question: PracticeQuestion, ids: number[] | undefined) =>
    (ids ?? [])
      .map((id) => question.options.find((option) => option.id === id)?.label ?? '?')
      .sort()
      .join('、') || '未选择';

  return (
    <PageShell>
      <PageHeader
        title={session.title}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="tabular-nums">{ordinal(session.sequenceNumber)}</span>
            <span className="h-3 w-px bg-border" />
            <span>{KIND_LABELS[session.kind]}</span>
            <span className="h-3 w-px bg-border" />
            <span className="tabular-nums">{session.total} 题</span>
          </span>
        }
        back="/records"
        right={
          <Link
            to={session.paperId ? `/papers/${session.paperId}` : '/records'}
            className="inline-flex items-center gap-0.5 text-label font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {session.paperId ? '试卷' : '记录'}
            <ChevronRight className="size-3.5" strokeWidth={2} />
          </Link>
        }
      />

      <div className="space-y-5">
        <section className="border-y border-border py-4">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-label text-muted-foreground">
            <SessionStatusBadge status={session.status} />
            <span className="h-3 w-px bg-border" />
            <span>{KIND_LABELS[session.kind]}</span>
            {graded ? (
              <>
                <span className="h-3 w-px bg-border" />
                <span>计入整卷成绩</span>
              </>
            ) : null}
            <span className="ml-auto inline-flex items-center gap-1 tabular-nums">
              <Clock3 className="size-3" /> {fmtDuration(session.elapsedMs)}
            </span>
          </div>

          <div className="mt-2.5">
            {graded ? (
              <div className="text-display font-bold leading-none tabular-nums text-foreground">
                {session.score ?? 0}
                <span className="ml-1.5 text-label font-normal text-muted-foreground">/ {session.maxScore ?? 0} 分</span>
              </div>
            ) : (
              <div className="text-body text-muted-foreground">
                {session.status === 'abandoned' ? '已放弃，不计入成绩' : '专项练习，不计入整卷成绩'}
              </div>
            )}
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-meta text-muted-foreground">
              <span className="tabular-nums">{fmtDateTime(session.completedAt ?? session.startedAt)}</span>
              <span>{FEEDBACK_LABELS[session.feedback]}</span>
              <span>题目{session.questionOrder === 'random' ? '随机' : '原序'}</span>
              <span>选项{session.optionOrder === 'random' ? '随机' : '原序'}</span>
              <span className="tabular-nums">
                {session.durationMinutes ? `限时 ${session.durationMinutes} 分钟` : '不限时'}
              </span>
            </div>
          </div>

          {session.status === 'abandoned' && !revealedAny ? null : (
            <>
              <div className="mt-3.5 grid grid-cols-4 divide-x divide-border border-t border-border pt-3.5 text-center">
                <div>
                  <div className="text-title font-semibold tabular-nums text-success">{session.correctCount}</div>
                  <div className="text-meta text-muted-foreground">答对</div>
                </div>
                <div>
                  <div className="text-title font-semibold tabular-nums text-destructive">{session.wrongCount}</div>
                  <div className="text-meta text-muted-foreground">答错</div>
                </div>
                <div>
                  <div className="text-title font-semibold tabular-nums text-muted-foreground">
                    {session.unansweredCount}
                  </div>
                  <div className="text-meta text-muted-foreground">未答</div>
                </div>
                <div>
                  <div className="text-title font-semibold tabular-nums text-foreground">{session.total}</div>
                  <div className="text-meta text-muted-foreground">总数</div>
                </div>
              </div>
              {revealedAny ? (
                <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-0.5 text-meta tabular-nums text-muted-foreground">
                  <span>理解 {selfCounts.understand}</span>
                  <span>侥幸 {selfCounts.lucky}</span>
                  <span>不会 {selfCounts.dont_know}</span>
                  <span>未标记 {session.total - selfCounts.understand - selfCounts.lucky - selfCounts.dont_know}</span>
                </div>
              ) : null}
            </>
          )}
        </section>

        <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Button
            disabled={session.status === 'abandoned' || (session.wrongCount === 0 && session.unansweredCount === 0)}
            onClick={() => setSetup({ kind: 'mistakes', sourceSessionId: session.id })}
          >
            练本次错题
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              setSetup({
                kind: session.kind === 'custom' ? 'custom' : session.kind === 'full' ? 'full' : 'mistakes',
                questionIds: session.kind === 'custom' ? questions.map((question) => question.questionId) : undefined,
              })
            }
          >
            再练一次
          </Button>
          <Button variant="secondary" onClick={() => setCardOpen(true)}>
            答题卡
          </Button>
          <Button asChild variant="secondary">
            <Link to="/records">全部记录</Link>
          </Button>
        </section>

        {revealedAny ? (
          <section>
            <div className="flex gap-6 overflow-x-auto border-b border-border">
              {(
                [
                  ['all', '全部', counts.all],
                  ['wrong', '答错', counts.wrong],
                  ['unanswered', '未答', counts.unanswered],
                  ['self', '已自评', counts.self],
                ] as [Filter, string, number][]
              ).map(([value, label, count]) => {
                const active = filter === value;
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setFilter(value)}
                    aria-pressed={active}
                    className={cn(
                      'relative -mb-px shrink-0 whitespace-nowrap pb-2.5 text-title transition-colors',
                      active ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {label}
                    <span className="ml-1.5 text-meta tabular-nums">{count}</span>
                    {active ? <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t-sm bg-primary" /> : null}
                  </button>
                );
              })}
            </div>

            {filtered.length === 0 ? (
              <p className="py-8 text-center text-meta text-muted-foreground">暂无题目</p>
            ) : (
              <div className="divide-y divide-border">
                {filtered.map((question) => {
                  const reveal = !!question.reveal;
                  const selfAllowed = reveal && (session.feedback === 'per_question' || session.status === 'completed');
                  return (
                    <article key={question.id} id={`review-q-${question.position}`} className="py-6">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta tabular-nums text-muted-foreground">
                        <span className="text-label font-semibold text-foreground">第 {question.position} 题</span>
                        <span className="h-3 w-px bg-border" />
                        <span>
                          {question.position} / {questions.length}
                        </span>
                        <span className="h-3 w-px bg-border" />
                        <span>本题用时 {fmtDuration(question.answerMs)}</span>
                        <span className="h-3 w-px bg-border" />
                        <span>
                          {question.type === 'single' ? '单选' : '多选'} · {question.score} 分
                        </span>
                        {question.originalNumber !== question.position ? (
                          <>
                            <span className="h-3 w-px bg-border" />
                            <span>原卷 {question.originalNumber}</span>
                          </>
                        ) : null}
                      </div>

                      {reveal && (question.missed?.length || question.extra?.length) ? (
                        <p className="mt-1.5 text-meta text-muted-foreground">
                          {question.missed?.length ? `漏选 ${labelsOf(question, question.missed)}` : ''}
                          {question.missed?.length && question.extra?.length ? ' · ' : ''}
                          {question.extra?.length ? `误选 ${labelsOf(question, question.extra)}` : ''}
                        </p>
                      ) : null}

                      <div className="reading mt-3 text-foreground">{question.stem}</div>
                      {question.imageUrl ? (
                        <img src={question.imageUrl} alt="题目配图" className="mt-2 max-h-64 rounded-lg border border-border object-contain" />
                      ) : null}

                      <div className="mt-3 space-y-1.5">
                        {question.options.map((option) => {
                          const selected = (question.answer ?? []).includes(option.id);
                          const correct = reveal && (question.correctOptionIds ?? []).includes(option.id);
                          const wrongSelected = reveal && selected && !correct;
                          return (
                            <div
                              key={option.id}
                              className={cn(
                                'flex items-start gap-3 rounded-lg border border-border px-3 py-2',
                                correct || (reveal && selected) ? 'bg-muted' : 'bg-card',
                              )}
                            >
                              <span
                                className={cn(
                                  'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums',
                                  correct
                                    ? 'border-success text-success'
                                    : wrongSelected
                                      ? 'border-destructive text-destructive'
                                      : selected
                                        ? 'border-primary text-primary'
                                        : 'border-border text-muted-foreground',
                                )}
                              >
                                {option.label}
                              </span>
                              <span className="reading-sm min-w-0 flex-1">{option.content}</span>
                              {correct ? (
                                <Check className="mt-1 size-4 shrink-0 text-success" strokeWidth={2.2} />
                              ) : null}
                              {wrongSelected ? (
                                <X className="mt-1 size-4 shrink-0 text-destructive" strokeWidth={2.2} />
                              ) : null}
                              {selected && !reveal ? (
                                <span className="mt-1 text-meta text-primary">已选</span>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>

                      {reveal ? <QuestionAnalysis question={question} /> : null}

                      {selfAllowed ? (
                        <div className="mt-4">
                          <SelfAssessment
                            allowed
                            current={question.selfLevel}
                            history={question.selfHistory}
                            busy={selfBusy}
                            onChange={(level) => updateSelf(question, level)}
                          />
                        </div>
                      ) : null}

                      <div className="mt-4 border-t border-border pt-3">
                        <label
                          className="mb-1.5 flex items-center gap-1.5 text-label font-medium text-foreground"
                          htmlFor={`note-${question.id}`}
                        >
                          <PencilLine className="size-3.5 text-muted-foreground" strokeWidth={1.8} />
                          错因笔记
                        </label>
                        <Textarea
                          id={`note-${question.id}`}
                          rows={2}
                          className="rounded-lg"
                          value={notes[question.questionId] ?? ''}
                          onChange={(event) =>
                            setNotes((prev) => ({ ...prev, [question.questionId]: event.target.value }))
                          }
                          placeholder="记录错因，便于二次复习"
                        />
                        <div className="mt-2 flex flex-wrap items-center gap-3">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void saveNote(question.questionId)}
                            loading={savingNote === question.questionId}
                          >
                            保存
                          </Button>
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 text-meta text-muted-foreground transition-colors hover:text-foreground"
                            onClick={() => setHistoryQuestion(question.questionId)}
                          >
                            <History className="size-3.5" /> 历次
                          </button>
                          <Link
                            to={`/admin/questions/${question.questionId}?from=practice`}
                            className="ml-auto inline-flex items-center gap-1 text-meta text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <PencilLine className="size-3.5" /> 编辑解析
                          </Link>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          <p className="text-label text-muted-foreground">本次未产生逐题复盘。</p>
        )}
      </div>

      {setup ? (
        <PracticeSetupModal
          open
          onClose={() => setSetup(null)}
          kind={setup.kind}
          paperId={session.paperId ?? undefined}
          collectionId={session.collectionId ?? undefined}
          sourceSessionId={setup.sourceSessionId}
          questionIds={setup.questionIds}
          paperTitle={session.title}
          questionCount={questions.length}
          maxScore={session.maxScore ?? undefined}
          defaultDuration={session.durationMinutes ?? undefined}
          scopeLabel={setup.kind === 'mistakes' ? '本次练习中的错题' : undefined}
          initialInclude={{ unanswered: session.wrongCount === 0 && session.unansweredCount > 0 }}
        />
      ) : null}

      {historyQuestion !== null ? (
        <QuestionHistoryModal open questionId={historyQuestion} onClose={() => setHistoryQuestion(null)} />
      ) : null}

      <AnswerCard
        open={cardOpen}
        onClose={() => setCardOpen(false)}
        questions={questions}
        currentId={activeQuestionId ?? questions[0]?.id ?? 0}
        reveal
        selfAllAllowed={session.status === 'completed'}
        onJump={(position) => {
          setFilter('all');
          setActiveQuestionId(questions[position - 1]?.id ?? null);
          window.setTimeout(() => {
            document.getElementById(`review-q-${position}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 60);
        }}
        onSelf={updateSelf}
        selfBusy={selfBusy}
        unanswered={session.unansweredCount}
        feedback={session.feedback}
      />
    </PageShell>
  );
}
