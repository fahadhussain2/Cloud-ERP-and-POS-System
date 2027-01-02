import { negate, parseMoney, sub, type Money } from '@erp/domain';
import { cn, formatMoney, moveSelection, type MoneyFormat } from '@erp/ui';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { keepKeys } from '../counter/keep-keys';
import type { CounterCustomer } from '../db/customers';
import type { DeskCustomer, DeskLookups } from '../db/desk';
import { boxClass, choiceClass, LabelRow, MoneyBox, PickSelect, SearchBox } from '../popup/parts';
import { Popup } from '../popup/Popup';
import { maskPhone, searchCustomers } from '../search/customer-search';
import { useFields } from './use-fields';

// Receive payment (Alt+R; W2-66 part D, D-174, cash desk spec §8, CSH-05): who, how much and how, on one screen. The
// worker checks the rules (`checkCollection`); what it answers shows beside its field.

export interface PaymentInput {
  partyId: string;
  methodId: string;
  amount: Money;
  /** What the bank or the wallet gave it, when it is known (D-187). */
  reference: string | null;
  /** The bank it went into (W2-23, D-131): chosen when the method takes several. */
  bankAccountId: string | null;
}

const ORDER = ['customer', 'amount', 'way', 'bank', 'reference'] as const;
type Field = (typeof ORDER)[number];

/** The field a refusal is about; any other shows beside the main button. */
const FIELD_OF: Record<string, Field> = {
  'collection.no_customer': 'customer',
  'collection.amount_not_positive': 'amount',
  'collection.amount_not_rounded': 'amount',
  'collection.invalid_method': 'way',
  'collection.bank_required': 'bank',
  'collection.unknown_bank': 'bank',
  'collection.reference_required': 'reference',
  'collection.reference_too_long': 'reference',
};

/** An amount with or without paisa: cash in whole rupees is the worker's rule, a transfer may have them. */
const amountOf = (text: string, minorUnits: number): Money | null => {
  try {
    const amount = parseMoney(text, minorUnits);
    return amount > 0 ? amount : null;
  } catch {
    return null;
  }
};

