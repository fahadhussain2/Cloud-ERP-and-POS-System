import { cn, type MoneyFormat } from '@erp/ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { Key } from '../counter/Key';
import { FullButton, tableClass } from '../popup/FullPopup';
import type { BillRef, BillView } from './bill-view';
import { BillSheet } from './BillSheet';

// The parts of a pop-up that shows a bill as an invoice (POS spec §21), for Find bill and the cash desk's View bill.

/** To the previous and the next bill, at the end of the pop-up's first row. */
export function BillSteps({
  previous,
  next,
  onStep,
}: {
  /** There is one. */
  previous: boolean;
  next: boolean;
  onStep: (by: -1 | 1) => void;
}) {
  const { t } = useTranslation();
  return (
    <span className="ms-auto flex gap-2">
      <FullButton
        aria-label={t('findBill.previous')}
        title={t('findBill.previous')}
        aria-keyshortcuts="ArrowLeft"
        className="h-10 px-3"
        off={!previous}
        onClick={() => onStep(-1)}
      >
        <ChevronLeft aria-hidden className="size-[18px] rtl:rotate-180" />
        <Key aria-hidden>←</Key>
      </FullButton>
      <FullButton
        aria-label={t('findBill.next')}
        title={t('findBill.next')}
        aria-keyshortcuts="ArrowRight"
        className="h-10 px-3"
        off={!next}
        onClick={() => onStep(1)}
      >
        <Key aria-hidden>→</Key>
        <ChevronRight aria-hidden className="size-[18px] rtl:rotate-180" />
      </FullButton>
    </span>
  );
}

/** *Print copy*, `P`. */
export const CopyButton = (props: { main?: boolean; off: boolean; onClick: () => void }) => {
  const { t } = useTranslation();
  return (
    <FullButton keys="P" aria-keyshortcuts="P" {...props}>
      {t('findBill.print')}
    </FullButton>
  );
};

/** The open bill, scrolling in its box. */
export function BillPage<Row extends BillRef>({
  view: { opened, page },
  money,
  timeZone,
  syncedAt,
  keys,
}: {
  view: BillView<Row>;
  money: MoneyFormat;
  timeZone: string;
  /** The last sync: the balance is as of then. */
  syncedAt: string | null;
  /** The pop-up's keys, for assistive technology. */
  keys: string;
}) {
  if (opened === null) return null;
  return (
    <div
      ref={page}
      tabIndex={-1}
      aria-keyshortcuts={keys}
      className={cn(tableClass, 'block overflow-auto px-7 py-5 outline-none')}
    >
      <BillSheet
        sheet={opened.sheet}
        desk={opened.desk}
        money={money}
        timeZone={timeZone}
        syncedAt={syncedAt}
      />
    </div>
  );
}

/** What a bill's pop-up says in its bar: that it reads, what became of a copy, or `other`. */
export function BillSays<Row extends BillRef>({
  view: { busy, copied },
  other = null,
  children = null,
}: {
  view: BillView<Row>;
  /** Why something can't be done. */
  other?: string | null;
  /** While there is nothing to say. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  if (!busy && copied === null && other === null) return children;
  const bad = copied === null ? other !== null : copied.outcome !== 'printed';
  return (
    <span role="status" className={cn('font-medium', !busy && (bad ? 'text-bad' : 'text-ok'))}>
      {busy
        ? t('findBill.reading')
        : copied === null
          ? other
          : copied.outcome === 'printed'
            ? t('findBill.printed', { number: copied.number })
            : t('findBill.needsConnection')}
    </span>
  );
}
