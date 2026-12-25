import { cn, Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@erp/ui';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { Key } from '../counter/Key';

// The frame of every pop-up on the counter (W2-59 part C, D-169, D-053, POS spec §11): one look, a width of its own that
// never changes, and one bar: Cancel (Esc) and a main button named after its action, which does what Enter does.

const FIELD =
  'input:enabled, select:enabled, textarea:enabled, [role="radiogroup"][tabindex="0"], [role="listbox"][tabindex="0"]';
const button =
  'inline-flex h-10 flex-none cursor-pointer items-center gap-2 rounded-[10px] px-[22px] text-[15px] font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field';

/** What has the keys when a pop-up opens: what asks for them, else its first field, else its main button (W2-61). */
const startOf = (form: HTMLFormElement): HTMLElement | null =>
  form.querySelector<HTMLElement>('[data-autofocus]') ??
  form.querySelector<HTMLElement>(FIELD) ??
  form.querySelector<HTMLElement>('button[type="submit"]:not([aria-busy="true"])');

/**
 * `off`: the main button isn't ready. It looks off, but it still answers, so a press can say what is missing. `busy`:
 * something is being saved; nothing answers until it is done. Neither takes the keys from where they are.
 */
export function Popup({
  title,
  description,
  actionLabel,
  off = false,
  busy = false,
  hints,
  width = 512,
  onSubmit,
  onClose,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actionLabel: string;
  off?: boolean;
  busy?: boolean;
  /** The pop-up's own keys, as key labels at the start of the bar (the recall list, W2-28). */
  hints?: ReactNode;
  /** In px. The pop-up is this wide whatever it holds. */
  width?: number;
  onSubmit: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const form = useRef<HTMLFormElement>(null);
  // Who had the keys: read before a field of this pop-up can take them.
  const [opener] = useState(() => document.activeElement);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) onSubmit();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        {...(description ? {} : { 'aria-describedby': undefined })}
        style={{ width }}
        className="max-h-[92vh] max-w-[calc(100%-2rem)] overflow-y-auto rounded-2xl border-0 bg-surface sm:max-w-[calc(100%-2rem)]"
        onOpenAutoFocus={(e) => {
          const start = form.current && startOf(form.current);
          if (!start) return;
          e.preventDefault();
          start.focus();
          if (start instanceof HTMLInputElement) start.select();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          // Back to where the keys were, unless somebody has them already.
          if (document.activeElement !== null && document.activeElement !== document.body) return;
          if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
        }}
      >
        <form ref={form} noValidate className="flex min-w-0 flex-col gap-4" onSubmit={submit}>
          <DialogTitle className="font-display text-[25px] leading-[1.2] font-semibold">{title}</DialogTitle>
          {description && (
            <DialogDescription className="-mt-1.5 text-[15px]">{description}</DialogDescription>
          )}
          {children}
          <div
            data-slot="dialog-footer"
            className={cn('flex items-center gap-2', !hints && 'justify-between')}
          >
            {hints && (
              <span className="me-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {hints}
              </span>
            )}
            <DialogClose asChild>
              <button
                type="button"
                aria-keyshortcuts="Escape"
                className={cn(
                  button,
                  'border border-line bg-surface font-medium hover:border-muted-foreground',
                )}
              >
                {t('dialog.cancel')} <Key aria-hidden>Esc</Key>
              </button>
            </DialogClose>
            <button
              type="submit"
              aria-keyshortcuts="Enter"
              aria-disabled={off || busy || undefined}
              aria-busy={busy || undefined}
              className={cn(
                button,
                off || busy
                  ? 'cursor-default bg-line text-muted-foreground'
                  : 'bg-primary text-primary-foreground hover:bg-primary-strong',
              )}
            >
              {actionLabel}{' '}
              <Key aria-hidden className={off || busy ? 'text-off-ink' : 'bg-white/20 text-inherit'}>
                Enter
              </Key>
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
