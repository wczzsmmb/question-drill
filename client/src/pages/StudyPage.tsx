import { useShortcuts } from '../hooks/use-shortcuts';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Check, ChevronLeft, MoreVertical, Star } from 'lucide-react';
import { api, qs } from '../api/client';
import { Button } from '../components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/states';
import { READING_FONT_LABELS, useSettings, type ReadingFont } from '../context/SettingsContext';
import { cn } from '../lib/cn';
import { CardFace, CardRatingButtons } from '../components/CardFace';
import {
  CARD_TYPE_LABELS,
  type Card,
  type CardRating,
  type FavoriteResult,
  type StudyAttemptResult,
  type StudyNextResult,
  type StudySessionInfo,
} from '../types';

/** 场上正在看的一张：一次展示 = 一个 attemptId */
interface Served {
  card: Card;
  attemptId: string;
  kind: 'forward' | 'lookback';
  shown: number;
}

/** 出处：「肖八 · 第八套 · 第 32 题」；卷名里「八套卷 / 8套卷」都认，避免误判成肖四 */
function sourceLabel(question: { paperName: string; number: number }): string {
  const name = question.paperName ?? '';
  const set = /(?:八|8)\s*套卷/.test(name) ? '肖八' : /(?:四|4)\s*套卷/.test(name) ? '肖四' : '';
  const parts = name
    .split(/[·・]/)
    .map((part) => part.trim())
    .filter(Boolean);
  const setPart = parts.find((part) => part.length <= 6 && /套|全部/.test(part)) ?? parts[0] ?? '';
  return [set, setPart || '套卷', `第 ${question.number} 题`].filter(Boolean).join(' · ');
}

