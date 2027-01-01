import { money as toMoney } from '@erp/domain';
import { cn, moveSelection, OptionList, type MoneyFormat } from '@erp/ui';
import { ReceiptText, SearchX } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useTranslation } from 'react-i18next';

import { isWhole, useBillView, type BillReading } from '../bill/bill-view';
import { BillPage, BillSays, BillSteps, CopyButton } from '../bill/BillPage';
import type { Counter } from '../counter';
import type { FindBillAsk, FindBillRow } from '../db/find-bill';
import { FullButton, FullPopup, headClass, listClass, scrollClass, tableClass } from '../popup/FullPopup';
import { SearchBox } from '../popup/parts';
import { SortHeading } from '../popup/SortHeading';
import {
  BILL_COLUMNS,
  daysOf,
  FIND_PERIODS,
  isExact,
  NEWEST,
  periodFor,
  readQuery,
  type BillColumn,
  type BillSort,
  type FindPeriod,
} from '../search/bill-query';
import { dayName, FindBillPeriods, periodDates } from './FindBillPeriods';
import { BILL_GRID, FoundBill } from './FoundBill';
import { useFoundBills } from './use-found-bills';

// Find bill (`Alt+P`, W2-49, D-158, POS spec §21; the look of W2-59 part F, D-169): any counter's bill of the
// branch's last 90 days, found as `F3` finds one, plus a customer's name or code; today's bills of every counter with
// nothing typed. Enter opens it as an invoice: this counter's own document, else the server's whole bill (5 seconds at
// most), else the pulled summary (*Offline · summary only*). P prints a marked copy: offline, only this counter's own
// bills. F3 starts a return of it. Anyone unlocked may look, without a PIN (owner answer 1). Read only (rule 3).
// The cash desk has it too (W2-66 part C, D-174): without Return, with *Waiting* on the bills whose cash is to move.
// W2-76 (D-185, the owner's mockup of 1 Jan): the bills of a period, `Alt+1` to `Alt+6`; a number, a scan or a date is
// looked for in all 90 days whatever is chosen. A press on a heading sorts, as do ← → and S in the list. Every bill is
// counted, and they are read 100 at a time as the list is scrolled.

/** What Enter, F3 and Print copy do with a bill. */
type Act = 'open' | 'return' | 'print';

