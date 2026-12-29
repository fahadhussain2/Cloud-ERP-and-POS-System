import { cn } from '@erp/ui';
import type { ReactNode } from 'react';

import { keepKeys } from '../counter/keep-keys';
import { Key } from '../counter/Key';

/** The one large button of the desk (W2-66 part B): orange for cash that comes in, dark for cash that goes out. */
export const MainButton = ({
  keys,
  out = false,
  off = false,
  onClick,
  className,
  children,
}: {
  keys: string;
  out?: boolean;
  /** It can't be done as it stands. It still answers, so a press can say why. */
  off?: boolean;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) => (
  <button
    type="button"
    {...keepKeys}
    aria-keyshortcuts={keys}
    aria-disabled={off || undefined}
    onClick={onClick}
    className={cn(
      'inline-flex h-[60px] flex-none cursor-pointer items-center justify-center gap-2.5 rounded-[14px] px-6 text-lg font-bold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field',
      off
        ? 'cursor-default bg-key-strong text-muted-foreground'
        : out
          ? 'bg-foreground text-surface hover:bg-foreground/90'
          : 'bg-primary text-primary-foreground shadow-[0_2px_5px_rgb(194_78_26/0.25)] hover:bg-primary-strong',
      className,
    )}
  >
    {children}
    <Key aria-hidden className={off ? 'bg-key text-muted-foreground' : 'bg-key-dim text-inherit'}>
      {keys}
    </Key>
  </button>
);
