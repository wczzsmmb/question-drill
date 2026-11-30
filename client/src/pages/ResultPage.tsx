import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePersisted } from '../hooks/use-persisted';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, History, Star } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { AnswerSheet, AnswerSheetLegend, answerCounts } from '../components/AnswerSheet';
import { buildSheetQuestions, sheetCards } from '../lib/answerSheet';
import { CardFace } from '../components/CardFace';
import { ScoreGauge } from '../components/ScoreGauge';
import { Button } from '../components/ui/button';
import { QuestionAnalysis } from '../components/QuestionAnalysis';
import { MathText } from '../components/MathText';
import { SelfGradeButtons } from '../components/SelfGradeButtons';
import { asOptionAnswer, blankAnswerText, blankCountOf } from '../lib/answerValue';
import { QuestionHistoryModal } from '../components/QuestionHistory';
import { SelfAssessment } from '../components/SelfAssessment';
import { ErrorState, LoadingState } from '../components/ui/states';
import { useToast } from '../context/ToastContext';
import { cn } from '../lib/cn';
import { fmtDateTime, fmtDuration, ordinal, percent } from '../lib/format';
import { KIND_LABELS, SELF_LEVEL_LABELS, type AnswerValue, type FavoriteResult, type PracticeQuestion, type PracticeView, type SelfLevel } from '../types';

