import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowUpRight, ChevronLeft, RefreshCw } from 'lucide-react';
import { api, qs } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Select } from '../components/ui/form-controls';
import { ErrorState, LoadingState } from '../components/ui/states';
import { cn } from '../lib/cn';
import type { QualityIssue } from '../types';

const KIND_LABELS: Record<string, string> = {
  answer_box_unreadable: '逐题答案框无法辨认',
  answer_conflict: '答案两路冲突',
  analysis_missing: '解析缺失',
  analysis_offset: '解析归属错位',
  occluded_text: '水印/裁切遮挡',
  structure_flag: '题干或选项结构异常',
  annotation_anchor_missing: '标注锚点无法定位',
  manual: '人工登记',
};

const SEVERITY_LABELS: Record<string, string> = {
  error: '严重',
  warning: '提示',
  info: '记录',
};

const STATUS_LABELS: Record<string, string> = {
  open: '待核对',
  resolved: '已解决',
  ignored: '已忽略',
};

const TAG = 'inline-flex items-center rounded border border-border px-1.5 text-meta';

export default function ReviewQueuePage() {
  const [status, setStatus] = useState('open');
  const [severity, setSeverity] = useState('');
  const [page, setPage] = useState('');
  const [resolutions, setResolutions] = useState<Record<number, string>>({});
  const { data, loading, error, reload } = useAsync<QualityIssue[]>(
    () => api.get(`/issues${qs({ status, severity, page })}`),
    [status, severity, page],
  );

  async function resolve(issue: QualityIssue, next: 'resolved' | 'ignored' | 'open') {
    await api.patch(`/issues/${issue.id}`, { status: next, resolution: resolutions[issue.id] ?? '' });
    await reload();
  }

  return (
    <PageShell nav={false}>
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/admin/source"
          className="-ml-1 inline-flex min-w-0 items-center gap-0.5 text-label text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronLeft className="size-4 shrink-0" strokeWidth={1.8} />
          <span className="truncate">源题库</span>
        </Link>
        <button
          type="button"
          aria-label="刷新"
          onClick={reload}
          className="-mr-1 rounded-md p-1.5 text-muted-foreground transition-colors hover:text-foreground"
        >
          <RefreshCw className="size-[17px]" strokeWidth={1.8} />
        </button>
      </div>

      <h1 className="mt-2 text-page font-bold tracking-tight text-foreground">待核对清单</h1>
      <p className="mt-1 text-label leading-6 text-muted-foreground">
        无法确认的 OCR、遮挡、答案冲突和解析缺页都留在这里，不猜补
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-28 rounded-lg">
          <option value="open">待核对</option>
          <option value="resolved">已解决</option>
          <option value="ignored">已忽略</option>
          <option value="">全部</option>
        </Select>
        <Select value={severity} onChange={(e) => setSeverity(e.target.value)} className="w-28 rounded-lg">
          <option value="">全部级别</option>
          <option value="error">严重</option>
          <option value="warning">提示</option>
          <option value="info">记录</option>
        </Select>
        <Input
          className="h-9 w-24 rounded-lg border-border"
          value={page}
          onChange={(e) => setPage(e.target.value.replace(/\D/g, ''))}
          placeholder="PDF 页"
          inputMode="numeric"
        />
        {data ? (
          <span className="ml-auto text-meta tabular-nums text-muted-foreground">{data.length} 条</span>
        ) : null}
      </div>

      {loading && !data ? <LoadingState lines={5} /> : null}
      {error ? <ErrorState error={error} onRetry={reload} /> : null}
      {data && data.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-body font-medium text-foreground">
            {status === 'open' ? '没有待核对问题' : '没有符合条件的记录'}
          </p>
          <p className="mx-auto mt-1 max-w-sm text-label leading-5 text-muted-foreground">
            已登记的问题解决后会自动离开待核对列表，但保留处理记录。
          </p>
        </div>
      ) : null}

      <div className="mt-4 border-t border-border">
        {data?.map((issue) => (
          <div key={issue.id} className="border-b border-border py-4">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span
                className={cn(
                  TAG,
                  issue.severity === 'error' ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {SEVERITY_LABELS[issue.severity] ?? issue.severity}
              </span>
              <span className="text-title font-semibold text-foreground">
                {KIND_LABELS[issue.kind] ?? issue.kind}
              </span>
              <span
                className={cn(
                  'ml-auto shrink-0',
                  TAG,
                  issue.status === 'open' ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                {STATUS_LABELS[issue.status] ?? issue.status}
              </span>
            </div>

            <p className="mt-1.5 text-label leading-6 text-foreground">{issue.evidence}</p>
            {issue.suggestion ? (
              <p className="mt-0.5 text-meta leading-5 text-muted-foreground">建议：{issue.suggestion}</p>
            ) : null}
            {issue.stem ? (
              <p className="mt-1 line-clamp-2 text-meta leading-5 text-muted-foreground">题干：{issue.stem}</p>
            ) : null}

            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta tabular-nums text-muted-foreground">
              {issue.paper_name && issue.number ? (
                <Link
                  to={`/admin/source/${issue.question_id}`}
                  className="inline-flex items-center gap-1 font-medium text-foreground transition-colors hover:text-primary"
                >
                  {issue.paper_name.replace('肖秀荣四套卷', '')}·第 {issue.number} 题
                  <ArrowUpRight className="size-3.5" strokeWidth={2} />
                </Link>
              ) : null}
              {issue.page ? <span>PDF p.{issue.page}</span> : null}
            </div>

            {issue.status !== 'open' ? (
              <p className="mt-1.5 text-meta leading-5 text-muted-foreground">
                处理说明：{issue.resolution || '未填写处理说明'}
              </p>
            ) : (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <Input
                  className="h-9 min-w-44 flex-1 rounded-lg border-border"
                  placeholder="写处理依据；无法确认就继续留在清单里"
                  value={resolutions[issue.id] ?? ''}
                  onChange={(e) => setResolutions((v) => ({ ...v, [issue.id]: e.target.value }))}
                />
                <Button size="sm" className="px-3.5 font-semibold" onClick={() => resolve(issue, 'resolved')}>
                  已解决
                </Button>
                <button
                  type="button"
                  onClick={() => resolve(issue, 'ignored')}
                  className="text-label font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  忽略
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      <p className="mt-6 flex items-start gap-2 border-t border-border pt-4 text-meta leading-5 text-muted-foreground">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.7} />
        <span>
          处理原则：有源图依据才改字；遮挡、缺页、答案冲突保留两个值并标明出处；不把“自动检查通过”写成“人工校对完成”。
        </span>
      </p>
    </PageShell>
  );
}
