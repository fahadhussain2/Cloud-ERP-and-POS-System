import { isMoneyOut, negate, type CashOutKind, type FitterToPay, type Money } from '@erp/domain';
import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import type { DeskLookups } from '../db/desk';
import { amountText as textOf, readAmount } from '../popup/amount-text';
import { boxClass, LabelRow, MoneyBox, PickSelect } from '../popup/parts';
import { Popup } from '../popup/Popup';
import { fitterGroups, groupOf, mostOf } from './fitter-list';
import { useFields } from './use-fields';

// Cash out (Alt+M; W2-66 part D, W2-68, D-174, D-176, cash desk spec §9, CSH-06): what for and to whom in two
// drop-downs, how much, and the note. The Fitters tab opens it for a fitter, filled in; one who owes the shop pays back
// (W2-50). The worker checks the rules (`checkCashMovement`); what it answers shows beside its field.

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
const CHOICES: readonly Choice[] = [
  'expense',
  'supplier_payment',
  'fitter_payment',
  'bank_deposit',
  'to_safe',
  'from_safe',
];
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

export function CashOut({
  categories,
  suppliers,
  banks,
  fitters,
  startFitterId,
  expected,
  money: fmt,
  onRecord,
  onClose,
}: {
  categories: DeskLookups['categories'];
  suppliers: DeskLookups['suppliers'];
  banks: DeskLookups['banks'];
  /** As the desk knows them now: a pull while the pop-up is open changes what can be paid. */
  fitters: readonly FitterToPay[];
  /** Opened for this fitter (W2-68): everything is filled in, and the amount has the keys. */
  startFitterId?: string | undefined;
  /** What the drawer should hold now. */
  expected: Money;
  money: MoneyFormat;
  /** Writes it: null, or the i18n key of what is wrong; `cashOut.over_drawer` asks for a second Enter. */
  onRecord: (input: CashOutInput) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const m = (minor: number) => formatMoney(minor, fmt);
  const fields = useFields<Field>(ORDER);
  const people = fitterGroups(fitters).flatMap((g) => g.fitters);
  const payable = people.filter((f) => mostOf(f) > 0);
  const [start] = useState(() => payable.find((f) => f.partyId === startFitterId));
  const [choice, setChoice] = useState<Choice>(startFitterId === undefined ? 'expense' : 'fitter_payment');
  const [target, setTarget] = useState(start?.partyId ?? '');
  const [text, setText] = useState(start === undefined ? '' : textOf(mostOf(start), fmt));
  const [note, setNote] = useState('');
  const [anyway, setAnyway] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fitter = choice === 'fitter_payment' ? (payable.find((f) => f.partyId === target) ?? null) : null;
  const kind: CashOutKind = fitter !== null && fitter.owed < 0 ? 'fitter_payback' : choice;

  const typed = readAmount(text, fmt.minorUnits);
  const amount = typed.kind === 'ok' && typed.value > 0 ? typed.value : null;
  const tooMuch = fitter !== null && amount !== null && amount > mostOf(fitter);
  const overDrawer = isMoneyOut(kind) && amount !== null && amount > expected;
  const hasTarget = isSafe(choice) || (choice === 'fitter_payment' ? fitter !== null : target !== '');
  const noteMissing = needsNote(choice) && note.trim() === '';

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
  const pickTarget = (id: string) => {
    setTarget(id);
    if (choice === 'fitter_payment') {
      const f = payable.find((x) => x.partyId === id);
      setText(f === undefined ? '' : textOf(mostOf(f), fmt));
    }
    changed();
  };
  /** The Enter that opened this pop-up, or paid, is still down: it pays nothing more until it is let go. */
  const onHeld = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || !e.repeat) return;
    e.preventDefault();
    e.stopPropagation();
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

  /** Beside each fitter, what matters: what they can be paid, what they owe, or why neither. */
  const fitterWords = (f: FitterToPay) => {
    const words = {
      toPay: () => m(f.payableNow),
      owes: () => t('desk.cashOut.owes', { amount: m(negate(f.owed)) }),
      waiting: () => t('desk.cashOut.notPaidYet'),
      nothing: () => t('desk.cashOut.nothingToPay'),
    }[groupOf(f)];
    return `${f.name} · ${words()}`;
  };
  const options: { id: string; name: string; off?: boolean }[] = {
    expense: () => categories.map((c) => ({ id: c.id, name: c.name })),
    supplier_payment: () => suppliers.map((s) => ({ id: s.partyId, name: `${s.name} (${s.code})` })),
    fitter_payment: () => people.map((f) => ({ id: f.partyId, name: fitterWords(f), off: mostOf(f) === 0 })),
    bank_deposit: () => banks.map((b) => ({ id: b.id, name: b.name })),
    to_safe: () => [],
    from_safe: () => [],
  }[choice]();
  const supplier = choice === 'supplier_payment' ? suppliers.find((s) => s.partyId === target) : undefined;
  const supplierWords =
    supplier === undefined
      ? null
      : supplier.balance > 0
        ? t('desk.cashOut.owed', { amount: m(supplier.balance) })
        : supplier.balance < 0
          ? t('desk.collect.ahead', { amount: m(negate(supplier.balance)) })
          : t('desk.cashOut.owedNothing');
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
      {/* Two rows of two, whatever is chosen: a pop-up never changes its size. */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-4 [&>*]:min-w-0" onKeyDownCapture={onHeld}>
        <div>
          <LabelRow htmlFor={fields.id('kind')} label={t('desk.cashOut.kindLabel')} />
          <PickSelect
            id={fields.id('kind')}
            options={CHOICES.map((k) => ({ id: k, name: t(`desk.cashOut.kind.${k}`) }))}
            value={choice}
            onPick={(id, sure) => {
              const next = id as Choice;
              choose(next);
              if (sure) fields.goAfterRender(isSafe(next) ? 'amount' : 'target');
            }}
            onEnter={() => void submit()}
          />
        </div>
        {isSafe(choice) ? (
          <span />
        ) : (
          <div>
            <LabelRow
              htmlFor={fields.id('target')}
              label={t(`desk.cashOut.target.${choice}`)}
              note={
                fields.noteOf('target') ??
                (supplierWords === null ? null : { text: supplierWords, tone: 'plain' })
              }
            />
            <PickSelect
              key={choice}
              id={fields.id('target')}
              aria-invalid={fields.noteOf('target') !== null || undefined}
              placeholder={
                choice === 'fitter_payment' && people.length === 0 ? t('desk.fitters.none') : t('desk.choose')
              }
              options={options}
              value={choice === 'fitter_payment' ? (fitter?.partyId ?? '') : target}
              onPick={(id, sure) => {
                pickTarget(id);
                if (sure && id !== '') fields.go('amount');
              }}
              onEnter={() => void submit()}
            />
          </div>
        )}
        <div>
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
            {...(start === undefined ? {} : { 'data-autofocus': '' })}
            money={fmt}
            placeholder="0"
            className="h-[52px] text-[22px] placeholder:text-faint dark:placeholder:text-off-ink"
            aria-invalid={tooMuch || fields.noteOf('amount') !== null || undefined}
            value={text}
            onText={(value) => {
              setText(value);
              changed();
            }}
          />
        </div>
        <div>
          <LabelRow
            htmlFor={fields.id('note')}
            label={t(needsNote(choice) ? 'desk.note' : 'desk.noteOptional')}
            note={fields.noteOf('note')}
          />
          <input
            id={fields.id('note')}
            type="text"
            autoComplete="off"
            maxLength={200}
            aria-invalid={fields.noteOf('note') !== null || undefined}
            placeholder={needsNote(choice) ? t('desk.noteHint') : undefined}
            className={cn(boxClass, 'h-[52px]')}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              fields.clear();
              setRefused(null);
            }}
          />
        </div>
      </div>
    </Popup>
  );
}
