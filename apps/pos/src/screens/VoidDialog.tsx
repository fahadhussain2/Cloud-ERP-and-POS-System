import { money as toMoney, parseBillCode } from '@erp/domain';
import { formatMoney, Input, moveSelection, OptionList, type MoneyFormat } from '@erp/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { VoidListBill } from '../db/void';
import { FormDialog } from './BillDialogs';

// Void a bill (`Alt+V`, POS-11, POS spec §18, W1-12): this counter's bills of today that aren't voided, newest first,
// filtered as the number is typed or by scanning the customer's paper bill; ↑ ↓ and Enter choose one. The cash desk
// check and the approver's PIN come next (CounterScreen).

/** A scanned bill code (`C03-S000412 4320`) is its number; anything else is typed text. */
const numberOf = (text: string): string => {
  try {
    return parseBillCode(text, toMoney(1)).number;
  } catch {
    return text;
  }
};

export function VoidDialog({
  list,
  money,
  timeZone,
  sellerName,
  onChoose,
  onClose,
}: {
  list: (filter: string) => Promise<VoidListBill[]>;
  money: MoneyFormat;
  timeZone: string;
  sellerName: (id: string) => string;
  onChoose: (bill: VoidListBill) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('');
  const [bills, setBills] = useState<VoidListBill[] | null>(null);
  // The text the list on screen was found for. A scan types the number and Enter at once, before the query for it is
  // back: Enter then waits for that list (`waiting`) instead of choosing from the one on screen (W2-37).
  const [listedFor, setListedFor] = useState<string | null>(null);
  const waiting = useRef(false);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyNow = useRef(false);
  const latest = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const chooseBill = useRef(onChoose);
  useEffect(() => {
    chooseBill.current = onChoose;
  }, [onChoose]);

  const choose = useCallback(async (bill: VoidListBill | undefined) => {
    if (!bill || busyNow.current) return;
    busyNow.current = true;
    setBusy(true);
    try {
      await chooseBill.current(bill);
    } finally {
      busyNow.current = false;
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const request = ++latest.current;
    void list(numberOf(filter)).then((found) => {
      if (request !== latest.current) return;
      setBills(found);
      setListedFor(filter);
      setSelected(0);
      // An Enter that came before this list: its first bill, the one selected now.
      if (waiting.current) {
        waiting.current = false;
        void choose(found[0]);
      }
    });
  }, [list, filter, choose]);

  const when = (iso: string) =>
    new Intl.DateTimeFormat(money.locale, { timeZone, timeStyle: 'short' }).format(new Date(iso));

  /** Enter: the selected bill of the list for what is typed now; if that list isn't back yet, once it is. */
  const submit = () => {
    if (listedFor === filter) void choose(bills?.[selected]);
    else waiting.current = true;
  };

  return (
    <FormDialog
      title={t('void.title')}
      description={t('void.help')}
      actionLabel={t('void.choose')}
      busy={busy || !bills?.length}
      onClose={onClose}
      onSubmit={submit}
    >
      <Input
        ref={input}
        aria-label={t('void.search')}
        placeholder={t('void.search')}
        role="combobox"
        aria-expanded={(bills?.length ?? 0) > 0}
        aria-controls="void-bills"
        autoComplete="off"
        autoFocus
        className="font-mono"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        onKeyDown={(e) => {
          const next = moveSelection(selected, e.key, bills?.length ?? 0);
          if (next === null) return;
          e.preventDefault();
          setSelected(next);
        }}
      />
      {bills !== null && bills.length === 0 ? (
        <p className="m-0 text-muted-foreground">{t(filter.trim() ? 'void.none' : 'void.empty')}</p>
      ) : (
        <OptionList
          id="void-bills"
          label={t('void.title')}
          items={bills ?? []}
          selected={selected}
          itemKey={(b) => b.id}
          onSelect={(i) => {
            setSelected(i);
            input.current?.focus();
          }}
          onChoose={(i) => void choose(bills?.[i])}
          className="max-h-[50vh]"
        >
          {(b) => (
            <div className="grid grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-3 px-2 py-1.5">
              <span className="font-mono font-semibold">{b.number}</span>
              <span className="text-sm text-muted-foreground tabular-nums">{when(b.createdAt)}</span>
              <span className="truncate text-sm">{sellerName(b.sellerId)}</span>
              <span className="text-end font-semibold tabular-nums">{formatMoney(b.total, money)}</span>
            </div>
          )}
        </OptionList>
      )}
    </FormDialog>
  );
}
