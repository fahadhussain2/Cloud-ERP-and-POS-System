import { billCode, isReturnedLine, money as toMoney, sub, sum } from '@erp/domain';
import { formatMoney } from '@erp/ui';
import { useTranslation } from 'react-i18next';

import { formatQty } from '../bill-text';
import { code128Svg } from '../code128';
import type { PrintJob } from './print-job';
import { BILL_BARS, pageStyle } from './page-style';

// The printed sale bill (POS spec §13, POS-09, the prototype's layout): black on white, no shading, A5 landscape
// (Delux, owner answer 1) or A4 portrait. Thermal formats print the A4 layout until their templates are built
// (owner answer 2). A return or exchange (W1-13, POS spec §19) prints as RETURN or EXCHANGE, its returned lines first
// with their reason and condition, and what happens to the refund. Each line's unit after Qty, and a Disc column on a
// bill with a line sold below its list (W2-27, D-139). Text through i18n keys, logical CSS (rule 10). The counter and the
// back office print this same page (W2-74, D-183).

/** The page a profile prints on. */
export const pageOf = (job: PrintJob): 'a5' | 'a4' =>
  (job.profile?.paperFormat ?? 'a5') === 'a5' ? 'a5' : 'a4';

/** The barcode text, or null when the cash due can't be carried (paisa: never at Delux, which rounds to Rs 1). */
function codeText(job: PrintJob): string | null {
  try {
    return billCode(
      { number: job.document.number, cashDue: job.document.cashDue },
      toMoney(10 ** job.money.minorUnits),
    );
  } catch {
    return null;
  }
}

