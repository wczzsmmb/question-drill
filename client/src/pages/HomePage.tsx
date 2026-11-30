import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, FileText } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { PracticeSetupModal } from '../components/PracticeSetup';
import { Button } from '../components/ui/button';
import { ErrorState } from '../components/ui/states';
import type { HomeData, PaperSummary, SessionKind } from '../types';

export default function HomePage() {
  const { data, error, reload } = useAsync<HomeData>(() => api.get('/home'), [], { key: '/home' });
  const [setup, setSetup] = useState<{ paper: PaperSummary; kind: SessionKind } | null>(null);

  const allPapers = data?.papers ?? [];
  const realPapers = allPapers.filter((paper) => !paper.is_demo);
  const papers = realPapers.length > 0 ? realPapers : allPapers;
  const totalQuestions = papers.reduce((sum, paper) => sum + paper.question_count, 0);

  return (
    <PageShell>
      {error ? (
        <div className="app-card mb-2.5">
          <ErrorState error={error} onRetry={reload} />
        </div>
      ) : null}

      {data ? (
        <>
          <div className="flex items-baseline justify-between px-1 pb-2 pt-1">
            <h2 className="text-title font-semibold tracking-tight text-foreground">全部套卷</h2>
            <span className="text-meta tabular-nums text-muted-foreground">
              {papers.length} 套 / {totalQuestions} 题
            </span>
          </div>

          <div className="space-y-2.5">
            {papers.map((paper) => {
              const running = data.inProgress.find((session) => session.paperId === paper.id);
              return (
                <div key={paper.id} className="app-card flex items-center gap-3 px-4 py-3.5">
                  <FileText className="size-5 shrink-0 text-muted-foreground/70" strokeWidth={1.6} />

                  <button
                    type="button"
                    onClick={() => setSetup({ paper, kind: 'full' })}
                    className="min-w-0 flex-1 truncate text-left text-[17px] font-semibold leading-6 tracking-tight text-foreground transition-colors active:opacity-70"
                  >
                    {paper.full_name}
                  </button>

                  <div className="flex shrink-0 items-center">
                    {running ? (
                      <Button asChild size="sm" className="px-3.5 font-semibold">
                        <Link to={`/practice/${running.id}`}>继续</Link>
                      </Button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSetup({ paper, kind: 'full' })}
                        className="inline-flex items-center gap-1 text-body font-semibold text-foreground transition-colors hover:text-foreground"
                      >
                        开始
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
          hasBlanks={(setup.paper.blank_count ?? 0) > 0}
          scopeLabel={setup.kind === 'mistakes' ? `${setup.paper.full_name} · 历史错题` : undefined}
        />
      ) : null}
    </PageShell>
  );
}
