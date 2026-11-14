import * as React from 'react';
import { AlertCircle, Inbox, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from './button';
import { Skeleton } from './skeleton';

export function LoadingState({ lines = 4, label = '加载中' }: { lines?: number; label?: string }) {
  return (
    <div className="space-y-3 py-5" aria-busy="true" aria-label={label}>
      <Skeleton className="h-4 w-24" />
      {Array.from({ length: lines }).map((_, index) => (
        <Skeleton
          key={index}
          className="h-3.5"
          style={{ width: `${88 - index * 9}%` }}
        />
      ))}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center rounded-lg border border-border bg-card px-5 py-8 text-center">
      <AlertCircle className="mb-2 size-5 text-destructive" />
      <p className="text-label leading-6 text-foreground">{error.message}</p>
      {onRetry ? (
        <Button size="sm" variant="secondary" onClick={onRetry} className="mt-3">
          <RotateCcw /> 重试
        </Button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-lg border border-dashed border-border px-5 py-10 text-center">
      <div className="mb-2.5 flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground/70">
        {icon ?? <Inbox className="size-4" />}
      </div>
      <p className="text-body font-medium text-foreground">{title}</p>
      {description ? (
        <div className="mt-1 max-w-sm text-label leading-5 text-muted-foreground">{description}</div>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function SectionTitle({
  title,
  extra,
  className,
}: {
  title: React.ReactNode;
  extra?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mb-2.5 flex items-end justify-between gap-3 px-0.5', className)}>
      <h2 className="text-meta font-medium text-muted-foreground">{title}</h2>
      {extra}
    </div>
  );
}
