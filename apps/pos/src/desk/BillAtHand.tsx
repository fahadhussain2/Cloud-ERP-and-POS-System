import { quickCash, sub, type Money } from '@erp/domain';
import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { pressOf, readBoxKey, type BoxRules, type KeyRun } from '../counter/box-keys';
import { keepKeys } from '../counter/keep-keys';
import { Key } from '../counter/Key';
import { amountText, readAmount } from '../popup/amount-text';
import { MoneyBox } from '../popup/parts';
import { MainButton } from './MainButton';

// The right of the cash desk (W2-66 part B, D-174, cash desk spec §3): one bill and one amount. Under it, for cash that
// comes in, what the customer gave and what goes back; then the one button, which Enter does. The amount stands at the
// same height for every bill, and what opens under it (the box, a word about the bill) grows downwards.

export interface AtHand {
  number: string;
  /** `voided`: its cash goes back after a manager's PIN. */
  kind: 'in' | 'payout' | 'voided';
  amount: Money;
  /** The salesman's figure; null = the exact amount. */
  cashReceived: Money | null;
  /** Under the number: whose it is, when, and what it corrects. */
  about: string;
  /** Something to know before the cash moves. */
  note: string | null;
}

/** The cash received while the cashier changes it. */
export interface CashEdit {
  text: string;
  /** The box is open; closed, the figure is only shown. */
  open: boolean;
  /** Why it was refused. */
  problem: boolean;
}

const CASH_KEYS: BoxRules = { own: /[0-9,]/, maxDigits: 8 };
const row = 'flex min-h-16 items-center gap-3.5 px-[18px]';
const word = 'text-base text-muted-foreground';

export function BillAtHand({
  bill,
  edit,
  money,
  unit,
  onEdit,
  onStart,
  onStop,
  onScan,
  onGo,
  action,
}: {
  bill: AtHand;
  /** null: the salesman's figure stands. */
  edit: CashEdit | null;
  money: MoneyFormat;
  /** One rupee, in minor units. */
  unit: Money;
  onEdit: (edit: CashEdit) => void;
  onStart: () => void;
  /** `Esc` in the box: the salesman's figure is back. */
  onStop: () => void;
  /** A scan that came while the box had the keys: what the box keeps, and the keys for the scan box. */
  onScan: (keep: string | null, keys: string) => void;
  onGo: () => void;
  /** Beside the number: *View bill*. */
  action?: ReactNode;
}) {
  const { t } = useTranslation();
  const rs = (m: number) => formatMoney(m, money);
  const said = bill.cashReceived ?? bill.amount;
  const typed = edit === null ? null : readAmount(edit.text, money.minorUnits);
  const got = typed === null ? said : typed.kind === 'ok' ? typed.value : null;
  const change = got === null ? null : sub(got, bill.amount);
  const short = change === null || change < 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="flex min-h-[60px] flex-none items-center justify-between gap-4 px-6 pt-4">
        <div className="min-w-0">
          <h2 className="m-0 font-mono text-xl leading-[1.3] font-semibold">{bill.number}</h2>
          <p className="m-0 truncate text-muted-foreground">{bill.about}</p>
        </div>
        {action}
      </div>
      <div className="mx-auto my-auto flex h-[400px] w-[500px] max-w-full flex-none flex-col gap-6">
        <div className="flex-none text-center">
          <span className="block text-base text-muted-foreground">{t(`desk.word.${bill.kind}`)}</span>
          <b
            data-testid="desk-amount"
            className={cn(
              'block font-display leading-[1.05] font-bold whitespace-nowrap tabular-nums',
              // Rs 1,234,567 and more still fits.
              rs(bill.amount).length > 10 ? 'text-[72px]' : 'text-[92px]',
              bill.kind !== 'in' && 'text-back',
            )}
          >
            {rs(bill.amount)}
          </b>
        </div>
        {bill.kind === 'in' && (
          <div className="flex-none divide-y divide-line rounded-[14px] border border-line">
            {edit?.open ? (
              <CashBox
                key={bill.number}
                edit={edit}
                amount={bill.amount}
                got={got}
                money={money}
                unit={unit}
                onEdit={onEdit}
                onStop={onStop}
                onScan={onScan}
                onGo={onGo}
              />
            ) : (
              <div className={row}>
                <span className={word}>{t('desk.cashReceived')}</span>
                <b className="ms-auto text-[22px] font-semibold tabular-nums">{rs(got ?? said)}</b>
                <button
                  type="button"
                  {...keepKeys}
                  aria-keyshortcuts="E"
                  onClick={onStart}
                  className="inline-flex h-9 flex-none cursor-pointer items-center gap-2 rounded-[10px] border border-line bg-surface px-3 font-medium hover:border-muted-foreground"
                >
                  {t('desk.edit')} <Key aria-hidden>E</Key>
                </button>
              </div>
            )}
            <div role="status" data-testid="desk-change" className={row}>
              <span className={cn(word, short && 'text-bad')}>
                {t(short ? 'desk.shortBy' : 'desk.changeToGive')}
              </span>
              <b
                className={cn(
                  'ms-auto tabular-nums',
                  short
                    ? 'font-display text-[38px] leading-none font-bold text-bad'
                    : change === 0
                      ? 'text-[22px] font-medium text-muted-foreground'
                      : 'font-display text-[38px] leading-none font-bold text-ok',
                )}
              >
                {rs(change === null ? bill.amount : Math.abs(change))}
              </b>
            </div>
          </div>
        )}
        {bill.note !== null && (
          <p className="mx-auto -my-2 max-w-[420px] flex-none text-center text-muted-foreground">
            {bill.note}
          </p>
        )}
        <MainButton
          keys="Enter"
          out={bill.kind !== 'in'}
          off={bill.kind === 'in' && short}
          onClick={onGo}
          className="w-full"
        >
          {t(`desk.go.${bill.kind}`)}
        </MainButton>
      </div>
    </div>
  );
}

