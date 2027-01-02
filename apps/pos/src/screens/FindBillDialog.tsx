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
import { runWith, SCAN_MS, type KeyRun } from '../counter/box-keys';
import type { FindBillAsk, FindBillRow, FoundItem } from '../db/find-bill';
import { FullButton, FullPopup, headClass, listClass, scrollClass, tableClass } from '../popup/FullPopup';
import { SearchBox } from '../popup/parts';
import { SortHeading } from '../popup/SortHeading';
import {
  BILL_COLUMNS,
  daysOf,
  FIND_BILL_PAGE,
  FIND_PERIODS,
  isBillNumber,
  isExact,
  ITEM_BILL_COLUMNS,
  NEWEST,
  periodFor,
  readQuery,
  type BillColumn,
  type BillSort,
  type FindPeriod,
} from '../search/bill-query';
import { ALSO_ID, AlsoItems, ItemChip, ItemHeadings, ItemRow } from './FindBillItems';
import { dayName, FindBillPeriods, periodDates } from './FindBillPeriods';
import { BILL_GRID, FoundBill, ITEM_BILL_GRID } from './FoundBill';
import { useFoundBills, type BillsFound } from './use-found-bills';

// Find bill (`Alt+P`, W2-49, D-158, POS spec §21; the look of W2-59 part F, D-169): any counter's bill of the
// branch's last 90 days, found as `F3` finds one, plus a customer's name or code; today's bills of every counter with
// nothing typed. Enter opens it as an invoice: this counter's own document, else the server's whole bill (5 seconds at
// most), else the pulled summary (*Offline · summary only*). P prints a marked copy: offline, only this counter's own
// bills. F3 starts a return of it. Anyone unlocked may look, without a PIN (owner answer 1). Read only (rule 3).
// The cash desk has it too (W2-66 part C, D-174): without Return, with *Waiting* on the bills whose cash is to move.
// W2-76 (D-185, the owner's mockup of 1 Jan): the bills of a period, `Alt+1` to `Alt+6`; a number, a scan or a date is
// looked for in all 90 days whatever is chosen. A press on a heading sorts, as do ← → and S in the list. Every bill is
// counted, and they are read 100 at a time as the list is scrolled.
// W2-77 (D-186, the owner's boards 17 to 25 of 2 Jan): a text may be an item. The ones sold are listed in place of the
// bills, or behind one row over them when bills fit too. Enter on one lists every bill it is on, with how many and at
// what price, and its chip over them; Backspace goes back. A return from such a bill takes a manager's PIN.

/** What Enter, F3 and Print copy do with a bill. */
type Act = 'open' | 'return' | 'print';

