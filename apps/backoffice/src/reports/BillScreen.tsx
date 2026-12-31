import type { BillApprovalView, BillCopyView, BillView } from '@erp/contracts';
import { code128Svg, itemName } from '@erp/print';
import {
  Alert,
  AlertDescription,
  cn,
  formatMoney,
  PageHeader,
  Panel,
  StatusChip,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@erp/ui';
import type { TFunction } from 'i18next';
import { Activity, Ban, FileText, PencilLine, Printer, TrendingUp } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { qtyText } from '../catalog/data';
import { href } from '../router';
import { Button, LoadError, LoadingNote, notify, Skeleton, useDates, useLoad } from '../ui';
import { Timeline, TimelineEvent } from '../ui/Timeline';
import { cashOf, discountOf, hasDisc, methodLabel, rateOf, refundOf, sheetTotals } from './bill-sheet';
import { usePrintInfo } from './frame/ReportFrame';
import { printCopy } from './print-copy';

// Bill details (W2-10 plan D-125; W2-40 plan D-150, the owner's mockup): one bill, read only, for anyone with
// reports.view, shown as the bill the counter printed — its head, lines, totals, payments, code and policy, in the
// counter's order and words (bill-sheet.ts) — with the back office's facts beside it: cost and profit (cost.view, which
// the API already leaves out), the cash handover, the approvals and the history. With cost.view a switch adds Cost and
// Profit to the lines. Print, and Ctrl+P, print the counter's own bill marked REPRINT, logged first (W2-74, D-183;
// print-copy.tsx): never the cost, the profit or the history. Only the browser's own menu still prints this page, on A4
// with who printed it and when, without the bars (D-125). Strings are i18n keys (rule 10), money and dates in the
// shop's format, CSS logical properties; the sheet's paper colours are styles.css's `--paper*` tokens.

const s = (t: TFunction, key: string, o?: Record<string, unknown>) => t(`billDetails.${key}`, o ?? {});

/** The bars on screen: sized by the box, not in millimetres as the counter prints them (BILL_BARS). */
const SCREEN_BARS = { module: 1, height: 40, quiet: 10 };

const BillLink = ({ number, className }: { number: string; className?: string }) => (
  <a href={href.bill(number)} className={cn('font-mono underline-offset-4 hover:underline', className)}>
    {number}
  </a>
);

/** The shop's way of writing a stored date (YYYY-MM-DD): midday, so no time zone moves it to another day. */
const useDay = () => {
  const dates = useDates();
  return (iso: string) => dates.date(`${iso}T12:00:00Z`);
};

export function BillScreen({ api, number }: { api: Api; number: string }) {
  const dates = useDates();
  const { t } = useTranslation();
  const who = usePrintInfo();
  const load = useLoad<BillView>(api, `/api/sales/bills/${encodeURIComponent(number)}`);
  // Loading (W2-44 part B, D-153): another bill's answer is not this one's, so the grey stays until this one comes;
  // only an unknown number is "not found", any other failure says so with Try again.
  const bill = load.stale ? null : load.data;
  const missing = load.failure?.status === 404;
  const [printedAt, setPrintedAt] = useState(() => new Date());
  useEffect(() => {
    const stamp = () => setPrintedAt(new Date());
    window.addEventListener('beforeprint', stamp);
    return () => window.removeEventListener('beforeprint', stamp);
  }, []);
  const [printing, setPrinting] = useState(false);
  // At once, where the state waits for the next drawing: a second press meanwhile is the same copy.
  const busy = useRef(false);
  const print = async () => {
    if (bill === null || busy.current) return;
    busy.current = true;
    setPrinting(true);
    try {
      const path = `/api/sales/bills/${encodeURIComponent(bill.bill.number)}/copies`;
      const logged = await api('POST', path).catch(() => null);
      if (logged?.status === 201)
        printCopy(bill, {
          at: (logged.body as BillCopyView).at,
          by: who.userName,
          timeZone: dates.timeZone,
        });
      else notify.problem(s(t, 'notPrinted'));
    } finally {
      busy.current = false;
      setPrinting(false);
    }
  };
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    // By its letter; with an Urdu keyboard, whose P key writes another one, by its place.
    const p = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === 'p' : e.code === 'KeyP';
    if (bill === null || !p || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void print();
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);
  const back =
    // Back to the list it belongs to (W2-11, D-126): Bills for a sale, Returns for a return or exchange.
    bill?.bill.kind === 'return' || bill?.bill.kind === 'exchange' ? (
      <a
        href={href.returns}
        className="text-sm font-medium text-muted-foreground underline-offset-4 hover:underline"
      >
        ← {t('nav.returns')}
      </a>
    ) : (
      <a
        href={href.bills}
        className="text-sm font-medium text-muted-foreground underline-offset-4 hover:underline"
      >
        ← {t('nav.bills')}
      </a>
    );

  return (
    <>
      {bill && (
        <div data-slot="print-header" className="hidden print:block">
          <p className="m-0 text-lg font-bold">{who.shopName}</p>
          <p className="m-0 text-base font-semibold">{s(t, 'printTitle', { number: bill.bill.number })}</p>
          <p className="m-0 text-xs">
            {t('reports.frame.printedBy', { name: who.userName, at: dates.dateTime(printedAt) })}
          </p>
        </div>
      )}
      <div className="print:hidden">
        <PageHeader
          eyebrow={back}
          title={
            bill ? (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span>
                  {s(t, 'sheet.billWord')}{' '}
                  <span className="font-mono text-[24px] font-semibold">{bill.bill.number}</span>
                </span>
                <span className="flex items-center gap-2 font-sans text-sm">
                  <StatusChip
                    tone={
                      bill.bill.status === 'voided' ? 'bad' : bill.bill.status === 'replaced' ? 'warn' : 'ok'
                    }
                  >
                    {s(t, `status.${bill.bill.status}`)}
                  </StatusChip>
                  <StatusChip tone="neutral">{s(t, `kind.${bill.bill.kind}`)}</StatusChip>
                </span>
              </span>
            ) : (
              s(t, 'title')
            )
          }
          actions={
            <>
              {bill?.canTrace && (
                <Button asChild variant="outline">
                  <a href={href.trace(bill.bill.number)}>
                    <Activity aria-hidden="true" className="size-4" />
                    {s(t, 'trace')}
                  </a>
                </Button>
              )}
              {bill && <CorrectButton view={bill} />}
              <Button icon={Printer} busy={printing} onClick={() => void print()} disabled={bill === null}>
                {s(t, 'print')}
              </Button>
            </>
          }
        />
      </div>
      {missing ? (
        <Alert variant="destructive">
          <AlertDescription>{s(t, 'notFound', { number })}</AlertDescription>
        </Alert>
      ) : load.failure ? (
        <LoadError what={s(t, 'what', { number })} onRetry={load.retry} />
      ) : bill ? (
        <Bill view={bill} />
      ) : (
        <BillGrey grey={load.shown} />
      )}
    </>
  );
}

/** The bill before its answer (W2-44 part B, D-153): the sheet's labels and line headings at once, the values grey. */
function BillGrey({ grey }: { grey: boolean }) {
  const { t } = useTranslation();
  const head = 'px-2 py-2.5 text-[11.5px] font-bold tracking-[.06em] whitespace-nowrap uppercase';
  const columns: [string, boolean][] = [
    ['no', false],
    ['code', false],
    ['description', false],
    ['qty', true],
    ['unit', false],
    ['rate', true],
    ['amount', true],
  ];
  const facts = ['number', 'date', 'counter', 'customer', 'salesman', 'businessDate'];
  return (
    <div
      aria-busy="true"
      className="grid grid-cols-1 items-start gap-5 min-[1100px]:grid-cols-[minmax(0,1fr)_340px]"
    >
      {grey && <LoadingNote />}
      <div className="overflow-x-auto rounded-md">
        <div className="bill-sheet relative min-w-[720px] overflow-hidden rounded-md border border-line bg-paper px-10 pt-9 pb-8 text-paper-ink shadow-panel">
          <div className="flex h-[92px] flex-col items-center justify-center gap-3 border-b-2 border-paper-rule pb-4">
            {grey && (
              <>
                <Skeleton className="h-8 w-1/2" />
                <Skeleton soft className="w-1/3" />
              </>
            )}
          </div>
          <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-2.5 border-b border-paper-rule py-3.5 sm:grid-cols-3">
            {facts.map((f) => (
              <div key={f} className="flex min-w-0 flex-col gap-px">
                <dt className="text-[11.5px] font-semibold tracking-[.06em] text-paper-muted uppercase">
                  {s(t, `sheet.facts.${f}`)}
                </dt>
                <dd className="m-0 flex h-5 items-center">{grey && <Skeleton className="w-2/3" />}</dd>
              </div>
            ))}
          </dl>
          <table aria-label={s(t, 'sheet.lines')} className="mt-1.5 w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-paper-rule">
                {columns.map(([c, end]) => (
                  <th key={c} className={cn(head, end ? 'text-end' : 'text-start')}>
                    {s(t, `sheet.head.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody aria-hidden="true">
              {grey &&
                Array.from({ length: 5 }, (_, i) => (
                  <tr key={i}>
                    {columns.map(([c, end], j) => (
                      <td key={c} className="border-b border-paper-hair px-2 py-3">
                        <Skeleton
                          className={cn(j === 2 ? (i % 2 ? 'w-2/3' : 'w-5/6') : 'w-3/4', end && 'ms-auto')}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
      <aside className="flex min-w-0 flex-col gap-4">
        {grey &&
          [0, 1, 2].map((i) => (
            <Panel key={i} className="flex flex-col gap-3 p-4">
              <Skeleton className="w-1/3" />
              <Skeleton soft className="w-5/6" />
              <Skeleton soft className="w-2/3" />
            </Panel>
          ))}
      </aside>
    </div>
  );
}

function Bill({ view }: { view: BillView }) {
  const dates = useDates();
  const { t } = useTranslation();
  // Starts as printed; the switch is there only with cost.view.
  const [withCost, setWithCost] = useState(false);
  const seesCost = view.values && view.cost !== null;
  const costShown = seesCost && withCost;
  const v = view.void;
  return (
    <div className="flex flex-col gap-4">
      {v && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-bad bg-bad-soft px-4 py-3 text-sm text-bad"
        >
          <Ban aria-hidden="true" className="mt-px size-[18px] shrink-0" />
          <p className="m-0">
            {s(t, 'voided', {
              number: v.number ?? '',
              at: v.at === null ? '' : dates.dateTime(v.at),
              reason: v.reason ? s(t, `voidReasons.${v.reason}`) : '',
              by: v.approvedBy ?? '',
            })}
            {v.reissue && (
              <>
                {' '}
                {s(t, 'reissuedAs')} <BillLink number={v.reissue} className="font-semibold text-bad" />
              </>
            )}
          </p>
        </div>
      )}

      {view.correction && <CorrectionBanner view={view} />}

      <div className="grid grid-cols-1 items-start gap-5 min-[1100px]:grid-cols-[minmax(0,1fr)_340px] print:block">
        <div className="flex min-w-0 flex-col gap-3">
          {/* W2-52: only the As printed / With cost switch over the bill; its date is on the bill itself. */}
          {seesCost && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 print:hidden">
              <div
                role="group"
                aria-label={s(t, 'sheet.show')}
                className="flex gap-0.5 rounded-lg border border-line bg-surface p-[3px]"
              >
                {[
                  { on: false, label: s(t, 'sheet.asPrinted'), Icon: FileText },
                  { on: true, label: s(t, 'sheet.withCost'), Icon: TrendingUp },
                ].map(({ on, label, Icon }) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={withCost === on}
                    onClick={() => setWithCost(on)}
                    className={cn(
                      'inline-flex min-h-8 items-center gap-1.5 rounded-md px-3 text-sm',
                      withCost === on
                        ? 'bg-surface font-semibold text-ink shadow-panel'
                        : 'font-medium text-muted-foreground',
                    )}
                  >
                    <Icon aria-hidden="true" className="size-4" />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="overflow-x-auto rounded-md print:overflow-visible">
            <Sheet view={view} withCost={costShown} />
          </div>
        </div>

        <aside className="flex min-w-0 flex-col gap-4 print:mt-4">
          {view.cost && <CostPanel view={view} />}
          <HandoverPanel view={view} />
          <ApprovalsPanel view={view} />
          <HistoryPanel view={view} />
        </aside>
      </div>
    </div>
  );
}

/** A label and its amount on one line of the sheet's totals. */
const Total = ({ label, value, className }: { label: ReactNode; value: string; className?: string }) => (
  <div className={cn('flex justify-between gap-3 py-1 tabular-nums', className)}>
    <dt className="text-paper-muted">{label}</dt>
    <dd className="m-0 text-end whitespace-nowrap">{value}</dd>
  </div>
);

/** The bill as the counter printed it (POS spec §13, packages/print's BillPrint.tsx). */
function Sheet({ view, withCost }: { view: BillView; withCost: boolean }) {
  const dates = useDates();
  const day = useDay();
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  const b = view.bill;
  const r = view.related;
  const disc = hasDisc(view);
  const totals = sheetTotals(view);
  const cash = cashOf(view);
  // A corrected return (W2-54) says what the desk settles below Refunded on; its own refund line would say it twice.
  const refund = view.correction?.paidBefore ? null : refundOf(view);
  const isReturn = b.kind !== 'sale';
  const title = s(t, `sheet.title.${b.kind}`);
  const head = 'px-2 py-2.5 text-[11.5px] font-bold tracking-[.06em] whitespace-nowrap uppercase';
  const cell = 'border-b border-paper-hair px-2 py-2.5 align-top';
  const num = 'text-end whitespace-nowrap tabular-nums';
  const costCell = 'bg-paper-tint text-paper-muted';
  const link = 'underline decoration-paper-hair underline-offset-[3px] hover:decoration-current';
  const empty = (n: number) => Array.from({ length: n }, (_, i) => <td key={i} className={cell} />);

  return (
    <article
      aria-label={s(t, 'sheet.label', { title, number: b.number })}
      className="bill-sheet relative min-w-[720px] overflow-hidden rounded-md border border-line bg-paper px-10 pt-9 pb-8 text-paper-ink shadow-panel print:min-w-0 print:border-0 print:p-0 print:shadow-none"
    >
      <header className="flex flex-col items-center gap-0.5 border-b-2 border-paper-rule pb-4 text-center">
        <h2 className="m-0 font-display text-[34px] leading-[1.05] font-bold tracking-[.08em] uppercase">
          {view.sheet.shopName}
        </h2>
        {view.sheet.headerLines.map((line, i) => (
          <p key={i} className="m-0 text-[13px] text-paper-muted">
            {line}
          </p>
        ))}
        <p className="m-0 mt-2.5 rounded border-[1.5px] border-paper-rule px-3.5 py-0.5 text-[13px] font-bold tracking-[.14em]">
          {title}
        </p>
        {b.kind !== 'sale' && (
          <p className="m-0 mt-1 text-[13px] text-paper-muted">
            {r.returnOf ? (
              <>
                {s(t, 'sheet.returnedFrom')} <BillLink number={r.returnOf} className={link} />
                {b.returnOfDate && ` (${day(b.returnOfDate)})`}
              </>
            ) : b.noReceiptRef ? (
              s(t, 'sheet.noReceiptRef', { ref: b.noReceiptRef })
            ) : (
              s(t, 'sheet.noReceipt')
            )}
          </p>
        )}
        {r.reissueOf && (
          <p className="m-0 mt-1 text-[13px] text-paper-muted">
            {s(t, 'sheet.reissueOf')} <BillLink number={r.reissueOf} className={link} />
          </p>
        )}
        {view.correction?.replaces && (
          <p className="m-0 mt-1 text-[13px] font-bold tracking-[.08em] uppercase">
            {s(t, isReturn ? 'sheet.correctedReturnBand' : 'sheet.correctedBand')}{' '}
            <BillLink number={view.correction.replaces.number} className={cn(link, 'normal-case')} />
          </p>
        )}
      </header>

      <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-2.5 border-b border-paper-rule py-3.5 sm:grid-cols-3">
        {[
          [s(t, 'sheet.facts.number'), <span className="font-mono text-sm">{b.number}</span>],
          [s(t, 'sheet.facts.date'), dates.dateTime(b.createdAt)],
          [s(t, 'sheet.facts.counter'), s(t, 'sheet.counterTier', { device: b.device, tier: b.priceTier })],
          [
            s(t, 'sheet.facts.customer'),
            b.customer ? (
              <a href={href.customer(b.customer.id)} className={link}>
                {b.customer.name} ({b.customer.code})
              </a>
            ) : b.walkinPhone ? (
              s(t, 'walkInPhone', { phone: b.walkinPhone })
            ) : (
              s(t, 'walkIn')
            ),
          ],
          // Held first by somebody (W2-71, D-180): the sales reports count it for them.
          [
            s(t, 'sheet.facts.salesman'),
            b.held === null ? (
              b.salesman
            ) : (
              <>
                <a href={href.heldBill(b.held.id)} className={link}>
                  {b.held.by === b.salesman ? b.salesman : s(t, 'sheet.heldBy', { name: b.held.by })}
                </a>
                {b.held.by !== b.salesman && ` · ${s(t, 'sheet.billedBy', { name: b.salesman })}`}
              </>
            ),
          ],
          [s(t, 'sheet.facts.businessDate'), day(b.businessDate)],
        ].map(([label, value], i) => (
          <div key={i} className="flex min-w-0 flex-col gap-px">
            <dt className="text-[11.5px] font-semibold tracking-[.06em] text-paper-muted uppercase">
              {label}
            </dt>
            <dd className="m-0 font-semibold">{value}</dd>
          </div>
        ))}
      </dl>

      <table aria-label={s(t, 'sheet.lines')} className="mt-1.5 w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-paper-rule text-start">
            <th className={cn(head, 'w-[1%] text-start text-paper-muted')}>{s(t, 'sheet.head.no')}</th>
            <th className={cn(head, 'text-start')}>{s(t, 'sheet.head.code')}</th>
            <th className={cn(head, 'w-2/5 text-start')}>{s(t, 'sheet.head.description')}</th>
            <th className={cn(head, 'text-end')}>{s(t, 'sheet.head.qty')}</th>
            <th className={cn(head, 'text-start')}>{s(t, 'sheet.head.unit')}</th>
            <th className={cn(head, 'text-end')}>{s(t, 'sheet.head.rate')}</th>
            {disc && <th className={cn(head, 'text-end')}>{s(t, 'sheet.head.discount')}</th>}
            <th className={cn(head, 'text-end')}>{s(t, 'sheet.head.amount')}</th>
            {withCost && (
              <>
                <th className={cn(head, 'border-s border-dashed border-paper-hair bg-paper-tint text-end')}>
                  {s(t, 'sheet.head.cost')}
                </th>
                <th className={cn(head, 'bg-paper-tint text-end')}>{s(t, 'sheet.head.profit')}</th>
              </>
            )}
          </tr>
        </thead>
        <tbody className="[&>tr:last-child>td]:border-paper-rule">
          {view.lines.map((l) => {
            const off = discountOf(l);
            return (
              <tr key={l.lineNo}>
                <td className={cn(cell, 'text-paper-muted')}>{l.lineNo}</td>
                <td className={cn(cell, 'font-mono text-[12.5px] whitespace-nowrap')}>
                  <a href={href.item(l.itemId)} className={link}>
                    {l.code}
                  </a>
                </td>
                <td className={cell}>
                  {itemName(l)}
                  {l.returned && (
                    <span className="text-paper-muted">
                      {' · '}
                      {s(t, 'sheet.returnedLine', {
                        reason: s(t, `returnReasons.${l.returned.reason}`),
                        condition: s(t, `conditions.${l.returned.condition}`),
                      })}
                    </span>
                  )}
                </td>
                <td className={cn(cell, num)}>{qtyText(l.qty)}</td>
                <td className={cn(cell, 'text-[12.5px] text-paper-muted')}>{l.unit}</td>
                <td className={cn(cell, num)}>{money(rateOf(l))}</td>
                {disc && <td className={cn(cell, num)}>{off === null ? '' : money(off)}</td>}
                <td className={cn(cell, num, 'font-semibold')}>{money(l.amount)}</td>
                {withCost && (
                  <>
                    <td className={cn(cell, num, costCell, 'border-s border-dashed border-s-paper-hair')}>
                      {l.noCost ? s(t, 'sheet.noCostYet') : l.cost === null ? '' : money(l.cost)}
                    </td>
                    <td className={cn(cell, num, costCell, 'font-semibold text-paper-good')}>
                      {l.profit === null ? '' : money(l.profit)}
                    </td>
                  </>
                )}
              </tr>
            );
          })}
          {/* Labour Charges (W2-39, D-149): after the items, by fitter; the fitter's money, not the shop's sales. */}
          {view.labour.map((l) => (
            <tr key={`labour-${l.lineNo}`}>
              <td className={cn(cell, 'text-paper-muted')}>{l.lineNo}</td>
              <td className={cell} />
              <td className={cell}>
                {l.fitterName === null
                  ? s(t, 'sheet.labour')
                  : s(t, 'sheet.labourOf', { fitter: l.fitterName })}
                {l.amount < 0 && (
                  <span className="text-paper-muted">{` · ${s(t, 'sheet.labourRefunded')}`}</span>
                )}
              </td>
              {empty(disc ? 4 : 3)}
              <td className={cn(cell, num, 'font-semibold')}>{money(l.amount)}</td>
              {withCost && (
                <>
                  <td className={cn(cell, costCell, 'border-s border-dashed border-s-paper-hair')} />
                  <td className={cn(cell, costCell)} />
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {/* The bill's own note (W2-75, D-184), as on paper; a correction's Details stay in the banner. */}
      {(b.note ?? null) !== null && (
        <p dir="auto" className="m-0 mt-3 px-2 text-[13.5px] leading-[1.45] wrap-anywhere">
          <strong dir="ltr" className="font-bold">
            {s(t, 'sheet.note')}
          </strong>{' '}
          {b.note}
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 pt-4 sm:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-1.5 self-end">
          {b.code !== null && (
            <>
              {/* The counter's own bars (packages/print, D-146), on screen only: an A4 copy carries no code the cash
                  desk could scan (D-125, plan question 1). */}
              <div
                data-slot="bill-code"
                aria-hidden="true"
                className="h-12 w-[212px] print:hidden [&_svg]:size-full"
                dangerouslySetInnerHTML={{ __html: code128Svg(b.code, SCREEN_BARS) }}
              />
              <p className="m-0 font-mono text-xs tracking-[.04em]">{b.code}</p>
            </>
          )}
          <p className="m-0 mt-1.5 max-w-[46ch] text-xs text-paper-muted">
            {view.sheet.policy ?? s(t, 'sheet.policy')}
          </p>
        </div>
        <dl className="m-0 flex flex-col">
          <Total label={s(t, 'sheet.subtotal')} value={money(totals.subtotal)} />
          {totals.returned !== null && (
            <Total label={s(t, 'sheet.returned')} value={money(totals.returned)} />
          )}
          {totals.discount !== null && (
            <Total label={s(t, 'sheet.discount')} value={money(totals.discount)} />
          )}
          {totals.rounding !== null && (
            <Total label={s(t, 'sheet.rounding')} value={money(totals.rounding)} />
          )}
          {totals.tax !== null && <Total label={s(t, 'sheet.tax')} value={money(totals.tax)} />}
          <Total
            label={<span className="text-paper-ink">{s(t, 'sheet.total')}</span>}
            value={money(totals.total)}
            className="my-1.5 border-y-2 border-paper-rule py-2 text-[19px] font-bold"
          />
          {view.payments.map((p, i) => (
            <Total
              key={i}
              label={p.reference ? `${methodLabel(p)} · ${p.reference}` : methodLabel(p)}
              value={money(p.amount)}
            />
          ))}
          {view.correction?.paidBefore && (
            <>
              <Total
                label={`${s(t, isReturn ? 'sheet.refundedOn' : 'sheet.paidOn', { number: view.correction.paidBefore.number })} (${view.correction.paidBefore.payments.map((p) => p.name).join(', ')})`}
                value={money(view.correction.paidBefore.total)}
                className="mt-1.5 border-t border-dashed border-paper-hair pt-2.5"
              />
              {view.correction.cashDue !== 0 && (
                <Total
                  label={
                    <span className="font-bold text-paper-ink">
                      {s(
                        t,
                        view.correction.cashDue > 0
                          ? isReturn
                            ? 'sheet.toCollect'
                            : 'sheet.toPayNow'
                          : isReturn
                            ? 'sheet.toRefund'
                            : 'sheet.givenBack',
                      )}
                    </span>
                  }
                  value={money(Math.abs(view.correction.cashDue))}
                  className="font-bold"
                />
              )}
            </>
          )}
          {refund && (
            <Total
              label={
                <span className="font-bold text-paper-ink">
                  {refund.kind === 'desk'
                    ? s(t, 'sheet.refundAtDesk', { amount: money(refund.amount) })
                    : refund.kind === 'account'
                      ? s(t, 'sheet.creditedToAccount')
                      : s(t, 'sheet.refundedBy', { method: refund.method })}
                </span>
              }
              value={money(refund.amount)}
              className="font-bold"
            />
          )}
          {cash && (
            <>
              <Total
                label={s(t, 'sheet.cashReceived')}
                value={money(cash.received)}
                className="mt-1.5 border-t border-dashed border-paper-hair pt-2.5"
              />
              <Total
                label={<span className="font-bold text-paper-ink">{s(t, 'sheet.change')}</span>}
                value={money(cash.change)}
                className="font-bold"
              />
            </>
          )}
        </dl>
      </div>

      {withCost && view.cost && (
        <div
          role="note"
          className="mt-4.5 flex flex-wrap gap-x-6 gap-y-1.5 rounded-md bg-paper-tint px-3.5 py-2.5 text-[13px] text-paper-muted"
        >
          <span>
            {s(t, 'cost')} <strong className="text-paper-ink tabular-nums">{money(view.cost.cost)}</strong>
          </span>
          <span>
            {s(t, 'profit')}{' '}
            <strong className="text-paper-ink tabular-nums">
              {money(view.cost.profit)}
              {view.cost.marginBp !== null && ` · ${marginText(view.cost.marginBp, view.money.locale)}`}
            </strong>
          </span>
          <span>{s(t, 'sheet.lineProfitNote')}</span>
        </div>
      )}

      {b.status === 'voided' && (
        <div className="pointer-events-none absolute inset-x-0 top-[46%] mx-auto w-fit -translate-y-1/2 -rotate-[18deg] rounded-[10px] border-[5px] border-paper-stamp px-7 py-1.5 font-display text-[92px] leading-none font-bold tracking-[.12em] text-paper-stamp">
          {s(t, 'sheet.void')}
        </div>
      )}
    </article>
  );
}

/** A margin in basis points as the shop writes a percent with one decimal: 4546 → 45.5%. */
function marginText(bp: number, locale: string): string {
  return `${(bp / 100).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

/** A label over its value, one line of a side panel. */
const KeyValue = ({ label, children, big }: { label: string; children: ReactNode; big?: boolean }) => (
  <div className="flex justify-between gap-3 border-b border-line py-[7px] last:border-b-0 last:pb-0">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className={cn('m-0 text-end font-medium tabular-nums', big && 'text-lg font-bold')}>{children}</dd>
  </div>
);

export const SidePanel = ({ label, children }: { label: string; children: ReactNode }) => (
  <Panel
    aria-label={label}
    title={label}
    className="px-0 pb-3.5 text-sm [&>*:not(h2)]:mx-3.5 print:break-inside-avoid"
  >
    {children}
  </Panel>
);

function CostPanel({ view }: { view: BillView }) {
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  const c = view.cost!;
  const sales = view.lines.reduce((total, l) => total + l.lineTotal, 0);
  return (
    <SidePanel label={s(t, 'costProfit')}>
      <dl className="m-0 flex flex-col">
        <KeyValue label={s(t, 'sheet.sales')}>{money(sales)}</KeyValue>
        <KeyValue label={s(t, 'cost')}>{money(c.cost)}</KeyValue>
        <KeyValue label={s(t, 'profit')} big>
          {money(c.profit)}
          {c.marginBp !== null && (
            <span className="ms-1.5 inline-flex rounded-full bg-ok-soft px-[7px] text-xs font-semibold text-ok">
              {marginText(c.marginBp, view.money.locale)}
            </span>
          )}
        </KeyValue>
      </dl>
      {c.noCostLines > 0 && (
        <p className="m-0 mt-2.5 rounded-lg bg-warn-soft px-2.5 py-2 text-[12.5px] text-warn">
          {s(t, 'noCostNote', { count: c.noCostLines })}
        </p>
      )}
    </SidePanel>
  );
}

function HandoverPanel({ view }: { view: BillView }) {
  const dates = useDates();
  const { t } = useTranslation();
  const h = view.handover;
  const money = (minor: number) => formatMoney(minor, view.money);
  const chain = view.handovers ?? [];
  // A corrected bill (W2-50): every handover of its versions, the first the bill's, each later one a difference.
  if (view.correction && chain.length > 0)
    return (
      <SidePanel label={s(t, 'handover')}>
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {chain.map((x, i) => (
            <li key={x.number} className="flex flex-col gap-0.5">
              <span className="flex justify-between gap-3">
                <span>
                  <span className="font-mono">{x.number}</span>
                  {i > 0 && <span className="ms-2 text-muted-foreground">{s(t, 'sheet.difference')}</span>}
                </span>
                <span className="tabular-nums">{money(x.kind === 'payout' ? -x.amount : x.amount)}</span>
              </span>
              <span className="text-[12.5px] text-muted-foreground">
                {x.billNumber} · {s(t, 'sheet.deskBy', { desk: x.desk, cashier: x.cashier })} ·{' '}
                {dates.dateTime(x.at)}
              </span>
            </li>
          ))}
        </ul>
        {h.status === 'pending' && (
          <p className="m-0 mt-2 text-muted-foreground">{s(t, 'handoverStates.pending')}</p>
        )}
      </SidePanel>
    );
  return (
    <SidePanel label={s(t, 'handover')}>
      {h.status === 'received' || h.status === 'paid_out' ? (
        <dl className="m-0 flex flex-col">
          <KeyValue label={s(t, 'sheet.handoverNumber')}>
            <span className="font-mono">{h.number}</span>
          </KeyValue>
          <KeyValue label={s(t, 'sheet.desk')}>
            {s(t, 'sheet.deskBy', { desk: h.desk ?? '', cashier: h.cashier ?? '' })}
          </KeyValue>
          <KeyValue label={s(t, h.status === 'received' ? 'sheet.receivedAt' : 'sheet.paidOutAt')}>
            {h.at === null ? '' : dates.dateTime(h.at)}
          </KeyValue>
        </dl>
      ) : (
        <p className="m-0 text-muted-foreground">{s(t, `handoverStates.${h.status}`)}</p>
      )}
    </SidePanel>
  );
}

/** Each line's approvals and the bill discount's, then the others (credit limit, no-receipt return, void…). */
function ApprovalsPanel({ view }: { view: BillView }) {
  const dates = useDates();
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  const kindOf = (kind: string) => s(t, `approvalKinds.${kind}`, { defaultValue: kind });
  const items: { what: string; a: BillApprovalView }[] = [
    ...view.lines.flatMap((l) =>
      l.approvals.map((a) => ({
        what: s(t, 'sheet.lineApproval', { no: l.lineNo, kind: kindOf(a.kind) }),
        a,
      })),
    ),
    ...view.billApprovals.map((a) => ({
      what: s(t, 'sheet.billDiscountApproval', { amount: money(view.totals.billDiscount) }),
      a,
    })),
    ...view.related.approvals.map((a) => ({ what: kindOf(a.kind), a })),
  ];
  if (items.length === 0) return null;
  return (
    <SidePanel label={s(t, 'sheet.approvals')}>
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {items.map(({ what, a }, i) => (
          <li key={i} className="flex flex-col gap-0.5">
            <strong className="font-semibold">{what}</strong>
            <span className="text-[12.5px] text-muted-foreground">
              {s(t, 'sheet.approvalDetail', {
                reason: s(t, `reasons.${a.reason}`, { defaultValue: a.reason }),
                by: a.approvedBy,
                at: dates.dateTime(a.at),
              })}
            </span>
          </li>
        ))}
      </ul>
    </SidePanel>
  );
}

function HistoryPanel({ view }: { view: BillView }) {
  const dates = useDates();
  const day = useDay();
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  const b = view.bill;
  const h = view.handover;
  const r = view.related;
  const v = view.void;
  const link = 'font-mono text-[13px] font-semibold text-ink';
  return (
    <SidePanel label={s(t, 'sheet.history')}>
      <Timeline>
        <TimelineEvent
          tone="ok"
          title={s(t, 'sheet.events.sold', { device: b.device })}
          detail={s(t, 'sheet.events.soldDetail', { at: dates.dateTime(b.createdAt), salesman: b.salesman })}
        />
        {r.returnOf && (
          <TimelineEvent
            title={
              <>
                {s(t, 'sheet.events.returnOf')} <BillLink number={r.returnOf} className={link} />
              </>
            }
          />
        )}
        {r.reissueOf && (
          <TimelineEvent
            title={
              <>
                {s(t, 'sheet.events.reissueOf')} <BillLink number={r.reissueOf} className={link} />
              </>
            }
          />
        )}
        {view.correction?.replaces && (
          <TimelineEvent
            title={
              <>
                {s(t, 'sheet.events.correctedFrom')}{' '}
                <BillLink number={view.correction.replaces.number} className={link} />
              </>
            }
            detail={s(t, 'sheet.events.correctedFromDetail', {
              at: view.correction.at === null ? '' : dates.dateTime(view.correction.at),
              reason: reasonWords(t, view.correction.reason),
              by: view.correction.by ?? '',
            })}
          />
        )}
        {(h.status === 'received' || h.status === 'paid_out') && (
          <TimelineEvent
            tone="ok"
            title={s(t, h.status === 'received' ? 'sheet.events.received' : 'sheet.events.paidOut', {
              desk: h.desk ?? '',
            })}
            detail={s(t, 'sheet.events.handoverDetail', {
              at: h.at === null ? '' : dates.dateTime(h.at),
              cashier: h.cashier ?? '',
            })}
          />
        )}
        {h.status === 'pending' && <TimelineEvent title={s(t, 'sheet.events.pending')} />}
        {r.journal ? (
          <TimelineEvent
            title={s(t, 'sheet.events.posted')}
            detail={s(t, 'sheet.events.postedDetail', { number: r.journal })}
          />
        ) : (
          <TimelineEvent title={s(t, 'sheet.events.notPosted')} />
        )}
        {r.returns.map((x) => (
          <TimelineEvent
            key={x.number}
            title={
              <>
                {s(t, 'sheet.events.returnedOn')} <BillLink number={x.number} className={link} />
              </>
            }
            detail={
              <>
                {s(t, 'sheet.events.returnedDetail', { date: day(x.date), total: money(x.total) })}
                {x.status === 'voided' && (
                  <>
                    {' '}
                    <StatusChip tone="bad">{s(t, 'status.voided')}</StatusChip>
                  </>
                )}
              </>
            }
          />
        ))}
        {v && (
          <TimelineEvent
            tone="bad"
            title={s(t, 'sheet.events.voided', { number: v.number ?? '' })}
            detail={s(t, 'sheet.events.voidedDetail', {
              at: v.at === null ? '' : dates.dateTime(v.at),
              reason: v.reason ? s(t, `voidReasons.${v.reason}`) : '',
              by: v.approvedBy ?? '',
            })}
          />
        )}
        {view.correction?.replacedBy && (
          <TimelineEvent
            title={
              <>
                {s(t, 'sheet.events.correctedAs')}{' '}
                <BillLink number={view.correction.replacedBy.number} className={link} />
              </>
            }
          />
        )}
        {v?.reissue && (
          <TimelineEvent
            title={
              <>
                {s(t, 'sheet.events.reissuedAs')} <BillLink number={v.reissue} className={link} />
              </>
            }
          />
        )}
      </Timeline>
    </SidePanel>
  );
}

/** A correction's reason: a bill's, or one only a return has (W2-54: Wrong condition). */
const reasonWords = (t: TFunction, reason: string | null) =>
  reason
    ? t(`correctBill.reasons.${reason}`, {
        defaultValue: t(`correctReturn.reasons.${reason}`, { defaultValue: reason }),
      })
    : '';

/** Problems that make "Correct this bill" or "Correct this return" no question at all: the button isn't shown. */
const NOT_OFFERED = new Set(['not_permitted', 'not_current', 'voided', 'kind']);

/**
 * Correct this bill (W2-50, D-159): for the owner and managers (canCorrect is null for anyone else). A bill that
 * can't be corrected for now (a return from it, its cash not at the desk yet, too old) shows the button greyed, its
 * reason in a tooltip on hover or focus (W2-52). A disabled button takes neither, so the tooltip hangs on a focusable
 * wrapper around it.
 */
function CorrectButton({ view }: { view: BillView }) {
  const { t } = useTranslation();
  const can = view.canCorrect;
  if (!can || can.problems.some((p) => NOT_OFFERED.has(p))) return null;
  // A return or exchange is corrected on the same page, in its own words (W2-54).
  const isReturn = view.bill.kind !== 'sale';
  const label = s(t, isReturn ? 'correctReturn' : 'correct');
  const words = isReturn ? 'correctReturn.problems' : 'correctBill.problems';
  if (can.problems.length === 0)
    return (
      <Button asChild variant="outline">
        <a href={href.correctBill(view.bill.number)}>
          <PencilLine aria-hidden="true" className="size-4" />
          {label}
        </a>
      </Button>
    );
  const why = can.problems.map((p) => t(`${words}.${p}`, { days: '', number: '' })).join(' ');
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            className="inline-flex rounded-lg focus-visible:ring-[3px] focus-visible:ring-glow"
          >
            <Button variant="outline" disabled icon={PencilLine}>
              {label}
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent sideOffset={6} className="flex max-w-80 flex-col items-start gap-0.5 text-start">
          <strong className="font-semibold">{s(t, 'cannotCorrectTitle')}</strong>
          <span>{why}</span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** The amber line above a corrected bill, or above the version a correction replaced. */
function CorrectionBanner({ view }: { view: BillView }) {
  const dates = useDates();
  const { t } = useTranslation();
  const c = view.correction!;
  const link = 'font-mono font-semibold text-warn underline underline-offset-[3px]';
  if (c.replacedBy)
    return (
      <div role="status" className="rounded-xl border border-warn bg-warn-soft px-4 py-3 text-sm">
        <p className="m-0">
          <strong>{s(t, view.bill.kind === 'sale' ? 'replacedBy' : 'returnReplacedBy')}</strong>{' '}
          <BillLink number={c.replacedBy.number} className={link} />.{' '}
          <span className="text-muted-foreground">{s(t, 'replacedByRest')}</span>
        </p>
      </div>
    );
  if (!c.replaces) return null;
  return (
    <div role="status" className="rounded-xl border border-warn bg-warn-soft px-4 py-3 text-sm">
      <p className="m-0">
        <strong>{s(t, 'correctionOf')}</strong> <BillLink number={c.replaces.number} className={link} />{' '}
        {s(t, c.note ? 'correctionOfRestNote' : 'correctionOfRest', {
          at: c.at === null ? '' : dates.dateTime(c.at),
          reason: reasonWords(t, c.reason),
          note: c.note ?? '',
          by: c.by ?? '',
        })}
      </p>
    </div>
  );
}