export function ReceivePayment({
  customers,
  methods,
  money: fmt,
  at: dayOf,
  load,
  onReceive,
  onClose,
}: {
  customers: readonly CounterCustomer[];
  /** What a customer can pay by; the first one is ready. */
  methods: DeskLookups['methods'];
  money: MoneyFormat;
  /** A moment in words, for the last payment. */
  at: (iso: string) => string;
  /** The customer as this desk knows them now. */
  load: (partyId: string) => Promise<DeskCustomer | null>;
  /** Writes it: null, or the i18n key of what is wrong. */
  onReceive: (input: PaymentInput) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const m = (minor: number) => formatMoney(minor, fmt);
  const fields = useFields<Field>(ORDER);
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [inBox, setInBox] = useState(false);
  const [selected, setSelected] = useState(0);
  const [customer, setCustomer] = useState<DeskCustomer | null>(null);
  const [amountText, setAmountText] = useState('');
  const [methodId, setMethodId] = useState(methods[0]?.id ?? '');
  const [bank, setBank] = useState('');
  const [reference, setReference] = useState('');
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const found = searchCustomers(customers, text);
  const index = Math.min(selected, found.length - 1);
  const listing = customer === null && inBox && text.trim() !== '';
  const method = methods.find((x) => x.id === methodId);
  const amount = amountOf(amountText, fmt.minorUnits);
  const after = customer === null || amount === null ? null : sub(customer.balance, amount);

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [index, text]);

  /** What is still open, first to last; `way` is always chosen. */
  const openField = (by = method, itsBank = bank, itsReference = reference): Field | null =>
    customer === null
      ? 'customer'
      : amount === null
        ? 'amount'
        : (by?.bankOptions?.length ?? 0) > 1 && itsBank === ''
          ? 'bank'
          : by?.requiresReference && itsReference.trim() === ''
            ? 'reference'
            : null;
  const missing: Record<Field, string> = {
    customer: 'collection.no_customer',
    amount: 'collection.amount_not_positive',
    way: 'collection.invalid_method',
    bank: 'collection.bank_required',
    reference: 'collection.reference_required',
  };
  const typed = () => {
    fields.clear();
    setRefused(null);
  };

  const pick = async (i: number) => {
    const c = found[i];
    if (!c) return;
    const loaded = await load(c.id);
    if (loaded === null) return;
    typed();
    setCustomer(loaded);
    setText(loaded.name);
    fields.go('amount');
  };
  const chooseWay = (id: string) => {
    if (id === methodId) return;
    setMethodId(id);
    setBank('');
    setReference('');
    typed();
  };
  const onWayKey = (e: KeyboardEvent) => {
    const by = ['ArrowRight', 'ArrowDown'].includes(e.key)
      ? 1
      : ['ArrowLeft', 'ArrowUp'].includes(e.key)
        ? -1
        : 0;
    if (e.key === 'Enter') void submit();
    else if (by === 0) return;
    else {
      const i = methods.findIndex((x) => x.id === methodId);
      chooseWay(methods[(i + by + methods.length) % methods.length]?.id ?? '');
    }
    e.preventDefault();
  };

  const submit = async () => {
    if (busy) return;
    if (listing && found.length > 0 && fields.at() === 'customer') return void pick(index);
    const need = openField();
    if (need !== null) return fields.goOn(need, t(missing[need]));
    // From the name, first past the amount that is there.
    if (fields.at() === 'customer') return fields.go('amount');
    typed();
    setBusy(true);
    const problem = await onReceive({
      partyId: customer!.partyId,
      methodId,
      amount: amount!,
      reference: method?.isCash ? null : reference.trim() || null,
      bankAccountId: bank === '' ? null : bank,
    });
    setBusy(false);
    if (problem === null) return;
    const field = FIELD_OF[problem];
    if (field === undefined || !fields.say(field, t(problem))) setRefused(t(problem));
  };

  const owes = (balance: Money) =>
    balance > 0
      ? t('desk.collect.owes', { amount: m(balance) })
      : balance < 0
        ? t('desk.collect.ahead', { amount: m(negate(balance)) })
        : t('desk.collect.owesNothing');

  return (
    <Popup
      title={t('desk.collect.title')}
      width={680}
      actionLabel={t('desk.collect.action')}
      off={openField() !== null}
      busy={busy}
      summary={
        refused && (
          <span role="alert" title={refused} className="line-clamp-2 text-[13px] font-medium text-bad">
            {refused}
          </span>
        )
      }
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <div className="relative grid grid-cols-2 gap-3">
        <div className="min-w-0">
          <LabelRow
            htmlFor={fields.id('customer')}
            label={t('desk.collect.customer')}
            note={fields.noteOf('customer')}
          />
          <SearchBox
            id={fields.id('customer')}
            aria-expanded={listing}
            aria-controls={fields.id('customer') + '-list'}
            aria-activedescendant={
              listing && index >= 0 ? `${fields.id('customer')}-${found[index]!.id}` : undefined
            }
            aria-invalid={fields.noteOf('customer') !== null || undefined}
            placeholder={t('customer.searchHint')}
            className="h-[52px] rounded-xl"
            value={text}
            onFocus={() => setInBox(true)}
            onBlur={() => setInBox(false)}
            onChange={(e) => {
              setText(e.target.value);
              setCustomer(null);
              setSelected(0);
              typed();
            }}
            onKeyDown={(e) => {
              const next = listing ? moveSelection(index, e.key, found.length) : null;
              if (next === null) return;
              e.preventDefault();
              setSelected(next);
            }}
          />
          {/* Two lines of room from the start: nothing moves when somebody is picked. */}
          <div className="mt-1.5 h-[38px] text-[13px] leading-[19px] text-muted-foreground tabular-nums">
            {customer && (
              <>
                <p className="m-0 truncate">
                  {customer.code} · {owes(customer.balance)}
                </p>
                {customer.lastCollection && (
                  <p className="m-0 truncate" title={customer.lastCollection.number}>
                    {t('desk.collect.last', {
                      amount: m(customer.lastCollection.amount),
                      at: dayOf(customer.lastCollection.at),
                    })}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
        <div className="min-w-0">
          <LabelRow
            htmlFor={fields.id('amount')}
            label={t('desk.collect.amount')}
            note={fields.noteOf('amount')}
          />
          <MoneyBox
            id={fields.id('amount')}
            money={fmt}
            placeholder="0"
            className="h-[52px] text-[22px] placeholder:text-faint dark:placeholder:text-off-ink"
            aria-invalid={fields.noteOf('amount') !== null || undefined}
            value={amountText}
            onText={(value) => {
              setAmountText(value);
              typed();
            }}
          />
          <p
            role="status"
            className="m-0 mt-1.5 h-[19px] truncate text-[13px] leading-[19px] text-muted-foreground tabular-nums"
          >
            {after === null
              ? ''
              : after > 0
                ? t('desk.collect.after', { amount: m(after) })
                : after === 0
                  ? t('desk.collect.afterNothing')
                  : t('desk.collect.ahead', { amount: m(negate(after)) })}
          </p>
        </div>
        {listing && (
          <div
            {...keepKeys}
            ref={list}
            className="absolute inset-x-0 top-[82px] z-10 max-h-[232px] overflow-y-auto rounded-[14px] border border-box bg-surface p-1.5 shadow-[0_12px_32px_rgb(15_23_42/0.18)]"
          >
            {found.length === 0 ? (
              <p className="m-0 px-3 py-3.5 wrap-anywhere text-muted-foreground">
                {t('customer.none', { text: text.trim() })}
              </p>
            ) : (
              <div
                id={fields.id('customer') + '-list'}
                role="listbox"
                aria-label={t('customer.matches', { count: found.length })}
              >
                {found.map((c, i) => (
                  <div
                    key={c.id}
                    id={`${fields.id('customer')}-${c.id}`}
                    role="option"
                    aria-selected={i === index}
                    onClick={() => void pick(i)}
                    className="group grid h-[54px] cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[10px] px-3 hover:bg-bg aria-selected:bg-select"
                  >
                    <span className="min-w-0">
                      <strong className="block truncate text-[15px] font-semibold" title={c.name}>
                        {c.name}
                      </strong>
                      <small className="block truncate text-[12.5px] text-muted-foreground">
                        {[c.code, c.city, c.phones[0] && maskPhone(c.phones[0])].filter(Boolean).join(' · ')}
                      </small>
                    </span>
                    <span className="text-sm text-muted-foreground tabular-nums group-aria-selected:text-ink">
                      {owes(c.balance)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      <div>
        <LabelRow
          id={fields.id('way') + '-label'}
          label={t('desk.collect.method')}
          note={fields.noteOf('way')}
        />
        <div
          id={fields.id('way')}
          role="radiogroup"
          aria-labelledby={fields.id('way') + '-label'}
          tabIndex={0}
          onKeyDown={onWayKey}
          className="group flex flex-wrap gap-1.5 outline-none"
        >
          {methods.map((x) => (
            <button
              key={x.id}
              type="button"
              role="radio"
              tabIndex={-1}
              aria-checked={x.id === methodId}
              onClick={() => {
                chooseWay(x.id);
                fields.goAfterRender(openField(x, '', '') ?? (x.isCash ? 'amount' : 'reference'));
              }}
              className={cn(choiceClass, 'h-11 flex-auto justify-center px-2.5')}
            >
              {x.name}
            </button>
          ))}
        </div>
      </div>
      {/* Room for the bank and the reference whatever is chosen: a pop-up never changes its size. */}
      <div className="grid h-[76px] grid-cols-2 gap-3">
        {(method?.bankOptions?.length ?? 0) > 1 && (
          <div className="min-w-0">
            <LabelRow
              htmlFor={fields.id('bank')}
              label={t('desk.collect.bank')}
              note={fields.noteOf('bank')}
            />
            <PickSelect
              id={fields.id('bank')}
              aria-invalid={fields.noteOf('bank') !== null || undefined}
              placeholder={t('desk.choose')}
              options={method!.bankOptions!}
              value={bank}
              onPick={(id, sure) => {
                setBank(id);
                typed();
                if (sure && id !== '') fields.go('reference');
              }}
              onEnter={() => void submit()}
            />
          </div>
        )}
        {method && !method.isCash && (
          <div className="min-w-0">
            <LabelRow
              htmlFor={fields.id('reference')}
              label={
                method.requiresReference
                  ? t('desk.collect.reference')
                  : t('pay.optional', { label: t('desk.collect.reference') })
              }
              note={fields.noteOf('reference')}
            />
            <input
              id={fields.id('reference')}
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              aria-invalid={fields.noteOf('reference') !== null || undefined}
              placeholder={t('desk.collect.referenceHint')}
              className={cn(boxClass, 'h-[52px]')}
              value={reference}
              onChange={(e) => {
                setReference(e.target.value);
                typed();
              }}
            />
          </div>
        )}
      </div>
    </Popup>
  );
}
