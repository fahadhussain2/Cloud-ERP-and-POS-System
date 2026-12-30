import { heldNumber, MAX_HOLD_LABEL_LENGTH, type PriceSince } from '@erp/domain';
import { cn, moveSelection } from '@erp/ui';
import { Printer, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { heldMatches, heldWhen, type HeldNames } from '../bill/held-list';
import type { HeldBill } from '../db/held';
import { BillSummary, boxClass, LabelRow, SearchBox } from '../popup/parts';
import { BarButton, Popup } from '../popup/Popup';

// Hold and recall (POS-08, POS spec §17, W1-12; W2-59 part D, D-169; W2-71, D-180). `F8` sets the open bill aside, with a
// name if one is typed; `Shift+F8` lists the branch's held bills, newest first, whoever held them and wherever. One Enter
// or a click opens one: the bill that is open is held first, and the pop-up says so. What needs a second word asks in the
// row. Del asks an owner's PIN. A bill held for a fitting can print a pick list with the hold, and again from the list. A
// pick list scanned here opens its bill as in the search (W2-72, D-181), and one that needs a second word opens this list.

/** `F8`: a name and *Print a pick list* (unticked on every hold, W2-28), with *Show prices* beside it once it is ticked
 * (W2-73, D-182), then Enter holds the bill. `onHold` returns the i18n key of what is wrong, or null. */
export function HoldDialog({
  customer,
  lineCount,
  total,
  name = null,
  pricesWait = false,
  onHold,
  onClose,
}: {
  /** The bill's customer; null for a walk-in. */
  customer: string | null;
  lineCount: number;
  /** The bill's total, formatted. */
  total: string;
  /** What a recalled bill is called already. */
  name?: string | null;
  /** A price on it still needs an approval: its pick list can't show prices yet. */
  pricesWait?: boolean;
  onHold: (label: string | null, pickList: boolean, prices: boolean) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [label, setLabel] = useState(name ?? '');
  const [pickList, setPickList] = useState(false);
  const [prices, setPrices] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Popup
      title={t('hold.title')}
      actionLabel={t(pickList ? 'hold.actionPickList' : 'hold.action')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setBusy(true);
        void onHold(label, pickList, prices).then((problem) => {
          setBusy(false);
          setError(problem);
        });
      }}
    >
      <BillSummary
        who={customer ?? t('hold.walkin')}
        detail={t('recall.items', { count: lineCount })}
        total={total}
      />
      <div>
        <LabelRow htmlFor={id} label={t('hold.label')} />
        <input
          id={id}
          type="text"
          autoComplete="off"
          maxLength={MAX_HOLD_LABEL_LENGTH}
          placeholder={t('hold.labelHint')}
          className={cn(boxClass, 'h-12')}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
      </div>
      {/* Side by side: a pop-up keeps its size, so the second question can't come under the first (W2-59). */}
      <div className="flex gap-2">
        <Tick checked={pickList} onChange={setPickList}>
          <Printer aria-hidden className="size-5 text-muted-foreground" />
          {t('hold.pickList')}
        </Tick>
        {pickList && (
          <Tick checked={prices && !pricesWait} disabled={pricesWait} onChange={setPrices}>
            {t('hold.showPrices')}
          </Tick>
        )}
      </div>
      <p
        role={error === null ? undefined : 'alert'}
        className={cn(
          'm-0 text-[15px] leading-[21px]',
          // Why the prices wait takes two lines: their room is there from the start, so the pop-up keeps its size.
          pricesWait && 'min-h-[42px]',
          error === null ? 'text-muted-foreground' : 'font-medium text-bad',
        )}
      >
        {t(error ?? (pickList && pricesWait ? 'hold.pricesWait' : 'hold.kept'))}
      </p>
    </Popup>
  );
}

/** A tick box in a row of its own size, its whole row the label. */
function Tick({
  checked,
  disabled = false,
  onChange,
  children,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label
      className={cn(
        'flex h-12 flex-1 items-center gap-2.5 rounded-xl border px-3.5 font-medium whitespace-nowrap',
        checked ? 'border-focus bg-select' : 'border-box',
        disabled ? 'cursor-default text-off-ink' : 'cursor-pointer',
      )}
    >
      {children}
      <input
        type="checkbox"
        className="ms-auto size-5 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        // A tick box doesn't submit on Enter by itself: Enter holds from here too, as from the name.
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }}
      />
    </label>
  );
}

