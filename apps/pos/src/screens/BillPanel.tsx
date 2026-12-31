import { labourOf, type BillAmounts, type PendingApproval, type SaleTotal } from '@erp/domain';
import { cn, Panel, type MoneyFormat } from '@erp/ui';
import type { ComponentProps, KeyboardEvent, ReactNode, Ref } from 'react';
import { useTranslation } from 'react-i18next';

import type { OpenBill } from '../bill/open-bill';
import { BillLines } from '../counter/BillLines';
import { BillTotals } from '../counter/BillTotals';
import { CustomerStrip } from '../counter/CustomerStrip';
import { EmptyBill, PrintedBillPanel } from '../counter/EmptyBill';
import { NoteBox } from '../counter/NoteBox';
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
  note,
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
  /** The note printed on it (W2-75). */
  note: ComponentProps<typeof NoteBox>;
  /** The small buttons under the lines (W2-59). */
  actions: ReactNode;
  /** The payment block, under the total. */
  pad: ReactNode;
  panelRef: Ref<HTMLElement>;
  /** *Needs approval* pressed, on a line or on the bill discount. */
  onNeedsApproval: (target: PendingApproval['target']) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
} & Pick<Lines, 'lit' | 'boxes' | 'onSelect' | 'onBox' | 'onStep' | 'onDelete' | 'onChangeReturn'>) {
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
        <BillLines
          openBill={openBill}
          amounts={amounts}
          reissueOf={reissueOf}
          needsApproval={new Set(pending.flatMap((p) => (p.target === 'bill' ? [] : [p.target.lineId])))}
          pendingLabour={pendingLabour}
          selected={active ? selected : null}
          money={money}
          nameOf={nameOf}
          onNeedsApproval={(lineId) => onNeedsApproval({ lineId })}
          {...lines}
        />
        {openBill === null ? (
          <p className="m-0 px-3.5 py-4 text-muted-foreground">{t('bill.loading')}</p>
        ) : (
          rows === 0 &&
          (returns !== null ? (
            <p className="m-0 px-3.5 py-4 text-center text-muted-foreground">{t('bill.exchangeHint')}</p>
          ) : printed ? (
            <PrintedBillPanel printed={printed} money={money} />
          ) : (
            <EmptyBill />
          ))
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
        note={<NoteBox {...note} />}
        onNeedsApproval={() => onNeedsApproval('bill')}
      />
      {pad}
    </Panel>
  );
}
