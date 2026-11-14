import type { ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { BookOpen, Check, ChevronLeft, History, Layers, Minus, Plus, Settings, TriangleAlert, WifiOff, X } from 'lucide-react';
import { useOnline } from '../api/hooks';
import { useSettings } from '../context/SettingsContext';
import { cn } from '../lib/cn';
import type { SessionStatus } from '../types';
import { Badge } from './ui/badge';
import { Button } from './ui/button';

export function PageHeader({
  title,
  subtitle,
  back,
  right,
  sticky = true,
  border = false,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  back?: boolean | string;
  right?: ReactNode;
  sticky?: boolean;
  border?: boolean;
}) {
  const navigate = useNavigate();
  return (
    <header
      className={cn(
        'z-20 -mx-4 mb-4 flex items-center gap-1.5 border-b border-border bg-card px-2 py-2 sm:-mx-8 sm:px-4',
        sticky && 'sticky top-0',
        border && 'border-b border-border',
      )}
    >
      {back !== undefined && back !== false ? (
        typeof back === 'string' ? (
          <Button asChild variant="ghost" size="icon-sm" className="shrink-0">
            <Link to={back} aria-label="返回">
              <ChevronLeft className="size-5" />
            </Link>
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="返回"
            onClick={() => navigate(-1)}
            className="shrink-0"
          >
            <ChevronLeft className="size-5" />
          </Button>
        )
      ) : (
        <div className="w-1" />
      )}
      <div className="min-w-0 flex-1 px-0.5">
        <h1 className="truncate text-title font-semibold tracking-tight text-foreground">{title}</h1>
        {subtitle ? <div className="truncate text-meta text-muted-foreground">{subtitle}</div> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">{right}</div>
    </header>
  );
}

export function PageShell({
  children,
  className,
  nav = true,
  wide = false,
}: {
  children: ReactNode;
  className?: string;
  nav?: boolean;
  wide?: boolean;
}) {
  return (
    <div className="app-bg">
      <div className="app-shell-raised">
        <main
          className={cn(
            'mx-auto w-full px-4 pb-16 pt-5 sm:px-8 sm:pt-7',
            'min-h-dvh sm:min-h-[calc(100dvh-4rem)]',
            wide ? 'max-w-[900px]' : 'max-w-content',
            className,
          )}
        >
          {nav ? <AppNav /> : null}
          {children}
        </main>
      </div>
    </div>
  );
}

export function FontSizeControl({ compact = false }: { compact?: boolean }) {
  const { settings, setFontSize } = useSettings();
  return (
    <div
      className={cn(
        'flex items-center gap-0.5 rounded-full border border-border bg-card px-0.5',
        compact ? 'h-8' : 'h-9',
      )}
      aria-label="字体大小"
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="减小字号"
        onClick={() => setFontSize(settings.readingFontSize - 1)}
        disabled={settings.readingFontSize <= 14}
        className="size-6"
      >
        <Minus className="size-3.5" />
      </Button>
      <span className="min-w-5 text-center text-meta tabular-nums text-muted-foreground">
        {settings.readingFontSize}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="增大字号"
        onClick={() => setFontSize(settings.readingFontSize + 1)}
        disabled={settings.readingFontSize >= 24}
        className="size-6"
      >
        <Plus className="size-3.5" />
      </Button>
    </div>
  );
}

export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div className="fixed inset-x-0 top-3 z-[65] flex justify-center px-3">
      <div className="flex items-center gap-2 rounded-full bg-foreground/90 px-3.5 py-1.5 text-meta text-background shadow-pop backdrop-blur">
        <WifiOff className="size-3.5" />
        网络已断开，修改暂存本机
      </div>
    </div>
  );
}

const NAV = [
  { to: '/', label: '试卷', match: (p: string) => p === '/' || p.startsWith('/papers') || p.startsWith('/practice') },
  { to: '/mistakes', label: '错题', match: (p: string) => p.startsWith('/mistakes') },
  { to: '/cards', label: '背诵', match: (p: string) => p.startsWith('/cards') || p.startsWith('/study') },
  { to: '/records', label: '记录', match: (p: string) => p.startsWith('/records') },
];

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function todayLabel() {
  const now = new Date();
  return `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`;
}

export function AppNav() {
  const location = useLocation();
  return (
    <header className="mb-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-meta tabular-nums text-muted-foreground">{todayLabel()}</p>
        <Link
          to="/settings"
          aria-label="设置"
          className={cn(
            '-mr-1 rounded-md p-1 transition-colors',
            location.pathname.startsWith('/settings') || location.pathname.startsWith('/stats')
              ? 'text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Settings className="size-[18px]" strokeWidth={1.8} />
        </Link>
      </div>
      <nav className="mt-2.5 grid grid-cols-4 gap-2" aria-label="主导航">
        {NAV.map((item) => {
          const active = item.match(location.pathname);
          return (
            <NavLink
              key={item.to}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex h-10 items-center justify-center rounded-lg border text-body transition-colors',
                active
                  ? 'border-primary bg-primary/[0.06] font-medium text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              {item.label}
            </NavLink>
          );
        })}
      </nav>
    </header>
  );
}

export function SessionStatusBadge({ status }: { status: SessionStatus }) {
  if (status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1 text-meta text-success">
        <Check className="size-3.5" /> 已完成
      </span>
    );
  }
  if (status === 'abandoned') {
    return (
      <span className="inline-flex items-center gap-1 text-meta text-muted-foreground">
        <X className="size-3.5" /> 已放弃
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-meta text-primary">
      <span className="size-1.5 rounded-full bg-primary" /> 进行中
    </span>
  );
}

export function DemoNotice({ className, compact = false }: { className?: string; compact?: boolean }) {
  const { settings } = useSettings();
  if (!settings.showDemoNotice) return null;
  return (
    <div
      className={cn(
        'flex items-center gap-2 rounded-xl bg-muted/70 text-muted-foreground',
        compact ? 'px-3 py-1.5 text-meta' : 'px-3.5 py-2 text-label',
        className,
      )}
    >
      <Badge tone="muted" className="shrink-0">
        演示
      </Badge>
      <span>
        原创演示题，<strong className="font-medium text-foreground">不是肖秀荣原题</strong>
      </span>
    </div>
  );
}
