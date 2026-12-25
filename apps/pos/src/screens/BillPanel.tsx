import {
  labourOf,
  negate,
  type BillAmounts,
  type BillReturn,
  type PendingApproval,
  type SaleTotal,
} from '@erp/domain';
import { Badge, cn, formatMoney, Panel, type MoneyFormat } from '@erp/ui';
import type { ComponentProps, KeyboardEvent, ReactNode, Ref } from 'react';
import { useTranslation } from 'react-i18next';

import { formatQty } from '../bill/bill-state';
import type { OpenBill } from '../bill/open-bill';
import { BillLines } from '../counter/BillLines';
import { BillTotals } from '../counter/BillTotals';
import { CustomerStrip } from '../counter/CustomerStrip';
import { EmptyBill, PrintedBillPanel } from '../counter/EmptyBill';
import type { PrintedBill } from '../counter/printed-bill';

// The bill on the counter screen (POS spec §10, W2-59): who it is for, its lines, the small buttons, the totals and the
// payment. Only the lines scroll; everything else keeps its place.

type Lines = ComponentProps<typeof BillLines>;

export function BillPanel({
  openBill,
  amounts,
  total,
  pending,
  pendingLabour = [],
  customer,
  reissueOf = null,
  selected,
  active,
  printed,
  money,
  nameOf,
  actions,
  pad,
  panelRef,
  onNeedsApproval,
  onKeyDown,
  ...lines
}: {
  openBill: OpenBill | null;
  amounts: BillAmounts | null;
  /** The total rounded to the tenant's increment (POS-15); null until the checkout settings have loaded. */
  total: SaleTotal | null;
  pending: readonly PendingApproval[];
  /** Labour Charges waiting for an approval under a limit lowered since they went on (W2-39), by id. */
  pendingLabour?: readonly string[];
  /** Who the bill is for. */
  customer: ComponentProps<typeof CustomerStrip>;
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
  /** The payment block, under the total. */
  pad: ReactNode;
  panelRef: Ref<HTMLElement>;
  /** *Needs approval* pressed, on a line or on the bill discount. */
  onNeedsApproval: (target: PendingApproval['target']) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
} & Pick<Lines, 'lit' | 'boxes' | 'onSelect' | 'onBox' | 'onStep' | 'onDelete'>) {
  const { t } = useTranslation();
  const rows = openBill ? openBill.bill.lines.length + labourOf(openBill.bill).length : 0;
  const returns = openBill?.bill.returns ?? null;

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
      <CustomerStrip {...customer} />
      {/* The head sticks to the top while the lines scroll under it, and a line brought into view stops below it. */}
      <div className="flex min-h-0 flex-1 scroll-pt-8 flex-col overflow-auto">
        {reissueOf && (
          <p className="m-0 px-3.5 py-1.5">
            <Badge variant="outline">{t('bill.reissueOf', { number: reissueOf })}</Badge>
          </p>
        )}
        {openBill !== null && returns !== null && (
          <Returned returns={returns} openBill={openBill} money={money} />
        )}
        <BillLines
          openBill={openBill}
          amounts={amounts}
          needsApproval={new Set(pending.flatMap((p) => (p.target === 'bill' ? [] : [p.target.lineId])))}
          pendingLabour={pendingLabour}
          selected={active ? selected : -1}
          money={money}
          nameOf={nameOf}
          onNeedsApproval={(lineId) => onNeedsApproval({ lineId })}
          {...lines}
        />
        {openBill === null ? (
          <p className="m-0 px-3.5 py-4 text-muted-foreground">{t('bill.loading')}</p>
        ) : (
          rows === 0 &&
          returns === null &&
          (printed ? <PrintedBillPanel printed={printed} money={money} /> : <EmptyBill />)
        )}
      </div>
      {actions}
      <BillTotals
        bill={openBill?.bill ?? null}
        amounts={amounts}
        rows={rows}
        total={total}
        billNeedsApproval={pending.some((p) => p.target === 'bill')}
        nameOf={nameOf}
        money={money}
        onNeedsApproval={() => onNeedsApproval('bill')}
      />
      {pad}
    </Panel>
  );
}

/** What comes back on this bill (W1-13, POS spec §19): first, in orange; changed only by clearing the bill. */
function Returned({
  returns,
  openBill,
  money,
}: {
  returns: BillReturn;
  openBill: OpenBill;
  money: MoneyFormat;
}) {
  const { t } = useTranslation();
  const m = (minor: number) => formatMoney(minor, money);
  const fitterName = (id: string) => openBill.fitters?.[id]?.name ?? t('labour.unknownFitter');
  return (
    <section
      aria-label={t('bill.returnedTitle')}
      className="mx-3.5 my-1.5 rounded-lg border border-warn bg-warn-soft px-2 py-1.5"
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
            <span className="font-medium wrap-anywhere">{openBill.items[l.itemId]?.name ?? l.itemId}</span>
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
  );
}
