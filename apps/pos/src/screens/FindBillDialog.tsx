import type { CounterBillView } from '@erp/contracts';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  formatMoney,
  Input,
  KeyBar,
  moveSelection,
  OptionList,
  type KeyHint,
  type MoneyFormat,
} from '@erp/ui';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import {
  sheetFromDocument,
  sheetFromSummary,
  sheetFromView,
  type BillSheetModel,
  type SheetHead,
  type SheetNames,
} from '../bill/bill-sheet';
import { BillSheet } from '../bill/BillSheet';
import type { Counter } from '../counter';
import type { FindBillDetail, FindBillRow } from '../db/find-bill';

// Find bill (`Alt+P`, W2-49 plan part B, D-158, POS spec §21, the owner's mockup of 15 Dec): any counter's bill of the
// branch's last 90 days, found as `F3` finds one, plus a customer's name or code; today's bills of every counter with
// nothing typed. Enter opens it as an invoice: this counter's own document, else the server's whole bill (5 seconds at
// most), else the pulled summary (*Offline · summary only*). P prints a marked copy: offline, only this counter's own
// bills. F3 starts a return of it. Anyone unlocked may look, without a PIN (owner answer 1). Read only (rule 3).

const COLUMNS = 'grid-cols-[150px_150px_72px_minmax(0,1fr)_56px_120px_120px_120px]';

/** A bill read for the invoice or a copy: what the counter has, and the server's whole bill when it answered. */
export interface OpenedBill {
  detail: FindBillDetail;
  view: CounterBillView | null;
}

export type CopyOutcome = 'printed' | 'needs_connection';

