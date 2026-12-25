import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Loader2 } from 'lucide-react';
import { APPLE_EASE } from '../lib/motion';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  confirmTone?: 'danger' | 'primary';
  secondaryLabel?: string;
  secondaryTone?: 'danger' | 'neutral';
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onSecondary?: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  confirmTone = 'primary',
  secondaryLabel,
  secondaryTone = 'neutral',
  cancelLabel = '取消',
  busy = false,
  onConfirm,
  onSecondary,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const descId = useId();
  const reducedMotion = useReducedMotion();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    if (!open) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (!busyRef.current) {
          onCancelRef.current();
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', handleKeyDown, true);
      previousFocusRef.current?.focus?.({ preventScroll: true });
    };
  }, [open]);

  if (typeof document === 'undefined') return null;

  const hasSecondary = Boolean(secondaryLabel && onSecondary);
  const confirmSoftClass =
    confirmTone === 'danger' ? 'btn-soft-danger' : 'btn-soft-brand';

  const isSecondaryDanger = secondaryTone === 'danger';
  const secondaryStyle = isSecondaryDanger
    ? {
        background: 'var(--danger-soft)',
        color: 'var(--danger)',
      }
    : {
        background: 'var(--subtle)',
        color: 'var(--ink)',
        border: '1px solid var(--border)',
      };

  const transitionDuration = reducedMotion ? 0.01 : 0.2;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="confirm-dialog-backdrop"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 1 }}
          transition={{ duration: transitionDuration }}
          className="fixed inset-0 z-[80] flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
          onClick={(e) => {
            e.stopPropagation();
            if (!busy) onCancel();
          }}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: transitionDuration, ease: APPLE_EASE }}
            className="apple-sheet-scrim absolute inset-x-0 -inset-y-24"
          />
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description ? descId : undefined}
            initial={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 20, scale: 0.98 }
            }
            animate={
              reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }
            }
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 14, scale: 0.98 }
            }
            transition={{ duration: transitionDuration, ease: APPLE_EASE }}
            onClick={(e) => e.stopPropagation()}
            className="apple-sheet-elevated apple-bottom-sheet relative z-10 w-full touch-none rounded-t-[28px] border-t px-5 pt-5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] outline-none sm:max-w-[380px] sm:rounded-[26px] sm:border sm:px-6 sm:pt-6 sm:pb-5"
            style={{
              background: 'var(--sheet-surface, var(--card))',
              color: 'var(--ink)',
              borderColor: 'var(--border)',
            }}
          >
            <div className="text-center sm:text-left">
              <h2
                id={titleId}
                className="text-[17px] font-bold leading-snug tracking-tight"
              >
                {title}
              </h2>
              {description && (
                <p
                  id={descId}
                  className="mt-2 text-sm leading-relaxed"
                  style={{ color: 'var(--muted)' }}
                >
                  {description}
                </p>
              )}
            </div>

            {hasSecondary ? (
              <div className="mt-4 flex flex-col gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={(e) => {
                    e.stopPropagation();
                    void onConfirm();
                  }}
                  className={`${confirmSoftClass} relative inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 disabled:opacity-55 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-0.5 before:inset-x-0`}
                >
                  {busy && (
                    <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                  )}
                  <span>{confirmLabel}</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSecondary?.();
                  }}
                  className="relative inline-flex h-10 w-full items-center justify-center rounded-xl px-4 text-sm font-semibold transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 disabled:opacity-55 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-0.5 before:inset-x-0"
                  style={secondaryStyle}
                >
                  {secondaryLabel}
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancel();
                  }}
                  className="relative inline-flex h-10 w-full items-center justify-center rounded-xl px-4 text-sm font-semibold transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 disabled:opacity-55 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-0.5 before:inset-x-0"
                  style={{
                    background: 'transparent',
                    color: 'var(--ink)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {cancelLabel}
                </button>
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancel();
                  }}
                  className="relative inline-flex h-10 w-full items-center justify-center rounded-xl px-4 text-sm font-semibold transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 disabled:opacity-55 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-0.5 before:inset-x-0"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--ink)',
                  }}
                >
                  {cancelLabel}
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={(e) => {
                    e.stopPropagation();
                    void onConfirm();
                  }}
                  className={`${confirmSoftClass} relative inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 disabled:opacity-55 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-0.5 before:inset-x-0`}
                >
                  {busy && (
                    <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                  )}
                  <span>{confirmLabel}</span>
                </button>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
