'use client';

import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  eyebrow?: string;
  description?: string;
  footer?: ReactNode;
  maxWidthClassName?: string;
  children: ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  eyebrow,
  description,
  footer,
  maxWidthClassName = 'max-w-lg',
  children,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          'w-full rounded-[6px] border border-border bg-card',
          maxWidthClassName,
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0">
            {eyebrow && (
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                {eyebrow}
              </div>
            )}
            <h2 className="text-[15px] font-semibold text-foreground">{title}</h2>
            {description && (
              <p className="mt-0.5 text-xs text-secondary">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-secondary hover:bg-subtle hover:text-foreground cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4">{children}</div>

        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-border bg-sidebar/50 px-4 py-3 rounded-b-[5px]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}