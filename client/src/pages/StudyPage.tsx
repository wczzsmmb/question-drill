import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Check, ChevronLeft, MoreVertical, Star } from 'lucide-react';
import { api, qs } from '../api/client';
import { Button } from '../components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { OverlayScroll } from '../components/ui/overlay-scroll';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/states';
import { READING_FONT_LABELS, useSettings, type ReadingFont } from '../context/SettingsContext';
import { cn } from '../lib/cn';
import { clozeSegments } from '../lib/cards';
import { richText } from '../components/RichText';
import { CARD_TYPE_LABELS, type Card, type CardRating, type FavoriteResult } from '../types';

const RATINGS: { value: CardRating; label: string }[] = [
  { value: 'again', label: '不会' },
  { value: 'hard', label: '模糊' },
  { value: 'good', label: '掌握' },
];

/** 出处：「肖八 · 第八套 · 第 32 题」；卷名里「八套卷 / 8套卷」都认，避免误判成肖四 */
function sourceLabel(question: { paperName: string; number: number }): string {
  const name = question.paperName ?? '';
  const set = /(?:八|8)\s*套卷/.test(name) ? '肖八' : /(?:四|4)\s*套卷/.test(name) ? '肖四' : '';
  // 卷名是「第一套·肖秀荣 2027 八套卷」，套号在前；取第一段短的当作套号
  const parts = name
    .split(/[·・]/)
    .map((part) => part.trim())
    .filter(Boolean);
  const setPart = parts.find((part) => part.length <= 6 && /套|全部/.test(part)) ?? parts[0] ?? '';
  return [set, setPart || '套卷', `第 ${question.number} 题`].filter(Boolean).join(' · ');
}

/** 答案首句作高亮句，其余为正文 */
function splitAnswer(text: string): [string, string] {
  const trimmed = text.trim();
  const idx = trimmed.indexOf('。');
  if (idx < 0 || idx > 80 || idx === trimmed.length - 1) return [trimmed, ''];
  return [trimmed.slice(0, idx + 1), trimmed.slice(idx + 1).trim()];
}

