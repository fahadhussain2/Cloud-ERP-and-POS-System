import { cn } from '@erp/ui';

import { keepKeys } from './keep-keys';

const look = 'min-w-0 truncate rounded-full px-2 text-xs leading-[18px] font-semibold';

/** A small word on a line or a total (W2-59 part B): a price above the normal one, or who approved it. */
export const Tag = ({ tone, children }: { tone: 'warn' | 'approved'; children: string }) => (
  <span
    title={children}
    className={cn(look, tone === 'warn' ? 'bg-warn-soft text-warn' : 'bg-primary-soft text-primary')}
  >
    {children}
  </span>
);

/** *Needs approval*: a press opens the approval again. */
export const NeedsApproval = ({
  text,
  label,
  onClick,
}: {
  text: string;
  /** What needs it, when the words alone don't say. */
  label?: string;
  onClick: () => void;
}) => (
  <button
    type="button"
    aria-label={label}
    {...keepKeys}
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
    className={cn(look, 'flex-none cursor-pointer bg-bad-soft text-bad hover:underline')}
  >
    {text}
  </button>
);
