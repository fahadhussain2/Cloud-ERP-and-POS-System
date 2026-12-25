import { DomainError, negate, parseDiscount, money as toMoney, type Money } from '@erp/domain';
import { cn, formatMoney, TextField, type MoneyFormat } from '@erp/ui';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { amountText, groupTyped, readAmount } from '../popup/amount-text';
import { boxClass, KeyList, LabelRow, MoneyBox } from '../popup/parts';
import { Popup } from '../popup/Popup';
import type { Tier } from '../search/search-index';
import { goTo } from './paying';

// The counter's bill dialogs (POS spec §10–§11). Each ends with the D-053 bar: Cancel (Esc) and a main button named
// after its action, which does exactly what Enter does.

/** Label/value pairs above a field: the item, list price, floor… */
export function Facts({ facts }: { facts: readonly (readonly [string, ReactNode])[] }) {
  if (facts.length === 0) return null;
  return (
    <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3.5 gap-y-1 text-[13.5px]">
      {facts.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="m-0 font-semibold tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One typed value (quantity, price, discount): `onSubmit` returns the i18n key of what is wrong, or null. */
export function EntryDialog({
  title,
  description,
  label,
  facts = [],
  initial,
  actionLabel,
  onSubmit,
  onClose,
}: {
  title: string;
  description?: string | undefined;
  label: string;
  facts?: readonly (readonly [string, ReactNode])[];
  initial: string;
  actionLabel: string;
  onSubmit: (text: string) => string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  return (
    <Popup
      title={title}
      description={description}
      actionLabel={actionLabel}
      onClose={onClose}
      onSubmit={() => {
        const problem = onSubmit(text);
        if (problem) setError(t(problem));
      }}
    >
      <Facts facts={facts} />
      <TextField
        label={label}
        inputMode="decimal"
        autoComplete="off"
        autoFocus
        onFocus={(e) => e.target.select()}
        className="font-mono"
        value={text}
        error={error}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
      />
    </Popup>
  );
}

/** The price tiers (`F7`, W2-59 part C): one click or its number picks one at once; ↑ ↓ move, Enter uses the chosen. */
export function TierDialog({
  tiers,
  current,
  onChoose,
  onClose,
}: {
  tiers: readonly Tier[];
  current: string;
  onChoose: (tierId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState(current);
  return (
    <Popup
      title={t('tier.title')}
      width={440}
      actionLabel={t('tier.action')}
      onClose={onClose}
      onSubmit={() => onChoose(chosen)}
    >
      <KeyList
        label={t('tier.title')}
        options={tiers}
        value={chosen}
        onPick={(id, sure) => (sure ? onChoose(id) : setChosen(id))}
        onEnter={() => onChoose(chosen)}
      />
    </Popup>
  );
}

/**
 * The bill's discount (`D` on the bill, POS spec §10, W2-59 part C): an amount or a percent, with what it comes to while
 * it is typed. An empty box is no discount.
 */
export function DiscountDialog({
  base,
  current,
  money,
  totalWith,
  onSet,
  onClose,
}: {
  /** What the lines come to: what a percent is of. */
  base: Money;
  current: Money;
  money: MoneyFormat;
  /** The bill's total with this discount. */
  totalWith: (discount: Money) => Money;
  /** The i18n key of what is wrong, or null. */
  onSet: (discount: Money) => string | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [text, setText] = useState(current > 0 ? amountText(current, money) : '');
  const [problem, setProblem] = useState<string | null>(null);
  const read = (): { amount: Money } | { key: string } => {
    if (text.trim() === '') return { amount: toMoney(0) };
    try {
      const amount = parseDiscount(text, base, money.minorUnits);
      return amount > base ? { key: 'error.discount_too_large' } : { amount };
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      return { key: i18n.exists(`error.${err.code}`) ? `error.${err.code}` : 'error.other' };
    }
  };
  const typed = read();
  const amount = 'amount' in typed ? typed.amount : toMoney(0);
  const line = (label: string, value: ReactNode) => (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[11.5px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
        {label}
      </span>
      {value}
    </div>
  );
  const number = 'font-display text-[34px] leading-none font-bold tabular-nums';
  return (
    <Popup
      title={t('discount.title')}
      actionLabel={t('discount.action')}
      off={!('amount' in typed)}
      onClose={onClose}
      onSubmit={() => {
        const key = 'key' in typed ? typed.key : onSet(typed.amount);
        if (key === null) return;
        setProblem(t(key));
        goTo(id);
      }}
    >
      <div>
        <LabelRow
          htmlFor={id}
          label={t('discount.label')}
          note={problem === null ? null : { text: problem }}
        />
        <input
          id={id}
          type="text"
          autoComplete="off"
          aria-invalid={problem !== null || undefined}
          className={cn(boxClass, 'h-12 text-lg font-medium tabular-nums')}
          value={text}
          onChange={(e) => {
            setText(
              groupTyped(e.target.value, e.target.selectionStart ?? e.target.value.length, money.locale),
            );
            setProblem(null);
          }}
        />
      </div>
      {line(
        t('discount.off'),
        <b data-testid="discount-off" className={cn(number, amount > 0 && 'text-ok')}>
          {formatMoney(amount > 0 ? negate(amount) : amount, money)}
        </b>,
      )}
      {line(
        t('discount.newTotal'),
        <b data-testid="discount-total" className={number}>
          {formatMoney(totalWith(amount), money)}
        </b>,
      )}
    </Popup>
  );
}

/** The first price of an item that has none (POS spec §10): typed once, then approved. */
export function NewPriceDialog({
  item,
  money,
  onSet,
  onClose,
}: {
  item: string;
  money: MoneyFormat;
  onSet: (price: Money) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState('');
  const [refused, setRefused] = useState(false);
  const typed = readAmount(text, money.minorUnits);
  return (
    <Popup
      title={t('price.newTitle')}
      description={t('price.noList')}
      actionLabel={t('price.action')}
      off={typed.kind !== 'ok'}
      onClose={onClose}
      onSubmit={() => {
        if (typed.kind === 'ok') return onSet(typed.value);
        setRefused(true);
        goTo(id);
      }}
    >
      <p className="m-0 text-[15px] font-semibold wrap-anywhere">{item}</p>
      <div>
        <LabelRow
          htmlFor={id}
          label={t('price.label')}
          note={refused ? { text: t('pay.badAmount') } : null}
        />
        <MoneyBox
          id={id}
          money={money}
          placeholder="0"
          aria-invalid={refused || undefined}
          value={text}
          onText={(value) => {
            setText(value);
            setRefused(false);
          }}
        />
      </div>
    </Popup>
  );
}

export function ConfirmDialog({
  title,
  body,
  actionLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  actionLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Popup
      title={title}
      description={body}
      actionLabel={actionLabel}
      onClose={onClose}
      onSubmit={onConfirm}
    />
  );
}
