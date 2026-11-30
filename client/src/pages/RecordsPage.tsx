import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { SessionRow } from '../components/SessionRow';
import { Pagination } from '../components/ui/pagination';
import { Select } from '../components/ui/form-controls';
import { ErrorState, LoadingState } from '../components/ui/states';
import { usePersisted } from '../hooks/use-persisted';
import type { PaperSummary, SessionSummary } from '../types';

const RECORD_FILTERS = { kind: 'all', status: 'all', paperId: '', page: 1 };

export default function RecordsPage() {
  const [searchParams] = useSearchParams();
  // 记录页的筛选和页码也落盘：带参数的链接优先，其次是上次用的条件
  const [filters, setFilters] = usePersisted('kaoyan.records.filters', {
    ...RECORD_FILTERS,
    kind: searchParams.get('kind') ?? RECORD_FILTERS.kind,
    status: searchParams.get('status') ?? RECORD_FILTERS.status,
    paperId: searchParams.get('paperId') ?? RECORD_FILTERS.paperId,
  });
  const { kind, status, paperId, page } = filters;
  const setKind = (value: string) => setFilters((prev) => ({ ...prev, kind: value, page: 1 }));
  const setStatus = (value: string) => setFilters((prev) => ({ ...prev, status: value, page: 1 }));
  const setPaperId = (value: string) => setFilters((prev) => ({ ...prev, paperId: value, page: 1 }));
  const setPage = (value: number) => setFilters((prev) => ({ ...prev, page: value }));
  const [items, setItems] = useState<SessionSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [nonce, setNonce] = useState(0);
  const papers = useAsync<PaperSummary[]>(() => api.get('/papers'), [], { key: '/papers' });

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
        setItems(result.items);
        setTotal(result.total);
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
      <div className="app-card mb-2.5">
        <div className="grid grid-cols-2 gap-2">
          <Select
            value={kind}
            onChange={(event) => setKind(event.target.value)}
            aria-label="练习类型"
            className="h-9 w-full rounded-lg border border-border"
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
            className="h-9 w-full rounded-lg border border-border"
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
            className="col-span-2 h-9 w-full rounded-lg border border-border"
          >
            <option value="">全部试卷</option>
            {(papers.data ?? []).map((paper) => (
              <option key={paper.id} value={paper.id}>
                {paper.full_name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {loading && page === 1 ? (
        <div className="app-card mb-2.5">
          <LoadingState lines={6} />
        </div>
      ) : null}
      {error ? (
        <div className="app-card mb-2.5">
          <ErrorState error={error} onRetry={() => setNonce((value) => value + 1)} />
        </div>
      ) : null}
      {!loading && !error && items.length === 0 ? (
        <div className="app-card mb-2.5">
          <p className="py-6 text-center text-label text-muted-foreground">暂无记录</p>
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="app-card mb-2.5 px-3.5 py-1.5">
          {items.map((session) => (
            <div key={session.id} className="border-b border-border last:border-b-0">
              <SessionRow session={session} showTitle compact />
            </div>
          ))}
        </div>
      ) : null}

      <Pagination page={page} pageSize={20} total={total} onChange={setPage} className="mb-3" />
    </PageShell>
  );
}
