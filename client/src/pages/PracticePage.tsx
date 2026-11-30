import { useShortcuts } from '../hooks/use-shortcuts';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, LockKeyhole, MoreVertical, Pause, Play, Flag, LogOut, Star } from 'lucide-react';
import { api, ApiError } from '../api/client';
import { useAsync } from '../api/hooks';
import { AnswerCard } from '../components/AnswerCard';
import { CardFace, CardRatingButtons } from '../components/CardFace';
import { FontSizeControl } from '../components/Layout';
import { QuestionAnalysis } from '../components/QuestionAnalysis';
import { richText } from '../components/RichText';
import { OverlayScroll } from '../components/ui/overlay-scroll';
import { SelfAssessment } from '../components/SelfAssessment';
import { Button } from '../components/ui/button';
import { ConfirmDialog, Modal } from '../components/ui/responsive-dialog';
import { ErrorState, LoadingState } from '../components/ui/states';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { READING_FONT_LABELS, useSettings, type ReadingFont } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import { arraysEqual, beaconPost } from '../lib/net';
import { buildSheetQuestions, sheetCards } from '../lib/answerSheet';
import {
  asOptionAnswer,
  asTextAnswer,
  blankAnswerText,
  blankCountOf,
  blankDraftValues,
  blanksFilled,
  splitBlanks,
} from '../lib/answerValue';
import { MathText } from '../components/MathText';
import { SelfGradeButtons } from '../components/SelfGradeButtons';
import { clearSessionPending, pendingDrafts, queueDraft, removePending } from '../lib/pending';
import { confirmToneSuppressed, doneToneSuppressed } from '../lib/sfx';
import { cn } from '../lib/cn';
import {
  SELF_LEVEL_LABELS,
  type AnswerValue,
  type Card,
  type FavoriteResult,
  type PracticeQuestion,
  type PracticeView,
  type CardRating,
  type SelfLevel,
  type TimerState,
} from '../types';
import { fmtDuration } from '../lib/format';

type DraftStatus = 'editing' | 'saving' | 'saved' | 'queued' | 'conflict';
type ConfirmKind = 'submit_paper' | 'complete' | 'abandon';

