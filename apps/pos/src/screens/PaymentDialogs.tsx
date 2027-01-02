import {
  checkCredit,
  checkTender,
  money as toMoney,
  negate,
  quickCash,
  sub,
  type CreditView,
  type Money,
  type Tender,
} from '@erp/domain';
import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { initials } from '../counter/TopBar';
import type { PaymentMethodRow } from '../db/checkout';
import { amountText, readAmount } from '../popup/amount-text';
import { boxClass, chipClass, KeyList, LabelRow, MoneyBox, Tile, Tiles } from '../popup/parts';
import { Popup } from '../popup/Popup';
import { check, choosesBank, goTo, usePaying, useReferenceLabel, withBank, type PayProps } from './paying';

// Paying a bill (POS spec §12, §15, POS-06, POS-07, POS-17, D-053; W2-59 part C, D-169): the Cash, method and On account
// pop-ups, and a refund's. Each ends with Cancel (Esc) and Finalize & print (Enter); Esc leaves the bill as it was. What
// is wrong is said on Enter, beside the field it is about. A method that takes several banks asks which one (W2-23, D-131).

/** Cash (`F9`): Enter with the box empty is the exact amount; a quick amount finalizes in one click. */
export function CashDialog({ settings, total, money, onPay, onProblem, onClose }: PayProps) {
  const { t } = useTranslation();
  const m = (minor: number) => formatMoney(minor, money);
  const { busy, pay, action } = usePaying({ onPay, onProblem });
  const id = useId();
  const [text, setText] = useState('');
  /** What was typed can't be taken: said once Enter was pressed on it. */
  const [refused, setRefused] = useState(false);
  const cash = settings.methods.find((x) => x.isCash)?.code ?? 'cash';
  const tender = (cashReceived: Money | null): Tender => ({
    payments: [{ method: cash, amount: total, reference: null }],
    cashReceived,
  });
  const typed = readAmount(text, money.minorUnits);
  const short = typed.kind === 'ok' && typed.value < total ? sub(total, typed.value) : null;
  const change = typed.kind === 'ok' && short === null ? sub(typed.value, total) : toMoney(0);

  const submit = () => {
    if (typed.kind === 'bad' || short !== null) {
      setRefused(true);
      return goTo(id);
    }
    void pay(tender(typed.kind === 'ok' ? typed.value : null));
  };

  return (
    <Popup
      title={t('pay.cashTitle')}
      actionLabel={action}
      busy={busy}
      off={typed.kind === 'bad' || short !== null}
      onClose={onClose}
      onSubmit={submit}
    >
      <Tiles>
        <Tile label={t('pay.toPay')} amount={m(total)} amountTestId="pay-total" />
        <Tile
          live
          testId="pay-change"
          label={t(short === null ? 'pay.change' : 'pay.stillShort')}
          amount={m(short ?? change)}
          tone={short !== null ? (refused ? 'bad' : 'plain') : change > 0 ? 'good' : 'nil'}
        />
      </Tiles>
      <div>
        <LabelRow
          htmlFor={id}
          label={t('pay.cashReceived')}
          note={refused ? { text: t(short === null ? 'pay.badAmount' : 'pay.lessThanTotal') } : null}
        />
        <MoneyBox
          id={id}
          money={money}
          aria-invalid={refused || undefined}
          placeholder={amountText(total, money)}
          value={text}
          onText={(value) => {
            setText(value);
            setRefused(false);
          }}
        />
      </div>
      <div className="grid grid-cols-4 gap-2" role="group" aria-label={t('pay.quickCash')}>
        {[null, ...quickCash(total, toMoney(10 ** money.minorUnits))].map((a) => (
          <button
            key={a ?? 'exact'}
            type="button"
            onClick={() => void pay(tender(a))}
            className="h-[60px] min-w-0 cursor-pointer rounded-xl border border-box bg-surface px-1 leading-tight hover:border-focus hover:bg-select focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field"
          >
            <strong className="block truncate text-base font-semibold tabular-nums">
              {a === null ? t('pay.exact') : m(a)}
            </strong>
            <small className="block truncate text-xs text-muted-foreground">
              {a === null ? t('pay.noChange') : t('pay.changeAmount', { amount: m(sub(a, total)) })}
            </small>
          </button>
        ))}
      </div>
    </Popup>
  );
}

