import type { BillFigures } from '@erp/domain';
import { code128Svg } from '@erp/print';
import { BILL_BARS, pageStyle } from '@erp/print/bill';
import { formatMoney, type MoneyFormat } from '@erp/ui';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { I18nextProvider, useTranslation } from 'react-i18next';

import { formatQty } from '../bill/bill-state';
import type { OpenBill } from '../bill/open-bill';
import type { PrintProfile } from '../db/checkout';
import { i18n } from '../i18n';

// The pick list (W2-28, D-140, POS spec §17): printed from a held bill for a fitting, so the shopkeeper brings each
// part. Its barcode opens the held bill on any counter (W2-72, D-181): it holds the number of the step that printed this
// paper, so a list printed again has another, and every one works. With prices (W2-73, D-182) it shows what the job will
// cost, in the figures its bill will print, and says at the top and under the total that it is no bill; never a bill
// number or the walk-in's phone. Sorted by rack so the shop is walked once; parts with no rack come last. One copy on the
// bill's printer and paper, black on white like the bill. Text through i18n keys, logical CSS (rule 10).

export interface PickListJob {
  /** The number of the step that prints it (`C03-P000128`): its barcode. */
  number: string;
  /** The held bill, as it was held. */
  bill: OpenBill;
  label: string | null;
  heldAt: string;
  /** This counter's code (C03); null before it is set up. */
  deviceCode: string | null;
  sellerName: string;
  /** Each item's rack by item id, read from the counter's items when it prints; null or missing = none. */
  racks: Record<string, string | null | undefined>;
  /** What it costs; null = a list without prices, unticked by whoever held it or not approved yet (W2-73). */
  prices: { figures: BillFigures; money: MoneyFormat } | null;
  /** The bill's print profile, for its paper; null = A5. */
  profile: PrintProfile | null;
  shopName: string;
  locale: string;
  timeZone: string;
}

export interface PickListRow {
  /** The bill's line. */
  id: string;
  rack: string | null;
  code: string;
  /** The name with its size and spec: "BRAKE PAD SET · FRONT". */
  part: string;
  qty: string;
  /** The unit's code; null on a bill held before it was kept (W2-27). */
  unit: string | null;
}

/** One row per sold line, by rack (numbers in number order), then the lines with no rack, each group in bill order. */
export function pickListRows(job: PickListJob): PickListRow[] {
  const byRack = new Intl.Collator(job.locale, { numeric: true, sensitivity: 'base' });
  const rows = job.bill.bill.lines.map((l, index) => {
    const item = job.bill.items[l.itemId];
    const rack = job.racks[l.itemId]?.trim() || null;
    return {
      index,
      row: {
        id: l.id,
        rack,
        code: item?.code ?? l.itemId,
        part: [item?.name ?? l.itemId, item?.variant, item?.spec].filter(Boolean).join(' · '),
        qty: formatQty(l.qty, job.locale),
        unit: item?.unit ?? null,
      },
    };
  });
  rows.sort((a, b) => {
    const ra = a.row.rack;
    const rb = b.row.rack;
    if (ra === null || rb === null) return ra === rb ? a.index - b.index : ra === null ? 1 : -1;
    return byRack.compare(ra, rb) || a.index - b.index;
  });
  return rows.map((r) => r.row);
}