interface DraftConflict {
  localAnswer: AnswerValue;
  serverAnswer: AnswerValue;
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
  const [answers, setAnswers] = useState<Record<number, AnswerValue>>({});
  const [, setStatuses] = useState<Record<number, DraftStatus>>({});
  const [conflicts, setConflicts] = useState<Record<number, DraftConflict>>({});
  const [timer, setTimer] = useState<LocalTimer | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: ConfirmKind; unanswered: number } | null>(null);
  const [roamFinish, setRoamFinish] = useState(false);
  const [busy, setBusy] = useState<'question' | 'paper' | 'complete' | 'append' | 'abandon' | null>(null);
  const [selfBusy, setSelfBusy] = useState(false);
  const [selfGradeBusy, setSelfGradeBusy] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const stemScrollRef = useRef<HTMLDivElement | null>(null);
  const analysisRef = useRef<HTMLDivElement | null>(null);
  const [relatedCards, setRelatedCards] = useState<Card[]>([]);

  const dataRef = useRef<PracticeView | null>(null);
  const answersRef = useRef<Record<number, AnswerValue>>({});
  const versionsRef = useRef<Record<number, number>>({});
  const serverDraftsRef = useRef<Record<number, AnswerValue>>({});
  /** 填空题输入框（按空序号），用于 Tab/Enter 跳到下一个空 */
  const blankInputsRef = useRef<(HTMLInputElement | null)[]>([]);
  const timerRef = useRef<LocalTimer | null>(null);
  const currentQuestionRef = useRef<PracticeQuestion | null>(null);
  const enterRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{ qid: number; answer: AnswerValue } | null>(null);
  const initRef = useRef<number | null>(null);
  const saveNowRef = useRef<(qid: number, answer: AnswerValue, expected?: number) => Promise<boolean>>(
    async () => false,
  );
  const closingRef = useRef(false);

  dataRef.current = data;
  timerRef.current = timer;

  const questions = data?.questions ?? [];
  const entries = data?.index ?? [];
  const currentEntry = entries[idx] ?? null;
  const questionByPosition = useMemo(() => new Map(questions.map((q) => [q.position, q])), [questions]);
  const current =
    currentEntry && currentEntry.kind === 'question' ? questionByPosition.get(currentEntry.position) ?? null : null;
  const currentCard =
    currentEntry && currentEntry.kind === 'card'
      ? (data?.cards ?? []).find((card) => card.position === currentEntry.position) ?? null
      : null;
  const [cardRevealed, setCardRevealed] = useState(false);
  const [cardRatings, setCardRatings] = useState<Record<number, CardRating>>({});
  const [cardRatingBusy, setCardRatingBusy] = useState(false);
  const [cardFavoriteBusy, setCardFavoriteBusy] = useState(false);
  const totalItems = data?.total ?? entries.length ?? questions.length;
  currentQuestionRef.current = current;

  const syncTimer = useCallback((state: TimerState) => {
    const next = { elapsedMs: state.elapsedMs, running: state.running, syncedAt: Date.now() };
    timerRef.current = next;
    setTimer(next);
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
          const mergedCards = new Map((prev.cards ?? []).map((card) => [card.cardId, card]));
          (page.cards ?? []).forEach((card) => mergedCards.set(card.cardId, card));
          applyView({
            ...page,
            questions: [...merged.values()].sort((a, b) => a.position - b.position),
            cards: [...mergedCards.values()].sort((a, b) => a.position - b.position),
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

  const setQuestionStatus = useCallback((qid: number, status: DraftStatus) => {
    setStatuses((prev) => ({ ...prev, [qid]: status }));
  }, []);

  const saveDraftNow = useCallback(
    async (qid: number, answer: AnswerValue, expectedOverride?: number): Promise<boolean> => {
      const view = dataRef.current;
      if (!view) return false;
      const q = view.questions.find((item) => item.id === qid);
      if (!q || q.submitted || view.session.status !== 'in_progress') return true;
      setQuestionStatus(qid, 'saving');
      try {
        const result = await api.patch<{ draftVersion: number; draft: AnswerValue }>(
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
          const details = apiError.details as { draft: AnswerValue; draftVersion: number };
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
    (qid: number, answer: AnswerValue) => {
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

  // 换到另一道（含卡片）时收起答案：在 setIdx 里同步清掉，effect 只做兜底，
  // 否则新的一张会先用上一张的「已翻面」状态渲染一帧，看起来闪一下
  useEffect(() => {
    setCardRevealed(false);
  }, [idx]);

  // 初始化本次练习的本地状态
  useEffect(() => {
    if (!data || initRef.current === data.session.id) return;
    initRef.current = data.session.id;
    const nextAnswers: Record<number, AnswerValue> = {};
    const nextVersions: Record<number, number> = {};
    const nextServer: Record<number, AnswerValue> = {};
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

  // 按需加载、不预取：只有「当前这一道还没在这批里」时才去拉它所在的那一批
  // （点答题卡跳题、续上次进度落在第二窗时才会发生）；正常翻到最后一道点「下一题」不拉。
  useEffect(() => {
    if (!data) return;
    const entry = data.index?.[idx];
    if (!entry) return;
    const loaded =
      entry.kind === 'card'
        ? (data.cards ?? []).some((card) => card.position === entry.position)
        : data.questions.some((question) => question.position === entry.position);
    if (loaded) return;
    const size = data.window?.limit || 33;
    void loadPage(Math.floor((entry.position - 1) / size) * size);
  }, [idx, data, loadPage]);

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
      setCardRevealed(false);
      setIdx(target);
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [flushScheduledSave],
  );

  const selectOption = (optionId: number) => {
    if (!data || !current) return;
    if (data.session.status !== 'in_progress' || current.submitted) return;
    const previous = asOptionAnswer(answersRef.current[current.id]);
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

  /** 填空题：每个空的文本存成 string[]，草稿同步跟选择题走同一条链路 */
  const setBlankValue = (blankIndex: number, value: string) => {
    if (!data || !current) return;
    if (data.session.status !== 'in_progress' || current.submitted) return;
    const count = blankCountOf(current);
    if (count <= 0) return;
    const previous = asTextAnswer(answersRef.current[current.id]);
    const values = Array.from({ length: count }, (_, index) => (index === blankIndex ? value : previous[index] ?? ''));
    const next: AnswerValue = blankDraftValues(values, count);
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

  const focusBlank = (index: number): boolean => {
    const input = blankInputsRef.current[index];
    if (!input) return false;
    input.focus();
    input.select();
    return true;
  };

  /** Tab / Enter 跳到下一个空；最后一个空上 Enter 直接提交 */
  const handleBlankKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>, index: number) => {
    const question = currentQuestionRef.current;
    const count = blankCountOf(question);
    if (count <= 0) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (index < count - 1) {
        focusBlank(index + 1);
        return;
      }
      const values = asTextAnswer(question ? answersRef.current[question.id] : []);
      if (question && blanksFilled(values, count)) {
        void submitCurrentQuestion();
        return;
      }
      for (let i = 0; i < count; i += 1) {
        if (!(values[i] ?? '').trim() && focusBlank(i)) break;
      }
      return;
    }
    if (event.key === 'Tab' && !event.shiftKey && index < count - 1) {
      event.preventDefault();
      focusBlank(index + 1);
    }
  };

  const unansweredCount = useMemo(() => {
    if (!data) return 0;
    const items = data.index ?? [];
    if (data.session.feedback === 'whole_paper') {
      // 整卷/漫游：按服务端给的全卷索引算（渐进加载时也只算还没答的）
      if (items.length > 0) {
        return items.filter(
          (item) => item.kind !== 'card' && !item.answered && (answers[item.id ?? 0] ?? []).length === 0,
        ).length;
      }
      return data.questions.filter((q) => (answers[q.id] ?? []).length === 0).length;
    }
    if (items.length > 0) return items.filter((item) => item.kind !== 'card' && !item.submitted).length;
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
    const count = blankCountOf(current);
    const local = answersRef.current[current.id] ?? [];
    // 填空题传 string[]（每个空的文本），选择/判断题传 number[]（选项 id）
    const answer: AnswerValue = count > 0 ? blankDraftValues(asTextAnswer(local), count) : asOptionAnswer(local);
    if (count > 0 ? !blanksFilled(answer as string[], count) : answer.length === 0) return;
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
    const blankCount = blankCountOf(current);
    const local = answersRef.current[current.id] ?? [];
    // 填空题要每个空都填了才算「可提交」，否则主按钮是「跳过本题」
    const ready = blankCount > 0 ? blanksFilled(asTextAnswer(local), blankCount) : local.length > 0;
    if (perQuestion && !current.submitted && ready) {
      await submitCurrentQuestion();
      return;
    }
    if (!perQuestion) flushScheduledSave();
    if (isLast) {
      if (data.session.scope === 'roam') {
        setRoamFinish(true);
        return;
      }
      if (perQuestion) setConfirm({ kind: 'complete', unanswered: unansweredCount });
      else setConfirm({ kind: 'submit_paper', unanswered: unansweredCount });
      return;
    }
    goTo(current.position + 1);
  }

  /** 快捷键选选项：按选项字母（A/B/C/D…）走和点击一样的选答案链路 */
  function pickOptionByLabel(label: string) {
    if (!current) return;
    const option = current.options.find((item) => item.label.toUpperCase() === label);
    if (option) selectOption(option.id);
  }

  /** 在卡片上：评级后「提交 / 下一题」= 下一道；最后一张卡就是交卷 */
  function advanceCard() {
    if (!currentCard) return;
    if (!cardRatings[currentCard.cardId]) return;
    const total = dataRef.current?.total ?? currentCard.position;
    if (currentCard.position >= total) setRoamFinish(true);
    else goTo(currentCard.position + 1);
  }

  // 快捷键：字母选项 / 空格提交或下一题 / 方向键翻页 / f 翻卡 / 1·2·3 评级 / g 答题卡
  useShortcuts(
    {
      optionA: () => pickOptionByLabel('A'),
      optionB: () => pickOptionByLabel('B'),
      optionC: () => pickOptionByLabel('C'),
      optionD: () => pickOptionByLabel('D'),
      confirm: () => {
        if (currentCard) advanceCard();
        else void handleNext();
      },
      prev: () => {
        if (currentCard) {
          if (currentCard.position > 1) goTo(currentCard.position - 1);
          return;
        }
        if (current) goTo(current.position - 1);
      },
      next: () => {
        if (currentCard) {
          advanceCard();
          return;
        }
        if (!current) return;
        const total = dataRef.current?.total ?? 1;
        if (current.position < total) goTo(current.position + 1);
      },
      sheet: () => setCardOpen(true),
      flip: () => setCardRevealed((value) => !value),
      rateAgain: () => currentCard && void rateCard(currentCard.cardId, 'again'),
      rateHard: () => currentCard && void rateCard(currentCard.cardId, 'hard'),
      rateGood: () => currentCard && void rateCard(currentCard.cardId, 'good'),
    },
    !cardOpen && !confirm,
  );

  /** 卡也能收藏：和题目收藏一样写在卡片上，漫游、知识点两处看到的是同一个状态 */
  async function toggleCardFavorite(cardId: number) {
    if (cardFavoriteBusy) return;
    const card = (dataRef.current?.cards ?? []).find((item) => item.cardId === cardId);
    const next = !card?.favorite;
    setCardFavoriteBusy(true);
    const patchCards = (favorite: boolean) =>
      setData((prev) =>
        prev
          ? { ...prev, cards: (prev.cards ?? []).map((item) => (item.cardId === cardId ? { ...item, favorite } : item)) }
          : prev,
      );
    patchCards(next);
    try {
      const result = await api.put<{ favorite: boolean; cards?: number[] }>(`/cards/${cardId}/favorite`, { favorite: next });
      patchCards(result.favorite);
      show(result.favorite ? '已收藏这个知识点' : '已取消收藏', 'success');
    } catch (err) {
      patchCards(!next);
      show((err as Error).message, 'error');
    } finally {
      setCardFavoriteBusy(false);
    }
  }

  /**
   * 卡上自评：和知识点页共用同一套成熟度档位（不会 / 模糊 / 掌握），不影响分数。
   * 一次展示一个 attemptId：同一张重复点只改评级，重新出现时才是一次新作答。
   */
  async function rateCard(cardId: number, rating: CardRating) {
    setCardRatingBusy(true);
    try {
      const position = currentCard?.position ?? 0;
      const sessionId = dataRef.current?.session.id ?? 0;
      await api.post(`/cards/${cardId}/review`, {
        rating,
        host: 'roam',
        attemptId: `roam:${sessionId}:${cardId}:${position}`,
      });
      setCardRatings((prev) => ({ ...prev, [cardId]: rating }));
      show(`已记「${rating === 'again' ? '不会' : rating === 'hard' ? '模糊' : '掌握'}」`, 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setCardRatingBusy(false);
    }
  }

  /** 漫游一组做完：再来一组（按原条件再抽 33 题，接着往后排） */
  async function continueRoam() {
    setBusy('append');
    try {
      flushScheduledSave();
      await flushAllDrafts().catch(() => undefined);
      const before = dataRef.current?.index?.length ?? 0;
      const result = await api.post<{ added: number; view: PracticeView }>(
        `/practice-sessions/${sessionId}/append`,
        { count: 33 },
      );
      if (result.added === 0) {
        setRoamFinish(false);
        show('符合条件的题已经全部刷完了', 'error');
        return;
      }
      // 走 loadPage 而不是直接 applyView：它会把新一批和已加载的题合并，
      // 否则回头翻前面的题会因为 questions 被换掉而空白
      await loadPage(before);
      setRoamFinish(false);
      goTo(before + 1);
    } catch (err) {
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

  /** 填空自评：只改这一题的判定，不新增作答历史 */
  const gradeCurrent = useCallback(
    async (result: 'correct' | 'wrong') => {
      const question = currentQuestionRef.current;
      if (!question || selfGradeBusy) return;
      setSelfGradeBusy(true);
      try {
        const response = await api.post<{
          view?: PracticeView;
          result?: 'correct' | 'wrong';
          needsSelfGrade?: boolean;
        }>(`/practice-sessions/${sessionId}/questions/${question.id}/self-grade`, { result });
        const graded = response?.result ?? result;
        if (response?.view) {
          applyView({ ...response.view });
        } else {
          const view = dataRef.current;
          if (view) {
            const next: PracticeView = {
              ...view,
              questions: view.questions.map((item) =>
                item.id === question.id
                  ? {
                      ...item,
                      result: graded,
                      needsSelfGrade: response?.needsSelfGrade ?? false,
                      awardedScore: graded === 'correct' ? item.score : 0,
                    }
                  : item,
              ),
            };
            dataRef.current = next;
            setData(next);
          }
        }
        confirmToneSuppressed();
        show(graded === 'correct' ? '已记为“我写对了”' : '已记为“我写错了”', 'success');
      } catch (err) {
        show((err as Error).message, 'error');
      } finally {
        setSelfGradeBusy(false);
      }
    },
    [applyView, selfGradeBusy, sessionId, setData, show],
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

  const paused = initialized && data?.session.status === 'in_progress' && timer !== null && !timer.running;
  /**
   * 顶部栏：题目、知识点卡两个页面共用同一份（计时 / 暂停 / 收藏 / 更多设置）。
   * 切换题目↔卡时只有中间内容变，顶栏一动不动。
   */
  /** 弹层：交卷/完成/放弃/暂停 + 本组完成（题目页和知识点卡页共用） */
  const renderOverlays = () => {
    const session = data!.session;
    const total = data!.total ?? data!.questions.length;
    return (
      <>
            <Modal
              open={roamFinish}
              onClose={() => setRoamFinish(false)}
              title="本轮已完成"
              footer={
                <div className="flex w-full gap-2">
                  <Button variant="secondary" onClick={() => setRoamFinish(false)} className="h-11 flex-1">
                    结束本轮
                  </Button>
                  <Button onClick={() => void continueRoam()} loading={busy === 'append'} className="h-11 flex-[1.4] font-semibold">
                    继续下一轮
                  </Button>
                </div>
              }
            >
              <div className="space-y-2 pb-1">
                <p className="text-label text-foreground">
                  共 {total} 题，已答 {total - unansweredCount} 题。
                </p>
                <p className="text-meta leading-5 text-muted-foreground">
                  继续将按相同条件再抽取 33 题。
                </p>
                <Button
                  onClick={() => {
                    setRoamFinish(false);
                    setConfirm({ kind: session.feedback === 'per_question' ? 'complete' : 'submit_paper', unanswered: unansweredCount });
                  }}
                  className="mt-1 h-11 w-full font-semibold"
                >
                  提交并看解析
                </Button>
              </div>
            </Modal>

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
      </>
    );
  };

  const renderHeader = (opts: {
    favorite: boolean;
    favoriteBusy?: boolean;
    favoriteLabel: string;
    onToggleFavorite: () => void;
  }) => {
    const { favorite, favoriteBusy, favoriteLabel, onToggleFavorite } = opts;
    const session = data!.session;
    return (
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
            <span
              role="timer"
              aria-live="off"
              title="已用时间"
              className="shrink-0 whitespace-nowrap text-body font-medium tabular-nums tracking-tight text-foreground"
            >
              <ElapsedTimer timer={timer} />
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
              aria-label={favorite ? '取消收藏' : favoriteLabel}
              aria-pressed={favorite}
              title={favorite ? '取消收藏' : favoriteLabel}
              onClick={onToggleFavorite}
              disabled={favoriteBusy}
              className="size-8"
            >
              <Star
                className={cn('size-4', favorite ? 'fill-current text-foreground' : 'text-muted-foreground')}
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
    );
  };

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
  // 混排到知识点卡：只读一页，翻面看答案，不判分、不自评
  if (data && currentCard) {
    const cardSession = data.session;
    const cardTotal = data.total ?? currentCard.position;
    const cardLast = currentCard.position >= cardTotal;
    return (
      <div className="app-bg">
        <div className="app-shell-raised min-h-0">
          <div className="mx-auto flex h-dvh w-full flex-col overflow-hidden sm:h-[calc(100dvh-80px)]">
            {renderHeader({
              favorite: !!currentCard.favorite,
              favoriteBusy: cardFavoriteBusy,
              favoriteLabel: '收藏这个知识点',
              onToggleFavorite: () => void toggleCardFavorite(currentCard.cardId),
            })}

            <div className="flex min-h-0 flex-1 flex-col px-3.5">
              <CardFace
                card={currentCard}
                revealed={cardRevealed}
                flippable
                onToggle={() => setCardRevealed((value) => !value)}
                className="mt-0"
                actions={
                  <CardRatingButtons
                    value={cardRatings[currentCard.cardId] ?? null}
                    busy={cardRatingBusy}
                    onRate={(rating) => void rateCard(currentCard.cardId, rating)}
                  />
                }
              />
            </div>

            <div className="shrink-0 px-3.5 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
              <div className="app-card flex items-stretch gap-2 p-2">
                <div className="flex flex-1 items-stretch gap-2">
                  <button
                    type="button"
                    disabled={currentCard.position <= 1}
                    onClick={() => goTo(currentCard.position - 1)}
                    className="flex h-12 flex-1 items-center justify-center rounded-lg border border-border text-label font-medium text-foreground transition-colors hover:text-foreground disabled:cursor-default disabled:text-muted-foreground/40"
                  >
                    上一道
                  </button>
                  <button
                    type="button"
                    onClick={() => setCardOpen(true)}
                    className="flex h-12 flex-1 items-center justify-center rounded-lg border border-border text-label font-medium text-foreground transition-colors hover:text-foreground"
                  >
                    答题卡
                  </button>
                </div>
                <button
                  type="button"
                  disabled={!cardRatings[currentCard.cardId]}
                  onClick={() => (cardLast ? setRoamFinish(true) : goTo(currentCard.position + 1))}
                  className="btn-ink flex h-12 flex-1 items-center justify-center rounded-lg text-body font-semibold transition-opacity disabled:opacity-40"
                >
                  {cardLast ? '提交试卷' : '下一道'}
                </button>
              </div>
            </div>
          </div>
        </div>

        <AnswerCard
          open={cardOpen}
          onClose={() => setCardOpen(false)}
          questions={sheetQuestions}
          cards={sheetCards(data.index)}
          currentPosition={currentCard.position}
          currentId={0}
          reveal={false}
          onJump={(position) => goTo(position)}
          feedback={cardSession.feedback}
          onRequestSubmitPaper={() => {
            setCardOpen(false);
            setConfirm({ kind: 'submit_paper', unanswered: unansweredCount });
          }}
          busy={busy === 'paper'}
        />

        {renderOverlays()}
      </div>
    );
  }
  if (!data || !current) return null;

  const blankCount = blankCountOf(current);
  const isBlank = blankCount > 0;
  const blankValues = isBlank ? asTextAnswer(answers[current.id]) : [];
  // 选择/判断题的选项 id；填空题不走这条
  const answer = isBlank ? [] : asOptionAnswer(answers[current.id]);
  const answerReady = isBlank ? blanksFilled(blankValues, blankCount) : answer.length > 0;
  const reveal = !!current.reveal;
  const locked = current.submitted || data.session.status !== 'in_progress';
  const selfAllowed = reveal && (data.session.status === 'completed' || data.session.feedback === 'per_question');
  const conflict = conflicts[current.id];
  const session = data.session;
  /** 填空题已提交但还没自评对错（needsSelfGrade 为 false 后按钮消失） */
  const selfGradePending =
    isBlank &&
    !!current.submitted &&
    (current.needsSelfGrade ?? (current.result !== 'correct' && current.result !== 'wrong'));
  const referenceList = (current.referenceAnswer ?? []).map((item) => String(item));
  const referenceText = referenceList.filter((item) => item.trim() !== '').join('；');

  const labelsFor = (ids: number[] | undefined) => {
    const list = (ids ?? []).map((id) => current.options.find((option) => option.id === id)?.label ?? '?');
    return list.length ? list.sort().join('、') : '未选择';
  };

  /** 答案描述：填空看文本，选择题看选项字母 */
  const describeAnswer = (value: AnswerValue | undefined) =>
    isBlank ? blankAnswerText(value) : labelsFor(asOptionAnswer(value));

  const firstQuestion = current.position <= 1;
  const total = data.total ?? data.questions.length;
  // 底栏主按钮：填空题全部空非空才是「提交答案」，否则是「跳过本题」
  const primaryLabel = (() => {
    if (busy === 'question' || busy === 'paper') return '提交中…';
    if (session.feedback === 'per_question') {
      if (!current.submitted) {
        if (answerReady) return isBlank ? '提交答案' : '提交解析';
        return isBlank ? '跳过本题' : '下一题';
      }
      return current.position >= total ? '完成练习' : '下一题';
    }
    if (isBlank && !answerReady && current.position < total) return '跳过本题';
    return current.position >= total ? '提交' : '下一题并保存';
  })();

  return (
    <div className="app-bg">
      <div className="app-shell-raised min-h-0">
        <div className="mx-auto flex h-dvh w-full flex-col overflow-hidden sm:h-[calc(100dvh-80px)]">
          {renderHeader({
            favorite: !!current.favorite,
            favoriteBusy,
            favoriteLabel: '收藏这道题',
            onToggleFavorite: () => void toggleFavorite(),
          })}

          <div className="app-card mx-3.5 flex min-h-[170px] flex-1 flex-col overflow-hidden">
            <div className="flex shrink-0 items-center justify-between gap-3 text-meta text-muted-foreground">
              <span>
                {isBlank ? '填空题' : current.type === 'single' ? '单选题' : '多选题'} · {current.score} 分
              </span>
              <span
                className="shrink-0 tabular-nums"
                title={current.originalNumber !== current.position ? `原卷第 ${current.originalNumber} 题` : undefined}
              >
                {current.position} / {total}
              </span>
            </div>

            <OverlayScroll scrollRef={stemScrollRef} className="mt-2 min-h-0 flex-1" innerClassName="pr-0.5">
              {isBlank ? (
                <BlankStem
                  stem={current.stem}
                  blankCount={blankCount}
                  values={blankValues}
                  locked={locked}
                  graded={reveal && !selfGradePending ? current.result ?? null : null}
                  onChange={setBlankValue}
                  onKeyDown={handleBlankKeyDown}
                  registerInput={(index, element) => {
                    blankInputsRef.current[index] = element;
                  }}
                />
              ) : (
                <div className="reading-question text-foreground" data-stem>
                  <MathText text={current.stem} />
                </div>
              )}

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
                    <RevealStat
                      label="正确答案"
                      value={isBlank ? undefined : labelsFor(current.correctOptionIds)}
                      tone="correct"
                    >
                      {isBlank ? (
                        referenceList.some((item) => item.trim() !== '') ? (
                          <span className="inline-flex flex-wrap items-baseline justify-center gap-x-1 gap-y-0.5">
                            {referenceList.map((item, index) => (
                              <span key={index} className="inline-flex items-baseline gap-0.5">
                                {referenceList.length > 1 ? (
                                  <span className="text-meta text-muted-foreground">{index + 1}.</span>
                                ) : null}
                                <MathText text={item || '（空）'} />
                              </span>
                            ))}
                          </span>
                        ) : (
                          '未设置'
                        )
                      ) : null}
                    </RevealStat>
                    <RevealStat label="我的答案" value={describeAnswer(current.answer)} />
                    <RevealStat
                      label="我的自评"
                      value={current.selfLevel ? SELF_LEVEL_LABELS[current.selfLevel] : '—'}
                    />
                    <RevealStat label="其他" value="—" />
                  </div>

                  {isBlank ? (
                    <div className="mt-3 rounded-lg border border-border bg-muted/40 px-3 py-2">
                      <div className="text-meta text-muted-foreground">参考答案</div>
                      <div className="reading-sm mt-0.5 whitespace-pre-wrap text-foreground">
                        {referenceList.some((item) => item.trim() !== '')
                          ? referenceList.map((item, index) => (
                              <span key={index} className="mr-2 inline-flex items-baseline gap-1">
                                {referenceList.length > 1 ? (
                                  <span className="text-meta text-muted-foreground">{index + 1}.</span>
                                ) : null}
                                <MathText text={item || '（空）'} />
                              </span>
                            ))
                          : '暂无参考答案'}
                      </div>
                      {selfGradePending ? (
                        <SelfGradeButtons
                          busy={selfGradeBusy}
                          onGrade={(result) => void gradeCurrent(result)}
                        />
                      ) : null}
                    </div>
                  ) : null}

                  <QuestionAnalysis question={current} />

                  {relatedCards.length > 0 ? (
                    <div className="mt-4">
                      <div className="text-label font-medium text-foreground">我的知识点</div>
                      <div className="mt-2 space-y-2">
                        {relatedCards.map((card) => (
                          <RelatedCard key={card.id} card={card} />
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

          {!isBlank || conflict ? (
          <div className="mt-auto shrink-0 px-3.5 pt-3">
            <div className="app-card">
            {!isBlank && current.options.length > 0 ? (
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
                    <span className="reading-option min-w-0 flex-1 text-foreground">
                      <MathText text={option.content} />
                    </span>
                    {reveal && isWrongSelected ? (
                      <span className="shrink-0 text-meta text-muted-foreground">已选</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            ) : null}

            {conflict ? (
              <div className="mt-4 rounded-lg border border-border bg-muted/40 px-3.5 py-3 text-meta leading-5">
                <p className="font-medium text-foreground">草稿已在其他设备更新</p>
                <p className="mt-0.5 text-muted-foreground">
                  服务器 {describeAnswer(conflict.serverAnswer)} · 本机 {describeAnswer(conflict.localAnswer)}
                </p>
                <div className="mt-2 flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      // 保留本机草稿：把本机答案重新落一次，冲掉冲突状态
                      void saveNowRef.current(current.id, conflict.localAnswer);
                      setConflicts((prev) => {
                        const next = { ...prev };
                        delete next[current.id];
                        return next;
                      });
                    }}
                  >
                    保留本机
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      // 用服务器那份：答案、草稿版本一起换掉
                      answersRef.current[current.id] = conflict.serverAnswer;
                      serverDraftsRef.current[current.id] = conflict.serverAnswer;
                      versionsRef.current[current.id] = conflict.serverVersion;
                      setAnswers({ ...answersRef.current });
                      setConflicts((prev) => {
                        const next = { ...prev };
                        delete next[current.id];
                        return next;
                      });
                      setQuestionStatus(current.id, 'saved');
                    }}
                  >
                    用服务器的
                  </Button>
                </div>
              </div>
            ) : null}
            </div>
          </div>
          ) : null}

          {session.status === 'in_progress' ? (
            <div className="shrink-0 px-3.5 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
              <div className="app-card flex items-stretch gap-2 p-2">
                <div className="flex flex-1 items-stretch gap-2">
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
                </div>
                <button
                  type="button"
                  disabled={busy !== null || paused}
                  onClick={() => void handleNext()}
                  className="btn-ink flex h-12 flex-1 items-center justify-center rounded-lg text-body font-semibold transition-opacity disabled:opacity-40"
                >
                  {primaryLabel}
                </button>
              </div>
            </div>
          ) : null}

          <AnswerCard
            open={cardOpen}
            onClose={() => setCardOpen(false)}
            questions={sheetQuestions}
            cards={sheetCards(data.index)}
            currentPosition={current.position}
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

          {renderOverlays()}
        </div>
      </div>
    </div>
  );
}

/**
 * 题目下方的「我的知识点」：比 CardFace 轻，直接摊开内容。
 * compare 卡的分条按选项样式排（label + 内容），trap 卡露出判断与解释，
 * 不再只显示 title + back 导致内容看起来是空的；所有文本都走 richText，**加粗** 才会生效。
 */
function RelatedCard({ card }: { card: Card }) {
  const title = card.title || card.front;
  const cloze = card.clozeText.replace(/\{\{([^}]+)\}\}/g, '$1');
  const hasCompare = card.compare.length > 0;
  const trap = card.trap;
  return (
    <div className="rounded-lg border border-border bg-muted/30 px-3 py-2">
      {title ? <div className="text-label font-medium text-foreground">{richText(title)}</div> : null}

      {hasCompare ? (
        <div className="mt-1.5 space-y-1.5">
          {card.compare.map((item, index) => (
            <div key={index} className="flex gap-2 text-meta leading-5">
              <span className="shrink-0 font-medium text-foreground">{richText(item.label)}</span>
              <span className="min-w-0 flex-1 text-muted-foreground">{richText(item.content)}</span>
            </div>
          ))}
        </div>
      ) : null}

      {trap ? (
        <div className="mt-1.5 space-y-1 text-meta leading-5 text-muted-foreground">
          <p>{richText(trap.statement)}</p>
          <p>
            <span className={cn('font-medium', trap.verdict === '正确' ? 'text-success' : 'text-destructive')}>
              {trap.verdict}
            </span>
            {trap.explanation ? <span className="ml-1">{richText(trap.explanation)}</span> : null}
          </p>
          {trap.correction ? <p className="text-foreground">{richText(trap.correction)}</p> : null}
        </div>
      ) : null}

      {!hasCompare && !trap ? (
        <p className="reading-sm mt-1 whitespace-pre-wrap text-muted-foreground">
          {richText(card.type === 'cloze' ? cloze : card.back)}
        </p>
      ) : null}
    </div>
  );
}

/**
 * 计时数字单独成组件：只有它自己每 500ms 重渲染，
 * 不会带着题干/选项/解析整页重算（KaTeX 也在这棵子树里）。
 */
function ElapsedTimer({ timer }: { timer: LocalTimer | null }) {
  const [clock, setClock] = useState(Date.now());

  useEffect(() => {
    setClock(Date.now());
  }, [timer?.syncedAt, timer?.running]);

  useEffect(() => {
    if (!timer?.running) return;
    const interval = window.setInterval(() => setClock(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [timer?.running]);

  const elapsed = timer ? timer.elapsedMs + (timer.running ? Math.max(0, clock - timer.syncedAt) : 0) : 0;
  return <>{fmtDuration(elapsed)}</>;
}

function RevealStat({
  label,
  value,
  tone,
  children,
}: {
  label: string;
  value?: string;
  tone?: 'correct';
  children?: ReactNode;
}) {
  return (
    <div className="px-1">
      <div className="text-meta text-muted-foreground">{label}</div>
      <div
        className={cn(
          'mt-0.5 text-label font-semibold tabular-nums',
          !children && 'truncate',
          tone === 'correct' ? 'text-success' : 'text-foreground',
        )}
      >
        {children ?? value}
      </div>
    </div>
  );
}

/**
 * 填空题题干：把 `______` 原位换成输入框，其余文字照常走 MathText。
 * 输入框宽度随内容变宽（field-sizing: content），不支持的浏览器用 size 兜底。
 */
function BlankStem({
  stem,
  blankCount,
  values,
  locked,
  graded,
  onChange,
  onKeyDown,
  registerInput,
}: {
  stem: string;
  blankCount: number;
  values: string[];
  locked: boolean;
  graded: 'correct' | 'wrong' | 'unanswered' | null;
  onChange: (index: number, value: string) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>, index: number) => void;
  registerInput: (index: number, element: HTMLInputElement | null) => void;
}) {
  const parts = splitBlanks(stem);
  let blankIndex = -1;
  return (
    <div className="reading-question text-foreground" data-stem data-blank-stem>
      {parts.map((part, partIndex) => {
        if (!part.blank) return <MathText key={`part-${partIndex}`} text={part.text} />;
        blankIndex += 1;
        const index = blankIndex;
        if (index >= blankCount) {
          // 题干里的空位比服务端给的空数多时，多出来的下划线按文本显示
          return <span key={`part-${partIndex}`}>{part.text}</span>;
        }
        const value = values[index] ?? '';
        return (
          <input
            key={`blank-${index}`}
            ref={(element) => registerInput(index, element)}
            data-blank-input
            data-blank-index={index}
            aria-label={`第 ${index + 1} 空`}
            value={value}
            size={Math.max(4, value.length + 2)}
            disabled={locked}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(event) => onChange(index, event.target.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            style={{ fieldSizing: 'content', minWidth: '3.2em' } as CSSProperties}
            className={cn(
              'mx-0.5 inline-block max-w-full rounded-md border bg-muted/40 px-1.5 py-0 text-center align-baseline leading-[1.45] text-foreground outline-none transition-colors',
              'focus:border-foreground focus:bg-card focus-visible:outline-none',
              locked && 'cursor-default',
              graded === 'correct'
                ? 'border-success/60 bg-success-soft'
                : graded === 'wrong'
                  ? 'border-destructive/60 bg-destructive-soft'
                  : 'border-border',
            )}
          />
        );
      })}
    </div>
  );
}
