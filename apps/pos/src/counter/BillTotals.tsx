import {
  add,
  labourRefundTotal,
  labourTotal,
  money as toMoney,
  negate,
  returnTotal,
  type Bill,
  type BillAmounts,
  type SaleTotal,
} from '@erp/domain';
import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { NeedsApproval, Tag } from './Tag';

const NONE = toMoney(0);

/**
 * The totals under the lines (W2-59 part B, D-169, POS spec §10): always there and always as high, so the payment under
 * them never moves; on an empty bill they are Rs 0. A bill with a return shows only what applies, and what comes back.
 * The note stands beside them, as high as they are, so it takes nothing from the lines (W2-75, D-184).
 */
export function BillTotals({
  bill,
  amounts,
  rows,
  total,
  billNeedsApproval,
  nameOf,
  money,
  note,
  onNeedsApproval,
}: {
  /** Null until it has loaded. */
  bill: Bill | null;
  amounts: BillAmounts | null;
  /** Items and Labour Charges. */
  rows: number;
  /** Rounded to the tenant's increment (POS-15); null until the checkout settings have loaded. */
  total: SaleTotal | null;
  /** The bill discount waits for an approval. */
  billNeedsApproval: boolean;
  nameOf: (userId: string) => string;
  money: MoneyFormat;
  /** The bill's note. */
  note: ReactNode;
  onNeedsApproval: () => void;
}) {
  const { t } = useTranslation();
  const m = (minor: number) => formatMoney(minor, money);
  const returns = bill?.returns ?? null;
  const approval = bill?.billApproval ?? null;
  const lineOff = amounts?.lineDiscountTotal ?? NONE;
  const billOff = amounts?.billDiscount ?? NONE;
  const due = total?.total ?? amounts?.total ?? NONE;
  const row = (
    label: string,
    value: number,
    testId: string,
    more: { note?: ReactNode; tone?: string } = {},
  ) => (
    <div className="flex min-h-5 items-center gap-2.5 whitespace-nowrap text-muted-foreground tabular-nums">
      <span className="flex-none">{label}</span>
      {more.note}
      <span
        data-testid={testId}
        className={cn(
          'ms-auto flex-none font-medium text-foreground',
          more.tone && 'font-semibold',
          more.tone,
        )}
      >
        {m(value)}
      </span>
    </div>
  );
  return (
    <div className="grid flex-none grid-cols-[minmax(200px,1fr)_minmax(330px,auto)] gap-[18px] border-t border-line px-3.5 pt-[9px] pb-[7px]">
      {note}
      <div className="flex min-w-0 flex-col gap-[5px]">
        {(returns === null || rows > 0) &&
          // Items and Labour Charges (W2-39): the discounts below never reduce the charges.
          row(
            t('bill.subtotal'),
            add(amounts?.subtotal ?? NONE, bill ? labourTotal(bill) : NONE),
            'bill-subtotal',
            { note: <span className="text-[12.5px]">{t('bill.lines', { count: rows })}</span> },
          )}
        {(returns === null || lineOff !== 0) &&
          // Prices below the normal one take money off; prices above it add it (the sign comes with the amount).
          row(
            t(lineOff < 0 ? 'bill.aboveListTotal' : 'bill.lineDiscounts'),
            negate(lineOff),
            'bill-line-discounts',
            lineOff > 0 ? { tone: 'text-ok' } : {},
          )}
        {(returns === null || billOff !== 0) &&
          row(t('bill.billDiscount'), negate(billOff), 'bill-discount', {
            ...(billOff > 0 ? { tone: 'text-ok' } : {}),
            note:
              billOff > 0 && billNeedsApproval ? (
                <NeedsApproval
                  text={t('bill.needsApproval')}
                  label={t('bill.billNeedsApproval')}
                  onClick={onNeedsApproval}
                />
              ) : (
                billOff > 0 &&
                approval && (
                  <Tag tone="approved">
                    {t('bill.approved', {
                      name: nameOf(approval.approvedBy),
                      reason: t(`override.reason.${approval.reason}`),
                    })}
                  </Tag>
                )
              ),
          })}
        {bill !== null &&
          returns !== null &&
          row(t('bill.returned'), negate(add(returnTotal(bill), labourRefundTotal(bill))), 'bill-returned', {
            tone: 'text-back',
          })}
        {total !== null && total.rounding !== 0 && row(t('bill.rounding'), total.rounding, 'bill-rounding')}
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-display text-lg font-semibold tracking-[.05em] uppercase">
            {t('bill.total')}
          </span>
          <span
            className={cn(
              'font-display text-[40px] leading-none font-bold tabular-nums',
              due < 0 && 'text-back',
            )}
            data-testid="bill-total"
          >
            {m(due)}
          </span>
        </div>
      </div>
    </div>
  );
}
