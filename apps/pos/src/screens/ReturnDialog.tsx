import {
  add,
  money as toMoney,
  mulQty,
  refundFor,
  returnable,
  RETURN_CONDITIONS,
  RETURN_REASONS,
  type BillReturn,
  type Money,
  type OriginalLabour,
  type Qty,
  type ReturnLineInput,
  type ReturnReason,
  type ReturnSource,
} from '@erp/domain';
import { cn, formatMoney, moveSelection, type MoneyFormat } from '@erp/ui';
import { ChevronRight, Minus, Plus, ReceiptText, ScanBarcode, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { formatQty } from '../bill/bill-state';
import type { BillFitter, LineItem } from '../bill/open-bill';
import { keepKeys } from '../counter/keep-keys';
import type { Counter } from '../counter';
import type { FoundBill, ReturnableBill } from '../db/returns';
import { amountText, readAmount } from '../popup/amount-text';
import { AmountInput, boxClass, SearchBox } from '../popup/parts';
import { Popup } from '../popup/Popup';
import { markOf, NO_MARK, readBack, stepBack, typedQty, type Back, type Mark } from '../popup/return-marks';
import type { BillItem, SearchResult } from '../search/search-index';

// Return and exchange (`F3`, POS-12, PRD W6, POS spec §19, W1-13; W2-59 part E, D-169): find the bill (scan its code,
// type its number, a phone or a date), mark what comes back of each line with a reason and where it goes, and put it on
// the bill; or, with no receipt (a lost bill, a bill from before go-live), pick the items and the refund price, which a
// manager approves next. Esc goes one step back. *Change* on the bill opens the marks again. The approval and the bill
// itself are CounterScreen's; the rules are the domain's (`replaceReturn`).

/** What the dialog hands back: the return's source and lines, and how each item shows on the bill. */
export interface ReturnChoice {
  source: ReturnSource;
  lines: ReturnLineInput[];
  /** The original's Labour Charges to refund too, ticked (W2-39): a manager approves them; absent when none. */
  labour?: OriginalLabour[];
  items: Record<string, LineItem>;
  /** How the refunded Labour Charges show on the bill: their fitter (W2-39). */
  fitters?: Record<string, BillFitter>;
}

type ReturnCounter = Pick<
  Counter,
  'findBills' | 'returnableBill' | 'billItem' | 'search' | 'noReceiptPrice' | 'fitters'
>;

interface LinesStep {
  step: 'lines';
  bill: ReturnableBill;
  items: Record<string, BillItem | null>;
  /** By line number. */
  marks: Record<number, Mark>;
  /** The bill's fitters by id, for its Labour Charges (W2-39). */
  fitters: Record<string, BillFitter>;
  /** The Labour Charges come back too (W2-39): off until someone ticks it. */
  refundLabour: boolean;
  /** The bill was found by an item on it (W2-77, D-186): a manager approves the return. */
  byItem: boolean;
}
interface FreeItem extends Mark {
  id: string;
  item: BillItem;
  price: string;
  suggested: Money | null;
}
interface NoneStep {
  step: 'none';
  ref: string;
  rows: FreeItem[];
}
type Step = { step: 'find' } | LinesStep | NoneStep;

/** One line of the table: what is marked, what that means now, and how to change it. */
interface Row {
  key: string;
  itemId: string;
  name: string;
  small: string;
  mark: Mark;
  /** What can still come back; null without a receipt. */
  left: Qty | null;
  back: Back;
  /** What this line refunds, once it can. */
  refund: Money | null;
  set: (mark: Mark) => void;
  /** Without a receipt: the refund of one, and the bin. */
  free?: {
    price: string;
    setPrice: (text: string) => void;
    remove: () => void;
  };
}

const lineItemOf = (i: BillItem | null | undefined, id: string): LineItem =>
  i
    ? {
        code: i.code,
        name: i.name,
        variant: i.variant,
        spec: i.spec,
        unit: i.unit ?? null,
      }
    : { code: '', name: id, variant: null, spec: null, unit: null };

/** At most this many items under the no-receipt search: they lie over the table, inside the pop-up. */
const HITS = 5;
const columns = {
  lines: 'grid-cols-[minmax(0,1fr)_170px_140px_164px_96px]',
  none: 'grid-cols-[minmax(0,1fr)_108px_96px_140px_164px_96px_30px]',
};
const small = 'block truncate text-[12.5px] text-muted-foreground';
const field = 'h-9 rounded-[9px] px-2 text-sm';
const figure = 'text-end text-[15px] font-semibold whitespace-nowrap tabular-nums';

export function ReturnDialog({
  counter,
  money,
  timeZone,
  windowDays,
  today,
  customerName,
  initialBillId,
  foundBy,
  marked,
  startAt,
  backLabel,
  beforeOpen,
  onChoose,
  onClose,
}: {
  counter: ReturnCounter;
  money: MoneyFormat;
  timeZone: string;
  /** The tenant's window, for the hint on an old bill. */
  windowDays: number;
  /** Today's business date. */
  today: string;
  customerName: (id: string | null) => string;
  /** A bill to open at once: from Find bill, or a void whose money had arrived (W1-23). `beforeOpen` isn't asked. */
  initialBillId?: string;
  /** With `initialBillId`: the item that bill was found by (W2-77, D-186), which its lines start on. */
  foundBy?: string;
  /** The return already on the bill, opened again as it was marked (*Change*, W2-59). */
  marked?: BillReturn;
  /** With `marked`: the row to start on, by the original's line, or its own id without a receipt (`Q`, W2-66). */
  startAt?: string | undefined;
  /** Opened over Find bill (W2-76): the way back is there, not to the counter. */
  backLabel?: string;
  /**
   * Guard 1 (W1-23): asked before a bill's lines open; false when the bill isn't returned here (it is voided
   * instead, and the counter has taken over).
   */
  beforeOpen?: (bill: { id: string; number: string }) => Promise<boolean>;
  /** Puts the return on the bill (after an approval, if it needs one); answers the i18n key of what is wrong. */
  onChoose: (choice: ReturnChoice) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const m = (minor: number) => formatMoney(minor, money);
  const n = (q: Qty) => formatQty(q, money.locale);
  /** Opened on something: nothing shows until it is read, and Esc closes instead of going to the search. */
  const direct = initialBillId !== undefined || marked !== undefined;
  const [state, setState] = useState<Step | null>(direct ? null : { step: 'find' });
  /** What Enter found wrong, or the counter's answer, already in words; the next change takes it away. */
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const change = (next: Step) => {
    setError(null);
    setState(next);
  };

  // The search for the bill. A scan types the number and Enter at once, before the query for it is back: Enter then
  // waits for that list instead of opening a bill found for a part of the number (as the void does, W2-37).
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<FoundBill[]>([]);
  const [listedFor, setListedFor] = useState('');
  /** In `found`; its length is the No receipt row, and null nothing. */
  const [selected, setSelected] = useState<number | null>(null);
  const waiting = useRef(false);
  const latest = useRef(0);
  // The no-receipt item search.
  const [itemQuery, setItemQuery] = useState('');
  const [items, setItems] = useState<SearchResult[] | null>(null);
  const [itemsFor, setItemsFor] = useState('');
  const [itemSel, setItemSel] = useState(0);
  const itemBox = useRef<HTMLInputElement>(null);

  // Each step has its own first field; Radix sees to it only when the pop-up opens.
  const step = state?.step;
  const focusFirst = () => {
    const el = body.current?.querySelector<HTMLElement>('[data-autofocus]');
    el?.focus();
    if (el instanceof HTMLInputElement) el.select();
  };
  useEffect(() => {
    if (step !== undefined) focusFirst();
  }, [step]);
  useEffect(() => {
    body.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);
  /** A field that has just come (a note, an item's quantity) and should have the keys: its id, until it is there. */
  const focusOn = useRef<string | null>(startAt === undefined ? null : `${uid}-qty-${startAt}`);
  useEffect(() => {
    const el = focusOn.current === null ? null : document.getElementById(focusOn.current);
    if (el === null) return;
    focusOn.current = null;
    el.focus();
    if (el instanceof HTMLInputElement) el.select();
  });

  const date = (iso: string) =>
    new Intl.DateTimeFormat(money.locale, {
      timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  const isOld = (businessDate: string) =>
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${businessDate}T00:00:00Z`)) / 86_400_000 > windowDays;

  /** A bill's lines, with the marks and the tick they start with; null when this counter doesn't have the bill. */
  const readBill = async (id: string, was?: BillReturn): Promise<LinesStep | null> => {
    const bill = await counter.returnableBill(id);
    if (bill === null) return null;
    const ids = [...new Set(bill.lines.map((l) => l.itemId))];
    const looked = await Promise.all(ids.map((x) => counter.billItem(x, null)));
    const charged = new Set(bill.labour.map((l) => l.fitterId));
    const fitters = charged.size === 0 ? [] : (await counter.fitters()).filter((f) => charged.has(f.id));
    return {
      step: 'lines',
      bill,
      items: Object.fromEntries(ids.map((x, i) => [x, looked[i] ?? null])),
      marks: Object.fromEntries(
        (was?.lines ?? []).flatMap((l) => (l.originalLineNo === null ? [] : [[l.originalLineNo, markOf(l)]])),
      ),
      fitters: Object.fromEntries(fitters.map((f) => [f.id, { code: f.code, name: f.name }])),
      refundLabour: (was?.labour?.length ?? 0) > 0,
      byItem: was?.source.kind === 'bill' && was.source.byItem === true,
    };
  };
  const readItems = async (was: BillReturn): Promise<NoneStep> => {
    const looked = await Promise.all(was.lines.map((l) => counter.billItem(l.itemId, null)));
    return {
      step: 'none',
      ref: was.source.kind === 'none' ? (was.source.ref ?? '') : '',
      rows: was.lines.flatMap((l, i) => {
        const item = looked[i];
        return item
          ? [
              {
                ...markOf(l),
                id: l.id,
                item,
                price: amountText(l.unitPrice, money),
                suggested: l.suggested,
              },
            ]
          : [];
      }),
    };
  };
  const openBill = async (b: Pick<FoundBill, 'id'>) => {
    const next = await readBill(b.id);
    if (next === null) return setError(t('return.notHere'));
    if (beforeOpen && !(await beforeOpen({ id: next.bill.id, number: next.bill.number }))) return;
    change(next);
  };
  const started = useRef(false);
  useEffect(() => {
    if (!direct || started.current) return;
    started.current = true;
    void (
      marked?.source.kind === 'none'
        ? readItems(marked)
        : readBill(marked?.source.kind === 'bill' ? marked.source.id : initialBillId!, marked)
    ).then((read) => {
      const next = read?.step === 'lines' && foundBy !== undefined ? { ...read, byItem: true } : read;
      setState(next ?? { step: 'find' });
      if (next === null) setError(t('return.notHere'));
    });
    // Once, for what the pop-up was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Searches the bills as the text is typed or scanned; an older answer never replaces a newer one. */
  const findBills = (text: string) => {
    setQuery(text);
    setError(null);
    waiting.current = false;
    const request = ++latest.current;
    if (text.trim() === '') {
      setFound([]);
      setListedFor(text);
      return setSelected(null);
    }
    void counter.findBills(text).then((list) => {
      if (request !== latest.current) return;
      setFound(list);
      setListedFor(text);
      setSelected(list.length > 0 ? 0 : null);
      // An Enter that came before this list: its first bill, the one selected now.
      if (waiting.current && list[0]) void openBill(list[0]);
      waiting.current = false;
    });
  };
  const openNone = () => change({ step: 'none', ref: '', rows: [] });
  const openSelected = () => {
    if (selected !== null && selected === found.length) return openNone();
    if (listedFor !== query) return void (waiting.current = true);
    const b = selected === null ? undefined : found[selected];
    if (b) void openBill(b);
  };
  const onFindKey = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (by === 0) return;
    e.preventDefault();
    const all = found.length + 1;
    setSelected(selected === null ? (by === 1 ? 0 : all - 1) : (selected + by + all) % all);
  };

  /** Searches the catalog for a no-receipt return. */
  const findItems = (text: string) => {
    setItemQuery(text);
    waiting.current = false;
    const request = ++latest.current;
    if (text.trim() === '') return setItems(null);
    void counter.search(text).then((r) => {
      if (request !== latest.current) return;
      setItems(r.slice(0, HITS));
      setItemsFor(text);
      setItemSel(0);
      // An Enter that came before this list, as in the search for the bill.
      if (waiting.current) void addItem(r[0]);
      waiting.current = false;
    });
  };
  const addItem = async (r: SearchResult | undefined) => {
    const item = r && (await counter.billItem(r.id, null));
    if (!item) return;
    const suggested = await counter.noReceiptPrice(item.itemId);
    const id = crypto.randomUUID();
    setError(null);
    setState((s) =>
      s?.step === 'none'
        ? {
            ...s,
            rows: [
              ...s.rows,
              {
                ...NO_MARK,
                reason: 'changed_mind',
                qty: '1',
                id,
                item,
                suggested,
                price: suggested === null ? '' : amountText(suggested, money),
              },
            ],
          }
        : s,
    );
    findItems('');
    focusOn.current = `${uid}-qty-${id}`;
  };
  const onItemKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const next = moveSelection(itemSel, e.key, items?.length ?? 0);
    if (next !== null) {
      e.preventDefault();
      setItemSel(next);
    } else if (e.key === 'Enter' && itemQuery.trim() !== '') {
      e.preventDefault();
      if (items === null || itemsFor !== itemQuery) waiting.current = true;
      else void addItem(items[itemSel]);
    }
  };

  /** One step back; from the search, or from what the pop-up was opened on, out. */
  const goBack = () => {
    if (state?.step === 'find' || direct) return onClose();
    findItems('');
    change({ step: 'find' });
  };

  if (state === null) return null;
  const rows = state.step === 'lines' ? billRows(state) : state.step === 'none' ? freeRows(state) : [];
  const openLabour = state.step === 'lines' ? state.bill.labour.filter((l) => !l.refunded) : [];
  // Ticked, every charge not refunded yet comes back, whole (W2-39).
  const labour = state.step === 'lines' && state.refundLabour ? openLabour : [];
  const here = rows.filter((r) => r.back.kind !== 'none');
  const wrong = here.find((r) => r.back.kind !== 'ok');
  const noNote = here.find((r) => r.mark.reason === 'other' && r.mark.note.trim() === '');
  const noPrice = here.find((r) => r.refund === null && r.back.kind === 'ok');
  const nothing = here.length === 0 && labour.length === 0;
  const ready = !nothing && !wrong && !noNote && !noPrice;
  const total = [...here.map((r) => r.refund ?? toMoney(0)), ...labour.map((l) => l.amount)].reduce(
    (a, b) => add(a, b),
    toMoney(0),
  );
  const ids = (key: string) => ({
    qty: `${uid}-qty-${key}`,
    note: `${uid}-note-${key}`,
    price: `${uid}-price-${key}`,
  });
  const go = (id: string) => {
    const el = document.getElementById(id);
    el?.focus();
    if (el instanceof HTMLInputElement) el.select();
  };
  const whatIsWrong = (r: Row) =>
    r.back.kind === 'over'
      ? r.left === null
        ? t('return.badQty')
        : t('return.over', { left: n(r.left) })
      : r.back.kind === 'part'
        ? t('return.whole')
        : t('return.badQty');

  const submit = async () => {
    if (busy || state.step === 'find') return;
    if (wrong) return go(ids(wrong.key).qty);
    if (noNote) {
      setError(t('approval.noteRequired'));
      return go(ids(noNote.key).note);
    }
    if (noPrice) {
      setError(t('return.typePrice'));
      return go(ids(noPrice.key).price);
    }
    if (nothing) {
      setError(t(state.step === 'none' && rows.length === 0 ? 'return.firstItem' : 'return.markSomething'));
      return focusFirst();
    }
    setBusy(true);
    const problem = await onChoose(state.step === 'lines' ? fromBill(state) : withoutReceipt(state));
    setBusy(false);
    if (problem) setError(t(problem));
  };
  const qtyOf = (r: Row | undefined): Qty | null => (r?.back.kind === 'ok' ? r.back.qty : null);

  function fromBill(s: LinesStep): ReturnChoice {
    return {
      source: {
        kind: 'bill',
        id: s.bill.id,
        number: s.bill.number,
        businessDate: s.bill.businessDate,
        customerId: s.bill.customerId,
        ...(s.byItem ? { byItem: true as const } : {}),
      },
      lines: s.bill.lines.flatMap((l) => {
        const r = rows.find((x) => x.key === String(l.lineNo));
        const back = qtyOf(r);
        if (r === undefined || back === null) return [];
        return [
          {
            ...lineOf(r.mark, l.itemId, back, takesParts(s, l)),
            original: { line: l, returned: l.returned },
            price: null,
            suggested: null,
          },
        ];
      }),
      items: Object.fromEntries(Object.entries(s.items).map(([id, i]) => [id, lineItemOf(i, id)])),
      ...(labour.length > 0 ? { labour, fitters: s.fitters } : {}),
    };
  }
  function withoutReceipt(s: NoneStep): ReturnChoice {
    return {
      source: { kind: 'none', ref: s.ref.trim() === '' ? null : s.ref.trim() },
      lines: s.rows.flatMap((x) => {
        const back = qtyOf(rows.find((r) => r.key === x.id));
        const price = readAmount(x.price, money.minorUnits);
        if (back === null || price.kind !== 'ok') return [];
        return [
          {
            ...lineOf(x, x.item.itemId, back, x.item.allowsFraction),
            original: null,
            price: price.value,
            suggested: x.suggested,
          },
        ];
      }),
      items: Object.fromEntries(s.rows.map((r) => [r.item.itemId, lineItemOf(r.item, r.item.itemId)])),
    };
  }
  function lineOf(mark: Mark, itemId: string, back: Qty, allowsFraction: boolean) {
    return {
      id: crypto.randomUUID(),
      itemId,
      qty: back,
      allowsFraction,
      reason: mark.reason,
      note: mark.note.trim() === '' ? null : mark.note,
      condition: mark.condition,
    };
  }
  /** Sold in parts (a hose by the metre); an item this counter no longer has tells by what was sold. */
  function takesParts(s: LinesStep, l: ReturnableBill['lines'][number]) {
    return s.items[l.itemId]?.allowsFraction ?? l.qty % 1000 !== 0;
  }

  function billRows(s: LinesStep): Row[] {
    return s.bill.lines.flatMap((l): Row[] => {
      // What came back on an exchange doesn't come back again.
      if (l.isReturn) return [];
      const item = s.items[l.itemId];
      const mark = s.marks[l.lineNo] ?? NO_MARK;
      const left = returnable(l, l.returned).qty;
      const back = left > 0 ? readBack(mark.qty, left, takesParts(s, l)) : { kind: 'none' as const };
      return [
        {
          key: String(l.lineNo),
          itemId: l.itemId,
          name: item?.name ?? l.itemId,
          small: [
            item?.code,
            item?.variant,
            t('return.sold', { qty: n(l.qty), price: m(l.unitPrice) }),
            l.returned.qty > 0 && left > 0 && t('return.backAlready', { qty: n(l.returned.qty) }),
          ]
            .filter(Boolean)
            .join(' · '),
          mark,
          left,
          back,
          refund: back.kind === 'ok' ? refundFor(l, l.returned, back.qty) : null,
          set: (next) => change({ ...s, marks: { ...s.marks, [l.lineNo]: next } }),
        },
      ];
    });
  }
  function freeRows(s: NoneStep): Row[] {
    return s.rows.map((r): Row => {
      const back = readBack(r.qty, null, r.item.allowsFraction);
      const price = readAmount(r.price, money.minorUnits);
      const set = (next: Partial<FreeItem>) =>
        change({
          ...s,
          rows: s.rows.map((x) => (x.id === r.id ? { ...x, ...next } : x)),
        });
      return {
        key: r.id,
        itemId: r.item.itemId,
        name: r.item.name,
        small: [
          r.item.code,
          r.item.variant,
          r.suggested === null ? t('return.noSuggestion') : t('return.lowest', { price: m(r.suggested) }),
        ]
          .filter(Boolean)
          .join(' · '),
        mark: r,
        left: null,
        back,
        refund: back.kind === 'ok' && price.kind === 'ok' ? mulQty(back.qty, price.value) : null,
        set,
        free: {
          price: r.price,
          setPrice: (text) => set({ price: text }),
          remove: () => {
            change({ ...s, rows: s.rows.filter((x) => x.id !== r.id) });
            itemBox.current?.focus();
          },
        },
      };
    });
  }

  if (state.step === 'find') return findView();
  return state.step === 'lines' ? linesView(state) : noneView(state);

  function findView() {
    const none = selected === found.length && selected !== null;
    const optionId = (i: number) => (i === found.length ? `${uid}-none` : `${uid}-bill-${i}`);
    const blank = query.trim() === '';
    return (
      <Popup
        key="return"
        title={t('return.title')}
        width={580}
        actionLabel={t(none ? 'return.continue' : 'return.open')}
        off={selected === null}
        onClose={goBack}
        onSubmit={openSelected}
      >
        <div ref={body} className="flex min-w-0 flex-col gap-3.5">
          <SearchBox
            aria-label={t('return.search')}
            aria-expanded
            aria-controls={`${uid}-bills ${uid}-other`}
            aria-activedescendant={selected === null ? undefined : optionId(selected)}
            placeholder={t('return.searchHint')}
            value={query}
            onChange={(e) => findBills(e.target.value)}
            onKeyDown={onFindKey}
          />
          {/* As high with one bill as with ten: nothing moves while somebody types. */}
          <div className="-mx-2 h-[256px] overflow-y-auto px-2">
            {error !== null ? (
              <p
                role="alert"
                className="sticky top-0 m-0 h-6 truncate bg-surface text-[12.5px] font-medium text-bad"
              >
                {error}
              </p>
            ) : (
              !blank && (
                <p className="sticky top-0 m-0 h-6 bg-surface text-[12.5px] text-muted-foreground">
                  {found.length > 0 && t('return.found', { count: found.length })}
                </p>
              )
            )}
            {blank && error === null && (
              <div className="flex h-full flex-col items-center justify-center gap-1 text-muted-foreground">
                <ScanBarcode aria-hidden strokeWidth={1.25} className="mb-1 size-14 text-head-ink" />
                <strong className="text-base font-semibold text-ink">{t('return.scan')}</strong>
                <span>{t('return.scanHelp')}</span>
              </div>
            )}
            <div id={`${uid}-bills`} role="listbox" aria-label={t('return.bills')}>
              {found.map((b, i) => (
                <div
                  key={b.id}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === selected}
                  onClick={() => {
                    setSelected(i);
                    void openBill(b);
                  }}
                  className="grid h-14 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 hover:bg-bg aria-selected:bg-select"
                >
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <strong className="flex-none font-mono text-[14.5px] font-semibold">{b.number}</strong>
                      {b.replacedNumber !== null ? (
                        // A bill corrected in the back office (W2-50): the return is made of its current version.
                        <Chip tone="warn">
                          {t('return.correctedFrom', {
                            number: b.replacedNumber,
                          })}
                        </Chip>
                      ) : (
                        isOld(b.businessDate) && (
                          <Chip>{t('return.outsideWindow', { days: windowDays })}</Chip>
                        )
                      )}
                    </span>
                    <small className={small}>
                      {[
                        date(b.createdAt),
                        customerName(b.customerId),
                        t('recall.items', { count: b.lineCount }),
                      ].join(' · ')}
                    </small>
                  </span>
                  <b className={figure}>{m(b.total)}</b>
                </div>
              ))}
            </div>
            {!blank && listedFor === query && found.length === 0 && (
              <p className="m-0 py-7 text-center text-muted-foreground">
                {t('return.none')}
                <br />
                {t('return.noneHelp')}
              </p>
            )}
          </div>
          <div
            id={`${uid}-other`}
            role="listbox"
            aria-label={t('return.noReceipt')}
            className={cn('rounded-[14px] border', none ? 'border-transparent bg-select' : 'border-box')}
          >
            <div
              id={optionId(found.length)}
              role="option"
              aria-selected={none}
              onClick={openNone}
              className="group grid h-14 cursor-pointer grid-cols-[38px_minmax(0,1fr)_20px] items-center gap-3 px-3"
            >
              <span
                aria-hidden
                className="grid size-[38px] place-items-center rounded-full bg-key-strong text-key-ink group-aria-selected:bg-focus group-aria-selected:text-primary-foreground"
              >
                <ReceiptText className="size-5" />
              </span>
              <span className="min-w-0">
                <strong className="block text-[15px] font-semibold">{t('return.noReceipt')}</strong>
                <small className={small}>{t('return.noReceiptPick')}</small>
              </span>
              <ChevronRight aria-hidden className="size-[18px] text-head-ink" />
            </div>
          </div>
        </div>
      </Popup>
    );
  }

  function linesView(s: LinesStep) {
    const can = rows.filter((r) => (r.left ?? 0) > 0);
    const all = can.length > 0 && can.every((r) => r.back.kind === 'ok' && r.back.qty === r.left);
    return table(
      s,
      {
        title: t('return.linesTitle', { number: s.bill.number }),
        description: `${date(s.bill.createdAt)} · ${customerName(s.bill.customerId)}`,
        width: 980,
        aside: can.length > 0 && (
          <button
            type="button"
            className="h-10 flex-none cursor-pointer rounded-[10px] border border-line bg-surface px-4 font-medium hover:border-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field"
            onClick={() => {
              const marks = { ...s.marks };
              for (const r of can)
                marks[Number(r.key)] = {
                  ...r.mark,
                  qty: all ? '' : typedQty(r.left!),
                };
              change({ ...s, marks });
              focusFirst();
            }}
          >
            {t(all ? 'return.clearAll' : 'return.everything')}
          </button>
        ),
      },
      <>
        {isOld(s.bill.businessDate) && (
          <p className="m-0 rounded-[10px] bg-warn-soft px-3 py-2 font-medium text-warn">
            {t('return.windowNote', { days: windowDays })}
          </p>
        )}
        {s.byItem && (
          <p className="m-0 rounded-[10px] bg-warn-soft px-3 py-2 font-medium text-warn">
            {t('return.foundByItem')}
          </p>
        )}
      </>,
      s.bill.labour.length > 0 && labourRows(s),
    );
  }

  function noneView(s: NoneStep) {
    const open = itemQuery.trim() !== '' && items !== null;
    return table(
      s,
      {
        title: t('return.noReceiptTitle'),
        description: t('return.noReceiptHelp'),
        width: 1040,
        aside: (
          <input
            type="text"
            autoComplete="off"
            maxLength={40}
            aria-label={t('return.ref')}
            placeholder={t('return.ref')}
            className={cn(boxClass, field, 'w-[220px] flex-none px-3')}
            value={s.ref}
            onChange={(e) => change({ ...s, ref: e.target.value })}
          />
        ),
      },
      <div className="relative">
        <SearchBox
          ref={itemBox}
          aria-label={t('return.itemSearch')}
          aria-expanded={open}
          aria-controls={`${uid}-items`}
          aria-activedescendant={open && items[itemSel] ? `${uid}-item-${itemSel}` : undefined}
          placeholder={t('return.itemHint')}
          value={itemQuery}
          onChange={(e) => findItems(e.target.value)}
          onKeyDown={onItemKey}
        />
        {open && (
          <div
            id={`${uid}-items`}
            role="listbox"
            aria-label={t('search.results')}
            className="absolute inset-x-0 top-[54px] z-10 rounded-[14px] border border-line bg-surface p-1.5 shadow-lg"
          >
            {items.map((r, i) => (
              <div
                key={r.id}
                id={`${uid}-item-${i}`}
                role="option"
                aria-selected={i === itemSel}
                {...keepKeys}
                onClick={() => void addItem(r)}
                className="grid h-[50px] cursor-pointer grid-cols-[92px_minmax(0,1fr)] items-center rounded-[9px] px-3 hover:bg-bg aria-selected:bg-select"
              >
                <span className="truncate font-mono text-[13px]">{r.code}</span>
                <span className="truncate font-medium" title={r.name}>
                  {[r.name, r.variant].filter(Boolean).join(' ')}
                </span>
              </div>
            ))}
            {items.length === 0 && (
              <p className="m-0 truncate p-3.5 text-muted-foreground">
                {t('return.noItems', { text: itemQuery.trim() })}
              </p>
            )}
          </div>
        )}
      </div>,
    );
  }

  /** The marks of both: one table of one height, whatever is in it, and the refund beside the button. */
  function table(
    s: LinesStep | NoneStep,
    head: {
      title: string;
      description: string;
      width: number;
      aside: ReactNode;
    },
    above: ReactNode,
    after?: ReactNode,
  ) {
    const heads = [
      t('bill.head.item'),
      t('return.qtyBack'),
      ...(s.step === 'none' ? [t('return.price')] : []),
      t('return.reasonLabel'),
      t('return.conditionLabel'),
      t('refund.amount'),
    ];
    const can = s.step === 'lines' ? rows.filter((r) => (r.left ?? 0) > 0) : [];
    const first = (can.find((r) => r.itemId === foundBy) ?? can[0])?.key;
    const says =
      error !== null
        ? { text: error, bad: true, alert: true }
        : wrong
          ? { text: whatIsWrong(wrong), bad: true }
          : { text: nothing ? t('return.nothing') : t('refund.amount') };
    return (
      <Popup
        key="return"
        {...head}
        cancelLabel={backLabel ?? t(direct ? 'dialog.cancel' : 'dialog.back')}
        actionLabel={busy ? t('pay.saving') : t(marked ? 'return.save' : 'return.add')}
        off={!ready}
        busy={busy}
        onEscape={() => {
          // The item search is emptied first.
          if (s.step !== 'none' || itemQuery === '' || document.activeElement !== itemBox.current)
            return false;
          findItems('');
          return true;
        }}
        onClose={goBack}
        onSubmit={() => void submit()}
        summary={
          <span className="flex min-w-0 items-baseline gap-2.5">
            <span
              role={says.alert ? 'alert' : 'status'}
              title={says.text}
              className={cn('truncate', says.bad ? 'font-medium text-bad' : 'text-muted-foreground')}
            >
              {says.text}
            </span>
            {!nothing && !wrong && error === null && (
              <b
                data-testid="return-refund"
                className="flex-none font-display text-3xl leading-none font-bold text-back tabular-nums"
              >
                {m(total)}
              </b>
            )}
          </span>
        }
      >
        <div ref={body} className="flex min-w-0 flex-col gap-3.5">
          {above}
          {/* 297, not 296: the pop-up is an even height, so its centre and its lines fall on whole pixels. */}
          <div className="h-[297px] overflow-y-auto rounded-xl border border-line" onKeyDown={onArrows}>
            <div
              aria-hidden
              className={cn(
                'sticky top-0 z-[1] grid h-8 items-center gap-3.5 bg-head px-4 text-[11.5px] font-semibold tracking-[.06em] text-head-ink uppercase',
                columns[s.step],
              )}
            >
              {heads.map((h, i) => (
                <span key={h} className={cn(i === heads.length - 1 && 'text-end')}>
                  {h}
                </span>
              ))}
            </div>
            {rows.map((r) => line(s, r, r.key === first))}
            {after}
            {s.step === 'none' && rows.length === 0 && (
              <p className="m-0 py-7 text-center text-muted-foreground">{t('return.firstItem')}</p>
            )}
          </div>
        </div>
      </Popup>
    );
  }

  function line(s: LinesStep | NoneStep, r: Row, first: boolean) {
    const id = ids(r.key);
    const label = (word: string) => `${word} · ${r.name}`;
    const gone = r.left === 0;
    const isWrong = r.back.kind !== 'none' && r.back.kind !== 'ok';
    const on = r.back.kind !== 'none';
    const atMost = 'qty' in r.back && r.left !== null && r.back.qty >= r.left;
    const stepper = (by: 1 | -1, stop: boolean, name: string, icon: ReactNode) => (
      <button
        type="button"
        tabIndex={-1}
        aria-label={name}
        aria-disabled={stop || undefined}
        {...keepKeys}
        onClick={() => !stop && r.set({ ...r.mark, qty: stepBack(r.back, by, r.left) })}
        className={cn(
          'grid cursor-pointer place-items-center bg-soft',
          stop ? 'cursor-default text-faint' : 'hover:bg-primary hover:text-primary-foreground',
        )}
      >
        {icon}
      </button>
    );
    return (
      <div
        key={r.key}
        data-testid="return-line"
        className={cn('border-t border-hair', on && 'bg-marked', gone && 'bg-soft text-muted-foreground')}
      >
        <div className={cn('grid h-16 items-center gap-3.5 px-4', columns[s.step])}>
          <span className="min-w-0">
            <strong className="block truncate text-[14.5px] font-medium" title={r.name}>
              {r.name}
            </strong>
            <small className={small} title={r.small}>
              {r.small}
            </small>
          </span>
          {gone ? (
            <span className="col-span-4">{t('return.gone')}</span>
          ) : (
            <span className="flex items-center gap-2">
              <span
                className={cn(
                  'grid h-9 w-[108px] flex-none grid-cols-[32px_minmax(0,1fr)_32px] overflow-hidden rounded-[9px] border bg-surface',
                  isWrong ? 'border-bad' : 'border-box',
                )}
              >
                {stepper(
                  -1,
                  !on,
                  t('line.less', { item: r.name }),
                  <Minus className="size-4" strokeWidth={2.25} aria-hidden />,
                )}
                <input
                  id={id.qty}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  data-back=""
                  {...(first ? { 'data-autofocus': '' } : {})}
                  aria-label={label(t('return.qtyBack'))}
                  aria-invalid={isWrong || undefined}
                  placeholder="0"
                  value={r.mark.qty}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) =>
                    r.set({
                      ...r.mark,
                      qty: e.target.value.replace(/[^\d.]/g, ''),
                    })
                  }
                  className={cn(
                    'w-full min-w-0 border-x border-line text-center text-[15px] font-semibold tabular-nums outline-none placeholder:text-off-ink focus:shadow-[inset_0_0_0_2px_var(--field)]',
                    isWrong && 'text-bad',
                  )}
                />
                {stepper(
                  1,
                  atMost,
                  t('line.more', { item: r.name }),
                  <Plus className="size-4" strokeWidth={2.25} aria-hidden />,
                )}
              </span>
              {r.left !== null && (
                <small className={cn(small, isWrong && 'font-semibold text-bad')}>
                  {t(r.back.kind === 'over' ? 'return.onlyLeft' : 'return.ofLeft', { left: n(r.left) })}
                </small>
              )}
            </span>
          )}
          {r.free && (
            <AmountInput
              id={id.price}
              aria-label={label(t('return.price'))}
              locale={money.locale}
              className={cn(field, 'text-end')}
              value={r.free.price}
              onText={r.free.setPrice}
            />
          )}
          {on ? (
            <>
              <select
                aria-label={label(t('return.reasonLabel'))}
                className={cn(boxClass, field, 'font-medium')}
                value={r.mark.reason}
                onChange={(e) => {
                  const reason = e.target.value as ReturnReason;
                  // A defective part goes to Damaged (D-008).
                  r.set({
                    ...r.mark,
                    reason,
                    condition: reason === 'defective' ? 'defective' : r.mark.condition,
                  });
                  if (reason === 'other') focusOn.current = id.note;
                }}
              >
                {RETURN_REASONS.map((x) => (
                  <option key={x} value={x}>
                    {t(`return.reason.${x}`)}
                  </option>
                ))}
              </select>
              <span
                role="group"
                aria-label={label(t('return.conditionLabel'))}
                className="grid h-9 grid-cols-2 rounded-[10px] bg-key p-[3px]"
              >
                {RETURN_CONDITIONS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={r.mark.condition === c}
                    title={t(`return.goesHelp.${c}`)}
                    onClick={() => r.set({ ...r.mark, condition: c })}
                    className={cn(
                      'cursor-pointer rounded-[7px] text-[13px] font-medium text-muted-foreground focus-visible:outline-2 focus-visible:outline-field aria-pressed:font-semibold aria-pressed:shadow-sm',
                      c === 'defective'
                        ? 'aria-pressed:bg-warn-soft aria-pressed:text-warn'
                        : 'aria-pressed:bg-surface aria-pressed:text-ink',
                    )}
                  >
                    {t(`return.goes.${c}`)}
                  </button>
                ))}
              </span>
              <b className={figure}>{r.refund === null ? '–' : m(r.refund)}</b>
            </>
          ) : (
            r.free && <span className="col-span-3" />
          )}
          {r.free && (
            <button
              type="button"
              aria-label={t('line.delete', { item: r.name })}
              title={t('bill.head.delete')}
              onClick={r.free.remove}
              className="inline-grid size-[30px] cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-bad-soft hover:text-bad focus-visible:outline-2 focus-visible:outline-field"
            >
              <Trash2 className="size-[17px]" aria-hidden />
            </button>
          )}
        </div>
        {on && r.mark.reason === 'other' && (
          <div className="px-4 pb-3">
            <input
              id={id.note}
              type="text"
              autoComplete="off"
              maxLength={200}
              aria-label={label(t('return.note'))}
              placeholder={t('return.noteHint')}
              className={cn(boxClass, field, 'px-3')}
              value={r.mark.note}
              onChange={(e) => r.set({ ...r.mark, note: e.target.value })}
            />
          </div>
        )}
      </div>
    );
  }

  /** The bill's Labour Charges (W2-39): not refunded unless a manager lets them come back too, whole. */
  function labourRows(s: LinesStep) {
    return s.bill.labour.map((l) => (
      <div
        key={`labour-${l.lineNo}`}
        data-testid="return-labour"
        className={cn(
          'grid h-16 grid-cols-[minmax(0,1fr)_auto_96px] items-center gap-3.5 border-t border-hair px-4',
          l.refunded && 'bg-soft text-muted-foreground',
          !l.refunded && s.refundLabour && 'bg-marked',
        )}
      >
        <span className="min-w-0">
          <strong className="block truncate text-[14.5px] font-medium">
            {t('labour.line', {
              fitter: s.fitters[l.fitterId]?.name ?? t('labour.unknownFitter'),
            })}
          </strong>
          <small className={small}>{t(l.refunded ? 'return.labourRefunded' : 'return.labourKept')}</small>
        </span>
        {l === openLabour[0] ? (
          <label className="flex cursor-pointer items-center gap-2 font-medium">
            <input
              type="checkbox"
              className="size-[18px] cursor-pointer accent-primary"
              checked={s.refundLabour}
              onChange={(e) => change({ ...s, refundLabour: e.target.checked })}
            />
            {t('return.refundLabour', { count: openLabour.length })}
          </label>
        ) : (
          <span />
        )}
        <b className={cn(figure, (l.refunded || !s.refundLabour) && 'font-medium text-muted-foreground')}>
          {m(l.amount)}
        </b>
      </div>
    ));
  }

  /** ↑ ↓ go from quantity to quantity. */
  function onArrows(e: KeyboardEvent<HTMLElement>) {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (by === 0 || !(e.target instanceof HTMLInputElement) || !('back' in e.target.dataset)) return;
    e.preventDefault();
    const boxes = [...e.currentTarget.querySelectorAll<HTMLInputElement>('[data-back]')];
    boxes[boxes.indexOf(e.target) + by]?.focus();
  }
}

const Chip = ({ tone = 'plain', children }: { tone?: 'plain' | 'warn'; children: string }) => (
  <span
    title={children}
    className={cn(
      'min-w-0 truncate rounded-full px-[9px] py-0.5 text-xs font-medium',
      tone === 'warn' ? 'bg-warn-soft text-warn' : 'bg-key text-key-ink',
    )}
  >
    {children}
  </span>
);
