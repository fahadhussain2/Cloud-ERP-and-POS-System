import type { ReactNode } from 'react';

import { Button } from './components/ui/button';
import { DialogClose, DialogFooter } from './components/ui/dialog';
import { Kbd } from './key-bar';

/**
 * The button bar every dialog ends with (D-053): Cancel (Esc) and a main button named after its action; without
 * `onAction` the main button submits its form. Use it inside shadcn/ui's DialogContent with `showCloseButton={false}`
 * (its corner button has an English label, and Cancel already closes). The key hints are visual; screen readers get
 * them as `aria-keyshortcuts`, so each button's name is just its label.
 */
export function DialogActions({
  cancelLabel,
  actionLabel,
  onAction,
  busy = false,
  hints,
}: {
  cancelLabel: string;
  actionLabel: string;
  onAction?: () => void;
  busy?: boolean;
  /** The dialog's own keys, as key chips at the start of the bar (W2-28's recall list); Cancel and the action then
   * stand together at its end. */
  hints?: ReactNode;
}) {
  return (
    <DialogFooter className={hints ? 'sm:items-center sm:justify-end' : 'sm:justify-between'}>
      {hints && (
        <span className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[13px] text-muted-foreground sm:me-auto">
          {hints}
        </span>
      )}
      <DialogClose asChild>
        <Button variant="outline" size="lg" aria-keyshortcuts="Escape">
          {cancelLabel} <Kbd aria-hidden>Esc</Kbd>
        </Button>
      </DialogClose>
      <Button
        size="lg"
        type={onAction ? 'button' : 'submit'}
        {...(onAction ? { onClick: onAction } : {})}
        disabled={busy}
        aria-keyshortcuts="Enter"
      >
        {actionLabel}{' '}
        <Kbd aria-hidden className="border-current bg-transparent text-inherit">
          Enter
        </Kbd>
      </Button>
    </DialogFooter>
  );
}
