import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Check, ChevronLeft, ChevronUp, Clock3, LockKeyhole, MoreVertical, Pause, Play, RotateCw, Settings2, Flag, LogOut, X } from 'lucide-react';
import { api, ApiError } from '../api/client';
import { useAsync } from '../api/hooks';
import { AnswerCard } from '../components/AnswerCard';
import { FontSizeControl } from '../components/Layout';
import { QuestionAnalysis } from '../components/QuestionAnalysis';
import { SelfAssessment } from '../components/SelfAssessment';
import { Button } from '../components/ui/button';
import { ConfirmDialog, Modal } from '../components/ui/responsive-dialog';
import { ErrorState, LoadingState } from '../components/ui/states';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { Progress } from '../components/ui/progress';
import { useSettings } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import { arraysEqual, beaconPost } from '../lib/net';
import { clearSessionPending, pendingDrafts, queueDraft, removePending } from '../lib/pending';
import { cn } from '../lib/cn';
import { SELF_LEVEL_LABELS, type PracticeQuestion, type PracticeView, type SelfLevel, type TimerState } from '../types';
import { fmtDuration } from '../lib/format';

type DraftStatus = 'editing' | 'saving' | 'saved' | 'queued' | 'conflict';
type ConfirmKind = 'submit_paper' | 'complete' | 'abandon';

interface DraftConflict {
  localAnswer: number[];
  serverAnswer: number[];
  serverVersion: number;
}

interface LocalTimer {
  elapsedMs: number;
  running: boolean;
  syncedAt: number;
}

function stopTimer(prev: LocalTimer | null): LocalTimer | null {
  if (!prev) return prev;
  return {
    elapsedMs: prev.elapsedMs + (prev.running ? Math.max(0, Date.now() - prev.syncedAt) : 0),
    running: false,
    syncedAt: Date.now(),
  };
}

