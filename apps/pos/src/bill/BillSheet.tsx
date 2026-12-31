import { qty } from '@erp/domain';
import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { initials } from '../counter/TopBar';
import { formatQty } from './bill-state';
import type { BillSheetModel, SheetLine } from './bill-sheet';

// Find bill's invoice (W2-49 plan part B, D-158, POS spec §21; the look of W2-59 part F, D-169): read only (rule 3). The
// shop, and SALE BILL, RETURN or EXCHANGE; who it is for with the whole phone and the balance (owner answer 2), a stamp
// when it was voided or something came back, the date and the salesman; the lines; what happened since and the totals.
// Its number stands in the pop-up's title. What the pulled summary can't say reads *When online*. Text through i18n
// keys, logical CSS (rule 10).

const STAMPS = { part_returned: 'partReturned', returned: 'returned', voided: 'voided' } as const;

/** One row of the totals. */
const Row = ({ label, value, good = false }: { label: ReactNode; value: ReactNode; good?: boolean }) => (
  <div className="flex items-baseline justify-between gap-4 py-[3px]">
    <dt className="min-w-0 wrap-anywhere">{label}</dt>
    <dd className={cn('m-0 flex-none font-medium tabular-nums', good && 'text-ok')}>{value}</dd>
  </div>
);