function BillPage({ job }: { job: PrintJob }) {
  const { t } = useTranslation();
  const d = job.document;
  const m = (minor: number) => formatMoney(minor, job.money);
  const time = (iso: string) =>
    new Intl.DateTimeFormat(job.money.locale, {
      timeZone: job.timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  const amounts = d.lines.map((l) => l.lineTotal + l.billShare);
  // W2-27 (D-139): a line sold below its list price prints the list price as Rate and what came off in a Disc column,
  // so Qty × Rate − Disc = Amount. The column shows only on a bill with such a line. A line above its list price or a
  // returned line prints the price charged (its refund rate) and no discount: never a negative one.
  const discountOf = (l: (typeof d.lines)[number]) =>
    isReturnedLine(l) || l.listPrice === null || l.lineDiscount <= 0 ? null : l.lineDiscount;
  const withDisc = d.lines.some((l) => discountOf(l) !== null);
  const returned = d.version === 2 ? d.lines.filter(isReturnedLine) : [];
  // Labour Charges (W2-39): after the items, charged inside the subtotal, refunded inside the Returned row.
  const labour = d.labour ?? [];
  const labourName = (fitterId: string) => {
    const fitter = job.fitters?.[fitterId];
    return fitter === undefined ? t('print.labour') : t('print.labourOf', { fitter });
  };
  const charged = sum(labour.filter((l) => l.amount > 0).map((l) => l.amount));
  const labourRefunded = sum(labour.filter((l) => l.amount < 0).map((l) => l.amount));
  // The subtotal is the sold lines; the refunds are their own row.
  const linesTotal = sum([...amounts.filter((a) => a > 0).map((a) => toMoney(a)), charged]);
  const returnTotal = sub(d.version === 2 ? d.amounts.returnTotal : toMoney(0), labourRefunded);
  const corrected = job.corrected ?? null;
  // A corrected bill's cash is the difference the desk settles (W2-50): no cash received or change on it.
  const cash = corrected === null ? d.payments.find((p) => p.changeDue !== null) : undefined;
  const refund = d.payments.find((p) => p.amount < 0);
  /** The method's name, then the bank's when the cashier chose it (W2-23): "Bank transfer · Meezan 3". */
  const methodOf = (p: { method: string; bankAccountId?: string }) => {
    const method = job.methodNames[p.method] ?? p.method;
    const bank = p.bankAccountId === undefined ? undefined : job.bankNames?.[p.bankAccountId];
    return bank === undefined ? method : `${method} · ${bank}`;
  };
  const title =
    d.kind === 'return'
      ? 'print.returnBill'
      : d.kind === 'exchange'
        ? 'print.exchangeBill'
        : 'print.saleBill';
  const replacedBy = job.replacedBy ?? null;
  const code = replacedBy === null ? codeText(job) : null;
  const policy = job.profile?.policyText ?? t('print.policy');

  return (
    <article className="bill-page">
      <header className="bill-head">
        <h1>{job.shopName}</h1>
        {job.headerLines.map((line) => (
          <p key={line}>{line}</p>
        ))}
        <h2>{t(title)}</h2>
        {d.version === 2 && (
          <p className="bill-return-of" data-testid="return-of">
            {d.returnOf
              ? t('print.returnedFrom', {
                  number: d.returnOf.number,
                  date: new Intl.DateTimeFormat(job.money.locale, {
                    dateStyle: 'medium',
                    timeZone: 'UTC',
                  }).format(new Date(`${d.returnOf.businessDate}T00:00:00Z`)),
                })
              : d.noReceipt?.ref
                ? t('print.noReceiptRef', { ref: d.noReceipt.ref })
                : t('print.noReceipt')}
          </p>
        )}
        {job.voided && (
          <p className="bill-void" data-testid="void-band">
            {t('print.void', {
              number: job.voided.number,
              at: time(job.voided.at),
              by: job.voided.by,
              approvedBy: job.voided.approvedBy,
              reason: job.voided.reason,
            })}
          </p>
        )}
        {corrected && (
          <p className="bill-reissue" data-testid="corrected-band">
            {t(corrected.isReturn ? 'print.correctedReturn' : 'print.corrected', {
              number: corrected.replaces,
            })}
          </p>
        )}
        {replacedBy !== null && (
          <p className="bill-reissue" data-testid="not-current-band">
            {t('print.notCurrent', { number: replacedBy })}
          </p>
        )}
        {d.version === 1 && d.reissueOf && (
          <p className="bill-reissue">{t('print.reissueOf', { number: d.reissueOf.number })}</p>
        )}
        {job.reprint && (
          <p className="bill-reprint" data-testid="reprint-band">
            {job.reprint.counter === null
              ? t('print.reprintOffice', { at: time(job.reprint.at), by: job.reprint.by })
              : t('print.reprint', {
                  at: time(job.reprint.at),
                  by: job.reprint.by,
                  counter: job.reprint.counter,
                })}
          </p>
        )}
      </header>
      <dl className="bill-meta">
        <div>
          <dt>{t('print.number')}</dt>
          <dd>{d.number}</dd>
        </div>
        <div>
          <dt>{t('print.date')}</dt>
          <dd>{time(d.createdAt)}</dd>
        </div>
        <div>
          <dt>{t('print.counter')}</dt>
          <dd>{d.number.split('-')[0]}</dd>
        </div>
        <div>
          <dt>{t('print.salesman')}</dt>
          <dd>{job.sellerName}</dd>
        </div>
        <div>
          <dt>{t('print.customer')}</dt>
          <dd>{job.customer ? `${job.customer.name} (${job.customer.code})` : t('print.walkIn')}</dd>
        </div>
      </dl>
      <table className="bill-lines">
        <thead>
          <tr>
            <th>{t('print.head.no')}</th>
            <th>{t('print.head.code')}</th>
            <th className="bill-wide">{t('print.head.description')}</th>
            <th className="bill-num">{t('print.head.qty')}</th>
            <th className="bill-unit">{t('print.head.unit')}</th>
            <th className="bill-num">{t('print.head.rate')}</th>
            {withDisc && <th className="bill-num">{t('print.head.discount')}</th>}
            <th className="bill-num">{t('print.head.amount')}</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l, i) => {
            const off = discountOf(l);
            return (
              <tr key={l.lineNo}>
                <td>{l.lineNo}</td>
                <td>{job.items[l.itemId]?.code ?? ''}</td>
                <td className="bill-wide">
                  {job.items[l.itemId]?.name ?? l.itemId}
                  {isReturnedLine(l) && (
                    <span className="bill-returned">
                      {' · '}
                      {t('print.returnedLine', {
                        reason: t(`return.reason.${l.reason}`),
                        condition: t(`return.condition.${l.condition}`),
                      })}
                    </span>
                  )}
                </td>
                <td className="bill-num">{formatQty(l.qty, job.money.locale)}</td>
                {/* Empty for a bill held from before the unit was kept, or an item gone from this counter. */}
                <td className="bill-unit">{job.items[l.itemId]?.unit ?? ''}</td>
                <td className="bill-num">{m(off === null ? l.unitPrice : l.listPrice!)}</td>
                {withDisc && <td className="bill-num">{off === null ? '' : m(off)}</td>}
                <td className="bill-num">{m(amounts[i]!)}</td>
              </tr>
            );
          })}
          {labour.map((l) => (
            <tr key={`labour-${l.lineNo}`}>
              <td>{l.lineNo}</td>
              <td />
              <td className="bill-wide">
                {labourName(l.fitterId)}
                {l.amount < 0 && <span className="bill-returned">{` · ${t('print.labourRefunded')}`}</span>}
              </td>
              <td className="bill-num" />
              <td className="bill-unit" />
              <td className="bill-num" />
              {withDisc && <td className="bill-num" />}
              <td className="bill-num">{m(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* What the counter wrote on it (W2-75, D-184), in its own direction: `auto` passes over the word before it. */}
      {(d.note ?? null) !== null && (
        <p className="bill-note" dir="auto" data-testid="bill-note">
          <strong dir="ltr">{t('print.note')}</strong> {d.note}
        </p>
      )}
      <div className="bill-foot">
        <div className="bill-code">
          {code !== null && (
            <>
              {/* Bars drawn here: no barcode font is needed on the PC that prints. */}
              <div
                className="bill-bars"
                dangerouslySetInnerHTML={{
                  __html: code128Svg(code, BILL_BARS),
                }}
              />
              <p data-testid="bill-code">{code}</p>
            </>
          )}
          <p className="bill-policy">{policy}</p>
        </div>
        <dl className="bill-totals">
          <div>
            <dt>{t('print.subtotal')}</dt>
            <dd>{m(linesTotal)}</dd>
          </div>
          {(returned.length > 0 || labourRefunded < 0) && (
            <div>
              <dt>{t('print.returned')}</dt>
              <dd>{m(sub(toMoney(0), returnTotal))}</dd>
            </div>
          )}
          {d.amounts.billDiscount !== 0 && (
            <div>
              <dt>{t('print.discount')}</dt>
              <dd>{m(sub(toMoney(0), d.amounts.billDiscount))}</dd>
            </div>
          )}
          {d.amounts.rounding !== 0 && (
            <div>
              <dt>{t('print.rounding')}</dt>
              <dd>{m(d.amounts.rounding)}</dd>
            </div>
          )}
          <div className="bill-total">
            <dt>{t('print.total')}</dt>
            <dd>{m(d.amounts.total)}</dd>
          </div>
          {d.payments.map((p) => (
            <div key={p.method}>
              <dt>
                {methodOf(p)}
                {p.reference && ` · ${p.reference}`}
              </dt>
              <dd>{m(p.amount)}</dd>
            </div>
          ))}
          {refund && (
            <div className="bill-total" data-testid="refund">
              <dt>
                {/* A corrected return prints once the desk has settled it: nothing is left to collect (W2-54). */}
                {refund.method === 'cash' && corrected
                  ? t('print.refund')
                  : refund.method === 'cash'
                    ? t('print.refundAtDesk', { amount: m(sub(toMoney(0), refund.amount)) })
                    : refund.method === 'on_account'
                      ? t('print.creditedToAccount')
                      : t('print.refundedBy', { method: methodOf(refund) })}
              </dt>
              <dd>{m(sub(toMoney(0), refund.amount))}</dd>
            </div>
          )}
          {corrected && (
            <>
              <div>
                <dt>
                  {t(corrected.isReturn ? 'print.refundedOn' : 'print.paidOn', {
                    number: corrected.replaces,
                  })}
                </dt>
                <dd>{m(corrected.isReturn ? Math.abs(corrected.paidBefore) : corrected.paidBefore)}</dd>
              </div>
              {corrected.cashDue !== 0 && (
                <div className="bill-total" data-testid="corrected-due">
                  <dt>
                    {corrected.isReturn
                      ? t(corrected.cashDue > 0 ? 'print.collected' : 'print.paidOut')
                      : t(corrected.cashDue > 0 ? 'print.toPayNow' : 'print.givenBack')}
                  </dt>
                  <dd>{m(Math.abs(corrected.cashDue))}</dd>
                </div>
              )}
            </>
          )}
          {cash && (
            <>
              <div>
                <dt>{t('print.cashReceived')}</dt>
                <dd>{m(cash.cashReceived ?? cash.amount)}</dd>
              </div>
              <div className="bill-total">
                <dt>{t('print.change')}</dt>
                <dd>{m(cash.changeDue ?? 0)}</dd>
              </div>
            </>
          )}
        </dl>
      </div>
    </article>
  );
}

/** Every copy of the bill, one page each, with the page size of the profile. */
export function BillPrint({ job }: { job: PrintJob }) {
  const page = pageOf(job);
  const copies = job.profile?.copies ?? 1;
  return (
    <div className="bill-print" data-page={page}>
      <style>{pageStyle(page)}</style>
      {Array.from({ length: copies }, (_, i) => (
        <BillPage key={i} job={job} />
      ))}
    </div>
  );
}
