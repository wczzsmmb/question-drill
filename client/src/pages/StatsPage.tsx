import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { ErrorState, LoadingState } from '../components/ui/states';
import type { Stats } from '../types';
import { KIND_LABELS, SELF_LEVEL_LABELS } from '../types';
import { fmtDateTime, fmtDuration } from '../lib/format';

export default function StatsPage() {
  const { data, loading, error, reload } = useAsync<Stats>(() => api.get('/stats'));

  return (
    <PageShell>
      <div className="flex items-center gap-1.5">
        <Link
          to="/settings"
          aria-label="返回"
          className="-ml-1.5 rounded-md p-1.5 text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronLeft className="size-5" strokeWidth={1.8} />
        </Link>
        <h1 className="text-page font-bold tracking-tight text-foreground">学习统计</h1>
      </div>

      {loading ? <LoadingState lines={8} /> : null}
      {error ? <ErrorState error={error} onRetry={reload} /> : null}

      {data ? (
        <div className="mt-6 space-y-9">
          <section className="flex flex-wrap items-baseline gap-x-5 gap-y-3 border-y border-border py-4">
            <Ledger figure={data.counts.attempts} label="累计题次" />
            <span className="hidden h-4 w-px self-center bg-border sm:block" />
            <Ledger figure={data.counts.sessions} label="练习记录" />
            <span className="hidden h-4 w-px self-center bg-border sm:block" />
            <Ledger figure={data.cards.total} label="背诵卡片" />
          </section>

          <section>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-heading font-semibold text-foreground">整卷成绩</h2>
              <span className="text-body tabular-nums text-muted-foreground">{data.fullScores.length} 次</span>
            </div>
            {data.fullScores.length === 0 ? (
              <p className="mt-3 text-label text-muted-foreground">暂无整卷成绩</p>
            ) : (
              <div className="mt-2.5 divide-y divide-border rounded-lg border border-border">
                {data.fullScores.map((row) => (
                  <div key={row.id} className="flex items-center gap-4 px-3.5 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-body font-medium text-foreground">{row.title}</div>
                      <div className="mt-0.5 truncate text-label tabular-nums text-muted-foreground">
                        第{row.sequence_number}次 · {fmtDateTime(row.completed_at)} · {fmtDuration(row.elapsed_ms)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-heading font-semibold tabular-nums text-foreground">
                        {row.score}
                        <span className="text-label font-normal text-muted-foreground">/{row.max_score}</span>
                      </div>
                      <div className="text-meta tabular-nums text-muted-foreground">
                        {row.correct} 对 · {row.wrong} 错 · {row.unanswered} 未答
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-heading font-semibold text-foreground">题型表现</h2>
              <span className="text-body tabular-nums text-muted-foreground">答对占比</span>
            </div>
            {data.byKindType.length === 0 ? (
              <p className="mt-3 text-label text-muted-foreground">暂无数据</p>
            ) : (
              <div className="mt-2.5 divide-y divide-border rounded-lg border border-border">
                {data.byKindType.map((row) => {
                  const pct = row.attempts ? Math.round((row.correct / row.attempts) * 100) : 0;
                  return (
                    <div key={`${row.kind}-${row.type}`} className="px-3.5 py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-body text-foreground">
                          {KIND_LABELS[row.kind]} · {row.type === 'single' ? '单选' : '多选'}
                        </span>
                        <span className="text-label tabular-nums text-muted-foreground">
                          {row.attempts} 题次 · {row.correct} 对 · {row.wrong} 错 · {row.unanswered} 未答
                        </span>
                      </div>
                      <div className="mt-2 flex items-center gap-2.5">
                        <div className="h-1 flex-1 rounded-full bg-border">
                          <span className="block h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="w-9 shrink-0 text-right text-label tabular-nums text-foreground">{pct}%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="mt-2 text-meta leading-5 text-muted-foreground">占比以题次为分母，包含未答。</p>
          </section>

          <section>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-heading font-semibold text-foreground">反复错误</h2>
              <span className="text-body tabular-nums text-muted-foreground">{data.repeatedErrors.length} 题</span>
            </div>
            {data.repeatedErrors.length === 0 ? (
              <p className="mt-3 text-label text-muted-foreground">暂无</p>
            ) : (
              <div className="mt-2.5 divide-y divide-border rounded-lg border border-border">
                {data.repeatedErrors.map((item) => (
                  <Link
                    key={item.question_id}
                    to={`/mistakes?focus=${item.question_id}`}
                    className="flex items-center gap-3 px-3.5 py-3 transition-colors hover:bg-muted/60"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body text-foreground">{item.stem}</p>
                      <p className="mt-0.5 truncate text-label tabular-nums text-muted-foreground">
                        {item.paper_name} · 第{item.number}题{item.kp_names ? ` · ${item.kp_names}` : ''}
                      </p>
                    </div>
                    <span className="shrink-0 text-label tabular-nums text-muted-foreground">错 {item.wrong_count} 次</span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground/60" strokeWidth={1.8} />
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-heading font-semibold text-foreground">考点错误</h2>
              <span className="text-body tabular-nums text-muted-foreground">错 / 题次</span>
            </div>
            {data.kpErrors.length === 0 ? (
              <p className="mt-3 text-label text-muted-foreground">暂无</p>
            ) : (
              <div className="mt-2.5 divide-y divide-border rounded-lg border border-border">
                {data.kpErrors.map((kp) => (
                  <div key={kp.id} className="flex items-center gap-3 px-3.5 py-2.5">
                    <span className="min-w-0 flex-1 truncate text-body text-foreground">{kp.name}</span>
                    <span className="shrink-0 text-label tabular-nums text-muted-foreground">
                      错 {kp.wrong} ｜ 未答 {kp.unanswered} ｜ {kp.attempts} 题次 ｜ {kp.question_count} 题
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="grid gap-8 sm:grid-cols-2">
            <div>
              <h2 className="text-heading font-semibold text-foreground">最新自评</h2>
              <div className="mt-2 border-t border-border">
                {data.selfLatest.length === 0 ? (
                  <div className="border-b border-border py-2.5 text-label text-muted-foreground">暂无自评</div>
                ) : null}
                {data.selfLatest.map((row) => (
                  <div key={row.level ?? 'none'} className="flex items-center justify-between gap-3 border-b border-border py-2.5">
                    <span className="text-body text-foreground">{row.level ? SELF_LEVEL_LABELS[row.level] : '已清除'}</span>
                    <span className="text-label tabular-nums text-muted-foreground">{row.n}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h2 className="text-heading font-semibold text-foreground">背诵</h2>
              <div className="mt-2 border-t border-border">
                <StatRow label="到期" value={data.cards.due} />
                <StatRow label="今日复习" value={data.cards.reviewedToday} />
                <div className="flex items-center justify-between gap-3 border-b border-border py-2.5">
                  <span className="text-body text-foreground">近 30 天</span>
                  <span className="text-label tabular-nums text-muted-foreground">
                    {data.cards.ratingsLast30Days.map((r) => `${r.rating === 'again' ? '不会' : r.rating === 'hard' ? '模糊' : '记住'} ${r.n}`).join(' · ') || '—'}
                  </span>
                </div>
              </div>
            </div>
          </section>

          <section>
            <h2 className="text-heading font-semibold text-foreground">记录构成</h2>
            <div className="mt-2 border-t border-border">
              {data.sessionsByKind.length === 0 ? (
                <div className="border-b border-border py-2.5 text-label text-muted-foreground">暂无记录</div>
              ) : null}
              {data.sessionsByKind.map((row) => (
                <div key={`${row.kind}-${row.status}`} className="flex items-center justify-between gap-3 border-b border-border py-2.5">
                  <span className="text-body text-foreground">
                    {KIND_LABELS[row.kind]} · {row.status === 'in_progress' ? '进行中' : row.status === 'completed' ? '已完成' : '已放弃'}
                  </span>
                  <span className="text-label tabular-nums text-muted-foreground">{row.n}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : null}
    </PageShell>
  );
}

function Ledger({ figure, label }: { figure: number; label: string }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <span className="text-display font-semibold tabular-nums text-foreground">{figure}</span>
      <span className="text-label text-muted-foreground">{label}</span>
    </div>
  );
}

function StatRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border py-2.5">
      <span className="text-body text-foreground">{label}</span>
      <span className="text-label tabular-nums text-muted-foreground">{value}</span>
    </div>
  );
}