export function BillSheet({
  sheet,
  money,
  timeZone,
  syncedAt,
  desk = null,
}: {
  sheet: BillSheetModel;
  money: MoneyFormat;
  timeZone: string;
  /** The last sync: the balance is as of then. */
  syncedAt: string | null;
  /** At the cash desk (W2-66 part C): what became of the bill's cash, a line each. */
  desk?: string[] | null;
}) {
  const { t } = useTranslation();
  const m = (minor: number) => formatMoney(minor, money);
  const when = (iso: string) =>
    new Intl.DateTimeFormat(money.locale, { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );
  const day = (date: string) =>
    new Intl.DateTimeFormat(money.locale, { timeZone: 'UTC', dateStyle: 'medium' }).format(
      new Date(`${date}T00:00:00Z`),
    );
  const later = <span className="font-normal text-muted-foreground">{t('findBill.sheet.whenOnline')}</span>;
  const title = { sale: 'sale', return: 'return', exchange: 'exchange' }[sheet.kind];
  const stamp = sheet.status === 'finalized' ? null : STAMPS[sheet.status];
  // A bill with nothing off its prices has no Discount column (D-139).
  const discounts = sheet.discounts !== false;
  const customer = sheet.customer;
  const about = customer ? [customer.code, customer.phone].filter(Boolean).join(' · ') : sheet.walkinPhone;
  const small = 'text-[13px] text-muted-foreground';
  const cell = 'h-[52px] border-t border-hair px-[7px] py-1.5 first:ps-4 last:pe-4';
  const num = cn(cell, 'text-end whitespace-nowrap tabular-nums');
  const head = 'h-[34px] px-[7px] text-start font-semibold first:ps-4 last:pe-4';

  const under = (l: SheetLine) => (
    <>
      {(l.oem || l.rack) && (
        <span className={cn('me-1.5', small)}>
          {[
            l.oem && t('findBill.sheet.oem', { oem: l.oem }),
            l.rack && t('findBill.sheet.rack', { rack: l.rack }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      )}
      {l.returned && (
        <span className="text-[13px] font-medium text-back">
          {l.returned.reason && l.returned.condition
            ? t('findBill.sheet.returnedLine', {
                reason: t(`return.reason.${l.returned.reason}`),
                condition: t(`return.condition.${l.returned.condition}`),
              })
            : t('findBill.sheet.returnedShort')}
        </span>
      )}
      {l.since.map((s) => (
        <span
          key={`${s.number}-${s.qty}`}
          className="block text-[13px] font-medium text-back"
          data-testid="since"
        >
          {t('findBill.sheet.returnedSince', {
            qty: formatQty(qty(s.qty), money.locale),
            number: s.number,
            date: day(s.date),
          })}
        </span>
      ))}
    </>
  );

  return (
    <article className="text-[14.5px]" data-testid="bill-sheet" aria-label={sheet.number}>
      {sheet.source === 'summary' && (
        <p role="status" className="m-0 mb-4 rounded-xl bg-warn-soft px-4 py-2.5 font-medium text-warn">
          {t('findBill.sheet.offline')}
        </p>
      )}
      <header className="flex items-center gap-3 border-b border-line pb-3.5">
        <span
          aria-hidden
          className="grid size-10 flex-none place-items-center rounded-[10px] bg-primary font-bold text-primary-foreground"
        >
          {initials(sheet.head.shopName)}
        </span>
        <div className="min-w-0">
          <h3 className="m-0 truncate text-[17px] font-semibold">{sheet.head.shopName}</h3>
          <p className={cn('m-0', small)}>{sheet.head.headerLines.join(' · ')}</p>
        </div>
        <p className="m-0 ms-auto flex-none font-display text-2xl leading-none font-semibold tracking-[.08em]">
          {t(`findBill.sheet.${title}`)}
        </p>
      </header>

      <section className="flex min-h-[104px] items-center justify-between gap-6 py-3">
        <div className="min-w-0">
          <p className={cn('m-0', small)}>{t('findBill.sheet.billTo')}</p>
          <p className="m-0 text-base font-semibold">{customer ? customer.name : t('findBill.walkIn')}</p>
          {about && <p className={cn('m-0', small)}>{about}</p>}
          {customer && customer.balance !== null && (
            <p className={cn('m-0', small)} data-testid="balance">
              {syncedAt === null
                ? t('findBill.sheet.balance', { amount: m(customer.balance) })
                : t('findBill.sheet.balanceAsOf', { amount: m(customer.balance), at: when(syncedAt) })}
            </p>
          )}
          {sheet.returnOf && (
            <p className="m-0 text-[13px] font-medium text-back">
              {sheet.returnOf.date === null
                ? t('findBill.sheet.returnOf', { number: sheet.returnOf.number })
                : t('findBill.sheet.returnOfOn', {
                    number: sheet.returnOf.number,
                    date: day(sheet.returnOf.date),
                  })}
            </p>
          )}
        </div>
        {stamp && (
          <p
            data-testid="stamp"
            className={cn(
              'm-0 flex-none -rotate-5 rounded-lg border-[3px] px-3.5 py-1 text-center text-[17px] font-bold tracking-[.1em]',
              sheet.status === 'voided' ? 'border-bad text-bad' : 'border-warn text-warn',
            )}
          >
            {t(`findBill.sheet.stamp.${stamp}`)}
            {sheet.void?.number && (
              <span className="block text-[13px] font-medium tracking-normal">{sheet.void.number}</span>
            )}
          </p>
        )}
        <dl className="m-0 grid flex-none grid-cols-[auto_auto] items-baseline gap-x-[18px] gap-y-1">
          <dt className={small}>{t('findBill.sheet.date')}</dt>
          <dd data-slot="time" className="m-0 text-end font-medium">
            {when(sheet.createdAt)}
          </dd>
          <dt className={small}>{t('findBill.sheet.salesman')}</dt>
          <dd className="m-0 text-end font-medium">{sheet.salesman ?? later}</dd>
        </dl>
      </section>

      <div className="overflow-hidden rounded-xl border border-line">
        <table className="w-full table-fixed border-collapse">
          <colgroup>
            <col className="w-[50px]" />
            <col className="w-[110px]" />
            <col />
            <col className="w-[100px]" />
            <col className="w-[114px]" />
            {discounts && <col className="w-[114px]" />}
            <col className="w-[133px]" />
          </colgroup>
          <thead>
            <tr className="bg-head text-[11.5px] tracking-[.06em] text-head-ink uppercase">
              <th className={head}>{t('print.head.no')}</th>
              <th className={head}>{t('print.head.code')}</th>
              <th className={head}>{t('print.head.description')}</th>
              <th className={cn(head, 'text-end')}>{t('print.head.qty')}</th>
              <th className={cn(head, 'text-end')}>{t('print.head.rate')}</th>
              {discounts && <th className={cn(head, 'text-end')}>{t('findBill.sheet.discount')}</th>}
              <th className={cn(head, 'text-end')}>{t('print.head.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {sheet.lines.map((l) => (
              <tr key={`l${l.no}`} data-testid="sheet-line">
                <td className={cn(cell, 'text-muted-foreground')}>{l.no}</td>
                <td className={cn(cell, 'truncate font-mono text-[13.5px]')}>{l.code}</td>
                <td className={cell}>
                  <span className="block font-medium wrap-anywhere">{l.name}</span>
                  {under(l)}
                </td>
                <td className={num}>
                  {formatQty(qty(l.qty), money.locale)}
                  {l.unit && <small className={cn('ms-1', small)}>{l.unit}</small>}
                </td>
                <td className={num}>{m(l.rate)}</td>
                {discounts && <td className={num}>{l.disc === null ? '' : m(l.disc)}</td>}
                <td className={cn(num, 'font-semibold')}>{m(l.amount)}</td>
              </tr>
            ))}
            {sheet.labour.map((l) => (
              <tr key={`f${l.no}`} data-testid="sheet-labour">
                <td className={cn(cell, 'text-muted-foreground')}>{l.no}</td>
                <td className={cell} />
                <td className={cell}>
                  <span className="block font-medium wrap-anywhere">
                    {l.fitter === null ? t('print.labour') : t('print.labourOf', { fitter: l.fitter })}
                  </span>
                  {l.amount < 0 && (
                    <span className="block text-[13px] font-medium text-back">
                      {t('print.labourRefunded')}
                    </span>
                  )}
                </td>
                <td className={cell} />
                <td className={cell} />
                {discounts && <td className={cell} />}
                <td className={cn(num, 'font-semibold')}>{m(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="flex items-start justify-between gap-8 px-4 pt-3.5">
        <div className="flex min-w-0 flex-col gap-0.5">
          {desk !== null && desk.length > 0 && (
            <section aria-label={t('findBill.sheet.atDesk')} className="mb-3 flex flex-col gap-0.5">
              <p className={cn('m-0', small)}>{t('findBill.sheet.atDesk')}</p>
              {desk.map((line) => (
                <p key={line} className="m-0">
                  {line}
                </p>
              ))}
            </section>
          )}
          {sheet.note !== null && (
            <div className="mb-3 max-w-[460px]" data-testid="sheet-note">
              <p className={cn('m-0', small)}>{t('findBill.sheet.note')}</p>
              <p className="m-0 wrap-anywhere" dir="auto">
                {sheet.note}
              </p>
            </div>
          )}
          <p className={cn('m-0', small)}>{t('findBill.sheet.since')}</p>
          {sheet.returns.length === 0 ? (
            <p className="m-0">{t('findBill.sheet.noReturns')}</p>
          ) : (
            <ul className="m-0 list-none p-0" data-testid="returns">
              {sheet.returns.map((r) => (
                <li key={r.number} className={r.voided ? 'text-muted-foreground line-through' : ''}>
                  {t('findBill.sheet.returnRow', { number: r.number, date: day(r.date), total: m(r.total) })}
                </li>
              ))}
            </ul>
          )}
          <p className="m-0" data-testid="copies">
            {t('findBill.sheet.copies', { count: sheet.copies })}
          </p>
          <p className={cn('m-0 mt-2', small)} data-testid="sheet-source">
            {t(`findBill.sheet.source.${sheet.source}`)}
          </p>
        </div>
        <dl className="m-0 w-[320px] flex-none" data-testid="sheet-totals">
          <Row label={t('findBill.sheet.subtotal')} value={m(sheet.subtotal)} />
          {sheet.refunds !== null && <Row label={t('findBill.sheet.refunds')} value={m(sheet.refunds)} />}
          {sheet.billDiscount !== 0 && (
            <Row
              good
              label={t('findBill.sheet.billDiscount')}
              value={sheet.billDiscount === null ? later : m(sheet.billDiscount)}
            />
          )}
          {sheet.rounding !== 0 && <Row label={t('findBill.sheet.rounding')} value={m(sheet.rounding)} />}
          <div className="my-1 flex items-baseline justify-between gap-4 border-y border-line py-1.5 font-semibold">
            <dt>{t('findBill.sheet.total')}</dt>
            <dd
              className="m-0 font-display text-[28px] leading-[1.1] font-bold tabular-nums"
              data-testid="sheet-total"
            >
              {m(sheet.total)}
            </dd>
          </div>
          {sheet.payments.map((p, i) => (
            <Row
              key={`${p.name}-${i}`}
              label={p.reference ? `${p.name} · ${p.reference}` : p.name}
              value={m(p.amount)}
            />
          ))}
          {sheet.cash && (
            <>
              <Row
                label={t('findBill.sheet.cashReceived')}
                value={sheet.cash.received === null ? later : m(sheet.cash.received)}
              />
              <Row
                label={t('findBill.sheet.change')}
                value={sheet.cash.change === null ? later : m(sheet.cash.change)}
              />
            </>
          )}
        </dl>
      </section>
    </article>
  );
}
