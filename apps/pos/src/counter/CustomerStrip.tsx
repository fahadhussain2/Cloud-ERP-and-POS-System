import { cn } from '@erp/ui';
import { User, X } from 'lucide-react';
import { useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { useTranslation } from 'react-i18next';

import { PHONE_KEYS, pressOf, readBoxKey, type KeyRun } from './box-keys';
import { keepKeys } from './keep-keys';
import { Key } from './Key';
import { initials } from './TopBar';

const button =
  'inline-flex h-9 flex-none cursor-pointer items-center gap-2 rounded-[10px] border border-line bg-surface px-3 font-medium whitespace-nowrap hover:border-muted-foreground';

/** The walk-in's phone, typed on the bill (POS spec §15): so the bill can be found later without the receipt. */
export interface WalkInPhone {
  text: string;
  /** Typed, and not a phone number. */
  wrong: boolean;
  onText: (text: string) => void;
  onFocus: () => void;
  /** The cursor goes to the search, with the keys of a scan if there were any. */
  onDone: (keys: string | null) => void;
}

/**
 * Who the bill is for (W2-59 part B, D-169, POS spec §15), on top of the bill and always as high: a customer large, with
 * what tells them apart and whose prices they pay; or a walk-in, with a small box for a phone.
 */
export function CustomerStrip({
  customer,
  prices,
  phone,
  phoneRef,
  fixed,
  onChoose,
  onWalkIn,
}: {
  /** Null for a walk-in. */
  customer: { name: string; details: string } | null;
  /** Whose prices: "Retail prices"; null until the bill has loaded. */
  prices: string | null;
  phone: WalkInPhone;
  phoneRef: Ref<HTMLInputElement>;
  /** A return keeps the customer of its bill (POS spec §19). */
  fixed: boolean;
  onChoose: () => void;
  onWalkIn: () => void;
}) {
  const { t } = useTranslation();
  const [typing, setTyping] = useState(false);
  const run = useRef<KeyRun | null>(null);
  const wrong = phone.wrong && !typing;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === 'Escape' || (e.key === 'Tab' && !e.shiftKey)) {
      e.preventDefault();
      return phone.onDone(null);
    }
    const press = pressOf(e);
    if (press === null) return;
    const read = readBoxKey(run.current, press, PHONE_KEYS);
    if (read.kind === 'type') {
      run.current = read.run;
      return;
    }
    e.preventDefault();
    if (read.kind === 'ignore') return;
    run.current = null;
    if (read.keep !== null) phone.onText(read.keep);
    phone.onDone(read.keys);
  };

  return (
    <div
      data-testid="bill-customer"
      className={cn('flex h-[61px] flex-none items-center gap-3 px-3.5', customer && 'bg-select')}
    >
      <span
        aria-hidden
        className={cn(
          'grid size-10 flex-none place-items-center rounded-full border text-[15px] font-semibold',
          customer
            ? 'border-focus bg-focus text-primary-foreground'
            : 'border-line bg-surface-2 text-muted-foreground',
        )}
      >
        {customer ? initials(customer.name) : <User className="size-5" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <strong
          title={customer?.name}
          className={cn(
            'truncate font-semibold',
            customer ? 'text-xl leading-[1.2]' : 'text-[15px] leading-[1.3]',
          )}
        >
          {customer ? customer.name : t('bill.walkInCustomer')}
        </strong>
        <span className={cn('truncate text-[12.5px] text-muted-foreground', wrong && 'font-medium text-bad')}>
          {wrong ? t('bill.badPhone') : [customer?.details, prices].filter(Boolean).join(' · ')}
        </span>
      </span>
      {!fixed && !customer && (
        <>
          <input
            ref={phoneRef}
            type="text"
            inputMode="tel"
            autoComplete="off"
            aria-label={t('bill.phone')}
            aria-invalid={wrong || undefined}
            placeholder={t('bill.phoneHint')}
            title={t('bill.phoneHelp')}
            value={phone.text}
            onFocus={() => {
              setTyping(true);
              phone.onFocus();
            }}
            onBlur={() => {
              setTyping(false);
              run.current = null;
            }}
            onChange={(e) => phone.onText(e.target.value)}
            onKeyDown={onKeyDown}
            className="h-9 w-44 min-w-0 rounded-[10px] border border-box bg-surface px-3 text-sm outline-none placeholder:text-off-ink focus:border-field focus:shadow-ring aria-invalid:border-bad"
          />
          <button type="button" aria-keyshortcuts="F4" {...keepKeys} onClick={onChoose} className={button}>
            {t('bill.addCustomer')} <Key>F4</Key>
          </button>
        </>
      )}
      {!fixed && customer && (
        <>
          <button
            type="button"
            aria-label={t('bill.changeCustomerHelp')}
            aria-keyshortcuts="F4"
            {...keepKeys}
            onClick={onChoose}
            className={button}
          >
            {t('bill.changeCustomer')} <Key>F4</Key>
          </button>
          <button
            type="button"
            aria-label={t('bill.backToWalkIn')}
            title={t('bill.backToWalkIn')}
            {...keepKeys}
            onClick={onWalkIn}
            className="-mx-1.5 grid size-[34px] flex-none cursor-pointer place-items-center rounded-[7px] text-muted-foreground hover:bg-surface-2 hover:text-bad"
          >
            <X className="size-[18px]" aria-hidden />
          </button>
        </>
      )}
    </div>
  );
}
