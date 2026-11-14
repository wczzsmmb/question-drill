import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronLeft, FileSearch, ListChecks, RefreshCw } from 'lucide-react';
import { api, qs } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Select } from '../components/ui/form-controls';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/states';
import { cn } from '../lib/cn';
import { PROOFREAD_STATUS_LABELS } from '../types';

interface OverviewQuestion {
  id: number;
  number: number;
  type: 'single' | 'multi';
  stem: string;
  paper_name: string;
  proofread_status: string;
  stem_status: string;
  options_status: string;
  answer_status: string;
  analysis_status: string;
  guide_status: string;
  processing_type: string | null;
  editorial_note: string;
  pdf_page_from: number | null;
  occluded: boolean;
  open_issues: number;
}

interface Overview {
  questions: OverviewQuestion[];
  summary: { status: string; count: number }[];
  issueCounts: { severity: string; count: number }[];
  dimension: {
    answers_cross_checked: number;
    analysis_proofread: number;
    guides: number;
    occluded: number;
  };
}

function StatusTag({ children, danger = false }: { children: ReactNode; danger?: boolean }) {
  return (
    <span
      className={cn(
        'shrink-0 whitespace-nowrap rounded border px-1.5 text-meta',
        danger ? 'border-destructive/25 text-destructive' : 'border-border text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

export default function SourceReviewPage() {
  const [paperId, setPaperId] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [issueOnly, setIssueOnly] = useState(false);
  const { data, loading, error, reload } = useAsync<Overview>(
    () => api.get(`/source/overview${qs({ paperId, status, search, issueOnly: issueOnly ? '1' : '' })}`),
    [paperId, status, search, issueOnly],
  );

  return (
    <PageShell nav={false} wide>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            to="/admin"
            className="inline-flex items-center gap-0.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronLeft className="size-3.5" strokeWidth={2} /> 题库管理
          </Link>
          <h1 className="mt-0.5 text-page font-bold tracking-tight text-foreground">题库校对台</h1>
          <p className="mt-0.5 text-label tabular-nums text-muted-foreground">
            {data ? `${data.questions.length} 题 · 数据来自 PDF 提取与双路核对` : '2026 肖四'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-1">
          <Button asChild variant="ghost" size="sm">
            <Link to="/review">
              <AlertTriangle /> 待核对
            </Link>
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="刷新" onClick={reload}>
            <RefreshCw />
          </Button>
        </div>
      </div>

      {loading && !data ? <LoadingState lines={6} /> : null}
      {error ? <ErrorState error={error} onRetry={reload} /> : null}

      {data ? (
        <div className="pb-10">
          <section className="mt-5 grid grid-cols-2 gap-px overflow-hidden border-y border-border bg-border sm:grid-cols-4">
            {[
              ['总题数', String(data.questions.length)],
              ['已校对', String(data.summary.find((s) => s.status === 'proofread')?.count ?? 0)],
              ['答案双路核对', String(data.dimension.answers_cross_checked ?? 0)],
              ['辅助讲解', String(data.dimension.guides ?? 0)],
            ].map(([label, value]) => (
              <div key={label} className="bg-card px-3 py-2.5">
                <div className="text-meta text-muted-foreground">{label}</div>
                <div className="text-heading font-semibold tabular-nums text-foreground">{value}</div>
              </div>
            ))}
          </section>

          <section className="mt-4 flex flex-wrap items-center gap-2">
            <Select value={paperId} onChange={(e) => setPaperId(e.target.value)} className="!h-9 w-32 !rounded-lg">
              <option value="">全部套卷</option>
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  第{n}套
                </option>
              ))}
            </Select>
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="!h-9 w-36 !rounded-lg">
              <option value="">全部状态</option>
              {['proofread', 'cross_checked', 'auto_checked', 'ocr_draft', 'needs_review', 'key_table_only'].map((s) => (
                <option key={s} value={s}>
                  {PROOFREAD_STATUS_LABELS[s] ?? s}
                </option>
              ))}
            </Select>
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜题干、编辑重点或题号"
              className="!h-9 w-full !rounded-lg sm:w-56"
            />
            <Button
              type="button"
              variant={issueOnly ? 'default' : 'secondary'}
              size="sm"
              className="h-9"
              onClick={() => setIssueOnly((v) => !v)}
            >
              <ListChecks /> 只看有疑问
            </Button>
          </section>

          <div className="mt-4 flex items-end justify-between gap-3 border-b border-border pb-1.5">
            <h2 className="text-heading font-semibold text-foreground">题目</h2>
            <span className="text-body tabular-nums text-muted-foreground">{data.questions.length} 题</span>
          </div>

          {data.questions.length === 0 ? (
            <div className="mt-3">
              <EmptyState title="没有符合条件的题目" description="调整筛选条件或清空搜索。" />
            </div>
          ) : (
            <div>
              {data.questions.map((q) => (
                <Link
                  key={q.id}
                  to={`/admin/source/${q.id}`}
                  className="block border-b border-border py-2.5 transition-colors hover:bg-muted/40"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-body font-semibold tabular-nums text-foreground">
                      {q.paper_name.replace('肖秀荣四套卷', '')}·第 {q.number} 题
                    </span>
                    <StatusTag danger={q.proofread_status === 'needs_review'}>
                      {PROOFREAD_STATUS_LABELS[q.proofread_status] ?? q.proofread_status}
                    </StatusTag>
                    {q.processing_type ? <StatusTag>{q.processing_type}</StatusTag> : null}
                    {q.occluded ? <StatusTag danger>遮挡</StatusTag> : null}
                    {q.open_issues > 0 ? (
                      <StatusTag danger>
                        <span className="inline-flex items-center gap-1">
                          <AlertTriangle className="size-3" /> {q.open_issues} 个疑问
                        </span>
                      </StatusTag>
                    ) : null}
                    <span className="ml-auto text-meta tabular-nums text-muted-foreground">
                      PDF p.{q.pdf_page_from ?? '?'}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 break-words text-body leading-6 text-foreground">{q.stem}</p>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-meta text-muted-foreground">
                    <span>题干 {PROOFREAD_STATUS_LABELS[q.stem_status] ?? q.stem_status}</span>
                    <span>选项 {PROOFREAD_STATUS_LABELS[q.options_status] ?? q.options_status}</span>
                    <span>答案 {PROOFREAD_STATUS_LABELS[q.answer_status] ?? q.answer_status}</span>
                    <span>解析 {PROOFREAD_STATUS_LABELS[q.analysis_status] ?? q.analysis_status}</span>
                  </div>
                  {q.editorial_note ? (
                    <p className="mt-0.5 break-words text-meta text-muted-foreground">编辑重点：{q.editorial_note}</p>
                  ) : null}
                </Link>
              ))}
            </div>
          )}

          <p className="mt-4 flex items-start gap-2 border-t border-border pt-3 text-meta leading-5 text-muted-foreground">
            <FileSearch className="mt-0.5 size-4 shrink-0" />
            “已校对”只用于逐题对照过扫描页并完成答案双路核对的题；其余题保留 OCR 初稿、结构核对或仅速查表答案的真实状态，不把自动检查冒充人工校对。
          </p>
        </div>
      ) : null}
    </PageShell>
  );
}
