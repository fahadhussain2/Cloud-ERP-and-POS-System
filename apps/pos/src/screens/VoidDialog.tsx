import { money as toMoney, parseBillCode } from '@erp/domain';
import { cn, formatMoney, moveSelection, type MoneyFormat } from '@erp/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { VoidListBill } from '../db/void';
import { BillSummary, SearchBox } from '../popup/parts';
import { Popup } from '../popup/Popup';

// Void a bill (`Alt+V`, POS-11, POS spec §18, W1-12; W2-59 part D, D-169): this counter's bills of today that aren't
// voided, newest first, filtered as the number is typed or by scanning the customer's paper bill; ↑ ↓ and Enter, or a
// click, choose one. A bill that can't be voided says why over the list, and the list stays. The cash desk check, the
// questions and the approver's PIN come over it (CounterScreen); after the void, its reissue is offered.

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
  customerName,
  paidBy,
  refusal,
  onSeen,
  onChoose,
  onClose,
}: {
  list: (filter: string) => Promise<VoidListBill[]>;
  money: MoneyFormat;
  timeZone: string;
  customerName: (id: string | null) => string;
  /** How a bill was paid, in a word or two. */
  paidBy: (bill: VoidListBill) => string;
  /** Why the bill chosen last can't be voided, already in words. */
  refusal: string | null;
  /** The person moved on from the refusal. */
  onSeen: () => void;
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
  const rows = useRef<HTMLDivElement>(null);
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
  useEffect(() => {
    rows.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  const when = (iso: string) =>
    new Intl.DateTimeFormat(money.locale, { timeZone, timeStyle: 'short' }).format(new Date(iso));

  /** Enter: the selected bill of the list for what is typed now; if that list isn't back yet, once it is. */
  const submit = () => {
    if (listedFor === filter) void choose(bills?.[selected]);
    else waiting.current = true;
  };

  return (
    <Popup
      title={t('void.title')}
      width={580}
      actionLabel={t('void.choose')}
      off={!bills?.length}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
    >
      <SearchBox
        ref={input}
        aria-label={t('void.search')}
        placeholder={t('void.searchHint')}
        aria-expanded={(bills?.length ?? 0) > 0}
        aria-controls="void-bills"
        aria-activedescendant={bills?.[selected] ? `void-${bills[selected].id}` : undefined}
        value={filter}
        onChange={(e) => {
          setFilter(e.target.value);
          onSeen();
        }}
        onKeyDown={(e) => {
          const next = moveSelection(selected, e.key, bills?.length ?? 0);
          if (next === null) return;
          e.preventDefault();
          setSelected(next);
          onSeen();
        }}
      />
      {/* As high with one bill as with ten: nothing moves while somebody types. */}
      <div ref={rows} className="-mx-2 h-[312px] overflow-y-auto px-2">
        <p
          role={refusal === null ? undefined : 'alert'}
          title={refusal ?? undefined}
          className={cn(
            'sticky top-0 m-0 h-6 truncate bg-surface text-[12.5px]',
            refusal === null ? 'text-muted-foreground' : 'font-medium text-bad',
          )}
        >
          {refusal ?? t('void.today')}
        </p>
        <div id="void-bills" role="listbox" aria-label={t('void.title')}>
          {bills?.map((b, i) => (
            <div
              key={b.id}
              id={`void-${b.id}`}
              role="option"
              aria-selected={i === selected}
              onClick={() => {
                setSelected(i);
                input.current?.focus();
                void choose(b);
              }}
              className="grid h-14 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 hover:bg-bg aria-selected:bg-select"
            >
              <span className="min-w-0">
                <strong className="block truncate font-mono text-[14.5px] font-semibold">{b.number}</strong>
                <small className="block truncate text-[12.5px] text-muted-foreground">
                  {[
                    when(b.createdAt),
                    customerName(b.customerId),
                    t('recall.items', { count: b.lineCount }),
                  ].join(' · ')}
                </small>
              </span>
              <span className="text-end">
                <b className="block text-[15px] font-semibold tabular-nums">{formatMoney(b.total, money)}</b>
                <small className="block text-[12.5px] text-muted-foreground">{paidBy(b)}</small>
              </span>
            </div>
          ))}
        </div>
        {bills?.length === 0 && (
          <p className="m-0 py-7 text-center text-muted-foreground">
            {t(filter.trim() ? 'void.none' : 'void.empty')}
            {filter.trim() && (
              <>
                <br />
                {t('void.older')}
              </>
            )}
          </p>
        )}
      </div>
    </Popup>
  );
}

/** After the void: the same bill again, to put right. `onReissue` returns the i18n key of what is wrong, or null. */
export function ReissueDialog({
  number,
  who,
  lineCount,
  total,
  billOpen,
  onReissue,
  onClose,
}: {
  number: string;
  who: string;
  lineCount: number;
  total: string;
  /** A bill is open: it is held first. */
  billOpen: boolean;
  onReissue: () => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Popup
      title={t('void.isVoided', { number })}
      cancelLabel={t('void.noReissue')}
      actionLabel={t(billOpen ? 'void.holdAndReissue' : 'void.reissueAction')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setBusy(true);
        void onReissue().then((wrong) => {
          setBusy(false);
          setProblem(wrong);
        });
      }}
    >
      <BillSummary who={who} detail={t('recall.items', { count: lineCount })} total={total} />
      <p
        role={problem === null ? undefined : 'alert'}
        className={cn(
          'm-0 min-h-11 text-[15px]',
          problem === null ? 'text-muted-foreground' : 'font-medium text-bad',
        )}
      >
        {t(problem ?? (billOpen ? 'recall.holdsFirst' : 'void.reissueBody'))}
      </p>
    </Popup>
  );
}
