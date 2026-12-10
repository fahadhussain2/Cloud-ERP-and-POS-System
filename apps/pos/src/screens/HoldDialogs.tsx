import { add, billAmounts, billLineCount, labourTotal, MAX_HOLD_LABEL_LENGTH } from '@erp/domain';
import { formatMoney, Kbd, moveSelection, OptionList, TextField, type MoneyFormat } from '@erp/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { HeldBill } from '../db/held';
import { FormDialog } from './BillDialogs';

// Hold and recall (POS-08, POS spec §17, W1-12). `F8` sets the open bill aside with an optional label; `Shift+F8`
// lists the person's held bills, newest first: ↑ ↓ and Enter recall one (a second Enter swaps it with a bill that has
// lines), Del clears one after a second Del or Enter (owner answer 4: each person sees only their own). A bill held for a
// fitting can print a pick list with the hold, and Alt+K in the list prints it again (W2-28, D-140).

/** `F8`: an optional label and *Print a pick list* (unticked on every hold, W2-28), then Enter holds the bill. `onHold`
 * returns the i18n key of what is wrong, or null. */
export function HoldDialog({
  lineCount,
  onHold,
  onClose,
}: {
  lineCount: number;
  onHold: (label: string | null, pickList: boolean) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [label, setLabel] = useState('');
  const [pickList, setPickList] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <FormDialog
      title={t('hold.title')}
      description={t('hold.help', { count: lineCount })}
      actionLabel={t(pickList ? 'hold.actionPickList' : 'hold.action')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (busy) return;
        setBusy(true);
        void onHold(label, pickList).then((problem) => {
          setBusy(false);
          if (problem) setError(t(problem));
        });
      }}
    >
      <TextField
        label={t('hold.label')}
        placeholder={t('hold.labelHint')}
        autoComplete="off"
        autoFocus
        maxLength={MAX_HOLD_LABEL_LENGTH + 10}
        value={label}
        error={error}
        onChange={(e) => {
          setLabel(e.target.value);
          setError(null);
        }}
      />
      <label className="flex cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          checked={pickList}
          onChange={(e) => setPickList(e.target.checked)}
          // A tick box doesn't submit on Enter by itself: Enter holds from here too, as from the label.
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }}
        />
        {t('hold.pickList')}
      </label>
    </FormDialog>
  );
}

type Confirm = { kind: 'swap'; bill: HeldBill } | { kind: 'clear'; bill: HeldBill };

