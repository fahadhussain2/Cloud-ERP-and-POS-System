import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import { CircleCheck, Clipboard } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { PrintedBill, Text } from './printed-bill';

const middle = 'flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto p-3 text-center';

/** Nothing on the bill yet (W2-59): how to start one. */
export function EmptyBill() {
  const { t } = useTranslation();
  return (
    <div className={cn(middle, 'gap-0.5 text-muted-foreground')}>
      <Clipboard className="mb-2.5 size-12 flex-none text-faint" strokeWidth={1.5} aria-hidden />
      <strong className="text-base font-semibold text-key-ink">{t('bill.empty')}</strong>
      <span>{t('bill.emptyHelp')}</span>
    </div>
  );
}

/** The bill just printed, large in the empty bill until the next one starts (W2-59): what to bring, what to give back. */
export function PrintedBillPanel({ printed, money }: { printed: PrintedBill; money: MoneyFormat }) {
  const { t } = useTranslation();
  const text = (x: Text) => t(x.key, x.values ?? {});
  return (
    <div role="status" data-testid="printed-bill" className={middle}>
      <CircleCheck className="size-12 flex-none text-ok" strokeWidth={1.6} aria-hidden />
      <strong className="mt-2 text-[17px] font-semibold" data-testid="printed-title">
        {text(printed.title)}
      </strong>
      <div className="mt-4 flex divide-x divide-line rounded-[14px] border border-line bg-head rtl:divide-x-reverse">
        {printed.figures.map((f) => (
          <span
            key={f.label.key}
            data-testid="printed-figure"
            className="flex min-w-[190px] flex-col px-6 pt-2.5 pb-3"
          >
            <span className="text-[13px] text-muted-foreground">{text(f.label)}</span>
            <span
              className={cn(
                'font-display text-[28px] leading-[1.15] font-bold tabular-nums',
                f.back && 'text-back',
              )}
            >
              {f.amount === null ? t('printed.nothing') : formatMoney(f.amount, money)}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