export default function PracticePage() {
  const { id } = useParams();
  const sessionId = Number(id);
  const navigate = useNavigate();
  const { show } = useToast();
  const { settings } = useSettings();
  const { data, setData, loading, error, reload } = useAsync<PracticeView>(
    () => api.get(`/practice-sessions/${sessionId}`),
    [sessionId],
  );

  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number[]>>({});
  const [statuses, setStatuses] = useState<Record<number, DraftStatus>>({});
  const [conflicts, setConflicts] = useState<Record<number, DraftConflict>>({});
  const [timer, setTimer] = useState<LocalTimer | null>(null);
  const [clock, setClock] = useState(Date.now());
  const [cardOpen, setCardOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: ConfirmKind; unanswered: number } | null>(null);
  const [busy, setBusy] = useState<'question' | 'paper' | 'complete' | 'abandon' | null>(null);
  const [selfBusy, setSelfBusy] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [initialized, setInitialized] = useState(false);

  const dataRef = useRef<PracticeView | null>(null);
  const answersRef = useRef<Record<number, number[]>>({});
  const versionsRef = useRef<Record<number, number>>({});
  const serverDraftsRef = useRef<Record<number, number[]>>({});
  const timerRef = useRef<LocalTimer | null>(null);
  const currentQuestionRef = useRef<PracticeQuestion | null>(null);
  const enterRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{ qid: number; answer: number[] } | null>(null);
  const initRef = useRef<number | null>(null);
  const saveNowRef = useRef<(qid: number, answer: number[], expected?: number) => Promise<boolean>>(async () => false);
  const closingRef = useRef(false);

  dataRef.current = data;
  timerRef.current = timer;

  const questions = data?.questions ?? [];
  const current = questions[Math.min(idx, Math.max(0, questions.length - 1))] ?? null;
  currentQuestionRef.current = current;

  const syncTimer = useCallback((state: TimerState) => {
    const next = { elapsedMs: state.elapsedMs, running: state.running, syncedAt: Date.now() };
    timerRef.current = next;
    setTimer(next);
    setClock(Date.now());
  }, []);

  const applyView = useCallback(
    (view: PracticeView) => {
      dataRef.current = view;
      view.questions.forEach((q) => {
        if (q.submitted) {
          answersRef.current[q.id] = q.answer ?? [];
          versionsRef.current[q.id] = q.draftVersion;
          serverDraftsRef.current[q.id] = q.draft ?? [];
        }
      });
      setData(view);
      setAnswers({ ...answersRef.current });
      syncTimer(view.timer);
    },
    [setData, syncTimer],
  );

  const setQuestionStatus = useCallback((qid: number, status: DraftStatus) => {
    setStatuses((prev) => ({ ...prev, [qid]: status }));
  }, []);

  const saveDraftNow = useCallback(
    async (qid: number, answer: number[], expectedOverride?: number): Promise<boolean> => {
      const view = dataRef.current;
      if (!view) return false;
      const q = view.questions.find((item) => item.id === qid);
      if (!q || q.submitted || view.session.status !== 'in_progress') return true;
      setQuestionStatus(qid, 'saving');
      try {
        const result = await api.patch<{ draftVersion: number; draft: number[] }>(
          `/practice-sessions/${sessionId}/draft`,
          {
            sessionQuestionId: qid,
            answer,
            expectedDraftVersion: expectedOverride ?? versionsRef.current[qid] ?? q.draftVersion,
          },
        );
        versionsRef.current[qid] = result.draftVersion;
        serverDraftsRef.current[qid] = result.draft;
        removePending(`${sessionId}:${qid}`);
        setQuestionStatus(qid, 'saved');
        return true;
      } catch (err) {
        const apiError = err as ApiError;
        if (apiError.code === 'conflict' && apiError.details) {
          const details = apiError.details as { draft: number[]; draftVersion: number };
          setConflicts((prev) => ({
            ...prev,
            [qid]: { localAnswer: answer, serverAnswer: details.draft, serverVersion: details.draftVersion },
          }));
          setQuestionStatus(qid, 'conflict');
        } else {
          queueDraft({
            sessionId,
            sessionQuestionId: qid,
            answer,
            expectedDraftVersion: versionsRef.current[qid] ?? q.draftVersion,
            position: q.position,
          });
          setQuestionStatus(qid, 'queued');
        }
        return false;
      }
    },
    [sessionId, setQuestionStatus],
  );
  saveNowRef.current = saveDraftNow;

  const cancelScheduledSave = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingSaveRef.current = null;
  }, []);

  const flushScheduledSave = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (pending) void saveDraftNow(pending.qid, pending.answer);
  }, [saveDraftNow]);

  const scheduleSave = useCallback(
    (qid: number, answer: number[]) => {
      pendingSaveRef.current = { qid, answer };
      setQuestionStatus(qid, 'editing');
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        const pending = pendingSaveRef.current;
        pendingSaveRef.current = null;
        saveTimerRef.current = null;
        if (pending) void saveDraftNow(pending.qid, pending.answer);
      }, 650);
    },
    [saveDraftNow, setQuestionStatus],
  );

  useEffect(() => {
    if (!timer?.running) return;
    const interval = window.setInterval(() => setClock(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [timer?.running]);

  // 初始化本次练习的本地状态
  useEffect(() => {
    if (!data || initRef.current === data.session.id) return;
    initRef.current = data.session.id;
    const nextAnswers: Record<number, number[]> = {};
    const nextVersions: Record<number, number> = {};
    const nextServer: Record<number, number[]> = {};
    for (const q of data.questions) {
      nextAnswers[q.id] = q.submitted ? q.answer ?? [] : q.draft ?? [];
      nextVersions[q.id] = q.draftVersion;
      nextServer[q.id] = q.draft ?? [];
    }
    answersRef.current = nextAnswers;
    versionsRef.current = nextVersions;
    serverDraftsRef.current = nextServer;
    setAnswers(nextAnswers);
    setIdx(Math.min(Math.max(data.session.lastPosition, 1), Math.max(data.questions.length, 1)) - 1);
    syncTimer(data.timer);
    setInitialized(true);

    const existing = pendingDrafts(sessionId);
    for (const pending of existing) {
      const q = data.questions.find((item) => item.id === pending.sessionQuestionId);
      if (!q || q.submitted) {
        removePending(`${sessionId}:${pending.sessionQuestionId}`);
        continue;
      }
      if (arraysEqual(pending.answer, q.draft ?? [])) {
        removePending(`${sessionId}:${pending.sessionQuestionId}`);
        continue;
      }
      if (pending.expectedDraftVersion === q.draftVersion) {
        answersRef.current[q.id] = pending.answer;
        setAnswers({ ...answersRef.current });
        void saveNowRef.current(q.id, pending.answer);
      } else {
        setConflicts((prev) => ({
          ...prev,
          [q.id]: { localAnswer: pending.answer, serverAnswer: q.draft ?? [], serverVersion: q.draftVersion },
        }));
        setQuestionStatus(q.id, 'conflict');
      }
    }
  }, [data, sessionId, setQuestionStatus, syncTimer]);

  // 网络恢复后同步本机暂存草稿；版本不一致时不覆盖，交给用户处理冲突
  useEffect(() => {
    if (!initialized) return;
    let cancelled = false;
    async function flushPending() {
      if (!navigator.onLine || !dataRef.current) return;
      const items = pendingDrafts(sessionId);
      if (items.length === 0) return;
      let synced = 0;
      let conflicted = false;
      for (const pending of items) {
        if (cancelled) return;
        const q = dataRef.current.questions.find((item) => item.id === pending.sessionQuestionId);
        if (!q || q.submitted) {
          removePending(`${sessionId}:${pending.sessionQuestionId}`);
          continue;
        }
        if (arraysEqual(pending.answer, serverDraftsRef.current[q.id] ?? [])) {
          removePending(`${sessionId}:${pending.sessionQuestionId}`);
          continue;
        }
        if (pending.expectedDraftVersion === versionsRef.current[q.id]) {
          answersRef.current[q.id] = pending.answer;
          setAnswers({ ...answersRef.current });
          const ok = await saveNowRef.current(q.id, pending.answer);
          if (ok) synced += 1;
        } else {
          conflicted = true;
          setConflicts((prev) => ({
            ...prev,
            [q.id]: {
              localAnswer: pending.answer,
              serverAnswer: serverDraftsRef.current[q.id] ?? [],
              serverVersion: versionsRef.current[q.id] ?? q.draftVersion,
            },
          }));
          setQuestionStatus(q.id, 'conflict');
          removePending(`${sessionId}:${pending.sessionQuestionId}`);
        }
      }
      if (synced > 0) show('网络已恢复，本机暂存草稿已同步', 'success');
      else if (conflicted) show('本机草稿与服务器版本不一致，请到对应题目处理冲突', 'error');
    }
    const timeout = window.setTimeout(() => void flushPending(), 900);
    window.addEventListener('online', flushPending);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      window.removeEventListener('online', flushPending);
    };
  }, [initialized, sessionId, setQuestionStatus, show]);

  useEffect(() => {
    if (!data) return;
    if (data.session.status === 'abandoned' || (data.session.status === 'completed' && data.questions.length > 0)) {
      navigate(`/records/${sessionId}`, { replace: true });
    }
  }, [data, navigate, sessionId]);

  // 心跳：按时间戳在服务端累计有效时间，断线不会把整段算入
  useEffect(() => {
    if (!data || data.session.status !== 'in_progress') return;
    const interval = window.setInterval(() => {
      if (document.hidden || closingRef.current || !timerRef.current?.running) return;
      api
        .post<{ timer: TimerState }>(`/practice-sessions/${sessionId}/heartbeat`, {
          questionId: currentQuestionRef.current?.questionId ?? null,
        })
        .then((result) => syncTimer(result.timer))
        .catch(() => undefined);
    }, 15000);
    return () => window.clearInterval(interval);
  }, [data?.session.id, data?.session.status, sessionId, syncTimer]);

  // 进入 / 离开题目，记录访问日志
  useEffect(() => {
    if (!data || data.session.status !== 'in_progress' || !current) return;
    const qid = current.questionId;
    if (enterRef.current === qid) return;
    const previous = enterRef.current;
    if (previous) {
      api.post(`/practice-sessions/${sessionId}/leave`, { questionId: previous }).catch(() => undefined);
    }
    enterRef.current = qid;
    api.post(`/practice-sessions/${sessionId}/enter`, { questionId: qid }).catch(() => undefined);
  }, [current?.questionId, data?.session.status, sessionId]);

  useEffect(() => {
    return () => {
      if (enterRef.current) {
        beaconPost(`/practice-sessions/${sessionId}/leave`, { questionId: enterRef.current });
      }
    };
  }, [sessionId]);

  // 保存最后停留位置
  useEffect(() => {
    if (!initialized) return;
    const timeout = window.setTimeout(() => {
      api.patch(`/practice-sessions/${sessionId}/position`, { position: idx + 1 }).catch(() => undefined);
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [idx, initialized, sessionId]);

  const pauseLocally = useCallback(() => {
    setTimer((prev) => {
      const next = stopTimer(prev);
      timerRef.current = next;
      return next;
    });
  }, []);

  const pause = useCallback(() => {
    if (closingRef.current || !timerRef.current?.running) return;
    pauseLocally();
    api
      .post<{ timer: TimerState }>(`/practice-sessions/${sessionId}/pause`, {
        questionId: currentQuestionRef.current?.questionId ?? null,
      })
      .then((result) => syncTimer(result.timer))
      .catch(() => show('暂停状态暂未同步，服务器会在超时后自动暂停', 'error'));
  }, [pauseLocally, sessionId, show, syncTimer]);

  // 页面隐藏 / 锁屏时暂停，返回后由用户主动继续
  useEffect(() => {
    function onHidden() {
      if (closingRef.current || !document.hidden || !settings.autoPauseOnHidden) return;
      if (dataRef.current?.session.status !== 'in_progress' || !timerRef.current?.running) return;
      pauseLocally();
      beaconPost(`/practice-sessions/${sessionId}/pause`, {
        questionId: currentQuestionRef.current?.questionId ?? null,
      });
    }
    function onUnload() {
      if (closingRef.current) return;
      if (timerRef.current?.running) {
        beaconPost(`/practice-sessions/${sessionId}/pause`, {
          questionId: currentQuestionRef.current?.questionId ?? null,
        });
      }
    }
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [pauseLocally, sessionId, settings.autoPauseOnHidden]);

  const resume = useCallback(async () => {
    setResuming(true);
    try {
      const result = await api.post<{ timer: TimerState }>(`/practice-sessions/${sessionId}/resume`, {
        questionId: currentQuestionRef.current?.questionId ?? null,
      });
      syncTimer(result.timer);
      enterRef.current = null;
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setResuming(false);
    }
  }, [sessionId, show, syncTimer]);

  const goTo = useCallback(
    (position: number) => {
      if (!data) return;
      const target = Math.min(Math.max(1, position), data.questions.length) - 1;
      flushScheduledSave();
      setIdx(target);
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [data, flushScheduledSave],
  );

  const selectOption = (optionId: number) => {
    if (!data || !current) return;
    if (data.session.status !== 'in_progress' || current.submitted) return;
    const previous = answersRef.current[current.id] ?? [];
    let next: number[];
    if (current.type === 'single') {
      next = [optionId];
    } else {
      next = previous.includes(optionId) ? previous.filter((v) => v !== optionId) : [...previous, optionId];
    }
    answersRef.current = { ...answersRef.current, [current.id]: next };
    setAnswers({ ...answersRef.current });
    queueDraft({
      sessionId,
      sessionQuestionId: current.id,
      answer: next,
      expectedDraftVersion: versionsRef.current[current.id] ?? current.draftVersion,
      position: current.position,
    });
    scheduleSave(current.id, next);
  };

  const unansweredCount = useMemo(() => {
    if (!data) return 0;
    if (data.session.feedback === 'whole_paper') {
      return data.questions.filter((q) => (answers[q.id] ?? []).length === 0).length;
    }
    return data.questions.filter((q) => !q.submitted).length;
  }, [data, answers]);

  const allSubmitted = data ? data.questions.every((q) => q.submitted) : false;

  async function flushAllDrafts() {
    if (!dataRef.current) return;
    cancelScheduledSave();
    for (const q of dataRef.current.questions) {
      if (q.submitted) continue;
      const answer = answersRef.current[q.id] ?? [];
      const serverDraft = serverDraftsRef.current[q.id] ?? [];
      if (arraysEqual(answer, serverDraft)) continue;
      const ok = await saveDraftNow(q.id, answer);
      if (!ok) {
        throw new Error('草稿尚未同步成功，请处理冲突或检查网络后再提交试卷');
      }
    }
  }

  async function submitCurrentQuestion() {
    if (!current) return;
    const answer = answersRef.current[current.id] ?? [];
    if (answer.length === 0) return;
    setBusy('question');
    try {
      const result = await api.post<{ view: PracticeView; alreadySubmitted: boolean }>(
        `/practice-sessions/${sessionId}/questions/${current.id}/submit`,
        { answer },
      );
      applyView(result.view);
      setQuestionStatus(current.id, 'saved');
      removePending(`${sessionId}:${current.id}`);
      show(result.alreadySubmitted ? '本题此前已提交' : '本题已提交，答案已锁定', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function doSubmitPaper(confirmUnanswered: boolean) {
    closingRef.current = true;
    setBusy('paper');
    try {
      await flushAllDrafts();
      const result = await api.post<{ view: PracticeView }>(`/practice-sessions/${sessionId}/submit-paper`, {
        confirmUnanswered,
      });
      applyView(result.view);
      clearSessionPending(sessionId);
      setConfirm(null);
      show('试卷已提交，答案已锁定', 'success');
      navigate(`/records/${sessionId}`, { replace: true });
    } catch (err) {
      const apiError = err as ApiError;
      if (apiError.code === 'unanswered_questions') {
        const details = apiError.details as { unansweredPositions?: number[] } | undefined;
        setConfirm({ kind: 'submit_paper', unanswered: details?.unansweredPositions?.length ?? unansweredCount });
      } else {
        closingRef.current = false;
        show((err as Error).message, 'error');
      }
    } finally {
      setBusy(null);
    }
  }

  async function doComplete() {
    closingRef.current = true;
    setBusy('complete');
    try {
      await flushAllDrafts();
      const result = await api.post<{ view: PracticeView }>(`/practice-sessions/${sessionId}/complete`);
      applyView(result.view);
      clearSessionPending(sessionId);
      setConfirm(null);
      navigate(`/records/${sessionId}`, { replace: true });
    } catch (err) {
      closingRef.current = false;
      show((err as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function doAbandon() {
    closingRef.current = true;
    setBusy('abandon');
    try {
      await flushAllDrafts().catch(() => undefined);
      await api.post(`/practice-sessions/${sessionId}/abandon`);
      clearSessionPending(sessionId);
      setConfirm(null);
      navigate(`/records/${sessionId}`, { replace: true });
    } catch (err) {
      closingRef.current = false;
      show((err as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  const updateSelf = useCallback(
    async (question: PracticeQuestion, level: SelfLevel | null) => {
      setSelfBusy(true);
      try {
        const result = await api.post<{ level: SelfLevel | null; history: { level: SelfLevel | null; at: string }[] }>(
          `/practice-sessions/${sessionId}/self-assessment`,
          { sessionQuestionId: question.id, level },
        );
        const view = dataRef.current;
        if (view) {
          const next: PracticeView = {
            ...view,
            questions: view.questions.map((item) =>
              item.id === question.id
                ? { ...item, selfLevel: result.level, selfHistory: result.history, canAssess: true }
                : item,
            ),
          };
          dataRef.current = next;
          setData(next);
        }
        show(level ? `已标记为“${SELF_LEVEL_LABELS[level]}”` : '已清除掌握自评', 'success');
      } catch (err) {
        show((err as Error).message, 'error');
      } finally {
        setSelfBusy(false);
      }
    },
    [sessionId, setData, show],
  );

  const elapsed = timer ? timer.elapsedMs + (timer.running ? Math.max(0, clock - timer.syncedAt) : 0) : 0;
  const limit = data?.timer.limitMs ?? null;
  const overtime = limit !== null && elapsed > limit;
  const remaining = limit !== null ? Math.max(0, limit - elapsed) : null;
  const paused = initialized && data?.session.status === 'in_progress' && timer !== null && !timer.running;
  if (loading) {
    return (
      <div className="app-bg">
        <div className="app-shell-raised min-h-dvh sm:min-h-[calc(100dvh-4rem)]">
          <div className="mx-auto w-full max-w-content px-4 py-6 sm:px-6">
            <LoadingState lines={8} />
          </div>
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="app-bg">
        <div className="app-shell-raised min-h-dvh sm:min-h-[calc(100dvh-4rem)]">
          <div className="mx-auto w-full max-w-content px-4 py-4 sm:px-6">
            <Link
              to="/"
              className="inline-flex items-center gap-0.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
            >
              <ChevronLeft className="size-4" /> 返回
            </Link>
            <h1 className="mt-2 text-title font-semibold text-foreground">练习</h1>
            <div className="mt-4">
              <ErrorState error={error} onRetry={reload} />
            </div>
          </div>
        </div>
      </div>
    );
  }
  if (!data || !current) {
    return (
      <div className="app-bg">
        <div className="app-shell-raised min-h-dvh sm:min-h-[calc(100dvh-4rem)]">
          <div className="mx-auto w-full max-w-content px-4 py-4 sm:px-6">
            <Link
              to="/"
              className="inline-flex items-center gap-0.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
            >
              <ChevronLeft className="size-4" /> 返回
            </Link>
            <h1 className="mt-2 text-title font-semibold text-foreground">练习</h1>
            <div className="mt-4">
              <ErrorState error={new Error('练习内容为空')} onRetry={reload} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  const answer = answers[current.id] ?? [];
  const reveal = !!current.reveal;
  const locked = current.submitted || data.session.status !== 'in_progress';
  const selfAllowed = reveal && (data.session.status === 'completed' || data.session.feedback === 'per_question');
  const conflict = conflicts[current.id];
  const status = statuses[current.id];
  const session = data.session;

  const labelsFor = (ids: number[] | undefined) => {
    const list = (ids ?? []).map((id) => current.options.find((option) => option.id === id)?.label ?? '?');
    return list.length ? list.sort().join('、') : '未选择';
  };

  const timerText = (() => {
    if (limit === null) return `已用 ${fmtDuration(elapsed)}`;
    if (overtime) return `超时 ${fmtDuration(elapsed - limit)}`;
    return `剩余 ${fmtDuration(remaining ?? 0)}`;
  })();
  const timerDisplay = fmtDuration(limit !== null ? (overtime ? elapsed - limit : remaining ?? 0) : elapsed);
  const lastQuestion = current.position >= data.questions.length;
  const firstQuestion = current.position <= 1;
  const total = data.questions.length;
  const answeredCount = data.questions.filter(
    (question) => question.submitted || (answers[question.id] ?? []).length > 0,
  ).length;
  const progress = total > 0 ? (answeredCount / total) * 100 : 0;
  const showPaperSubmit = session.feedback === 'whole_paper';
  const showQuestionSubmit = session.feedback === 'per_question' && !current.submitted && answer.length > 0;
  const showComplete = session.feedback === 'per_question' && current.submitted;

  const barAction = showPaperSubmit ? (
    <Button
      className="h-10 w-full text-body font-semibold"
      loading={busy === 'paper'}
      disabled={paused || busy !== null}
      onClick={() => {
        if (unansweredCount > 0) setConfirm({ kind: 'submit_paper', unanswered: unansweredCount });
        else void doSubmitPaper(false);
      }}
    >
      提交试卷
    </Button>
  ) : showQuestionSubmit ? (
    <Button
      className="h-10 w-full text-body font-semibold"
      loading={busy === 'question'}
      disabled={paused || busy !== null}
      onClick={() => void submitCurrentQuestion()}
    >
      提交本题
    </Button>
  ) : showComplete ? (
    <Button
      className="h-10 w-full text-body font-semibold"
      onClick={() => setConfirm({ kind: 'complete', unanswered: unansweredCount })}
    >
      完成练习
    </Button>
  ) : null;

  return (
    <div className="app-bg">
      <div className="app-shell-raised min-h-dvh sm:min-h-[calc(100dvh-4rem)]">
        <div className="mx-auto flex min-h-dvh w-full max-w-content flex-col sm:min-h-[calc(100dvh-4rem)]">
          <header className="sticky top-0 z-20 border-b border-border bg-card/95 backdrop-blur-xl">
            <div className="flex h-14 items-center gap-1 px-4 sm:px-6">
              <Link
                to={session.paperId ? `/papers/${session.paperId}` : '/records'}
                aria-label="返回"
                className="-ml-1.5 inline-flex h-8 shrink-0 items-center gap-0.5 rounded-md pr-1 text-meta text-muted-foreground transition-colors hover:text-foreground"
              >
                <ChevronLeft className="size-5" strokeWidth={1.8} />
                <span className="hidden sm:inline">返回</span>
              </Link>
              <h1 className="min-w-0 flex-1 truncate px-1 text-title font-semibold tracking-tight text-foreground">
                {session.title}
              </h1>
              <div className="flex shrink-0 items-center gap-1">
                <span
                  role="timer"
                  aria-live="off"
                  title={timerText}
                  className={cn(
                    'text-body font-medium tabular-nums tracking-tight',
                    overtime ? 'text-destructive' : 'text-foreground',
                  )}
                >
                  {timerDisplay}
                </span>
                {session.status === 'in_progress' ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="暂停计时"
                    onClick={pause}
                    disabled={!timer?.running}
                    className="size-8"
                  >
                    <Pause className="size-4" />
                  </Button>
                ) : null}
                <span className="mx-0.5 h-4 w-px bg-border" aria-hidden />
                <button
                  type="button"
                  aria-label="字体大小"
                  onClick={() => setMenuOpen(true)}
                  className="inline-flex h-8 items-center gap-0.5 rounded-md px-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <span className="text-body font-semibold">A</span>
                  <ChevronUp className="size-3" strokeWidth={2.2} />
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="更多操作" className="shrink-0">
                      <MoreVertical className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44">
                    <DropdownMenuItem onSelect={() => setMenuOpen(true)}>
                      <Settings2 /> 字体大小
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        flushScheduledSave();
                        void reload().then(() => show('已同步', 'success'));
                      }}
                    >
                      <RotateCw /> 同步
                    </DropdownMenuItem>
                    {session.feedback === 'per_question' ? (
                      <DropdownMenuItem onSelect={() => setConfirm({ kind: 'complete', unanswered: unansweredCount })}>
                        <Flag /> 完成练习
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem
                      onSelect={() => navigate(session.paperId ? `/papers/${session.paperId}` : '/records')}
                    >
                      <LogOut /> 返回试卷
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() => setConfirm({ kind: 'abandon', unanswered: unansweredCount })}
                    >
                      放弃练习
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          </header>

          <main className="flex-1 px-4 pb-32 pt-3 sm:px-6 sm:pb-36">
            <div className="flex items-center gap-3">
              <Progress
                value={progress}
                className="h-1 flex-1 bg-border"
                aria-label="答题进度"
              />
              <span className="shrink-0 text-meta tabular-nums text-muted-foreground">
                {answeredCount} / {total}
              </span>
            </div>

            <div className="mt-5 flex items-center justify-between gap-3 text-meta text-muted-foreground">
              <span>
                {current.type === 'single' ? '单选题' : '多选题'} · {current.score} 分
              </span>
              <span
                className="shrink-0 tabular-nums"
                title={
                  current.originalNumber !== current.position ? `原卷第 ${current.originalNumber} 题` : undefined
                }
              >
                {current.position} / {total}
              </span>
            </div>

            {overtime ? (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-meta text-muted-foreground">
                <Clock3 className="size-4 shrink-0" />
                已超时 {fmtDuration(elapsed - (limit ?? 0))}，不会自动交卷
              </div>
            ) : null}

            <div
              className="mt-4 text-[17px] font-semibold leading-7 text-foreground sm:text-[18px] sm:leading-8"
              data-stem
            >
              {current.stem}
            </div>

            {current.imageUrl ? (
              <img
                src={current.imageUrl}
                alt="题目配图"
                className="mt-3 max-h-72 w-full rounded-lg border border-border bg-background object-contain"
              />
            ) : null}

            <div className="mt-5 space-y-2.5">
              {current.options.map((option) => {
                const selected = answer.includes(option.id);
                const isCorrect = reveal && (current.correctOptionIds ?? []).includes(option.id);
                const isWrongSelected = reveal && selected && !isCorrect;
                return (
                  <button
                    key={option.id}
                    type="button"
                    disabled={locked}
                    aria-pressed={selected}
                    data-option
                    data-option-id={option.id}
                    onClick={() => selectOption(option.id)}
                    className={cn(
                      'flex w-full items-start gap-2.5 rounded-lg border px-4 py-3.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2',
                      reveal
                        ? isCorrect
                          ? 'border-success/40 bg-success-soft'
                          : isWrongSelected
                            ? 'border-destructive/40 bg-destructive-soft'
                            : 'border-border bg-card'
                        : selected
                          ? 'border-border bg-muted'
                          : 'border-border bg-card',
                      !locked && !reveal && !selected && 'hover:bg-muted/60',
                      locked && 'cursor-default',
                    )}
                  >
                    {reveal && isCorrect ? (
                      <span
                        className="mt-0.5 inline-flex size-[18px] shrink-0 items-center justify-center text-success"
                        aria-label="正确答案"
                      >
                        <Check className="size-4" strokeWidth={2.4} />
                      </span>
                    ) : reveal && isWrongSelected ? (
                      <span
                        className="mt-0.5 inline-flex size-[18px] shrink-0 items-center justify-center text-destructive"
                        aria-label="错误选项"
                      >
                        <X className="size-4" strokeWidth={2.4} />
                      </span>
                    ) : reveal ? (
                      <span className="mt-0.5 size-[18px] shrink-0" aria-hidden />
                    ) : current.type === 'single' ? (
                      <span
                        aria-hidden
                        className={cn(
                          'mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border transition-colors',
                          selected ? 'border-primary' : 'border-input',
                        )}
                      >
                        {selected ? <span className="size-2 rounded-full bg-primary" /> : null}
                      </span>
                    ) : (
                      <span
                        aria-hidden
                        className={cn(
                          'mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors',
                          selected ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
                        )}
                      >
                        {selected ? <Check className="size-3" strokeWidth={3} /> : null}
                      </span>
                    )}
                    <span className="w-4 shrink-0 text-[15px] font-semibold leading-6 text-muted-foreground">
                      {option.label}.
                    </span>
                    <span className="min-w-0 flex-1 text-[15px] leading-6 text-foreground">{option.content}</span>
                  </button>
                );
              })}
            </div>

            {!reveal ? (
              <div className="mt-2 flex min-h-5 items-center justify-end text-meta text-muted-foreground">
                <span
                  className={cn(
                    status === 'queued' && 'text-destructive',
                    status === 'conflict' && 'text-destructive',
                  )}
                >
                  {status === 'editing' && '保存中…'}
                  {status === 'saving' && '保存中…'}
                  {status === 'saved' && '已保存'}
                  {status === 'queued' && '保存失败，已暂存本机'}
                  {status === 'conflict' && '草稿冲突'}
                </span>
              </div>
            ) : null}

            {conflict ? (
              <div className="mt-4 rounded-lg border border-border bg-muted/40 px-3.5 py-3 text-meta leading-5">
                <p className="font-medium text-foreground">草稿已在其他设备更新</p>
                <p className="mt-0.5 text-muted-foreground">
                  服务器 {labelsFor(conflict.serverAnswer)} · 本机 {labelsFor(conflict.localAnswer)}
                </p>
                <div className="mt-2 flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      answersRef.current[current.id] = conflict.serverAnswer;
                      versionsRef.current[current.id] = conflict.serverVersion;
                      serverDraftsRef.current[current.id] = conflict.serverAnswer;
                      setAnswers({ ...answersRef.current });
                      setConflicts((prev) => {
                        const next = { ...prev };
                        delete next[current.id];
                        return next;
                      });
                      setQuestionStatus(current.id, 'saved');
                      removePending(`${sessionId}:${current.id}`);
                    }}
                  >
                    用服务器版本
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={async () => {
                      const ok = await saveDraftNow(current.id, conflict.localAnswer, conflict.serverVersion);
                      if (ok) {
                        setConflicts((prev) => {
                          const next = { ...prev };
                          delete next[current.id];
                          return next;
                        });
                      }
                    }}
                  >
                    用我的答案
                  </Button>
                </div>
              </div>
            ) : null}

            {reveal ? (
              <div className="mt-5 border-t border-border pt-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-meta tabular-nums text-muted-foreground">
                    用时 {fmtDuration(current.answerMs)} · 阅读 {fmtDuration(current.analysisMs)}
                  </span>
                </div>
                {current.result === 'wrong' && (current.missed?.length || current.extra?.length) ? (
                  <p className="mt-1 text-meta text-muted-foreground">
                    {current.missed?.length ? `漏选 ${labelsFor(current.missed)}` : ''}
                    {current.missed?.length && current.extra?.length ? ' · ' : ''}
                    {current.extra?.length ? `误选 ${labelsFor(current.extra)}` : ''}
                  </p>
                ) : null}
              </div>
            ) : null}

            {reveal ? <QuestionAnalysis question={current} /> : null}

            {selfAllowed ? (
              <div className="mt-5">
                <SelfAssessment
                  allowed
                  current={current.selfLevel}
                  history={current.selfHistory}
                  busy={selfBusy}
                  onChange={(level) => updateSelf(current, level)}
                />
              </div>
            ) : null}

            <div className="mt-6 flex items-center justify-between border-t border-border pt-3 text-meta text-muted-foreground">
              <span>
                {session.durationMinutes ? `${session.durationMinutes} 分钟` : '不计时'}
                {session.questionOrder === 'random' ? ' · 题目随机' : ''}
                {session.optionOrder === 'random' ? ' · 选项随机' : ''}
              </span>
              {current.reveal ? <span>已判分</span> : null}
            </div>
          </main>

          {session.status === 'in_progress' ? (
            <div className="bottom-bar">
              <div className="bottom-bar-inner flex-col items-stretch gap-3 px-4 py-2.5 sm:px-6 sm:py-3">
                {barAction}
                <div className="flex items-center">
                  <button
                    type="button"
                    disabled={firstQuestion}
                    onClick={() => goTo(current.position - 1)}
                    className="flex h-9 flex-1 items-center justify-center text-body font-medium text-foreground transition-colors hover:text-primary disabled:cursor-default disabled:text-muted-foreground/50"
                  >
                    上一题
                  </button>
                  <span className="h-4 w-px bg-border" aria-hidden />
                  <button
                    type="button"
                    onClick={() => setCardOpen(true)}
                    className="flex h-9 flex-1 items-center justify-center text-body font-medium text-foreground transition-colors hover:text-primary"
                  >
                    答题卡
                  </button>
                  <span className="h-4 w-px bg-border" aria-hidden />
                  <button
                    type="button"
                    disabled={lastQuestion}
                    onClick={() => goTo(current.position + 1)}
                    className="flex h-9 flex-1 items-center justify-center text-body font-medium text-foreground transition-colors hover:text-primary disabled:cursor-default disabled:text-muted-foreground/50"
                  >
                    下一题
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          <AnswerCard
            open={cardOpen}
            onClose={() => setCardOpen(false)}
            questions={data.questions.map((question) =>
              question.submitted ? question : { ...question, draft: answers[question.id] ?? question.draft },
            )}
            currentId={current.id}
            reveal={session.feedback === 'per_question' || session.status === 'completed'}
            onJump={(position) => goTo(position)}
            onSelf={session.status === 'completed' || session.feedback === 'per_question' ? updateSelf : undefined}
            selfBusy={selfBusy}
            selfAllAllowed={session.status === 'completed'}
            unanswered={unansweredCount}
            feedback={session.feedback}
            onRequestSubmitPaper={() => {
              setCardOpen(false);
              if (unansweredCount > 0) setConfirm({ kind: 'submit_paper', unanswered: unansweredCount });
              else void doSubmitPaper(false);
            }}
            onRequestComplete={() => {
              setCardOpen(false);
              setConfirm({ kind: 'complete', unanswered: unansweredCount });
            }}
            busy={busy === 'paper' || busy === 'complete'}
          />

          <Modal
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            title="字体大小"
            footer={
              <Button variant="secondary" onClick={() => setMenuOpen(false)}>
                关闭
              </Button>
            }
          >
            <div className="flex items-center justify-between py-1">
              <span className="text-label text-muted-foreground">正文</span>
              <FontSizeControl />
            </div>
          </Modal>

          <ConfirmDialog
            open={confirm?.kind === 'submit_paper'}
            title="提交试卷"
            message={
              <div className="space-y-2">
                <p>
                  还有 <strong>{confirm?.unanswered ?? 0}</strong> 题未答，仍要提交？
                </p>
                <p className="text-meta text-muted-foreground">提交后锁定答案，并开放复盘与解析。</p>
              </div>
            }
            confirmLabel="仍要提交"
            onCancel={() => setConfirm(null)}
            onConfirm={() => void doSubmitPaper(confirm?.unanswered ? true : false)}
            busy={busy === 'paper'}
          />
          <ConfirmDialog
            open={confirm?.kind === 'complete'}
            title="完成练习"
            message={
              confirm?.unanswered ? (
                <>还有 {confirm.unanswered} 题未提交，完成后按未答统计。</>
              ) : (
                '提交后不能继续修改答案。'
              )
            }
            confirmLabel="完成练习"
            onCancel={() => setConfirm(null)}
            onConfirm={() => void doComplete()}
            busy={busy === 'complete'}
          />
          <ConfirmDialog
            open={confirm?.kind === 'abandon'}
            title="放弃练习"
            message="放弃后本轮标记为已放弃，不计入整卷成绩。"
            confirmLabel="放弃"
            danger
            onCancel={() => setConfirm(null)}
            onConfirm={() => void doAbandon()}
            busy={busy === 'abandon'}
          />

          {paused ? (
            <div className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-background/95 px-8 text-center backdrop-blur-sm">
              <div className="mb-3 flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <LockKeyhole className="size-6" />
              </div>
              <h2 className="text-heading font-semibold tracking-tight">练习已暂停</h2>
              <p className="mt-1 text-label text-muted-foreground">题目已隐藏 · {fmtDuration(elapsed)}</p>
              <Button className="mt-6 w-44" onClick={resume} loading={resuming}>
                <Play /> 继续练习
              </Button>
              <Link
                to={session.paperId ? `/papers/${session.paperId}` : '/records'}
                className="mt-4 text-meta text-muted-foreground underline-offset-4 hover:underline"
              >
                返回
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
