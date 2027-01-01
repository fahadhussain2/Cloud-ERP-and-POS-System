import { cn, formatMoney, moveSelection, OptionList, type MoneyFormat } from '@erp/ui';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { isWhole, useBillView, type BillReading } from '../bill/bill-view';
import { BillPage, BillSays, BillSteps, CopyButton } from '../bill/BillPage';
import type { Counter } from '../counter';
import type { FindBillRow } from '../db/find-bill';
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
// The cash desk has it too (W2-66 part C, D-174): without Return, with *Waiting* on the bills whose cash is to move.

/** What Enter, F3 and Print copy do with a bill. */
type Act = 'open' | 'return' | 'print';

const COLUMNS = 'gap-[22px] grid-cols-[172px_176px_minmax(0,1fr)_52px_112px_112px_112px]';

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
  atDesk,
  waiting,
  onReturn,
  onClose,
}: Omit<BillReading, 'counter'> & {
  counter: Pick<Counter, 'findBillList' | 'findBillDetail' | 'serverBill'>;
  money: MoneyFormat;
  timeZone: string;
  /** This counter's code: its bills are marked *This*. */
  deviceCode: string | null;
  /** The last sync, under the list and beside the balance. */
  syncedAt: string | null;
  /** At the cash desk: the bills whose cash is still to move, by id. */
  waiting?: ReadonlySet<string>;
  /**
   * F3: opens Return over this screen with this bill chosen (W2-76, D-185), from the list or an opened bill; answers why
   * it can't start. Absent at the cash desk.
   */
  onReturn?: (billId: string, from: 'list' | 'bill') => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [rows, setRows] = useState<FindBillRow[] | null>(null);
  // The text `rows` are for. A scanner types a number and Enter faster than its list comes back: what is asked for then
  // waits for that list (`asked`) instead of taking a bill of the one on screen (CI, 30 Dec; as `F3` and Void, W2-37).
  const [listedFor, setListedFor] = useState<string | null>(null);
  const asked = useRef<Act | null>(null);
  const [selected, setSelected] = useState(0);
  /** Why nothing of this bill can come back. */
  const [why, setWhy] = useState<string | null>(null);
  /** Return was asked for and isn't there yet: the cash desk may have to be asked about the bill. */
  const [starting, setStarting] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const latest = useRef(0);
  /** What does it once the list is back. */
  const act = useRef<(what: Act, row: FindBillRow | undefined) => void>(() => {});
  /**
   * Where the focus goes once the next view is drawn: the list and the search box come and go with the open bill, so a
   * focus asked for before React draws them would find nothing (CI, 15 Dec, #338).
   */
  const focusNext = useRef<'table' | 'box' | null>(null);
  useEffect(() => {
    const target = focusNext.current;
    if (target === null) return;
    focusNext.current = null;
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
      setListedFor(text);
      setSelected(0);
      const wanted = asked.current;
      asked.current = null;
      if (wanted !== null) act.current(wanted, found[0]);
    });
    // Typed on, or closed: what was asked for the text before is off.
    return () => {
      asked.current = null;
    };
  }, [counter, text]);

  const list = rows ?? [];
  const when = (iso: string) =>
    new Intl.DateTimeFormat(money.locale, { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );

  const view = useBillView(list, { counter, offline, head, names, onPrint, atDesk });
  const { opened } = view;
  const busy = view.busy || starting;
  /** Another bill: what was said about the last one goes. */
  const forget = () => {
    setWhy(null);
    view.forget();
  };

  const open = async (row: FindBillRow | undefined) => {
    if (row === undefined || view.busy) return;
    setWhy(null);
    const at = list.indexOf(row);
    // Not there: it was asked for before its list was, which has it first.
    if ((await view.open(row)) && at >= 0) setSelected(at);
  };
  const back = () => {
    focusNext.current = 'table';
    setWhy(null);
    view.close();
  };
  const print = async (row: FindBillRow | undefined) => {
    if (busy) return;
    setWhy(null);
    await view.print(row);
  };
  /** Why nothing of this bill can come back: it is voided, or a return itself; null: Return opens it. */
  const here = opened?.sheet ?? list[selected];
  const noReturn = (b: { status: FindBillRow['status']; kind: FindBillRow['kind'] }) =>
    b.status === 'voided'
      ? t('findBill.voidedNoReturn')
      : b.kind === 'return'
        ? t('findBill.returnNoReturn')
        : null;
  const startReturn = async (bill: typeof here) => {
    if (bill === undefined || onReturn === undefined || busy) return;
    let reason = noReturn(bill);
    forget();
    if (reason === null) {
      setStarting(true);
      try {
        reason = await onReturn(bill.id, opened ? 'bill' : 'list');
      } finally {
        setStarting(false);
      }
    }
    setWhy(reason);
  };
  const run = (what: Act, row: FindBillRow | undefined) => {
    if (what === 'open') void open(row);
    else if (what === 'print') void print(row);
    else void startReturn(opened?.sheet ?? row);
  };
  useLayoutEffect(() => {
    act.current = run;
  });
  /** Does it with the open bill, or the selected one of the list for what is typed now, once that list is back. */
  const ask = (what: Act) => {
    // At once: `act` is only for later, and may still be the last drawing's.
    if (opened || listedFor === text) run(what, list[selected]);
    else asked.current = what;
  };
  const step = (by: -1 | 1) => {
    const row = view.neighbour(by);
    if (row !== undefined) void open(row);
  };
  const toSearch = () => {
    focusNext.current = 'box';
    if (opened) view.close();
    // Already on the list: nothing to draw, so focus it now.
    else {
      box.current?.focus();
      box.current?.select();
      focusNext.current = null;
    }
  };
  const pick = (index: number) => {
    setSelected(index);
    forget();
  };
  const toTable = useCallback(() => table.current?.focus(), []);

  /** Another counter's bill can be copied only from the server's whole bill (owner answer 4). */
  const picked = list[selected];
  const copyHere = opened
    ? isWhole(opened.bill)
    : picked !== undefined && (!offline || picked.counter === deviceCode);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'F2') {
      e.preventDefault();
      return toSearch();
    }
    if (e.key === 'F3') {
      e.preventDefault();
      return ask('return');
    }
    const inSearch = e.target === box.current;
    if (!inSearch && (e.key === 'p' || e.key === 'P')) {
      e.preventDefault();
      return ask('print');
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
      return ask('open');
    }
    const next = moveSelection(selected, e.key, list.length);
    if (next === null) return;
    e.preventDefault();
    pick(next);
    if (inSearch) toTable();
  };

  const query = text.trim();
  const count = t(query === '' ? 'findBill.today' : 'findBill.found', { count: list.length });
  /** At the cash desk, that the cash is still to move says more than a return since. */
  const tag = ({ id, status: s }: FindBillRow) =>
    s !== 'voided' && waiting?.has(id)
      ? t('findBill.status.waiting')
      : s === 'finalized'
        ? ''
        : t(`findBill.status.${s === 'part_returned' ? 'partReturned' : s}`);
  const returnButton = onReturn && (
    <FullButton
      keys="F3"
      aria-keyshortcuts="F3"
      off={here === undefined || noReturn(here) !== null}
      onClick={() => ask('return')}
    >
      {t('findBill.return')}
    </FullButton>
  );
  const printButton = (
    <CopyButton main={opened !== null} off={here === undefined || !copyHere} onClick={() => ask('print')} />
  );

  return (
    <FullPopup
      title={opened ? t('findBill.billTitle', { number: opened.sheet.number }) : t('findBill.title')}
      head={
        opened ? (
          <BillSteps
            previous={view.neighbour(-1) !== undefined}
            next={view.neighbour(1) !== undefined}
            onStep={step}
          />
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
              // Back from Return, or from another window: the next number takes the place of this one.
              onFocus={(e) => {
                if (e.relatedTarget === null) e.currentTarget.select();
              }}
              onChange={(e) => {
                setText(e.target.value);
                forget();
              }}
            />
          </FullSearch>
        )
      }
      way={opened ? { label: t('findBill.back'), run: back } : { label: t('findBill.close'), run: onClose }}
      message={
        <BillSays view={{ ...view, busy }} other={why}>
          {opened || list.length === 0 ? null : (
            <span data-slot="time" className="text-[13px] text-muted-foreground">
              {syncedAt === null ? t('findBill.notSynced') : t('findBill.synced', { at: when(syncedAt) })}
            </span>
          )}
        </BillSays>
      }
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
            <FullButton main keys="Enter" off={here === undefined} onClick={() => ask('open')}>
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
        <BillPage
          view={view}
          money={money}
          timeZone={timeZone}
          syncedAt={syncedAt}
          keys={`P ${onReturn ? 'F3 ' : ''}ArrowLeft ArrowRight Escape`}
        />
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
                onChoose={(i) => void open(list[i])}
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
                            tag(r) !== '' && 'px-2',
                            voided ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn',
                          )}
                        >
                          {tag(r)}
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
