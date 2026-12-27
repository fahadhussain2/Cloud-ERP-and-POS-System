import { cn } from '@erp/ui';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** Nothing to show here now: an icon in a circle, what it is, and one line that says what to do (W2-66 part B). */
export const Quiet = ({
  icon: Icon,
  title,
  text,
  good = false,
  large = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  /** Nothing is left to do: the icon is green. */
  good?: boolean;
  large?: boolean;
  /** A button, when something can be done about it. */
  children?: ReactNode;
}) => (
  <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8 pt-5 pb-14 text-center text-muted-foreground">
    <span
      aria-hidden
      className={cn(
        'grid flex-none place-items-center rounded-full',
        large ? 'mb-4 size-[104px]' : 'mb-3 size-[72px]',
        good ? 'bg-ok-soft text-ok' : 'bg-key text-head-ink',
      )}
    >
      <Icon className={large ? 'size-[46px]' : 'size-8'} strokeWidth={1.5} />
    </span>
    <strong className={cn('mb-1 font-semibold text-ink', large ? 'text-[22px]' : 'text-[17px]')}>
      {title}
    </strong>
    <span className="max-w-[420px]">{text}</span>
    {children}
  </div>
);
