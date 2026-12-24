import {
  add,
  hasListPrice,
  labourOf,
  labourTotal,
  negate,
  sub,
  sum,
  type Approval,
  type BillAmounts,
  type BillLabourLine,
  type BillLine,
  type PendingApproval,
  type SaleTotal,
} from '@erp/domain';
import { Badge, cn, formatMoney, OptionList, Panel, type MoneyFormat } from '@erp/ui';
import type { KeyboardEvent, ReactNode, Ref } from 'react';
import { useTranslation } from 'react-i18next';

import { formatQty } from '../bill/bill-state';
import type { OpenBill } from '../bill/open-bill';
import { EmptyBill, PrintedBillPanel } from '../counter/EmptyBill';
import { keepKeys } from '../counter/keep-keys';
import { Key } from '../counter/Key';
import type { PrintedBill } from '../counter/printed-bill';
import { maskPhone } from '../search/customer-search';

// The bill on the counter screen (POS spec §10, prototype layout): what the bill is priced at, the lines with their
// list price, floor and chips, and the totals pinned at the bottom with the payment pad under them (POS spec §12).

const chip = 'border-transparent font-semibold';

/** A row of the bill: an item, or Labour Charges (W2-39). */
type Row = { kind: 'item'; line: BillLine } | { kind: 'labour'; line: BillLabourLine };

