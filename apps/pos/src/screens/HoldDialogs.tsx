import { MAX_HOLD_LABEL_LENGTH, type Bill } from '@erp/domain';
import { cn, moveSelection } from '@erp/ui';
import { Printer, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { HeldBill } from '../db/held';
import { BillSummary, boxClass, LabelRow } from '../popup/parts';
import { BarButton, Popup } from '../popup/Popup';

// Hold and recall (POS-08, POS spec §17, W1-12; W2-59 part D, D-169). `F8` sets the open bill aside, with a name if one
// is typed; `Shift+F8` lists the person's held bills, newest first (owner answer 4: each person sees only their own). One
// Enter or a click recalls: a bill that is open is held first, and the pop-up says so. Del asks in the row before it
// deletes. A bill held for a fitting can print a pick list with the hold, and again from the list (W2-28, D-140).

/** `F8`: a name and *Print a pick list* (unticked on every hold, W2-28), then Enter holds the bill. `onHold` returns
 * the i18n key of what is wrong, or null. */
export function HoldDialog({
  customer,
  lineCount,
  total,
  onHold,
  onClose,
}: {
  /** The bill's customer; null for a walk-in. */
  customer: string | null;
  lineCount: number;
  /** The bill's total, formatted. */
  total: string;
  onHold: (label: string | null, pickList: boolean) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [label, setLabel] = useState('');
  const [pickList, setPickList] = useState(false);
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
        void onHold(label, pickList).then((problem) => {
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
      <label
        className={cn(
          'flex h-12 cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 font-medium',
          pickList ? 'border-focus bg-select' : 'border-box',
        )}
      >
        <Printer aria-hidden className="size-5 text-muted-foreground" />
        {t('hold.pickList')}
        <input
          type="checkbox"
          className="ms-auto size-5 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field"
          checked={pickList}
          onChange={(e) => setPickList(e.target.checked)}
          // A tick box doesn't submit on Enter by itself: Enter holds from here too, as from the name.
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }}
        />
      </label>
      <p
        role={error === null ? undefined : 'alert'}
        className={cn('m-0 text-[15px]', error === null ? 'text-muted-foreground' : 'font-medium text-bad')}
      >
        {t(error ?? 'hold.kept')}
      </p>
    </Popup>
  );
}

/** `Shift+F8`: the person's held bills; `onRecall` and `onClear` return the i18n key of what is wrong, or null. */
export function RecallDialog({
  list,
  billOpen,
  locale,
  timeZone,
  linesOf,
  totalOf,
  onRecall,
  onClear,
  onPickList,
  onClose,
}: {
  list: () => Promise<HeldBill[]>;
  /** The open bill has lines: recalling holds it first. */
  billOpen: boolean;
  locale: string;
  timeZone: string;
  linesOf: (bill: Bill) => number;
  /** A bill's total, formatted. */
  totalOf: (bill: Bill) => string;
  onRecall: (bill: HeldBill) => Promise<string | null>;
  onClear: (bill: HeldBill) => Promise<string | null>;
  /** `Alt+K`: prints the bill's pick list again; it stays held (W2-28). */
  onPickList: (bill: HeldBill) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [bills, setBills] = useState<HeldBill[] | null>(null);
  const [selected, setSelected] = useState(0);
  /** The selected bill's row asks whether to delete it. */
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  /** A pick list being printed again (`Alt+K`) until its bill is marked printed. It doesn't make the list busy: a
   * recall or a delete pressed meanwhile waits for it, rather than being dropped (staging CI, 2026-12-05). */
  const printing = useRef<Promise<void>>(Promise.resolve());

  const load = useCallback(
    () =>
      list().then((found) => {
        setBills(found);
        setSelected((s) => Math.min(s, Math.max(found.length - 1, 0)));
      }),
    [list],
  );
  useEffect(() => void load(), [load]);
  useEffect(() => {
    box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale, { timeZone, timeStyle: 'short' }).format(new Date(iso));
  const customer = (b: HeldBill) => b.bill.customer?.name ?? null;
  const name = (b: HeldBill) => b.label ?? customer(b) ?? t('hold.walkin');

  /** Recalls or deletes; the list is read again after a delete or a refusal (the pop-up closes after a recall). */
  const run = async (work: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    await printing.current;
    const problem = await work();
    setBusy(false);
    setAsking(false);
    setError(problem);
    void load();
  };
  const at = (i: number) => {
    setSelected(i);
    box.current?.focus();
    return bills?.[i];
  };
  const recall = (i = selected) => {
    const bill = at(i);
    if (bill) void run(() => onRecall(bill));
  };
  const askDelete = (i = selected) => {
    if (at(i)) setAsking(true);
  };
  const remove = () => {
    const bill = at(selected);
    if (bill) void run(() => onClear(bill));
  };
  const keep = () => {
    setAsking(false);
    box.current?.focus();
  };
  const print = (i = selected) => {
    const bill = at(i);
    setAsking(false);
    if (!bill || busy) return;
    printing.current = printing.current
      .then(async () => setError(await onPickList(bill)))
      // A failure says so and never holds up the list's next key.
      .catch(() => setError('hold.failed'))
      .finally(() => void load());
  };

  const small = 'block truncate text-[12.5px] text-muted-foreground';
  const icon = 'grid size-8 flex-none cursor-pointer place-items-center rounded-md text-muted-foreground';
  return (
    <Popup
      title={t('recall.title')}
      description={
        <span role={error === null ? undefined : 'alert'} className={cn(error && 'font-medium text-bad')}>
          {t(error ?? (billOpen ? 'recall.holdsFirst' : 'recall.help'))}
        </span>
      }
      actionLabel={t(billOpen ? 'recall.swapAction' : 'recall.action')}
      off={!bills?.length || asking}
      busy={busy}
      width={640}
      onEscape={() => {
        if (!asking) return false;
        keep();
        return true;
      }}
      onClose={onClose}
      onSubmit={() => {
        if (!asking) recall();
      }}
    >
      <div
        ref={box}
        data-autofocus=""
        id="held-bills"
        role="listbox"
        aria-label={t('recall.title')}
        aria-activedescendant={bills?.[selected] ? `held-${bills[selected].id}` : undefined}
        // The list takes the keys: ↑ ↓ select, Enter recalls, Del deletes; moving leaves the question.
        tabIndex={-1}
        aria-keyshortcuts="ArrowUp ArrowDown Enter Delete Alt+K"
        className="-mx-2 h-[316px] overflow-y-auto px-2 outline-none"
        onKeyDown={(e) => {
          if (e.target !== box.current) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            return asking ? remove() : recall();
          }
          if (e.key === 'Delete') {
            e.preventDefault();
            return asking ? remove() : askDelete();
          }
          if (e.altKey && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            return print();
          }
          const next = moveSelection(selected, e.key, bills?.length ?? 0);
          if (next === null) return;
          e.preventDefault();
          setAsking(false);
          setSelected(next);
        }}
      >
        {bills?.length === 0 && (
          <p className="m-0 py-7 text-center text-muted-foreground">{t('recall.empty')}</p>
        )}
        {bills?.map((b, i) => {
          const here = i === selected;
          if (here && asking)
            return (
              <div
                key={b.id}
                id={`held-${b.id}`}
                role="option"
                aria-selected
                className="flex h-[62px] items-center gap-2 rounded-xl bg-bad-soft ps-3.5 pe-2"
              >
                <span role="alert" className="min-w-0 flex-1">
                  <strong className="block truncate text-[15px] font-semibold">
                    {t('recall.confirmClear', { name: name(b) })}
                  </strong>
                  <small className={small}>{t('recall.goneForGood')}</small>
                </span>
                <BarButton tabIndex={-1} keys="Esc" className="px-3.5" onClick={keep}>
                  {t('recall.keep')}
                </BarButton>
                <button
                  type="button"
                  tabIndex={-1}
                  className="inline-flex h-10 flex-none cursor-pointer items-center gap-2 rounded-[10px] bg-bad px-3.5 text-[15px] font-semibold text-bad-ink"
                  onClick={remove}
                >
                  {t('recall.clear')}
                  <kbd aria-hidden className="rounded bg-key-lift px-1.5 font-mono text-[11.5px]">
                    Enter
                  </kbd>
                </button>
              </div>
            );
          return (
            <div
              key={b.id}
              id={`held-${b.id}`}
              role="option"
              aria-selected={here}
              className="flex h-[62px] cursor-pointer items-center gap-0.5 rounded-xl pe-2 hover:bg-bg aria-selected:bg-select"
              onClick={() => recall(i)}
            >
              <span className="min-w-0 flex-1 ps-3.5">
                <span className="flex min-w-0 items-center gap-2">
                  <strong className="truncate text-[15px] font-semibold" title={name(b)}>
                    {name(b)}
                  </strong>
                  {b.pickListPrintedAt && (
                    <span
                      data-slot="tag"
                      className={cn(
                        'flex-none rounded-full px-[9px] py-0.5 text-xs font-medium whitespace-nowrap text-key-ink',
                        here ? 'bg-surface' : 'bg-key',
                      )}
                    >
                      {t('recall.pickListPrinted', { at: when(b.pickListPrintedAt) })}
                    </span>
                  )}
                </span>
                <small className={small}>
                  <span data-slot="time">{when(b.heldAt)}</span>
                  {[b.label !== null && customer(b), t('recall.items', { count: linesOf(b.bill.bill) })]
                    .filter(Boolean)
                    .map((x) => ` · ${x}`)
                    .join('')}
                </small>
              </span>
              <b className="px-2.5 text-[15px] font-semibold tabular-nums">{totalOf(b.bill.bill)}</b>
              <button
                type="button"
                tabIndex={-1}
                aria-label={t('recall.printAgain', { name: name(b) })}
                title={t('recall.printAgainTip')}
                className={cn(icon, 'hover:bg-surface hover:text-ink')}
                onClick={(e) => {
                  e.stopPropagation();
                  print(i);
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
                  askDelete(i);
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
