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

import { BusyBar } from './Loading';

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

export const TableBody = SharedBody;

/**
 * W2-46 (the owner, on staging: the box's border vanished at the corners). A row's or a row group's own background
 * isn't cut by its rounded cells, so it paints a square over the box's curved border (checked in the browser). So no
 * row paints one, only cells; and the last row's end cells round with the box's bottom corners (a cell's rounded
 * corner cuts its background, never what's in it; logical corners, so a right-to-left page rounds the right ones).
 */
export function Table({ className, ...props }: ComponentProps<typeof SharedTable>) {
  return (
    <SharedTable
      className={cn(
        '[&>:last-child>tr:last-child>td:first-child]:rounded-es-[9px] [&>:last-child>tr:last-child>td:last-child]:rounded-ee-[9px]',
        className,
      )}
      {...props}
    />
  );
}

/** A row: grey under the pointer (the list's rows, not the totals) or while a list of its is open, on its cells. */
export function TableRow({ className, ...props }: ComponentProps<typeof SharedRow>) {
  return (
    <SharedRow
      className={cn(
        'hover:bg-transparent has-aria-expanded:bg-transparent [tbody>&:hover>td]:bg-muted/50 [&:has([aria-expanded=true])>td]:bg-muted/50',
        className,
      )}
      {...props}
    />
  );
}

/** The rows under the list (totals, a count), their background on their cells. */
export function TableFooter({ className, ...props }: ComponentProps<typeof SharedFooter>) {
  return <SharedFooter className={cn('bg-transparent [&>tr>td]:bg-muted/50', className)} {...props} />;
}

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

/** The cell of a row's icons (Edit, Deactivate, Delete): they keep the row as tall as a line of text (W2-46). */
export function TableActions({ className, ...props }: ComponentProps<typeof SharedCell>) {
  return <TableCell className={cn('w-0 py-0.5 text-end', className)} {...props} />;
}

/**
 * A list's count at the bottom, as the totals row on Bills (W2-46): its label small and grey, then the number.
 * Spans every column.
 */
export function TableCount({ columns, label, count }: { columns: number; label: string; count: ReactNode }) {
  return (
    <TableFooter className="[&>tr>td]:bg-surface">
      <TableRow className="font-semibold">
        <TableCell colSpan={columns}>
          <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-xs font-normal text-muted-foreground">{label}</span>
            <span className="tabular-nums">{count}</span>
          </span>
        </TableCell>
      </TableRow>
    </TableFooter>
  );
}

/** What sits above the table in its box (a title, a help line, a search bar): 14 px in, as the columns' text. */
export function TableBoxTop({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="box-top" className={cn('px-3.5 pt-2 pb-2', className)} {...props} />;
}

/**
 * A table's box: its border and rounded corners, no gap inside, and an optional title and help above the table.
 * `busy` (a list on its own screen, W2-47): the thin bar while the list loads again, drawn just above the box in the gap
 * under the filters, as on Bills, so a box that cuts off what lies outside it can't hide it; give the list `bar={false}`.
 */
export function TableBox({
  title,
  help,
  busy,
  className,
  children,
  ...props
}: Omit<ComponentProps<'section'>, 'title'> & { title?: ReactNode; help?: ReactNode; busy?: boolean }) {
  const box = (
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
  if (busy === undefined) return box;
  return (
    <div className="relative min-w-0">
      {busy && <BusyBar />}
      {box}
    </div>
  );
}
