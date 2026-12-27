import { cn } from '@erp/ui';
import type { ReactNode } from 'react';

/** A white card over the blurred background: who is locked, or the first PIN (W2-67). */
export const LockCard = ({
  icon,
  tone,
  title,
  text,
  children,
}: {
  icon: ReactNode;
  tone: 'bad' | 'plain';
  title: string;
  text: ReactNode;
  children: ReactNode;
}) => (
  <section className="lock-card my-auto w-[540px] max-w-full flex-none rounded-[22px] bg-surface px-8 pt-6 pb-5 shadow-[0_18px_60px_rgb(40_56_72_/_0.18)]">
    <div className="mb-5 flex items-center gap-4">
      <span
        aria-hidden
        className={cn(
          'grid size-14 flex-none place-items-center rounded-full',
          tone === 'bad' ? 'bg-bad-soft text-bad' : 'bg-select text-primary',
        )}
      >
        {icon}
      </span>
      <div className="min-w-0">
        <h1 className="m-0 text-2xl leading-[30px] font-semibold">{title}</h1>
        {text}
      </div>
    </div>
    {children}
  </section>
);

export const lockButton =
  'flex h-[50px] w-full cursor-pointer items-center justify-center gap-2.5 rounded-[10px] bg-primary text-base font-semibold text-white hover:bg-primary-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field disabled:cursor-default';
