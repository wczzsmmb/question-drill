import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Archive, ChevronDown, History, Search, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import { api, qs } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { PracticeSetupModal } from '../components/PracticeSetup';
import { QuestionHistoryModal } from '../components/QuestionHistory';
import { Button } from '../components/ui/button';
import { Input, Select } from '../components/ui/form-controls';
import { Textarea } from '../components/ui/textarea';
import { Modal } from '../components/ui/responsive-dialog';
import { Switch } from '../components/ui/switch';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/states';
import { useToast } from '../context/ToastContext';
import { cn } from '../lib/cn';
import { SELF_LEVEL_LABELS, type CollectionSummary, type KnowledgePoint, type MistakeItem, type PaperSummary, type SelfLevel, type SessionKind } from '../types';

interface Filters {
  collectionId: string;
  paperId: string;
  kpId: string;
  type: 'all' | 'single' | 'multi';
  selfLevel: '' | SelfLevel;
  minErrors: string;
  includeLucky: boolean;
  includeDontKnow: boolean;
  includeUnanswered: boolean;
  includeArchived: boolean;
}

const EMPTY_FILTERS: Filters = {
  collectionId: '',
  paperId: '',
  kpId: '',
  type: 'all',
  selfLevel: '',
  minErrors: '',
  includeLucky: false,
  includeDontKnow: false,
  includeUnanswered: false,
  includeArchived: false,
};

