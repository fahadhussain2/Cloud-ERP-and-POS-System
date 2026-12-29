import { cn } from '@erp/ui';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { PaymentMethodRow } from '../db/checkout';
import { keepKeys } from './keep-keys';
import { Key } from './Key';

// The payment block under the total (POS spec §12, POS-17, W2-59 part B, W2-69): one row, so the bill has the room. Cash
// first and largest, then the methods the shop shows in their order, On account (for a credit customer, POS spec §15)
// and Split. With all seven methods on, eight buttons would cut their names, so Split payment takes a second row. How
// many rows there are depends only on the shop's methods, never on the bill, so it never moves. When money goes back (a
// return, W1-13, POS spec §19) it offers Refund cash at desk, then Credit to account and Refund by transfer; when the
// net is zero, Finalize even exchange (D-053).

/** As many buttons as keep their whole names in one row on the shop's screens. */
const MOST_IN_A_ROW = 7;

/** What the block offers: paying, refunding, or an even exchange. */
export type PadMode = 'pay' | 'refund' | 'even';

const base =
  'inline-flex h-12 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-[14px] border whitespace-nowrap';
const off = 'cursor-default border-box bg-transparent text-off-ink';

/** A way to pay or refund. `blocked` looks off but still answers: a press says what is missing. */
const Way = ({
  blocked = null,
  onBlocked,
  className,
  onClick,
  children,
  ...props
}: Omit<ComponentProps<'button'>, 'onClick'> & {
  onClick: () => void;
  blocked?: string | null;
  onBlocked?: (why: string) => void;
}) => (
  <button
    type="button"
    {...keepKeys}
    {...props}
    aria-disabled={blocked !== null || undefined}
    title={blocked ?? props.title}
    onClick={() => (blocked === null ? onClick() : onBlocked?.(blocked))}
    className={cn(
      base,
      'flex-1 px-1 font-medium disabled:cursor-default disabled:bg-transparent disabled:text-off-ink',
      blocked === null ? 'border-box bg-soft enabled:hover:border-faint enabled:hover:bg-key' : off,
      className,
    )}
  >
    <span className="truncate">{children}</span>
  </button>
);

/** The main one, `F9`. */
const Main = ({ className, children, ...props }: ComponentProps<'button'>) => (
  <button
    type="button"
    aria-keyshortcuts="F9"
    {...keepKeys}
    className={cn(
      base,
      'group border-transparent bg-primary px-3.5 text-lg font-bold text-primary-foreground shadow-[0_2px_5px_rgb(194_78_26/0.25)] enabled:hover:bg-primary-strong disabled:cursor-default disabled:bg-key-strong disabled:text-muted-foreground disabled:shadow-none',
      className,
    )}
    {...props}
  >
    {children}{' '}
    <Key
      aria-hidden
      className="bg-key-dim text-inherit group-disabled:bg-key group-disabled:text-muted-foreground"
    >
      F9
    </Key>
  </button>
);

export function PaymentPad({
  methods,
  disabled,
  onCash,
  onMethod,
  onAccount: onAccountClick,
  onAccountBlocked,
  onSplit,
  onBlocked,
  mode = 'pay',
  onRefund,
  refundAccountBlocked = null,
  onEven,
}: {
  methods: readonly PaymentMethodRow[];
  /** While the bill is empty. */
  disabled: boolean;
  onCash: () => void;
  onMethod: (method: PaymentMethodRow) => void;
  onAccount: () => void;
  /** Why On account can't be used on this bill (an i18n text), or null when it can. */
  onAccountBlocked: string | null;
  onSplit: () => void;
  /** A press on a way that can't be used now: why. */
  onBlocked: (why: string) => void;
  mode?: PadMode;
  onRefund?: (to: 'cash' | 'account' | 'transfer') => void;
  /** Why a refund can't go to an account (an i18n text), or null when it can. */
  refundAccountBlocked?: string | null;
  onEven?: () => void;
}) {
  const { t } = useTranslation();
  const others = methods.filter((m) => !m.isCash && m.code !== 'on_account');
  const onAccount = methods.find((m) => m.code === 'on_account');
  // Cash, the others, On account and Split.
  const oneRow = 1 + others.length + (onAccount ? 1 : 0) + 1 <= MOST_IN_A_ROW;
  const rows = (first: ReactNode, second: ReactNode) => (
    <div role="group" aria-label={t('pay.pad')} className="flex flex-none flex-col gap-1.5 px-3.5 pt-2 pb-3">
      {oneRow ? (
        <div className="flex h-12 gap-1.5">
          {first}
          {second}
        </div>
      ) : (
        <>
          <div className="flex h-12 gap-1.5">{first}</div>
          <div className="flex h-12 gap-1.5">{second}</div>
        </>
      )}
    </div>
  );
  if (mode === 'even')
    return rows(
      <Main className="flex-1" disabled={disabled} onClick={onEven}>
        {t('refund.even')}
      </Main>,
      !oneRow && (
        <p className="m-0 flex flex-1 items-center justify-center text-muted-foreground">
          {t('printed.nothing')}
        </p>
      ),
    );
  if (mode === 'refund')
    return rows(
      <Main
        className={cn(
          'bg-foreground text-surface shadow-none enabled:hover:bg-foreground/90',
          oneRow ? 'flex-[1.7]' : 'flex-1',
        )}
        disabled={disabled}
        onClick={() => onRefund?.('cash')}
      >
        {t('refund.cash')}
      </Main>,
      <>
        {onAccount && (
          <Way
            disabled={disabled}
            blocked={refundAccountBlocked}
            onBlocked={onBlocked}
            onClick={() => onRefund?.('account')}
          >
            {t('refund.account')}
          </Way>
        )}
        {others.length > 0 && (
          <Way disabled={disabled} onClick={() => onRefund?.('transfer')}>
            {t('refund.transfer')}
          </Way>
        )}
      </>,
    );
  /** The name in one short word where there is one; the whole name stays on the button for whoever asks. */
  const short = (m: PaymentMethodRow) => {
    const text = t(`pay.short.${m.code}`, { defaultValue: m.name });
    return text === m.name ? { text } : { text, title: m.name, 'aria-label': m.name };
  };
  return rows(
    <>
      <Main className="flex-[1.7]" disabled={disabled} onClick={onCash}>
        {t('pay.cash')}
      </Main>
      {others.map((m) => {
        const { text, ...full } = short(m);
        return (
          <Way key={m.code} disabled={disabled} {...full} onClick={() => onMethod(m)}>
            {text}
          </Way>
        );
      })}
      {onAccount && (
        <Way disabled={disabled} blocked={onAccountBlocked} onBlocked={onBlocked} onClick={onAccountClick}>
          {onAccount.name}
        </Way>
      )}
    </>,
    oneRow ? (
      <Way
        disabled={disabled}
        aria-keyshortcuts="Shift+F9"
        aria-label={t('pay.split')}
        title={t('pay.splitTip')}
        onClick={onSplit}
        className="bg-surface"
      >
        {t('pay.short.split')}
      </Way>
    ) : (
      <Way disabled={disabled} aria-keyshortcuts="Shift+F9" onClick={onSplit} className="bg-surface">
        {t('pay.split')}{' '}
        <Key aria-hidden className="ms-1">
          Shift+F9
        </Key>
      </Way>
    ),
  );
}