export function FindBillDialog({
  counter,
  money,
  timeZone,
  deviceCode,
  offline,
  syncedAt,
  head,
  names,
  onPrint,
  onReturn,
  onClose,
}: {
  counter: Pick<Counter, 'findBillList' | 'findBillDetail' | 'serverBill'>;
  money: MoneyFormat;
  timeZone: string;
  /** This counter's code: its bills are marked *This*. */
  deviceCode: string | null;
  offline: boolean;
  /** The last sync, under the list and beside the balance. */
  syncedAt: string | null;
  /** This counter's shop name, header lines and policy, for its own bills and the summary. */
  head: SheetHead;
  names: SheetNames;
  /** Prints a marked copy (the counter's own document, or the server's whole bill); else says it needs the server. */
  onPrint: (bill: OpenedBill) => Promise<CopyOutcome>;
  /** F3: Return with this bill chosen; the counter closes the screen. */
  onReturn: (billId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [rows, setRows] = useState<FindBillRow[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [opened, setOpened] = useState<{ index: number; bill: OpenedBill; sheet: BillSheetModel } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const latest = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  /**
   * Where the focus goes once the next view is drawn: the bill, the list or the search box come and go with `opened`,
   * so a focus asked for before React draws them would find nothing (CI, 15 Dec, #338).
   */
  const focusNext = useRef<'page' | 'table' | 'box' | null>(null);
  useEffect(() => {
    const target = focusNext.current;
    if (target === null) return;
    focusNext.current = null;
    if (target === 'page') page.current?.focus();
    if (target === 'table') table.current?.focus();
    if (target === 'box') {
      box.current?.focus();
      box.current?.select();
    }
  });

  useEffect(() => {
    const request = ++latest.current;
    void counter.findBillList(text).then((found) => {
      if (request !== latest.current) return;
      setRows(found);
      setSelected(0);
    });
  }, [counter, text]);

  const list = rows ?? [];
  const when = (iso: string) =>
    new Intl.DateTimeFormat(money.locale, { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );

  /** What the counter has of a bill, and the server's whole bill for another counter's, online. */
  const read = async (row: FindBillRow): Promise<OpenedBill | null> => {
    const detail = await counter.findBillDetail(row.id);
    if (detail === null) return null;
    const view = detail.document !== null || offline ? null : await counter.serverBill(row.number);
    return { detail, view };
  };
  const sheetOf = ({ detail, view }: OpenedBill): BillSheetModel =>
    detail.document !== null
      ? sheetFromDocument(detail, detail.document, head, names)
      : view !== null
        ? sheetFromView(detail, view)
        : sheetFromSummary(detail, detail.summary!, head, names);

  const open = async (index = selected) => {
    const row = list[index];
    if (!row || busy) return;
    setBusy(true);
    setNotice(null);
    const bill = await read(row);
    setBusy(false);
    if (bill === null) return;
    setSelected(index);
    focusNext.current = 'page';
    setOpened({ index, bill, sheet: sheetOf(bill) });
  };
  const back = () => {
    focusNext.current = 'table';
    setOpened(null);
    setNotice(null);
  };
  const print = async () => {
    if (busy) return;
    const row = opened ? null : list[selected];
    if (!opened && !row) return;
    setBusy(true);
    setNotice(null);
    const bill = opened?.bill ?? (await read(row!));
    // Another counter's bill copies only from the server's whole bill: the summary hasn't its discounts, salesman or
    // cash received, and a copy must match the original (owner answer 4).
    const outcome =
      bill === null || (bill.detail.document === null && bill.view === null)
        ? 'needs_connection'
        : await onPrint(bill);
    setBusy(false);
    const number = opened?.sheet.number ?? row!.number;
    setNotice(outcome === 'printed' ? t('findBill.printed', { number }) : t('findBill.needsConnection'));
  };
  const startReturn = () => {
    const id = opened?.sheet.id ?? list[selected]?.id;
    if (id !== undefined) onReturn(id);
  };
  const step = (by: number) => {
    if (!opened) return;
    const next = opened.index + by;
    if (next >= 0 && next < list.length) void open(next);
  };
  const toSearch = () => {
    focusNext.current = 'box';
    if (opened) setOpened(null);
    // Already on the list: nothing to draw, so focus it now.
    else {
      box.current?.focus();
      box.current?.select();
      focusNext.current = null;
    }
  };
  const toTable = useCallback(() => table.current?.focus(), []);

  /** Another counter's bill can be copied only from the server's whole bill (owner answer 4). */
  const canCopy = (bill: OpenedBill | null, row: FindBillRow | undefined) =>
    bill !== null
      ? bill.detail.document !== null || bill.view !== null
      : row !== undefined && (!offline || row.counter === deviceCode);
  const copyHere = canCopy(opened?.bill ?? null, list[selected]);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'F2') {
      e.preventDefault();
      return toSearch();
    }
    if (e.key === 'F3') {
      e.preventDefault();
      return startReturn();
    }
    const inSearch = e.target === box.current;
    if (!inSearch && (e.key === 'p' || e.key === 'P')) {
      e.preventDefault();
      return void print();
    }
    if (opened) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        return step(e.key === 'ArrowLeft' ? -1 : 1);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      return void open();
    }
    const next = moveSelection(selected, e.key, list.length);
    if (next === null) return;
    e.preventDefault();
    setSelected(next);
    if (inSearch) toTable();
  };

  const printHint: KeyHint = {
    keys: 'P',
    label: copyHere ? t('findBill.keys.print') : t('findBill.keys.printOffline'),
    run: () => void print(),
  };
  const hints: KeyHint[] = opened
    ? [
        { ...printHint, main: true },
        { keys: 'F3', label: t('findBill.keys.return'), run: startReturn },
        { keys: '← →', label: t('findBill.keys.move'), run: () => step(1) },
        { keys: '↑ ↓', label: t('findBill.keys.scroll'), run: () => page.current?.focus() },
        { keys: 'Esc', label: t('findBill.keys.back'), run: back },
      ]
    : [
        { keys: 'F2', label: t('findBill.keys.search'), run: toSearch },
        { keys: '↑ ↓', label: t('findBill.keys.select'), run: toTable },
        { keys: 'Enter', label: t('findBill.keys.open'), run: () => void open(), main: true },
        printHint,
        { keys: 'F3', label: t('findBill.keys.return'), run: startReturn },
        { keys: 'Esc', label: t('findBill.keys.close'), run: onClose },
      ];
  const query = text.trim();
  const status = (s: FindBillRow['status']) =>
    s === 'finalized' ? '' : t(`findBill.status.${s === 'part_returned' ? 'partReturned' : s}`);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        // Like Stock position (D-127, the owner's layout of 13 Dec): the window less a margin; only the list or the
        // invoice scrolls.
        className="flex h-[calc(100dvh-32px)] w-[calc(100vw-32px)] max-w-none flex-col gap-3 bg-surface px-5 pt-[18px] pb-4 sm:max-w-none"
        // The keys are heard on the dialog itself: when the search box or the bill goes away, the dialog's focus guard
        // puts the focus here (CI, 15 Dec, #338).
        onKeyDown={onKeyDown}
        onEscapeKeyDown={(e) => {
          if (!opened) return;
          e.preventDefault();
          back();
        }}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(e) => {
          if (!opener.current?.isConnected) return;
          e.preventDefault();
          opener.current.focus();
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <DialogTitle className="font-display text-[28px] font-semibold">
            {opened ? t('findBill.billTitle', { number: opened.sheet.number }) : t('findBill.title')}
          </DialogTitle>
          {opened ? (
            <div
              ref={page}
              tabIndex={-1}
              aria-keyshortcuts="P F3 ArrowLeft ArrowRight Escape"
              className="min-h-0 flex-1 overflow-auto rounded-lg border border-line bg-white px-8 py-6 text-ink outline-none"
            >
              <BillSheet sheet={opened.sheet} money={money} timeZone={timeZone} syncedAt={syncedAt} />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3.5">
                <Input
                  ref={box}
                  aria-label={t('findBill.search')}
                  placeholder={t('findBill.placeholder')}
                  role="combobox"
                  aria-expanded={list.length > 0}
                  aria-controls="find-bill-results"
                  aria-activedescendant={list.length > 0 ? `find-bill-results-${selected}` : undefined}
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                  className="h-11 flex-1 bg-surface-2 font-mono text-base focus-visible:bg-surface"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                {rows !== null && (
                  <span className="text-sm whitespace-nowrap text-muted-foreground" aria-live="polite">
                    {query === ''
                      ? t('findBill.today', { count: list.length })
                      : t('findBill.found', { count: list.length })}
                  </span>
                )}
              </div>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line">
                <div
                  role="row"
                  className={`grid ${COLUMNS} items-end gap-2 border-b border-line bg-surface-2 px-3 py-2 text-[10.5px] leading-tight font-semibold tracking-[.07em] text-muted-foreground uppercase`}
                >
                  <span role="columnheader">{t('findBill.col.number')}</span>
                  <span role="columnheader">{t('findBill.col.when')}</span>
                  <span role="columnheader">{t('findBill.col.counter')}</span>
                  <span role="columnheader">{t('findBill.col.customer')}</span>
                  <span role="columnheader" className="text-end">
                    {t('findBill.col.lines')}
                  </span>
                  <span role="columnheader">{t('findBill.col.paidBy')}</span>
                  <span role="columnheader" className="text-end">
                    {t('findBill.col.total')}
                  </span>
                  <span role="columnheader">{t('findBill.col.status')}</span>
                </div>
                <div
                  ref={table}
                  tabIndex={-1}
                  aria-keyshortcuts="ArrowUp ArrowDown Enter P F2 F3"
                  className="flex min-h-0 flex-1 flex-col outline-none"
                >
                  {rows !== null && list.length === 0 ? (
                    <p className="m-0 px-3 py-4 text-muted-foreground">
                      {query === '' ? t('findBill.noneToday') : t('findBill.none', { text: query })}
                    </p>
                  ) : (
                    <OptionList
                      id="find-bill-results"
                      label={t('findBill.results')}
                      items={list}
                      selected={selected}
                      itemKey={(r) => r.id}
                      onSelect={(i) => {
                        setSelected(i);
                        toTable();
                      }}
                      onChoose={(i) => void open(i)}
                      className="flex-1"
                    >
                      {(r) => {
                        const voided = r.status === 'voided';
                        return (
                          <div
                            className={`grid ${COLUMNS} items-start gap-2 border-b border-line px-3 py-[9px] text-[13px] ${
                              voided ? 'text-muted-foreground' : ''
                            }`}
                          >
                            <span className="flex flex-col">
                              <span className="font-mono text-[12.5px] font-semibold">{r.number}</span>
                              {r.replacedNumber !== null && (
                                // Asked for by an old number (W2-50): this is the bill now.
                                <span className="text-[11px] font-semibold text-warn">
                                  {t('findBill.correctedFrom', { number: r.replacedNumber })}
                                </span>
                              )}
                            </span>
                            <span>{when(r.createdAt)}</span>
                            <span className="font-mono">
                              {r.counter}
                              {r.counter === deviceCode && (
                                <span className="ms-1.5 rounded-full bg-select px-1.5 font-sans text-[11px] font-semibold text-primary">
                                  {t('findBill.this')}
                                </span>
                              )}
                            </span>
                            <span className="flex min-w-0 flex-col">
                              <span className="truncate font-semibold">
                                {r.customer
                                  ? `${r.customer.name} · ${r.customer.code}`
                                  : t('findBill.walkIn')}
                              </span>
                              {(r.customer?.phone ?? r.walkinPhone) && (
                                <span className="truncate text-xs text-muted-foreground">
                                  {r.customer?.phone ?? r.walkinPhone}
                                </span>
                              )}
                            </span>
                            <span className="text-end tabular-nums">{r.lines}</span>
                            <span className="truncate">
                              {r.paidBy === null
                                ? ''
                                : r.paidBy === 'split'
                                  ? t('findBill.split')
                                  : names.method(r.paidBy)}
                            </span>
                            <span
                              className={`text-end font-bold whitespace-nowrap tabular-nums ${voided ? 'line-through' : ''}`}
                            >
                              {formatMoney(r.total, money)}
                            </span>
                            <span
                              data-testid="status"
                              className={`text-xs font-semibold ${voided ? 'text-bad' : 'text-warn'}`}
                            >
                              {status(r.status)}
                            </span>
                          </div>
                        );
                      }}
                    </OptionList>
                  )}
                </div>
              </div>
              <p className="m-0 text-xs text-muted-foreground">
                {syncedAt === null ? t('findBill.notSynced') : t('findBill.synced', { at: when(syncedAt) })}
              </p>
            </>
          )}
          {(notice !== null || busy) && (
            <p role="status" className="m-0 text-sm font-semibold">
              {busy ? t('findBill.reading') : notice}
            </p>
          )}
          <KeyBar title={t('findBill.title')} hints={hints} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