/** What is missing in a pop-up with a bank and a reference. */
type Missing = 'bank' | 'reference';

/** The bank, when the method takes several, and the reference; what is missing is said beside it. */
function BankAndReference({
  method,
  bank,
  reference,
  missing,
  ids,
  onBank,
  onReference,
  onEnter,
}: {
  method: PaymentMethodRow;
  bank: string | null;
  reference: string;
  missing: Missing | null;
  ids: Record<Missing, string>;
  onBank: (id: string) => void;
  onReference: (text: string) => void;
  onEnter: () => void;
}) {
  const { t } = useTranslation();
  const referenceLabel = useReferenceLabel();
  return (
    <>
      {choosesBank(method) && (
        <div>
          <LabelRow
            id={`${ids.bank}-label`}
            label={t('pay.bank')}
            note={missing === 'bank' ? { text: t('tender.bank_required') } : null}
          />
          <KeyList
            id={ids.bank}
            labelledBy={`${ids.bank}-label`}
            options={method.bankOptions}
            value={bank}
            invalid={missing === 'bank'}
            onPick={(id, sure) => {
              onBank(id);
              if (sure) goTo(ids.reference);
            }}
            // On a bank, Enter goes on to the reference first where the method asks for one (none does since D-187).
            onEnter={() =>
              bank !== null && method.requiresReference && reference.trim() === ''
                ? goTo(ids.reference)
                : onEnter()
            }
          />
        </div>
      )}
      <div>
        <LabelRow
          htmlFor={ids.reference}
          label={referenceLabel(method)}
          note={missing === 'reference' ? { text: t('tender.reference_required') } : null}
        />
        <input
          id={ids.reference}
          type="text"
          autoComplete="off"
          spellCheck={false}
          maxLength={40}
          aria-invalid={missing === 'reference' || undefined}
          className={cn(boxClass, 'h-12')}
          value={reference}
          onChange={(e) => onReference(e.target.value)}
        />
      </div>
    </>
  );
}

/** A bank and a reference as they are filled in, and what a tender rule says is missing. */
function useBankAndReference() {
  const uid = useId();
  const ids = { bank: `${uid}-bank`, reference: `${uid}-reference` };
  const [bank, setBank] = useState<string | null>(null);
  const [reference, setReference] = useState('');
  const [missing, setMissing] = useState<Missing | null>(null);
  return {
    bank,
    reference,
    fields: {
      bank,
      reference,
      missing,
      ids,
      onBank: (id: string) => {
        setBank(id);
        setMissing(null);
      },
      onReference: (text: string) => {
        setReference(text);
        setMissing(null);
      },
    },
    clearBank: () => {
      setBank(null);
      setMissing(null);
    },
    /** Shows a problem beside its field; false when none of the two is what it is about. */
    refuse: (problem: string) => {
      const field =
        problem === 'bank_required' ? 'bank' : problem === 'reference_required' ? 'reference' : null;
      setMissing(field);
      if (field !== null) goTo(ids[field]);
      return field !== null;
    },
  };
}

/** A non-cash method (Bank transfer, Raast, JazzCash…): the whole total, and its reference. */
export function MethodDialog({
  method,
  settings,
  total,
  money,
  onPay,
  onProblem,
  onClose,
}: PayProps & { method: PaymentMethodRow }) {
  const { t } = useTranslation();
  const { busy, pay, action } = usePaying({ onPay, onProblem });
  const { bank, reference, fields, refuse } = useBankAndReference();

  const submit = () => {
    const line = { method: method.code, amount: total, reference: reference.trim() || null };
    const tender: Tender = { payments: [withBank(line, bank)], cashReceived: null };
    const problem = check(settings, total, tender);
    if (problem === null) void pay(tender);
    else if (!refuse(problem)) onProblem(t(`tender.${problem}`));
  };

  return (
    <Popup title={method.name} actionLabel={action} busy={busy} onClose={onClose} onSubmit={submit}>
      <Tiles columns={1}>
        <Tile label={t('pay.toPay')} amount={formatMoney(total, money)} amountTestId="pay-total" />
      </Tiles>
      <BankAndReference method={method} {...fields} onEnter={submit} />
    </Popup>
  );
}

/** A part of the credit limit's bar. */
const Part = ({ share, className }: { share: number; className: string }) =>
  share > 0 ? <i className={className} style={{ width: `${share * 100}%` }} /> : null;