function PickListPage({ job }: { job: PickListJob }) {
  const { t } = useTranslation();
  const rows = pickListRows(job);
  const held = new Intl.DateTimeFormat(job.locale, {
    timeZone: job.timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(job.heldAt));
  const name = job.label ?? job.bill.customer?.name ?? t('print.walkIn');
  const figures = job.prices?.figures ?? null;
  const m = (minor: number) => (job.prices === null ? '' : formatMoney(minor, job.prices.money));
  const costs = new Map(figures?.lines.map((l) => [l.id, l]));
  // Only when something came off a part, as on the bill (D-139).
  const withDisc = figures?.lines.some((l) => l.discount !== null) ?? false;
  const labourName = (fitterId: string) => {
    const fitter = job.bill.fitters?.[fitterId]?.name;
    return fitter ? t('print.labourOf', { fitter }) : t('print.labour');
  };
  const count = <p className="pick-count">{t('pickList.lines', { count: rows.length })}</p>;
  const sign = (
    <>
      <div className="pick-sign">
        <p>{t('pickList.collectedBy')}</p>
        <p>{t('pickList.fittedBy')}</p>
      </div>
      <p className="pick-back">{t('pickList.bringBack')}</p>
    </>
  );
  return (
    <article className="bill-page">
      <header className="bill-head pick-head">
        <div>
          <h1>{job.shopName}</h1>
          <h2>{t('pickList.title')}</h2>
          {figures ? <p className="pick-band">{t('pickList.notABill')}</p> : <p>{t('pickList.notABill')}</p>}
          <p className="pick-label">{name}</p>
        </div>
        <div className="pick-code">
          <div
            className="bill-bars"
            dangerouslySetInnerHTML={{ __html: code128Svg(job.number, BILL_BARS) }}
          />
          <p>{job.number}</p>
          <small>{t('pickList.scan')}</small>
        </div>
      </header>
      <dl className="bill-meta">
        <div>
          <dt>{t('pickList.held')}</dt>
          <dd>{held}</dd>
        </div>
        {job.deviceCode && (
          <div>
            <dt>{t('print.counter')}</dt>
            <dd>{job.deviceCode}</dd>
          </div>
        )}
        <div>
          <dt>{t('print.salesman')}</dt>
          <dd>{job.sellerName}</dd>
        </div>
      </dl>
      <table className="bill-lines pick-lines">
        <thead>
          <tr>
            <th className="pick-box">{t('pickList.head.got')}</th>
            <th>{t('pickList.head.rack')}</th>
            <th>{t('pickList.head.code')}</th>
            <th className="bill-wide">{t('pickList.head.part')}</th>
            <th className="bill-num">{t('pickList.head.qty')}</th>
            {figures && <th className="bill-num">{t('print.head.rate')}</th>}
            {withDisc && <th className="bill-num">{t('print.head.discount')}</th>}
            {figures && <th className="bill-num">{t('print.head.amount')}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const cost = costs.get(r.id);
            return (
              <tr key={r.id}>
                <td className="pick-box">
                  <span className="pick-tick" />
                </td>
                <td className="pick-rack">{r.rack ?? t('pickList.noRack')}</td>
                <td className={figures ? 'pick-item' : undefined}>{r.code}</td>
                <td className="bill-wide">{r.part}</td>
                <td className="bill-num">{r.unit ? `${r.qty} ${r.unit}` : r.qty}</td>
                {cost && <td className="bill-num">{m(cost.rate)}</td>}
                {withDisc && <td className="bill-num">{cost?.discount ? m(cost.discount) : ''}</td>}
                {cost && <td className="bill-num">{m(cost.amount)}</td>}
              </tr>
            );
          })}
          {/* The work, after the parts: nothing to fetch, so no box to tick (D-149). */}
          {figures?.labour.map((l) => (
            <tr key={l.id}>
              <td className="pick-box" />
              <td />
              <td />
              <td className="bill-wide">{labourName(l.fitterId)}</td>
              <td className="bill-num" />
              <td className="bill-num" />
              {withDisc && <td className="bill-num" />}
              <td className="bill-num">{m(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {figures ? (
        <div className="bill-foot pick-foot">
          <div>
            {count}
            {sign}
          </div>
          <div>
            <dl className="bill-totals">
              <div>
                <dt>{t('print.subtotal')}</dt>
                <dd>{m(figures.subtotal)}</dd>
              </div>
              {(['returned', 'discount', 'rounding'] as const).map(
                (row) =>
                  figures[row] !== 0 && (
                    <div key={row}>
                      <dt>{t(`print.${row}`)}</dt>
                      <dd>{m(figures[row])}</dd>
                    </div>
                  ),
              )}
              <div className="bill-total">
                <dt>{t('pickList.total')}</dt>
                <dd>{m(figures.total)}</dd>
              </div>
            </dl>
            {/* Again: a long list has its total on another page than the words at the top. */}
            <p className="pick-band">{t('pickList.notABill')}</p>
          </div>
        </div>
      ) : (
        <>
          {count}
          {sign}
        </>
      )}
    </article>
  );
}

/** One copy, whatever the profile's number of copies, on the profile's page. */
export function PickListPrint({ job }: { job: PickListJob }) {
  const page = (job.profile?.paperFormat ?? 'a5') === 'a5' ? 'a5' : 'a4';
  return (
    <div className="bill-print" data-page={page}>
      <style>{pageStyle(page)}</style>
      <PickListPage job={job} />
    </div>
  );
}

const HOST_ID = 'print-root';

/** Prints the list like a bill (print-bill.tsx): rendered into the print-only container, then window.print(). */
export function printPickList(job: PickListJob): void {
  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.append(host);
  }
  const root = createRoot(host);
  flushSync(() =>
    root.render(
      <I18nextProvider i18n={i18n}>
        <PickListPrint job={job} />
      </I18nextProvider>,
    ),
  );
  try {
    window.print();
  } finally {
    root.unmount();
  }
}
