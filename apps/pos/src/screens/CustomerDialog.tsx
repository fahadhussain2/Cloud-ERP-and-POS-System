import { normalizePhone } from '@erp/domain';
import { cn } from '@erp/ui';
import { Search, User } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import type { BillCustomer } from '../bill/open-bill';
import { initials } from '../counter/TopBar';
import type { CounterCustomer } from '../db/customers';
import { boxClass } from '../popup/parts';
import { Popup } from '../popup/Popup';
import { maskPhone, searchCustomers } from '../search/customer-search';

// The customer pop-up (`F4`, POS spec §15, POS-05; W2-59 part C, D-169): one search over this counter's customers by
// name, phone or code, the same offline. Before anything is typed it lists the customers billed here lately. Walk-in has
// its own place under the list, with an optional phone so the bill can be found later without a receipt. Enter picks
// what is selected; Esc leaves the bill as it was. A phone shows only its last four digits (owner answer 4 to W1-09).

export interface CustomerChoice {
  customer: CounterCustomer | null;
  walkinPhone: string | null;
}

const WALK_IN = 'walk-in';
const row = 'grid cursor-pointer items-center gap-3 rounded-xl px-3';
const avatar =
  'grid size-[38px] place-items-center rounded-full bg-key-strong text-[13px] font-semibold text-key-ink group-aria-selected:bg-focus group-aria-selected:text-white';