/**
 * On account (POS spec §15, PRD W2): the whole bill on the customer's account, what they owe after it, and what is left
 * of their limit. This counter's bills the server hasn't counted yet, and offline today's cap, show only when there is
 * something to say. Over either, the button asks a manager (the screen opens the approval); no cash moves.
 */
export function OnAccountDialog({
  total,
  money,
  customer,
  figures,
  timeZone,
  onPay,
  onProblem,
  onClose,
}: Omit<PayProps, 'settings' | 'money'> & {
  money: MoneyFormat;
  customer: { name: string; details: string };
  figures: CreditView;
  timeZone: string;
}) {
  const { t } = useTranslation();
  const m = (minor: number) => formatMoney(minor, money);
  const { busy, pay, action } = usePaying({ onPay, onProblem });
  const c = checkCredit({ ...figures, amount: total });
  if (!c.allowed) {
    // Their credit was taken away since the button was drawn.
    return (
      <Popup title={t('credit.title')} actionLabel={action} off onClose={onClose} onSubmit={onClose}>
        <p className="m-0">{t('tender.on_account_needs_customer')}</p>
      </Popup>
    );
  }
  const limit = figures.account?.creditLimit ?? null;
  const cap = figures.account?.offlineDailyCap ?? toMoney(0);
  const over = c.overLimitBy > 0;
  // The bar is as long as the limit, or as what they will owe when that is more.
  const length = Math.max(limit ?? 0, c.after, 1);
  const before = Math.min(Math.max(c.after - total, 0), limit ?? 0);
  const within = Math.max(Math.min(c.after, limit ?? 0) - before, 0);
  const asOf =
    figures.balanceAsOf === null
      ? t('credit.notPulled')
      : t('credit.asOf', {
          time: new Intl.DateTimeFormat(money.locale, { timeStyle: 'short', timeZone }).format(
            new Date(figures.balanceAsOf),
          ),
        });
  const line = 'flex items-baseline justify-between gap-3 font-medium';
  const legend = (dot: string, text: ReactNode) => (
    <span>
      <i aria-hidden className={cn('me-[7px] inline-block size-2 rounded-full', dot)} />
      {text}
    </span>
  );

  return (
    <Popup
      title={t('credit.title')}
      actionLabel={busy || c.needs.length === 0 ? action : t('pay.askManager')}
      busy={busy}
      onClose={onClose}
      onSubmit={() =>
        void pay({ payments: [{ method: 'on_account', amount: total, reference: null }], cashReceived: null })
      }
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="grid size-10 flex-none place-items-center rounded-full bg-focus text-[13px] font-semibold text-primary-foreground"
        >
          {initials(customer.name)}
        </span>
        <span className="min-w-0">
          <strong className="block truncate text-[17px] font-semibold" title={customer.name}>
            {customer.name}
          </strong>
          <small className="block truncate text-[12.5px] text-muted-foreground">{customer.details}</small>
        </span>
      </div>
      <Tiles>
        <Tile label={t('credit.thisBill')} amount={m(total)} amountTestId="pay-total" />
        <Tile
          label={t('credit.after')}
          amount={m(c.after)}
          tone={over ? 'bad' : 'plain'}
          testId="credit-after"
        />
      </Tiles>
      <div data-testid="credit-facts" className="flex flex-col gap-2">
        <div className={line}>
          <span>{limit === null ? t('credit.limit') : t('credit.limitOf', { amount: m(limit) })}</span>
          <b
            role="status"
            data-testid="credit-left"
            className={cn(
              'font-semibold',
              limit === null ? 'text-muted-foreground' : over ? 'text-bad' : 'text-ok',
            )}
          >
            {limit === null
              ? t('credit.noLimit')
              : over
                ? t('credit.over', { amount: m(c.overLimitBy) })
                : t('credit.left', { amount: m(sub(limit, c.after)) })}
          </b>
        </div>
        {limit !== null && (
          <div aria-hidden className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-key-strong">
            <Part share={before / length} className="bg-head-ink" />
            <Part share={within / length} className="bg-bar" />
            <Part share={c.overLimitBy / length} className="bg-bad" />
          </div>
        )}
        <div className="flex flex-wrap gap-x-5 text-[13px] text-muted-foreground">
          {legend('bg-head-ink', `${t('credit.balanceNow', { amount: m(figures.balance) })} ${asOf}`)}
          {legend('bg-bar', t('credit.thisBill'))}
        </div>
        {figures.unsynced > 0 && (
          <div className={line} data-testid="credit-unsynced">
            <span>{t('credit.unsynced')}</span>
            <b className="font-semibold tabular-nums">{m(figures.unsynced)}</b>
          </div>
        )}
        {figures.offline && (
          <div className={line} data-testid="credit-cap">
            <span>{t('credit.capToday')}</span>
            <b className={cn('font-semibold tabular-nums', c.overCapBy > 0 && 'text-bad')}>
              {[
                t('credit.capUsed', { used: m(figures.offlineToday), cap: m(cap) }),
                c.overCapBy > 0 ? t('credit.over', { amount: m(c.overCapBy) }) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </b>
          </div>
        )}
      </div>
    </Popup>
  );
}

/**
 * A refund (POS spec §19, PRD W7, D-007, D-053): the whole net back in orange, to the cash desk (a payout in its
 * queue), to the customer's account, or by transfer to a bank or wallet method with its reference (owner answer 1 to
 * W1-13: a manager approves it next). `total` is below 0; an even exchange (POS-17) has nothing to pay either way.
 */
export function RefundDialog({
  to,
  settings,
  total,
  money,
  customerName,
  onPay,
  onProblem,
  onClose,
}: PayProps & { to: 'cash' | 'account' | 'transfer' | 'even'; customerName: string | null }) {
  const { t } = useTranslation();
  const { busy, pay, action } = usePaying({ onPay, onProblem });
  const { bank, reference, fields, refuse, clearBank } = useBankAndReference();
  const transfers = settings.methods.filter((x) => !x.isCash && x.code !== 'on_account');
  const [method, setMethod] = useState(transfers[0]?.code ?? '');
  const chosen = transfers.find((x) => x.code === method);
  const code = to === 'cash' ? 'cash' : to === 'account' ? 'on_account' : method;
  // As high as the method with the most banks: the bar stays where it is, whichever is picked.
  const mostBanks = Math.max(0, ...transfers.filter(choosesBank).map((x) => x.bankOptions.length));
  const height = 72 + (mostBanks === 0 ? 0 : 24 + Math.min(mostBanks * 56 - 8, 272) + 14);
  const { ids } = fields;
  useEffect(() => {
    if (to === 'transfer' && chosen) goTo(choosesBank(chosen) ? ids.bank : ids.reference);
    // When another method is picked; the ids never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method]);

  const submit = () => {
    if (to === 'even') return void pay({ payments: [], cashReceived: null });
    const line = { method: code, amount: total, reference: reference.trim() || null };
    const tender: Tender = {
      payments: [to === 'transfer' ? withBank(line, bank) : line],
      cashReceived: null,
    };
    const problem = checkTender({
      total,
      increment: settings.increment,
      methods: settings.methods,
      tender,
      hasCreditCustomer: false,
      hasReturns: true,
      hasCustomerAccount: customerName !== null,
    });
    if (problem === null) void pay(tender);
    else if (!refuse(problem)) onProblem(t(`tender.${problem}`));
  };

  return (
    <Popup
      title={t(`refund.title.${to}`)}
      actionLabel={to === 'transfer' && !busy ? t('refund.askManager') : action}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
    >
      <Tiles columns={1}>
        <Tile
          {...(to === 'even' ? {} : { tone: 'back' as const })}
          label={t(to === 'even' ? 'pay.toPay' : 'refund.amount')}
          amount={formatMoney(negate(total), money)}
          amountTestId="refund-total"
        />
      </Tiles>
      {to === 'transfer' ? (
        <>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('refund.method')}>
            {transfers.map((x) => (
              <button
                key={x.code}
                type="button"
                role="radio"
                aria-checked={x.code === method}
                onClick={() => {
                  if (x.code !== method) clearBank();
                  setMethod(x.code);
                }}
                className={cn(chipClass, 'flex-auto')}
              >
                {x.name}
              </button>
            ))}
          </div>
          {chosen && (
            <div style={{ height }} className="flex flex-col gap-3.5">
              <BankAndReference key={chosen.code} method={chosen} {...fields} onEnter={submit} />
            </div>
          )}
        </>
      ) : (
        <p className="m-0 text-[15px] text-muted-foreground">
          {t(`refund.help.${to}`, { name: customerName })}
        </p>
      )}
    </Popup>
  );
}
