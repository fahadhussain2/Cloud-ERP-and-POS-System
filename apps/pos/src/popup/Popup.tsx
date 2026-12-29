import { cn, Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@erp/ui';
import { useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { Key } from '../counter/Key';

// The frame of every pop-up on the counter (W2-59 part C, D-169, D-053, POS spec §11): one look, a width of its own that
// never changes, and one bar: the way back (Esc) and a main button named after its action, which does what Enter does.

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
 * Another pop-up has opened over this one and has the keys. Until its next render, the one below still hears `Esc`
 * (Radix): it must not take it, or it closes with everything typed in it.
 */
export const isCovered = (within: Element | null): boolean => {
  const top = document.activeElement?.closest('[role="dialog"]') ?? null;
  return top !== null && !top.contains(within);
};

/** A button of the bar; `main` is the one the pop-up is for. */
export function BarButton({
  main = false,
  off = false,
  keys,
  className,
  children,
  ...props
}: ComponentProps<'button'> & { main?: boolean; off?: boolean; keys?: string }) {
  return (
    <button
      type="button"
      className={cn(
        button,
        !main && 'border border-line bg-surface font-medium',
        !main && (off ? 'cursor-default text-off-ink' : 'hover:border-muted-foreground'),
        main &&
          (off
            ? 'cursor-default bg-line text-muted-foreground'
            : 'bg-primary text-primary-foreground hover:bg-primary-strong'),
        className,
      )}
      {...props}
    >
      {children}
      {keys && (
        <Key aria-hidden className={cn(main && (off ? 'text-off-ink' : 'bg-key-lift text-inherit'))}>
          {keys}
        </Key>
      )}
    </button>
  );
}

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
  cancelLabel,
  aside,
  summary,
  bar,
  lead,
  width = 512,
  onEscape,
  onSubmit,
  onClose,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actionLabel?: string;
  off?: boolean;
  busy?: boolean;
  /** The words of the way back, when it isn't *Cancel*. */
  cancelLabel?: string;
  /** At the end of the title's row: a button or a field about the whole pop-up. */
  aside?: ReactNode;
  /** Beside the main button: what it would do now, or why it can't. */
  summary?: ReactNode;
  /** At the start of the bar in place of the way back, on a pop-up whose main button closes it, as `Esc` does. */
  lead?: ReactNode;
  /** In place of the main button: the answers of a question that has more than one. */
  bar?: ReactNode;
  /** In px. The pop-up is this wide whatever it holds. */
  width?: number;
  /** `Esc` first goes here: true when something inside the pop-up took it, and the pop-up stays. */
  onEscape?: () => boolean;
  onSubmit?: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const form = useRef<HTMLFormElement>(null);
  // Who had the keys: read before a field of this pop-up can take them.
  const [opener] = useState(() => document.activeElement);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) onSubmit?.();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        {...(description ? {} : { 'aria-describedby': undefined })}
        style={{ width }}
        className="max-h-[92vh] max-w-[calc(100%-2rem)] overflow-y-auto rounded-2xl border-0 bg-surface sm:max-w-[calc(100%-2rem)]"
        onEscapeKeyDown={(e) => {
          if (isCovered(form.current) || onEscape?.()) e.preventDefault();
        }}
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
          <div className={cn(aside ? 'flex items-center justify-between gap-4' : 'contents')}>
            <div className={cn(aside ? 'grid min-w-0 gap-0.5' : 'contents')}>
              <DialogTitle className="font-display text-[25px] leading-[1.2] font-semibold">
                {title}
              </DialogTitle>
              {description && (
                <DialogDescription className={cn('text-[15px]', !aside && '-mt-1.5')}>
                  {description}
                </DialogDescription>
              )}
            </div>
            {aside}
          </div>
          {children}
          <div data-slot="dialog-footer" className="flex items-center gap-2.5">
            {lead ?? (
              <DialogClose asChild>
                <BarButton aria-keyshortcuts="Escape" keys="Esc" className="me-auto">
                  {cancelLabel ?? t('dialog.cancel')}
                </BarButton>
              </DialogClose>
            )}
            {summary && <div className="me-2.5 min-w-0">{summary}</div>}
            {bar ?? (
              <BarButton
                type="submit"
                main
                off={off || busy}
                keys="Enter"
                aria-keyshortcuts="Enter"
                aria-disabled={off || busy || undefined}
                aria-busy={busy || undefined}
              >
                {actionLabel}
              </BarButton>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
