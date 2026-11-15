import * as React from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { Button } from './button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from './dialog';
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from './sheet';
import { OverlayScroll } from './overlay-scroll';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
  className?: string;
}

export function Modal({ open, onClose, title, children, footer, wide, className }: ModalProps) {
  const isMobile = useIsMobile();

  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
        <SheetContent className={cn('max-h-[90dvh]', className)}>
          <SheetHeader>
            <SheetTitle>{title ?? '选项'}</SheetTitle>
          </SheetHeader>
          <OverlayScroll className="min-h-0 flex-1" innerClassName="px-5 pb-4">
            {children}
          </OverlayScroll>
          {footer ? <SheetFooter className="[&>button]:flex-1">{footer}</SheetFooter> : null}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className={cn(wide ? 'max-w-2xl' : 'max-w-phone', className)}>
        <DialogHeader>
          <DialogTitle>{title ?? '选项'}</DialogTitle>
        </DialogHeader>
        <OverlayScroll className="min-h-0 flex-1" innerClassName="px-6 pb-2">
          {children}
        </OverlayScroll>
        {footer ? <DialogFooter className="sm:[&>button]:flex-none [&>button]:flex-1">{footer}</DialogFooter> : <div className="h-4" />}
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
  onConfirm,
  onCancel,
  busy = false,
}: {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant={danger ? 'destructive' : 'default'} onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-label leading-6 text-muted-foreground">{message}</div>
    </Modal>
  );
}
