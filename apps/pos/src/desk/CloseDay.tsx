import { money, negate, sub, VARIANCE_REASONS, type Money, type VarianceReason } from '@erp/domain';
import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { amountText, readAmount } from '../popup/amount-text';
import { ManagerPin, useManagerPin } from '../popup/ManagerPin';
import { boxClass, LabelRow, MoneyBox, PickSelect } from '../popup/parts';
import { Popup } from '../popup/Popup';
import type { ApproverResult } from '../unlock/approve';
import type { StaffUser } from '../unlock/unlock';
import { useFields } from './use-fields';

// The day's end (Alt+X; W2-66 part E, D-174, cash desk spec §10, CSH-07): the drawer is counted without a total to aim
// at (owner answer 2 to W1-11); a short or over drawer says why and who confirms it, with their PIN or later in the back
// office; then what stays in the drawer. The worker checks the rules (`checkClose`).

export interface CloseInput {
  /** Pieces per note or coin, by its value in minor units. */
  counts: Record<string, number>;
  reason: VarianceReason | null;
  note: string | null;
  /** Whose PIN was right; null = later, in the back office. */
  acknowledgerId: string | null;
  leftInDrawer: Money | null;
}

/** The PIN of who confirms a short or over drawer: `checkVarianceApprover` with the person picked. */
export type ConfirmVariance = (
  who: StaffUser,
  pin: string,
) => Promise<{ result: ApproverResult; failures: number }>;

/** A total under a line, in the desk's large figures. */
const Sum = ({ label, children }: { label: string; children: ReactNode }) => (
  <div role="status" className="flex items-center justify-between border-t border-line pt-3">
    <span className="text-base">{label}</span>
    <b className="font-display text-[34px] leading-[1.15] font-bold tabular-nums">{children}</b>
  </div>
);

