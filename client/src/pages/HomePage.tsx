import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, FileText, Settings } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { PracticeSetupModal } from '../components/PracticeSetup';
import { Button } from '../components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu';
import { ErrorState } from '../components/ui/states';
import { cn } from '../lib/cn';
import { ordinal, shortCollectionName } from '../lib/format';
import type { HomeData, PaperSummary, SessionKind } from '../types';

export default function HomePage() {
  const { data, error, reload } = useAsync<HomeData>(() => api.get('/home'));
  const [year, setYear] = useState<number | null>(null);
  const [collectionId, setCollectionId] = useState<number | null>(null);
  const [setup, setSetup] = useState<{ paper: PaperSummary; kind: SessionKind } | null>(null);

  useEffect(() => {
    if (!data || year !== null) return;
    const firstYear = Math.max(...data.collections.map((item) => item.year));
    setYear(firstYear);
    const firstCollection =
      data.collections
        .filter((item) => item.year === firstYear)
        .sort((a, b) => Number(a.is_demo) - Number(b.is_demo) || a.sort_order - b.sort_order)[0] ?? null;
    setCollectionId(firstCollection?.id ?? null);
  }, [data, year]);

  const years = useMemo(
    () => Array.from(new Set((data?.collections ?? []).map((item) => item.year))).sort((a, b) => b - a),
    [data],
  );
  const collections = (data?.collections ?? [])
    .filter((item) => item.year === year)
    .sort((a, b) => Number(a.is_demo) - Number(b.is_demo) || a.sort_order - b.sort_order);
  const currentCollection = collections.find((item) => item.id === collectionId) ?? collections[0];
  const papers = (data?.papers ?? []).filter((item) => item.collection_id === currentCollection?.id);
  const totalQuestions = papers.reduce((sum, paper) => sum + paper.question_count, 0);

  function pickYear(next: number) {
    setYear(next);
    const candidate = data?.collections.find((collection) => collection.year === next);
    setCollectionId(candidate?.id ?? null);
  }

  return (
    <PageShell>
      <div className="flex gap-7 overflow-x-auto border-b border-border">
        {collections.map((collection) => {
          const active = currentCollection?.id === collection.id;
          return (
            <button
              key={collection.id}
              type="button"
              onClick={() => setCollectionId(collection.id)}
              aria-pressed={active}
              className={cn(
                'relative -mb-px shrink-0 whitespace-nowrap pb-2.5 text-title transition-colors',
                active ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {shortCollectionName(collection.name)}
              {active ? <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t-sm bg-primary" /> : null}
            </button>
          );
        })}
      </div>

      {currentCollection?.is_demo ? (
        <p className="mt-3 text-meta text-muted-foreground">演示题库：原创演示题，不是肖秀荣原题</p>
      ) : null}

      {error ? (
        <div className="mt-6">
          <ErrorState error={error} onRetry={reload} />
        </div>
      ) : null}

      {data ? (
        <>
          <div className="mt-6 flex items-baseline justify-between gap-4">
            <h2 className="text-heading font-semibold text-foreground">全部套卷</h2>
            <span className="text-body tabular-nums text-muted-foreground">
              {papers.length} 套 / {totalQuestions} 题
            </span>
          </div>

          <div className="mt-3 border-t border-border">
            {papers.map((paper) => {
              const running = data.inProgress.find((session) => session.paperId === paper.id);
              const done = (paper.fullCount ?? 0) > 0;
              const scored = paper.lastScore !== null && paper.lastScore !== undefined;
              return (
                <div
                  key={paper.id}
                  className="group relative flex items-center gap-3.5 border-b border-border py-4"
                >

                  <Link to={`/papers/${paper.id}`} className="shrink-0" aria-label={`${paper.name} 详情`}>
                    <FileText className="size-[22px] text-muted-foreground/70" strokeWidth={1.6} />
                  </Link>

                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <Link
                        to={`/papers/${paper.id}`}
                        className="min-w-0 truncate text-title font-semibold text-foreground"
                      >
                        {paper.name}
                      </Link>
                      {running ? (
                        <span className="shrink-0 text-label text-muted-foreground">进行中</span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 truncate text-label tabular-nums text-muted-foreground">
                      {`${paper.question_count} 题 · ${paper.max_score} 分`}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center">
                    {running ? (
                      <Button asChild size="sm" className="px-3.5 font-semibold">
                        <Link to={`/practice/${running.id}`}>继续</Link>
                      </Button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSetup({ paper, kind: 'full' })}
                        className="inline-flex items-center gap-1 text-body font-semibold text-foreground transition-colors hover:text-primary"
                      >
                        {done ? '重练' : '练习'}
                        <ArrowUpRight className="size-3.5" strokeWidth={2} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

        </>
      ) : null}

      {setup ? (
        <PracticeSetupModal
          open
          onClose={() => setSetup(null)}
          paperId={setup.paper.id}
          paperTitle={setup.paper.full_name}
          questionCount={setup.paper.question_count}
          maxScore={setup.paper.max_score}
          defaultDuration={setup.paper.default_duration_minutes}
          kind={setup.kind}
          mistakeCount={setup.paper.mistakeCount ?? 0}
          scopeLabel={setup.kind === 'mistakes' ? `${setup.paper.full_name} · 历史错题` : undefined}
        />
      ) : null}
    </PageShell>
  );
}
