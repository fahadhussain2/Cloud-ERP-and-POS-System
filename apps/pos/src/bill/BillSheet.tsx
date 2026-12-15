import { qty } from '@erp/domain';
import { formatMoney, type MoneyFormat } from '@erp/ui';
import { useTranslation } from 'react-i18next';

import { formatQty } from './bill-state';
import type { BillSheetModel } from './bill-sheet';

// Find bill's invoice (W2-49 plan part B, D-158, POS spec §21, the owner's mockup of 15 Dec): a classic invoice that
// fills the window, read only (rule 3). The shop's header; SALE BILL, RETURN or EXCHANGE with the bill's facts on the
// right; a Bill to box with the customer's phone and balance (owner answer 2) and a stamp; a ruled table of lines with
// a dark header row; the totals bottom right; the returns since and the copies bottom left. No amount in words. What
// the pulled summary can't say reads *When online*. Text through i18n keys, logical CSS (rule 10).

const STAMPS = { part_returned: 'partReturned', returned: 'returned', voided: 'voided' } as const;

export function BillSheet({
  sheet,
  money,
  timeZone,
  syncedAt,
}: {
  sheet: BillSheetModel;
  money: MoneyFormat;
  timeZone: string;
  /** The last sync: the balance is as of then. */
  syncedAt: string | null;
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
  const later = <span className="text-muted-foreground italic">{t('findBill.sheet.whenOnline')}</span>;
  const title = { sale: 'sale', return: 'return', exchange: 'exchange' }[sheet.kind];
  const stamp = sheet.status === 'finalized' ? null : STAMPS[sheet.status];
  const cell = 'border-b border-line px-2.5 py-2 align-top';
  const num = `${cell} text-end tabular-nums whitespace-nowrap`;
  const facts: [string, React.ReactNode][] = [
    [t('findBill.sheet.number'), <span className="font-mono font-semibold">{sheet.number}</span>],
    [t('findBill.sheet.date'), when(sheet.createdAt)],
    [t('findBill.sheet.counter'), <span className="font-mono">{sheet.counter}</span>],
    [t('findBill.sheet.salesman'), sheet.salesman ?? later],
  ];

  return (
    <article className="flex flex-col gap-4 text-[13.5px]" data-testid="bill-sheet" aria-label={sheet.number}>
      {sheet.source === 'summary' && (
        <p role="status" className="m-0 rounded-md bg-warn-soft px-3 py-2 font-semibold text-warn">
          {t('findBill.sheet.offline')}
        </p>
      )}
      <header className="flex items-start justify-between gap-6 border-b-[3px] border-double border-ink pb-3">
        <div className="min-w-0">
          <h3 className="m-0 font-display text-2xl font-bold">{sheet.head.shopName}</h3>
          {sheet.head.headerLines.map((line) => (
            <p key={line} className="m-0 text-muted-foreground">
              {line}
            </p>
          ))}
        </div>
        <div className="flex flex-none flex-col items-end gap-1.5">
          <p className="m-0 text-xl font-bold tracking-[.12em]">{t(`findBill.sheet.${title}`)}</p>
          <dl className="m-0 grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5">
            {facts.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="m-0 text-end">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </header>

      <section className="flex items-start justify-between gap-4">
        <div className="min-w-[320px] rounded-md border border-line px-3 py-2">
          <p className="m-0 text-[11px] font-semibold tracking-[.08em] text-muted-foreground uppercase">
            {t('findBill.sheet.billTo')}
          </p>
          {sheet.customer ? (
            <>
              <p className="m-0 font-semibold">
                {sheet.customer.name}{' '}
                <span className="font-mono text-muted-foreground">{sheet.customer.code}</span>
              </p>
              {sheet.customer.phone && <p className="m-0">{sheet.customer.phone}</p>}
              {sheet.customer.balance !== null && (
                <p className="m-0" data-testid="balance">
                  {syncedAt === null
                    ? t('findBill.sheet.balance', { amount: m(sheet.customer.balance) })
                    : t('findBill.sheet.balanceAsOf', {
                        amount: m(sheet.customer.balance),
                        at: when(syncedAt),
                      })}
                </p>
              )}
            </>
          ) : (
            <>
              <p className="m-0 font-semibold">{t('findBill.walkIn')}</p>
              {sheet.walkinPhone && <p className="m-0">{sheet.walkinPhone}</p>}
            </>
          )}
          {sheet.returnOf && (
            <p className="m-0 text-muted-foreground">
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
            className={`m-0 -rotate-6 rounded-md border-[3px] px-3 py-1 text-lg font-bold tracking-[.12em] ${
              sheet.status === 'voided' ? 'border-bad text-bad' : 'border-warn text-warn'
            }`}
          >
            {t(`findBill.sheet.stamp.${stamp}`)}
            {sheet.void?.number && <span className="block text-xs tracking-normal">{sheet.void.number}</span>}
          </p>
        )}
      </section>

      <table className="w-full border-collapse">
        <thead>
          <tr className="bg-ink text-start text-[11px] tracking-[.06em] text-surface uppercase">
            <th className="px-2.5 py-2 text-start">{t('print.head.no')}</th>
            <th className="px-2.5 py-2 text-start">{t('print.head.code')}</th>
            <th className="w-full px-2.5 py-2 text-start">{t('print.head.description')}</th>
            <th className="px-2.5 py-2 text-end">{t('print.head.qty')}</th>
            <th className="px-2.5 py-2 text-start">{t('print.head.unit')}</th>
            <th className="px-2.5 py-2 text-end">{t('print.head.rate')}</th>
            {sheet.discounts !== false && (
              <th className="px-2.5 py-2 text-end">{t('print.head.discount')}</th>
            )}
            <th className="px-2.5 py-2 text-end">{t('print.head.amount')}</th>
          </tr>
        </thead>
        <tbody>
          {sheet.lines.map((l) => (
            <tr key={`l${l.no}`} data-testid="sheet-line">
              <td className={cell}>{l.no}</td>
              <td className={`${cell} font-mono text-[12.5px]`}>{l.code}</td>
              <td className={cell}>
                <span className="font-semibold">{l.name}</span>
                {(l.oem || l.rack) && (
                  <span className="block text-xs text-muted-foreground">
                    {[
                      l.oem && t('findBill.sheet.oem', { oem: l.oem }),
                      l.rack && t('findBill.sheet.rack', { rack: l.rack }),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
                {l.returned && (
                  <span className="block text-xs text-bad">
                    {l.returned.reason && l.returned.condition
                      ? t('findBill.sheet.returnedLine', {
                          reason: t(`return.reason.${l.returned.reason}`),
                          condition: t(`return.condition.${l.returned.condition}`),
                        })
                      : t('findBill.sheet.returnedShort')}
                  </span>
                )}
                {l.since.map((s) => (
                  <span key={`${s.number}-${s.qty}`} className="block text-xs text-warn" data-testid="since">
                    {t('findBill.sheet.returnedSince', {
                      qty: formatQty(qty(s.qty), money.locale),
                      number: s.number,
                      date: day(s.date),
                    })}
                  </span>
                ))}
              </td>
              <td className={num}>{formatQty(qty(l.qty), money.locale)}</td>
              <td className={cell}>{l.unit ?? ''}</td>
              <td className={num}>{m(l.rate)}</td>
              {sheet.discounts !== false && (
                <td className={num}>{sheet.discounts === null ? '' : l.disc === null ? '' : m(l.disc)}</td>
              )}
              <td className={`${num} font-semibold`}>{m(l.amount)}</td>
            </tr>
          ))}
          {sheet.labour.map((l) => (
            <tr key={`f${l.no}`} data-testid="sheet-labour">
              <td className={cell}>{l.no}</td>
              <td className={cell} />
              <td className={cell}>
                {l.fitter === null ? t('print.labour') : t('print.labourOf', { fitter: l.fitter })}
                {l.amount < 0 && <span className="block text-xs text-bad">{t('print.labourRefunded')}</span>}
              </td>
              <td className={cell} />
              <td className={cell} />
              <td className={cell} />
              {sheet.discounts !== false && <td className={cell} />}
              <td className={`${num} font-semibold`}>{m(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <section className="flex items-start justify-between gap-8">
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="m-0 text-[11px] font-semibold tracking-[.08em] text-muted-foreground uppercase">
            {t('findBill.sheet.since')}
          </p>
          {sheet.returns.length === 0 ? (
            <p className="m-0 text-muted-foreground">{t('findBill.sheet.noReturns')}</p>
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
          <p className="m-0 mt-2 max-w-[60ch] text-xs text-muted-foreground">
            {sheet.head.policy ?? t('print.policy')}
          </p>
        </div>
        <table className="min-w-[300px] flex-none border-collapse" data-testid="sheet-totals">
          <tbody>
            <tr>
              <th className="px-2.5 py-1 text-start font-normal">{t('findBill.sheet.subtotal')}</th>
              <td className="px-2.5 py-1 text-end tabular-nums">{m(sheet.subtotal)}</td>
            </tr>
            {sheet.refunds !== null && (
              <tr>
                <th className="px-2.5 py-1 text-start font-normal">{t('findBill.sheet.refunds')}</th>
                <td className="px-2.5 py-1 text-end tabular-nums">{m(sheet.refunds)}</td>
              </tr>
            )}
            {sheet.billDiscount !== 0 && (
              <tr>
                <th className="px-2.5 py-1 text-start font-normal">{t('findBill.sheet.discount')}</th>
                <td className="px-2.5 py-1 text-end tabular-nums">
                  {sheet.billDiscount === null ? later : m(sheet.billDiscount)}
                </td>
              </tr>
            )}
            {sheet.rounding !== 0 && (
              <tr>
                <th className="px-2.5 py-1 text-start font-normal">{t('findBill.sheet.rounding')}</th>
                <td className="px-2.5 py-1 text-end tabular-nums">{m(sheet.rounding)}</td>
              </tr>
            )}
            <tr className="bg-ink text-surface">
              <th className="px-2.5 py-2 text-start text-base font-bold">{t('findBill.sheet.total')}</th>
              <td className="px-2.5 py-2 text-end text-lg font-bold tabular-nums" data-testid="sheet-total">
                {m(sheet.total)}
              </td>
            </tr>
            {sheet.payments.map((p, i) => (
              <tr key={`${p.name}-${i}`}>
                <th className="px-2.5 py-1 text-start font-normal">
                  {i === 0 ? `${t('findBill.sheet.paidBy')} · ` : ''}
                  {p.name}
                  {p.reference && ` · ${p.reference}`}
                </th>
                <td className="px-2.5 py-1 text-end tabular-nums">{m(p.amount)}</td>
              </tr>
            ))}
            {sheet.cash && (
              <>
                <tr>
                  <th className="px-2.5 py-1 text-start font-normal">{t('findBill.sheet.cashReceived')}</th>
                  <td className="px-2.5 py-1 text-end tabular-nums">
                    {sheet.cash.received === null ? later : m(sheet.cash.received)}
                  </td>
                </tr>
                <tr>
                  <th className="px-2.5 py-1 text-start font-normal">{t('findBill.sheet.change')}</th>
                  <td className="px-2.5 py-1 text-end tabular-nums">
                    {sheet.cash.change === null ? later : m(sheet.cash.change)}
                  </td>
                </tr>
              </>
            )}
          </tbody>
        </table>
      </section>
      <p className="m-0 text-xs text-muted-foreground" data-testid="sheet-source">
        {t(`findBill.sheet.source.${sheet.source}`)}
      </p>
    </article>
  );
}