export default function StudyPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const { readingFont, readingBold, setReadingFont, setReadingBold } = useSettings();
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [ratings, setRatings] = useState<Record<number, CardRating>>({});
  /** 已经按"翻过一张"记过一次的卡，回头再看不再重复计数 */
  const seenRef = useRef<Set<number>>(new Set());
  /** 点过评级的卡（已经有了自己的复习记录，翻页时不再补 seen） */
  const ratedRef = useRef<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [startedAt] = useState(() => Date.now());
  // 记录卡内最后一次滚动时间：用来区分“用户在滚”和“用户想翻牌”
  const lastScrollAt = useRef(0);
  const noteScroll = useCallback(() => {
    lastScrollAt.current = Date.now();
  }, []);

  const scope = searchParams.get('scope') ?? 'all';
  const groupSize = Number(searchParams.get('group') ?? '10') || 0;
  const shuffle = searchParams.get('random') === '1';
  const autoReveal = searchParams.get('reveal') === 'auto';
  const limitMinutes = Number(searchParams.get('minutes') ?? '0') || 0;
  const limitMs = limitMinutes * 60_000;

  const filters = useMemo(
    () => ({
      type: searchParams.get('type') ?? undefined,
      excludeTypes: searchParams.get('excludeTypes') ?? 'compare,trap',
      studyRequirement: searchParams.get('studyRequirement') ?? undefined,
      collectionId: searchParams.get('collectionId') ?? undefined,
      paperId: searchParams.get('paperId') ?? undefined,
      knowledgePointId: searchParams.get('knowledgePointId') ?? undefined,
      source: scope === 'due' ? 'due' : searchParams.get('source') ?? undefined,
      favorite: searchParams.get('favorite') ?? undefined,
    }),
    [searchParams, scope],
  );
  const depsKey = `${id ?? ''}|${searchParams.toString()}`;

  // 分页加载：默认一次只拉 40 张（只刷一组时刚好拉这一组），往后刷到边缘再补一页
  const CHUNK = 40;
  const chunkSize = !shuffle && groupSize > 0 ? groupSize : CHUNK;
  const [deck, setDeck] = useState<Card[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const deckRef = useRef<Card[]>([]);
  const loadingMoreRef = useRef(false);

  const fetchChunk = useCallback(
    async (page: number) => {
      const result = await api.get<{ items: Card[]; total: number }>(
        `/cards${qs({ ...filters, order: 'progress' as const, pageSize: chunkSize, page })}`,
      );
      const items = shuffle ? [...result.items].sort(() => Math.random() - 0.5) : result.items;
      return { items, total: result.total };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [depsKey, chunkSize, shuffle],
  );

  useEffect(() => {
    let alive = true;
    deckRef.current = [];
    setDeck([]);
    setTotal(0);
    setError(null);
    setLoading(true);
    setIndex(0);
    setRevealed(false);
    setRatings({});
    seenRef.current = new Set();
    ratedRef.current = new Set();
    setDone(false);
    (async () => {
      if (id) {
        const card = await api.get<Card>(`/cards/${id}`);
        if (!alive) return;
        deckRef.current = [card];
        setDeck([card]);
        setTotal(1);
        return;
      }
      const first = await fetchChunk(1);
      if (!alive) return;
      deckRef.current = first.items;
      setDeck(first.items);
      setTotal(first.total);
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
  }, [depsKey, reloadToken, fetchChunk, id]);

  useEffect(() => {
    if (limitMs <= 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [limitMs]);

  const remainingMs = limitMs > 0 ? Math.max(0, limitMs - (now - startedAt)) : 0;

  useEffect(() => {
    if (limitMs > 0 && remainingMs === 0 && !done) setDone(true);
  }, [limitMs, remainingMs, done]);

  const target = useMemo(() => {
    if (id) return 1;
    const known = total || deck.length;
    return groupSize > 0 ? Math.min(known, groupSize) : known;
  }, [id, total, deck.length, groupSize]);
  const cards = useMemo(() => deck.slice(0, target), [deck, target]);
  const card = cards[index] ?? null;

  const isCloze = card?.type === 'cloze';
  /** 直接显示答案时不做翻转：卡片就是答案，点击不再翻面（挖空卡仍要点击揭示） */
  const flippable = !autoReveal;

  // 换卡时回到“没翻开”的状态（挖空卡默认遮住挖空处）
  useEffect(() => {
    setRevealed(autoReveal);
  }, [card?.id, autoReveal]);

  const tally = useMemo(() => {
    const result: Record<CardRating, number> = { again: 0, hard: 0, good: 0 };
    for (const value of Object.values(ratings)) result[value] += 1;
    return result;
  }, [ratings]);

  async function rate(rating: CardRating) {
    if (!card) return;
    ratedRef.current.add(card.id);
    const current = ratings[card.id];
    if (current === rating) return;
    setRatings((prev) => ({ ...prev, [card.id]: rating }));
    setBusy(true);
    try {
      await api.post(`/cards/${card.id}/review`, { rating });
    } catch {
      /* 断网时保留本机选择 */
    } finally {
      setBusy(false);
    }
  }

  /** 往后补一页：只在快刷到末尾时才拉，不阻塞当前这张卡 */
  async function loadMore() {
    if (id || loadingMoreRef.current) return;
    const current = deckRef.current;
    if (total > 0 && current.length >= total) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = Math.floor(current.length / chunkSize) + 1;
      const result = await fetchChunk(page);
      if (result.items.length === 0) {
        setTotal(current.length);
        return;
      }
      const merged = [...current, ...result.items];
      deckRef.current = merged;
      setDeck(merged);
      setTotal(result.total);
    } catch {
      /* 断网/超时：保留已加载的，下次 next 再试 */
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }

  /** 翻到下一张也算复习过一次（没点评级时补一条 seen 记录） */
  function countAdvance(currentCard: Card | null | undefined) {
    if (!currentCard) return;
    if (ratedRef.current.has(currentCard.id) || ratings[currentCard.id]) return; // 评级那条记录就算数了
    if (seenRef.current.has(currentCard.id)) return;
    seenRef.current.add(currentCard.id);
    api.post(`/cards/${currentCard.id}/review`, { rating: 'seen' }).catch(() => {
      /* 断网时先本地放行，下次进来还会再抽到 */
    });
  }

  async function next() {
    countAdvance(card);
    const nextIndex = index + 1;
    if (nextIndex < cards.length) {
      setIndex(nextIndex);
      // 剩不到 8 张就在后台预取下一页，刷起来感觉不到加载
      if (cards.length - nextIndex <= 8 && deckRef.current.length < target) void loadMore();
      return;
    }
    if (cards.length >= target) {
      setDone(true);
      return;
    }
    await loadMore();
    if (deckRef.current.length > nextIndex) setIndex(nextIndex);
    else setDone(true);
  }

  function prev() {
    if (index === 0) return;
    setIndex((value) => value - 1);
  }

  async function toggleFavorite() {
    if (!card) return;
    const cardId = card.id;
    const next = !card.favorite;
    const apply = (value: boolean) => {
      const items = deckRef.current.map((item) => (item.id === cardId ? { ...item, favorite: value } : item));
      deckRef.current = items;
      setDeck(items);
    };
    apply(next);
    try {
      const result = await api.put<FavoriteResult>(`/cards/${cardId}/favorite`, { favorite: next });
      // 连带收藏：同一题的其它知识点也会跟着变
      const affected = new Set(result.cards);
      if (affected.size > 1) {
        const items = deckRef.current.map((item) =>
          affected.has(item.id) ? { ...item, favorite: result.favorite } : item,
        );
        deckRef.current = items;
        setDeck(items);
      }
    } catch {
      apply(!next);
    }
  }

  async function restart() {
    setDone(false);
    setIndex(0);
    setRevealed(autoReveal);
    setRatings({});
    seenRef.current = new Set();
    ratedRef.current = new Set();
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      // 重新拉第一页：刚评过级的卡已经沉到队尾，这一页自然就是下一批
      const first = await fetchChunk(1);
      deckRef.current = first.items;
      setDeck(first.items);
      setTotal(first.total);
    } catch {
      /* 失败就留在完成页 */
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }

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
      <span>
        {cards.length === 0 ? 0 : index + 1}/{target || cards.length}
      </span>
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
  if (cards.length === 0) {
    return shell(
      <div className="app-card mt-3 flex-1">
        <EmptyState
          title={scope === 'due' ? '没有到期知识点' : '当前范围没有知识点'}
          action={
            <Button asChild size="sm" variant="secondary">
              <Link to="/cards">返回</Link>
            </Button>
          }
        />
      </div>,
    );
  }
  if (done) {
    return shell(
      <div className="app-card mt-3 flex flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Check className="size-5" strokeWidth={2} />
        </div>
        <h2 className="text-heading font-semibold text-foreground">本组完成</h2>
        <p className="mt-1 text-label tabular-nums text-muted-foreground">
          不会 {tally.again} · 模糊 {tally.hard} · 掌握 {tally.good}
        </p>
        <div className="mt-5 flex gap-2">
          <Button asChild variant="secondary">
            <Link to="/cards">返回知识点</Link>
          </Button>
          <Button onClick={() => void restart()}>再来一组</Button>
        </div>
      </div>,
    );
  }
  if (!card) return null;

  const cloze = card.type === 'cloze' ? clozeSegments(card.clozeText) : [];
  const [answerLead, answerRest] = card.type === 'qa' ? splitAnswer(card.back) : ['', ''];
  const question = card.type === 'qa' || card.type === 'compare' ? card.front || card.title : card.title;
  const source = card.questions[0] ? sourceLabel(card.questions[0]) : card.knowledgePoints[0]?.name ?? '';
  const currentRating = ratings[card.id] ?? null;
  const toggle = () => {
    // iOS 点一下只是“停住惯性滚动”也会补发 click，刚滚完的 260ms 内不翻转
    if (Date.now() - lastScrollAt.current < 260) return;
    setRevealed((value) => !value);
  };

  // 正面（未翻）：只有题目，居中；不再重复显示自动生成的标题（挖空卡的标题就是正文前缀）
  const frontFace = (
    <div className="flex w-full flex-col items-center">
      <div className="reading reading-strong w-full whitespace-pre-wrap text-center text-foreground">
        {richText(question)}
        {card.type === 'trap' && card.trap ? <span>“{richText(card.trap.statement)}”</span> : null}
      </div>
    </div>
  );

  // 背面（翻后）：题目在上、内容在下，整体靠左，中间一条横线分隔
  const backStem =
    card.type === 'cloze'
      ? ''
      : card.type === 'trap' && card.trap?.statement
        ? `“${card.trap.statement}”`
        : question;

  const backFace = (
    // 题干和正文是一个整体：题干贴着自己下面那块的上沿，整块在卡片里垂直居中
    <div className="flex min-h-full w-full flex-col justify-center gap-3 text-left">
      {backStem ? (
        <p className="reading-sm w-full shrink-0 whitespace-pre-wrap border-b border-border pb-2.5 text-left font-medium text-foreground">
          {richText(backStem)}
        </p>
      ) : null}
      <div className="flex flex-col gap-3">
      {card.type === 'qa' && answerRest ? (
        <>
          <p className="reading reading-strong w-full whitespace-pre-wrap text-left text-[calc(var(--reading-size)+1px)] text-foreground">
            {richText(answerLead)}
          </p>
          <p className="reading w-full whitespace-pre-wrap text-left text-foreground">{richText(answerRest)}</p>
        </>
      ) : null}
      {card.type === 'qa' && !answerRest ? (
        <p className="reading w-full whitespace-pre-wrap text-left text-foreground">{richText(answerLead)}</p>
      ) : null}
      {card.type === 'compare' ? (
        <div className="w-full divide-y divide-border">
          {card.compare.map((item, i) => (
            <div key={i} className="py-3 text-left first:pt-0 last:pb-0">
              <div className="reading reading-strong text-left text-foreground">{richText(item.label)}</div>
              <p className="reading-sm mt-1 whitespace-pre-wrap text-left text-foreground">{richText(item.content)}</p>
            </div>
          ))}
        </div>
      ) : null}
      {card.type === 'trap' && card.trap ? (
        <div className="flex w-full flex-col gap-2 text-left">
          <p className="reading reading-strong text-left text-foreground">{richText(card.trap.verdict)}</p>
          <p className="reading-sm whitespace-pre-wrap text-left text-foreground">{richText(card.trap.explanation)}</p>
          {card.trap.correction ? (
            <p className="text-left text-label leading-6 text-muted-foreground">{richText(card.trap.correction)}</p>
          ) : null}
        </div>
      ) : null}
      </div>
    </div>
  );

  return shell(
    <>
      <div className="app-card mt-3 flex min-h-0 flex-1 flex-col overflow-hidden p-0">
        <div className="relative min-h-0 flex-1 [perspective:1600px]">
          <div
            role={flippable ? 'button' : undefined}
            tabIndex={flippable ? 0 : undefined}
            aria-label={flippable ? (revealed ? '收起答案' : '查看答案') : undefined}
            onClick={flippable ? toggle : undefined}
            onKeyDown={
              flippable
                ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      toggle();
                    }
                  }
                : undefined
            }
            className={cn(
              'absolute inset-0 h-full w-full [transform-style:preserve-3d] focus-visible:outline-none',
              flippable && 'cursor-pointer transition-transform duration-500',
              flippable && revealed && !isCloze && '[transform:rotateY(180deg)]',
            )}
          >
            {/* 正面：没翻之前题目居中 */}
            <span
              className={cn(
                'absolute inset-0 flex flex-col rounded-2xl bg-card p-6 [backface-visibility:hidden]',
                isCloze && '[backface-visibility:visible]',
              )}
            >
              <OverlayScroll className="w-full flex-1" innerClassName="px-1" onScroll={noteScroll}>
                {isCloze ? (
                  <div className="flex min-h-full w-full flex-col justify-center">
                    <p
                      className={cn(
                        'reading whitespace-pre-wrap text-foreground',
                        revealed || !flippable ? 'text-left' : 'text-center',
                      )}
                    >
                      {cloze.map((segment, i) =>
                        segment.hidden ? (
                          revealed ? (
                            <mark key={i} className="mx-0.5 rounded bg-success-soft px-1 font-semibold text-success">
                              {segment.text}
                            </mark>
                          ) : (
                            <span
                              key={i}
                              aria-hidden
                              className="mx-0.5 inline-block w-[3.5em] border-b border-foreground/40 align-middle"
                            />
                          )
                        ) : (
                          <span key={i}>{segment.text}</span>
                        ),
                      )}
                    </p>
                  </div>
                ) : flippable ? (
                  <div className="flex min-h-full w-full flex-col justify-center">{frontFace}</div>
                ) : (
                  <div className="flex min-h-full w-full flex-col">{backFace}</div>
                )}
              </OverlayScroll>
            </span>

            {/* 背面：题目在上、正文在下（正文垂直居中），全部靠左 */}
            {isCloze || !flippable ? null : (
              <span className="absolute inset-0 flex flex-col rounded-2xl bg-card p-6 [backface-visibility:hidden] [transform:rotateY(180deg)]">
                <OverlayScroll className="w-full flex-1" innerClassName="px-1" onScroll={noteScroll}>
                  {backFace}
                </OverlayScroll>
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-center gap-1.5 px-4 py-2">
          <span className="truncate text-meta text-muted-foreground">{source || CARD_TYPE_LABELS[card.type]}</span>
          <button
            type="button"
            aria-label={card.favorite ? '取消收藏' : '收藏这个知识点'}
            aria-pressed={card.favorite}
            onClick={() => void toggleFavorite()}
            className="-my-1 shrink-0 rounded-md p-1 transition-colors active:scale-95"
          >
            <Star
              className={cn('size-4', card.favorite ? 'fill-current text-foreground' : 'text-muted-foreground/50')}
              strokeWidth={1.8}
            />
          </button>
        </div>
      </div>

      <div className="shrink-0 space-y-2 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-3">
        <div className="grid grid-cols-3 gap-2">
          {RATINGS.map((rating) => {
            const active = currentRating === rating.value;
            return (
              <button
                key={rating.value}
                type="button"
                disabled={busy}
                aria-pressed={active}
                onClick={() => void rate(rating.value)}
                className={cn(
                  'h-11 rounded-xl border text-body font-semibold transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.98] disabled:opacity-60',
                  active
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border bg-card text-foreground [@media(hover:hover)]:hover:bg-muted/60',
                )}
              >
                {rating.label}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={index === 0}
            onClick={prev}
            className="h-11 rounded-xl text-label"
          >
            上一题
          </Button>
          <Button
            type="button"
            onClick={() => void next()}
            loading={loadingMore && index + 1 >= cards.length}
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
