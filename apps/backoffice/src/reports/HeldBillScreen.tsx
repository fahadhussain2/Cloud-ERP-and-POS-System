import type { HeldBillEvent, HeldBillView, HeldTakenOff } from '@erp/contracts';
import { Alert, AlertDescription, cn, formatMoney, PageHeader, Panel } from '@erp/ui';
import { Printer, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { qtyText } from '../catalog/data';
import { href } from '../router';
import { Button, LoadError, LoadingNote, Skeleton, useDates, useLoad } from '../ui';
import { Timeline, TimelineEvent } from '../ui/Timeline';
import { SidePanel } from './BillScreen';
import { usePrintInfo } from './frame/ReportFrame';
import { heldCustomer, heldName, HeldStatusChip, reasonText, s } from './held-words';
import { HeldDeleteDialog } from './HeldDeleteDialog';

// One held bill (W2-71, D-180, the owner's mockup): on a sheet like a bill's, marked as none, with what is on it now
// (or was when it was last held), the prices that changed since, and its history: who held, recalled, changed, billed
// or deleted it, where, and what came off. Read only, but for an owner's Delete.

export function HeldBillScreen({
  api,
  id,
  permissions,
}: {
  api: Api;
  id: string;
  permissions: readonly string[];
}) {
  const { t } = useTranslation();
  const dates = useDates();
  const who = usePrintInfo();
  const [version, setVersion] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const load = useLoad<HeldBillView>(api, `/api/reports/held-bills/${encodeURIComponent(id)}`, version);
  const view = load.data;
  const [printedAt, setPrintedAt] = useState(() => new Date());
  useEffect(() => {
    const stamp = () => setPrintedAt(new Date());
    window.addEventListener('beforeprint', stamp);
    return () => window.removeEventListener('beforeprint', stamp);
  }, []);
  const refresh = () => setVersion((v) => v + 1);
  const waits = view !== null && !view.bill.open && !view.bill.billed && !view.bill.deleted;
  const mayDelete = waits && permissions.includes('pos.held.delete');

  return (
    <>
      {view && (
        <div data-slot="print-header" className="hidden print:block">
          <p className="m-0 text-lg font-bold">{who.shopName}</p>
          <p className="m-0 text-base font-semibold">
            {s(t, 'sheet.printTitle', { name: heldName(t, view.bill) })}
          </p>
          <p className="m-0 text-xs">
            {t('reports.frame.printedBy', { name: who.userName, at: dates.dateTime(printedAt) })}
          </p>
        </div>
      )}
      <div className="print:hidden">
        <PageHeader
          eyebrow={
            <a
              href={href.heldBills}
              className="text-sm font-medium text-muted-foreground underline-offset-4 hover:underline"
            >
              ← {t('nav.heldBills')}
            </a>
          }
          title={
            view ? (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span>{heldName(t, view.bill)}</span>
                <span className="font-sans text-sm">
                  <HeldStatusChip row={view.bill} now={view.at} />
                </span>
              </span>
            ) : (
              s(t, 'sheet.title')
            )
          }
          actions={
            <>
              {mayDelete && (
                <Button type="button" variant="outline" icon={Trash2} onClick={() => setDeleting(true)}>
                  {s(t, 'delete.action')}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                icon={RefreshCw}
                onClick={refresh}
                disabled={load.loading}
              >
                {s(t, 'refresh')}
              </Button>
              <Button type="button" icon={Printer} onClick={() => window.print()} disabled={view === null}>
                {t('reports.frame.print')}
              </Button>
            </>
          }
        />
      </div>
      {load.failure?.status === 404 ? (
        <Alert variant="destructive">
          <AlertDescription>{s(t, 'sheet.notFound')}</AlertDescription>
        </Alert>
      ) : load.failure ? (
        <LoadError what={s(t, 'sheet.title')} onRetry={load.retry} />
      ) : view ? (
        <div className="grid grid-cols-1 items-start gap-5 min-[1100px]:grid-cols-[minmax(0,1fr)_340px] print:block">
          <div className="min-w-0 overflow-x-auto rounded-md print:overflow-visible">
            <Sheet view={view} />
          </div>
          <aside className="flex min-w-0 flex-col gap-4 print:mt-4">
            {view.prices.length > 0 && <PricesPanel view={view} />}
            <HistoryPanel view={view} />
          </aside>
        </div>
      ) : (
        load.shown && (
          <Panel aria-busy="true" className="flex flex-col gap-3 p-6">
            <LoadingNote />
            <Skeleton className="h-8 w-1/3" />
            <Skeleton soft className="w-5/6" />
            <Skeleton soft className="w-2/3" />
            <Skeleton soft className="w-3/4" />
          </Panel>
        )
      )}
      {deleting && view && (
        <HeldDeleteDialog
          api={api}
          bill={view.bill}
          money={view.money}
          onClose={() => setDeleting(false)}
          onOver={() => {
            setDeleting(false);
            refresh();
          }}
        />
      )}
    </>
  );
}

function Sheet({ view }: { view: HeldBillView }) {
  const { t } = useTranslation();
  const dates = useDates();
  const money = (minor: number) => formatMoney(minor, view.money);
  const b = view.bill;
  const head = 'px-2 py-2.5 text-[11.5px] font-bold tracking-[.06em] whitespace-nowrap uppercase';
  const cell = 'border-b border-paper-hair px-2 py-2.5 align-top';
  const num = 'text-end whitespace-nowrap tabular-nums';
  const link = 'underline decoration-paper-hair underline-offset-[3px] hover:decoration-current';
  const facts: [string, ReactNode][] = [
    [
      'customer',
      b.customer ? (
        <a href={href.customer(b.customer.id)} className={link}>
          {heldCustomer(t, b)}
        </a>
      ) : (
        heldCustomer(t, b)
      ),
    ],
    ['heldBy', b.heldBy],
    [
      'counter',
      view.tier === null ? b.heldOn : s(t, 'sheet.counterTier', { counter: b.heldOn, tier: view.tier }),
    ],
    ['heldAt', dates.dateTime(b.heldAt)],
    [
      'pickList',
      b.pickListAt === null
        ? s(t, 'sheet.notPrinted')
        : s(t, 'sheet.printedAt', { at: dates.dateTime(b.pickListAt) }),
    ],
    [
      'lastRecalled',
      view.lastRecalled
        ? s(t, 'sheet.recalledAt', {
            at: dates.dateTime(view.lastRecalled.at),
            by: view.lastRecalled.by,
            counter: view.lastRecalled.on,
          })
        : s(t, 'sheet.never'),
    ],
  ];
  // What came off, as on the counter's list with prices and on the bill (W2-73, D-182, D-139): only when something did.
  const withDisc = view.lines.some((l) => l.discount !== null);
  const columns: [string, boolean][] = [
    ['no', false],
    ['code', false],
    ['description', false],
    ['rack', false],
    ['qty', true],
    ['unit', false],
    ['rate', true],
    ...(withDisc ? [['discount', true] as [string, boolean]] : []),
    ['amount', true],
  ];
  const f = view.figures;
  const labour = view.labour.map((l): [string, number] => [
    s(t, 'sheet.labourOf', { fitter: l.fitter }),
    l.amount,
  ]);
  const totals: [string, number][] = f
    ? [
        ...labour,
        [s(t, 'sheet.subtotal'), f.subtotal],
        ...(['returned', 'discount', 'rounding'] as const).flatMap((row): [string, number][] =>
          f[row] === 0 ? [] : [[s(t, `sheet.${row}`), f[row]]],
        ),
      ]
    : [
        [s(t, 'sheet.itemsTotal'), view.lines.reduce((n, l) => n + l.amount, 0)],
        ...labour,
        ...(view.other === 0 ? [] : [[s(t, 'sheet.other'), view.other] as [string, number]]),
      ];
  return (
    <article
      aria-label={s(t, 'sheet.label', { name: heldName(t, b) })}
      className="bill-sheet relative min-w-[720px] overflow-hidden rounded-md border border-line bg-paper px-10 pt-9 pb-8 text-paper-ink shadow-panel print:min-w-0 print:border-0 print:p-0 print:shadow-none"
    >
      <header className="flex flex-col items-center gap-0.5 border-b-2 border-paper-rule pb-4 text-center">
        <h2 className="m-0 font-display text-[34px] leading-[1.05] font-bold tracking-[.08em] uppercase">
          {view.shopName}
        </h2>
        <p className="m-0 mt-2.5 rounded border-[1.5px] border-dashed border-paper-rule px-3.5 py-0.5 text-[13px] font-bold tracking-[.14em] uppercase">
          {s(t, 'sheet.band')}
        </p>
        <p className="m-0 mt-1 text-[13px] text-paper-muted">{s(t, 'sheet.notABill')}</p>
      </header>
      <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-2.5 border-b border-paper-rule py-3.5 sm:grid-cols-3">
        {facts.map(([key, value]) => (
          <div key={key} className="flex min-w-0 flex-col gap-px">
            <dt className="text-[11.5px] font-semibold tracking-[.06em] text-paper-muted uppercase">
              {s(t, `sheet.facts.${key}`)}
            </dt>
            <dd className="m-0 font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <table aria-label={s(t, 'sheet.lines')} className="mt-1.5 w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-paper-rule">
            {columns.map(([c, end]) => (
              <th key={c} scope="col" className={cn(head, end ? 'text-end' : 'text-start')}>
                {s(t, `sheet.head.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&>tr:last-child>td]:border-paper-rule">
          {view.lines.map((l, i) => (
            <tr key={i}>
              <td className={cn(cell, 'text-paper-muted')}>{i + 1}</td>
              <td className={cn(cell, 'font-mono text-[12.5px] whitespace-nowrap')}>
                <a href={href.item(l.itemId)} className={link}>
                  {l.code}
                </a>
              </td>
              <td className={cell}>{l.name}</td>
              <td className={cn(cell, 'whitespace-nowrap', l.bin === null && 'text-paper-muted')}>
                {l.bin ?? s(t, 'sheet.noRack')}
              </td>
              <td className={cn(cell, num)}>{qtyText(l.qty)}</td>
              <td className={cn(cell, 'text-[12.5px] text-paper-muted')}>{l.unit}</td>
              <td className={cn(cell, num)}>{money(l.rate)}</td>
              {withDisc && <td className={cn(cell, num)}>{l.discount === null ? '' : money(l.discount)}</td>}
              <td className={cn(cell, num, 'font-semibold')}>{money(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid grid-cols-1 gap-6 pt-4 sm:grid-cols-[minmax(0,1fr)_300px]">
        <p className="m-0 max-w-[44ch] self-end text-[13px] text-paper-muted">
          {b.billed ? (
            <>
              {s(t, 'sheet.billedAs')}{' '}
              <a href={href.bill(b.billed.number)} className={cn(link, 'font-mono')}>
                {b.billed.number}
              </a>
              {`, ${money(b.billed.total)}.`}
            </>
          ) : (
            s(t, b.deleted ? 'sheet.wasDeleted' : 'sheet.notSold')
          )}
        </p>
        <dl className="m-0 text-sm">
          {totals.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3 py-1 tabular-nums">
              <dt className="text-paper-muted">{label}</dt>
              <dd className="m-0 text-end whitespace-nowrap">{money(value)}</dd>
            </div>
          ))}
          <div className="mt-1 flex justify-between gap-3 border-t-2 border-paper-rule pt-2 text-lg font-bold tabular-nums">
            {/* Nothing is paid while it waits; once it is over, its last total is what it was. */}
            <dt>{s(t, b.billed || b.deleted ? 'col.total' : 'sheet.estimated')}</dt>
            <dd className="m-0 text-end whitespace-nowrap">{money(view.total)}</dd>
          </div>
        </dl>
      </div>
    </article>
  );
}

function PricesPanel({ view }: { view: HeldBillView }) {
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  return (
    <SidePanel label={s(t, 'sheet.prices')}>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {view.prices.map((p, i) => (
          <li key={i} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate font-mono text-[12.5px]" title={p.name}>
              {p.code}
            </span>
            <span className="whitespace-nowrap tabular-nums">
              <s className="text-muted-foreground">{money(p.was)}</s> <b>{money(p.now)}</b>
            </span>
          </li>
        ))}
      </ul>
      <p className="m-0 text-[12.5px] text-muted-foreground">{s(t, 'sheet.pricesNote')}</p>
    </SidePanel>
  );
}

function HistoryPanel({ view }: { view: HeldBillView }) {
  const { t } = useTranslation();
  const dates = useDates();
  const money = (minor: number) => formatMoney(minor, view.money);
  const titleOf = (e: HeldBillEvent) => {
    if (e.kind === 'held') return s(t, e.again ? 'event.heldAgain' : 'event.held');
    if (e.kind === 'recalled')
      return s(t, e.tookOver ? 'event.takenOver' : 'event.recalled', { counter: e.on });
    if (e.kind === 'billed')
      return s(t, e.again ? 'event.billedAgain' : 'event.billed', { number: e.number });
    if (e.kind === 'deleted') return s(t, e.refused ? 'event.deleteRefused' : 'event.deleted');
    return s(t, `event.${e.kind}`);
  };
  const offText = (o: HeldTakenOff) => {
    if (o.kind === 'labour')
      return s(t, o.after === 0 ? 'off.labourGone' : 'off.labour', {
        fitter: o.name,
        before: money(o.before),
        after: money(o.after),
      });
    return s(t, o.after === 0 ? 'off.itemGone' : 'off.item', {
      name: o.name,
      before: qtyText(o.before),
      after: qtyText(o.after),
      unit: o.unit ?? '',
    });
  };
  // Parts may have left the shelf with the list: said when something came off after it was printed.
  const printedAt = view.bill.pickListAt;
  const look =
    printedAt !== null &&
    view.history.some((e) => e.takenOff.some((o) => o.kind === 'item') && e.at > printedAt);
  return (
    <SidePanel label={s(t, 'sheet.history')}>
      <Timeline>
        {view.history.flatMap((e) => {
          const at = `${dates.dateTime(e.at)} · ${e.by}, ${e.on ?? s(t, 'backOffice')}`;
          return [
            ...(e.takenOff.length > 0
              ? [
                  <TimelineEvent
                    key={`${e.id}-off`}
                    tone="bad"
                    title={s(t, 'event.takenOff', { count: e.takenOff.length })}
                    detail={
                      <>
                        {e.takenOff.map((o, i) => (
                          <span key={i} className="block">
                            {offText(o)}
                          </span>
                        ))}
                        {at}
                      </>
                    }
                  />,
                ]
              : []),
            <TimelineEvent
              key={e.id}
              tone={
                e.kind === 'billed' || (e.kind === 'held' && !e.again)
                  ? 'ok'
                  : e.kind === 'deleted'
                    ? 'bad'
                    : undefined
              }
              title={titleOf(e)}
              detail={
                <>
                  {e.reason !== null && <span className="block">{reasonText(t, e.reason, e.note)}</span>}
                  {e.approvedBy !== null && (
                    <span className="block">{s(t, 'event.approvedBy', { name: e.approvedBy })}</span>
                  )}
                  {at}
                </>
              }
            />,
          ];
        })}
      </Timeline>
      {look && <p className="m-0 text-[12.5px] text-muted-foreground">{s(t, 'sheet.checkShelf')}</p>}
    </SidePanel>
  );
}
