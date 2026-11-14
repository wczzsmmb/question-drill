import { Link } from 'react-router-dom';
import { ChevronRight, FileText } from 'lucide-react';
import type { SessionSummary } from '../types';
import { KIND_LABELS } from '../types';
import { cn } from '../lib/cn';
import { fmtDuration, ordinal } from '../lib/format';
import { SessionStatusBadge } from './Layout';

function Dot() {
  return <span aria-hidden className="h-3 w-px shrink-0 bg-border" />;
}

export function SessionRow({ session, compact = false, showTitle = false }: { session: SessionSummary; compact?: boolean; showTitle?: boolean }) {
  const to = session.status === 'in_progress' ? `/practice/${session.id}` : `/records/${session.id}`;
  const running = session.status === 'in_progress';
  const graded = session.isGraded && session.status === 'completed';

  const kindLabel = KIND_LABELS[session.kind];
  const metaLine = session.title.includes(kindLabel) ? session.title : `${session.title} · ${kindLabel}`;

  const stats = [
    running ? (
      <span>
        已答 <span className="text-foreground">{session.answeredCount}</span> / {session.total}
      </span>
    ) : graded ? (
      <span className="font-medium text-foreground">
        {session.score ?? 0} / {session.maxScore ?? 0} 分
      </span>
    ) : (
      <span>
        答对 <span className="text-foreground">{session.correctCount}</span>
      </span>
    ),
    <span>用时 {fmtDuration(session.elapsedMs)}</span>,
    ...(running || session.wrongCount <= 0 ? [] : [<span>错题 {session.wrongCount}</span>]),
  ];

  return (
    <Link
      to={to}
      className={cn(
        'group relative flex items-center gap-3.5 border-b border-border transition-colors duration-150 last:border-b-0 hover:bg-muted/30',
        compact ? 'py-3 pr-0.5' : 'py-4',
      )}
    >
      {running ? (
        <span
          aria-hidden
          className={cn(
            'absolute top-0 h-full w-[3px] bg-primary',
            compact ? 'left-0' : '-left-4 sm:-left-8',
          )}
        />
      ) : null}

      <FileText className="size-[22px] shrink-0 text-muted-foreground/70" strokeWidth={1.6} />

      <div className="min-w-0 flex-1">
        {showTitle ? <p className="truncate text-meta text-muted-foreground">{metaLine}</p> : null}
        <div className={cn('flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5', showTitle && 'mt-0.5')}>
          <span className="text-title font-semibold tabular-nums text-foreground">{ordinal(session.sequenceNumber)}</span>
          {showTitle ? null : <span className="text-label text-muted-foreground">{kindLabel}</span>}
          <SessionStatusBadge status={session.status} />
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-label tabular-nums text-muted-foreground">
          {stats.map((item, index) => (
            <span key={index} className="inline-flex items-center gap-2">
              {index > 0 ? <Dot /> : null}
              {item}
            </span>
          ))}
        </div>
      </div>

      <div className="flex shrink-0 items-center">
        {running ? (
          <span className="btn-ink inline-flex h-8 items-center justify-center rounded-lg px-3.5 text-label font-semibold">
            继续
          </span>
        ) : (
          <ChevronRight
            className="size-4 text-muted-foreground/50 transition-transform duration-150 group-hover:translate-x-0.5"
            strokeWidth={1.8}
          />
        )}
      </div>
    </Link>
  );
}
