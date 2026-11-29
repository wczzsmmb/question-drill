import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Play, SlidersHorizontal, X } from 'lucide-react';
import { api, qs } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { SessionRow } from '../components/SessionRow';
import { Button } from '../components/ui/button';
import { Modal } from '../components/ui/responsive-dialog';
import { Switch } from '../components/ui/switch';
import { ErrorState, LoadingState } from '../components/ui/states';
import { cn } from '../lib/cn';
import { useToast } from '../context/ToastContext';
import type { CollectionSummary, PaperSummary, SelfLevel, SessionSummary } from '../types';

interface RoamFilters {
  /** 0 = 不限；1/2/3 = 错误次数下限 */
  minWrong: number;
  unseenOnly: boolean;
  selfLevels: SelfLevel[];
  collectionIds: number[];
  paperIds: number[];
  questionType: 'all' | 'single' | 'multi';
  favorite: boolean;
}

const EMPTY: RoamFilters = {
  minWrong: 0,
  unseenOnly: false,
  selfLevels: [],
  collectionIds: [],
  paperIds: [],
  questionType: 'all',
  favorite: false,
};

const DURATIONS = [20, 25, 30, 40, 60];
const SELF_OPTIONS: { value: SelfLevel; label: string }[] = [
  { value: 'dont_know', label: '不会' },
  { value: 'lucky', label: '侥幸' },
  { value: 'understand', label: '掌握' },
];
const TYPE_OPTIONS: { value: RoamFilters['questionType']; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'single', label: '单选' },
  { value: 'multi', label: '多选' },
];
const WRONG_OPTIONS = [
  { value: 0, label: '不限' },
  { value: 1, label: '错 ≥1 次' },
  { value: 2, label: '错 ≥2 次' },
  { value: 3, label: '错 ≥3 次' },
];

function toggle(list: number[], id: number): number[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'h-8 rounded-lg border px-2.5 text-meta transition-[background-color,border-color,color] duration-150 active:scale-[0.98]',
        active ? 'border-foreground bg-foreground font-semibold text-background' : 'border-border bg-card text-foreground',
      )}
    >
      {children}
    </button>
  );
}

