import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, ChevronRight, Search, SlidersHorizontal, Star, TriangleAlert } from 'lucide-react';
import { api, qs } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { PracticeSetupModal } from '../components/PracticeSetup';
import { MathText } from '../components/MathText';
import { Button } from '../components/ui/button';
import { Input, Select } from '../components/ui/form-controls';
import { Modal } from '../components/ui/responsive-dialog';
import { Switch } from '../components/ui/switch';
import { Pagination } from '../components/ui/pagination';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/states';
import { cn } from '../lib/cn';
import { SELF_LEVEL_LABELS, type CollectionSummary, type KnowledgePoint, type MistakeItem, type PaperSummary, type SelfLevel, type SessionKind } from '../types';

interface Filters {
  collectionId: string;
  paperId: string;
  chapter: string;
  kpId: string;
  type: 'all' | 'single' | 'multi';
  selfLevel: '' | SelfLevel;
  minErrors: string;
  includeLucky: boolean;
  includeDontKnow: boolean;
  includeArchived: boolean;
  favorite: boolean;
}

const EMPTY_FILTERS: Filters = {
  collectionId: '',
  paperId: '',
  chapter: '',
  kpId: '',
  type: 'all',
  selfLevel: '',
  minErrors: '',
  includeLucky: false,
  includeDontKnow: false,
  includeArchived: false,
  favorite: false,
};

interface UiState {
  filters: Filters;
  searchInput: string;
  page: number;
  selectMode: boolean;
  selected: number[];
}

const UI_KEY = 'kaoyan.mistakes.ui';
const CACHE_KEY = 'kaoyan.mistakes.cache';

function readCache(key: string): { items: MistakeItem[]; total: number } | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? 'null') as
      | { key: string; items: MistakeItem[]; total: number }
      | null;
    return raw && raw.key === key ? { items: raw.items, total: raw.total } : null;
  } catch {
    return null;
  }
}

function readUi(): Partial<UiState> {
  try {
    // 老版本存在 sessionStorage 里，先读它，再落到 localStorage（关掉重开也还在）
    const raw = localStorage.getItem(UI_KEY) ?? sessionStorage.getItem(UI_KEY) ?? '{}';
    const state = JSON.parse(raw) as Partial<UiState>;
    localStorage.setItem(UI_KEY, raw);
    return state;
  } catch {
    return {};
  }
}