export function BillPanel({
  openBill,
  amounts,
  total,
  pending,
  pendingLabour = [],
  tierName,
  customerText,
  walkinPhone,
  reissueOf = null,
  selected,
  active,
  printed,
  money,
  nameOf,
  actions,
  pad,
  panelRef,
  onCustomer,
  onSelect,
  onKeyDown,
}: {
  openBill: OpenBill | null;
  amounts: BillAmounts | null;
  /** The total rounded to the tenant's increment (POS-15); null until the checkout settings have loaded. */
  total: SaleTotal | null;
  pending: readonly PendingApproval[];
  /** Labour Charges waiting for an approval under a limit lowered since they went on (W2-39), by id. */
  pendingLabour?: readonly string[];
  tierName: string;
  /** The customer and their credit (POS spec §15); null for a walk-in. */
  customerText: string | null;
  /** A walk-in's phone, shown by its last four digits. */
  walkinPhone: string | null;
  /** The voided bill this one reissues (POS spec §18), or null. */
  reissueOf?: string | null;
  /** The selected line, when the lines have the keyboard. */
  selected: number;
  active: boolean;
  /** The bill just printed, shown while this one is empty (W2-59). */
  printed: PrintedBill | null;
  money: MoneyFormat;
  /** A person's name, for "Approved by". */
  nameOf: (userId: string) => string;
  /** The small buttons under the lines (W2-59). */
  actions: ReactNode;
  /** The payment pad, under the total. */
  pad: ReactNode;
  panelRef: Ref<HTMLElement>;
  onCustomer: () => void;
  onSelect: (index: number) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}) {
  const { t } = useTranslation();
  const m = (minor: number) => formatMoney(minor, money);
  const approvedBy = (a: Pick<Approval<unknown>, 'approvedBy'> & { reason: string }) =>
    t('bill.approved', { name: nameOf(a.approvedBy), reason: t(`override.reason.${a.reason}`) });
  const lines = openBill?.bill.lines ?? [];
  /** Items, then Labour Charges (W2-39): one list, one selection. */
  const labour = openBill ? labourOf(openBill.bill) : [];
  const rows: Row[] = [
    ...lines.map((line): Row => ({ kind: 'item', line })),
    ...labour.map((line): Row => ({ kind: 'labour', line })),
  ];
  const fitterName = (id: string) => openBill?.fitters?.[id]?.name ?? t('labour.unknownFitter');
  const labourRefunds = sum((openBill?.bill.returns?.labour ?? []).map((l) => l.amount));
  /** What comes back on this bill (W1-13, POS spec §19): shown first, in orange; changed only by clearing the bill. */
  const returns = openBill?.bill.returns ?? null;
  const refunds = sum((returns?.lines ?? []).map((l) => l.refund));
  const hasAny = rows.length > 0 || returns !== null;
  const lineNeeds = new Set(pending.flatMap((p) => (p.target === 'bill' ? [] : [p.target.lineId])));
  const billNeeds = pending.some((p) => p.target === 'bill');
  const billApproval = openBill?.bill.billApproval ?? null;

  return (
    <Panel
      ref={panelRef}
      tabIndex={-1}
      aria-label={t('bill.title')}
      onKeyDown={onKeyDown}
      className={cn(
        'flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[14px] outline-none',
        active && 'border-focus shadow-[0_0_0_1px_var(--focus)]',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
        <h2 className="m-0 font-display text-[15px] font-semibold tracking-[.06em] text-muted-foreground uppercase">
          {t('bill.title')}
        </h2>
        <span className="text-sm">
          {reissueOf && (
            <Badge variant="outline" className="me-2">
              {t('bill.reissueOf', { number: reissueOf })}
            </Badge>
          )}
          {customerText ??
            (walkinPhone ? t('bill.walkInPhone', { phone: maskPhone(walkinPhone) }) : t('bill.walkIn'))}{' '}
          · <span className="font-semibold">{t('bill.tierPrices', { tier: tierName })}</span>
          <button
            type="button"
            aria-label={t('bill.changeCustomerHelp')}
            title={t('bill.changeCustomerHelp')}
            aria-keyshortcuts="F4"
            {...keepKeys}
            onClick={onCustomer}
            className="ms-2.5 inline-flex h-8 cursor-pointer items-center gap-2 rounded-[10px] border border-line bg-surface px-3 font-medium hover:border-muted-foreground"
          >
            {t('bill.changeCustomer')} <Key>F4</Key>
          </button>
        </span>
      </div>
      {openBill === null ? (
        <p className="m-0 px-3.5 py-4 text-muted-foreground">{t('bill.loading')}</p>
      ) : !hasAny ? (
        <div className="flex min-h-0 flex-1 border-t border-line">
          {printed ? <PrintedBillPanel printed={printed} money={money} /> : <EmptyBill />}
        </div>
      ) : (
        <>
          {returns !== null && (
            <section
              aria-label={t('bill.returnedTitle')}
              className="mx-3.5 mb-1.5 rounded-lg border border-warn bg-warn-soft px-2 py-1.5"
            >
              <p className="m-0 text-xs font-semibold text-warn" data-testid="return-source">
                {returns.source.kind === 'bill'
                  ? t('bill.returnedFrom', { number: returns.source.number })
                  : t('bill.returnedNoReceipt')}
              </p>
              {returns.lines.map((l) => (
                <div
                  key={l.id}
                  className="grid grid-cols-[minmax(0,1fr)_52px_96px] items-center gap-2 py-1 text-sm"
                  data-testid="returned-line"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium wrap-anywhere">
                      {openBill.items[l.itemId]?.name ?? l.itemId}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {t(`return.reason.${l.reason}`)} · {t(`return.condition.${l.condition}`)}
                    </span>
                  </span>
                  <span className="text-end tabular-nums">×{formatQty(l.qty, money.locale)}</span>
                  <span className="text-end font-semibold text-warn tabular-nums">{m(negate(l.refund))}</span>
                </div>
              ))}
              {(returns.labour ?? []).map((l) => (
                <div
                  key={`labour-${l.originalLineNo}`}
                  className="grid grid-cols-[minmax(0,1fr)_96px] items-center gap-2 py-1 text-sm"
                  data-testid="returned-labour"
                >
                  <span className="font-medium wrap-anywhere">
                    {t('labour.line', { fitter: fitterName(l.fitterId) })}
                  </span>
                  <span className="text-end font-semibold text-warn tabular-nums">{m(negate(l.amount))}</span>
                </div>
              ))}
            </section>
          )}
          <div className="grid h-8 flex-none grid-cols-[22px_minmax(0,1fr)_52px_86px_96px] items-center gap-2 border-y border-line bg-head px-5 text-[11.5px] font-semibold tracking-[.06em] text-head-ink uppercase">
            <span>{t('bill.head.no')}</span>
            <span>{t('bill.head.item')}</span>
            <span className="text-end">{t('bill.head.qty')}</span>
            <span className="text-end">{t('bill.head.price')}</span>
            <span className="text-end">{t('bill.head.amount')}</span>
          </div>
          <OptionList
            id="bill-lines"
            label={t('keys.lines')}
            items={rows}
            selected={active ? selected : -1}
            itemKey={(r) => r.line.id}
            onSelect={onSelect}
            className="flex-1 px-1.5 pb-2"
          >
            {(r) => {
              if (r.kind === 'labour') {
                const c = r.line;
                return (
                  <div
                    className="grid grid-cols-[22px_minmax(0,1fr)_96px] items-center gap-2 px-2 py-[7px]"
                    data-testid="labour-line"
                  >
                    <span className="text-muted-foreground tabular-nums">{rows.indexOf(r) + 1}</span>
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium">{t('labour.lineName')}</span>
                      <Badge
                        variant="outline"
                        className={cn(chip, 'border-line bg-surface-2 text-foreground')}
                      >
                        {fitterName(c.fitterId)}
                      </Badge>
                      {pendingLabour.includes(c.id) ? (
                        <Badge variant="outline" className={cn(chip, 'bg-bad-soft text-bad')}>
                          {t('bill.needsApproval')}
                        </Badge>
                      ) : (
                        c.approval && (
                          <Badge variant="outline" className={cn(chip, 'bg-primary-soft text-primary')}>
                            {approvedBy(c.approval)}
                          </Badge>
                        )
                      )}
                    </span>
                    <span className="text-end font-semibold tabular-nums">{m(c.amount)}</span>
                  </div>
                );
              }
              const l = r.line;
              const i = lines.indexOf(l);
              const a = amounts!.lines[i]!;
              const item = openBill.items[l.itemId];
              const below = a.amount < a.listAmount;
              const above = hasListPrice(l.list) && a.amount > a.listAmount;
              return (
                <div className="grid grid-cols-[22px_minmax(0,1fr)_52px_86px_96px] items-center gap-2 px-2 py-[7px]">
                  <span className="text-muted-foreground tabular-nums">{i + 1}</span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-medium wrap-anywhere">{item?.name ?? l.itemId}</span>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <span className="font-mono">{item?.code}</span>
                      <span>
                        {hasListPrice(l.list) ? t('bill.list', { price: m(l.list) }) : t('bill.noList')}
                      </span>
                      <span>
                        {l.floor !== null ? t('bill.floor', { price: m(l.floor) }) : t('bill.noFloor')}
                      </span>
                      {lineNeeds.has(l.id) ? (
                        <Badge variant="outline" className={cn(chip, 'bg-bad-soft text-bad')}>
                          {t('bill.needsApproval')}
                        </Badge>
                      ) : l.approval ? (
                        <Badge variant="outline" className={cn(chip, 'bg-primary-soft text-primary')}>
                          {approvedBy(l.approval)}
                        </Badge>
                      ) : below ? (
                        <Badge
                          variant="outline"
                          className={cn(chip, 'border-line bg-surface-2 text-muted-foreground')}
                        >
                          {t('bill.bargained', { amount: m(sub(a.listAmount, a.amount)) })}
                        </Badge>
                      ) : above ? (
                        <Badge variant="outline" className={cn(chip, 'bg-warn-soft text-warn')}>
                          {t('bill.aboveList')}
                        </Badge>
                      ) : null}
                    </span>
                  </span>
                  <span className="text-end tabular-nums">×{formatQty(l.qty, money.locale)}</span>
                  <span className="text-end tabular-nums">{m(l.unitPrice)}</span>
                  <span className="text-end font-semibold tabular-nums">{m(a.amount)}</span>
                </div>
              );
            }}
          </OptionList>
        </>
      )}
      {openBill !== null && actions}
      {amounts && hasAny && (
        <div className="flex flex-col gap-1 border-t border-line px-3.5 pt-2.5 pb-3">
          <div className="flex justify-between gap-3 text-muted-foreground tabular-nums">
            <span>{t('bill.lines', { count: rows.length })}</span>
            <span>
              {/* Items and Labour Charges (W2-39): the discounts below never reduce the charges. */}
              {t('bill.subtotal')} {m(add(amounts.subtotal, labourTotal(openBill!.bill)))}
            </span>
          </div>
          {amounts.lineDiscountTotal !== 0 && (
            <div className="flex justify-between gap-3 text-muted-foreground tabular-nums">
              {/* Bargained lines take money off; lines above list add it (the sign comes with the amount). */}
              <span>{t(amounts.lineDiscountTotal > 0 ? 'bill.lineDiscounts' : 'bill.aboveListTotal')}</span>
              <span>{m(negate(amounts.lineDiscountTotal))}</span>
            </div>
          )}
          {amounts.billDiscount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-muted-foreground tabular-nums">
              <span className="flex flex-wrap items-center gap-2">
                {t('bill.billDiscount')}
                {billNeeds ? (
                  <Badge variant="outline" className={cn(chip, 'bg-bad-soft text-bad')}>
                    {t('bill.billNeedsApproval')}
                  </Badge>
                ) : (
                  billApproval && (
                    <Badge variant="outline" className={cn(chip, 'bg-primary-soft text-primary')}>
                      {t('bill.billApproved', {
                        name: nameOf(billApproval.approvedBy),
                        reason: t(`override.reason.${billApproval.reason}`),
                      })}
                    </Badge>
                  )
                )}
              </span>
              <span>{m(negate(amounts.billDiscount))}</span>
            </div>
          )}
          {returns !== null && (
            <div className="flex justify-between gap-3 text-warn tabular-nums">
              <span>{t('bill.returned')}</span>
              <span data-testid="bill-returned">{m(negate(add(refunds, labourRefunds)))}</span>
            </div>
          )}
          {total !== null && total.rounding !== 0 && (
            <div className="flex justify-between gap-3 text-muted-foreground tabular-nums">
              <span>{t('bill.rounding')}</span>
              <span data-testid="bill-rounding">{m(total.rounding)}</span>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-display text-lg font-semibold tracking-[.05em] uppercase">
              {t('bill.total')}
            </span>
            <span
              className={cn(
                'font-display text-[40px] leading-none font-bold tabular-nums',
                (total?.total ?? 0) < 0 && 'text-warn',
              )}
              data-testid="bill-total"
            >
              {m(total?.total ?? amounts.total)}
            </span>
          </div>
        </div>
      )}
      <div className="border-t border-line px-3.5 pb-3">{pad}</div>
    </Panel>
  );
}
