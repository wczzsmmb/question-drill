import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { SessionSummary } from '../types';
import { KIND_LABELS } from '../types';
import { cn } from '../lib/cn';
import { fmtDuration, fmtShortDateTime, ordinal, percent } from '../lib/format';

export function SessionRow({
  session,
  compact = false,
  expanded = false,
  onOpen,
  showTitle = false,
}: {
  session: SessionSummary;
  compact?: boolean;
  expanded?: boolean;
  onOpen?: () => void;
  showTitle?: boolean;
}) {
  const running = session.status === 'in_progress';
  const graded = session.isGraded && session.status === 'completed';
  const answered = session.correctCount + session.wrongCount;
  const timeLabel = running ? '进行中' : fmtShortDateTime(session.completedAt ?? session.startedAt);

  const meta = [
    showTitle ? session.title : KIND_LABELS[session.kind],
    graded ? `${session.score ?? 0}/${session.maxScore ?? 0} 分` : null,
    !running && answered > 0 ? `正确率 ${percent(session.correctCount, answered)}` : null,
    `用时 ${fmtDuration(session.elapsedMs)}`,
    !running && session.wrongCount > 0 ? `错题 ${session.wrongCount}` : null,
  ].filter(Boolean) as string[];

  const className = cn(
    'group flex w-full items-center gap-3 text-left transition-colors duration-150 hover:bg-muted/30',
    compact ? 'py-3' : 'py-3.5',
  );

  const content = (
    <>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-title font-semibold tabular-nums text-foreground">{ordinal(session.sequenceNumber)}</span>
          <span aria-hidden className="h-3 w-px shrink-0 bg-border" />
          <span className="truncate text-label tabular-nums text-muted-foreground">{timeLabel}</span>
        </div>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-meta tabular-nums text-muted-foreground">
          {meta.map((item, index) => (
            <span key={index} className={cn('inline-flex items-center gap-2', index === 0 && showTitle && 'truncate')}>
              {index > 0 ? <span aria-hidden className="text-border">|</span> : null}
              {item}
            </span>
          ))}
        </div>
      </div>

      <span className="flex shrink-0 items-center">
        {onOpen && !running ? (
          <ChevronDown
            className={cn(
              'size-4 text-muted-foreground/60 transition-transform duration-150',
              expanded && 'rotate-180',
            )}
            strokeWidth={1.8}
          />
        ) : (
          <ChevronRight
            className="size-4 text-muted-foreground/60 transition-transform duration-150 group-hover:translate-x-0.5"
            strokeWidth={1.8}
          />
        )}
      </span>
    </>
  );

  if (!running && onOpen) {
    return (
      <button type="button" onClick={onOpen} aria-expanded={expanded} className={className}>
        {content}
      </button>
    );
  }

  return (
    <Link to={running ? `/practice/${session.id}` : `/records/${session.id}`} className={className}>
      {content}
    </Link>
  );
}
