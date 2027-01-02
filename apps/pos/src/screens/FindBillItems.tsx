import { cn, type MoneyFormat } from '@erp/ui';
import { ChevronRight, Package, X } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { formatQty } from '../bill/bill-state';
import type { FoundItem } from '../db/find-bill';

// Finding a bill by an item on it (W2-77, D-186, the owner's boards 17 to 25 of 2 Jan): the items a text finds that were
// sold, in place of the bills or as one row over them, and the chosen one over its bills.

const ITEM_COLUMNS = ['item', 'bills', 'sold', 'last'] as const;
const ITEM_GRID = 'grid-cols-[minmax(0,1fr)_110px_110px_236px]';
/** The last column stands apart from the numbers before it. */
const LAST_SOLD = 'ps-7';

/** The items come in one order, the most bills first: their headings don't sort. */
export function ItemHeadings({ className }: { className: string }) {
  const { t } = useTranslation();
  return (
    <div role="row" className={cn(className, ITEM_GRID)}>
      {ITEM_COLUMNS.map((c) => (
        <span
          key={c}
          role="columnheader"
          className={cn((c === 'bills' || c === 'sold') && 'text-end', c === 'last' && LAST_SOLD)}
        >
          {t(`findBill.items.col.${c}`)}
        </span>
      ))}
    </div>
  );
}

/** An item's code and size, as the counter has them under its name. */
const small = (item: FoundItem) => [item.code, item.variant].filter(Boolean).join(' · ');

/** One item of the list, as high as a bill. Drawn again only when it changes. */
export const ItemRow = memo(function ItemRow({
  item,
  last,
  locale,
}: {
  item: FoundItem;
  /** When it was sold last, as the shop writes it. */
  last: string;
  locale: MoneyFormat['locale'];
}) {
  return (
    <div
      className={cn(
        'grid h-9 items-center border-b border-hair px-4 text-[14.5px] whitespace-nowrap',
        ITEM_GRID,
      )}
    >
      <span className="flex min-w-0 items-baseline gap-2.5">
        <strong title={item.name} className="min-w-0 truncate font-semibold">
          {item.name}
        </strong>
        <small className="flex-none text-[12.5px] text-muted-foreground">{small(item)}</small>
      </span>
      <b className="text-end font-semibold tabular-nums">
        {new Intl.NumberFormat(locale).format(item.bills)}
      </b>
      <span className="text-end tabular-nums">{formatQty(item.sold, locale)}</span>
      <span data-slot="time" className={LAST_SOLD}>
        {last}
      </span>
    </div>
  );
});

export const ALSO_ID = 'find-bill-also';

/** Over the bills: the text is the name of items too. `↑` from the first bill goes to it; it is never chosen by itself. */
export function AlsoItems({
  count,
  text,
  selected,
  onOpen,
}: {
  count: number;
  text: string;
  selected: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div role="listbox" aria-label={t('findBill.items.list')}>
      <div
        id={ALSO_ID}
        role="option"
        aria-selected={selected}
        onClick={onOpen}
        className="flex h-9 cursor-pointer items-center gap-2.5 border-b border-hair px-4 text-[14.5px] whitespace-nowrap hover:bg-key aria-selected:bg-select"
      >
        <Package aria-hidden className="size-[18px] flex-none text-focus" />
        <b className="min-w-0 truncate font-semibold">{t('findBill.items.also', { count, text })}</b>
        <ChevronRight aria-hidden className="-ms-1 size-4 flex-none text-muted-foreground" />
      </div>
    </div>
  );
}

/** The item whose bills are listed, between the search and the table, and the way back to the items. */
export function ItemChip({ item, onLeave }: { item: FoundItem; onLeave: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-none">
      <div
        data-testid="item"
        className="flex h-7 min-w-0 items-center gap-[7px] rounded-full border border-focus bg-select ps-[9px] pe-[3px] text-sm"
      >
        <Package aria-hidden className="size-4 flex-none text-focus" />
        <strong title={item.name} className="min-w-0 truncate font-semibold">
          {item.name}
        </strong>
        <small className="flex-none text-xs text-key-ink">{small(item)}</small>
        <button
          type="button"
          aria-label={t('findBill.items.leave')}
          title={t('findBill.items.leaveKey')}
          // The keys stay where they are until the items are back.
          onMouseDown={(e) => e.preventDefault()}
          onClick={onLeave}
          className="grid size-[22px] flex-none cursor-pointer place-items-center rounded-full text-focus hover:bg-focus hover:text-primary-foreground focus-visible:outline-2 focus-visible:outline-field"
        >
          <X aria-hidden className="size-[13px]" strokeWidth={2.5} />
        </button>
      </div>
    </div>
  );
}
