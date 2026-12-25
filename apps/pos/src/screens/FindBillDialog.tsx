import type { CounterBillView } from '@erp/contracts';
import { cn, formatMoney, moveSelection, OptionList, type MoneyFormat } from '@erp/ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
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
import { Key } from '../counter/Key';
import type { Counter } from '../counter';
import type { FindBillDetail, FindBillRow } from '../db/find-bill';
import {
  Blank,
  FullButton,
  FullPopup,
  FullSearch,
  headClass,
  listClass,
  rowClass,
  scrollClass,
  tableClass,
} from '../popup/FullPopup';
import { SearchBox } from '../popup/parts';
import { maskPhone } from '../search/customer-search';

// Find bill (`Alt+P`, W2-49, D-158, POS spec §21; the look of W2-59 part F, D-169): any counter's bill of the
// branch's last 90 days, found as `F3` finds one, plus a customer's name or code; today's bills of every counter with
// nothing typed. Enter opens it as an invoice: this counter's own document, else the server's whole bill (5 seconds at
// most), else the pulled summary (*Offline · summary only*). P prints a marked copy: offline, only this counter's own
// bills. F3 starts a return of it. Anyone unlocked may look, without a PIN (owner answer 1). Read only (rule 3).

const COLUMNS = 'gap-[22px] grid-cols-[172px_176px_minmax(0,1fr)_52px_112px_112px_112px]';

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
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const latest = useRef(0);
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
    if (outcome === 'printed')
      setOpened((o) => o && { ...o, sheet: { ...o.sheet, copies: o.sheet.copies + 1 } });
    setNotice(
      outcome === 'printed'
        ? { text: t('findBill.printed', { number }), tone: 'ok' }
        : { text: t('findBill.needsConnection'), tone: 'bad' },
    );
  };
  /** Why nothing of this bill can come back: it is voided, or a return itself; null: Return opens it. */
  const here = opened?.sheet ?? list[selected];
  const noReturn = (b: { status: FindBillRow['status']; kind: FindBillRow['kind'] }) =>
    b.status === 'voided'
      ? t('findBill.voidedNoReturn')
      : b.kind === 'return'
        ? t('findBill.returnNoReturn')
        : null;
  const startReturn = () => {
    if (here === undefined) return;
    const why = noReturn(here);
    if (why === null) onReturn(here.id);
    else setNotice({ text: why, tone: 'bad' });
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
  /** Another bill: what was said about the last one goes. */
  const pick = (index: number) => {
    setSelected(index);
    setNotice(null);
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
    pick(next);
    if (inSearch) toTable();
  };

  const query = text.trim();
  const count = t(query === '' ? 'findBill.today' : 'findBill.found', { count: list.length });
  const status = (s: FindBillRow['status']) =>
    s === 'finalized' ? '' : t(`findBill.status.${s === 'part_returned' ? 'partReturned' : s}`);
  const says =
    busy || notice !== null ? (
      <span
        role="status"
        className={cn('font-medium', !busy && (notice?.tone === 'bad' ? 'text-bad' : 'text-ok'))}
      >
        {busy ? t('findBill.reading') : notice?.text}
      </span>
    ) : opened || list.length === 0 ? null : (
      <span data-slot="time" className="text-[13px] text-muted-foreground">
        {syncedAt === null ? t('findBill.notSynced') : t('findBill.synced', { at: when(syncedAt) })}
      </span>
    );
  const returnButton = (
    <FullButton
      keys="F3"
      aria-keyshortcuts="F3"
      off={here === undefined || noReturn(here) !== null}
      onClick={startReturn}
    >
      {t('findBill.return')}
    </FullButton>
  );
  const printButton = (
    <FullButton
      main={opened !== null}
      keys="P"
      aria-keyshortcuts="P"
      off={here === undefined || !copyHere}
      onClick={() => void print()}
    >
      {t('findBill.print')}
    </FullButton>
  );

  return (
    <FullPopup
      title={opened ? t('findBill.billTitle', { number: opened.sheet.number }) : t('findBill.title')}
      head={
        opened ? (
          <span className="ms-auto flex gap-2">
            <FullButton
              aria-label={t('findBill.previous')}
              title={t('findBill.previous')}
              aria-keyshortcuts="ArrowLeft"
              className="h-10 px-3"
              off={opened.index === 0}
              onClick={() => step(-1)}
            >
              <ChevronLeft aria-hidden className="size-[18px] rtl:rotate-180" />
              <Key aria-hidden>←</Key>
            </FullButton>
            <FullButton
              aria-label={t('findBill.next')}
              title={t('findBill.next')}
              aria-keyshortcuts="ArrowRight"
              className="h-10 px-3"
              off={opened.index >= list.length - 1}
              onClick={() => step(1)}
            >
              <Key aria-hidden>→</Key>
              <ChevronRight aria-hidden className="size-[18px] rtl:rotate-180" />
            </FullButton>
          </span>
        ) : (
          <FullSearch count={rows === null ? null : count}>
            <SearchBox
              ref={box}
              keys="F2"
              aria-keyshortcuts="F2"
              aria-label={t('findBill.search')}
              placeholder={t('findBill.placeholder')}
              aria-expanded={list.length > 0}
              aria-controls="find-bill-results"
              aria-activedescendant={list.length > 0 ? `find-bill-results-${selected}` : undefined}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setNotice(null);
              }}
            />
          </FullSearch>
        )
      }
      way={opened ? { label: t('findBill.back'), run: back } : { label: t('findBill.close'), run: onClose }}
      message={says}
      actions={
        opened ? (
          <>
            {returnButton}
            {printButton}
          </>
        ) : (
          <>
            {returnButton}
            {printButton}
            <FullButton main keys="Enter" off={here === undefined} onClick={() => void open()}>
              {t('findBill.open')}
            </FullButton>
          </>
        )
      }
      onKeyDown={onKeyDown}
      onEscape={() => {
        if (!opened) return false;
        back();
        return true;
      }}
      onClose={onClose}
    >
      {opened ? (
        <div
          ref={page}
          tabIndex={-1}
          aria-keyshortcuts="P F3 ArrowLeft ArrowRight Escape"
          className={cn(tableClass, 'block overflow-auto px-7 py-5 outline-none')}
        >
          <BillSheet sheet={opened.sheet} money={money} timeZone={timeZone} syncedAt={syncedAt} />
        </div>
      ) : (
        <div className={tableClass}>
          <div
            ref={table}
            tabIndex={-1}
            aria-keyshortcuts="ArrowUp ArrowDown Enter P F2 F3"
            className={scrollClass}
          >
            <div role="row" className={cn(headClass, COLUMNS)}>
              <span role="columnheader">{t('findBill.col.number')}</span>
              <span role="columnheader">{t('findBill.col.when')}</span>
              <span role="columnheader">{t('findBill.col.customer')}</span>
              <span role="columnheader" className="text-end">
                {t('findBill.col.lines')}
              </span>
              <span role="columnheader">{t('findBill.col.paidBy')}</span>
              <span role="columnheader" className="text-end">
                {t('findBill.col.total')}
              </span>
              <span role="columnheader" aria-label={t('findBill.col.status')} />
            </div>
            {rows !== null && list.length === 0 ? (
              <Blank>
                <p className="m-0">{query === '' ? t('findBill.noneToday') : t('findBill.none')}</p>
                <p className="m-0">{t('findBill.noneHelp')}</p>
              </Blank>
            ) : (
              <OptionList
                id="find-bill-results"
                label={t('findBill.results')}
                items={list}
                selected={selected}
                itemKey={(r) => r.id}
                onSelect={(i) => {
                  pick(i);
                  toTable();
                }}
                onChoose={(i) => void open(i)}
                className={listClass}
              >
                {(r) => {
                  const voided = r.status === 'voided';
                  const phone = r.customer?.phone ?? r.walkinPhone;
                  const who = r.customer?.name ?? t('findBill.walkIn');
                  const more = [r.customer?.code, phone && maskPhone(phone)].filter(Boolean).join(' · ');
                  return (
                    <div className={cn(rowClass, COLUMNS, voided && 'text-muted-foreground')}>
                      <span className="min-w-0 whitespace-nowrap">
                        <strong className="font-mono text-[13.5px] font-semibold">{r.number}</strong>
                        {r.counter === deviceCode && (
                          <span className="ms-2 rounded-full bg-key px-1.5 text-[11px] leading-[18px] font-semibold text-key-ink">
                            {t('findBill.this')}
                          </span>
                        )}
                        {r.replacedNumber !== null && (
                          // Asked for by an old number (W2-50): this is the bill now.
                          <small className="block text-[11px] font-semibold text-warn">
                            {t('findBill.correctedFrom', { number: r.replacedNumber })}
                          </small>
                        )}
                      </span>
                      <span data-slot="time" className="whitespace-nowrap">
                        {when(r.createdAt)}
                      </span>
                      <span className="min-w-0">
                        <strong title={who} className="block truncate font-semibold">
                          {who}
                        </strong>
                        {more && (
                          <small className="block truncate text-[12.5px] text-muted-foreground">{more}</small>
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
                      <b
                        className={cn(
                          'text-end font-semibold whitespace-nowrap tabular-nums',
                          voided && 'line-through',
                        )}
                      >
                        {formatMoney(r.total, money)}
                      </b>
                      <span className="whitespace-nowrap">
                        <span
                          data-testid="status"
                          className={cn(
                            'rounded-full text-xs leading-[18px] font-semibold',
                            r.status !== 'finalized' && 'px-2',
                            voided ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn',
                          )}
                        >
                          {status(r.status)}
                        </span>
                      </span>
                    </div>
                  );
                }}
              </OptionList>
            )}
          </div>
        </div>
      )}
    </FullPopup>
  );
}
