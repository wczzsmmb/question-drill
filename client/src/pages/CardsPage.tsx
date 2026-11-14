import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, PencilLine, Plus, Search } from 'lucide-react';
import { api, qs } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { Button } from '../components/ui/button';
import { Input, Select } from '../components/ui/form-controls';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/states';
import { cn } from '../lib/cn';
import { fmtDue } from '../lib/format';
import {
  CARD_TYPE_LABELS,
  STUDY_REQUIREMENT_LABELS,
  type Card,
  type CollectionSummary,
  type KnowledgePoint,
  type PaperSummary,
} from '../types';

const SOURCE_TABS = [
  { value: 'all', label: '全部' },
  { value: 'due', label: '待复习' },
  { value: 'wrong', label: '错题' },
  { value: 'repeated', label: '反复错' },
  { value: 'lucky', label: '侥幸' },
  { value: 'dontknow', label: '不会' },
];

/** 行内小标签：把口语化的复习要求压到两个汉字 */
const REQUIREMENT_SHORT: Record<string, string> = {
  memorize: '背诵',
  understand_memorize: '理解',
  understand: '理解',
  direct_memory: '记忆',
  direct: '理解',
};

function cardTag(card: Card): string {
  if (card.studyRequirement) {
    return REQUIREMENT_SHORT[card.studyRequirement] ?? STUDY_REQUIREMENT_LABELS[card.studyRequirement] ?? '背诵';
  }
  return CARD_TYPE_LABELS[card.type];
}

function cardKpLine(card: Card): string {
  const kp = card.knowledgePoints[0];
  if (kp) return [kp.category, kp.name].filter(Boolean).join(' · ');
  return CARD_TYPE_LABELS[card.type];
}

