import { isMoneyOut, negate, type CashOutKind, type FitterToPay, type Money } from '@erp/domain';
import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import {
  Landmark,
  ReceiptText,
  SquareArrowRightExit,
  Truck,
  Vault,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { Key } from '../counter/Key';
import type { DeskLookups } from '../db/desk';
import { amountText as textOf, readAmount } from '../popup/amount-text';
import { boxClass, choiceClass, LabelRow, MoneyBox, PickSelect } from '../popup/parts';
import { Popup } from '../popup/Popup';
import { useFields } from './use-fields';

// Cash out (Alt+M; W2-66 part D, D-174, cash desk spec §9, CSH-06): what for, to whom, how much and the note, on one
// screen. The fitters are a list in it (W2-39): what each can be paid now, and who owes the shop (W2-50) pays back. The
// worker checks the rules (`checkCashMovement`); what it answers shows beside its field.

export interface CashOutInput {
  kind: CashOutKind;
  amount: Money;
  expenseCategoryId: string | null;
  supplierId: string | null;
  /** A fitter payment's fitter (W2-39 part C), or who pays back (W2-50). */
  fitterId: string | null;
  bankAccountId: string | null;
  note: string | null;
  /** Enter a second time: more than the drawer should hold. */
  overDrawerConfirmed: boolean;
}

/** The six choices; a fitter who owes the shop turns a payment into a pay back. */
type Choice = Exclude<CashOutKind, 'fitter_payback'>;
const CHOICES: readonly { kind: Choice; icon: LucideIcon }[] = [
  { kind: 'expense', icon: ReceiptText },
  { kind: 'supplier_payment', icon: Truck },
  { kind: 'fitter_payment', icon: Wrench },
  { kind: 'bank_deposit', icon: Landmark },
  { kind: 'to_safe', icon: Vault },
  { kind: 'from_safe', icon: SquareArrowRightExit },
];
const COLUMNS = 3;
const needsNote = (kind: Choice) =>
  kind === 'expense' || kind === 'supplier_payment' || kind === 'bank_deposit';
const isSafe = (kind: Choice) => kind === 'to_safe' || kind === 'from_safe';

const ORDER = ['kind', 'target', 'amount', 'note'] as const;
type Field = (typeof ORDER)[number];

/** The field a refusal is about; any other shows beside the main button. */
const FIELD_OF: Record<string, Field> = {
  'cashOut.missing_target': 'target',
  'cashOut.amount_not_positive': 'amount',
  'cashOut.amount_not_rounded': 'amount',
  'cashOut.over_payable': 'amount',
  'cashOut.over_owed': 'amount',
  'cashOut.note_required': 'note',
  'cashOut.note_too_long': 'note',
};

/** What a fitter's row moves: what they can be paid now, or what they owe the shop. */
const mostOf = (f: FitterToPay): Money => (f.owed < 0 ? negate(f.owed) : f.payableNow);
/** Who can be paid now first, then who owes the shop, then who only waits for a bill's cash. */
const rank = (f: FitterToPay) => (f.payableNow > 0 ? 0 : f.owed < 0 ? 1 : 2);

export function CashOut({
  categories,
  suppliers,
  banks,
  fitters,
  expected,
  money: fmt,
  time,
  onRecord,
  onClose,
}: {
  categories: DeskLookups['categories'];
  suppliers: DeskLookups['suppliers'];
  banks: DeskLookups['banks'];
  /** As the desk knows them now: a pull while the pop-up is open changes what can be paid. */
  fitters: readonly FitterToPay[];
  /** What the drawer should hold now. */
  expected: Money;
  money: MoneyFormat;
  time: (iso: string) => string;
  /** Writes it: null, or the i18n key of what is wrong; `cashOut.over_drawer` asks for a second Enter. */
  onRecord: (input: CashOutInput) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const m = (minor: number) => formatMoney(minor, fmt);
  const fields = useFields<Field>(ORDER);
  const list = useRef<HTMLDivElement>(null);
  const [choice, setChoice] = useState<Choice>('expense');
  const [target, setTarget] = useState('');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [anyway, setAnyway] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const people = [...fitters].sort((a, b) => rank(a) - rank(b));
  const payable = people.filter((f) => mostOf(f) > 0);
  const toPay = people.filter((f) => f.payableNow > 0).length;
  const fitter = choice === 'fitter_payment' ? (payable.find((f) => f.partyId === target) ?? null) : null;
  const kind: CashOutKind = fitter !== null && fitter.owed < 0 ? 'fitter_payback' : choice;

  const typed = readAmount(text, fmt.minorUnits);
  const amount = typed.kind === 'ok' && typed.value > 0 ? typed.value : null;
  const tooMuch = fitter !== null && amount !== null && amount > mostOf(fitter);
  const overDrawer = isMoneyOut(kind) && amount !== null && amount > expected;
  const hasTarget = isSafe(choice) || (choice === 'fitter_payment' ? fitter !== null : target !== '');
  const noteMissing = needsNote(choice) && note.trim() === '';

  useEffect(() => {
    list.current?.querySelector('[aria-checked="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [target]);

  const changed = () => {
    fields.clear();
    setRefused(null);
    setAnyway(false);
  };
  const choose = (next: Choice) => {
    if (next === choice) return;
    // A fitter's amount is theirs alone.
    if (next === 'fitter_payment' || choice === 'fitter_payment') setText('');
    setChoice(next);
    setTarget('');
    changed();
  };
  /** Chosen for sure, by its number or a click: on to what it needs. */
  const take = (next: Choice) => {
    choose(next);
    fields.goAfterRender(isSafe(next) ? 'amount' : 'target');
  };
  const pickFitter = (f: FitterToPay) => {
    setTarget(f.partyId);
    setText(textOf(mostOf(f), fmt));
    changed();
  };

  const onKindKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const at = CHOICES.findIndex((c) => c.kind === choice);
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[e.key];
    const byNumber = /^[1-6]$/.test(e.key) ? CHOICES[Number(e.key) - 1] : undefined;
    if (e.key === 'Enter') void submit();
    else if (byNumber) take(byNumber.kind);
    else if (by !== undefined) choose(CHOICES[at + by]?.kind ?? choice);
    else return;
    e.preventDefault();
  };
  const onFitterKey = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (e.key === 'Enter') void submit();
    else if (by === 0) return;
    else {
      const at = payable.findIndex((f) => f.partyId === target);
      const next = payable[at === -1 ? 0 : Math.min(payable.length - 1, Math.max(0, at + by))];
      if (next) pickFitter(next);
    }
    e.preventDefault();
  };

  const mostWords = (f: FitterToPay) =>
    t(f.owed < 0 ? 'cashOut.over_owed' : 'cashOut.over_payable', { name: f.name, amount: m(mostOf(f)) });

  const submit = async () => {
    if (busy) return;
    const here = fields.at();
    if (!hasTarget) return fields.goOn('target', t('cashOut.missing_target'));
    if (here === 'kind' || here === 'target') return fields.go('amount');
    if (amount === null)
      return fields.goOn(
        'amount',
        t(typed.kind === 'empty' ? 'cashOut.amount_not_positive' : 'cashOut.amount_not_rounded'),
      );
    if (tooMuch) return fields.go('amount');
    if (noteMissing) return fields.goOn('note', t('cashOut.note_required'));
    fields.clear();
    setRefused(null);
    setBusy(true);
    const problem = await onRecord({
      kind,
      amount,
      expenseCategoryId: choice === 'expense' ? target : null,
      supplierId: choice === 'supplier_payment' ? target : null,
      fitterId: fitter?.partyId ?? null,
      bankAccountId: choice === 'bank_deposit' ? target : null,
      note: note.trim() === '' ? null : note.trim(),
      overDrawerConfirmed: anyway,
    });
    setBusy(false);
    if (problem === null) return;
    if (problem === 'cashOut.over_drawer') return setAnyway(true);
    const words =
      fitter !== null && (problem === 'cashOut.over_payable' || problem === 'cashOut.over_owed')
        ? mostWords(fitter)
        : t(problem);
    const field = FIELD_OF[problem];
    if (field === undefined || !fields.say(field, words)) setRefused(words);
  };

  const options = (
    choice === 'expense'
      ? categories.map((c) => ({ id: c.id, name: c.name }))
      : choice === 'supplier_payment'
        ? suppliers.map((s) => ({ id: s.partyId, name: `${s.name} (${s.code})` }))
        : banks.map((b) => ({ id: b.id, name: b.name }))
  ) satisfies { id: string; name: string }[];
  const supplier = choice === 'supplier_payment' ? suppliers.find((s) => s.partyId === target) : undefined;
  const action =
    choice === 'to_safe'
      ? anyway
        ? 'moveAnyway'
        : 'move'
      : choice === 'from_safe'
        ? 'take'
        : kind === 'fitter_payback'
          ? 'takeBack'
          : anyway
            ? 'actionAnyway'
            : 'action';

  const amountField = (
    <div className="min-w-0">
      <LabelRow
        htmlFor={fields.id('amount')}
        label={t('desk.cashOut.amount')}
        note={
          fields.noteOf('amount') ??
          (tooMuch
            ? { text: mostWords(fitter) }
            : overDrawer || anyway
              ? { text: t('cashOut.over_drawer', { amount: m(expected) }), tone: 'warn' }
              : null)
        }
      />
      <MoneyBox
        id={fields.id('amount')}
        money={fmt}
        placeholder="0"
        className="h-[52px] text-[22px] placeholder:text-faint"
        aria-invalid={tooMuch || fields.noteOf('amount') !== null || undefined}
        value={text}
        onText={(value) => {
          setText(value);
          changed();
        }}
      />
    </div>
  );
  const noteField = (
    <div className="min-w-0">
      <LabelRow
        htmlFor={fields.id('note')}
        label={t(needsNote(choice) ? 'desk.cashOut.note' : 'desk.cashOut.noteOptional')}
        note={fields.noteOf('note')}
      />
      <input
        id={fields.id('note')}
        type="text"
        autoComplete="off"
        maxLength={200}
        aria-invalid={fields.noteOf('note') !== null || undefined}
        placeholder={needsNote(choice) ? t('desk.cashOut.noteHint') : undefined}
        className={cn(boxClass, 'h-[52px]')}
        value={note}
        onChange={(e) => {
          setNote(e.target.value);
          fields.clear();
          setRefused(null);
        }}
      />
    </div>
  );

  return (
    <Popup
      title={t('desk.cashOut.title')}
      width={680}
      actionLabel={t(`desk.cashOut.${action}`)}
      off={!hasTarget || amount === null || tooMuch || noteMissing}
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
      <div
        id={fields.id('kind')}
        role="radiogroup"
        aria-label={t('desk.cashOut.kindLabel')}
        tabIndex={0}
        onKeyDown={onKindKey}
        className="group grid grid-cols-3 gap-2 outline-none"
      >
        {CHOICES.map(({ kind: k, icon: Icon }, i) => (
          <button
            key={k}
            type="button"
            role="radio"
            tabIndex={-1}
            aria-checked={k === choice}
            onClick={() => take(k)}
            className={cn(choiceClass, 'h-14 min-w-0 gap-2 ps-3 pe-2.5')}
          >
            <Icon aria-hidden className="size-5 flex-none text-muted-foreground" />
            <span className="min-w-0 truncate">{t(`desk.cashOut.kind.${k}`)}</span>
            {k === 'fitter_payment' && toPay > 0 && (
              <i
                role="img"
                aria-label={t('desk.fittersToPay', { count: toPay })}
                title={t('desk.fittersToPay', { count: toPay })}
                className="size-[9px] flex-none rounded-full bg-[#e0a100]"
              />
            )}
            <Key aria-hidden className="ms-auto">
              {i + 1}
            </Key>
          </button>
        ))}
      </div>
      {/* As high as the fitters' list needs, whatever is chosen: a pop-up never changes its size. */}
      <div className="flex h-[300px] flex-col gap-4">
        {choice === 'fitter_payment' ? (
          <>
            {people.length === 0 ? (
              <p className="m-0 rounded-xl bg-bg px-4 py-3.5 text-muted-foreground">
                {t('desk.cashOut.nobody')}
              </p>
            ) : (
              <div
                ref={list}
                id={fields.id('target')}
                role="radiogroup"
                aria-label={t('desk.cashOut.target.fitter_payment')}
                tabIndex={0}
                onKeyDown={onFitterKey}
                className={cn(
                  'min-h-0 flex-initial overflow-y-auto rounded-xl border border-box outline-none focus-visible:border-field focus-visible:shadow-ring',
                  fields.noteOf('target') !== null && 'border-bad',
                )}
              >
                <div
                  aria-hidden
                  className="sticky top-0 flex justify-between gap-3 bg-bg px-4 pt-2 pb-1.5 text-[11.5px] font-semibold tracking-[0.06em] text-muted-foreground uppercase"
                >
                  <span>{t('desk.cashOut.target.fitter_payment')}</span>
                  <span className={cn(fields.noteOf('target') && 'text-bad normal-case')}>
                    {fields.noteOf('target')?.text ?? t('desk.cashOut.toPay')}
                  </span>
                </div>
                {people.map((f) => {
                  const off = mostOf(f) === 0;
                  return (
                    <button
                      key={f.partyId}
                      type="button"
                      role="radio"
                      tabIndex={-1}
                      disabled={off}
                      aria-checked={f.partyId === target}
                      onClick={() => {
                        pickFitter(f);
                        fields.goAfterRender('amount');
                      }}
                      className={cn(
                        'grid min-h-[52px] w-full grid-cols-[170px_minmax(0,1fr)_auto] items-center gap-3 border-t border-line px-4 py-1.5 text-start text-[15px] aria-checked:bg-select',
                        off ? 'text-muted-foreground' : 'cursor-pointer not-aria-checked:hover:bg-bg',
                      )}
                    >
                      <span className="flex min-w-0 items-baseline gap-2">
                        <b className={cn('truncate', off ? 'font-medium' : 'font-semibold')} title={f.name}>
                          {f.name}
                        </b>
                        {f.jobs > 0 && (
                          <small className="flex-none text-sm text-muted-foreground">
                            {t('desk.cashOut.jobs', { count: f.jobs })}
                          </small>
                        )}
                      </span>
                      <span className="grid gap-px text-sm text-muted-foreground tabular-nums">
                        {f.owed < 0 && (
                          <span className="text-ink">
                            {t('desk.cashOut.owesShop', { amount: m(negate(f.owed)) })}
                          </span>
                        )}
                        {f.waiting > 0 && (
                          <span>
                            {t(f.payableNow > 0 ? 'desk.cashOut.waitingMore' : 'desk.cashOut.waiting', {
                              amount: m(f.waiting),
                            })}
                          </span>
                        )}
                        {f.lastPaidAt !== null && f.paidToday > 0 && (
                          <span>
                            {t('desk.cashOut.paid', { amount: m(f.paidToday), time: time(f.lastPaidAt) })}
                          </span>
                        )}
                      </span>
                      {f.owed >= 0 && (
                        <b className={cn('text-[17px] tabular-nums', off ? 'font-medium' : 'font-semibold')}>
                          {m(f.payableNow)}
                        </b>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="grid flex-none grid-cols-2 gap-3">
              {amountField}
              {noteField}
            </div>
          </>
        ) : (
          <>
            <div className={cn('grid gap-3', !isSafe(choice) && 'grid-cols-2')}>
              {!isSafe(choice) && (
                <div className="min-w-0">
                  <LabelRow
                    htmlFor={fields.id('target')}
                    label={t(`desk.cashOut.target.${choice}`)}
                    note={fields.noteOf('target')}
                  />
                  <PickSelect
                    key={choice}
                    id={fields.id('target')}
                    aria-invalid={fields.noteOf('target') !== null || undefined}
                    placeholder={t('desk.choose')}
                    options={options}
                    value={target}
                    onPick={(id, sure) => {
                      setTarget(id);
                      changed();
                      if (sure && id !== '') fields.go('amount');
                    }}
                    onEnter={() => void submit()}
                  />
                  {supplier && (
                    <p className="m-0 mt-1.5 truncate text-[13px] leading-[19px] text-muted-foreground tabular-nums">
                      {supplier.balance > 0
                        ? t('desk.cashOut.owed', { amount: m(supplier.balance) })
                        : supplier.balance < 0
                          ? t('desk.collect.ahead', { amount: m(negate(supplier.balance)) })
                          : t('desk.cashOut.owedNothing')}
                    </p>
                  )}
                </div>
              )}
              {amountField}
            </div>
            {noteField}
          </>
        )}
      </div>
    </Popup>
  );
}