/** The cash received in its place: Enter receives, Esc puts the salesman's figure back, a scan goes to the scan box. */
function CashBox({
  edit,
  amount,
  got,
  money,
  unit,
  onEdit,
  onStop,
  onScan,
  onGo,
}: {
  edit: CashEdit;
  amount: Money;
  got: Money | null;
  money: MoneyFormat;
  unit: Money;
  onEdit: (edit: CashEdit) => void;
  onStop: () => void;
  onScan: (keep: string | null, keys: string) => void;
  onGo: () => void;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLInputElement>(null);
  const run = useRef<KeyRun | null>(null);
  // It opens with its figure selected, and again after a refusal: the next key starts a new one.
  useEffect(() => {
    box.current?.focus();
    box.current?.select();
  }, [edit.problem]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      return onGo();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      return onStop();
    }
    const press = pressOf(e);
    if (press === null) return;
    const read = readBoxKey(run.current, press, CASH_KEYS);
    if (read.kind === 'type') {
      run.current = read.run;
      return;
    }
    e.preventDefault();
    if (read.kind === 'scan') onScan(read.keep, read.keys);
  };

  return (
    <div>
      <div className={row}>
        <label htmlFor="desk-cash" className={word}>
          {t('desk.cashReceived')}
        </label>
        <div className="ms-auto w-[220px]">
          <MoneyBox
            id="desk-cash"
            ref={box}
            money={money}
            className="h-[46px] text-end text-[22px]"
            aria-invalid={edit.problem || undefined}
            value={edit.text}
            onText={(text) => onEdit({ text, open: true, problem: false })}
            onKeyDown={onKeyDown}
          />
        </div>
      </div>
      <div
        role="group"
        aria-label={t('desk.quickAmounts')}
        className="grid grid-cols-4 gap-2 px-[18px] pb-3.5"
      >
        {[amount, ...quickCash(amount, unit)].map((value, i) => (
          <button
            key={value}
            type="button"
            {...keepKeys}
            onClick={() => onEdit({ text: amountText(value, money), open: false, problem: false })}
            className={cn(
              'h-[42px] min-w-0 cursor-pointer truncate rounded-[10px] border px-1 text-[15px] font-medium tabular-nums hover:border-focus hover:bg-select',
              value === got ? 'border-focus bg-select' : 'border-box bg-surface',
            )}
          >
            {i === 0 ? t('desk.exact') : amountText(value, money)}
          </button>
        ))}
      </div>
    </div>
  );
}