export default function MistakesPage() {
  const [searchParams] = useSearchParams();
  const restored = useMemo(readUi, []);
  const [filters, setFilters] = useState<Filters>({ ...EMPTY_FILTERS, ...(restored.filters ?? {}) });
  const [searchInput, setSearchInput] = useState(restored.searchInput ?? '');
  const [search, setSearch] = useState(restored.searchInput ?? '');
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(restored.page ?? 1);
  const listKey = JSON.stringify({ filters: { ...EMPTY_FILTERS, ...(restored.filters ?? {}) }, search: restored.searchInput ?? '', page: restored.page ?? 1 });
  const initialCache = readCache(listKey);
  const [items, setItems] = useState<MistakeItem[]>(initialCache?.items ?? []);
  const [total, setTotal] = useState(initialCache?.total ?? 0);
  const [loading, setLoading] = useState(!initialCache);
  const [error, setError] = useState<Error | null>(null);
  const [selected, setSelected] = useState<number[]>(restored.selected ?? []);
  const [selectMode, setSelectMode] = useState(restored.selectMode ?? false);
  const navigate = useNavigate();
  const [setup, setSetup] = useState<{ kind: SessionKind; paperId?: number; collectionId?: number; questionIds?: number[] } | null>(null);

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
  // 只有筛选真的变了才回到第 1 页（首次挂载/刷新沿用存下来的页码）
  const filterSig = JSON.stringify({ filters, search });
  const lastSig = useRef(filterSig);
  useEffect(() => {
    if (lastSig.current === filterSig) return;
    lastSig.current = filterSig;
    setPage(1);
  }, [filterSig]);
  useEffect(() => {
    const state: UiState = { filters, searchInput, page, selectMode, selected };
    localStorage.setItem(UI_KEY, JSON.stringify(state));
  }, [filters, searchInput, page, selectMode, selected]);

  useEffect(() => {
    let alive = true;
    const key = JSON.stringify({ filters, search, page });
    setLoading(true);
    setError(null);
    api
      .get<{ items: MistakeItem[]; total: number; hasMore: boolean }>(
        `/questions${qs({
          all: 1,
          wrongOnly: 0,
          collectionId: filters.collectionId || undefined,
          paperId: filters.paperId || undefined,
          chapter: filters.chapter || undefined,
          knowledgePointId: filters.kpId || undefined,
          questionType: filters.type,
          selfLevel: filters.selfLevel || undefined,
          includeArchived: filters.includeArchived,
          favorite: filters.favorite || undefined,
          search: search || undefined,
          page,
          pageSize: 20,
        })}`,
      )
      .then((result) => {
        if (!alive) return;
        setItems(result.items);
        setTotal(result.total);
        sessionStorage.setItem(CACHE_KEY, JSON.stringify({ key, items: result.items, total: result.total }));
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
  }, [filters, search, page]);

  useEffect(() => {
    const focus = Number(searchParams.get('focus'));
    if (focus) navigate(`/questions/${focus}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const papers = (meta.data?.papers ?? []).filter((paper) => !filters.collectionId || paper.collection_id === Number(filters.collectionId));
  const scopeLabel = filters.paperId
    ? papers.find((paper) => paper.id === Number(filters.paperId))?.full_name ?? ''
    : filters.collectionId
      ? meta.data?.collections.find((collection) => collection.id === Number(filters.collectionId))?.name ?? ''
      : '';
  const selectedPaperIds = useMemo(
    () => Array.from(new Set(items.filter((item) => selected.includes(item.questionId)).map((item) => item.paperId))),
    [items, selected],
  );
  const activeFilters = [
    filters.collectionId,
    filters.paperId,
    filters.chapter,
    filters.kpId,
    filters.type !== 'all',
    filters.selfLevel,
    filters.minErrors,
    filters.includeLucky,
    filters.includeDontKnow,
    filters.includeArchived,
    filters.favorite,
  ].filter(Boolean).length;

  function patchFilters(patch: Partial<Filters>) {
    setFilters((prev) => ({ ...prev, ...patch, ...(patch.collectionId !== undefined ? { paperId: '' } : {}) }));
  }

  return (
    <PageShell>
      <div className="app-card mb-2.5">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground/70" strokeWidth={1.8} />
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="搜索题目或试卷"
              className="h-9 rounded-lg border-border pl-8 text-label"
            />
          </div>
          <Button variant="secondary" size="default" onClick={() => setShowFilters(true)} className="shrink-0 gap-1.5 px-3.5">
            <SlidersHorizontal className="size-4" strokeWidth={1.8} />
            筛选
            {activeFilters ? <span className="tabular-nums text-muted-foreground">{activeFilters}</span> : null}
          </Button>
        </div>

      </div>

      {loading && items.length === 0 ? (
        <div className="app-card mb-2.5">
          <LoadingState lines={7} />
        </div>
      ) : null}
      {error ? (
        <div className="app-card mb-2.5">
          <ErrorState error={error} onRetry={() => setPage(1)} />
        </div>
      ) : null}
      {!loading && !error && items.length === 0 ? (
        <div className="app-card mb-2.5">
          <EmptyState icon={<TriangleAlert className="size-5" />} title="没有符合条件的题目" description="可以放宽筛选或清空搜索。" />
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="app-card mb-2.5 px-3.5 py-1.5">
          {items.map((item) => {
            const metaLine = [
              item.paperName,
              `第 ${item.number} 题`,
              item.kpNames[0],
              item.wrongCount > 0 ? `错 ${item.wrongCount} 次` : '',
              item.selfLevel ? SELF_LEVEL_LABELS[item.selfLevel] : '',
            ].filter(Boolean);
            const checked = selected.includes(item.questionId);
            return (
              <button
                key={item.questionId}
                type="button"
                aria-pressed={selectMode ? checked : undefined}
                onClick={() =>
                  selectMode
                    ? setSelected((prev) => (checked ? prev.filter((id) => id !== item.questionId) : [...prev, item.questionId]))
                    : navigate(`/questions/${item.questionId}`)
                }
                className={cn(
                  'flex w-full items-start gap-3 border-t border-border py-3.5 text-left transition-colors first:border-t-0 active:opacity-70',
                  selectMode && checked && 'bg-muted/60',
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="line-clamp-2 text-title font-semibold leading-6 text-foreground">
                    <MathText text={item.stem} />
                  </div>
                  <p className="mt-1 truncate text-meta tabular-nums text-muted-foreground">{metaLine.join(' ｜ ')}</p>
                </div>
                {item.favorite ? (
                  <Star className="mt-1 size-3.5 shrink-0 fill-current text-foreground/70" strokeWidth={1.6} aria-label="已收藏" />
                ) : null}
                {selectMode ? (
                  <span
                    className={cn(
                      'mt-1 flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors',
                      checked ? 'border-foreground bg-foreground text-background' : 'border-border text-transparent',
                    )}
                  >
                    <Check className="size-3" strokeWidth={3} />
                  </span>
                ) : (
                  <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground/50" strokeWidth={1.8} />
                )}
              </button>
            );
          })}
        </div>
      ) : null}

      <Pagination page={page} pageSize={20} total={total} onChange={setPage} className="mb-1" />

      <div className="h-24 sm:h-28" aria-hidden />

      <div className="fixed bottom-0 left-0 right-[var(--removed-body-scroll-bar-size,0px)] z-30 mx-auto w-full max-w-phone bg-background px-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:px-0 sm:pb-3">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-gradient-to-t from-background to-transparent"
        />
        <div className="app-card flex items-stretch gap-2 p-2">
          <button
            type="button"
            disabled={!selectMode}
            onClick={() => setSelected((prev) => (prev.length === items.length ? [] : items.map((item) => item.questionId)))}
            className="h-11 flex-1 rounded-xl border border-border text-label text-foreground transition-[transform,background-color] duration-150 hover:bg-muted/60 active:scale-[0.98] disabled:opacity-30"
          >
            {selected.length > 0 && selected.length === items.length ? '取消全选' : '全选'}
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectMode((value) => !value);
              setSelected([]);
            }}
            className={cn(
              'h-11 flex-1 rounded-xl border text-label transition-[transform,background-color] duration-150 active:scale-[0.98]',
              selectMode ? 'border-foreground bg-foreground font-semibold text-background' : 'border-border text-foreground',
            )}
          >
            {selectMode ? '退出选择' : '开启选择'}
          </button>
          <button
            type="button"
            disabled={!selectMode || selected.length === 0}
            onClick={() =>
              setSetup({
                kind: 'custom',
                paperId: selectedPaperIds.length === 1 ? selectedPaperIds[0] : undefined,
                questionIds: selected,
              })
            }
            className="h-11 flex-[4] rounded-xl bg-foreground text-body font-semibold text-background transition-[transform,opacity] duration-150 hover:opacity-90 active:scale-[0.98] disabled:opacity-30"
          >
            组卷{selected.length ? ` ${selected.length}` : ''}
          </button>
        </div>
      </div>

      <Modal
        open={showFilters}
        onClose={() => setShowFilters(false)}
        title="筛选"
        footer={
          <>
            <Button variant="secondary" onClick={() => setFilters(EMPTY_FILTERS)}>
              重置
            </Button>
            <Button onClick={() => setShowFilters(false)} className="font-semibold">
              完成
            </Button>
          </>
        }
      >
        <div className="pb-2">
          <FilterRow label="题集">
            <Select
              value={filters.collectionId}
              onChange={(event) => patchFilters({ collectionId: event.target.value })}
              className="h-9 w-40 rounded-lg border-border"
              aria-label="题集"
            >
              <option value="">全部题集</option>
              {(meta.data?.collections ?? []).map((collection) => (
                <option key={collection.id} value={collection.id}>{collection.name}</option>
              ))}
            </Select>
          </FilterRow>
          <FilterRow label="试卷">
            <Select
              value={filters.paperId}
              onChange={(event) => patchFilters({ paperId: event.target.value })}
              className="h-9 w-40 rounded-lg border-border"
              aria-label="试卷"
            >
              <option value="">全部试卷</option>
              {papers.map((paper) => (
                <option key={paper.id} value={paper.id}>{paper.full_name}</option>
              ))}
            </Select>
          </FilterRow>
          <FilterRow label="章节">
            <Select
              value={filters.chapter}
              onChange={(event) => patchFilters({ chapter: event.target.value, kpId: '' })}
              className="h-9 w-40 rounded-lg border-border"
              aria-label="章节"
            >
              <option value="">全部章节</option>
              {Array.from(new Set((meta.data?.kps ?? []).map((kp) => kp.category).filter(Boolean))).map((category) => (
                <option key={category} value={category}>{category}</option>
              ))}
            </Select>
          </FilterRow>
          <FilterRow label="考点">
            <Select
              value={filters.kpId}
              onChange={(event) => patchFilters({ kpId: event.target.value })}
              className="h-9 w-40 rounded-lg border-border"
              aria-label="考点"
            >
              <option value="">全部考点</option>
              {(meta.data?.kps ?? [])
                .filter((kp) => !filters.chapter || kp.category === filters.chapter)
                .map((kp) => (
                  <option key={kp.id} value={kp.id}>{kp.name}</option>
                ))}
            </Select>
          </FilterRow>
          <FilterRow label="题型">
            <div className="flex gap-1 rounded-md border border-border p-0.5">
              {(['all', 'single', 'multi'] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => patchFilters({ type })}
                  className={cn(
                    'h-7 rounded px-2.5 text-meta transition-colors',
                    filters.type === type ? 'btn-ink font-medium' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {type === 'all' ? '全部' : type === 'single' ? '单选题' : '多选题'}
                </button>
              ))}
            </div>
          </FilterRow>
          <FilterRow label="自评">
            <div className="flex gap-1 rounded-md border border-border p-0.5">
              <button
                type="button"
                onClick={() => patchFilters({ selfLevel: '' })}
                className={cn(
                  'h-7 rounded px-2.5 text-meta transition-colors',
                  !filters.selfLevel ? 'btn-ink font-medium' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                全部
              </button>
              {(['understand', 'lucky', 'dont_know'] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => patchFilters({ selfLevel: level })}
                  className={cn(
                    'h-7 rounded px-2.5 text-meta transition-colors',
                    filters.selfLevel === level ? 'btn-ink font-medium' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {SELF_LEVEL_LABELS[level]}
                </button>
              ))}
            </div>
          </FilterRow>
          <FilterRow label="只看收藏">
            <Switch checked={filters.favorite} onCheckedChange={(value) => patchFilters({ favorite: value })} aria-label="只看收藏" />
          </FilterRow>
          <FilterRow label="显示已归档">
            <Switch checked={filters.includeArchived} onCheckedChange={(value) => patchFilters({ includeArchived: value })} aria-label="显示已归档" />
          </FilterRow>
        </div>
      </Modal>

      {setup ? (
        <PracticeSetupModal
          open
          onClose={() => setSetup(null)}
          kind={setup.kind}
          paperId={setup.paperId}
          collectionId={setup.collectionId}
          questionIds={setup.questionIds}
          paperTitle={setup.kind === 'custom' ? papers.find((paper) => paper.id === setup.paperId)?.full_name : scopeLabel}
          questionCount={setup.questionIds?.length ?? total}
          defaultDuration={papers.find((paper) => paper.id === setup.paperId)?.default_duration_minutes}
          scopeLabel={setup.kind === 'mistakes' ? `${scopeLabel} · ${total} 题` : undefined}
          initialInclude={{ lucky: filters.includeLucky, dontKnow: filters.includeDontKnow }}
          initialQuestionType={filters.type}
        />
      ) : null}

    </PageShell>
  );
}

function FilterRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 border-t border-border py-2">
      <div className="min-w-0">
        <div className="text-body text-foreground">{label}</div>
        {hint ? <div className="text-meta text-muted-foreground">{hint}</div> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
