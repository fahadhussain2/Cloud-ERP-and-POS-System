import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { formatQty } from '../bill/bill-state';
import type { FindBillRow } from '../db/find-bill';
import { maskPhone } from '../search/customer-search';

/** Find bill's columns; the tags' at the end has no heading to read (owner, 1 Jan). */
export const BILL_GRID = 'gap-[22px] grid-cols-[137px_176px_minmax(0,1fr)_66px_112px_106px_101px]';
/** With an item chosen (W2-77, D-186): how many of it and its price, in place of how many items. */
export const ITEM_BILL_GRID = 'gap-[22px] grid-cols-[137px_176px_minmax(0,1fr)_56px_94px_112px_106px_101px]';

/** One tag a bill, the first that is true. At the cash desk, that the cash is still to move says more than a return. */
function tagOf(r: FindBillRow, waiting: boolean) {
  if (r.status === 'voided') return { key: 'voided', tone: 'bg-bad-soft text-bad' } as const;
  const warn = 'bg-warn-soft text-warn';
  if (waiting) return { key: 'waiting', tone: warn } as const;
  if (r.status === 'returned') return { key: 'returned', tone: warn } as const;
  if (r.status === 'part_returned') return { key: 'partReturned', tone: warn } as const;
  return r.replaces === null ? null : ({ key: 'corrected', tone: 'bg-key-strong text-key-ink' } as const);
}

/**
 * One bill of Find bill's list, on one line (W2-76, D-185, the owner's mockup of 1 Jan). Drawn again only when it changes:
 * a month's list is long, and every ↑ ↓ draws the list anew.
 */
export const FoundBill = memo(function FoundBill({
  bill: r,
  when,
  paidBy,
  mine,
  waiting,
  money,
}: {
  bill: FindBillRow;
  /** When it was sold, as the shop writes it. */
  when: string;
  paidBy: string;
  /** Made at this counter. */
  mine: boolean;
  /** Its cash is still to move; only the cash desk knows. */
  waiting: boolean;
  money: MoneyFormat;
}) {
  const { t } = useTranslation();
  const voided = r.status === 'voided';
  const phone = r.customer?.phone ?? r.walkinPhone;
  const who = r.customer?.name ?? t('findBill.walkIn');
  const more = [r.customer?.code, phone && maskPhone(phone)].filter(Boolean).join(' · ');
  const tag = tagOf(r, waiting);
  const prices = r.item?.prices.map((p) => formatMoney(p, money)) ?? [];
  return (
    <div
      className={cn(
        'grid h-9 items-center border-b border-hair px-4 text-[14.5px] whitespace-nowrap',
        r.item === undefined ? BILL_GRID : ITEM_BILL_GRID,
        voided && 'text-muted-foreground',
      )}
    >
      <span className="relative min-w-0">
        {mine && (
          // In the margin, so every number starts at the same place.
          <i
            title={t('findBill.mine')}
            className="absolute inset-y-0 -start-[13px] grid w-[11px] place-items-center"
          >
            <i aria-hidden className="size-[7px] rounded-full bg-ok" />
            <span className="sr-only">{t('findBill.mine')}</span>
          </i>
        )}
        <strong className="font-mono text-[13.5px] font-semibold">{r.number}</strong>
      </span>
      <span data-slot="time">{when}</span>
      <span className="flex min-w-0 items-baseline gap-2.5">
        <strong title={who} className="min-w-0 truncate font-semibold">
          {who}
        </strong>
        {more && <small className="flex-none text-[12.5px] text-muted-foreground">{more}</small>}
      </span>
      {r.item === undefined ? (
        <span className="text-end tabular-nums">{r.lines}</span>
      ) : (
        <>
          <b className="text-end font-semibold tabular-nums">{formatQty(r.item.qty, money.locale)}</b>
          <span title={prices.length > 1 ? prices.join(' · ') : undefined} className="text-end tabular-nums">
            {prices.length > 1 ? t('findBill.mixed') : prices[0]}
          </span>
        </>
      )}
      <span title={paidBy} className="truncate">
        {paidBy}
      </span>
      <b className={cn('text-end font-semibold tabular-nums', voided && 'line-through')}>
        {formatMoney(r.total, money)}
      </b>
      <span>
        <span
          data-testid="status"
          title={tag?.key === 'corrected' ? t('findBill.replaces', { number: r.replaces }) : undefined}
          className={cn(
            'rounded-full text-xs leading-[18px] font-semibold',
            tag && 'inline-block px-2',
            tag?.tone,
          )}
        >
          {tag && t(`findBill.status.${tag.key}`)}
        </span>
      </span>
    </div>
  );
});
