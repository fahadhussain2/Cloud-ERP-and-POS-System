import { cn } from '@erp/ui';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';

/**
 * A heading of a full-screen list that sorts by a press (D-179, D-185): Stock position's and Find bill's. Its mark shows
 * the way it is sorted; the tooltip says what the next press does. The keys for it are ← → and S, in the list.
 */
export function SortHeading({
  label,
  up,
  next,
  number = false,
  onPress,
}: {
  label: string;
  /** Sorted by this one: A, the least or the oldest first, or the other way; null: by another. */
  up: boolean | null;
  /** What a press does; null: nothing to sort now. */
  next: string | null;
  /** Numbers end at the same place as their heading, so its mark stands before the name. */
  number?: boolean;
  onPress: () => void;
}) {
  const on = up !== null;
  const Mark = !on ? ChevronsUpDown : up ? ArrowUp : ArrowDown;
  const heading = (
    <>
      {label}
      {(on || next !== null) && (
        <Mark
          aria-hidden
          className={cn('size-3 flex-none', on ? 'text-focus' : 'text-faint')}
          strokeWidth={on ? 3 : 2.5}
        />
      )}
    </>
  );
  const look = cn('flex items-center gap-1 uppercase', number && 'flex-row-reverse', on && 'text-ink');
  return (
    <span
      role="columnheader"
      aria-sort={!on ? 'none' : up ? 'ascending' : 'descending'}
      className={cn('flex min-w-0', number && 'justify-end')}
    >
      {next === null ? (
        <span className={look}>{heading}</span>
      ) : (
        <button
          type="button"
          tabIndex={-1}
          title={next}
          onClick={onPress}
          className={cn(
            look,
            '-mx-1.5 h-7 cursor-pointer rounded-md px-1.5 tracking-[inherit] hover:bg-key hover:text-ink',
          )}
        >
          {heading}
        </button>
      )}
    </span>
  );
}