/** `Shift+F8`: the person's held bills; `onRecall` and `onClear` return the i18n key of what is wrong, or null. */
export function RecallDialog({
  list,
  billHasLines,
  money,
  timeZone,
  onRecall,
  onClear,
  onPickList,
  onClose,
}: {
  list: () => Promise<HeldBill[]>;
  /** The open bill has lines: recalling holds it first, after a second Enter. */
  billHasLines: boolean;
  money: MoneyFormat;
  timeZone: string;
  onRecall: (bill: HeldBill, swap: boolean) => Promise<string | null>;
  onClear: (bill: HeldBill) => Promise<string | null>;
  /** `Alt+K`: prints the bill's pick list again; it stays held (W2-28). */
  onPickList: (bill: HeldBill) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [bills, setBills] = useState<HeldBill[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  /** A pick list being printed again (`Alt+K`) until its bill is marked printed. It doesn't make the list busy: a
   * recall or a clear pressed meanwhile waits for it, rather than being dropped (staging CI, 2026-12-05). */
  const printing = useRef<Promise<void>>(Promise.resolve());

  const load = () =>
    void list().then((found) => {
      setBills(found);
      setSelected((s) => Math.min(s, Math.max(found.length - 1, 0)));
    });
  useEffect(load, [list]);
  /** The list has the keys from the start: focused as it attaches, before the dialog would focus its first button. */
  const attach = useCallback((el: HTMLDivElement | null) => {
    if (el !== null && box.current === null) el.focus();
    box.current = el;
  }, []);

  const when = (iso: string) =>
    new Intl.DateTimeFormat(money.locale, { timeZone, timeStyle: 'short' }).format(new Date(iso));
  const name = (b: HeldBill) => b.label ?? b.bill.customer?.name ?? t('hold.walkin');

  /** Recalls or clears; the list is read again after a clear or a refusal (the dialog closes after a recall). */
  const run = async (work: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    await printing.current;
    const problem = await work();
    setBusy(false);
    setConfirm(null);
    if (problem) setError(t(problem));
    load();
  };

  const recall = (i = selected) => {
    const bill = bills?.[i];
    if (!bill) return;
    if (confirm?.kind === 'clear') return void run(() => onClear(confirm.bill));
    if (billHasLines && confirm?.kind !== 'swap') return setConfirm({ kind: 'swap', bill });
    void run(() => onRecall(bill, billHasLines));
  };

  const clear = () => {
    const bill = bills?.[selected];
    if (!bill) return;
    if (confirm?.kind === 'clear') return void run(() => onClear(bill));
    setConfirm({ kind: 'clear', bill });
  };

  const description =
    confirm?.kind === 'swap'
      ? t('recall.swap', { name: name(confirm.bill) })
      : confirm?.kind === 'clear'
        ? t('recall.confirmClear', { name: name(confirm.bill) })
        : t('recall.help');

  return (
    <FormDialog
      title={t('recall.title')}
      description={description}
      actionLabel={
        confirm?.kind === 'clear'
          ? t('recall.clear')
          : confirm?.kind === 'swap'
            ? t('recall.swapAction')
            : t('recall.action')
      }
      busy={busy || !bills?.length}
      wide
      // The list's keys as chips in the bar, as the W2-28 mockup shows; Enter and Esc are on the two buttons.
      hints={
        <>
          <span>
            <Kbd>↑ ↓</Kbd> {t('recall.keys.select')}
          </span>
          <span>
            <Kbd>Del</Kbd> {t('recall.keys.clear')}
          </span>
          <span>
            <Kbd>Alt+K</Kbd> {t('recall.keys.pickList')}
          </span>
        </>
      }
      onClose={onClose}
      onSubmit={() => recall()}
    >
      <div
        ref={attach}
        // The list takes the keys: ↑ ↓ select, Enter recalls, Del clears; moving leaves a pending confirmation.
        tabIndex={-1}
        aria-keyshortcuts="ArrowUp ArrowDown Enter Delete Alt+K"
        className="outline-none"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target === box.current) {
            e.preventDefault();
            return recall();
          }
          if (e.key === 'Delete') {
            e.preventDefault();
            return clear();
          }
          if (e.altKey && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            const bill = bills?.[selected];
            if (!bill || busy) return;
            printing.current = printing.current
              .then(async () => {
                const problem = await onPickList(bill);
                if (problem) setError(t(problem));
              })
              // A failure says so and never holds up the list's next key.
              .catch(() => setError(t('hold.failed')))
              .finally(load);
            return;
          }
          const next = moveSelection(selected, e.key, bills?.length ?? 0);
          if (next === null) return;
          e.preventDefault();
          setConfirm(null);
          setSelected(next);
        }}
      >
        {bills !== null && bills.length === 0 ? (
          <p className="m-0 text-muted-foreground">{t('recall.empty')}</p>
        ) : (
          <OptionList
            id="held-bills"
            label={t('recall.title')}
            items={bills ?? []}
            selected={selected}
            itemKey={(b) => b.id}
            onSelect={(i) => {
              setConfirm(null);
              setSelected(i);
              box.current?.focus();
            }}
            onChoose={(i) => recall(i)}
            className="max-h-[50vh]"
          >
            {(b) => (
              <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 px-2 py-1.5">
                <span className="text-sm text-muted-foreground tabular-nums">{when(b.heldAt)}</span>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-semibold">{name(b)}</span>
                  {b.pickListPrintedAt && (
                    <span
                      data-slot="tag"
                      className="mt-0.5 self-start rounded-full border border-focus/50 bg-surface px-2 py-px text-[11px] font-semibold whitespace-nowrap text-focus"
                    >
                      {t('recall.pickListPrinted', { at: when(b.pickListPrintedAt) })}
                    </span>
                  )}
                </span>
                <span className="text-sm text-muted-foreground">
                  {t('recall.items', { count: billLineCount(b.bill.bill) })}
                </span>
                <span className="text-end font-semibold tabular-nums">
                  {/* With its Labour Charges (W2-39). */}
                  {formatMoney(add(billAmounts(b.bill.bill).total, labourTotal(b.bill.bill)), money)}
                </span>
              </div>
            )}
          </OptionList>
        )}
        {error && (
          <p role="alert" className="m-0 mt-2 text-danger">
            {error}
          </p>
        )}
      </div>
    </FormDialog>
  );
}