export default function StudyPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const { readingFont, readingBold, setReadingFont, setReadingBold } = useSettings();
  const [revealed, setRevealed] = useState(false);
  const [ratings, setRatings] = useState<Record<number, CardRating>>({});
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [startedAt] = useState(() => Date.now());
  const lastScrollAt = useRef(0);
  const noteScroll = useCallback(() => {
    lastScrollAt.current = Date.now();
  }, []);

  const scopeParam = searchParams.get('scope') ?? 'all';
  const groupSize = Number(searchParams.get('group') ?? '10') || 0;
  const shuffle = searchParams.get('random') === '1';
  const autoReveal = searchParams.get('reveal') === 'auto';
  const limitMinutes = Number(searchParams.get('minutes') ?? '0') || 0;
  const limitMs = limitMinutes * 60_000;

  /** 发给服务端的范围：同一范围重新进来接着刷（随机顺序也只洗一次） */
  const scope = useMemo(() => {
    const numberOrUndefined = (key: string) => {
      const raw = searchParams.get(key);
      return raw ? Number(raw) : undefined;
    };
    return {
      mode: scopeParam === 'due' ? ('review' as const) : ('study' as const),
      random: shuffle,
      type: searchParams.get('type') ?? undefined,
      excludeTypes: (searchParams.get('excludeTypes') ?? 'compare,trap').split(',').filter(Boolean),
      studyRequirement: searchParams.get('studyRequirement') ?? undefined,
      collectionId: numberOrUndefined('collectionId'),
      paperId: numberOrUndefined('paperId'),
      knowledgePointId: numberOrUndefined('knowledgePointId'),
      source: scopeParam === 'due' ? undefined : searchParams.get('source') ?? undefined,
      favorite: searchParams.get('favorite') === 'true' ? true : undefined,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, scopeParam, shuffle]);

  const [history, setHistory] = useState<Served[]>([]);
  const [cursor, setCursor] = useState(0);
  const [progress, setProgress] = useState({ covered: 0, total: 0, shown: 0, limit: null as number | null });
  const [done, setDone] = useState<null | 'group_full' | 'round_complete' | 'timeout' | 'single'>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [nextError, setNextError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const historyRef = useRef<Served[]>([]);
  const sessionRef = useRef<StudySessionInfo | null>(null);
  const cursorRef = useRef(0);

  const setHistorySafe = useCallback((items: Served[], nextCursor: number) => {
    historyRef.current = items;
    cursorRef.current = nextCursor;
    setHistory(items);
    setCursor(nextCursor);
  }, []);

  const applyCounts = useCallback((result: { round?: { covered: number; total: number }; group?: { shown: number; limit: number | null } }) => {
    setProgress((prev) => ({
      covered: result.round?.covered ?? prev.covered,
      total: result.round?.total ?? prev.total,
      shown: result.group?.shown ?? prev.shown,
      limit: result.group ? result.group.limit : prev.limit,
    }));
  }, []);

  const append = useCallback(
    (result: StudyNextResult) => {
      const item: Served = {
        card: result.card!,
        attemptId: result.attemptId!,
        kind: result.kind ?? 'forward',
        shown: result.group?.shown ?? historyRef.current.length + 1,
      };
      setHistorySafe([...historyRef.current, item], historyRef.current.length);
      setRevealed(autoReveal);
      applyCounts(result);
    },
    [applyCounts, setHistorySafe],
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setDone(null);
    setNextError(null);
    setRatings({});
    setProgress({ covered: 0, total: 0, shown: 0, limit: null });
    setHistorySafe([], 0);
    sessionRef.current = null;

    (async () => {
      if (id) {
        // 单卡：不进批量轮次，评级照旧写成熟度档位
        const card = await api.get<Card>(`/cards/${id}`);
        if (!alive) return;
        setHistorySafe([{ card, attemptId: `single-${card.id}`, kind: 'forward', shown: 1 }], 0);
        setProgress({ covered: card.review.due ? 0 : 1, total: 1, shown: 1, limit: 1 });
        return;
      }
      const started = await api.post<StudySessionInfo>('/study/session', { scope, groupSize });
      if (!alive) return;
      sessionRef.current = started;
      setProgress({ covered: started.covered, total: started.total, shown: 0, limit: started.groupSize || null });
      if (started.total === 0) {
        setDone(started.mode === 'review' ? 'round_complete' : null);
        return;
      }
      const first = await api.get<StudyNextResult>(`/study/next${qs({ sessionId: started.sessionId })}`);
      if (!alive) return;
      if (first.done || !first.card) {
        setDone((first.reason as typeof done) ?? 'round_complete');
        return;
      }
      append(first);
    })()
      .catch((err) => {
        if (alive) setError(err as Error);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, scope, groupSize, reloadToken, append, setHistorySafe]);

  useEffect(() => {
    if (limitMs <= 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [limitMs]);

  const remainingMs = limitMs > 0 ? Math.max(0, limitMs - (now - startedAt)) : 0;
  useEffect(() => {
    if (limitMs > 0 && remainingMs === 0 && !done) setDone('timeout');
  }, [limitMs, remainingMs, done]);

  const current = history[cursor] ?? null;
  const card = current?.card ?? null;
  const isCloze = card?.type === 'cloze';
  const flippable = !autoReveal;

  // 换卡要在 paint 之前收起答案，否则新的一张会先用上一张的「已翻面」渲染一帧（闪一下）
  useLayoutEffect(() => {
    setRevealed(autoReveal);
  }, [card?.id, autoReveal]);

  const tally = useMemo(() => {
    const result: Record<CardRating, number> = { again: 0, hard: 0, good: 0 };
    for (const value of Object.values(ratings)) result[value] += 1;
    return result;
  }, [ratings]);

  /** 一次展示只认一个 attemptId：评级、改评级、补 seen 都走这里 */
  async function submit(served: Served, rating: CardRating | 'seen') {
    if (id) {
      return api.post(`/cards/${served.card.id}/review`, { rating, attemptId: served.attemptId });
    }
    const result = await api.post<StudyAttemptResult>('/study/attempt', {
      sessionId: sessionRef.current!.sessionId,
      attemptId: served.attemptId,
      cardId: served.card.id,
      rating,
    });
    applyCounts(result);
    return result;
  }

  async function rate(rating: CardRating) {
    if (!current) return;
    const previous = ratings[current.card.id];
    if (previous === rating) return;
    setRatings((prev) => ({ ...prev, [current.card.id]: rating }));
    setBusy(true);
    setNextError(null);
    try {
      await submit(current, rating);
    } catch (err) {
      // 失败退回上一次选择，下一次点同一个评级会带上同一个 attemptId 重试
      setRatings((prev) => {
        const next = { ...prev };
        if (previous) next[current.card.id] = previous;
        else delete next[current.card.id];
        return next;
      });
      setNextError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** 下一张：必须先点一个评级（不会 / 模糊 / 掌握），否则不允许往下走 */
  async function next() {
    if (!current || busy) return;
    if (!ratings[current.card.id]) {
      setNextError('先点「不会 / 模糊 / 掌握」，再往下走');
      return;
    }
    setBusy(true);
    setNextError(null);
    try {
      if (id) {
        setDone('single');
        return;
      }
      // 从「上一题」翻回来时先沿历史往前走
      if (cursorRef.current < historyRef.current.length - 1) {
        const target = cursorRef.current + 1;
        cursorRef.current = target;
        setRevealed(autoReveal);
        setCursor(target);
        return;
      }
      const result = await api.get<StudyNextResult>(
        `/study/next${qs({ sessionId: sessionRef.current!.sessionId })}`,
      );
      if (result.done || !result.card) {
        setDone((result.reason as typeof done) ?? 'round_complete');
        return;
      }
      append(result);
    } catch (err) {
      // 失败保留当前位置：这一张还在，重按即可
      setNextError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function prev() {
    if (cursorRef.current === 0) return;
    const target = cursorRef.current - 1;
    cursorRef.current = target;
    setCursor(target);
    setRevealed(autoReveal);
  }

  /** 再来一组：同一轮换一组，覆盖进度不清 */
  async function restart() {
    setDone(null);
    setNextError(null);
    setRatings({});
    setRevealed(autoReveal);
    setHistorySafe([], 0);
    setBusy(true);
    try {
      const started = await api.post<StudySessionInfo>('/study/session', { scope, groupSize });
      sessionRef.current = started;
      setProgress({ covered: started.covered, total: started.total, shown: 0, limit: started.groupSize || null });
      const first = await api.get<StudyNextResult>(`/study/next${qs({ sessionId: started.sessionId })}`);
      if (first.done || !first.card) {
        setDone((first.reason as typeof done) ?? 'round_complete');
        return;
      }
      append(first);
    } catch (err) {
      setNextError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // 快捷键：空格/→ 下一张（必须先评级）、← 上一张、f 翻面、1·2·3 评级
  useShortcuts(
    {
      flip: () => toggle(),
      confirm: () => void next(),
      next: () => void next(),
      prev: () => prev(),
      rateAgain: () => void rate('again'),
      rateHard: () => void rate('hard'),
      rateGood: () => void rate('good'),
    },
    !busy && !done,
  );

  async function toggleFavorite() {
    if (!card) return;
    const cardId = card.id;
    const nextValue = !card.favorite;
    const apply = (value: boolean) => {
      const items = historyRef.current.map((item) =>
        item.card.id === cardId ? { ...item, card: { ...item.card, favorite: value } } : item,
      );
      setHistorySafe(items, cursorRef.current);
    };
    apply(nextValue);
    try {
      const result = await api.put<FavoriteResult>(`/cards/${cardId}/favorite`, { favorite: nextValue });
      const affected = new Set(result.cards);
      if (affected.size > 1) {
        const items = historyRef.current.map((item) =>
          affected.has(item.card.id) ? { ...item, card: { ...item.card, favorite: result.favorite } } : item,
        );
        setHistorySafe(items, cursorRef.current);
      }
    } catch {
      apply(!nextValue);
    }
  }

  const positionLabel = progress.limit
    ? `${cursor + 1}/${progress.limit}`
    : `${progress.covered}/${progress.total || cursor + 1}`;

  const counter = (
    <span className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-label tabular-nums text-foreground">
      {limitMs > 0 ? (
        <>
          <span className={cn('tabular-nums', remainingMs === 0 && 'text-destructive')}>
            {String(Math.floor(remainingMs / 60000)).padStart(2, '0')}:
            {String(Math.floor((remainingMs % 60000) / 1000)).padStart(2, '0')}
          </span>
          <span className="text-border">|</span>
        </>
      ) : null}
      <span>{positionLabel}</span>
    </span>
  );

  const header = (
    <header className="app-card mt-3.5 flex shrink-0 items-center gap-2 px-3.5 py-3">
      <Link
        to="/cards"
        aria-label="返回知识点"
        className="-ml-1 inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground active:scale-95"
      >
        <ChevronLeft className="size-5" strokeWidth={1.8} />
      </Link>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-title font-semibold tracking-tight text-foreground">知识点</h1>
      </div>
      {counter}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={card?.favorite ? '取消收藏' : '收藏这个知识点'}
        aria-pressed={card?.favorite}
        title={card?.favorite ? '取消收藏' : '收藏这个知识点'}
        onClick={() => void toggleFavorite()}
        disabled={!card}
        className="size-8 shrink-0"
      >
        <Star
          className={cn('size-4', card?.favorite ? 'fill-current text-foreground' : 'text-muted-foreground')}
          strokeWidth={1.8}
        />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="显示设置" className="-mr-1 shrink-0">
            <MoreVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem onSelect={(event) => event.preventDefault()} className="flex items-center justify-between gap-3 focus:bg-muted">
            <span className="text-muted-foreground">字号</span>
            <FontStep />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={(event) => event.preventDefault()} className="flex items-center justify-between gap-3 focus:bg-muted">
            <span className="text-muted-foreground">字体</span>
            <span className="flex gap-1">
              {(['song', 'sans', 'kai'] as ReadingFont[]).map((font) => {
                const active = readingFont === font;
                return (
                  <button
                    key={font}
                    type="button"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setReadingFont(font);
                    }}
                    className={cn(
                      'h-7 rounded-md border px-2 text-meta transition-colors',
                      active ? 'border-foreground font-medium text-foreground' : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {READING_FONT_LABELS[font]}
                  </button>
                );
              })}
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={(event) => event.preventDefault()} className="flex items-center justify-between gap-3 focus:bg-muted">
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
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setReadingBold(item.value);
                    }}
                    className={cn(
                      'h-7 rounded-md border px-2 text-meta transition-colors',
                      active ? 'border-foreground font-medium text-foreground' : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );

  const shell = (body: ReactNode) => (
    <div className="app-bg">
      <div className="app-shell-raised">
        <main className="mx-auto flex h-dvh w-full max-w-phone flex-col overflow-hidden px-3.5 sm:h-[calc(100dvh-80px)]">
          {header}
          {body}
        </main>
      </div>
    </div>
  );

  if (loading) {
    return shell(
      <div className="app-card mt-3 flex-1">
        <LoadingState lines={7} />
      </div>,
    );
  }
  if (error) {
    return shell(
      <div className="app-card mt-3 flex-1">
        <ErrorState error={error} onRetry={() => setReloadToken((value) => value + 1)} />
      </div>,
    );
  }
  if (!card && !done) {
    return shell(
      <div className="app-card mt-3 flex-1">
        <EmptyState
          title={scopeParam === 'due' ? '没有到期知识点' : '当前范围没有知识点'}
          action={
            <Button asChild size="sm" variant="secondary">
              <Link to="/cards">返回</Link>
            </Button>
          }
        />
      </div>,
    );
  }
  if (done || !card) {
    const title =
      done === 'round_complete'
        ? '这一轮过完了'
        : done === 'single'
          ? '这张看完了'
          : done === 'timeout'
            ? '时间到，先停在这'
            : '本组完成';
    return shell(
      <div className="app-card mt-3 flex flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Check className="size-5" strokeWidth={2} />
        </div>
        <h2 className="text-heading font-semibold text-foreground">{title}</h2>
        <p className="mt-1 text-label tabular-nums text-muted-foreground">
          不会 {tally.again} · 模糊 {tally.hard} · 掌握 {tally.good}
        </p>
        <p className="mt-1 text-meta tabular-nums text-muted-foreground">
          本轮已覆盖 {progress.covered}/{progress.total} 张
        </p>
        <div className="mt-5 flex gap-2">
          <Button asChild variant="secondary">
            <Link to="/cards">返回知识点</Link>
          </Button>
          {id ? null : (
            <Button onClick={() => void restart()} loading={busy}>
              {done === 'round_complete' ? '再过一轮' : '再来一组'}
            </Button>
          )}
        </div>
      </div>,
    );
  }

  const source = card.questions[0] ? sourceLabel(card.questions[0]) : card.knowledgePoints[0]?.name ?? '';
  const currentRating = ratings[card.id] ?? null;
  const toggle = () => {
    if (Date.now() - lastScrollAt.current < 260) return;
    setRevealed((value) => !value);
  };

  return shell(
    <>
      <CardFace
        className="mt-3"
        card={card}
        revealed={revealed}
        flippable={flippable}
        onToggle={toggle}
        onScroll={noteScroll}
        footer={
          <span className="truncate text-meta text-muted-foreground">{source || CARD_TYPE_LABELS[card.type]}</span>
        }
      />

      <div className="shrink-0 space-y-2 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-3">
        {nextError ? (
          <p className="px-1 text-meta text-destructive">
            {nextError}
            <button type="button" onClick={() => setNextError(null)} className="ml-1.5 underline underline-offset-2">
              知道了
            </button>
          </p>
        ) : null}
        <CardRatingButtons value={currentRating} busy={busy} onRate={(rating) => void rate(rating)} />
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" disabled={cursor === 0} onClick={prev} className="h-11 rounded-xl text-label">
            上一题
          </Button>
          <Button
            type="button"
            onClick={() => void next()}
            loading={busy}
            disabled={!currentRating}
            className="h-11 rounded-xl text-body font-semibold"
          >
            下一题
          </Button>
        </div>
      </div>
    </>,
  );
}

function FontStep() {
  const { settings, setFontSize } = useSettings();
  return (
    <span className="flex items-center gap-0.5">
      <button
        type="button"
        aria-label="减小字号"
        disabled={settings.readingFontSize <= 14}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setFontSize(settings.readingFontSize - 1);
        }}
        className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted disabled:opacity-30"
      >
        −
      </button>
      <span className="min-w-5 text-center text-meta tabular-nums text-muted-foreground">{settings.readingFontSize}</span>
      <button
        type="button"
        aria-label="增大字号"
        disabled={settings.readingFontSize >= 24}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setFontSize(settings.readingFontSize + 1);
        }}
        className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted disabled:opacity-30"
      >
        +
      </button>
    </span>
  );
}