export default function CardsPage() {
  const [source, setSource] = useState('all');
  const [type, setType] = useState('all');
  const [requirement, setRequirement] = useState('all');
  const [collectionId, setCollectionId] = useState('');
  const [paperId, setPaperId] = useState('');
  const [kpId, setKpId] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Card[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const meta = useAsync<{ collections: CollectionSummary[]; papers: PaperSummary[]; kps: KnowledgePoint[] }>(async () => {
    const [collections, papers, kps] = await Promise.all([
      api.get<CollectionSummary[]>('/collections'),
      api.get<PaperSummary[]>('/papers'),
      api.get<KnowledgePoint[]>('/knowledge-points'),
    ]);
    return { collections, papers, kps };
  });
  const stats = useAsync<{ total: number; due: number; reviewedToday: number }>(() => api.get('/cards/stats'));

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => setPage(1), [source, type, requirement, collectionId, paperId, kpId, search]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .get<{ items: Card[]; total: number; hasMore: boolean }>(
        `/cards${qs({
          source: source === 'all' ? undefined : source,
          type: type === 'all' ? undefined : type,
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
        setItems((prev) => (page === 1 ? result.items : [...prev, ...result.items]));
        setTotal(result.total);
        setHasMore(result.hasMore);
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
    studyRequirement: requirement === 'all' ? undefined : requirement,
    collectionId: collectionId || undefined,
    paperId: paperId || undefined,
    knowledgePointId: kpId || undefined,
    source: source === 'all' ? undefined : source,
  });
  const suffix = query ? `&${query.slice(1)}` : '';

  return (
    <PageShell>
      <div className="flex items-start justify-between gap-4">
        <h1 className="text-page font-bold tracking-tight text-foreground">背诵</h1>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-label tabular-nums text-muted-foreground">
            {stats.data?.due ?? 0} 张待复习
          </span>
          <Link
            to="/cards/new"
            aria-label="新建卡片"
            className="-mr-1 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <Plus className="size-[18px]" strokeWidth={1.8} />
          </Link>
        </div>
      </div>

      <div className="-mb-px mt-5 flex gap-6 overflow-x-auto border-b border-border">
        {SOURCE_TABS.map((tab) => {
          const active = source === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              onClick={() => setSource(tab.value)}
              aria-pressed={active}
              className={cn(
                'relative shrink-0 whitespace-nowrap pb-2.5 text-title transition-colors',
                active ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
              {active ? <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t-sm bg-primary" /> : null}
            </button>
          );
        })}
      </div>

      <div className="relative mt-4">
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

      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Select
          value={collectionId}
          onChange={(event) => { setCollectionId(event.target.value); setPaperId(''); }}
          className="h-9 rounded-lg border-border"
        >
          <option value="">全部题集</option>
          {(meta.data?.collections ?? []).map((collection) => (
            <option key={collection.id} value={collection.id}>{collection.name}</option>
          ))}
        </Select>
        <Select value={paperId} onChange={(event) => setPaperId(event.target.value)} className="h-9 rounded-lg border-border">
          <option value="">全部试卷</option>
          {(meta.data?.papers ?? [])
            .filter((paper) => !collectionId || paper.collection_id === Number(collectionId))
            .map((paper) => (
              <option key={paper.id} value={paper.id}>{paper.full_name}</option>
            ))}
        </Select>
        <Select value={kpId} onChange={(event) => setKpId(event.target.value)} className="h-9 rounded-lg border-border">
          <option value="">全部知识点</option>
          {(meta.data?.kps ?? []).map((kp) => (
            <option key={kp.id} value={kp.id}>{kp.name}</option>
          ))}
        </Select>
        <Select value={type} onChange={(event) => setType(event.target.value)} className="h-9 rounded-lg border-border">
          <option value="all">全部类型</option>
          <option value="qa">问答卡</option>
          <option value="cloze">挖空卡</option>
          <option value="compare">易混对比卡</option>
          <option value="trap">易错选项卡</option>
        </Select>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-meta">
        <button
          type="button"
          onClick={() => setRequirement('all')}
          className={cn(
            'transition-colors',
            requirement === 'all' ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          全部要求
        </button>
        {Object.entries(STUDY_REQUIREMENT_LABELS).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setRequirement(value)}
            className={cn(
              'transition-colors',
              requirement === value ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {loading && page === 1 ? <LoadingState lines={6} /> : null}
      {error ? <ErrorState error={error} onRetry={() => setPage(1)} /> : null}
      {!loading && !error && items.length === 0 ? (
        <div className="mt-4">
          <EmptyState
            title="暂无卡片"
            action={
              <Button asChild size="sm" variant="secondary">
                <Link to="/cards/new">新建卡片</Link>
              </Button>
            }
          />
        </div>
      ) : null}

      <div className="mt-4 border-t border-border">
        {items.map((card) => (
          <div key={card.id} className="group relative flex items-center gap-3 border-b border-border py-3.5">
            <Link to={`/study/${card.id}`} className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 truncate text-title font-semibold text-foreground">
                  {card.title || '未命名卡片'}
                </span>
                <span className="shrink-0 rounded border border-border px-1.5 text-meta text-muted-foreground">
                  {cardTag(card)}
                </span>
                {card.needsUpdate ? (
                  <span className="shrink-0 text-meta text-muted-foreground">解析已更新</span>
                ) : null}
              </div>
              <p className="mt-0.5 truncate text-meta text-muted-foreground">
                {cardKpLine(card)}
                <span className="mx-1.5">·</span>
                <span className={card.review.due ? 'text-primary' : undefined}>
                  {card.review.due ? '待复习' : fmtDue(card.review.nextDueAt)}
                </span>
              </p>
            </Link>
            <Link
              to={`/cards/${card.id}/edit`}
              aria-label="编辑卡片"
              className="shrink-0 rounded-md p-1 text-muted-foreground/60 transition-colors hover:text-foreground"
            >
              <PencilLine className="size-4" strokeWidth={1.7} />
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

      {hasMore ? (
        <div className="mt-4 text-center">
          <Button variant="secondary" size="sm" onClick={() => setPage((value) => value + 1)} loading={loading}>
            加载更多
          </Button>
        </div>
      ) : null}
      {items.length > 0 ? (
        <p className="mt-3 text-center text-meta tabular-nums text-muted-foreground">{total} 张</p>
      ) : null}

      <div className="sticky bottom-16 z-10 -mx-4 mt-6 border-t border-border bg-card/95 px-4 py-3 backdrop-blur sm:bottom-0 sm:-mx-8 sm:px-8">
        <Button asChild className="h-11 w-full text-body font-semibold">
          <Link to={`/study?scope=due${suffix}`}>开始背诵</Link>
        </Button>
        <p className="mt-2 text-center text-meta text-muted-foreground">
          <Link to={`/study?scope=all${suffix}`} className="transition-colors hover:text-foreground">
            按当前范围背诵 <span className="tabular-nums">{total}</span> 张
          </Link>
        </p>
      </div>
    </PageShell>
  );
}