/** Which way a first press sorts: the newest, the most and the highest first, or from A. */
const FIRST_UP = (by: BillColumn) => by === 'number' || by === 'customer' || by === 'paidBy';
const NUMBERS: ReadonlySet<BillColumn> = new Set(['lines', 'total']);
/** Nearer than this to the last row read, more are read: about 20 rows. */
const NEAR_PX = 700;
const NEAR_ROWS = 20;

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
  counter: Pick<Counter, 'findBillList' | 'findBillRows' | 'findBillDetail' | 'serverBill'>;
  money: MoneyFormat;
  timeZone: string;
  /** This counter's code: its bills have a green dot. */
  deviceCode: string | null;
  /** The last sync, under the list and beside the balance. */
  syncedAt: string | null;
  /** At the cash desk: the bills whose cash is still to move, by id. */
  waiting?: ReadonlySet<string> | undefined;
  /**
   * F3: opens Return over this screen with this bill chosen (W2-76, D-185), from the list or an opened bill; answers why
   * it can't start. Absent at the cash desk.
   */
  onReturn?: ((billId: string, from: 'list' | 'bill') => Promise<string | null>) | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  /** The period chosen; null until one is. */
  const [picked, setPicked] = useState<FindPeriod | null>(null);
  const [sort, setSort] = useState<BillSort>(NEWEST);
  const asking = useMemo<FindBillAsk>(() => ({ text, period: picked, sort }), [text, picked, sort]);
  // A scanner types a number and Enter faster than its list comes back: what is asked for then waits for that list
  // (`asked`) instead of taking a bill of the one on screen (CI, 30 Dec; as `F3` and Void, W2-37).
  const asked = useRef<Act | null>(null);
  const [selected, setSelected] = useState(0);
  /** Why nothing of this bill can come back. */
  const [why, setWhy] = useState<string | null>(null);
  /** Return was asked for and isn't there yet: the cash desk may have to be asked about the bill. */
  const [starting, setStarting] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLDivElement>(null);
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

  const { found, more } = useFoundBills(counter, asking, t('findBill.split'), {
    onFound: (rows) => {
      setSelected(0);
      if (table.current) table.current.scrollTop = 0;
      const wanted = asked.current;
      asked.current = null;
      if (wanted !== null) act.current(wanted, rows[0]);
    },
    // Typed on, or closed: what was asked for the text before is off.
    onLeave: () => {
      asked.current = null;
    },
  });
  const list = useMemo(() => found?.rows ?? [], [found]);
  /** The list is scrolled near the last row read, or the chosen one is: the bill after an opened one is there too. */
  const readOn = useCallback(() => {
    const el = table.current;
    if (el && el.clientHeight > 0 && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_PX) more();
  }, [more]);
  useEffect(() => {
    if (selected >= list.length - NEAR_ROWS) more();
    else readOn();
  }, [selected, list, more, readOn]);

  const clock = useMemo(() => {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone });
    const time = new Intl.DateTimeFormat(money.locale, { timeZone, timeStyle: 'short' });
    const both = new Intl.DateTimeFormat(money.locale, { timeZone, dateStyle: 'medium', timeStyle: 'short' });
    return {
      when: (iso: string) => both.format(new Date(iso)),
      /** Its time alone when it was today. */
      since: (iso: string) =>
        (day.format(new Date(iso)) === day.format(new Date()) ? time : both).format(new Date(iso)),
    };
  }, [money.locale, timeZone]);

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
    if (opened || found?.ask === asking) run(what, list[selected]);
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
  const toTable = useCallback(() => table.current?.focus({ preventScroll: true }), []);

  /** A scanned code ends in the bill's whole rupees. */
  const unit = useMemo(() => toMoney(10 ** money.minorUnits), [money.minorUnits]);
  const choose = (period: FindPeriod) => {
    setPicked(period);
    // A number or a date is one bill or one day, and no longer what is wanted; a name is looked for in the new period.
    if (isExact(text, unit)) setText('');
    forget();
  };
  const sortTo = (next: BillSort) => {
    setSort(next);
    forget();
    toTable();
  };
  /** A press on a heading: sorted, then reversed, then the newest first again. */
  const afterPress = (by: BillColumn): BillSort =>
    sort.by !== by ? { by, up: FIRST_UP(by) } : sort.up === FIRST_UP(by) ? { by, up: !FIRST_UP(by) } : NEWEST;
  /** ← →: the column before or after, round. */
  const sortBeside = (step: 1 | -1) => {
    const at = BILL_COLUMNS.indexOf(sort.by) + step;
    const by = BILL_COLUMNS[(at + BILL_COLUMNS.length) % BILL_COLUMNS.length]!;
    sortTo({ by, up: FIRST_UP(by) });
  };

  /** Another counter's bill can be copied only from the server's whole bill (owner answer 4). */
  const chosen = list[selected];
  const copyHere = opened
    ? isWhole(opened.bill)
    : chosen !== undefined && (!offline || chosen.counter === deviceCode);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey) return;
    if (e.altKey) {
      // The row above the letters: with the keys on the right, Alt writes a character in Windows.
      const n = /^Digit([1-6])$/.exec(e.code)?.[1];
      if (n === undefined || opened) return;
      e.preventDefault();
      return choose(FIND_PERIODS[Number(n) - 1]!);
    }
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
    if (!inSearch && list.length > 0) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        return sortBeside(e.key === 'ArrowRight' ? 1 : -1);
      }
      if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        return sortTo({ ...sort, up: !sort.up });
      }
    }
    const next = moveSelection(selected, e.key, list.length);
    if (next === null) return;
    e.preventDefault();
    pick(next);
    if (e.target !== table.current) toTable();
  };

  /** What the list on the screen is of: the days it covers, and what it was searched for. */
  const shown = found && {
    period: periodFor(found.ask.text, found.ask.period, unit),
    query: found.ask.text.trim(),
  };
  const dates = () => {
    if (!found || !shown || found.today === '') return null;
    const typed = readQuery(shown.query, unit);
    const { from, to } = daysOf(shown.period, found.today);
    return 'date' in typed && isDay(typed.date) && typed.date >= from && typed.date <= to
      ? dayName(typed.date, money.locale)
      : periodDates(shown.period, found.today, money.locale, t);
  };
  const paidBy = (code: string | null) =>
    code === null ? '' : code === 'split' ? t('findBill.split') : names.method(code);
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
          <>
            <div className="max-w-[560px] min-w-0 flex-[1_1_380px]">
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
            </div>
            <FindBillPeriods
              lit={periodFor(text, picked, unit)}
              today={found?.today ?? ''}
              locale={money.locale}
              onChoose={choose}
            />
            <div
              role="status"
              data-testid="found"
              className="ms-auto min-w-[92px] flex-none text-end leading-[1.3] whitespace-nowrap"
            >
              {found && (
                <>
                  <b className="block text-[15px] font-semibold tabular-nums">
                    {t('findBill.count', { count: found.ids.length })}
                  </b>
                  <small data-slot="time" className="block text-[12.5px] text-muted-foreground">
                    {dates()}
                  </small>
                </>
              )}
            </div>
          </>
        )
      }
      way={opened ? { label: t('findBill.back'), run: back } : { label: t('findBill.close'), run: onClose }}
      message={
        <BillSays view={{ ...view, busy }} other={why}>
          {opened ? null : (
            <span
              data-slot="time"
              title={t('findBill.syncedHelp')}
              className="text-[13px] text-muted-foreground"
            >
              {syncedAt === null
                ? t('findBill.notSynced')
                : t('findBill.synced', { at: clock.since(syncedAt) })}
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
            aria-keyshortcuts={`ArrowUp ArrowDown ArrowLeft ArrowRight S Enter P F2${onReturn ? ' F3' : ''}`}
            onScroll={readOn}
            className={scrollClass}
          >
            <div role="row" className={cn(headClass, BILL_GRID, 'text-muted-foreground')}>
              {BILL_COLUMNS.map((by) => {
                const next = afterPress(by);
                return (
                  <SortHeading
                    key={by}
                    label={t(`findBill.col.${by}`)}
                    up={sort.by === by ? sort.up : null}
                    next={list.length === 0 ? null : t(`findBill.sorts.${next.by}${next.up ? 'Up' : 'Down'}`)}
                    number={NUMBERS.has(by)}
                    onPress={() => sortTo(next)}
                  />
                );
              })}
              <span role="columnheader" aria-label={t('findBill.col.status')} />
            </div>
            {shown !== null && list.length === 0 ? (
              <Nothing {...shown} />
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
                {(r) => (
                  <FoundBill
                    bill={r}
                    when={clock.when(r.createdAt)}
                    paidBy={paidBy(r.paidBy)}
                    mine={r.counter === deviceCode}
                    waiting={waiting?.has(r.id) ?? false}
                    money={money}
                  />
                )}
              </OptionList>
            )}
          </div>
        </div>
      )}
    </FullPopup>
  );
}

/** A typed date that is on the calendar: 31/2/2026 isn't. */
const isDay = (day: string | undefined): day is string => {
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(`${day}`);
};

/** In place of the rows, as the empty bill says it: what was looked for and where, and what to try. */
function Nothing({ period, query }: { period: FindPeriod; query: string }) {
  const { t } = useTranslation();
  const Icon = query === '' ? ReceiptText : SearchX;
  return (
    <div
      data-testid="nothing"
      className="mx-auto flex h-[calc(100%-34px)] min-h-[220px] max-w-[680px] flex-col items-center justify-center gap-0.5 px-6 text-center text-muted-foreground"
    >
      <Icon aria-hidden className="mb-2.5 size-12 flex-none text-faint" strokeWidth={1.5} />
      <strong className="max-w-full truncate text-base font-semibold text-key-ink">
        {query === '' ? t(`findBill.none.${period}`) : t(`findBill.noneFor.${period}`, { text: query })}
      </strong>
      <span>
        {t(
          query === ''
            ? 'findBill.noneHelp.another'
            : period === 'last90'
              ? 'findBill.noneHelp.all'
              : 'findBill.noneHelp.longer',
        )}
      </span>
    </div>
  );
}
