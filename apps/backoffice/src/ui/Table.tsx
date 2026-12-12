import {
  cn,
  Table as SharedTable,
  TableBody as SharedBody,
  TableCell as SharedCell,
  TableFooter as SharedFooter,
  TableHead as SharedHead,
  TableHeader as SharedHeader,
  TableRow as SharedRow,
} from '@erp/ui';
import type { ComponentProps, ReactNode } from 'react';

// The back office's tables (W2-45, D-156): packages/ui's, with the back office's look on top, so the POS keeps its own
// (D-127). The heading row has a light fill (--head-tint, the screen's only: plain on paper) and semibold names over a
// stronger line. The box has no gap inside, so the heading and every row line run to its border; the first and last
// columns keep their text 14 px in (the old 6 px gap plus the cell's 8 px), so it stays where it was.

/** The first and last columns' text, 14 px from the box's border. */
const ENDS = 'first:ps-3.5 last:pe-3.5';

/**
 * The heading's end cells take the box's rounded corners (10 px outside its 1 px border), so the fill doesn't poke out
 * of them, unless something sits above the table in its box (a title, a search bar: a `box-top`). Clipped cells and
 * not a clipping box: a box that clipped would cut off a wide table and stop the heading sticking. The start corner is
 * on the right in a right-to-left language. Written out whole, so Tailwind finds them.
 */
const CORNERS = cn(
  'in-[[data-slot=table-box]:not(:has([data-slot=box-top]))]:ltr:first:[clip-path:inset(0_round_9px_0_0_0)]',
  'in-[[data-slot=table-box]:not(:has([data-slot=box-top]))]:ltr:last:[clip-path:inset(0_round_0_9px_0_0)]',
  'in-[[data-slot=table-box]:not(:has([data-slot=box-top]))]:rtl:first:[clip-path:inset(0_round_0_9px_0_0)]',
  'in-[[data-slot=table-box]:not(:has([data-slot=box-top]))]:rtl:last:[clip-path:inset(0_round_9px_0_0_0)]',
);

export const Table = SharedTable;
export const TableBody = SharedBody;
export const TableFooter = SharedFooter;
export const TableRow = SharedRow;

/** The heading rows, over a stronger line than the rows'. */
export function TableHeader({ className, ...props }: ComponentProps<typeof SharedHeader>) {
  return <SharedHeader className={cn('[&_tr]:border-head-line', className)} {...props} />;
}

/** A column's heading: filled, semibold. */
export function TableHead({ className, ...props }: ComponentProps<typeof SharedHead>) {
  return <SharedHead className={cn(ENDS, CORNERS, 'bg-head-tint font-semibold', className)} {...props} />;
}

export function TableCell({ className, ...props }: ComponentProps<typeof SharedCell>) {
  return <SharedCell className={cn(ENDS, className)} {...props} />;
}

/** What sits above the table in its box (a title, a help line, a search bar): 14 px in, as the columns' text. */
export function TableBoxTop({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="box-top" className={cn('px-3.5 pt-2 pb-2', className)} {...props} />;
}

/** A table's box: its border and rounded corners, no gap inside, and an optional title and help above the table. */
export function TableBox({
  title,
  help,
  className,
  children,
  ...props
}: Omit<ComponentProps<'section'>, 'title'> & { title?: ReactNode; help?: ReactNode }) {
  return (
    <section
      data-slot="table-box"
      className={cn('min-w-0 rounded-[10px] border border-line bg-surface', className)}
      {...props}
    >
      {(title || help) && (
        <TableBoxTop>
          {title && <h2 className="m-0 text-base font-semibold">{title}</h2>}
          {help && <p className="m-0 text-sm text-muted-foreground">{help}</p>}
        </TableBoxTop>
      )}
      {children}
    </section>
  );
}