/** Which way a first press sorts: the newest, the most and the highest first, or from A. */
const FIRST_UP = (by: BillColumn) => by === 'number' || by === 'customer' || by === 'paidBy';
const NUMBERS: ReadonlySet<BillColumn> = new Set(['lines', 'qty', 'price', 'total']);
/** The row of items over the bills, above the first of them. */
const ALSO = -1;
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
   * F3: opens Return over this screen with this bill chosen (W2-76, D-185), from the list or an opened bill; `itemId`:
   * the bill was found by this item (W2-77). Answers why it can't start. Absent at the cash desk.
   */
  onReturn?: ((billId: string, from: 'list' | 'bill', itemId?: string) => Promise<string | null>) | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  /** The period chosen; null until one is. */
  const [picked, setPicked] = useState<FindPeriod | null>(null);
  const [sort, setSort] = useState<BillSort>(NEWEST);
  /** The item whose bills are listed, and what was typed to find it. */
  const [item, setItem] = useState<{ item: FoundItem; text: string } | null>(null);
  const itemId = item?.item.id;
  const asking = useMemo<FindBillAsk>(
    () => ({ text, period: picked, sort, ...(itemId === undefined ? {} : { item: itemId }) }),
    [text, picked, sort, itemId],
  );
  /** The text whose items were asked for, though bills fit it too: its items take their place. */
  const [lookFor, setLookFor] = useState<string | null>(null);
  /** How far the items are drawn; every one is there already. */
  const [drawn, setDrawn] = useState(FIND_BILL_PAGE);
  // A scanner types a number and Enter faster than its list comes back: what is asked for then waits for that list
  // (`asked`) instead of taking a bill of the one on screen (CI, 30 Dec; as `F3` and Void, W2-37).
  const asked = useRef<Act | null>(null);
  /** In the list; `ALSO` is the row of items over the bills. */
  const [selected, setSelected] = useState(0);
  /** Why nothing of this bill can come back. */
  const [why, setWhy] = useState<string | null>(null);
  /** Return was asked for and isn't there yet: the cash desk may have to be asked about the bill. */
  const [starting, setStarting] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLDivElement>(null);
  /** What does it once the list is back. */
  const act = useRef<(what: Act, of: BillsFound, at: number) => void>(() => {});
  /**
   * Where the focus goes once the next view is drawn: the list and the search box come and go with the open bill, so a
   * focus asked for before React draws them would find nothing (CI, 15 Dec, #338). `end`: the search box, after its text.
   * With the drawing itself, not after it: a scan can come in between, and its box was then looked for too early.
   */
  const focusNext = useRef<'table' | 'box' | 'end' | null>(null);
  useLayoutEffect(() => {
    const target = focusNext.current;
    if (target === null) return;
    focusNext.current = null;
    if (target === 'table') table.current?.focus();
    if (target === 'box') {
      box.current?.focus();
      box.current?.select();
    }
    if (target === 'end') {
      box.current?.focus();
      box.current?.setSelectionRange(box.current.value.length, box.current.value.length);
    }
  });

  /** No item any more. An order of its own columns goes with it. */
  const dropItem = () => {
    setItem(null);
    if (sort.by === 'qty' || sort.by === 'price') setSort(NEWEST);
  };
  const { found, more } = useFoundBills(counter, asking, t('findBill.split'), {
    onFound: (answer) => {
      setSelected(0);
      setDrawn(FIND_BILL_PAGE);
      if (table.current) table.current.scrollTop = 0;
      const wanted = asked.current;
      asked.current = null;
      // A label was scanned while an item was chosen: none of this is of that item.
      if (answer.ask.item !== undefined && answer.items !== undefined) dropItem();
      if (wanted !== null) act.current(wanted, answer, 0);
    },
    // Typed on, or closed: what was asked for the text before is off.
    onLeave: () => {
      asked.current = null;
    },
  });
  const list = useMemo(() => found?.rows ?? [], [found]);
  /** The items in place of the bills: no bill fits the text, or they were asked for. */
  const itemsOf = (of: BillsFound | null): readonly FoundItem[] | null =>
    of?.items !== undefined && of.items.length > 0 && (of.ids.length === 0 || lookFor === of.ask.text)
      ? of.items
      : null;
  const items = itemsOf(found);
  // No more than there are: the same rows again would take the list back to the chosen one.
  const itemsDrawn = Math.min(
    items?.length ?? 0,
    Math.max(drawn, Math.ceil((selected + NEAR_ROWS) / FIND_BILL_PAGE) * FIND_BILL_PAGE),
  );
  const itemRows = useMemo(() => items?.slice(0, itemsDrawn) ?? [], [items, itemsDrawn]);
  /** As one row over the bills. */
  const also = items === null ? (found?.items?.length ?? 0) : 0;
  /** What ↑ ↓ go through. */
  const length = items === null ? list.length : itemRows.length;
  /** The item every bill of an answer was found by. */
  const byItem = (of: BillsFound | null) => (of?.items === undefined ? of?.ask.item : undefined);
  /** The list is scrolled near the last row read, or the chosen one is: the bill after an opened one is there too. */
  const readOn = useCallback((then: () => void) => {
    const el = table.current;
    if (el && el.clientHeight > 0 && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_PX) then();
  }, []);
  useEffect(() => {
    if (selected >= list.length - NEAR_ROWS) more();
    else readOn(more);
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
  /** A scanned code ends in the bill's whole rupees. */
  const unit = useMemo(() => toMoney(10 ** money.minorUnits), [money.minorUnits]);
  /** Another bill: what was said about the last one goes. */
  const forget = () => {
    setWhy(null);
    view.forget();
  };

  /** The item the opened bill was found by: what is asked for meanwhile may be another list. */
  const openedBy = useRef<string | undefined>(undefined);
  const open = async (row: FindBillRow | undefined, by = byItem(found)) => {
    if (row === undefined || view.busy) return;
    setWhy(null);
    const at = list.indexOf(row);
    openedBy.current = by;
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
  const here = opened?.sheet ?? (items === null ? list[selected] : undefined);
  const noReturn = (b: { status: FindBillRow['status']; kind: FindBillRow['kind'] }) =>
    b.status === 'voided'
      ? t('findBill.voidedNoReturn')
      : b.kind === 'return'
        ? t('findBill.returnNoReturn')
        : null;
  const startReturn = async (bill: typeof here, by: string | undefined) => {
    if (bill === undefined || onReturn === undefined || busy) return;
    let reason = noReturn(bill);
    forget();
    if (reason === null) {
      setStarting(true);
      try {
        reason = await onReturn(bill.id, opened ? 'bill' : 'list', by);
      } finally {
        setStarting(false);
      }
    }
    setWhy(reason);
  };
  /** Another text in the search: a whole bill number is looked for everywhere, and leaves the item. */
  const search = (next: string) => {
    setText(next);
    setLookFor(null);
    if (item !== null && isBillNumber(next, unit)) dropItem();
    forget();
  };
  /** Every bill with this item on it, the newest first, in the days it was counted in. The keys stay where they are. */
  const showBills = (chosen: FoundItem, { ask: { text: typed, period } }: BillsFound) => {
    const counted = periodFor(typed, period, unit);
    if (periodFor('', picked, unit, true) !== counted) setPicked(counted);
    setItem({ item: chosen, text: typed });
    setText('');
    setSort(NEWEST);
    setSelected(0);
    forget();
  };
  /** The items of the text, in place of the bills that fit it. */
  const showItems = (of: BillsFound) => {
    setLookFor(of.ask.text);
    setSelected(0);
    setDrawn(FIND_BILL_PAGE);
    forget();
  };
  /** Back to the items the chosen one was among, as they were looked for. */
  const leaveItem = () => {
    if (item === null) return;
    setText(item.text);
    setLookFor(item.text);
    dropItem();
    forget();
    focusNext.current = 'box';
  };
  /** Does it with the open bill, or the row `at` of an answer. Nothing of an item comes back or is copied. */
  const run = (what: Act, of: BillsFound | null, at: number) => {
    if (opened === null && of !== null) {
      const its = itemsOf(of);
      if (its !== null) return what === 'open' && its[at] !== undefined ? showBills(its[at], of) : undefined;
      if (at === ALSO) return what === 'open' ? showItems(of) : undefined;
    }
    const row = of?.rows[at];
    if (what === 'open') void open(row, byItem(of));
    else if (what === 'print') void print(row);
    else if (opened) void startReturn(opened.sheet, openedBy.current);
    else void startReturn(row, byItem(of));
  };
  useLayoutEffect(() => {
    act.current = run;
  });
  /** Does it with the open bill, or the selected one of the list for what is typed now, once that list is back. */
  const ask = (what: Act) => {
    // At once: `act` is only for later, and may still be the last drawing's.
    if (opened || found?.ask === asking) run(what, found, selected);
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
    const columns: readonly BillColumn[] = item === null ? BILL_COLUMNS : ITEM_BILL_COLUMNS;
    const at = columns.indexOf(sort.by) + step;
    const by = columns[(at + columns.length) % columns.length]!;
    sortTo({ by, up: FIRST_UP(by) });
  };
  /** A list that sorts by the keys: the items don't. */
  const sorts = !opened && items === null && list.length > 0;

  // A scan with the keys not in the search box: a label's letters would be P, which prints, and S, which sorts, and its
  // Enter would open a bill. Keys faster than a person types go to the search, so P and S wait for the next one.
  const keys = useRef<KeyRun | null>(null);
  const letter = useRef<{ key: 'p' | 's'; timer: number } | null>(null);
  const press = (key: 'p' | 's') => {
    if (key === 'p') ask('print');
    else if (sorts) sortTo({ ...sort, up: !sort.up });
  };
  const pressed = useRef(press);
  useLayoutEffect(() => {
    pressed.current = press;
  });
  /** The letter waiting, if one is, and no longer. */
  const takeLetter = () => {
    const was = letter.current;
    if (was !== null) window.clearTimeout(was.timer);
    letter.current = null;
    return was?.key ?? null;
  };
  useEffect(() => () => void takeLetter(), []);
  /** A letter or digit outside the search box. */
  const onLetter = (e: KeyboardEvent<HTMLElement>) => {
    if (e.repeat) return;
    keys.current = runWith(keys.current, { key: e.key, at: e.timeStamp, text: '' });
    const scanned = keys.current.keys;
    takeLetter();
    if (scanned.length > 1) {
      e.preventDefault();
      keys.current = null;
      if (opened) view.close();
      search(scanned);
      focusNext.current = 'end';
      return;
    }
    const key = e.key.toLowerCase();
    if (key !== 'p' && key !== 's') return;
    e.preventDefault();
    const timer = window.setTimeout(() => {
      letter.current = null;
      pressed.current(key);
    }, SCAN_MS);
    letter.current = { key, timer };
  };

  /** Another counter's bill can be copied only from the server's whole bill (owner answer 4). */
  const chosen = items === null ? list[selected] : undefined;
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
    const onButton = e.key === ' ' && e.target instanceof Element && e.target.closest('button') !== null;
    if (!inSearch && [...e.key].length === 1 && !onButton) return onLetter(e);
    // Another key after a letter: the letter was one of its own.
    const waiting = e.key === 'Shift' ? null : takeLetter();
    if (waiting !== null) press(waiting);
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
    // Held down, it empties the box and stops there.
    if (e.key === 'Backspace' && !e.repeat && (!inSearch || text === '')) {
      if (item !== null) {
        e.preventDefault();
        return leaveItem();
      }
      // The items asked for over the bills: back to these.
      if (!inSearch && items !== null && lookFor !== null && list.length > 0) {
        e.preventDefault();
        setLookFor(null);
        return pick(ALSO);
      }
    }
    if (!inSearch && sorts && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      return sortBeside(e.key === 'ArrowRight' ? 1 : -1);
    }
    const up = e.key === 'ArrowUp' && also > 0 && selected <= 0;
    const next = up ? ALSO : moveSelection(selected, e.key, length);
    if (next === null) return;
    e.preventDefault();
    pick(next);
    if (e.target !== table.current) toTable();
  };

  /** What the list on the screen is of: the days it covers, and what it was searched for. */
  const ofItem = byItem(found) !== undefined;
  const shown = found && {
    period: periodFor(found.ask.text, found.ask.period, unit, ofItem),
    query: found.ask.text.trim(),
    ofItem,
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
                placeholder={t(item === null ? 'findBill.placeholder' : 'findBill.placeholderOfItem')}
                aria-expanded={length > 0}
                aria-controls="find-bill-results"
                aria-activedescendant={
                  selected === ALSO ? ALSO_ID : length > 0 ? `find-bill-results-${selected}` : undefined
                }
                value={text}
                // Back from Return, or from another window: the next number takes the place of this one.
                onFocus={(e) => {
                  if (e.relatedTarget === null) e.currentTarget.select();
                }}
                onChange={(e) => search(e.target.value)}
              />
            </div>
            <FindBillPeriods
              lit={periodFor(text, picked, unit, item !== null)}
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
                    {items === null
                      ? t('findBill.count', { count: found.ids.length })
                      : t('findBill.items.count', { count: items.length })}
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
            <FullButton
              main
              keys="Enter"
              off={items === null && selected !== ALSO && here === undefined}
              onClick={() => ask('open')}
            >
              {t(
                items !== null
                  ? 'findBill.items.open'
                  : selected === ALSO
                    ? 'findBill.items.show'
                    : 'findBill.open',
              )}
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
        <>
          {item !== null && <ItemChip item={item.item} onLeave={leaveItem} />}
          <div className={tableClass}>
            <div
              ref={table}
              tabIndex={-1}
              aria-keyshortcuts={`ArrowUp ArrowDown ArrowLeft ArrowRight S Enter P F2${onReturn ? ' F3' : ''}${item === null ? '' : ' Backspace'}`}
              onScroll={() => readOn(items === null ? more : () => setDrawn(itemsDrawn + FIND_BILL_PAGE))}
              className={scrollClass}
            >
              {items !== null ? (
                <ItemHeadings className={cn(headClass, 'text-muted-foreground')} />
              ) : (
                <div
                  role="row"
                  className={cn(headClass, ofItem ? ITEM_BILL_GRID : BILL_GRID, 'text-muted-foreground')}
                >
                  {(ofItem ? ITEM_BILL_COLUMNS : BILL_COLUMNS).map((by) => {
                    const next = afterPress(by);
                    return (
                      <SortHeading
                        key={by}
                        label={t(ofItem && by === 'total' ? 'findBill.col.billTotal' : `findBill.col.${by}`)}
                        up={sort.by === by ? sort.up : null}
                        next={
                          list.length === 0 ? null : t(`findBill.sorts.${next.by}${next.up ? 'Up' : 'Down'}`)
                        }
                        number={NUMBERS.has(by)}
                        onPress={() => sortTo(next)}
                      />
                    );
                  })}
                  <span role="columnheader" aria-label={t('findBill.col.status')} />
                </div>
              )}
              {also > 0 && found && (
                <AlsoItems
                  count={also}
                  text={found.ask.text.trim()}
                  selected={selected === ALSO}
                  onOpen={() => {
                    showItems(found);
                    toTable();
                  }}
                />
              )}
              {items !== null && found ? (
                <OptionList
                  id="find-bill-results"
                  label={t('findBill.items.list')}
                  items={itemRows}
                  selected={selected}
                  itemKey={(i) => i.id}
                  onSelect={(i) => {
                    pick(i);
                    toTable();
                  }}
                  onChoose={(i) => showBills(itemRows[i]!, found)}
                  className={listClass}
                >
                  {(i) => <ItemRow item={i} last={clock.when(i.last)} locale={money.locale} />}
                </OptionList>
              ) : shown !== null && list.length === 0 ? (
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
        </>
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
function Nothing({ period, query, ofItem }: { period: FindPeriod; query: string; ofItem: boolean }) {
  const { t } = useTranslation();
  const none = ofItem ? 'findBill.noneOfItem' : 'findBill.none';
  const noneFor = ofItem ? 'findBill.noneOfItemFor' : 'findBill.noneFor';
  const Icon = query === '' ? ReceiptText : SearchX;
  return (
    <div
      data-testid="nothing"
      className="mx-auto flex h-[calc(100%-34px)] min-h-[220px] max-w-[680px] flex-col items-center justify-center gap-0.5 px-6 text-center text-muted-foreground"
    >
      <Icon aria-hidden className="mb-2.5 size-12 flex-none text-faint" strokeWidth={1.5} />
      <strong className="max-w-full truncate text-base font-semibold text-key-ink">
        {query === '' ? t(`${none}.${period}`) : t(`${noneFor}.${period}`, { text: query })}
      </strong>
      <span>
        {t(
          ofItem
            ? period === 'last90'
              ? 'findBill.noneHelp.again'
              : 'findBill.noneHelp.longer'
            : query === ''
              ? 'findBill.noneHelp.another'
              : period === 'last90'
                ? 'findBill.noneHelp.all'
                : 'findBill.noneHelp.longer',
        )}
      </span>
    </div>
  );
}
