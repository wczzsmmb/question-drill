import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';

type Tone = 'info' | 'success' | 'error';

interface ToastContextValue {
  show: (message: string, tone?: Tone) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const show = useCallback((_message: string, _tone: Tone = 'info') => {
    // 提示条已下线
  }, []);
  const value = useMemo(() => ({ show }), [show]);
  // 提示条整体下线：保留 API 兼容，不再渲染任何浮层
  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>;
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('ToastProvider missing');
  return ctx;
}
