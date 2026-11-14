import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { SessionRow } from '../components/SessionRow';
import { Button } from '../components/ui/button';
import { Select } from '../components/ui/form-controls';
import { ErrorState, LoadingState } from '../components/ui/states';
import type { PaperSummary, SessionSummary } from '../types';

export default function RecordsPage() {
  const [searchParams] = useSearchParams();
  const [kind, setKind] = useState(searchParams.get('kind') ?? 'all');
  const [status, setStatus] = useState(searchParams.get('status') ?? 'all');
  const [paperId, setPaperId] = useState(searchParams.get('paperId') ?? '');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<SessionSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [nonce, setNonce] = useState(0);
  const papers = useAsync<PaperSummary[]>(() => api.get('/papers'));

  useEffect(() => setPage(1), [kind, status, paperId]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .get<{ items: SessionSummary[]; total: number; hasMore: boolean }>(
        `/records${qs({ kind, status, paperId: paperId || undefined, page, pageSize: 20 })}`,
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
  }, [kind, status, paperId, page, nonce]);

  return (
    <PageShell>
      <div>
        <h1 className="text-page font-bold tracking-tight text-foreground">练习记录</h1>
      </div>

      <div className="mt-5 flex items-center gap-2">
        <Select
          value={kind}
          onChange={(event) => setKind(event.target.value)}
          aria-label="练习类型"
          className="h-9 w-[6.5rem] shrink-0 rounded-lg border border-border"
        >
          <option value="all">全部类型</option>
          <option value="full">整卷</option>
          <option value="mistakes">错题</option>
          <option value="custom">专项</option>
        </Select>
        <Select
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          aria-label="练习状态"
          className="h-9 w-[6.5rem] shrink-0 rounded-lg border border-border"
        >
          <option value="all">全部状态</option>
          <option value="in_progress">进行中</option>
          <option value="completed">已完成</option>
          <option value="abandoned">已放弃</option>
        </Select>
        <Select
          value={paperId}
          onChange={(event) => setPaperId(event.target.value)}
          aria-label="试卷"
          className="h-9 min-w-0 flex-1 rounded-lg border border-border"
        >
          <option value="">全部试卷</option>
          {(papers.data ?? []).map((paper) => (
            <option key={paper.id} value={paper.id}>
              {paper.full_name}
            </option>
          ))}
        </Select>
      </div>

      {loading && page === 1 ? <LoadingState lines={6} /> : null}
      {error ? <ErrorState error={error} onRetry={() => setNonce((value) => value + 1)} /> : null}
      {!loading && !error && items.length === 0 ? (
        <p className="mt-10 text-center text-label text-muted-foreground">暂无记录</p>
      ) : null}

      <div className="mt-6 border-t border-border">
        {items.map((session) => (
          <SessionRow key={session.id} session={session} showTitle />
        ))}
      </div>

      {hasMore ? (
        <div className="mt-6 flex justify-center">
          <Button variant="ghost" size="sm" onClick={() => setPage((value) => value + 1)} loading={loading}>
            加载更多
          </Button>
        </div>
      ) : null}
    </PageShell>
  );
}
