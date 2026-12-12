import {
  cn,
  Panel,
  Table as SharedTable,
  TableBody as SharedBody,
  TableCell as SharedCell,
  TableFooter as SharedFooter,
  TableHead as SharedHead,
  TableHeader as SharedHeader,
  TableRow as SharedRow,
} from '@erp/ui';
import type { ComponentProps } from 'react';

// The back office's tables (W2-45, D-156): packages/ui's, with the back office's look on top, so the POS keeps its own
// (D-127). The heading row has a light fill (--head-tint, the screen's only: plain on paper) and semibold names over a
// stronger line. The box has no gap inside, so the heading and every row line run to its border; the first and last
// columns keep their text 14 px in (the old 6 px gap plus the cell's 8 px), so it stays where it was.

/** The first and last columns' text, 14 px from the box's border. */
const ENDS = 'first:ps-3.5 last:pe-3.5';

/**
 * The heading's end cells take the box's rounded corners (10 px outside its 1 px border), so the fill doesn't poke out
 * of them, when the table is at the top of its box (not under a title or a search bar). Clipped cells and not a
 * clipping box: a box that clipped would cut off what overflows it and stop the heading sticking. The start corner is
 * on the right in a right-to-left language. Written out whole, so Tailwind finds them.
 */
const CORNERS = cn(
  'in-[[data-slot=table-box]>[data-slot=table-container]:first-child]:ltr:first:[clip-path:inset(0_round_9px_0_0_0)]',
  'in-[[data-slot=table-box]>[data-slot=table-container]:first-child]:ltr:last:[clip-path:inset(0_round_0_9px_0_0)]',
  'in-[[data-slot=table-box]>[data-slot=table-container]:first-child]:rtl:first:[clip-path:inset(0_round_0_9px_0_0)]',
  'in-[[data-slot=table-box]>[data-slot=table-container]:first-child]:rtl:last:[clip-path:inset(0_round_9px_0_0_0)]',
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

/** A table's box: its border and rounded corners, no gap inside, and an optional title above the table. */
export function TableBox({ className, ...props }: ComponentProps<typeof Panel>) {
  return <Panel data-slot="table-box" className={cn('min-w-0', className)} {...props} />;
}
