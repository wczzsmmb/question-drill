import { Link, useParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { Button } from '../components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/states';
import type { PaperDetail } from '../types';

export default function AdminPaperPage() {
  const { id } = useParams();
  const paperId = Number(id);
  const { data, loading, error, reload } = useAsync<PaperDetail>(() => api.get(`/papers/${paperId}`), [paperId]);
  const validation = useAsync<{ issues: { paperId: number; questionId?: number; number?: number; level: 'error' | 'warning'; message: string }[] }>(
    () => api.get(`/validation?paperId=${paperId}`),
    [paperId],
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
          <h1 className="mt-0.5 text-page font-bold tracking-tight text-foreground">
            {data?.paper.full_name ?? '题目'}
          </h1>
          <p className="mt-0.5 text-label tabular-nums text-muted-foreground">
            {data
              ? `${data.stats.questionCount} 题 · ${data.stats.maxScore} 分 · 单选 ${data.stats.singleCount} / 多选 ${data.stats.multiCount}`
              : '加载中'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-1">
          <Button asChild variant="secondary" size="sm">
            <Link to="/admin">试卷信息</Link>
          </Button>
          <Button asChild size="sm">
            <Link to={`/admin/questions/new?paperId=${paperId}`}>
              <Plus /> 新建题目
            </Link>
          </Button>
        </div>
      </div>

      {loading ? <LoadingState lines={6} /> : null}
      {error ? <ErrorState error={error} onRetry={reload} /> : null}

      {data ? (
        <div className="pb-10">
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2.5 text-body text-muted-foreground">
            <span>{data.collection.name}</span>
            <span className="tabular-nums">{data.paper.year}</span>
            {data.paper.is_demo ? (
              <span className="rounded border border-border px-1.5 text-meta text-muted-foreground">演示</span>
            ) : null}
            <Link to={`/papers/${paperId}`} className="font-medium text-primary transition-opacity hover:opacity-80">
              试卷页
            </Link>
            <span className="ml-auto text-meta tabular-nums text-muted-foreground">
              {data.paper.default_duration_minutes} 分钟
            </span>
          </div>

          {(validation.data?.issues.length ?? 0) > 0 ? (
            <section className="mt-5">
              <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
                <h2 className="text-heading font-semibold text-foreground">校验</h2>
                <span className="text-body tabular-nums text-muted-foreground">
                  {validation.data!.issues.length} 条
                </span>
              </div>
              <div className="mt-1">
                {validation.data!.issues.map((issue, index) => (
                  <div
                    key={index}
                    className="flex items-start gap-2 border-b border-border py-2 text-meta leading-5 last:border-b-0"
                  >
                    <span className={issue.level === 'error' ? 'text-destructive' : 'text-muted-foreground'}>
                      {issue.level === 'error' ? '✕' : '!'}
                    </span>
                    <span className="min-w-0 flex-1">
                      {issue.number ? <span className="tabular-nums text-muted-foreground">第{issue.number}题：</span> : null}
                      {issue.message}
                    </span>
                    {issue.questionId ? (
                      <Link
                        to={`/admin/questions/${issue.questionId}`}
                        className="shrink-0 font-medium text-primary transition-opacity hover:opacity-80"
                      >
                        修复
                      </Link>
                    ) : null}
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="mt-5">
            <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
              <h2 className="text-heading font-semibold text-foreground">题目</h2>
              <span className="text-body tabular-nums text-muted-foreground">{data.questions.length} 题</span>
            </div>

            {data.questions.length === 0 ? (
              <div className="mt-3">
                <EmptyState
                  title="本卷还没有题目"
                  action={
                    <Button asChild size="sm">
                      <Link to={`/admin/questions/new?paperId=${paperId}`}>
                        <Plus /> 添加第一道题
                      </Link>
                    </Button>
                  }
                />
              </div>
            ) : (
              <div>
                <div className="hidden items-center gap-3 border-b border-border pb-1.5 text-meta text-muted-foreground sm:flex">
                  <span className="w-9 shrink-0">题号</span>
                  <span className="min-w-0 flex-1">题干与信息</span>
                  <span className="w-10 shrink-0 text-right">操作</span>
                </div>
                {data.questions.map((question) => (
                  <Link
                    key={question.id}
                    to={`/admin/questions/${question.id}`}
                    className="group flex items-start gap-3 border-b border-border py-2.5 transition-colors hover:bg-muted/40"
                  >
                    <span className="w-9 shrink-0 pt-0.5 text-title font-semibold tabular-nums text-muted-foreground">
                      {question.number}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-body leading-6 text-foreground">{question.stem}</p>
                      <div className="mt-0.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-meta tabular-nums text-muted-foreground">
                        <span>{question.type === 'single' ? '单选' : '多选'}</span>
                        <span>{question.score} 分</span>
                        <span>{question.optionCount} 选项</span>
                        <span>{question.correctCount} 正确</span>
                        {question.knowledgePoints.slice(0, 2).map((kp) => (
                          <span key={kp.id}>{kp.name}</span>
                        ))}
                        {!question.defaultAnalysis ? <span>无解析</span> : null}
                        {question.correctCount === 0 ? <span className="text-destructive">缺少答案</span> : null}
                      </div>
                    </div>
                    <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-foreground" />
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}
    </PageShell>
  );
}
