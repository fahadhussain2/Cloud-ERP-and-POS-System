import { money as toMoney, negate, sub, type Money, type TenderLine } from '@erp/domain';
import { cn, formatMoney } from '@erp/ui';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import type { PaymentMethodRow } from '../db/checkout';
import { amountText, readAmount } from '../popup/amount-text';
import { AmountInput, boxClass, LabelRow, Tile, Tiles } from '../popup/parts';
import { Popup } from '../popup/Popup';
import { splitParts } from '../popup/split';
import { check, choosesBank, goTo, usePaying, useReferenceLabel, withBank, type PayProps } from './paying';

type Field = 'amount' | 'received' | 'reference' | 'bank';

/**
 * Split payment (`Shift+F9`, POS spec §12, W2-59 part C, D-169): the methods are buttons, and only those in use have a
 * row. It starts with cash. The first part nobody typed in takes the rest; a typed amount is never changed. What is
 * wrong is said on Enter, and the cursor goes there.
 */
export function SplitDialog({
  settings,
  total,
  money,
  creditCustomer,
  onPay,
  onProblem,
  onClose,
}: PayProps & {
  /** The bill's customer, when they may buy on account and the seller may sell on account (POS spec §15). */
  creditCustomer: string | null;
}) {
  const { t } = useTranslation();
  const m = (minor: number) => formatMoney(minor, money);
  const referenceLabel = useReferenceLabel();
  const { busy, pay, action } = usePaying({ onPay, onProblem });
  const uid = useId();
  const idOf = (field: Field | 'chip', code: string) => `${uid}-${field}-${code}`;

  const methods = settings.methods
    .filter((x) => x.code !== 'on_account' || creditCustomer !== null)
    .sort((a, b) => Number(b.isCash) - Number(a.isCash));
  const [used, setUsed] = useState<readonly string[]>(() => methods.slice(0, 1).map((x) => x.code));
  /** What was typed, by method; none: the counter fills the amount in. */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [references, setReferences] = useState<Record<string, string>>({});
  const [banks, setBanks] = useState<Record<string, string>>({});
  const [receivedText, setReceivedText] = useState('');
  const [note, setNote] = useState<{ text: string; at: string } | null>(null);
  // A method just turned on: the cursor goes to its row once it is there.
  const next = useRef<string | null>(null);
  useEffect(() => {
    if (next.current !== null) goTo(next.current);
    next.current = null;
  });

  const rows = methods
    .filter((x) => used.includes(x.code))
    .map((method) => {
      const text = typed[method.code];
      return { method, text, read: text === undefined ? null : readAmount(text, money.minorUnits) };
    });
  const { amounts, left } = splitParts(
    total,
    rows.map(({ method, read }) => ({
      code: method.code,
      typed: read === null ? undefined : read.kind === 'ok' ? read.value : toMoney(0),
    })),
  );
  const amountOf = (method: PaymentMethodRow): Money => amounts[method.code] ?? toMoney(0);
  const cash = rows.find((r) => r.method.isCash)?.method;
  const received = readAmount(cash ? receivedText : '', money.minorUnits);
  const change =
    cash && received.kind === 'ok' && received.value > amountOf(cash)
      ? sub(received.value, amountOf(cash))
      : toMoney(0);

  const refuse = (text: string, at: string, cursor = at) => {
    setNote({ text, at });
    goTo(cursor);
  };
  const submit = () => {
    const bad = rows.find((r) => r.read?.kind === 'bad');
    if (bad) return refuse(t('pay.badAmount'), idOf('amount', bad.method.code));
    if (cash && received.kind === 'bad') return refuse(t('pay.badAmount'), idOf('received', cash.code));
    if (left > 0) {
      const unused = methods.find((x) => !used.includes(x.code));
      const cursor = unused ? idOf('chip', unused.code) : idOf('amount', rows[0]!.method.code);
      return refuse(t('pay.leftToPay', { amount: m(left) }), '', cursor);
    }
    if (left < 0)
      return refuse(t('pay.tooMuch', { amount: m(negate(left)) }), idOf('amount', rows.at(-1)!.method.code));
    const paid = rows.filter((r) => amountOf(r.method) !== 0).map((r) => r.method);
    const payments = paid.map((x): TenderLine =>
      withBank(
        { method: x.code, amount: amountOf(x), reference: references[x.code]?.trim() || null },
        banks[x.code] || null,
      ),
    );
    const tender = { payments, cashReceived: received.kind === 'ok' ? received.value : null };
    const problem = check(settings, total, tender, creditCustomer !== null);
    if (problem === null) return void pay(tender);
    // The first row it is about: checkTender goes through them in the same order.
    const at =
      problem === 'bank_required'
        ? paid.find((x) => choosesBank(x) && !banks[x.code])
        : problem === 'reference_required'
          ? paid.find((x) => x.requiresReference && !references[x.code]?.trim())
          : problem === 'cash_received_short'
            ? cash
            : undefined;
    if (!at) return onProblem(t(`tender.${problem}`));
    const field =
      problem === 'bank_required' ? 'bank' : problem === 'reference_required' ? 'reference' : 'received';
    refuse(t(`tender.${problem}`), idOf(field, at.code));
  };

  const without = (all: Record<string, string>, code: string) =>
    Object.fromEntries(Object.entries(all).filter(([k]) => k !== code));
  const toggle = (method: PaymentMethodRow) => {
    const { code } = method;
    setNote(null);
    if (used.includes(code)) {
      // The last one stays: a bill is paid by something.
      if (used.length === 1) return;
      setUsed(used.filter((x) => x !== code));
      setTyped(without(typed, code));
      setReferences(without(references, code));
      setBanks(without(banks, code));
      if (method.isCash) setReceivedText('');
      return;
    }
    setUsed([...used, code]);
    // With money left its amount fills itself in, so the cursor goes past it.
    const past: Field = method.isCash
      ? 'received'
      : code === 'on_account'
        ? 'amount'
        : choosesBank(method)
          ? 'bank'
          : 'reference';
    next.current = idOf(left > 0 ? past : 'amount', code);
  };
  const onChipKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (by === 0) return;
    e.preventDefault();
    const chips = [...e.currentTarget.querySelectorAll('button')];
    const at = chips.findIndex((x) => x === document.activeElement);
    chips[(at + by + chips.length) % chips.length]?.focus();
  };
  const wrong = (id: string) => note?.at === id || undefined;

  return (
    <Popup
      title={t('pay.splitTitle')}
      width={680}
      actionLabel={action}
      busy={busy}
      off={left !== 0}
      onClose={onClose}
      onSubmit={submit}
    >
      <Tiles columns={3}>
        <Tile label={t('pay.toPay')} amount={m(total)} amountTestId="pay-total" />
        <Tile
          live
          testId="split-left"
          label={left < 0 ? t('pay.over') : t('pay.left')}
          amount={m(left < 0 ? negate(left) : left)}
          tone={left < 0 ? 'bad' : left === 0 ? 'nil' : 'plain'}
        />
        <Tile
          testId="pay-change"
          label={t('pay.change')}
          amount={m(change)}
          tone={change > 0 ? 'good' : 'nil'}
        />
      </Tiles>
      <div>
        <LabelRow id={`${uid}-with`} label={t('pay.paidWith')} note={note} />
        <div
          role="group"
          aria-labelledby={`${uid}-with`}
          className="flex flex-wrap gap-1.5"
          onKeyDown={onChipKey}
        >
          {methods.map((x) => (
            <button
              key={x.code}
              id={idOf('chip', x.code)}
              type="button"
              aria-pressed={used.includes(x.code)}
              onClick={() => toggle(x)}
              className="h-[38px] flex-auto cursor-pointer rounded-full border border-box bg-surface px-2.5 text-sm font-medium whitespace-nowrap hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field aria-pressed:border-focus aria-pressed:bg-select aria-pressed:font-semibold"
            >
              {x.name}
            </button>
          ))}
        </div>
      </div>
      {/* As high as three rows whatever is in use; the margin leaves room for a box's ring. */}
      <div className="-m-1 flex h-[172px] flex-col gap-2 overflow-y-auto p-1">
        {rows.map(({ method, text }) => {
          const { code, name } = method;
          const id = { amount: idOf('amount', code), reference: idOf('reference', code) };
          const filled = amountOf(method);
          const isAccount = code === 'on_account';
          return (
            <div
              key={code}
              className="grid flex-none grid-cols-[104px_124px_176px_minmax(0,1fr)] items-center gap-2"
            >
              <strong className="truncate text-[15px] font-semibold" title={name}>
                {name}
              </strong>
              <AmountInput
                id={id.amount}
                {...(method === rows[0]?.method ? { 'data-autofocus': '' } : {})}
                aria-label={t('pay.amountOf', { method: name })}
                aria-invalid={wrong(id.amount)}
                placeholder={t('pay.amount')}
                locale={money.locale}
                className="h-12 text-end"
                value={text ?? (filled > 0 ? amountText(filled, money) : '')}
                onText={(value) => {
                  setTyped({ ...typed, [code]: value });
                  setNote(null);
                }}
                // Emptied: the counter fills it in again.
                onBlur={() => text?.trim() === '' && setTyped(without(typed, code))}
              />
              {method.isCash && (
                <label className="relative col-span-2">
                  <span className="pointer-events-none absolute start-[13px] top-1/2 -translate-y-1/2 text-off-ink">
                    {t('pay.cashReceived')}
                  </span>
                  <AmountInput
                    id={idOf('received', code)}
                    aria-invalid={wrong(idOf('received', code))}
                    locale={money.locale}
                    className="h-12 ps-[130px] text-end"
                    value={receivedText}
                    onText={(value) => {
                      setReceivedText(value);
                      setNote(null);
                    }}
                  />
                </label>
              )}
              {isAccount && (
                <span className="col-span-2 truncate text-muted-foreground">
                  {t('pay.addedTo', { name: creditCustomer })}
                </span>
              )}
              {choosesBank(method) && (
                <select
                  id={idOf('bank', code)}
                  aria-label={t('pay.bankOf', { method: name })}
                  aria-invalid={wrong(idOf('bank', code))}
                  className={cn(boxClass, 'h-12 px-2 text-[15px] font-medium')}
                  value={banks[code] ?? ''}
                  onChange={(e) => {
                    setBanks({ ...banks, [code]: e.target.value });
                    setNote(null);
                  }}
                >
                  <option value="">{t('pay.bank')}</option>
                  {method.bankOptions.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}
              {!method.isCash && !isAccount && (
                <input
                  id={id.reference}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={40}
                  aria-label={t('pay.referenceOf', { method: name, label: referenceLabel(method) })}
                  aria-invalid={wrong(id.reference)}
                  placeholder={referenceLabel(method)}
                  className={cn(boxClass, 'h-12', !choosesBank(method) && 'col-span-2')}
                  value={references[code] ?? ''}
                  onChange={(e) => {
                    setReferences({ ...references, [code]: e.target.value });
                    setNote(null);
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
    </Popup>
  );
}
