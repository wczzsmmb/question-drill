import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronDown, ChevronLeft, ChevronRight, Pencil } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { DemoNotice, PageShell } from '../components/Layout';
import { PracticeSetupModal } from '../components/PracticeSetup';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import { ErrorState, LoadingState } from '../components/ui/states';
import type { PaperDetail, SessionKind } from '../types';
import { KIND_LABELS } from '../types';
import { cn } from '../lib/cn';
import { fmtDateTime, fmtDuration, ordinal, shortCollectionName } from '../lib/format';

const ROW = 'flex items-center gap-3 border-b border-border py-4';

export default function PaperPage() {
  const { id } = useParams();
  const paperId = Number(id);
  const { data, loading, error, reload } = useAsync<PaperDetail>(() => api.get(`/papers/${paperId}`), [paperId]);
  const [setup, setSetup] = useState<{ kind: SessionKind; questionIds?: number[] } | null>(null);
  const [showQuestions, setShowQuestions] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [typeFilter, setTypeFilter] = useState<'all' | 'single' | 'multi'>('all');

  const filtered = useMemo(() => {
    if (!data) return [];
    return data.questions.filter((q) => typeFilter === 'all' || q.type === typeFilter);
  }, [data, typeFilter]);

  const mistakeCount = data?.stats.mistakeStats.question_count ?? 0;
  const inProgress = data?.overview.groups.flatMap((group) => group.items).find((session) => session.status === 'in_progress');

  return (
    <PageShell>
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/"
          className="-ml-1 inline-flex min-w-0 items-center gap-0.5 text-label text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronLeft className="size-4 shrink-0" strokeWidth={1.8} />
          <span className="truncate">{data ? shortCollectionName(data.collection.name) : '试卷'}</span>
        </Link>
        {data ? (
          <Link
            to={`/admin/papers/${paperId}`}
            aria-label="题目管理"
            className="-mr-1 rounded-md p-1.5 text-muted-foreground transition-colors hover:text-foreground"
          >
            <Pencil className="size-[18px]" strokeWidth={1.7} />
          </Link>
        ) : null}
      </div>

      {loading ? <LoadingState lines={6} /> : null}
      {error ? <ErrorState error={error} onRetry={reload} /> : null}

      {data ? (
        <div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-page font-bold tracking-tight text-foreground">{data.paper.full_name}</h1>
            {data.paper.is_demo ? (
              <span className="rounded border border-border px-1.5 text-meta text-muted-foreground">演示</span>
            ) : null}
          </div>
          <p className="mt-1 text-label tabular-nums text-muted-foreground">
            {data.stats.questionCount} 题 · {data.stats.maxScore} 分 · 单选 {data.stats.singleCount} / 多选{' '}
            {data.stats.multiCount}
          </p>
          <p className="mt-0.5 text-meta tabular-nums text-muted-foreground">
            {data.paper.year} · 限时 {data.paper.default_duration_minutes} 分钟
          </p>

          {data.collection.isDemo ? (
            <div className="mt-4">
              <DemoNotice compact />
            </div>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center gap-4">
            {inProgress ? (
              <>
                <Button asChild className="px-5 font-semibold">
                  <Link to={`/practice/${inProgress.id}`}>继续练习</Link>
                </Button>
                <button
                  type="button"
                  onClick={() => setSetup({ kind: 'full' })}
                  className="inline-flex items-center gap-1 text-label font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  重新练习
                </button>
              </>
            ) : (
              <Button onClick={() => setSetup({ kind: 'full' })} className="px-5 font-semibold">
                开始练习
              </Button>
            )}
            <button
              type="button"
              onClick={() => setSetup({ kind: 'mistakes' })}
              className="inline-flex items-center gap-1 text-label font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              只练错题
              {mistakeCount > 0 ? <span className="tabular-nums">({mistakeCount})</span> : null}
            </button>
          </div>

          <section className="mt-8">
            <div className="flex items-end justify-between gap-3">
              <h2 className="text-heading font-semibold text-foreground">作答记录</h2>
              <Link
                to={`/records?paperId=${paperId}`}
                className="inline-flex items-center gap-1 text-label text-muted-foreground transition-colors hover:text-foreground"
              >
                全部 <ChevronRight className="size-3.5" strokeWidth={1.8} />
              </Link>
            </div>

            <div className="mt-2 border-t border-border">
              {data.overview.groups.filter((group) => group.total > 0).length === 0 ? (
                <p className="py-4 text-label text-muted-foreground">暂无练习记录</p>
              ) : null}

              {data.overview.groups
                .filter((group) => group.total > 0)
                .map((group) => (
                  <div key={group.kind}>
                    <div className="flex items-baseline justify-between gap-3 pt-4">
                      <h3 className="text-label font-medium text-foreground">{KIND_LABELS[group.kind]}</h3>
                      <span className="text-meta tabular-nums text-muted-foreground">{group.total} 次</span>
                    </div>
                    {group.items.slice(0, 4).map((session) => {
                      const graded = session.isGraded && session.status === 'completed';
                      const to = session.status === 'in_progress' ? `/practice/${session.id}` : `/records/${session.id}`;
                      const primary = graded
                        ? `${session.score ?? 0}/${session.maxScore ?? 0}`
                        : session.status === 'in_progress'
                          ? `已答 ${session.answeredCount}/${session.total}`
                          : `${session.correctCount + session.wrongCount} 题判分`;
                      return (
                        <Link key={session.id} to={to} className={cn('group', ROW)}>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-label tabular-nums text-muted-foreground">
                              <span className="font-semibold text-foreground">
                                {ordinal(session.sequenceNumber)}
                              </span>
                              <span className="text-border">｜</span>
                              <span>{primary}</span>
                              <span className="text-border">｜</span>
                              <span>用时 {fmtDuration(session.elapsedMs)}</span>
                            </div>
                            <p className="mt-0.5 truncate text-meta tabular-nums text-muted-foreground">
                              {session.status === 'in_progress'
                                ? '进行中'
                                : session.status === 'abandoned'
                                  ? '已放弃'
                                  : fmtDateTime(session.completedAt ?? session.startedAt)}
                            </p>
                          </div>
                          <ChevronRight
                            className="size-4 shrink-0 text-muted-foreground/50 transition-transform duration-150 group-hover:translate-x-0.5"
                            strokeWidth={1.8}
                          />
                        </Link>
                      );
                    })}
                    {group.total > 4 ? (
                      <Link
                        to={`/records?paperId=${paperId}&kind=${group.kind}`}
                        className="flex items-center justify-between border-b border-border py-2.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
                      >
                        查看全部 {group.total} 次
                        <ChevronRight className="size-3.5" strokeWidth={1.8} />
                      </Link>
                    ) : null}
                  </div>
                ))}
            </div>
          </section>

          <section className="mt-8">
            <button
              type="button"
              onClick={() => setShowQuestions((value) => !value)}
              aria-expanded={showQuestions}
              className="flex w-full items-center justify-between border-b border-border py-3.5 text-left"
            >
              <span className="text-label font-medium text-foreground">自选题目</span>
              <span className="inline-flex items-center gap-1 text-label text-muted-foreground">
                {showQuestions ? '收起' : '展开'}
                <ChevronDown
                  className={cn('size-4 transition-transform duration-150', showQuestions && 'rotate-180')}
                  strokeWidth={1.8}
                />
              </span>
            </button>

            {showQuestions ? (
              <div className="mt-3">
                <div className="flex items-center gap-4 border-b border-border">
                  {(['all', 'single', 'multi'] as const).map((type) => {
                    const active = typeFilter === type;
                    return (
                      <button
                        key={type}
                        type="button"
                        onClick={() => setTypeFilter(type)}
                        aria-pressed={active}
                        className={cn(
                          'relative -mb-px pb-2 text-label transition-colors',
                          active ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {type === 'all' ? '全部' : type === 'single' ? '单选' : '多选'}
                        {active ? (
                          <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t-sm bg-primary" />
                        ) : null}
                      </button>
                    );
                  })}
                  <div className="ml-auto flex items-center gap-3 pb-2 text-label text-muted-foreground">
                    <button
                      type="button"
                      onClick={() => setSelected(filtered.map((q) => q.id))}
                      className="transition-colors hover:text-foreground"
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelected([])}
                      className="transition-colors hover:text-foreground"
                    >
                      清空
                    </button>
                  </div>
                </div>

                <div className="max-h-80 overflow-y-auto scroll-thin">
                  {filtered.map((q) => {
                    const checked = selected.includes(q.id);
                    return (
                      <label
                        key={q.id}
                        className="flex cursor-pointer items-start gap-3 border-b border-border py-3"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(value) =>
                            setSelected((prev) => (value === true ? [...prev, q.id] : prev.filter((x) => x !== q.id)))
                          }
                          className="mt-0.5"
                        />
                        <span className="min-w-0 flex-1 text-label leading-5 text-foreground">
                          <span className="mr-1.5 tabular-nums text-muted-foreground">第{q.number}题</span>
                          <span className="mr-1.5 text-meta text-muted-foreground">
                            {q.type === 'single' ? '单选' : '多选'}
                          </span>
                          <span className="line-clamp-2">{q.stem}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>

                <div className="mt-3 flex items-center justify-between gap-3">
                  <span className="text-meta tabular-nums text-muted-foreground">
                    已选 {selected.length} 题
                  </span>
                  <Button
                    size="sm"
                    className="px-3.5 font-semibold"
                    disabled={selected.length === 0}
                    onClick={() => setSetup({ kind: 'custom', questionIds: selected })}
                  >
                    练习所选
                  </Button>
                </div>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {data && setup ? (
        <PracticeSetupModal
          open
          onClose={() => setSetup(null)}
          kind={setup.kind}
          paperId={paperId}
          questionIds={setup.questionIds}
          paperTitle={data.paper.full_name}
          questionCount={setup.kind === 'custom' ? setup.questionIds?.length ?? 0 : data.stats.questionCount}
          maxScore={data.stats.maxScore}
          defaultDuration={data.paper.default_duration_minutes}
          scopeLabel={setup.kind === 'mistakes' ? `${data.paper.full_name} · ${mistakeCount} 道错题` : undefined}
        />
      ) : null}
    </PageShell>
  );
}
