import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { cn } from '../../lib/cn';

/**
 * 不占位的滚动容器：原生滚动条隐藏，滚动时在右侧浮出一条细指示条。
 * 适合设置面板、解析区这类“内容长但不想多一条常驻滚动条”的区域。
 */
export function OverlayScroll({
  className,
  innerClassName,
  children,
  fadeMs = 900,
  scrollRef,
  onScroll,
}: {
  className?: string;
  innerClassName?: string;
  children: ReactNode;
  fadeMs?: number;
  scrollRef?: RefObject<HTMLDivElement | null>;
  /** 外部想知道“刚刚滚过”，用来避免把惯性滚动后的点击误判成点击本身 */
  onScroll?: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | null>(null);
  const [bar, setBar] = useState<{ visible: boolean; top: number; height: number }>({
    visible: false,
    top: 0,
    height: 0,
  });

  const [atTop, setAtTop] = useState(true);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const { scrollHeight, clientHeight, scrollTop } = el;
    setAtTop(scrollTop <= 2);
    if (scrollHeight <= clientHeight + 1) {
      setBar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }
    const height = Math.max(20, Math.round((clientHeight / scrollHeight) * clientHeight));
    const maxTop = clientHeight - height;
    const top = maxTop <= 0 ? 0 : Math.round((scrollTop / (scrollHeight - clientHeight)) * maxTop);
    setBar({ visible: true, top, height });
  }, []);

  const scheduleHide = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setBar((prev) => ({ ...prev, visible: false }));
    }, fadeMs);
  }, [fadeMs]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(() => measure());
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => {
      observer.disconnect();
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [measure]);

  return (
    <div className={cn('relative flex min-h-0 overflow-hidden', className)}>
      <div
        ref={(node) => {
          ref.current = node;
          if (scrollRef) scrollRef.current = node;
        }}
        onScroll={() => {
          measure();
          scheduleHide();
          onScroll?.();
        }}
        onPointerDown={() => {
          measure();
          scheduleHide();
        }}
        className={cn('no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain', innerClassName)}
      >
        {children}
      </div>
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-x-0 top-0 h-5 bg-gradient-to-b from-card to-transparent transition-opacity duration-200',
          atTop ? 'opacity-0' : 'opacity-100',
        )}
      />
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute right-0 top-0 w-[3px] rounded-full bg-foreground/25 transition-opacity duration-300',
          bar.visible ? 'opacity-100' : 'opacity-0',
        )}
        style={{ height: bar.height, transform: `translateY(${bar.top}px)` }}
      />
    </div>
  );
}
