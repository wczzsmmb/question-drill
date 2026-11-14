import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { Toaster, toast } from 'sonner';

type Tone = 'info' | 'success' | 'error';

interface ToastContextValue {
  show: (message: string, tone?: Tone) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const show = useCallback((message: string, tone: Tone = 'info') => {
    if (tone === 'error') toast.error(message);
    else if (tone === 'success') toast.success(message);
    else toast(message);
  }, []);
  const value = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <Toaster
        position="bottom-center"
        offset={{ bottom: 88 }}
        mobileOffset={{ bottom: 88 }}
        closeButton
        toastOptions={{
          classNames: {
            toast: 'rounded-2xl border border-border/80 bg-card text-foreground shadow-pop text-label gap-2.5',
            title: 'font-medium',
            description: 'text-meta text-muted-foreground',
            actionButton: 'rounded-lg bg-primary text-primary-foreground',
            cancelButton: 'rounded-lg bg-muted text-muted-foreground',
            closeButton: 'border-border/80 bg-card text-muted-foreground',
          },
        }}
      />
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('ToastProvider missing');
  return ctx;
}
