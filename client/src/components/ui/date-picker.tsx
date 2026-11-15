import { useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
const pad = (value: number) => String(value).padStart(2, '0');

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function parseDateValue(value: string): Date | null {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec((value ?? '').trim());
  if (!matched) return null;
  const year = Number(matched[1]);
  const month = Number(matched[2]) - 1;
  const day = Number(matched[3]);
  const date = new Date(year, month, day);
  if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) return null;
  return date;
}

export function formatDateValue(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatDateLabel(value: string): string {
  const date = parseDateValue(value);
  if (!date) return '';
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

/** 以周一为首列排列当月日期，前后用 null 占位 */
function buildMonth(year: number, month: number): (number | null)[] {
  const offset = (new Date(year, month, 1).getDay() + 6) % 7;
  const total = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = Array.from({ length: offset }, () => null);
  for (let day = 1; day <= total; day += 1) cells.push(day);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export interface DatePickerProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  clearable?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
}

/** 日期选择：Popover + 月历，输出 `YYYY-MM-DD`。 */
export function DatePicker({
  value,
  onChange,
  placeholder = '选择日期',
  clearable = true,
  className,
  id,
  'aria-label': ariaLabel,
}: DatePickerProps) {
  const selected = parseDateValue(value);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(() => startOfMonth(selected ?? new Date()));

  const cells = useMemo(() => buildMonth(cursor.getFullYear(), cursor.getMonth()), [cursor]);
  const today = new Date();

  function shiftMonth(delta: number) {
    setCursor((prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
  }

  function pick(date: Date) {
    onChange(formatDateValue(date));
    setOpen(false);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setCursor(startOfMonth(parseDateValue(value) ?? new Date()));
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          aria-label={ariaLabel}
          className={cn(
            'flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-label tabular-nums transition-colors hover:bg-muted/60 focus-visible:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/15',
            selected ? 'text-foreground' : 'text-muted-foreground',
            className,
          )}
        >
          <CalendarDays className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
          {selected ? formatDateLabel(value) : placeholder}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="z-[70] w-[272px] p-2.5">
        <div className="mb-1.5 flex items-center justify-between">
          <button
            type="button"
            aria-label="上个月"
            onClick={() => shiftMonth(-1)}
            className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ChevronLeft className="size-4" strokeWidth={1.8} />
          </button>
          <div className="text-label font-medium tabular-nums text-foreground">
            {cursor.getFullYear()}年{cursor.getMonth() + 1}月
          </div>
          <button
            type="button"
            aria-label="下个月"
            onClick={() => shiftMonth(1)}
            className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ChevronRight className="size-4" strokeWidth={1.8} />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-0.5 pb-1 text-center text-meta text-muted-foreground">
          {WEEK_LABELS.map((label) => (
            <span key={label} className="py-1">
              {label}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-0.5">
          {cells.map((day, index) => {
            if (day === null) return <span key={`empty-${index}`} />;
            const date = new Date(cursor.getFullYear(), cursor.getMonth(), day);
            const active = selected ? sameDay(date, selected) : false;
            const isToday = sameDay(date, today);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={active}
                aria-label={formatDateValue(date)}
                onClick={() => pick(date)}
                className={cn(
                  'h-8 rounded-lg text-label tabular-nums transition-colors',
                  active
                    ? 'bg-foreground font-semibold text-background'
                    : isToday
                      ? 'font-semibold text-foreground hover:bg-muted'
                      : 'text-foreground hover:bg-muted',
                )}
              >
                {day}
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex items-center justify-between border-t border-border pt-2">
          <button
            type="button"
            onClick={() => pick(new Date())}
            className="text-meta font-medium text-foreground transition-opacity hover:opacity-70"
          >
            今天
          </button>
          {clearable && selected ? (
            <button
              type="button"
              onClick={() => {
                onChange('');
                setOpen(false);
              }}
              className="text-meta text-muted-foreground transition-colors hover:text-destructive"
            >
              清除
            </button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
