import type { PurchaseDocumentFacts, PurchasingLookups, ReceiptView, ReturnView } from '@erp/contracts';
import { money as moneyOf, mulQty, qty as qtyOf } from '@erp/domain';
import { cn, formatMoney, Panel, StatusChip } from '@erp/ui';
import { Printer } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { qtyText } from '../catalog/data';
import { usePrintInfo } from '../reports/frame/ReportFrame';
import { href } from '../router';
import { Button, useDates } from '../ui';
import { Timeline, TimelineEvent } from '../ui/Timeline';

// W2-41 (D-151): a posted goods receipt or purchase return drawn as the paper it is — the shop's head, the supplier
// and receipt boxes, the lines, the totals and signature lines, a stamp on a version no longer current — with the
// supplier's account, the stock moved and the history beside it. Print prints the document alone on A4 with who
// printed it at its foot (owner answer 1); the side panels stay on screen. A draft keeps its form (W2-16).

type Money = PurchasingLookups['money'];

/** A shop day (an ISO date) in the shop's format. */
const useDay = () => {
  const dates = useDates();
  return (iso: string | null) => (iso === null ? '—' : dates.date(`${iso}T12:00:00Z`));
};

/** The time Print was pressed, for the foot of the paper. */
function usePrintedAt() {
  const [at, setAt] = useState(() => new Date());
  useEffect(() => {
    const stamp = () => setAt(new Date());
    window.addEventListener('beforeprint', stamp);
    return () => window.removeEventListener('beforeprint', stamp);
  }, []);
  return at;
}

const HEAD = 'px-2 py-2 text-[11.5px] font-bold tracking-[.06em] whitespace-nowrap uppercase';
const CELL = 'border-b border-paper-hair px-2 py-2 align-top';
const NUM = 'text-end whitespace-nowrap tabular-nums';
const LINK = 'underline decoration-paper-hair underline-offset-[3px] hover:decoration-current';

