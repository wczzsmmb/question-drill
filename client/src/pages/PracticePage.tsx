import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, LockKeyhole, MoreVertical, Pause, Play, Flag, LogOut, Star } from 'lucide-react';
import { api, ApiError } from '../api/client';
import { useAsync } from '../api/hooks';
import { AnswerCard } from '../components/AnswerCard';
import { FontSizeControl } from '../components/Layout';
import { QuestionAnalysis } from '../components/QuestionAnalysis';
import { OverlayScroll } from '../components/ui/overlay-scroll';
import { SelfAssessment } from '../components/SelfAssessment';
import { Button } from '../components/ui/button';
import { ConfirmDialog } from '../components/ui/responsive-dialog';
import { ErrorState, LoadingState } from '../components/ui/states';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { READING_FONT_LABELS, useSettings, type ReadingFont } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import { arraysEqual, beaconPost } from '../lib/net';
import { buildSheetQuestions } from '../lib/answerSheet';
import { clearSessionPending, pendingDrafts, queueDraft, removePending } from '../lib/pending';
import { confirmToneSuppressed, doneToneSuppressed } from '../lib/sfx';
import { cn } from '../lib/cn';
import { SELF_LEVEL_LABELS, type Card, type FavoriteResult, type PracticeQuestion, type PracticeView, type SelfLevel, type TimerState } from '../types';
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
  const { settings, readingFont, readingBold, setReadingFont, setReadingBold } = useSettings();
  const { data, setData, loading, error, reload } = useAsync<PracticeView>(
    () => api.get(`/practice-sessions/${sessionId}?offset=0&limit=33`),
    [sessionId],
  );

  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number[]>>({});
  const [, setStatuses] = useState<Record<number, DraftStatus>>({});
  const [conflicts, setConflicts] = useState<Record<number, DraftConflict>>({});
  const [timer, setTimer] = useState<LocalTimer | null>(null);
  const [clock, setClock] = useState(Date.now());
  const [cardOpen, setCardOpen] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: ConfirmKind; unanswered: number } | null>(null);
  const [busy, setBusy] = useState<'question' | 'paper' | 'complete' | 'abandon' | null>(null);
  const [selfBusy, setSelfBusy] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const stemScrollRef = useRef<HTMLDivElement | null>(null);
  const analysisRef = useRef<HTMLDivElement | null>(null);
  const [relatedCards, setRelatedCards] = useState<Card[]>([]);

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

  /**
   * 渐进式加载：一次只跟服务端要 33 题，翻到这一批最后几道时再补下一批。
   * 同一页重复请求会复用同一个 Promise，避免来回翻题时打成一团。
   */
  const pendingPagesRef = useRef(new Map<number, Promise<void>>());
  const [loadingMore, setLoadingMore] = useState(false);
  const loadPage = useCallback(
    (offset: number) => {
      const existing = pendingPagesRef.current.get(offset);
      if (existing) return existing;
      const task = (async () => {
        setLoadingMore(true);
        try {
          const page = await api.get<PracticeView>(`/practice-sessions/${sessionId}?offset=${offset}&limit=33`);
          const prev = dataRef.current;
          page.questions.forEach((q) => {
            if (q.submitted) {
              answersRef.current[q.id] = q.answer ?? [];
            } else {
              answersRef.current[q.id] = answersRef.current[q.id] ?? q.draft ?? [];
            }
            versionsRef.current[q.id] = q.draftVersion;
            serverDraftsRef.current[q.id] = q.draft ?? [];
          });
          if (!prev) {
            applyView(page);
            return;
          }
          const merged = new Map(prev.questions.map((q) => [q.id, q]));
          page.questions.forEach((q) => merged.set(q.id, q));
          applyView({
            ...page,
            questions: [...merged.values()].sort((a, b) => a.position - b.position),
          });
        } catch (err) {
          show((err as Error).message, 'error');
        } finally {
          pendingPagesRef.current.delete(offset);
          setLoadingMore(false);
        }
      })();
      pendingPagesRef.current.set(offset, task);
      return task;
    },
    [applyView, sessionId, show],
  );

  /** 跳到还没加载的题号时，先把它所在的那一批拉下来 */
  const ensureLoaded = useCallback(
    async (index: number) => {
      const view = dataRef.current;
      if (!view) return;
      if (index < view.questions.length) return;
      const size = view.window?.limit || 33;
      await loadPage(Math.floor(index / size) * size);
    },
    [loadPage],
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
    setIdx(Math.min(Math.max(data.session.lastPosition, 1), Math.max(data.total ?? data.questions.length, 1)) - 1);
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
    if (data.session.status === 'abandoned') {
      navigate('/records', { replace: true });
      return;
    }
    // 已提交就去看复盘（不要落到记录列表）；
    if (data.session.status === 'completed' && data.questions.length > 0) {
      navigate(`/records/${sessionId}`, { replace: true });
    }
  }, [data, navigate, sessionId]);

  // 渐进式加载：已经翻到这一批最后几道（剩 5 道）才去拉下一批，不在中间预取
  useEffect(() => {
    if (!data) return;
    const total = data.total ?? data.questions.length;
    const loaded = data.questions.length;
    if (loaded >= total) return;
    if (idx < loaded - 5) return;
    void loadPage(loaded);
  }, [idx, data, loadPage]);

  // 跳到/恢复到还没加载的题号：把那一批拉下来
  useEffect(() => {
    if (!data) return;
    const total = data.total ?? data.questions.length;
    if (idx < data.questions.length || idx >= total) return;
    void ensureLoaded(idx);
  }, [idx, data, ensureLoaded]);

  // 本题关联的知识点卡
  useEffect(() => {
    if (!current?.reveal) {
      setRelatedCards([]);
      return;
    }
    let alive = true;
    api
      .get<Card[]>(`/questions/${current.questionId}/cards`)
      .then((cards) => {
        if (alive) setRelatedCards(cards);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [current?.questionId, current?.reveal]);

  // 提交后把解析顶进可视区
  useEffect(() => {
    const scroller = stemScrollRef.current;
    const target = analysisRef.current;
    if (!scroller) return;
    if (current?.reveal && target) {
      const offset = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 8;
      scroller.scrollTo({ top: Math.max(0, offset), behavior: 'smooth' });
    } else {
      scroller.scrollTop = 0;
    }
  }, [current?.reveal, current?.id]);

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
      if (!dataRef.current) return;
      const total = dataRef.current.total ?? dataRef.current.questions.length;
      const target = Math.min(Math.max(1, position), Math.max(total, 1)) - 1;
      flushScheduledSave();
      setIdx(target);
      void ensureLoaded(target);
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [ensureLoaded, flushScheduledSave],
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
    const items = data.index ?? [];
    if (data.session.feedback === 'whole_paper') {
      // 整卷/漫游：按服务端给的全卷索引算（渐进加载时也只算还没答的）
      if (items.length > 0) {
        return items.filter((item) => !item.answered && (answers[item.id] ?? []).length === 0).length;
      }
      return data.questions.filter((q) => (answers[q.id] ?? []).length === 0).length;
    }
    if (items.length > 0) return items.filter((item) => !item.submitted).length;
    return data.questions.filter((q) => !q.submitted).length;
  }, [data, answers]);

  /** 答题卡用全卷占位：没加载到的题只画题号，点进去再拉那一批 */
  const sheetQuestions = useMemo<PracticeQuestion[]>(() => {
    if (!data) return [];
    return buildSheetQuestions(data.questions, data.index, answers);
  }, [data, answers]);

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
      doneToneSuppressed();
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
      doneToneSuppressed();
      navigate(`/records/${sessionId}`, { replace: true });
    } catch (err) {
      closingRef.current = false;
      show((err as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function handleNext() {
    if (!data || !current) return;
    const perQuestion = data.session.feedback === 'per_question';
    const isLast = current.position >= (data.total ?? data.questions.length);
    if (perQuestion && !current.submitted && (answersRef.current[current.id] ?? []).length > 0) {
      await submitCurrentQuestion();
      return;
    }
    if (!perQuestion) flushScheduledSave();
    if (isLast) {
      if (perQuestion) setConfirm({ kind: 'complete', unanswered: unansweredCount });
      else setConfirm({ kind: 'submit_paper', unanswered: unansweredCount });
      return;
    }
    goTo(current.position + 1);
  }

  async function doAbandon() {
    closingRef.current = true;
    setBusy('abandon');
    try {
      await flushAllDrafts().catch(() => undefined);
      await api.post(`/practice-sessions/${sessionId}/abandon`);
      clearSessionPending(sessionId);
      setConfirm(null);
      navigate('/records', { replace: true });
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
        confirmToneSuppressed();
        show(level ? `已标记为“${SELF_LEVEL_LABELS[level]}”` : '已清除掌握自评', 'success');
      } catch (err) {
        show((err as Error).message, 'error');
      } finally {
        setSelfBusy(false);
      }
    },
    [sessionId, setData, show],
  );

  // 收藏：练习和复盘时都能直接标，先改本地再回写，失败回滚；连带的知识点由服务端一并处理
  const toggleFavorite = useCallback(async () => {
    const question = currentQuestionRef.current;
    if (!question || favoriteBusy) return;
    const next = !question.favorite;
    const patch = (value: boolean, ids: Set<number>) => {
      const view = dataRef.current;
      if (!view) return;
      const updated: PracticeView = {
        ...view,
        questions: view.questions.map((item) => (ids.has(item.questionId) ? { ...item, favorite: value } : item)),
      };
      dataRef.current = updated;
      setData(updated);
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
  }, [favoriteBusy, setData, show]);

  const elapsed = timer ? timer.elapsedMs + (timer.running ? Math.max(0, clock - timer.syncedAt) : 0) : 0;
  const paused = initialized && data?.session.status === 'in_progress' && timer !== null && !timer.running;
  if (loading) {
    return (
      <div className="app-bg">
        <div className="app-shell-raised min-h-dvh">
          <div className="px-3 py-3">
            <div className="app-card">
              <LoadingState lines={8} />
            </div>
          </div>
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="app-bg">
        <div className="app-shell-raised min-h-dvh">
          <div className="space-y-2.5 px-3 py-3">
            <div className="app-card">
              <Link
                to="/"
                className="inline-flex items-center gap-0.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
              >
                <ChevronLeft className="size-4" /> 返回
              </Link>
              <h1 className="mt-1 text-title font-semibold text-foreground">练习</h1>
            </div>
            <div className="app-card">
              <ErrorState error={error} onRetry={reload} />
            </div>
          </div>
        </div>
      </div>
    );
  }
  if (!data || !current) {
    if (data && (data.total ?? 0) > data.questions.length) {
      // 题号已经跳过去了，正在拉这一批题
      return (
        <div className="app-bg">
          <div className="app-shell-raised min-h-dvh">
            <div className="space-y-2.5 px-3 py-3">
              <div className="app-card">
                <LoadingState lines={6} />
              </div>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="app-bg">
        <div className="app-shell-raised min-h-dvh">
          <div className="space-y-2.5 px-3 py-3">
            <div className="app-card">
              <Link
                to="/"
                className="inline-flex items-center gap-0.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
              >
                <ChevronLeft className="size-4" /> 返回
              </Link>
              <h1 className="mt-1 text-title font-semibold text-foreground">练习</h1>
            </div>
            <div className="app-card">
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
  const session = data.session;

  const labelsFor = (ids: number[] | undefined) => {
    const list = (ids ?? []).map((id) => current.options.find((option) => option.id === id)?.label ?? '?');
    return list.length ? list.sort().join('、') : '未选择';
  };

  const timerDisplay = fmtDuration(elapsed);
  const firstQuestion = current.position <= 1;
  const total = data.total ?? data.questions.length;

  return (
    <div className="app-bg">
      <div className="app-shell-raised min-h-0">
        <div className="mx-auto flex h-dvh w-full flex-col overflow-hidden sm:h-[calc(100dvh-80px)]">
          <div className="shrink-0 px-3.5 pb-3 pt-3.5">
            <header className="app-card flex items-center gap-1 px-2 py-2">
              <Link
                to="/records"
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
                <span role="timer" aria-live="off" title="已用时间" className="text-body font-medium tabular-nums tracking-tight text-foreground">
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
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={current.favorite ? '取消收藏' : '收藏这道题'}
                  aria-pressed={current.favorite}
                  title={current.favorite ? '取消收藏' : '收藏这道题'}
                  onClick={() => void toggleFavorite()}
                  disabled={favoriteBusy}
                  className="size-8"
                >
                  <Star
                    className={cn('size-4', current.favorite ? 'fill-current text-foreground' : 'text-muted-foreground')}
                    strokeWidth={1.8}
                  />
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="更多操作" className="shrink-0">
                      <MoreVertical className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    <DropdownMenuItem
                      onSelect={(event) => event.preventDefault()}
                      className="flex items-center justify-between gap-3 focus:bg-muted"
                    >
                      <span className="text-muted-foreground">字号</span>
                      <FontSizeControl compact />
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={(event) => event.preventDefault()}
                      className="flex items-center justify-between gap-3 focus:bg-muted"
                    >
                      <span className="text-muted-foreground">字体</span>
                      <span className="flex gap-1">
                        {(['sans', 'song', 'kai'] as ReadingFont[]).map((font) => {
                          const active = readingFont === font;
                          return (
                            <button
                              key={font}
                              type="button"
                              aria-pressed={active}
                              onClick={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                setReadingFont(font);
                              }}
                              className={cn(
                                'h-7 rounded-md border px-2 text-meta transition-colors',
                                active
                                  ? 'border-foreground font-medium text-foreground'
                                  : 'border-border text-muted-foreground hover:text-foreground',
                              )}
                            >
                              {READING_FONT_LABELS[font]}
                            </button>
                          );
                        })}
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={(event) => event.preventDefault()}
                      className="flex items-center justify-between gap-3 focus:bg-muted"
                    >
                      <span className="text-muted-foreground">字重</span>
                      <span className="flex gap-1">
                        {[
                          { label: '常规', value: false },
                          { label: '加粗', value: true },
                        ].map((item) => {
                          const active = readingBold === item.value;
                          return (
                            <button
                              key={item.label}
                              type="button"
                              aria-pressed={active}
                              onClick={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                setReadingBold(item.value);
                              }}
                              className={cn(
                                'h-7 rounded-md border px-2 text-meta transition-colors',
                                active
                                  ? 'border-foreground font-medium text-foreground'
                                  : 'border-border text-muted-foreground hover:text-foreground',
                              )}
                            >
                              {item.label}
                            </button>
                          );
                        })}
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {session.feedback === 'per_question' ? (
                      <DropdownMenuItem onSelect={() => setConfirm({ kind: 'complete', unanswered: unansweredCount })}>
                        <Flag /> 完成练习
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem
                      onSelect={() => navigate('/records')}
                    >
                      <LogOut /> 返回记录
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
            </header>
          </div>

          <div className="app-card mx-3.5 flex min-h-[170px] flex-1 flex-col overflow-hidden">
            <div className="flex shrink-0 items-center justify-between gap-3 text-meta text-muted-foreground">
              <span>
                {current.type === 'single' ? '单选题' : '多选题'} · {current.score} 分
              </span>
              <span
                className="shrink-0 tabular-nums"
                title={current.originalNumber !== current.position ? `原卷第 ${current.originalNumber} 题` : undefined}
              >
                {current.position} / {total}
              </span>
            </div>

            <OverlayScroll scrollRef={stemScrollRef} className="mt-2 min-h-0 flex-1" innerClassName="pr-0.5">
              <div className="reading-question text-foreground" data-stem>
                {current.stem}
              </div>

              {current.imageUrl ? (
                <img
                  src={current.imageUrl}
                  alt="题目配图"
                  className="mt-3 max-h-60 w-full rounded-lg border border-border bg-background object-contain"
                />
              ) : null}

            {reveal ? (
                <div ref={analysisRef} className="mt-4 border-t border-border pt-3">
                  <div className="grid grid-cols-4 divide-x divide-border rounded-lg border border-border bg-muted/40 py-2 text-center">
                    <RevealStat label="正确答案" value={labelsFor(current.correctOptionIds)} tone="correct" />
                    <RevealStat label="我的答案" value={labelsFor(current.answer)} />
                    <RevealStat
                      label="我的自评"
                      value={current.selfLevel ? SELF_LEVEL_LABELS[current.selfLevel] : '—'}
                    />
                    <RevealStat label="其他" value="—" />
                  </div>

                  <QuestionAnalysis question={current} />

                  {relatedCards.length > 0 ? (
                    <div className="mt-4">
                      <div className="text-label font-medium text-foreground">我的知识点</div>
                      <div className="mt-2 space-y-2">
                        {relatedCards.map((card) => (
                          <div key={card.id} className="rounded-lg border border-border bg-muted/30 px-3 py-2">
                            <div className="text-label font-medium text-foreground">{card.title || card.front}</div>
                            <p className="reading-sm mt-1 whitespace-pre-wrap text-muted-foreground">
                              {card.type === 'cloze'
                                ? card.clozeText.replace(/\{\{([^}]+)\}\}/g, '$1')
                                : card.back}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {selfAllowed ? (
                    <div className="mt-4">
                      <SelfAssessment
                        allowed
                        current={current.selfLevel}
                        busy={selfBusy}
                        onChange={(level) => updateSelf(current, level)}
                      />
                    </div>
                  ) : null}

                  {current.mistakeNote?.trim() ? (
                    <div className="mt-4 border-t border-border pt-3">
                      <span className="text-label font-medium text-foreground">我的补充</span>
                      <p className="reading-sm mt-1.5 whitespace-pre-wrap text-foreground/90">{current.mistakeNote}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </OverlayScroll>
          </div>

          <div className="mt-auto shrink-0 px-3.5 pt-3">
            <div className="app-card">
            <div className="space-y-2">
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
                      'flex w-full items-center gap-3 rounded-lg border px-3.5 py-3 text-left transition-[transform,background-color,border-color] duration-150 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/15 focus-visible:ring-offset-2',
                      reveal
                        ? isCorrect
                          ? 'border-success/50 bg-success-soft'
                          : 'border-border bg-card'
                        : selected
                          ? 'border-foreground/50 bg-muted/70'
                          : 'border-border bg-card',
                      // 只在真正能 hover 的设备上生效：手机上 iOS 会把 hover 粘住，取消选择后选项仍留灰底
                      !locked && !reveal && '[@media(hover:hover)]:hover:bg-muted/60',
                      locked && 'cursor-default',
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'flex size-9 shrink-0 items-center justify-center rounded-full border text-body font-semibold transition-colors',
                        reveal && isCorrect
                          ? 'border-success bg-success text-success-foreground'
                          : reveal
                            ? 'border-border text-muted-foreground'
                            : selected
                              ? 'border-foreground bg-foreground text-background'
                              : 'border-border text-muted-foreground',
                      )}
                    >
                      {option.label}
                    </span>
                    <span className="reading-option min-w-0 flex-1 text-foreground">{option.content}</span>
                    {reveal && isWrongSelected ? (
                      <span className="shrink-0 text-meta text-muted-foreground">已选</span>
                    ) : null}
                  </button>
                );
              })}
            </div>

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
            </div>
          </div>

          {session.status === 'in_progress' ? (
            <div className="shrink-0 px-3.5 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
              <div className="app-card flex items-stretch gap-2 p-2">
                <button
                  type="button"
                  disabled={firstQuestion}
                  onClick={() => goTo(current.position - 1)}
                  className="flex h-12 flex-1 items-center justify-center rounded-lg border border-border text-label font-medium text-foreground transition-colors hover:text-foreground disabled:cursor-default disabled:text-muted-foreground/40"
                >
                  上一题
                </button>
                <button
                  type="button"
                  onClick={() => setCardOpen(true)}
                  className="flex h-12 flex-1 items-center justify-center rounded-lg border border-border text-label font-medium text-foreground transition-colors hover:text-foreground"
                >
                  答题卡
                </button>
                <button
                  type="button"
                  disabled={busy !== null || paused}
                  onClick={() => void handleNext()}
                  className="btn-ink flex h-12 flex-[1.8] items-center justify-center rounded-lg text-body font-semibold transition-opacity disabled:opacity-40"
                >
                  {busy === 'question' || busy === 'paper'
                    ? '提交中…'
                    : session.feedback === 'per_question'
                      ? !current.submitted && answer.length > 0
                        ? '提交解析'
                        : current.submitted && current.position >= total
                          ? '完成练习'
                          : '下一题'
                      : current.position >= total
                        ? '提交'
                        : '下一题并保存'}
                </button>
              </div>
            </div>
          ) : null}

          <AnswerCard
            open={cardOpen}
            onClose={() => setCardOpen(false)}
            questions={sheetQuestions}
            currentId={current.id}
            reveal={session.feedback === 'per_question' || session.status === 'completed'}
            onJump={(position) => goTo(position)}
            feedback={session.feedback}
            onRequestSubmitPaper={() => {
              setCardOpen(false);
              setConfirm({ kind: 'submit_paper', unanswered: unansweredCount });
            }}
            onRequestComplete={() => {
              setCardOpen(false);
              setConfirm({ kind: 'complete', unanswered: unansweredCount });
            }}
            busy={busy === 'paper' || busy === 'complete'}
          />

          <ConfirmDialog
            open={confirm?.kind === 'submit_paper'}
            title="提交试卷"
            message={
              <div className="space-y-2">
                {confirm?.unanswered ? (
                  <p>
                    还有 <strong>{confirm.unanswered}</strong> 题未答，仍要提交？
                  </p>
                ) : (
                  <p>确认提交整份试卷？</p>
                )}
                <p className="text-meta text-muted-foreground">提交后锁定答案，并开放复盘与解析。</p>
              </div>
            }
            confirmLabel={confirm?.unanswered ? '仍要提交' : '确认提交'}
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
              <Button className="mt-6 h-11 w-full max-w-[15rem] text-body font-semibold" onClick={resume} loading={resuming}>
                <Play /> 继续练习
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function RevealStat({ label, value, tone }: { label: string; value: string; tone?: 'correct' }) {
  return (
    <div className="px-1">
      <div className="text-meta text-muted-foreground">{label}</div>
      <div
        className={cn(
          'mt-0.5 truncate text-label font-semibold tabular-nums',
          tone === 'correct' ? 'text-success' : 'text-foreground',
        )}
      >
        {value}
      </div>
    </div>
  );
}
