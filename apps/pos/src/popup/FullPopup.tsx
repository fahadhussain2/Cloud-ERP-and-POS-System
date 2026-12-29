import { cn, Dialog, DialogContent, DialogTitle } from '@erp/ui';
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { BarButton, isCovered } from './Popup';

// The frame of the two pop-ups that take the whole screen (W2-59 part F, D-169, POS spec §20–§21): Find bill and Stock
// position. The window less a 16 px margin, at every size of the list; only the list or the bill scrolls. One row on
// top (the title, a search or the way to the next one) and one bar under it, as every other pop-up has.

/** The box around a list with its head, and the part of it that scrolls. */
export const tableClass =
  'flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface';
export const scrollClass = 'min-h-0 flex-1 overflow-auto outline-none';
/** The head stays while the rows scroll under it. */
export const headClass =
  'sticky top-0 z-[1] grid h-[34px] items-center bg-head px-4 text-[11.5px] font-semibold tracking-[.06em] whitespace-nowrap text-head-ink uppercase';
export const rowClass = 'grid h-[52px] items-center border-b border-hair px-4 text-[14.5px]';
/** For the shared list: it doesn't scroll itself, and a row never hides behind the head. */
export const listClass = 'overflow-visible [&>[role=option]]:scroll-mt-[34px] [&>[role=option]]:rounded-none';

/** In place of the rows: what to type, or that nothing was found. */
export const Blank = ({ children }: { children: ReactNode }) => (
  <div className="grid gap-1 px-6 pt-[120px] text-center text-muted-foreground">{children}</div>
);

/** The search box, its key, how many were found and, before that, how they are sorted. */
export const FullSearch = ({
  children,
  sorted,
  count,
}: {
  children: ReactNode;
  sorted?: ReactNode;
  count: string | null;
}) => (
  <>
    <div className="max-w-[640px] flex-1">{children}</div>
    <div className="ms-auto flex flex-none items-center gap-4">
      {sorted}
      <span role="status" className="text-[15px] whitespace-nowrap text-muted-foreground">
        {count}
      </span>
    </div>
  </>
);

export function FullPopup({
  title,
  head,
  way,
  message,
  actions,
  onKeyDown,
  onEscape,
  onClose,
  children,
}: {
  title: string;
  /** Beside the title. */
  head: ReactNode;
  /** The first button of the bar: the way back, which `Esc` takes too. */
  way: { label: string; run: () => void };
  /** What was just done, or why it can't be. */
  message?: ReactNode;
  /** The other buttons; the main one last. */
  actions: ReactNode;
  /** Heard on the pop-up itself: when what had the keys goes away, the keys are here (CI, 15 Dec, #338). */
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
  /** `Esc` first goes here: true when it went a step back and the pop-up stays. */
  onEscape?: () => boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const content = useRef<HTMLDivElement>(null);
  // Who had the keys: read before the search box can take them.
  const [opener] = useState(() => document.activeElement);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        ref={content}
        showCloseButton={false}
        aria-describedby={undefined}
        className="flex h-[calc(100dvh-32px)] w-[calc(100vw-32px)] max-w-none flex-col gap-3.5 rounded-2xl border-0 bg-surface px-5 pt-[18px] pb-4 sm:max-w-none"
        onKeyDown={(e) => {
          // Enter on a button of the bar presses that button.
          if (e.key === 'Enter' && e.target instanceof Element && e.target.closest('button')) return;
          onKeyDown(e);
        }}
        onEscapeKeyDown={(e) => {
          if (isCovered(content.current) || onEscape?.()) e.preventDefault();
        }}
        onOpenAutoFocus={(e) => {
          const start = content.current?.querySelector<HTMLInputElement>('[data-autofocus]');
          if (!start) return;
          e.preventDefault();
          start.focus();
          start.select();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          // Back to where the keys were, unless somebody has them already.
          if (document.activeElement !== null && document.activeElement !== document.body) return;
          if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
        }}
      >
        <div className="flex h-12 flex-none items-center gap-6">
          <DialogTitle className="flex-none font-display text-[25px] leading-[1.2] font-semibold">
            {title}
          </DialogTitle>
          {head}
        </div>
        {children}
        <div data-slot="dialog-footer" className="flex flex-none items-center gap-2.5">
          <FullButton keys="Esc" aria-keyshortcuts="Escape" onClick={way.run}>
            {way.label}
          </FullButton>
          <div className="min-w-0 flex-1 px-2 text-end text-sm">{message}</div>
          {actions}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A button of the bar. Off, it still answers, so a press can say why it can't. */
export const FullButton = ({ className, ...props }: Parameters<typeof BarButton>[0]) => (
  <BarButton
    aria-disabled={props.off || undefined}
    // A press leaves the keys where they are.
    onMouseDown={(e) => e.preventDefault()}
    className={cn('h-11 px-5', className)}
    {...props}
  />
);
