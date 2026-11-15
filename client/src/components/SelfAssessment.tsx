import type { SelfLevel } from '../types';
import { SELF_LEVEL_LABELS } from '../types';
import { cn } from '../lib/cn';

const OPTIONS: SelfLevel[] = ['understand', 'lucky', 'dont_know'];

export function SelfAssessment({
  allowed,
  current,
  onChange,
  compact = false,
  busy = false,
}: {
  allowed: boolean;
  current: SelfLevel | null | undefined;
  onChange: (level: SelfLevel | null) => void;
  compact?: boolean;
  busy?: boolean;
}) {
  if (!allowed) return null;
  return (
    <div className={cn('border-t border-border pt-3', compact && 'pt-2')}>
      <span className="text-label font-medium text-foreground">我的自评</span>
      <div className={cn('mt-2 grid grid-cols-3 gap-2', compact && 'mt-1.5')}>
        {OPTIONS.map((option) => {
          const active = current === option;
          return (
            <button
              key={option}
              type="button"
              disabled={busy}
              aria-pressed={active}
              onClick={() => onChange(active ? null : option)}
              className={cn(
                'h-9 rounded-lg border text-label transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/15 focus-visible:ring-offset-2 disabled:opacity-50',
                active
                  ? 'border-foreground bg-foreground font-medium text-background'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground',
              )}
            >
              {SELF_LEVEL_LABELS[option]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
