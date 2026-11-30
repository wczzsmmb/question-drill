import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronRight, Search, Star } from 'lucide-react';
import { api, qs } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { Button } from '../components/ui/button';
import { Input, Select } from '../components/ui/form-controls';
import { Pagination } from '../components/ui/pagination';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/states';
import { ConfirmDialog, Modal } from '../components/ui/responsive-dialog';
import { Switch } from '../components/ui/switch';
import { cardPreview } from '../lib/cards';
import { plainText } from '../components/RichText';
import { cn } from '../lib/cn';
import {
  type Card,
  type CardProgress,
  type CollectionSummary,
  type FavoriteResult,
  type KnowledgePoint,
  type PaperSummary,
} from '../types';

const STUDY_CONFIG_KEY = 'kaoyan.study.config';
const FILTER_KEY = 'kaoyan.cards.filters';

/** 列表筛选条件落地存一份：从背诵/试题回到知识点，筛选条件、页码都还在原处 */
interface StoredFilters {
  source: string;
  type: string;
  collectionId: string;
  paperId: string;
  kpId: string;
  search: string;
  page: number;
  favorite: boolean;
}

function readFilters(): StoredFilters {
  const fallback: StoredFilters = {
    source: 'all',
    type: 'all',
    collectionId: '',
    paperId: '',
    kpId: '',
    search: '',
    page: 1,
    favorite: false,
  };
  try {
    const raw = JSON.parse(window.localStorage.getItem(FILTER_KEY) ?? '{}') as Partial<StoredFilters>;
    return {
      source: typeof raw.source === 'string' ? raw.source : fallback.source,
      type: typeof raw.type === 'string' ? raw.type : fallback.type,
      collectionId: typeof raw.collectionId === 'string' ? raw.collectionId : fallback.collectionId,
      paperId: typeof raw.paperId === 'string' ? raw.paperId : fallback.paperId,
      kpId: typeof raw.kpId === 'string' ? raw.kpId : fallback.kpId,
      search: typeof raw.search === 'string' ? raw.search : fallback.search,
      page: Number.isFinite(raw.page) && (raw.page as number) > 0 ? (raw.page as number) : 1,
      favorite: !!raw.favorite,
    };
  } catch {
    return fallback;
  }
}
const CARD_CACHE_KEY = 'kaoyan.cards.cache';

function readCardCache(key: string): { items: Card[]; total: number } | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(CARD_CACHE_KEY) ?? 'null') as
      | { key: string; items: Card[]; total: number }
      | null;
    return raw && raw.key === key ? { items: raw.items, total: raw.total } : null;
  } catch {
    return null;
  }
}

interface StudyConfig {
  groupSize: number;
  shuffle: boolean;
  autoReveal: boolean;
  minutes: number;
  /** 是否沿用列表筛选范围抽卡（默认开） */
  inheritFilters: boolean;
}

const FALLBACK_STUDY_CONFIG: StudyConfig = {
  groupSize: 10,
  shuffle: false,
  autoReveal: false,
  minutes: 0,
  inheritFilters: true,
};

function readStudyConfig(): StudyConfig {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STUDY_CONFIG_KEY) ?? '{}') as Partial<StudyConfig>;
    return {
      groupSize: typeof raw.groupSize === 'number' ? raw.groupSize : FALLBACK_STUDY_CONFIG.groupSize,
      shuffle: raw.shuffle ?? FALLBACK_STUDY_CONFIG.shuffle,
      autoReveal: raw.autoReveal ?? FALLBACK_STUDY_CONFIG.autoReveal,
      minutes: typeof raw.minutes === 'number' ? raw.minutes : FALLBACK_STUDY_CONFIG.minutes,
      inheritFilters: raw.inheritFilters ?? FALLBACK_STUDY_CONFIG.inheritFilters,
    };
  } catch {
    return FALLBACK_STUDY_CONFIG;
  }
}

/** 列表用的一句话摘要：挖空卡显示完整句子（去标记），其它用卡片预览 */
function cardHeadline(card: Card): string {
  const raw = card.type === 'cloze' ? card.clozeText : cardPreview(card);
  const text = plainText(raw || card.title || '')
    .replace(/\{\{([^}]+)\}\}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return text || '未命名卡片';
}

interface StudyScope {
  [key: string]: string | number | boolean | null | undefined;
  excludeTypes: string;
}

