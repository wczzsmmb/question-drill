import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronRight, Search } from 'lucide-react';
import { api, qs } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { Button } from '../components/ui/button';
import { Input, Select } from '../components/ui/form-controls';
import { Pagination } from '../components/ui/pagination';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/states';
import { Modal } from '../components/ui/responsive-dialog';
import { Switch } from '../components/ui/switch';
import { cn } from '../lib/cn';
import { fmtDue } from '../lib/format';
import {
  type Card,
  type CollectionSummary,
  type KnowledgePoint,
  type PaperSummary,
} from '../types';

const STUDY_CONFIG_KEY = 'kaoyan.study.config';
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

function readStudyConfig(): { groupSize: number; shuffle: boolean; autoReveal: boolean; minutes: number } {
  const fallback = { groupSize: 10, shuffle: false, autoReveal: false, minutes: 0 };
  try {
    const raw = JSON.parse(window.localStorage.getItem(STUDY_CONFIG_KEY) ?? '{}') as Partial<typeof fallback>;
    return {
      groupSize: typeof raw.groupSize === 'number' ? raw.groupSize : fallback.groupSize,
      shuffle: !!raw.shuffle,
      autoReveal: !!raw.autoReveal,
      minutes: typeof raw.minutes === 'number' ? raw.minutes : fallback.minutes,
    };
  } catch {
    return fallback;
  }
}

function cardKpLine(card: Card): string {
  const kp = card.knowledgePoints[0];
  return kp ? [kp.category, kp.name].filter(Boolean).join(' · ') : '';
}

export default function CardsPage() {
  const [source, setSource] = useState('all');
  const [type, setType] = useState('all');
  const requirement = 'all';
  const [collectionId, setCollectionId] = useState('');
  const [paperId, setPaperId] = useState('');
  const [kpId, setKpId] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [studyOpen, setStudyOpen] = useState(false);
  const savedConfig = readStudyConfig();
  const [groupSize, setGroupSize] = useState(savedConfig.groupSize);
  const [shuffle, setShuffle] = useState(savedConfig.shuffle);
  const [autoReveal, setAutoReveal] = useState(savedConfig.autoReveal);
  const [minutes, setMinutes] = useState(savedConfig.minutes);
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const cacheKey = JSON.stringify({ source, type, collectionId, paperId, kpId, searchInput, page });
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
  });

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => setPage(1), [source, type, requirement, collectionId, paperId, kpId, search]);

  useEffect(() => {
    window.localStorage.setItem(
      STUDY_CONFIG_KEY,
      JSON.stringify({ groupSize, shuffle, autoReveal, minutes }),
    );
  }, [groupSize, shuffle, autoReveal, minutes]);

  useEffect(() => {
    let alive = true;
    const key = JSON.stringify({ source, type, collectionId, paperId, kpId, search, page });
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
  }, [source, type, requirement, collectionId, paperId, kpId, search, page]);

  const query = qs({
    type: type === 'all' ? undefined : type,
    excludeTypes: 'compare,trap',
    studyRequirement: requirement === 'all' ? undefined : requirement,
    collectionId: collectionId || undefined,
    paperId: paperId || undefined,
    knowledgePointId: kpId || undefined,
    source: source === 'all' ? undefined : source,
  });
  const suffix = query ? `&${query.slice(1)}` : '';

  function startStudy() {
    setStudyOpen(false);
    navigate(
      `/study?scope=all${suffix}&group=${groupSize}${shuffle ? '&random=1' : ''}&reveal=${
        autoReveal ? 'auto' : 'click'
      }&minutes=${minutes}`,
    );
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
            <option value="wrong">错题</option>
            <option value="lucky">模糊</option>
            <option value="dontknow">不会</option>
          </Select>
          <Select value={type} onChange={(event) => setType(event.target.value)} className="h-9 w-full rounded-lg border-border">
            <option value="all">全部类型</option>
            <option value="qa">问答卡</option>
            <option value="cloze">挖空卡</option>
          </Select>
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
              <div className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 truncate text-title font-semibold text-foreground">
                  {card.title || '未命名卡片'}
                </span>
                {card.needsUpdate ? (
                  <span className="shrink-0 text-meta text-muted-foreground">解析已更新</span>
                ) : null}
              </div>
              <p className="mt-0.5 truncate text-meta text-muted-foreground">
                {cardKpLine(card) ? (
                  <>
                    {cardKpLine(card)}
                    <span className="mx-1.5">·</span>
                  </>
                ) : null}
                <span className={card.review.due ? 'font-medium text-foreground' : undefined}>
                  {card.review.due ? '待复习' : fmtDue(card.review.nextDueAt)}
                </span>
              </p>
            </Link>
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

      <div className="fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-phone bg-background px-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:px-0 sm:pb-3">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-gradient-to-t from-background to-transparent"
        />
        <div className="app-card flex items-stretch gap-2 p-2">
          <Button
            variant="secondary"
            className="h-11 w-20 shrink-0 text-label"
            onClick={() => setStudyOpen(true)}
            disabled={total === 0}
          >
            配置
          </Button>
          <Button
            className="h-11 flex-1 text-body font-semibold transition-transform active:scale-[0.99]"
            disabled={total === 0}
            onClick={startStudy}
          >
            开始背诵 <span className="ml-1 tabular-nums">{Math.min(total, groupSize || total)}</span> 张
          </Button>
        </div>
      </div>

      <Modal
        open={studyOpen}
        onClose={() => setStudyOpen(false)}
        title="背诵设置"
        footer={
          <Button className="w-full font-semibold" onClick={startStudy}>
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
          <Row label="随机顺序">
            <Switch checked={shuffle} onCheckedChange={setShuffle} />
          </Row>
          <Row label="直接出答案">
            <Switch checked={autoReveal} onCheckedChange={setAutoReveal} />
          </Row>
        </div>
      </Modal>
    </PageShell>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 border-t border-border pt-3">
      <span className="text-body text-foreground">{label}</span>
      {children}
    </div>
  );
}