/** One of the sheet's two boxes: a title over its facts. */
function Box({ title, rows }: { title: string; rows: [string, ReactNode][] }) {
  return (
    <section className="rounded border border-paper-hair px-3.5 py-2.5">
      <h3 className="m-0 mb-1.5 text-[11.5px] font-bold tracking-[.08em] text-paper-muted uppercase">
        {title}
      </h3>
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13.5px]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-paper-muted">{label}</dt>
            <dd className="m-0 font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The totals at the foot of the sheet, a row each. */
function Totals({ rows }: { rows: { label: string; value: string; strong?: boolean; tone?: string }[] }) {
  const { t } = useTranslation();
  return (
    <table aria-label={t('purchasing.doc.totals.label')} className="w-72 border-collapse text-[13.5px]">
      <tbody>
        {rows.map((r) => (
          <tr key={r.label} className={cn(r.strong && 'border-t-2 border-paper-rule text-[15px] font-bold')}>
            <th
              scope="row"
              className={cn(
                'py-1 pe-3 text-start font-normal text-paper-muted',
                r.strong && 'font-bold text-paper-ink',
              )}
            >
              {r.label}
            </th>
            <td className={cn('py-1', NUM, r.tone)}>{r.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A line to sign on. */
const Signature = ({ label }: { label: string }) => (
  <span className="w-44 border-t border-paper-rule pt-1 text-[12px] text-paper-muted">{label}</span>
);

/** The paper: head, title, a stamp on a version no longer current, the body, and who printed it (on paper only). */
function Sheet({
  label,
  facts,
  title,
  stamp,
  boxes,
  children,
}: {
  label: string;
  facts: PurchaseDocumentFacts;
  title: string;
  stamp: string | null;
  boxes: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const dates = useDates();
  const who = usePrintInfo();
  const printedAt = usePrintedAt();
  return (
    <article
      aria-label={label}
      className="bill-sheet relative min-w-[720px] overflow-hidden rounded-md border border-line bg-paper px-10 pt-9 pb-8 text-paper-ink shadow-panel print:min-w-0 print:border-0 print:p-0 print:shadow-none"
    >
      <header className="flex flex-col items-center gap-0.5 border-b-2 border-paper-rule pb-4 text-center">
        <h2 className="m-0 font-display text-[30px] leading-[1.05] font-bold tracking-[.08em] uppercase">
          {facts.sheet.shopName}
        </h2>
        {facts.sheet.headerLines.map((line, i) => (
          <p key={i} className="m-0 text-[13px] text-paper-muted">
            {line}
          </p>
        ))}
        <p className="m-0 mt-2.5 rounded border-[1.5px] border-paper-rule px-3.5 py-0.5 text-[13px] font-bold tracking-[.14em]">
          {title}
        </p>
      </header>
      {stamp && (
        <p className="pointer-events-none absolute end-10 top-24 m-0 -rotate-12 rounded border-4 border-paper-stamp px-4 py-1 font-display text-[34px] font-bold tracking-[.12em] text-paper-stamp">
          {stamp}
        </p>
      )}
      <div className="mt-5 grid grid-cols-2 gap-4">{boxes}</div>
      {children}
      <p className="m-0 mt-6 hidden text-[11px] text-paper-muted print:block">
        {t('reports.frame.printedBy', { name: who.userName, at: dates.dateTime(printedAt) })}
      </p>
    </article>
  );
}

/** A side panel beside the sheet: a heading over its contents; never printed. */
function SidePanel({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <Panel role="region" aria-labelledby={id} className="px-3.5 pb-3.5 text-sm">
      <h2
        id={id}
        className="m-0 pt-2.5 pb-1.5 font-display text-[15px] font-semibold tracking-[.06em] text-muted-foreground uppercase"
      >
        {label}
      </h2>
      {children}
    </Panel>
  );
}

const KeyValue = ({ label, children, big }: { label: string; children: ReactNode; big?: boolean }) => (
  <div className="flex justify-between gap-3 border-b border-line py-[7px] last:border-b-0 last:pb-0">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className={cn('m-0 text-end font-medium tabular-nums', big && 'text-base font-bold')}>{children}</dd>
  </div>
);

/** What the shop owed the supplier before and after this version (owner answer 2: an old version says so). */
function AccountPanel({
  facts,
  thisLabel,
  current,
  money,
}: {
  facts: PurchaseDocumentFacts;
  thisLabel: string;
  current: boolean;
  money: Money;
}) {
  const { t } = useTranslation();
  const a = facts.account;
  if (a === null) return null;
  return (
    <SidePanel label={t('purchasing.doc.account.title')}>
      {!current && (
        <p className="m-0 mb-1 flex flex-wrap items-center gap-2 text-muted-foreground">
          <StatusChip tone="neutral">{t('purchasing.doc.account.notCurrent')}</StatusChip>
          {t('purchasing.doc.account.notCurrentHint')}
        </p>
      )}
      <dl className="m-0 flex flex-col">
        <KeyValue label={t('purchasing.doc.account.before')}>{formatMoney(a.before, money)}</KeyValue>
        <KeyValue label={thisLabel}>{formatMoney(a.after - a.before, money)}</KeyValue>
        <KeyValue label={t('purchasing.doc.account.after')} big>
          {formatMoney(a.after, money)}
        </KeyValue>
      </dl>
    </SidePanel>
  );
}

/** The location and how much moved: items (lines) and pieces. */
function StockPanel({
  label,
  location,
  lines,
  children,
}: {
  label: string;
  location: string;
  lines: { qty: number }[];
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const pieces = lines.reduce((sum, l) => sum + l.qty, 0);
  return (
    <SidePanel label={label}>
      <dl className="m-0 flex flex-col">
        <KeyValue label={t('purchasing.doc.stock.location')}>{location}</KeyValue>
        <KeyValue label={t('purchasing.doc.stock.moved')}>
          {t('purchasing.doc.stock.count', { count: lines.length, pieces: qtyText(pieces) })}
        </KeyValue>
      </dl>
      {children}
    </SidePanel>
  );
}

/**
 * Who saved and posted this version, its journal, and what came after it: a timeline, as on Bill details (W2-43, owner
 * 2026-12-11).
 */
function HistoryPanel({
  createdAt,
  createdBy,
  postedAt,
  facts,
  replacedBy,
  children,
}: {
  createdAt: string;
  createdBy: string | null;
  postedAt: string | null;
  facts: PurchaseDocumentFacts;
  replacedBy: { number: string; cancelled: boolean; at: string } | null;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const dates = useDates();
  const whenBy = (at: string, name: string | null) =>
    t('purchasing.doc.history.whenBy', { at: dates.dateTime(at), name: name ?? '—' });
  return (
    <SidePanel label={t('purchasing.doc.history.title')}>
      <Timeline>
        <TimelineEvent title={t('purchasing.doc.history.savedTitle')} detail={whenBy(createdAt, createdBy)} />
        {postedAt && (
          <TimelineEvent
            tone="ok"
            title={t('purchasing.doc.history.postedTitle')}
            detail={whenBy(postedAt, facts.postedBy)}
          />
        )}
        {facts.journal && (
          <TimelineEvent
            title={t('purchasing.doc.history.journalTitle')}
            detail={t('purchasing.doc.history.journalDetail', { number: facts.journal })}
          />
        )}
        {children}
        {replacedBy && (
          <TimelineEvent
            tone={replacedBy.cancelled ? 'bad' : undefined}
            title={t(
              replacedBy.cancelled
                ? 'purchasing.doc.history.cancelledTitle'
                : 'purchasing.doc.history.replacedTitle',
              { number: replacedBy.number },
            )}
            detail={dates.dateTime(replacedBy.at)}
          />
        )}
      </Timeline>
    </SidePanel>
  );
}

/**
 * The sheet with its panels beside it, and Print just above it on its right (W2-43: the page's head keeps the actions);
 * on paper, the sheet alone.
 */
function Layout({ sheet, side }: { sheet: ReactNode; side: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-1 items-start gap-5 min-[1100px]:grid-cols-[minmax(0,1fr)_320px] print:block">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex justify-end print:hidden">
          <Button variant="outline" size="sm" icon={Printer} onClick={() => window.print()}>
            {t('purchasing.doc.print')}
          </Button>
        </div>
        <div className="min-w-0 overflow-x-auto rounded-md print:overflow-visible">{sheet}</div>
      </div>
      <aside className="flex min-w-0 flex-col gap-4 print:hidden">{side}</aside>
    </div>
  );
}

/**
 * What a cancellation took out of (or brought back into) stock, item by item, with the sentence that says what was
 * reversed (W2-32, W2-34), drawn on the sheet in place of the lines.
 */
export function ReversedLines({
  title,
  sentence,
  rows,
  money,
}: {
  title: string;
  sentence: string;
  rows: { itemId: string; code: string | null; name: string | null; qty: number; value: number }[];
  money: Money;
}) {
  const { t } = useTranslation();
  const id = useId();
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  return (
    <section aria-labelledby={id} className="mt-6">
      <h3 id={id} className="m-0 text-[13px] font-bold tracking-[.06em] uppercase">
        {title}
      </h3>
      <p className="m-0 mt-1 text-[13.5px]">{sentence}</p>
      <table aria-label={title} className="mt-3 w-full border-collapse text-[13.5px]">
        <thead>
          <tr className="border-y-2 border-paper-rule">
            <th className={cn(HEAD, 'text-start')}>{t('purchasing.fields.code')}</th>
            <th className={cn(HEAD, 'text-start')}>{t('purchasing.line.item')}</th>
            <th className={cn(HEAD, 'text-end')}>{t('purchasing.line.qty')}</th>
            <th className={cn(HEAD, 'text-end')}>{t('purchasing.line.value')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.itemId}>
              <td className={cn(CELL, 'font-mono font-semibold')}>{r.code}</td>
              <td className={CELL}>{r.name}</td>
              <td className={cn(CELL, NUM)}>{qtyText(r.qty)}</td>
              <td className={cn(CELL, NUM)}>{formatMoney(r.value, money)}</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td colSpan={3} className="px-2 py-2">
              {t('purchasing.amend.total')}
            </td>
            <td className={cn('px-2 py-2', NUM)}>{formatMoney(total, money)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

/** Quantity × unit cost in minor units, exactly (rule 1), as the server values a line. */
const times = (qty: number, unitCost: number): number => mulQty(qtyOf(qty), moneyOf(unitCost));

/** A posted goods receipt (PUR-02) as a document. `body` replaces the lines: a cancellation's (W2-32). */
export function ReceiptDocument({
  view,
  lookups,
  body,
}: {
  view: ReceiptView;
  lookups: PurchasingLookups;
  body?: ReactNode;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const money = lookups.money;
  const show = (minor: number | null) => (minor === null ? '—' : formatMoney(minor, money));
  const r = view.receipt;
  const facts = view.document;
  // A cancellation is the version that stands now; only one a later version replaced is not current.
  const current = r.replacedBy === null;
  const location = lookups.locations.find((l) => l.id === r.locationId)?.name ?? '—';
  // Paid from the safe (W2-51, D-160) or a bank.
  const bank =
    r.paidFrom === 'safe'
      ? t('purchasing.pay.safe')
      : lookups.bankAccounts.find((b) => b.id === r.paidFrom)?.name;
  const gross = view.lines.reduce((sum, l) => sum + times(l.qty, l.unitCost), 0);
  const lineDiscounts = view.lines.reduce((sum, l) => sum + l.lineDiscount, 0);
  const difference = view.check.difference;
  const priced = view.lines.filter((l) => l.retail !== null && l.netUnitCost !== null);
  const below = priced.filter((l) => l.retail! <= l.netUnitCost!);

  const sheet = (
    <Sheet
      label={t('purchasing.doc.receiptLabel', { number: r.number ?? '' })}
      facts={facts}
      title={
        r.cancelled && r.replaces
          ? t('purchasing.doc.cancellationOf', { number: r.replaces.number })
          : t('purchasing.doc.receiptTitle')
      }
      stamp={
        r.replacedBy
          ? t(r.replacedBy.cancelled ? 'purchasing.doc.stamp.cancelled' : 'purchasing.doc.stamp.replaced')
          : null
      }
      boxes={
        <>
          <Box
            title={t('purchasing.doc.fromSupplier')}
            rows={[
              [t('purchasing.doc.field.supplier'), r.supplierName ?? '—'],
              [
                t('purchasing.doc.field.code'),
                <span className="font-mono">{facts.supplierCode ?? '—'}</span>,
              ],
              [t('purchasing.doc.field.billNo'), <span className="font-mono">{r.billNo ?? '—'}</span>],
              [t('purchasing.doc.field.billDate'), day(r.billDate)],
            ]}
          />
          <Box
            title={t('purchasing.doc.received')}
            rows={[
              [t('purchasing.doc.field.receiptNo'), <span className="font-mono">{r.number}</span>],
              [t('purchasing.doc.field.receivedOn'), day(r.receivedOn)],
              [t('purchasing.doc.field.into'), location],
              [
                t('purchasing.doc.field.payment'),
                r.paidFrom === null
                  ? t('purchasing.doc.notPaid')
                  : t('purchasing.doc.paidFrom', { bank: bank ?? '—' }),
              ],
              [t('purchasing.doc.field.due'), day(r.dueDate)],
            ]}
          />
        </>
      }
    >
      {body ?? (
        <>
          <table
            aria-label={t('purchasing.doc.receiptLines')}
            className="mt-6 w-full border-collapse text-[13.5px]"
          >
            <thead>
              <tr className="border-y-2 border-paper-rule">
                <th className={cn(HEAD, 'w-8 text-start')}>{t('purchasing.doc.col.no')}</th>
                <th className={cn(HEAD, 'text-start')}>{t('purchasing.doc.col.code')}</th>
                <th className={cn(HEAD, 'text-start')}>{t('purchasing.doc.col.item')}</th>
                <th className={cn(HEAD, 'text-end')}>{t('purchasing.doc.col.qty')}</th>
                <th className={cn(HEAD, 'text-start')}>{t('purchasing.doc.col.unit')}</th>
                <th className={cn(HEAD, 'text-end')}>{t('purchasing.doc.col.unitCost')}</th>
                <th className={cn(HEAD, 'text-end')}>{t('purchasing.doc.col.disc')}</th>
                <th className={cn(HEAD, 'text-end')}>{t('purchasing.doc.col.netCost')}</th>
                <th className={cn(HEAD, 'text-end')}>{t('purchasing.doc.col.value')}</th>
              </tr>
            </thead>
            <tbody>
              {view.lines.map((l, i) => (
                <tr key={l.id}>
                  <td className={cn(CELL, 'text-paper-muted tabular-nums')}>{i + 1}</td>
                  <td className={cn(CELL, 'font-mono font-semibold whitespace-nowrap')}>
                    {l.itemId ? (
                      <a href={href.item(l.itemId)} className={LINK}>
                        {l.code}
                      </a>
                    ) : (
                      l.code
                    )}
                  </td>
                  <td className={CELL}>{l.name}</td>
                  <td className={cn(CELL, NUM)}>{qtyText(l.qty)}</td>
                  <td className={cn(CELL, 'text-paper-muted')}>{l.unit}</td>
                  <td className={cn(CELL, NUM)}>{show(l.unitCost)}</td>
                  <td className={cn(CELL, NUM)}>{l.lineDiscount > 0 ? show(l.lineDiscount) : '—'}</td>
                  <td className={cn(CELL, NUM)}>{show(l.netUnitCost)}</td>
                  <td className={cn(CELL, NUM, 'font-semibold')}>{show(l.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-5 flex items-start justify-between gap-8">
            <div className="flex min-w-0 flex-col gap-2 text-[13.5px]">
              {difference !== null &&
                (difference === 0 ? (
                  <p className="m-0 font-semibold text-paper-good">{t('purchasing.doc.matches')}</p>
                ) : (
                  <p className="m-0 font-semibold text-bad">
                    {t('purchasing.doc.differs', { amount: show(Math.abs(difference)) })}
                  </p>
                ))}
              {r.notes && <p className="m-0">{t('purchasing.doc.notes', { notes: r.notes })}</p>}
              <div className="mt-10 flex gap-8">
                <Signature label={t('purchasing.doc.receivedBy')} />
                <Signature label={t('purchasing.doc.checkedBy')} />
              </div>
            </div>
            <Totals
              rows={[
                { label: t('purchasing.doc.totals.lines'), value: show(gross) },
                {
                  label: t('purchasing.doc.totals.lineDiscounts'),
                  value: lineDiscounts > 0 ? show(lineDiscounts) : '—',
                },
                {
                  label: t('purchasing.doc.totals.billDiscount'),
                  value: r.billDiscount > 0 ? show(r.billDiscount) : '—',
                },
                { label: t('purchasing.doc.totals.total'), value: show(r.total), strong: true },
                { label: t('purchasing.doc.totals.printed'), value: show(r.billTotal) },
                {
                  label: t('purchasing.doc.totals.difference'),
                  value: difference === null || difference === 0 ? '—' : show(difference),
                  tone: difference ? 'text-bad font-semibold' : '',
                },
              ]}
            />
          </div>
        </>
      )}
    </Sheet>
  );

  return (
    <Layout
      sheet={sheet}
      side={
        <>
          <AccountPanel
            facts={facts}
            thisLabel={t('purchasing.doc.account.receipt')}
            current={current}
            money={money}
          />
          {!r.cancelled && (
            <StockPanel label={t('purchasing.doc.stock.in')} location={location} lines={view.lines}>
              {priced.length > 0 && (
                <p className={cn('m-0 mt-2', below.length > 0 ? 'font-semibold text-bad' : 'text-ok')}>
                  {below.length > 0
                    ? t('purchasing.doc.retail.below', { codes: below.map((l) => l.code).join(', ') })
                    : t('purchasing.doc.retail.allAbove')}
                </p>
              )}
            </StockPanel>
          )}
          <HistoryPanel
            createdAt={facts.createdAt}
            createdBy={r.createdBy}
            postedAt={r.postedAt}
            facts={facts}
            replacedBy={r.replacedBy}
          >
            {!r.cancelled &&
              (facts.returns.length === 0 ? (
                <TimelineEvent title={t('purchasing.doc.history.noReturns')} />
              ) : (
                facts.returns.map((x) => (
                  <TimelineEvent
                    key={x.id}
                    tone={x.cancelled ? 'bad' : undefined}
                    title={
                      <>
                        {t('purchasing.doc.history.returnWord')}{' '}
                        <a
                          href={href.purchaseReturn(x.id)}
                          className="font-mono underline underline-offset-4"
                        >
                          {x.number}
                        </a>
                      </>
                    }
                    detail={
                      <>
                        {t('purchasing.doc.history.returnFacts', {
                          date: day(x.date),
                          amount: show(x.total),
                        })}
                        {x.cancelled && (
                          <>
                            {' '}
                            <StatusChip tone="bad">{t('purchasing.doc.history.returnCancelled')}</StatusChip>
                          </>
                        )}
                      </>
                    }
                  />
                ))
              ))}
          </HistoryPanel>
        </>
      }
    />
  );
}

/** A posted purchase return (PUR-03) as a document. `body` replaces the lines: a cancellation's (W2-34). */
export function ReturnDocument({
  view,
  lookups,
  body,
}: {
  view: ReturnView;
  lookups: PurchasingLookups;
  body?: ReactNode;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const money = lookups.money;
  const show = (minor: number | null) => (minor === null ? '—' : formatMoney(minor, money));
  const r = view.purchaseReturn;
  const facts = view.document;
  // A cancellation is the version that stands now; only one a later version replaced is not current.
  const current = r.replacedBy === null;
  const location = lookups.locations.find((l) => l.id === r.locationId)?.name ?? '—';
  const reason = r.reason === null ? '—' : t(`purchasing.reasons.${r.reason}`, { defaultValue: r.reason });

  const sheet = (
    <Sheet
      label={t('purchasing.doc.returnLabel', { number: r.number ?? '' })}
      facts={facts}
      title={
        r.cancelled && r.replaces
          ? t('purchasing.doc.cancellationOf', { number: r.replaces.number })
          : t('purchasing.doc.returnTitle')
      }
      stamp={
        r.replacedBy
          ? t(r.replacedBy.cancelled ? 'purchasing.doc.stamp.cancelled' : 'purchasing.doc.stamp.replaced')
          : null
      }
      boxes={
        <>
          <Box
            title={t('purchasing.doc.toSupplier')}
            rows={[
              [t('purchasing.doc.field.supplier'), r.supplierName ?? '—'],
              [
                t('purchasing.doc.field.code'),
                <span className="font-mono">{facts.supplierCode ?? '—'}</span>,
              ],
              [
                t('purchasing.doc.field.fromReceipt'),
                r.goodsReceiptId && r.goodsReceiptNumber ? (
                  <a href={href.receipt(r.goodsReceiptId)} className={cn('font-mono', LINK)}>
                    {r.goodsReceiptNumber}
                  </a>
                ) : (
                  '—'
                ),
              ],
              [
                t('purchasing.doc.field.billNo'),
                <span className="font-mono">{facts.supplierBillNo ?? '—'}</span>,
              ],
            ]}
          />
          <Box
            title={t('purchasing.doc.returned')}
            rows={[
              [t('purchasing.doc.field.returnNo'), <span className="font-mono">{r.number}</span>],
              [t('purchasing.doc.field.returnedOn'), day(r.returnedOn)],
              [t('purchasing.doc.field.from'), location],
              [t('purchasing.doc.field.reason'), reason],
              [t('purchasing.doc.field.note'), r.note ?? '—'],
            ]}
          />
        </>
      }
    >
      {body ?? (
        <>
          <table
            aria-label={t('purchasing.doc.returnLines')}
            className="mt-6 w-full border-collapse text-[13.5px]"
          >
            <thead>
              <tr className="border-y-2 border-paper-rule">
                <th className={cn(HEAD, 'w-8 text-start')}>{t('purchasing.doc.col.no')}</th>
                <th className={cn(HEAD, 'text-start')}>{t('purchasing.doc.col.code')}</th>
                <th className={cn(HEAD, 'text-start')}>{t('purchasing.doc.col.item')}</th>
                <th className={cn(HEAD, 'text-end')}>{t('purchasing.doc.col.qty')}</th>
                <th className={cn(HEAD, 'text-start')}>{t('purchasing.doc.col.unit')}</th>
                <th className={cn(HEAD, 'text-end')}>{t('purchasing.doc.col.costBack')}</th>
                <th className={cn(HEAD, 'text-end')}>{t('purchasing.doc.col.value')}</th>
              </tr>
            </thead>
            <tbody>
              {view.lines.map((l, i) => (
                <tr key={l.id}>
                  <td className={cn(CELL, 'text-paper-muted tabular-nums')}>{i + 1}</td>
                  <td className={cn(CELL, 'font-mono font-semibold whitespace-nowrap')}>
                    {l.itemId ? (
                      <a href={href.item(l.itemId)} className={LINK}>
                        {l.code}
                      </a>
                    ) : (
                      l.code
                    )}
                  </td>
                  <td className={CELL}>{l.name}</td>
                  <td className={cn(CELL, NUM)}>{qtyText(l.qty)}</td>
                  <td className={cn(CELL, 'text-paper-muted')}>{l.unit}</td>
                  <td className={cn(CELL, NUM)}>{show(l.unitCost)}</td>
                  <td className={cn(CELL, NUM, 'font-semibold')}>{show(times(l.qty, l.unitCost))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-5 flex items-start justify-between gap-8">
            <div className="flex min-w-0 flex-col gap-2 text-[13.5px]">
              <p className="m-0">{t('purchasing.doc.takenOff', { supplier: r.supplierName ?? '—' })}</p>
              <div className="mt-10 flex gap-8">
                <Signature label={t('purchasing.doc.sentBy')} />
                <Signature label={t('purchasing.doc.receivedBySupplier')} />
              </div>
            </div>
            <Totals
              rows={[
                {
                  label: t('purchasing.doc.totals.lines'),
                  value: t('purchasing.doc.stock.count', {
                    count: view.lines.length,
                    pieces: qtyText(view.lines.reduce((sum, l) => sum + l.qty, 0)),
                  }),
                },
                { label: t('purchasing.doc.totals.owesBack'), value: show(r.total), strong: true },
              ]}
            />
          </div>
        </>
      )}
    </Sheet>
  );

  return (
    <Layout
      sheet={sheet}
      side={
        <>
          <AccountPanel
            facts={facts}
            thisLabel={t('purchasing.doc.account.return')}
            current={current}
            money={money}
          />
          {!r.cancelled && (
            <StockPanel label={t('purchasing.doc.stock.out')} location={location} lines={view.lines} />
          )}
          <HistoryPanel
            createdAt={facts.createdAt}
            createdBy={r.createdBy}
            postedAt={r.postedAt}
            facts={facts}
            replacedBy={r.replacedBy}
          />
        </>
      }
    />
  );
}