export default function CardsPage() {
  const stored = useRef<StoredFilters>(readFilters()).current;
  const [source, setSource] = useState(stored.source);
  const [type, setType] = useState(stored.type);
  const requirement = 'all';
  const [collectionId, setCollectionId] = useState(stored.collectionId);
  const [paperId, setPaperId] = useState(stored.paperId);
  const [kpId, setKpId] = useState(stored.kpId);
  const [favorite, setFavorite] = useState(stored.favorite);
  const [searchInput, setSearchInput] = useState(stored.search);
  const [search, setSearch] = useState(stored.search);
  const [studyOpen, setStudyOpen] = useState(false);
  const [progress, setProgress] = useState<CardProgress | null>(null);
  const [progressError, setProgressError] = useState(false);
  const [progressToken, setProgressToken] = useState(0);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetCleared, setResetCleared] = useState<number | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const savedConfig = readStudyConfig();
  const [groupSize, setGroupSize] = useState(savedConfig.groupSize);
  const [shuffle, setShuffle] = useState(savedConfig.shuffle);
  const [autoReveal, setAutoReveal] = useState(savedConfig.autoReveal);
  const [minutes, setMinutes] = useState(savedConfig.minutes);
  const [inheritFilters, setInheritFilters] = useState(savedConfig.inheritFilters);
  const navigate = useNavigate();
  const [page, setPage] = useState(stored.page);
  const cacheKey = JSON.stringify({ source, type, collectionId, paperId, kpId, searchInput, page, favorite });
  const initialCache = readCardCache(cacheKey);
  const [items, setItems] = useState<Card[]>(initialCache?.items ?? []);
  const [total, setTotal] = useState(initialCache?.total ?? 0);
  const [loading, setLoading] = useState(!initialCache);
  const [error, setError] = useState<Error | null>(null);

  const meta = useAsync<{ collections: CollectionSummary[]; papers: PaperSummary[]; kps: KnowledgePoint[] }>(async () => {
    const [collections, papers, kps] = await Promise.all([
      api.get<CollectionSummary[]>('/collections'),
      api.get<PaperSummary[]>('/papers'),
      api.get<KnowledgePoint[]>('/knowledge-points'),
    ]);
    return { collections, papers, kps };
  }, [], { key: '/meta' });

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  // 只有筛选真的变了才回到第 1 页（首次挂载沿用存下来的页码）
  const filterSig = `${source}|${type}|${requirement}|${collectionId}|${paperId}|${kpId}|${search}|${favorite}`;
  const lastSig = useRef(filterSig);
  useEffect(() => {
    if (lastSig.current === filterSig) return;
    lastSig.current = filterSig;
    setPage(1);
  }, [filterSig]);

  // 筛选条件、页码都存一份，切页回来不用重选
  useEffect(() => {
    window.localStorage.setItem(
      FILTER_KEY,
      JSON.stringify({ source, type, collectionId, paperId, kpId, search, page, favorite }),
    );
  }, [source, type, collectionId, paperId, kpId, search, page, favorite]);

  useEffect(() => {
    window.localStorage.setItem(
      STUDY_CONFIG_KEY,
      JSON.stringify({ groupSize, shuffle, autoReveal, minutes, inheritFilters }),
    );
  }, [groupSize, shuffle, autoReveal, minutes, inheritFilters]);

  useEffect(() => {
    let alive = true;
    const key = JSON.stringify({ source, type, collectionId, paperId, kpId, search, page, favorite });
    setLoading(true);
    setError(null);
    api
      .get<{ items: Card[]; total: number; hasMore: boolean }>(
        `/cards${qs({
          source: source === 'all' ? undefined : source,
          type: type === 'all' ? undefined : type,
          excludeTypes: 'compare,trap',
          studyRequirement: requirement === 'all' ? undefined : requirement,
          collectionId: collectionId || undefined,
          paperId: paperId || undefined,
          knowledgePointId: kpId || undefined,
          search: search || undefined,
          favorite: favorite || undefined,
          order: 'progress' as const,
          page,
          pageSize: 20,
        })}`,
      )
      .then((result) => {
        if (!alive) return;
        setItems(result.items);
        setTotal(result.total);
        sessionStorage.setItem(CARD_CACHE_KEY, JSON.stringify({ key, items: result.items, total: result.total }));
      })
      .catch((err) => {
        if (alive) setError(err as Error);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [source, type, requirement, collectionId, paperId, kpId, search, page, favorite, refreshToken]);

  // 同一个筛选范围的复习进度：只在打开设置面板时拉
  useEffect(() => {
    if (!studyOpen) return;
    let alive = true;
    api
      .get<CardProgress>(`/cards/progress${qs(studyScope)}`)
      .then((result) => {
        if (!alive) return;
        setProgress(result);
        setProgressError(false);
      })
      .catch(() => {
        if (!alive) return;
        setProgress(null);
        setProgressError(true);
      });
    return () => {
      alive = false;
    };
  }, [studyOpen, inheritFilters, source, type, requirement, collectionId, paperId, kpId, search, favorite, refreshToken, progressToken]);

  /** 当前列表的筛选条件（只影响"看"的内容） */
  const filterScope: StudyScope = {
    type: type === 'all' ? undefined : type,
    excludeTypes: 'compare,trap',
    studyRequirement: requirement === 'all' ? undefined : requirement,
    collectionId: collectionId || undefined,
    paperId: paperId || undefined,
    knowledgePointId: kpId || undefined,
    source: source === 'all' ? undefined : source,
    search: search || undefined,
    favorite: favorite || undefined,
  };
  /** 背诵真正用的范围：配置里开了"继承筛选"才带列表筛选，否则全库抽卡 */
  const studyScope: StudyScope = inheritFilters ? filterScope : { excludeTypes: 'compare,trap' };

  // 收藏是连带的（题 ↔ 知识点），成功后整页重拉，避免别的卡片/筛选项状态不对
  async function toggleFavorite(card: Card) {
    const next = !card.favorite;
    setItems((prev) => prev.map((item) => (item.id === card.id ? { ...item, favorite: next } : item)));
    try {
      const result = await api.put<FavoriteResult>(`/cards/${card.id}/favorite`, { favorite: next });
      const affected = new Set(result.cards);
      setItems((prev) => prev.map((item) => (affected.has(item.id) ? { ...item, favorite: result.favorite } : item)));
      setRefreshToken((value) => value + 1);
    } catch {
      setItems((prev) => prev.map((item) => (item.id === card.id ? { ...item, favorite: !next } : item)));
    }
  }

  async function doReset() {
    setResetting(true);
    try {
      const result = await api.post<{ cleared: number }>('/cards/reviews/reset', {
        ...studyScope,
        collectionId: studyScope.collectionId ? Number(studyScope.collectionId) : undefined,
        paperId: studyScope.paperId ? Number(studyScope.paperId) : undefined,
        knowledgePointId: studyScope.knowledgePointId ? Number(studyScope.knowledgePointId) : undefined,
        excludeTypes: ['compare', 'trap'],
      });
      setResetCleared(result.cleared);
      setConfirmReset(false);
      setRefreshToken((value) => value + 1);
    } finally {
      setResetting(false);
    }
  }

  /** 背诵入口：all = 本轮快刷；due = 只刷到期卡（直接刷，不设回看配额） */
  function studyUrl(mode: 'all' | 'due') {
    const params = qs({
      ...(mode === 'due' ? { ...studyScope, source: undefined } : studyScope),
      scope: mode,
      group: groupSize,
      random: shuffle ? 1 : undefined,
      reveal: autoReveal ? 'auto' : 'click',
      minutes: minutes || undefined,
    });
    return `/study?${params}`;
  }

  function startStudy(mode: 'all' | 'due' = 'all') {
    setStudyOpen(false);
    navigate(studyUrl(mode));
  }

  return (
    <PageShell>
      <div className="app-card mb-2.5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            strokeWidth={1.8}
          />
          <Input
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="搜索知识卡"
            className="h-9 rounded-lg border-border bg-muted/60 pl-9 text-label placeholder:text-muted-foreground"
          />
        </div>

        <div className="mt-2 grid grid-cols-2 gap-2">
          <Select
            value={collectionId}
            onChange={(event) => { setCollectionId(event.target.value); setPaperId(''); }}
            className="h-9 w-full rounded-lg border-border"
          >
            <option value="">全部题集</option>
            {(meta.data?.collections ?? []).map((collection) => (
              <option key={collection.id} value={collection.id}>{collection.name}</option>
            ))}
          </Select>
          <Select value={paperId} onChange={(event) => setPaperId(event.target.value)} className="h-9 w-full rounded-lg border-border">
            <option value="">全部试卷</option>
            {(meta.data?.papers ?? [])
              .filter((paper) => !collectionId || paper.collection_id === Number(collectionId))
              .map((paper) => (
                <option key={paper.id} value={paper.id}>{paper.full_name}</option>
              ))}
          </Select>
          <Select value={kpId} onChange={(event) => setKpId(event.target.value)} className="h-9 w-full rounded-lg border-border">
            <option value="">全部知识点</option>
            {(meta.data?.kps ?? []).map((kp) => (
              <option key={kp.id} value={kp.id}>{kp.name}</option>
            ))}
          </Select>
          <Select value={source} onChange={(event) => setSource(event.target.value)} className="h-9 w-full rounded-lg border-border">
            <option value="all">全部状态</option>
            <option value="unseen">未复习</option>
            <option value="reviewed">已复习</option>
            <option value="wrong">错题</option>
            <option value="lucky">模糊</option>
            <option value="dontknow">不会</option>
          </Select>
          <Select value={type} onChange={(event) => setType(event.target.value)} className="h-9 w-full rounded-lg border-border">
            <option value="all">全部类型</option>
            <option value="qa">问答卡</option>
            <option value="cloze">挖空卡</option>
          </Select>

          <button
            type="button"
            aria-pressed={favorite}
            onClick={() => setFavorite((value) => !value)}
            className={cn(
              'col-span-1 col-start-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border text-label transition-colors',
              favorite
                ? 'border-foreground bg-foreground font-semibold text-background'
                : 'border-border text-muted-foreground hover:text-foreground',
            )}
          >
            <Star className={cn('size-4', favorite && 'fill-current')} strokeWidth={1.8} /> 只看收藏
          </button>
        </div>

      </div>

      {loading && items.length === 0 ? (
        <div className="app-card mb-2.5">
          <LoadingState lines={6} />
        </div>
      ) : null}
      {error ? (
        <div className="app-card mb-2.5">
          <ErrorState error={error} onRetry={() => setPage(1)} />
        </div>
      ) : null}
      {!loading && !error && items.length === 0 ? (
        <div className="app-card mb-2.5">
          <EmptyState title="暂无可背诵的知识点" />
        </div>
      ) : null}

      <div className={cn('app-card mb-2.5 px-3.5 py-1.5', items.length === 0 && 'hidden')}>
        {items.map((card) => (
          <div key={card.id} className="group relative flex items-center gap-3 border-t border-border py-3.5 first:border-t-0">
            <Link to={`/study/${card.id}`} className="min-w-0 flex-1">
              <div className={cn('line-clamp-2 text-title font-semibold leading-6 text-foreground', (card.sourceKind === '503-eng-vocab' || card.sourceKind === '204-essay') && 'lang-en')}>
                {cardHeadline(card)}
              </div>
              {card.needsUpdate ? (
                <div className="mt-0.5 text-meta text-muted-foreground">解析已更新</div>
              ) : null}
            </Link>
            <button
              type="button"
              aria-label={card.favorite ? '取消收藏' : '收藏这张卡'}
              aria-pressed={card.favorite}
              onClick={() => void toggleFavorite(card)}
              className="shrink-0 rounded-md p-1 transition-colors active:scale-95"
            >
              <Star
                className={cn('size-4', card.favorite ? 'fill-current text-foreground' : 'text-muted-foreground/50')}
                strokeWidth={1.8}
              />
            </button>
            <Link
              to={`/study/${card.id}`}
              aria-label="背诵这张卡"
              className="-mr-1 shrink-0 rounded-md p-1 text-muted-foreground transition-colors group-hover:text-foreground"
            >
              <ChevronRight className="size-4" strokeWidth={2} />
            </Link>
          </div>
        ))}
      </div>

      <Pagination page={page} pageSize={20} total={total} onChange={setPage} className="mb-1" />

      <div className="h-24 sm:h-28" aria-hidden />

      <div className="fixed bottom-0 left-0 right-[var(--removed-body-scroll-bar-size,0px)] z-30 mx-auto w-full max-w-phone bg-background px-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:px-0 sm:pb-3">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-gradient-to-t from-background to-transparent"
        />
        <div className="app-card flex items-stretch gap-2 p-2">
          <Button
            variant="secondary"
            className="h-11 w-20 shrink-0 text-label"
            onClick={() => {
              setStudyOpen(true);
              setConfirmReset(false);
              setResetCleared(null);
            }}
            disabled={total === 0}
          >
            配置
          </Button>
          <Button
            className="h-11 flex-1 text-body font-semibold transition-transform active:scale-[0.99]"
            disabled={inheritFilters && total === 0}
            onClick={() => startStudy()}
          >
            开始背诵
            <span className="ml-1 tabular-nums">
              {inheritFilters ? Math.min(total, groupSize || total) : groupSize || '全部'}
            </span>
            张
          </Button>
        </div>
      </div>

      <Modal
        open={studyOpen}
        onClose={() => setStudyOpen(false)}
        title="背诵设置"
        footer={
          <Button className="w-full font-semibold" onClick={() => startStudy()}>
            开始
          </Button>
        }
      >
        <div className="space-y-4 pb-1">
          <div>
            <div className="text-label font-medium text-foreground">每组数量</div>
            <div className="mt-2 flex gap-1.5">
              {[10, 20, 0].map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={groupSize === value}
                  onClick={() => setGroupSize(value)}
                  className={cn(
                    'h-9 flex-1 rounded-lg border text-label transition-colors',
                    groupSize === value
                      ? 'border-foreground bg-foreground font-semibold text-background'
                      : 'border-border text-muted-foreground',
                  )}
                >
                  {value === 0 ? '全部' : `${value} 个`}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="text-label font-medium text-foreground">限时</div>
            <div className="mt-2 flex gap-1.5">
              {[0, 10, 20, 30].map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={minutes === value}
                  onClick={() => setMinutes(value)}
                  className={cn(
                    'h-9 flex-1 rounded-lg border text-label transition-colors',
                    minutes === value
                      ? 'border-foreground bg-foreground font-semibold text-background'
                      : 'border-border text-muted-foreground',
                  )}
                >
                  {value === 0 ? '不计时' : `${value} 分`}
                </button>
              ))}
            </div>
          </div>
          <Row
            label="只刷筛选内的卡"
            hint={`开启后按当前列表的筛选范围抽卡（共 ${total} 张）；关闭则从全部知识点抽`}
          >
            <Switch checked={inheritFilters} onCheckedChange={setInheritFilters} aria-label="只刷筛选内的卡" />
          </Row>
          <Row label="随机顺序">
            <Switch checked={shuffle} onCheckedChange={setShuffle} />
          </Row>
          <Row label="直接出答案">
            <Switch checked={autoReveal} onCheckedChange={setAutoReveal} />
          </Row>

          <div className="border-t border-border pt-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-label font-medium text-foreground">复习进度</span>
              <span className="text-meta tabular-nums text-muted-foreground">共 {progress?.total ?? total} 张</span>
            </div>
            {progressError ? (
              <p className="mt-1 text-meta text-destructive">
                复习进度读取失败
                <button
                  type="button"
                  onClick={() => setProgressToken((value) => value + 1)}
                  className="ml-1.5 underline underline-offset-2"
                >
                  重试
                </button>
              </p>
            ) : null}
            <div className="mt-2 grid grid-cols-3 gap-1.5">
              <Stat label="未复习" value={progress?.unseen} />
              <Stat label="已复习" value={progress?.reviewed} />
              <Stat label="已到期" value={progress?.due} />
            </div>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              <Stat label="不会" value={progress?.ratings.again} />
              <Stat label="模糊" value={progress?.ratings.hard} />
              <Stat label="掌握" value={progress?.ratings.good} />
            </div>
            <Button
              size="sm"
              variant="secondary"
              className="mt-2 h-9 w-full"
              disabled={!progress || progress.due === 0}
              onClick={() => startStudy('due')}
            >
              只刷到期卡{progress?.due ? ` · ${progress.due}` : ''}
            </Button>
            {resetCleared !== null ? (
              <p className="mt-1.5 text-meta tabular-nums text-muted-foreground">已清空 {resetCleared} 条复习记录</p>
            ) : null}
            <div className="mt-2 flex items-center justify-between gap-3 border-t border-border pt-2.5">
              <div className="min-w-0 text-label text-foreground">重置复习进度</div>
              <Button
                size="sm"
                variant="danger"
                disabled={!progress || progress.reviewed === 0}
                onClick={() => {
                  setResetCleared(null);
                  setConfirmReset(true);
                }}
              >
                重置
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmReset}
        title="重置复习进度"
        message={
          <>
            会清空当前范围内 <strong className="text-foreground">{progress?.reviewed ?? 0}</strong> 张卡的复习记录，
            这些卡回到“未复习”。卡片内容、知识点和题目关联不受影响。
          </>
        }
        confirmLabel="重置"
        danger
        busy={resetting}
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => void doReset()}
      />
    </PageShell>
  );
}

function Stat({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div className="rounded-lg border border-border bg-muted/40 px-2 py-1.5 text-center">
      <div className="text-body font-semibold tabular-nums text-foreground">{value ?? '—'}</div>
      <div className="text-meta text-muted-foreground">{label}</div>
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 border-t border-border pt-3">
      <div className="min-w-0">
        <div className="text-body text-foreground">{label}</div>
        {hint ? <div className="mt-0.5 text-meta leading-4 text-muted-foreground">{hint}</div> : null}
      </div>
      {children}
    </div>
  );
}