export function CustomerDialog({
  customers,
  recent,
  walkInTier,
  current,
  walkinPhone,
  onChoose,
  onClose,
}: {
  customers: readonly CounterCustomer[];
  /** The customers billed on this counter lately, newest first: their ids. */
  recent: readonly string[];
  /** The name of the walk-in's price tier. */
  walkInTier: string;
  /** The bill's customer now, if any. */
  current: BillCustomer | null;
  walkinPhone: string | null;
  onChoose: (choice: CustomerChoice) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const search = useRef<HTMLInputElement>(null);
  const phoneBox = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [phone, setPhone] = useState(walkinPhone ?? '');
  const [badPhone, setBadPhone] = useState(false);
  /** The one picked with ↑ ↓ or the walk-in's phone; null: the one the list starts on. */
  const [picked, setPicked] = useState<string | null>(null);

  const typed = text.trim();
  const byId = new Map(customers.map((c) => [c.id, c]));
  const people =
    typed !== ''
      ? searchCustomers(customers, typed)
      : [...new Set([...(current ? [current.id] : []), ...recent])].flatMap((id) => byId.get(id) ?? []);
  // Typing selects the best match, and nobody when there is none: Enter never makes the bill a walk-in's by accident.
  const start = typed !== '' ? people[0]?.id : current && byId.has(current.id) ? current.id : WALK_IN;
  const selected = picked ?? start ?? null;

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  const choose = (id: string | null) => {
    if (id === null) return;
    if (id !== WALK_IN) {
      const customer = byId.get(id);
      if (customer) onChoose({ customer, walkinPhone: null });
      return;
    }
    const left = phone.trim();
    if (left !== '' && normalizePhone(left) === null) {
      setPicked(WALK_IN);
      setBadPhone(true);
      return phoneBox.current?.focus();
    }
    onChoose({ customer: null, walkinPhone: left || null });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (by === 0) return;
    e.preventDefault();
    const ids = [...people.map((c) => c.id), WALK_IN];
    const at = selected === null ? (by === 1 ? -1 : 0) : ids.indexOf(selected);
    setPicked(ids[(at + by + ids.length) % ids.length] ?? null);
    search.current?.focus();
  };
  const optionId = (id: string) => (id === WALK_IN ? 'customer-walk-in' : `${uid}-${id}`);

  return (
    <Popup
      title={t('customer.title')}
      width={540}
      actionLabel={t('customer.action')}
      off={selected === null}
      onClose={onClose}
      onSubmit={() => choose(selected)}
    >
      <div className="flex min-w-0 flex-col gap-3.5" onKeyDown={onKeyDown}>
        <div className="relative">
          <Search aria-hidden className="absolute start-[15px] top-3.5 size-5 text-head-ink" />
          <input
            ref={search}
            data-autofocus=""
            type="text"
            role="combobox"
            aria-label={t('customer.search')}
            aria-expanded
            aria-controls={`${uid}-people ${uid}-walk-in`}
            aria-activedescendant={selected === null ? undefined : optionId(selected)}
            autoComplete="off"
            spellCheck={false}
            placeholder={t('customer.searchHint')}
            className={cn(boxClass, 'h-12 rounded-[14px] ps-11')}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setPicked(null);
            }}
          />
        </div>
        {/* As high with one name as with ten: nothing moves while somebody types. */}
        <div ref={list} className="-mx-2 h-[312px] overflow-y-auto px-2">
          <p id={`${uid}-head`} className="m-0 h-6 text-[12.5px] text-muted-foreground">
            {typed === '' ? t('customer.recent') : t('customer.matches', { count: people.length })}
          </p>
          <div id={`${uid}-people`} role="listbox" aria-labelledby={`${uid}-head`}>
            {people.map((c) => (
              <div
                key={c.id}
                id={optionId(c.id)}
                role="option"
                aria-selected={c.id === selected}
                onClick={() => choose(c.id)}
                className={cn(
                  row,
                  'group h-14 grid-cols-[38px_minmax(0,1fr)_auto] hover:bg-bg aria-selected:bg-select',
                )}
              >
                <span aria-hidden className={avatar}>
                  {initials(c.name)}
                </span>
                <span className="min-w-0">
                  <strong className="block truncate text-[15px] font-semibold" title={c.name}>
                    {c.name}
                  </strong>
                  <small className="block truncate text-[12.5px] text-muted-foreground">
                    {[c.code, c.city, c.phones[0] && maskPhone(c.phones[0])].filter(Boolean).join(' · ')}
                  </small>
                </span>
                {!c.account.creditAllowed && (
                  <span className="rounded-full bg-key px-[9px] py-0.5 text-xs font-medium whitespace-nowrap text-key-ink">
                    {t('customer.cashOnly')}
                  </span>
                )}
              </div>
            ))}
          </div>
          {people.length === 0 && (
            <p className="m-0 py-7 text-center wrap-anywhere text-muted-foreground">
              {typed === '' ? t('customer.noRecent') : t('customer.none', { text: typed })}
            </p>
          )}
        </div>
        <div
          className={cn(
            'grid grid-cols-[minmax(0,1fr)_200px] items-center rounded-[14px] border pe-2.5',
            selected === WALK_IN ? 'border-transparent bg-select' : 'border-box',
          )}
        >
          <div id={`${uid}-walk-in`} role="listbox" aria-label={t('customer.walkIn')}>
            <div
              id={optionId(WALK_IN)}
              role="option"
              aria-selected={selected === WALK_IN}
              onClick={() => choose(WALK_IN)}
              className={cn(row, 'group h-14 grid-cols-[38px_minmax(0,1fr)]')}
            >
              <span aria-hidden className={avatar}>
                <User className="size-5" />
              </span>
              <span className="min-w-0">
                <strong className="block text-[15px] font-semibold">{t('customer.walkIn')}</strong>
                <small
                  role={badPhone ? 'alert' : undefined}
                  className={cn(
                    'block truncate text-[12.5px]',
                    badPhone ? 'font-medium text-bad' : 'text-muted-foreground',
                  )}
                >
                  {badPhone ? t('bill.badPhone') : t('customer.walkInHelp', { tier: walkInTier })}
                </small>
              </span>
            </div>
          </div>
          <input
            ref={phoneBox}
            type="text"
            inputMode="tel"
            autoComplete="off"
            aria-label={t('customer.walkinPhone')}
            aria-invalid={badPhone || undefined}
            placeholder={t('bill.phoneHint')}
            title={t('bill.phoneHelp')}
            className={cn(boxClass, 'h-[38px] rounded-[10px] text-[14.5px]')}
            value={phone}
            onFocus={() => setPicked(WALK_IN)}
            onChange={(e) => {
              setPhone(e.target.value);
              setBadPhone(false);
            }}
          />
        </div>
      </div>
    </Popup>
  );
}