export function CloseDay({
  denominations,
  expected,
  float,
  held,
  money: fmt,
  approvers,
  onConfirm,
  onCloseSession,
  onClose,
}: {
  denominations: readonly Money[];
  /** What the drawer should hold: shown only once it is counted, and only when it isn't what was counted. */
  expected: Money;
  /** What this session opened with: as much stays, unless the cashier types another figure (owner's answer, D-174). */
  float: Money;
  /** Held bills whose pick list was printed, not billed (W2-71): parts may be off the shelf. Said, and it stops nothing. */
  held: { count: number; total: Money } | null;
  money: MoneyFormat;
  /** Who may confirm this session's variance (`varianceApprovers`, W2-22): only they are offered. */
  approvers: () => Promise<StaffUser[]>;
  onConfirm: ConfirmVariance;
  /** Writes the close: null, or the i18n key of what is wrong. */
  onCloseSession: (input: CloseInput) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const m = (minor: number) => formatMoney(minor, fmt);
  const fields = useFields<'reason' | 'note' | 'stays' | `n-${number}`>(['reason', 'note', 'stays']);
  const [step, setStep] = useState<'count' | 'why' | 'close'>('count');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<VarianceReason | ''>('');
  const [note, setNote] = useState('');
  const [later, setLater] = useState(false);
  /** A PIN was tried: when its owner is locked by it, the names get the keys again. */
  const [tried, setTried] = useState(false);
  const [confirmedBy, setConfirmedBy] = useState<StaffUser | null>(null);
  const [stays, setStays] = useState('');
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const manager = useManagerPin(approvers, tried && !later);
  // Somebody was picked after *Later*: they confirm it.
  if (later && manager.who !== null) setLater(false);
  // Nobody here may confirm it: it waits for the back office (W2-22).
  const nobody = manager.people?.length === 0;
  const isLater = manager.who === null && (later || nobody);

  const pieces = Object.fromEntries(
    Object.entries(counts).flatMap(([d, n]) => (n === '' ? [] : [[d, Number(n)] as const])),
  );
  const counted = money(Object.entries(pieces).reduce((s, [d, n]) => s + Number(d) * n, 0));
  const variance = sub(counted, expected);
  const by = m(variance < 0 ? negate(variance) : variance);
  const noteMissing = reason === 'other' && note.trim() === '';
  const kept = readAmount(stays, fmt.minorUnits);
  const left = kept.kind === 'ok' && kept.value <= counted ? kept.value : null;

  const toClose = (who: StaffUser | null) => {
    setConfirmedBy(who);
    setStays(amountText(Math.min(float, counted), fmt));
    setStep('close');
  };
  /** Back to the notes and coins with their numbers. Whoever confirmed that count hasn't confirmed the next one. */
  const countAgain = () => {
    fields.clear();
    setRefused(null);
    setConfirmedBy(null);
    manager.clear();
    setStep('count');
  };

  const onCountKey = (e: KeyboardEvent, i: number) => {
    const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' || e.key === 'Enter' ? i + 1 : null;
    if (to === null) return;
    // On the last box Enter is the pop-up's own.
    if (e.key === 'Enter' && to === denominations.length) return;
    e.preventDefault();
    if (denominations[to] !== undefined) fields.go(`n-${denominations[to]}`);
  };

  const confirm = async () => {
    if (busy) return;
    if (reason === '') return void fields.say('reason', t('close.reason_required'));
    if (noteMissing) return void fields.say('note', t('close.note_required'));
    if (isLater) return toClose(null);
    const { who } = manager;
    if (manager.toMissing() || who === null) return;
    setBusy(true);
    const r = await onConfirm(who, manager.pin);
    setBusy(false);
    setTried(true);
    if (manager.answer(r)) toClose(who);
  };

  const close = async () => {
    if (busy) return;
    if (left === null) return void fields.say('stays', t('close.left_invalid'));
    setRefused(null);
    setBusy(true);
    const exact = variance === 0;
    const problem = await onCloseSession({
      counts: pieces,
      reason: exact || reason === '' ? null : reason,
      note: exact || note.trim() === '' ? null : note.trim(),
      acknowledgerId: exact ? null : (confirmedBy?.id ?? null),
      leftInDrawer: left,
    });
    setBusy(false);
    if (problem !== null) setRefused(t(problem));
  };

  if (step === 'count')
    return (
      <Popup
        key="count"
        title={t('desk.count.title')}
        width={400}
        actionLabel={t('desk.count.next')}
        onClose={onClose}
        onSubmit={() => (variance === 0 ? toClose(null) : setStep('why'))}
      >
        <div className="grid gap-1">
          {denominations.map((d, i) => (
            <div
              key={d}
              className="grid h-9 grid-cols-[80px_92px_minmax(0,1fr)] items-center gap-3 tabular-nums"
            >
              <label htmlFor={fields.id(`n-${d}`)} className="text-end">
                <b className="text-[17px] font-semibold">{amountText(d, fmt)}</b>{' '}
                <span className="ms-1.5 text-muted-foreground">×</span>
              </label>
              <input
                id={fields.id(`n-${d}`)}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                placeholder="0"
                className={cn(boxClass, 'h-9 rounded-[10px] text-center text-[17px] font-semibold')}
                value={counts[String(d)] ?? ''}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, '');
                  setCounts((c) => ({ ...c, [String(d)]: digits }));
                }}
                onKeyDown={(e) => onCountKey(e, i)}
              />
              <span className="text-end text-sm text-muted-foreground">
                {counts[String(d)] ? m(d * Number(counts[String(d)])) : ''}
              </span>
            </div>
          ))}
        </div>
        <Sum label={t('desk.count.counted')}>{m(counted)}</Sum>
      </Popup>
    );

  if (step === 'why')
    return (
      <Popup
        key="why"
        title={
          <span className={variance < 0 ? 'text-bad' : 'text-back'}>
            {t(variance < 0 ? 'desk.count.short' : 'desk.count.over', { amount: by })}
          </span>
        }
        description={t('desk.count.shouldBe', { counted: m(counted), expected: m(expected) })}
        width={560}
        cancelLabel={t('desk.count.again')}
        actionLabel={t('desk.count.next')}
        off={reason === '' || noteMissing || !(isLater || manager.ready)}
        busy={busy}
        onClose={countAgain}
        onSubmit={() => void confirm()}
      >
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <LabelRow
              htmlFor={fields.id('reason')}
              label={t('desk.count.reasonLabel')}
              note={fields.noteOf('reason')}
            />
            <PickSelect
              id={fields.id('reason')}
              data-autofocus=""
              aria-invalid={fields.noteOf('reason') !== null || undefined}
              placeholder={t('desk.choose')}
              options={VARIANCE_REASONS.map((r) => ({ id: r, name: t(`desk.count.reason.${r}`) }))}
              value={reason}
              onPick={(id, sure) => {
                setReason(id as VarianceReason | '');
                fields.clear();
                if (sure && id === 'other') fields.go('note');
              }}
              onEnter={() => void confirm()}
            />
          </div>
          <div className="min-w-0">
            <LabelRow
              htmlFor={fields.id('note')}
              label={t(reason === 'other' ? 'desk.note' : 'desk.noteOptional')}
              note={fields.noteOf('note')}
            />
            <input
              id={fields.id('note')}
              type="text"
              autoComplete="off"
              maxLength={200}
              aria-invalid={fields.noteOf('note') !== null || undefined}
              className={cn(boxClass, 'h-[52px]')}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                fields.clear();
              }}
            />
          </div>
        </div>
        <ManagerPin
          state={manager}
          label={t('desk.count.who')}
          nobody={t('desk.count.nobody')}
          extra={{
            text: t('desk.count.later'),
            help: t('desk.count.laterHelp'),
            on: isLater,
            pick: () => {
              setLater(true);
              manager.clear();
              // Nothing more to type: Enter goes on.
              document.querySelector<HTMLElement>('[role="dialog"] button[type="submit"]')?.focus();
            },
          }}
        />
      </Popup>
    );

  return (
    <Popup
      key="close"
      title={t('desk.count.closeTitle')}
      description={[
        t(`desk.count.${variance === 0 ? 'saidExact' : variance < 0 ? 'saidShort' : 'saidOver'}`, {
          counted: m(counted),
          amount: by,
        }),
        variance !== 0 &&
          (confirmedBy === null
            ? t('desk.count.toConfirm')
            : t('desk.count.confirmedBy', { name: confirmedBy.fullName })),
      ]
        .filter(Boolean)
        .join(' · ')}
      cancelLabel={t('desk.count.again')}
      actionLabel={t('desk.count.action')}
      off={left === null}
      busy={busy}
      summary={
        refused && (
          <span role="alert" title={refused} className="line-clamp-2 text-[13px] font-medium text-bad">
            {refused}
          </span>
        )
      }
      onClose={countAgain}
      onSubmit={() => void close()}
    >
      {held && (
        <p role="note" className="m-0 rounded-[10px] bg-warn-soft px-3.5 py-2 font-medium text-warn-ink">
          {t('desk.count.held', { count: held.count, amount: m(held.total) })}
        </p>
      )}
      <div>
        <LabelRow htmlFor={fields.id('stays')} label={t('desk.count.left')} note={fields.noteOf('stays')} />
        <MoneyBox
          id={fields.id('stays')}
          money={fmt}
          placeholder="0"
          aria-invalid={fields.noteOf('stays') !== null || undefined}
          value={stays}
          onText={(value) => {
            setStays(value);
            fields.clear();
            setRefused(null);
          }}
        />
      </div>
      <Sum label={t('desk.count.toSafe')}>{left === null ? '—' : m(sub(counted, left))}</Sum>
    </Popup>
  );
}