/** 漫游：筛选条件随便叠加，命中的题随机抽成一条长卷，不限题量、随时交卷 */
export default function RoamPage() {
  const navigate = useNavigate();
  const { show } = useToast();
  const collections = useAsync<CollectionSummary[]>(() => api.get('/collections'));
  const papers = useAsync<PaperSummary[]>(() => api.get('/papers'));
  const recent = useAsync<{ items: SessionSummary[] }>(() => api.get('/records?kind=custom&pageSize=8'));
  const [filters, setFilters] = useState<RoamFilters>(EMPTY);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [timed, setTimed] = useState(true);
  const [duration, setDuration] = useState(40);
  const [random, setRandom] = useState(true);
  const [busy, setBusy] = useState(false);

  const query = qs({
    minWrong: filters.minWrong || undefined,
    unseenOnly: filters.unseenOnly || undefined,
    selfLevels: filters.selfLevels.length ? filters.selfLevels.join(',') : undefined,
    collectionIds: filters.collectionIds.length ? filters.collectionIds.join(',') : undefined,
    paperIds: filters.paperIds.length ? filters.paperIds.join(',') : undefined,
    questionType: filters.questionType !== 'all' ? filters.questionType : undefined,
    favorite: filters.favorite || undefined,
  });
  const preview = useAsync<{ total: number }>(() => api.get(`/roam/preview${query}`), [query]);
  const total = preview.data?.total ?? 0;

  const allCollections = (collections.data ?? []);
  const papersInScope = (papers.data ?? []).filter(
    (paper) => filters.collectionIds.length === 0 || filters.collectionIds.includes(paper.collection_id),
  );
  const roams = (recent.data?.items ?? []).filter(
    (session) => (session as SessionSummary & { scope?: string }).scope === 'roam',
  );

  const chips = useMemo(() => {
    const list: { key: string; label: string; clear: () => void }[] = [];
    if (filters.minWrong > 0) {
      list.push({
        key: 'wrong',
        label: filters.minWrong > 1 ? `错 ≥${filters.minWrong} 次` : '错题',
        clear: () => setFilters((prev) => ({ ...prev, minWrong: 0 })),
      });
    }
    if (filters.unseenOnly) {
      list.push({ key: 'unseen', label: '未练过', clear: () => setFilters((prev) => ({ ...prev, unseenOnly: false })) });
    }
    for (const level of filters.selfLevels) {
      list.push({
        key: `self-${level}`,
        label: SELF_OPTIONS.find((item) => item.value === level)?.label ?? level,
        clear: () => setFilters((prev) => ({ ...prev, selfLevels: prev.selfLevels.filter((item) => item !== level) })),
      });
    }
    if (filters.questionType !== 'all') {
      list.push({
        key: 'type',
        label: filters.questionType === 'single' ? '单选' : '多选',
        clear: () => setFilters((prev) => ({ ...prev, questionType: 'all' })),
      });
    }
    for (const id of filters.collectionIds) {
      list.push({
        key: `collection-${id}`,
        label: allCollections.find((item) => item.id === id)?.name ?? `题集 ${id}`,
        clear: () =>
          setFilters((prev) => ({
            ...prev,
            collectionIds: prev.collectionIds.filter((item) => item !== id),
            paperIds: prev.paperIds.filter((paperId) => {
              const paper = (papers.data ?? []).find((item) => item.id === paperId);
              return paper ? paper.collection_id !== id : true;
            }),
          })),
      });
    }
    for (const id of filters.paperIds) {
      list.push({
        key: `paper-${id}`,
        label: (papers.data ?? []).find((item) => item.id === id)?.full_name ?? `套卷 ${id}`,
        clear: () => setFilters((prev) => ({ ...prev, paperIds: prev.paperIds.filter((item) => item !== id) })),
      });
    }
    if (filters.favorite) {
      list.push({ key: 'favorite', label: '收藏', clear: () => setFilters((prev) => ({ ...prev, favorite: false })) });
    }
    return list;
  }, [filters, allCollections, papers.data]);

  async function start() {
    setBusy(true);
    try {
      const created = await api.post<{ id: number }>('/roam-sessions', {
        filter: {
          minWrong: filters.minWrong || undefined,
          unseenOnly: filters.unseenOnly || undefined,
          selfLevels: filters.selfLevels.length ? filters.selfLevels : undefined,
          collectionIds: filters.collectionIds.length ? filters.collectionIds : undefined,
          paperIds: filters.paperIds.length ? filters.paperIds : undefined,
          questionType: filters.questionType,
          favorite: filters.favorite || undefined,
        },
        durationMinutes: timed ? duration : null,
        questionOrder: random ? 'random' : 'original',
        optionOrder: 'original',
      });
      navigate(`/practice/${created.id}`);
    } catch (error) {
      show((error as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageShell>
      <section className="app-card mb-2.5 px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-title font-semibold tracking-tight text-foreground">漫游</h2>
          <Button variant="secondary" size="sm" onClick={() => setSheetOpen(true)} className="gap-1.5 px-3">
            <SlidersHorizontal className="size-4" strokeWidth={1.8} />
            筛选
            {chips.length ? <span className="tabular-nums text-muted-foreground">{chips.length}</span> : null}
          </Button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {chips.length === 0 ? (
            <span className="text-label text-muted-foreground">不限条件 · 全部题库</span>
          ) : (
            chips.map((chip) => (
              <span
                key={chip.key}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-muted/60 pl-2.5 pr-1.5 text-meta text-foreground"
              >
                {chip.label}
                <button
                  type="button"
                  onClick={chip.clear}
                  aria-label={`移除 ${chip.label}`}
                  className="inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="size-3" strokeWidth={2.4} />
                </button>
              </span>
            ))
          )}
        </div>

        <p className="mt-2 text-meta tabular-nums text-muted-foreground">
          {preview.loading ? '正在统计题目…' : preview.error ? '统计失败，可重试' : `符合条件 ${total} 道题`}
        </p>

        <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3">
          <div className="min-w-0">
            <p className="text-label font-medium text-foreground">计时</p>
            <p className="text-meta text-muted-foreground">{timed ? `${duration} 分钟后到点提醒` : '不限时'}</p>
          </div>
          <Switch checked={timed} onCheckedChange={setTimed} aria-label="计时" />
        </div>
        {timed ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {DURATIONS.map((value) => (
              <Chip key={value} active={duration === value} onClick={() => setDuration(value)}>
                {value} 分
              </Chip>
            ))}
          </div>
        ) : null}

        <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3">
          <div className="min-w-0">
            <p className="text-label font-medium text-foreground">随机题序</p>
            <p className="text-meta text-muted-foreground">{random ? '每次从条件里重新抽' : '按原卷题号顺序'}</p>
          </div>
          <Switch checked={random} onCheckedChange={setRandom} aria-label="随机题序" />
        </div>

        <Button
          onClick={() => void start()}
          loading={busy}
          disabled={busy || total === 0}
          className="mt-4 h-11 w-full gap-1.5 font-semibold"
        >
          <Play className="size-4" strokeWidth={2.2} />
          {total === 0 ? '没有符合条件的题' : '开始漫游'}
        </Button>
      </section>

      <div className="flex items-baseline justify-between px-1 pb-2">
        <h2 className="text-label font-semibold text-foreground">最近漫游</h2>
        {roams.length > 0 ? <span className="text-meta tabular-nums text-muted-foreground">{roams.length} 条</span> : null}
      </div>

      {recent.loading && roams.length === 0 ? (
        <div className="app-card">
          <LoadingState lines={4} />
        </div>
      ) : null}
      {recent.error ? (
        <div className="app-card">
          <ErrorState error={recent.error} onRetry={recent.reload} />
        </div>
      ) : null}
      {!recent.loading && roams.length === 0 ? (
        <div className="app-card px-4 py-6 text-center text-meta text-muted-foreground">还没有漫游记录，设好条件开始吧。</div>
      ) : null}

      {roams.length > 0 ? (
        <div className="app-card mb-2.5 divide-y divide-border px-3.5">
          {roams.map((session) => (
            <SessionRow key={session.id} session={session} showTitle />
          ))}
        </div>
      ) : null}

      <Modal
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="筛选"
        footer={
          <>
            <Button variant="secondary" onClick={() => setFilters(EMPTY)}>
              重置
            </Button>
            <Button onClick={() => setSheetOpen(false)} className="font-semibold">
              完成
            </Button>
          </>
        }
      >
        <div className="space-y-5 pb-2">
          <section>
            <p className="mb-2 text-label font-semibold text-foreground">错题次数</p>
            <div className="flex flex-wrap gap-1.5">
              {WRONG_OPTIONS.map((option) => (
                <Chip
                  key={option.value}
                  active={filters.minWrong === option.value}
                  onClick={() => setFilters((prev) => ({ ...prev, minWrong: option.value }))}
                >
                  {option.label}
                </Chip>
              ))}
            </div>
          </section>

          <section className="flex items-center justify-between gap-3 border-t border-border pt-4">
            <div className="min-w-0">
              <p className="text-label font-medium text-foreground">只看没练过的</p>
              <p className="text-meta text-muted-foreground">从没做过（含没提交过）的题</p>
            </div>
            <Switch
              checked={filters.unseenOnly}
              onCheckedChange={(value) => setFilters((prev) => ({ ...prev, unseenOnly: value }))}
              aria-label="只看没练过的"
            />
          </section>

          <section>
            <p className="mb-2 text-label font-semibold text-foreground">自评</p>
            <div className="flex flex-wrap gap-1.5">
              {SELF_OPTIONS.map((option) => (
                <Chip
                  key={option.value}
                  active={filters.selfLevels.includes(option.value)}
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      selfLevels: prev.selfLevels.includes(option.value)
                        ? prev.selfLevels.filter((item) => item !== option.value)
                        : [...prev.selfLevels, option.value],
                    }))
                  }
                >
                  {option.label}
                </Chip>
              ))}
            </div>
          </section>

          <section>
            <p className="mb-2 text-label font-semibold text-foreground">题型</p>
            <div className="flex flex-wrap gap-1.5">
              {TYPE_OPTIONS.map((option) => (
                <Chip
                  key={option.value}
                  active={filters.questionType === option.value}
                  onClick={() => setFilters((prev) => ({ ...prev, questionType: option.value }))}
                >
                  {option.label}
                </Chip>
              ))}
            </div>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-label font-semibold text-foreground">题集</p>
              {filters.collectionIds.length ? (
                <button
                  type="button"
                  onClick={() => setFilters((prev) => ({ ...prev, collectionIds: [], paperIds: [] }))}
                  className="text-meta text-muted-foreground transition-colors hover:text-foreground"
                >
                  清空
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {allCollections.map((collection) => (
                <Chip
                  key={collection.id}
                  active={filters.collectionIds.includes(collection.id)}
                  onClick={() => setFilters((prev) => ({ ...prev, collectionIds: toggle(prev.collectionIds, collection.id) }))}
                >
                  {collection.name}
                </Chip>
              ))}
            </div>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-label font-semibold text-foreground">套卷</p>
              {filters.paperIds.length ? (
                <button
                  type="button"
                  onClick={() => setFilters((prev) => ({ ...prev, paperIds: [] }))}
                  className="text-meta text-muted-foreground transition-colors hover:text-foreground"
                >
                  清空
                </button>
              ) : null}
            </div>
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {papersInScope.map((paper) => (
                <Chip
                  key={paper.id}
                  active={filters.paperIds.includes(paper.id)}
                  onClick={() => setFilters((prev) => ({ ...prev, paperIds: toggle(prev.paperIds, paper.id) }))}
                >
                  {paper.full_name}
                </Chip>
              ))}
            </div>
          </section>

          <section className="flex items-center justify-between gap-3 border-t border-border pt-4">
            <div className="min-w-0">
              <p className="text-label font-medium text-foreground">只看收藏</p>
              <p className="text-meta text-muted-foreground">刷题时点星标过的题</p>
            </div>
            <Switch
              checked={filters.favorite}
              onCheckedChange={(value) => setFilters((prev) => ({ ...prev, favorite: value }))}
              aria-label="只看收藏"
            />
          </section>
        </div>
      </Modal>
    </PageShell>
  );
}
