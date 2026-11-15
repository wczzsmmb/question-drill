import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../../lib/cn';

/** 组件库页码：上一页 / 页码 / 下一页 */
export function Pagination({
  page,
  pageSize,
  total,
  onChange,
  className,
}: {
  page: number;
  pageSize: number;
  total: number;
  onChange: (page: number) => void;
  className?: string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;

  const current = Math.min(Math.max(page, 1), pages);
  const numbers = pageWindow(current, pages);

  return (
    <nav className={cn('flex items-center justify-center gap-1', className)} aria-label="分页">
      <button
        type="button"
        aria-label="上一页"
        disabled={current === 1}
        onClick={() => onChange(current - 1)}
        className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30 disabled:hover:bg-transparent"
      >
        <ChevronLeft className="size-4" strokeWidth={1.8} />
      </button>
      {numbers.map((item, index) =>
        item === null ? (
          <span key={`gap-${index}`} className="px-0.5 text-meta text-muted-foreground/60">
            …
          </span>
        ) : (
          <button
            key={item}
            type="button"
            aria-current={item === current ? 'page' : undefined}
            onClick={() => onChange(item)}
            className={cn(
              'h-8 min-w-8 rounded-lg px-2 text-label tabular-nums transition-colors',
              item === current
                ? 'bg-foreground font-semibold text-background'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            {item}
          </button>
        ),
      )}
      <button
        type="button"
        aria-label="下一页"
        disabled={current === pages}
        onClick={() => onChange(current + 1)}
        className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30 disabled:hover:bg-transparent"
      >
        <ChevronRight className="size-4" strokeWidth={1.8} />
      </button>
    </nav>
  );
}

function pageWindow(current: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const items: (number | null)[] = [1];
  const start = Math.max(2, Math.min(current - 1, pages - 4));
  const end = Math.min(pages - 1, Math.max(current + 1, 5));
  if (start > 2) items.push(null);
  for (let i = start; i <= end; i += 1) items.push(i);
  if (end < pages - 1) items.push(null);
  items.push(pages);
  return items;
}
