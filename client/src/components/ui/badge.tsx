import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-meta font-medium leading-4 text-muted-foreground',
  {
    variants: {
      tone: {
        neutral: 'border-border bg-card text-muted-foreground',
        accent: 'border-foreground/25 bg-card text-foreground',
        correct: 'border-success/20 bg-success-soft text-success',
        wrong: 'border-destructive/20 bg-destructive-soft text-destructive',
        amber: 'border-border bg-muted text-muted-foreground',
        muted: 'border-transparent bg-muted text-muted-foreground',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

export function Badge({
  className,
  tone,
  children,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return (
    <span className={cn(badgeVariants({ tone }), className)} {...props}>
      {children}
    </span>
  );
}