/** What came of opening a held bill: null when it is open, or over to an owner's PIN; else what to say or to ask. */
export type RecallAnswer =
  | null
  /** Already in words. */
  | { say: string }
  /** The counter it is held on has no contact and may have opened it since: asked in the row. */
  | { ask: 'holderOffline' };

export type RecallQuestion = 'holderOffline' | 'take';

/** `Shift+F8`: the branch's held bills. */
export function RecallDialog({
  list,
  refresh,
  tick,
  billOpen,
  current,
  start = null,
  names,
  locale,
  timeZone,
  money,
  onRecall,
  onDelete,
  onPickList,
  onScan,
  onClose,
}: {
  list: () => Promise<HeldBill[]>;
  /** Asks the server for the latest; the list is read again after it. */
  refresh: () => Promise<unknown>;
  /** The list may have changed: read it again. */
  tick: number;
  /** The open bill has lines: opening another holds it first. */
  billOpen: boolean;
  /** The held bill on this person's screen now, or null. */
  current: string | null;
  /** Opened by a scanned pick list: its bill, and what its row asks first. */
  start?: { id: string; ask: RecallQuestion | null } | null;
  names: HeldNames;
  locale: string;
  timeZone: string;
  /** An amount, formatted. */
  money: (amount: number) => string;
  /** `warned`: the person has seen that the counter it is held on has no contact. */
  onRecall: (bill: HeldBill, warned: boolean) => Promise<RecallAnswer>;
  /** `Del`: an owner's PIN is asked over the list. */
  onDelete: (bill: HeldBill) => void;
  /** `Alt+K`: prints the bill's pick list again; it stays held (W2-28). */
  onPickList: (bill: HeldBill) => Promise<string | null>;
  /** The number of a pick list scanned here. */
  onScan: (number: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [bills, setBills] = useState<HeldBill[] | null>(null);
  const [filter, setFilter] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(start?.id ?? null);
  /** What the row of the bill `selectedId` asks. */
  const [question, setAsking] = useState<RecallQuestion | null>(start?.ask ?? null);
  /** What went wrong, already in words. */
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyNow = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  /** A pick list being printed again (`Alt+K`) until its bill is marked printed. It doesn't make the list busy: a
   * recall pressed meanwhile waits for it, rather than being dropped (staging CI, 2026-12-05). */
  const printing = useRef<Promise<void>>(Promise.resolve());

  const load = useCallback(() => list().then(setBills), [list]);
  useEffect(() => void load(), [load, tick]);
  // The list shows at once; the server's latest follows (offline: nothing does).
  const latest = useRef(refresh);
  useEffect(() => {
    let live = true;
    void latest
      .current()
      .catch(() => undefined)
      .then(() => (live ? load() : undefined));
    return () => {
      live = false;
    };
  }, [load]);

  const shown = bills?.filter((b) => heldMatches(b, filter, names)) ?? [];
  // The selection stays on its bill when others come or go; without one, on the first.
  const selected = Math.max(
    shown.findIndex((b) => b.id === selectedId),
    0,
  );
  const bill = shown[selected];
  // Gone from the list meanwhile, its question goes too: never on to the bill that takes its place.
  const asking = bill?.id === selectedId ? question : null;
  useEffect(() => {
    rows.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [bill?.id]);

  const when = (iso: string) => heldWhen(iso, locale, timeZone);
  const customer = (b: HeldBill) => b.bill.customer?.name ?? null;
  const name = (b: HeldBill) => b.label ?? customer(b) ?? t('hold.walkin');

  const at = (b: HeldBill) => {
    setSelectedId(b.id);
    input.current?.focus();
  };
  const leave = () => {
    setAsking(null);
    setError(null);
  };
  /** Opens the bill; what it needs first is asked in its row. */
  const recall = async (b: HeldBill, sure: boolean) => {
    at(b);
    if (busyNow.current) return;
    if (b.id === current) return onClose();
    // Somebody else has it on this same counter: it comes with what they changed, so it is asked.
    if (!sure && b.open?.here) return setAsking('take');
    const warned = sure && asking === 'holderOffline';
    busyNow.current = true;
    setBusy(true);
    leave();
    await printing.current;
    const answer = await onRecall(b, warned);
    busyNow.current = false;
    setBusy(false);
    if (answer !== null && 'ask' in answer) setAsking(answer.ask);
    else if (answer !== null) setError(answer.say);
    void load();
  };
  const print = (b: HeldBill) => {
    at(b);
    leave();
    if (busyNow.current) return;
    printing.current = printing.current
      .then(async () => setError(await onPickList(b)))
      // A failure says so and never holds up the list's next key.
      .catch(() => setError(t('hold.failed')))
      .finally(() => void load());
  };
  const remove = (b: HeldBill) => {
    at(b);
    leave();
    if (b.open !== null) return setError(t('recall.openStays', { counter: b.open.on }));
    onDelete(b);
  };

  const small = 'block truncate text-[12.5px] text-muted-foreground';
  const icon = 'grid size-8 flex-none cursor-pointer place-items-center rounded-md text-muted-foreground';
  const tag = (here: boolean) =>
    cn(
      'flex-none rounded-full px-[9px] py-0.5 text-xs font-medium whitespace-nowrap',
      here ? 'bg-surface' : 'bg-key',
    );
  return (
    <Popup
      title={t('recall.title')}
      description={
        <span role={error === null ? undefined : 'alert'} className={cn(error && 'font-medium text-bad')}>
          {error ?? t(billOpen ? 'recall.holdsFirst' : 'recall.help')}
        </span>
      }
      actionLabel={t(billOpen ? 'recall.swapAction' : 'recall.action')}
      off={!bill || asking !== null}
      busy={busy}
      width={680}
      onEscape={() => {
        if (asking === null) return false;
        setAsking(null);
        return true;
      }}
      onClose={onClose}
      onSubmit={() => {
        const number = heldNumber(filter);
        if (number !== null) onScan(number);
        else if (bill) void recall(bill, asking !== null);
      }}
    >
      <SearchBox
        ref={input}
        aria-label={t('recall.search')}
        placeholder={t('recall.searchHint')}
        aria-expanded={shown.length > 0}
        aria-controls="held-bills"
        aria-activedescendant={bill ? `held-${bill.id}` : undefined}
        aria-keyshortcuts="ArrowUp ArrowDown Enter Delete Alt+K"
        value={filter}
        onChange={(e) => {
          setFilter(e.target.value);
          setSelectedId(null);
          leave();
        }}
        onKeyDown={(e) => {
          if (e.altKey && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            return bill && print(bill);
          }
          // Del deletes the bill once there is nothing after the cursor for it to delete.
          if (e.key === 'Delete' && e.currentTarget.selectionStart === filter.length) {
            e.preventDefault();
            return bill && remove(bill);
          }
          const next = moveSelection(selected, e.key, shown.length);
          if (next === null) return;
          e.preventDefault();
          leave();
          setSelectedId(shown[next]!.id);
        }}
      />
      {/* As high with one bill as with ten: nothing moves while somebody types. */}
      <div
        ref={rows}
        id="held-bills"
        role="listbox"
        aria-label={t('recall.title')}
        className="-mx-2 h-[316px] overflow-y-auto px-2"
      >
        {bills !== null && shown.length === 0 && (
          <p className="m-0 py-7 text-center text-muted-foreground">
            {t(bills.length === 0 ? 'recall.empty' : 'recall.none')}
          </p>
        )}
        {shown.map((b, i) => {
          const here = i === selected;
          if (here && asking !== null) {
            const who = asking === 'take' ? names.person(b.open?.by ?? '') : b.contentOn;
            return (
              <div
                key={b.id}
                id={`held-${b.id}`}
                role="option"
                aria-selected
                className="flex h-[62px] items-center gap-2 rounded-xl bg-warn-soft ps-3.5 pe-2"
              >
                <span role="alert" className="min-w-0 flex-1">
                  <strong className="block truncate text-[15px] font-semibold">
                    {t(`recall.${asking}.title`, { who })}
                  </strong>
                  <small className={small}>{t(`recall.${asking}.body`, { who })}</small>
                </span>
                <BarButton tabIndex={-1} keys="Esc" className="px-3.5" onClick={() => setAsking(null)}>
                  {t('recall.keep')}
                </BarButton>
                <BarButton
                  main
                  tabIndex={-1}
                  keys="Enter"
                  className="px-3.5"
                  onClick={() => void recall(b, true)}
                >
                  {t(`recall.${asking}.action`)}
                </BarButton>
              </div>
            );
          }
          return (
            <div
              key={b.id}
              id={`held-${b.id}`}
              role="option"
              aria-selected={here}
              className="flex h-[62px] cursor-pointer items-center gap-0.5 rounded-xl pe-2 hover:bg-bg aria-selected:bg-select"
              onClick={() => void recall(b, false)}
            >
              <span className="min-w-0 flex-1 ps-3.5">
                <span className="flex min-w-0 items-center gap-2">
                  <strong className="truncate text-[15px] font-semibold" title={name(b)}>
                    {name(b)}
                  </strong>
                  {b.open && (
                    <span data-slot="open" className={cn(tag(here), 'text-warn')}>
                      {b.id === current
                        ? t('recall.onScreen')
                        : t('recall.openOn', { counter: b.open.on, name: names.person(b.open.by) })}
                    </span>
                  )}
                  {b.pickListAt && (
                    <span data-slot="tag" className={cn(tag(here), 'text-key-ink')}>
                      {t('recall.pickListPrinted', { at: when(b.pickListAt) })}
                    </span>
                  )}
                </span>
                <small className={small}>
                  <span data-slot="time">{when(b.heldAt)}</span>
                  {[
                    names.person(b.heldBy),
                    b.heldOn,
                    b.label !== null && customer(b),
                    t('recall.items', { count: b.lineCount }),
                  ]
                    .filter(Boolean)
                    .map((x) => ` · ${x}`)
                    .join('')}
                </small>
              </span>
              <b className="px-2.5 text-[15px] font-semibold tabular-nums">{money(b.total)}</b>
              <button
                type="button"
                tabIndex={-1}
                aria-label={t('recall.printAgain', { name: name(b) })}
                title={t('recall.printAgainTip')}
                className={cn(icon, 'hover:bg-surface hover:text-ink')}
                onClick={(e) => {
                  e.stopPropagation();
                  print(b);
                }}
              >
                <Printer aria-hidden className="size-[18px]" />
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label={t('recall.delete', { name: name(b) })}
                title={t('recall.deleteTip')}
                className={cn(icon, 'hover:bg-bad-soft hover:text-bad')}
                onClick={(e) => {
                  e.stopPropagation();
                  remove(b);
                }}
              >
                <Trash2 aria-hidden className="size-[18px]" />
              </button>
            </div>
          );
        })}
      </div>
    </Popup>
  );
}

/** After a recall: list prices that are others now (W2-71). The held ones stay unless today's are asked for. */
export function PricesSinceDialog({
  since,
  itemName,
  money,
  onToday,
  onKeep,
}: {
  since: readonly PriceSince[];
  itemName: (itemId: string) => string;
  money: (amount: number) => string;
  onToday: () => void;
  onKeep: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Popup
      title={t('prices.title')}
      description={t('prices.body', { count: since.length })}
      width={560}
      onClose={onKeep}
      bar={
        <>
          <BarButton onClick={onToday}>{t('prices.today')}</BarButton>
          <BarButton main data-autofocus="" keys="Enter" onClick={onKeep}>
            {t('prices.keep')}
          </BarButton>
        </>
      }
      lead={<span className="me-auto" />}
    >
      <ul className="m-0 max-h-[240px] list-none overflow-y-auto rounded-xl bg-bg px-3.5 py-1.5">
        {since.map((p) => (
          <li key={p.lineId} className="flex h-[38px] items-center gap-3 text-[15px]">
            <span className="min-w-0 flex-1 truncate" title={itemName(p.itemId)}>
              {itemName(p.itemId)}
            </span>
            <span className="flex-none text-muted-foreground tabular-nums line-through">{money(p.was)}</span>
            <b className="min-w-[88px] flex-none text-end font-semibold tabular-nums">{money(p.now)}</b>
          </li>
        ))}
      </ul>
    </Popup>
  );
}
