import type { SelfHistoryItem, SelfLevel } from '../types';
import { SELF_LEVEL_LABELS } from '../types';
import { cn } from '../lib/cn';
import { fmtDateTime } from '../lib/format';

const OPTIONS: SelfLevel[] = ['understand', 'lucky', 'dont_know'];

export function SelfAssessment({
  allowed,
  current,
  history,
  onChange,
  compact = false,
  busy = false,
}: {
  allowed: boolean;
  current: SelfLevel | null | undefined;
  history?: SelfHistoryItem[];
  onChange: (level: SelfLevel | null) => void;
  compact?: boolean;
  busy?: boolean;
  note?: string;
}) {
  if (!allowed) return null;
  return (
    <div className={cn('border-t border-border pt-3', compact && 'pt-2')}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-label font-medium text-foreground">掌握自评</span>
        <span className="text-meta text-muted-foreground">{current ? SELF_LEVEL_LABELS[current] : '未标记'}</span>
      </div>
      <div className={cn('mt-2 grid grid-cols-3 gap-2', compact && 'mt-1.5')}>
        {OPTIONS.map((option) => {
          const active = current === option;
          return (
            <button
              key={option}
              type="button"
              disabled={busy}
              aria-pressed={active}
              onClick={() => onChange(option)}
              className={cn(
                'h-9 rounded-lg border bg-card text-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2 disabled:opacity-50',
                active
                  ? 'border-primary font-medium text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              {SELF_LEVEL_LABELS[option]}
            </button>
          );
        })}
      </div>
      {current ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => onChange(null)}
          className="mt-2 text-meta text-muted-foreground transition-colors hover:text-foreground hover:underline"
        >
          清除
        </button>
      ) : null}
      {history && history.length > 1 ? (
        <details className="mt-1">
          <summary className="cursor-pointer text-meta text-muted-foreground">修改记录 {history.length}</summary>
          <ul className="mt-1 space-y-0.5 text-meta text-muted-foreground">
            {history
              .slice()
              .reverse()
              .map((item, index) => (
                <li key={`${item.at}-${index}`} className="flex justify-between gap-2">
                  <span>{item.level ? SELF_LEVEL_LABELS[item.level] : '清除'}</span>
                  <span>{fmtDateTime(item.at)}</span>
                </li>
              ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