/** 复盘：一题一屏，题干 / 四个结论块 / 选项 / 解析 / 我的补充 */
export default function ResultPage() {
  const { id } = useParams();
  const sessionId = Number(id);
  const navigate = useNavigate();
  const { show } = useToast();
  const { data, setData, loading, error, reload } = useAsync<PracticeView>(
    () => api.get(`/practice-sessions/${sessionId}/result?offset=0&limit=33`),
    [sessionId],
  );
  // 复盘看到第几题也记下来：刷新/切回来不会跳回第一题
  const [idx, setIdx] = usePersisted(`kaoyan.result.${sessionId}.idx`, 0);
  const questionRef = useRef<HTMLDivElement | null>(null);
  const [selfBusy, setSelfBusy] = useState(false);
  const [selfGradeBusy, setSelfGradeBusy] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [historyQuestion, setHistoryQuestion] = useState<number | null>(null);
  const [cardShowAnswer, setCardShowAnswer] = useState(true);

  useEffect(() => {
    if (data && data.session.status === 'in_progress') navigate(`/practice/${sessionId}`, { replace: true });
  }, [data, navigate, sessionId]);

  const questions = data?.questions ?? [];
  const entries = data?.index ?? [];
  const currentEntry = entries[idx] ?? null;
  const questionByPosition = new Map(questions.map((question) => [question.position, question]));
  const current: PracticeQuestion | null =
    currentEntry && currentEntry.kind === 'question' ? questionByPosition.get(currentEntry.position) ?? null : null;
  const currentCard =
    currentEntry && currentEntry.kind === 'card'
      ? (data?.cards ?? []).find((card) => card.position === currentEntry.position) ?? null
      : null;
  const total = data?.total ?? questions.length;
  const pendingPageRef = useRef(new Map<number, Promise<void>>());

  /** 复盘也渐进加载：一次 33 题，翻到这一批最后几道时再拉下一批 */
  const loadPage = useCallback(
    (offset: number) => {
      const existing = pendingPageRef.current.get(offset);
      if (existing) return existing;
      const task = (async () => {
        try {
          const page = await api.get<PracticeView>(`/practice-sessions/${sessionId}/result?offset=${offset}&limit=33`);
          setData((prev) => {
            if (!prev) return page;
            const merged = new Map(prev.questions.map((question) => [question.id, question]));
            page.questions.forEach((question) => merged.set(question.id, question));
            // 卡片和题号索引同样要合并：后一页只带自己那一窗的卡，直接覆盖会让前面翻到的卡消失
            const mergedCards = new Map((prev.cards ?? []).map((card) => [card.position, card]));
            (page.cards ?? []).forEach((card) => mergedCards.set(card.position, card));
            const mergedIndex = new Map((prev.index ?? []).map((item) => [item.position, item]));
            (page.index ?? []).forEach((item) => mergedIndex.set(item.position, item));
            return {
              ...page,
              questions: [...merged.values()].sort((a, b) => a.position - b.position),
              cards: [...mergedCards.values()].sort((a, b) => a.position - b.position),
              index: [...mergedIndex.values()].sort((a, b) => a.position - b.position),
            };
          });
        } catch (err) {
          show((err as Error).message, 'error');
        } finally {
          pendingPageRef.current.delete(offset);
        }
      })();
      pendingPageRef.current.set(offset, task);
      return task;
    },
    [sessionId, setData, show],
  );

  useEffect(() => {
    if (!data) return;
    const loaded = data.questions.length;
    const all = data.total ?? loaded;
    if (loaded >= all) return;
    if (idx < loaded - 5) return;
    void loadPage(loaded);
  }, [idx, data, loadPage]);

  function jumpTo(position: number) {
    const target = Math.min(Math.max(1, position), Math.max(total, 1));
    const index = target - 1;
    if (data && index >= data.questions.length) {
      const size = data.window?.limit || 33;
      void loadPage(Math.floor(index / size) * size);
    }
    setIdx(index);
    window.requestAnimationFrame(() => {
      questionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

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
      show(level ? `已标记为「${SELF_LEVEL_LABELS[level]}」` : '已清除标记', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setSelfBusy(false);
    }
  }

  /** 填空自评：整卷提交后在这里补判对错，不新增作答历史 */
  async function gradeBlank(question: PracticeQuestion, result: 'correct' | 'wrong') {
    if (selfGradeBusy) return;
    setSelfGradeBusy(true);
    try {
      const response = await api.post<{
        view?: PracticeView;
        result?: 'correct' | 'wrong';
        needsSelfGrade?: boolean;
      }>(`/practice-sessions/${sessionId}/questions/${question.id}/self-grade`, { result });
      const graded = response?.result ?? result;
      if (response?.view) {
        setData(response.view);
      } else if (data) {
        setData({
          ...data,
          questions: data.questions.map((item) =>
            item.id === question.id
              ? {
                  ...item,
                  result: graded,
                  needsSelfGrade: response?.needsSelfGrade ?? false,
                  awardedScore: graded === 'correct' ? item.score : 0,
                }
              : item,
          ),
        });
      }
      show(graded === 'correct' ? '已记为「我写对了」' : '已记为「我写错了」', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setSelfGradeBusy(false);
    }
  }

  async function toggleFavorite(question: PracticeQuestion) {
    if (favoriteBusy) return;
    const next = !question.favorite;
    const patch = (value: boolean, ids: Set<number>) => {
      if (!data) return;
      setData({
        ...data,
        questions: data.questions.map((item) => (ids.has(item.questionId) ? { ...item, favorite: value } : item)),
      });
    };
    const seed = new Set([question.questionId]);
    setFavoriteBusy(true);
    patch(next, seed);
    try {
      const result = await api.put<FavoriteResult>(`/questions/${question.questionId}/favorite`, { favorite: next });
      patch(result.favorite, new Set(result.questions));
    } catch (err) {
      patch(!next, seed);
      show((err as Error).message, 'error');
    } finally {
      setFavoriteBusy(false);
    }
  }

  if (loading) {
    return (
      <PageShell>
        <div className="app-card">
          <LoadingState lines={8} />
        </div>
      </PageShell>
    );
  }
  if (error) {
    return (
      <PageShell>
        <div className="app-card">
          <ErrorState error={error} onRetry={reload} />
        </div>
      </PageShell>
    );
  }
  if (!data || (!current && !currentCard)) return null;

  const session = data.session;

  // 复盘翻到知识点卡：页头 / 评分 / 答题卡 / 底栏都与题目页完全一致，只把中间内容块换成卡面
  if (currentCard) {
    const cardGraded = session.isGraded && session.status === 'completed';
    const cardCounts = answerCounts(questions, questions.some((question) => question.reveal));
    const cardAnswered = session.correctCount + session.wrongCount;
    const cardAccuracy = cardAnswered > 0 ? percent(session.correctCount, cardAnswered) : '—';
    const cardSheetQuestions = buildSheetQuestions(questions, data.index);
    const cardLast = currentCard.position >= total;
    const cardFirst = currentCard.position <= 1;
    return (
      <PageShell>
        <header className="app-card mb-2.5 flex items-center gap-2">
          <Link
            to="/records"
            aria-label="返回记录"
            className="-ml-1 inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground active:scale-95"
          >
            <ChevronLeft className="size-5" strokeWidth={1.8} />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-title font-semibold tracking-tight text-foreground">{session.title}</h1>
            <p className="truncate text-meta tabular-nums text-muted-foreground">
              {ordinal(session.sequenceNumber)} · {session.total} 题 · {fmtDateTime(session.completedAt ?? session.startedAt)}
            </p>
          </div>
          <span className="shrink-0 text-label font-semibold tabular-nums text-foreground">
            {cardGraded ? `${session.score ?? 0}/${session.maxScore ?? 0}` : fmtDuration(session.elapsedMs)}
          </span>
        </header>

        <div className="space-y-2.5">
          <section className="app-card">
            <ScoreGauge
              value={cardGraded ? session.score ?? 0 : cardCounts.correct}
              max={cardGraded ? Math.max(session.maxScore ?? 0, 1) : total}
              caption={cardGraded ? `已答 ${cardAnswered} / ${session.total} 题` : `共 ${total} 题`}
              className="mt-1"
            />
            <div className="mt-2.5 grid grid-cols-4 gap-2">
              <StatPill label="答对" value={session.correctCount} tone="success" />
              <StatPill label="答错" value={session.wrongCount} tone="destructive" />
              <StatPill label="正确率" value={cardAccuracy} />
              <StatPill label="时长" value={fmtDuration(session.elapsedMs)} />
            </div>
          </section>

          <section className="app-card">
            <h2 className="mb-2 text-label font-semibold text-foreground">答题卡</h2>
            <AnswerSheet
              questions={cardSheetQuestions}
              cards={sheetCards(data.index)}
              currentPosition={currentCard.position}
              currentId={0}
              reveal={questions.some((question) => question.reveal)}
              onJump={jumpTo}
            />
            <AnswerSheetLegend reveal={questions.some((question) => question.reveal)} />
          </section>

          <section className="app-card" ref={questionRef}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta tabular-nums text-muted-foreground">
              <span className="text-label font-semibold text-foreground">第 {currentCard.position} 题</span>
              <span className="text-border">｜</span>
              <span>
                {currentCard.type === 'cloze' ? '填空卡' : currentCard.type === 'qa' ? '问答卡' : '知识点卡'} · 不判分
              </span>
            </div>
            <CardFace
              card={currentCard}
              revealed={cardShowAnswer}
              flippable
              onToggle={() => setCardShowAnswer((value) => !value)}
              className="mt-2.5 h-[56vh] min-h-[320px]"
              footer={
                <span className="truncate text-meta text-muted-foreground">
                  {currentCard.kpNames.length > 0 ? currentCard.kpNames.join('、') : '点卡片翻面'}
                </span>
              }
            />
          </section>

          <div className="h-20 sm:h-24" aria-hidden />
        </div>

        <div className="fixed bottom-0 left-0 right-[var(--removed-body-scroll-bar-size,0px)] z-30 mx-auto w-full max-w-phone bg-background px-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:px-0 sm:pb-3">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-gradient-to-t from-background to-transparent"
          />
          <div className="app-card flex items-stretch gap-2 p-2">
            <button
              type="button"
              disabled={cardFirst}
              onClick={() => jumpTo(currentCard.position - 1)}
              className="flex h-11 flex-1 items-center justify-center rounded-lg border border-border text-label font-medium text-foreground transition-[transform,color,background-color] duration-150 hover:bg-muted/60 active:scale-[0.98] disabled:cursor-default disabled:text-muted-foreground/40"
            >
              上一题
            </button>
            <button
              type="button"
              disabled={cardLast}
              onClick={() => jumpTo(currentCard.position + 1)}
              className="flex h-11 flex-[1.6] items-center justify-center rounded-lg bg-foreground text-body font-semibold text-background transition-[transform,opacity] duration-150 hover:opacity-90 active:scale-[0.98] disabled:cursor-default disabled:opacity-40"
            >
              {cardLast ? '已到最后一题' : '下一题'}
            </button>
          </div>
        </div>
      </PageShell>
    );
  }
  if (!current) return null;
  const labelsOf = (ids: number[] | undefined) =>
    (ids ?? [])
      .map((id_) => current.options.find((option) => option.id === id_)?.label ?? '?')
      .sort()
      .join('、') || '—';
  const blankCount = blankCountOf(current);
  const isBlank = blankCount > 0;
  const describeAnswer = (value: AnswerValue | undefined) =>
    isBlank ? blankAnswerText(value) : labelsOf(asOptionAnswer(value));
  const referenceList = (current.referenceAnswer ?? []).map((item) => String(item));
  /** 填空题已提交但还没自评对错（needsSelfGrade 为 false 后按钮消失） */
  const selfGradePending = isBlank && !!current.submitted && current.needsSelfGrade === true;
  const selfAllowed = !!current.reveal;
  const anyReveal = questions.some((question) => question.reveal);
  const graded = session.isGraded && session.status === 'completed';
  const counts = answerCounts(questions, anyReveal);
  const answeredTotal = session.correctCount + session.wrongCount;
  const accuracy = answeredTotal > 0 ? percent(session.correctCount, answeredTotal) : '—';
  const sheetQuestions = buildSheetQuestions(questions, data.index);
  const last = current.position >= total;
  const first = current.position <= 1;

  return (
    <PageShell>
      <header className="app-card mb-2.5 flex items-center gap-2">
        <Link
          to="/records"
          aria-label="返回记录"
          className="-ml-1 inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground active:scale-95"
        >
          <ChevronLeft className="size-5" strokeWidth={1.8} />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-title font-semibold tracking-tight text-foreground">{session.title}</h1>
          <p className="truncate text-meta tabular-nums text-muted-foreground">
            {ordinal(session.sequenceNumber)} · {session.total} 题 · {fmtDateTime(session.completedAt ?? session.startedAt)}
          </p>
        </div>
        <span className="shrink-0 text-label font-semibold tabular-nums text-foreground">
          {session.isGraded && session.status === 'completed'
            ? `${session.score ?? 0}/${session.maxScore ?? 0}`
            : fmtDuration(session.elapsedMs)}
        </span>
      </header>

      <div className="space-y-2.5">
        <section className="app-card">
          <ScoreGauge
            value={graded ? session.score ?? 0 : counts.correct}
            max={graded ? Math.max(session.maxScore ?? 0, 1) : total}
            caption={graded ? `已答 ${answeredTotal} / ${session.total} 题` : `共 ${total} 题`}
            className="mt-1"
          />

          <div className="mt-2.5 grid grid-cols-4 gap-2">
            <StatPill label="答对" value={session.correctCount} tone="success" />
            <StatPill label="答错" value={session.wrongCount} tone="destructive" />
            <StatPill label="正确率" value={accuracy} />
            <StatPill label="时长" value={fmtDuration(session.elapsedMs)} />
          </div>
        </section>

        <section className="app-card">
          <h2 className="mb-2 text-label font-semibold text-foreground">答题卡</h2>
          <AnswerSheet
            questions={sheetQuestions}
            cards={sheetCards(data.index)}
            currentPosition={current?.position}
            currentId={current?.id ?? 0}
            reveal={anyReveal}
            onJump={jumpTo}
          />
          <AnswerSheetLegend reveal={anyReveal} />
        </section>

        <section className="app-card" ref={questionRef}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta tabular-nums text-muted-foreground">
            <span className="text-label font-semibold text-foreground">第 {current.position} 题</span>
            <span className="text-border">｜</span>
            <span>
              {isBlank ? '填空题' : current.type === 'single' ? '单选题' : '多选题'} · {current.score} 分
            </span>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => void toggleFavorite(current)}
                disabled={favoriteBusy}
                aria-label={current.favorite ? '取消收藏' : '收藏这道题'}
                aria-pressed={current.favorite}
                title={current.favorite ? '取消收藏' : '收藏这道题'}
                className="inline-flex items-center transition-colors hover:text-foreground disabled:opacity-50"
              >
                <Star
                  className={cn('size-3.5', current.favorite ? 'fill-current text-foreground' : '')}
                  strokeWidth={1.8}
                />
              </button>
              <span className="text-border">｜</span>
              <button
                type="button"
                onClick={() => setHistoryQuestion(current.questionId)}
                className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
              >
                <History className="size-3.5" strokeWidth={1.8} /> 历史
              </button>
            </div>
          </div>

          <div className="reading-question mt-2.5 text-foreground">
            <MathText text={current.stem} />
          </div>

          {current.imageUrl ? (
            <img
              src={current.imageUrl}
              alt="题目配图"
              className="mt-3 max-h-72 w-full rounded-lg border border-border bg-background object-contain"
            />
          ) : null}

          {!isBlank && current.options.length > 0 ? (
            <div className="mt-3 space-y-2">
              {current.options.map((option) => {
                const selected = asOptionAnswer(current.answer).includes(option.id);
                const correct = !!current.reveal && (current.correctOptionIds ?? []).includes(option.id);
                const wrongSelected = !!current.reveal && selected && !correct;
                return (
                  <div
                    key={option.id}
                    className={cn(
                      'flex items-center gap-3 rounded-lg border px-3.5 py-2.5',
                      correct
                        ? 'border-success/45 bg-success-soft'
                        : wrongSelected
                          ? 'border-destructive/45 bg-destructive-soft'
                          : 'border-border bg-card',
                    )}
                  >
                    <span
                      className={cn(
                        'flex size-7 shrink-0 items-center justify-center rounded-full border text-label font-semibold',
                        correct
                          ? 'border-success bg-success text-success-foreground'
                          : wrongSelected
                            ? 'border-destructive bg-destructive text-destructive-foreground'
                            : selected
                              ? 'border-foreground text-foreground'
                              : 'border-border text-muted-foreground',
                      )}
                    >
                      {option.label}
                    </span>
                    <span className="reading-option min-w-0 flex-1 text-foreground">
                      <MathText text={option.content} />
                    </span>
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>

        <section className="app-card">
          <div className="grid grid-cols-3 gap-2">
            <InfoBlock
              label="正确答案"
              value={
                current.reveal ? (
                  isBlank ? (
                    referenceList.some((item) => item.trim() !== '') ? (
                      <span className="inline-flex flex-wrap items-baseline justify-center gap-x-2 gap-y-0.5">
                        {referenceList.map((item, index) => (
                          <span key={index} className="inline-flex items-baseline gap-1">
                            {referenceList.length > 1 ? (
                              <span className="text-meta text-muted-foreground">{index + 1}.</span>
                            ) : null}
                            <MathText text={item || '（空）'} />
                          </span>
                        ))}
                      </span>
                    ) : (
                      '—'
                    )
                  ) : (
                    labelsOf(current.correctOptionIds)
                  )
                ) : (
                  '—'
                )
              }
              tone="correct"
            />
            <InfoBlock label="我的答案" value={describeAnswer(current.answer)} />
            <InfoBlock label="作答时间" value={fmtDuration(current.answerMs ?? 0)} />
          </div>
          {isBlank && selfGradePending ? (
            <div className="mt-3 rounded-lg border border-border bg-muted/40 px-3 py-2">
              <div className="text-meta text-muted-foreground">对照参考答案，这道题你算写对了吗？</div>
              <SelfGradeButtons busy={selfGradeBusy} onGrade={(result) => void gradeBlank(current, result)} />
            </div>
          ) : null}
          {selfAllowed ? (
            <div className="mt-3">
              <SelfAssessment
                allowed
                current={current.selfLevel}
                busy={selfBusy}
                onChange={(level) => updateSelf(current, level)}
              />
            </div>
          ) : null}
          <QuestionAnalysis question={current} />
        </section>

        {current.mistakeNote?.trim() ? (
          <section className="app-card">
            <span className="text-label font-medium text-foreground">我的补充</span>
            <p className="reading-sm mt-1.5 whitespace-pre-wrap text-foreground/90">{current.mistakeNote}</p>
          </section>
        ) : null}

        <div className="h-20 sm:h-24" aria-hidden />
      </div>

      <div className="fixed bottom-0 left-0 right-[var(--removed-body-scroll-bar-size,0px)] z-30 mx-auto w-full max-w-phone bg-background px-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:px-0 sm:pb-3">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-gradient-to-t from-background to-transparent"
        />
        <div className="app-card flex items-stretch gap-2 p-2">
          <button
            type="button"
            disabled={first}
            onClick={() => jumpTo(current.position - 1)}
            className="flex h-11 flex-1 items-center justify-center rounded-lg border border-border text-label font-medium text-foreground transition-[transform,color,background-color] duration-150 hover:bg-muted/60 active:scale-[0.98] disabled:cursor-default disabled:text-muted-foreground/40"
          >
            上一题
          </button>
          <button
            type="button"
            disabled={last}
            onClick={() => jumpTo(current.position + 1)}
            className="flex h-11 flex-[1.6] items-center justify-center rounded-lg bg-foreground text-body font-semibold text-background transition-[transform,opacity] duration-150 hover:opacity-90 active:scale-[0.98] disabled:cursor-default disabled:opacity-40"
          >
            {last ? '已到最后一题' : '下一题'}
          </button>
        </div>
      </div>

      {historyQuestion !== null ? (
        <QuestionHistoryModal open questionId={historyQuestion} onClose={() => setHistoryQuestion(null)} />
      ) : null}
    </PageShell>
  );
}

function InfoBlock({ label, value, tone }: { label: string; value: ReactNode; tone?: 'correct' | 'wrong' }) {
  return (
    <div className="rounded-lg border border-border bg-muted/40 px-2 py-2 text-center">
      <div className="text-meta text-muted-foreground">{label}</div>
      <div
        className={cn(
          'mt-0.5 text-label font-medium tabular-nums',
          tone === 'correct' ? 'text-success' : tone === 'wrong' ? 'text-destructive' : 'text-foreground',
        )}
      >
        {value}
      </div>
    </div>
  );
}

function StatPill({ label, value, tone }: { label: string; value: number | string; tone?: 'success' | 'destructive' }) {
  return (
    <div className="rounded-lg border border-border bg-muted/40 px-2 py-2 text-center">
      <div
        className={cn(
          'text-title font-semibold leading-none tabular-nums',
          tone === 'success' ? 'text-success' : tone === 'destructive' ? 'text-destructive' : 'text-foreground',
        )}
      >
        {value}
      </div>
      <div className="mt-1 text-meta text-muted-foreground">{label}</div>
    </div>
  );
}
