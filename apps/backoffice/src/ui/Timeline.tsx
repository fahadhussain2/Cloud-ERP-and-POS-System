import { cn } from '@erp/ui';
import type { ReactNode } from 'react';

// A document's story as a timeline (W2-41 on Bill details; W2-43 on the goods receipt and the purchase return): a dot
// for each event, a line joining them, the event in bold and when and who in grey under it.

/** The events, oldest first. */
export const Timeline = ({ children }: { children: ReactNode }) => (
  <ul className="m-0 flex list-none flex-col p-0">{children}</ul>
);

/** One step of the story: what happened, then when and who. A green dot for a step done, a red one for an undoing. */
export const TimelineEvent = ({
  tone,
  title,
  detail,
}: {
  tone?: 'ok' | 'bad' | undefined;
  title: ReactNode;
  detail?: ReactNode;
}) => (
  <li className="relative flex flex-col gap-px ps-5 pb-3 last:pb-0 [&:last-child>[data-line]]:hidden">
    <span
      data-dot
      aria-hidden="true"
      className={cn(
        'absolute start-[3px] top-1.5 size-[9px] rounded-full border-2',
        tone === 'ok'
          ? 'border-ok bg-ok'
          : tone === 'bad'
            ? 'border-bad bg-bad'
            : 'border-muted-foreground bg-surface',
      )}
    />
    <span data-line aria-hidden="true" className="absolute start-[7px] top-[18px] -bottom-1 w-px bg-line" />
    <strong className="font-semibold">{title}</strong>
    {detail && <span className="text-[12.5px] text-muted-foreground">{detail}</span>}
  </li>
);