export default function MistakesPage() {
  const [searchParams] = useSearchParams();
  const { show } = useToast();
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<MistakeItem[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [savingNote, setSavingNote] = useState<number | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [historyId, setHistoryId] = useState<number | null>(null);
  const [setup, setSetup] = useState<{ kind: SessionKind; paperId?: number; collectionId?: number; questionIds?: number[] } | null>(null);

  const meta = useAsync<{ collections: CollectionSummary[]; papers: PaperSummary[]; kps: KnowledgePoint[] }>(async () => {
    const [collections, papers, kps] = await Promise.all([
      api.get<CollectionSummary[]>('/collections'),
      api.get<PaperSummary[]>('/papers'),
      api.get<KnowledgePoint[]>('/knowledge-points'),
    ]);
    return { collections, papers, kps };
  });
  const stats = useAsync<{ question_count: number; attempt_count: number; wrong_count: number | null; unanswered_count: number | null }>(
    () => api.get(`/mistakes/stats${qs({ paperId: filters.paperId || undefined, collectionId: filters.collectionId || undefined })}`),
    [filters.paperId, filters.collectionId],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => {
    setPage(1);
    setSelected([]);
  }, [filters, search]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .get<{ items: MistakeItem[]; total: number; hasMore: boolean }>(
        `/mistakes${qs({
          collectionId: filters.collectionId || undefined,
          paperId: filters.paperId || undefined,
          knowledgePointId: filters.kpId || undefined,
          questionType: filters.type,
          selfLevel: filters.selfLevel || undefined,
          minErrors: filters.minErrors || undefined,
          includeLucky: filters.includeLucky,
          includeDontKnow: filters.includeDontKnow,
          includeUnanswered: filters.includeUnanswered,
          includeArchived: filters.includeArchived,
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
        setNotes((prev) => {
          const next = { ...prev };
          for (const item of result.items) if (!(item.questionId in next)) next[item.questionId] = item.note;
          return next;
        });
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
    if (focus) setHistoryId(focus);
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
    filters.kpId,
    filters.type !== 'all',
    filters.selfLevel,
    filters.minErrors,
    filters.includeLucky,
    filters.includeDontKnow,
    filters.includeUnanswered,
    filters.includeArchived,
  ].filter(Boolean).length;

  function patchFilters(patch: Partial<Filters>) {
    setFilters((prev) => ({ ...prev, ...patch, ...(patch.collectionId !== undefined ? { paperId: '' } : {}) }));
  }

  async function archive(item: MistakeItem, archived: boolean) {
    try {
      await api.post(`/mistakes/question/${item.questionId}/archive`, { archived });
      setItems((prev) => (archived && !filters.includeArchived ? prev.filter((row) => row.questionId !== item.questionId) : prev));
      show(archived ? '已归档' : '已取消归档', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    }
  }

  async function saveNote(questionId: number) {
    setSavingNote(questionId);
    try {
      await api.put(`/mistakes/question/${questionId}/note`, { content: notes[questionId] ?? '' });
      show('已保存', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setSavingNote(null);
    }
  }

  return (
    <PageShell>
      <div>
        <h1 className="text-page font-bold tracking-tight text-foreground">错题</h1>
        <p className="mt-0.5 text-label tabular-nums text-muted-foreground">
          {total} 道 · 累计错 {stats.data?.wrong_count ?? 0} 次 · 未答 {stats.data?.unanswered_count ?? 0}
        </p>
      </div>

      <div className="mt-5 flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground/70" strokeWidth={1.8} />
          <Input
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="搜索题目或试卷"
            className="h-9 rounded-lg border-border pl-8 text-label"
          />
        </div>
        <Button variant="secondary" size="default" onClick={() => setShowFilters(true)} className="gap-1.5 px-3.5">
          <SlidersHorizontal className="size-4" strokeWidth={1.8} />
          筛选
          {activeFilters ? <span className="tabular-nums text-muted-foreground">{activeFilters}</span> : null}
        </Button>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          variant={scopeLabel ? 'default' : 'secondary'}
          size="sm"
          className="px-3.5 font-semibold"
          disabled={!scopeLabel}
          onClick={() =>
            setSetup({
              kind: 'mistakes',
              paperId: filters.paperId ? Number(filters.paperId) : undefined,
              collectionId: !filters.paperId && filters.collectionId ? Number(filters.collectionId) : undefined,
            })
          }
        >
          错题练习
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="px-3.5"
          disabled={selected.length === 0 || selectedPaperIds.length !== 1}
          onClick={() => setSetup({ kind: 'custom', paperId: selectedPaperIds[0], questionIds: selected })}
        >
          练习所选{selected.length ? ` ${selected.length}` : ''}
        </Button>
        {!scopeLabel ? <span className="text-meta text-muted-foreground">选择试卷或题集</span> : null}
        {selectedPaperIds.length > 1 ? <span className="text-meta text-destructive">跨套卷</span> : null}
      </div>

      {loading && page === 1 ? <LoadingState lines={7} /> : null}
      {error ? <ErrorState error={error} onRetry={() => setPage(1)} /> : null}
      {!loading && !error && items.length === 0 ? (
        <div className="mt-6">
          <EmptyState icon={<TriangleAlert className="size-5" />} title="没有符合条件的错题" description="默认只显示客观答错的题。" />
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="mt-3">
          {items.map((item) => {
            const isOpen = expanded === item.questionId;
            const metaLine = [
              item.paperName,
              item.kpNames.slice(0, 2).join(' · '),
              `错 ${item.wrongCount} 次`,
              item.selfLevel ? SELF_LEVEL_LABELS[item.selfLevel] : '',
              item.archivedAt ? '已归档' : '',
            ].filter(Boolean);
            return (
              <div key={item.questionId} className="flex items-start gap-3 border-b border-border py-4">
                <input
                  type="checkbox"
                  aria-label={`选择第 ${item.number} 题`}
                  className="mt-[7px] size-4 shrink-0 accent-[hsl(var(--primary))]"
                  checked={selected.includes(item.questionId)}
                  onChange={(event) =>
                    setSelected((prev) => (event.target.checked ? [...prev, item.questionId] : prev.filter((id) => id !== item.questionId)))
                  }
                />
                <span className="mt-px w-7 shrink-0 text-right text-label tabular-nums text-muted-foreground">{item.number}</span>
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setExpanded(isOpen ? null : item.questionId)}
                    className="block w-full truncate text-left text-title font-semibold text-foreground"
                    title={item.stem}
                  >
                    {item.stem}
                  </button>
                  <p className="mt-0.5 truncate text-label tabular-nums text-muted-foreground">
                    {metaLine.join(' ｜ ')}
                  </p>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-meta text-muted-foreground">
                    <button
                      type="button"
                      onClick={() => setExpanded(isOpen ? null : item.questionId)}
                      aria-expanded={isOpen}
                      className="inline-flex items-center gap-0.5 transition-colors hover:text-foreground"
                    >
                      笔记与说明
                      <ChevronDown className={cn('size-3.5 transition-transform', isOpen && 'rotate-180')} strokeWidth={1.8} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryId(item.questionId)}
                      className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
                    >
                      <History className="size-3.5" strokeWidth={1.8} /> 历次
                    </button>
                    <button
                      type="button"
                      onClick={() => void archive(item, !item.archivedAt)}
                      className="ml-auto inline-flex items-center gap-1 transition-colors hover:text-foreground"
                    >
                      <Archive className="size-3.5" strokeWidth={1.8} /> {item.archivedAt ? '取消归档' : '归档'}
                    </button>
                  </div>

                  {isOpen ? (
                    <div className="mt-2.5 rounded-lg bg-muted/60 p-3">
                      {item.latest ? (
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-meta tabular-nums text-muted-foreground">
                          <span>最近 {item.latest.result === 'correct' ? '答对' : item.latest.result === 'wrong' ? '答错' : '未答'}</span>
                          <span>选 {item.latest.answerLabels.join('、') || '—'}</span>
                          <span>正确 {item.latest.correctLabels.join('、')}</span>
                          {item.latest.missedLabels.length ? <span>漏选 {item.latest.missedLabels.join('、')}</span> : null}
                          {item.latest.extraLabels.length ? <span>误选 {item.latest.extraLabels.join('、')}</span> : null}
                          <span>作答 {item.attemptCount} ｜ 错 {item.wrongCount}</span>
                          {item.unansweredCount > 0 ? <span>未答 {item.unansweredCount}</span> : null}
                        </div>
                      ) : null}
                      <Textarea
                        rows={2}
                        value={notes[item.questionId] ?? ''}
                        onChange={(event) => setNotes((prev) => ({ ...prev, [item.questionId]: event.target.value }))}
                        placeholder="错因"
                        className={cn('min-h-0 rounded-lg border-border bg-card', item.latest && 'mt-2.5')}
                      />
                      <div className="mt-2.5 flex flex-wrap items-center gap-3">
                        <Button size="sm" className="px-3.5 font-semibold" onClick={() => void saveNote(item.questionId)} loading={savingNote === item.questionId}>
                          保存
                        </Button>
                        <Link to={`/admin/questions/${item.questionId}`} className="text-meta text-muted-foreground transition-colors hover:text-foreground">
                          编辑解析
                        </Link>
                        <button
                          type="button"
                          className="ml-auto text-meta text-muted-foreground transition-colors hover:text-foreground"
                          onClick={() => setSetup({ kind: 'custom', paperId: item.paperId, questionIds: [item.questionId] })}
                        >
                          单题练习
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {hasMore ? (
        <div className="mt-6 text-center">
          <Button variant="secondary" size="sm" onClick={() => setPage((value) => value + 1)} loading={loading}>
            加载更多
          </Button>
        </div>
      ) : null}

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
          <FilterRow label="考点">
            <Select
              value={filters.kpId}
              onChange={(event) => patchFilters({ kpId: event.target.value })}
              className="h-9 w-40 rounded-lg border-border"
              aria-label="考点"
            >
              <option value="">全部考点</option>
              {(meta.data?.kps ?? []).map((kp) => (
                <option key={kp.id} value={kp.id}>{kp.name}</option>
              ))}
            </Select>
          </FilterRow>
          <FilterRow label="错误次数 ≥">
            <Input
              type="number"
              min={0}
              value={filters.minErrors}
              onChange={(event) => patchFilters({ minErrors: event.target.value })}
              className="h-9 w-16 rounded-lg border-border px-2 text-right tabular-nums"
              aria-label="错误次数下限"
            />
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
                  {type === 'all' ? '全部' : type === 'single' ? '单选' : '多选'}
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
          <FilterRow label="纳入“侥幸”" hint="把自评侥幸的题也算进来">
            <Switch checked={filters.includeLucky} onCheckedChange={(value) => patchFilters({ includeLucky: value })} aria-label="纳入侥幸" />
          </FilterRow>
          <FilterRow label="纳入“不会”" hint="把自评不会的题也算进来">
            <Switch checked={filters.includeDontKnow} onCheckedChange={(value) => patchFilters({ includeDontKnow: value })} aria-label="纳入不会" />
          </FilterRow>
          <FilterRow label="纳入未答" hint="把没有作答的题也算进来">
            <Switch checked={filters.includeUnanswered} onCheckedChange={(value) => patchFilters({ includeUnanswered: value })} aria-label="纳入未答" />
          </FilterRow>
          <FilterRow label="显示已归档" hint="包括已经归档的错题">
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
          initialInclude={{ lucky: filters.includeLucky, dontKnow: filters.includeDontKnow, unanswered: filters.includeUnanswered }}
          initialQuestionType={filters.type}
        />
      ) : null}

      {historyId !== null ? <QuestionHistoryModal open questionId={historyId} onClose={() => setHistoryId(null)} /> : null}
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
