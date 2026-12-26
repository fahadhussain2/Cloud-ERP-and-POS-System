import {
  money,
  negate,
  parseWholeAmount,
  PIN_MAX_FAILURES,
  sub,
  VARIANCE_REASONS,
  type Money,
  type VarianceReason,
} from '@erp/domain';
import {
  Alert,
  AlertDescription,
  formatMoney,
  Input,
  LABEL_CLASS,
  plainAmount,
  TextField,
  type MoneyFormat,
} from '@erp/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { ApproverResult } from '../unlock/approve';
import type { StaffUser } from '../unlock/unlock';
import { Popup } from '../popup/Popup';
import { Facts } from './BillDialogs';
import { ApproverPicker, useApprovers } from './ApproverPicker';

// The drawer close by denomination (W1-11, cash desk spec §10, CSH-07, Alt+X): a blind count, then the variance with its
// reason, the manager's PIN or Acknowledge later, and what stays in the drawer (owner answers 1–3). The worker checks
// every rule (packages/domain) and answers with the problem's i18n key; the dialog stays open on a refusal.

/** What a dialog's action answers: null when written, else the i18n key of what is wrong. */
type Outcome = Promise<string | null>;

const RADIO = 'flex cursor-pointer items-center gap-2';

export interface CloseInputUi {
  counts: Record<string, number>;
  reason: VarianceReason | null;
  note: string | null;
  acknowledgerId: string | null;
  leftInDrawer: Money | null;
}

/** The manager's PIN for a variance: `checkVarianceApprover` with the person picked. */
export type AcknowledgeAttempt = (
  approver: StaffUser,
  pin: string,
) => Promise<{ result: ApproverResult; failures: number }>;

export function CountDialog({
  denominations,
  expected,
  money: fmt,
  approvers: findApprovers,
  onAcknowledge,
  onCloseSession,
  onClose,
}: {
  denominations: readonly Money[];
  /** What the drawer should hold: shown only after the count (owner answer 2). */
  expected: Money;
  money: MoneyFormat;
  /** Who may acknowledge this session's variance (`varianceApprovers`, W2-22): only they are offered. */
  approvers: () => Promise<StaffUser[]>;
  onAcknowledge: AcknowledgeAttempt;
  onCloseSession: (input: CloseInputUi) => Outcome;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const m = (minor: number) => formatMoney(minor, fmt);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [counted, setCounted] = useState<Money | null>(null);
  const [reason, setReason] = useState<VarianceReason | null>(null);
  const [note, setNote] = useState('');
  const [approver, setApprover] = useState<StaffUser | null>(null);
  const [pin, setPin] = useState('');
  const [acknowledged, setAcknowledged] = useState<string | null>(null);
  const approvers = useApprovers(findApprovers);
  // Nobody here may acknowledge: it waits for the back office, so Acknowledge later is ticked (W2-22).
  const nobody = approvers?.length === 0;
  const [laterTicked, setLater] = useState(false);
  const later = laterTicked || nobody;
  const [left, setLeft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const numbers = (): Record<string, number> | null => {
    const out: Record<string, number> = {};
    for (const [d, v] of Object.entries(counts)) {
      if (v.trim() === '') continue;
      if (!/^\d+$/.test(v.trim())) return null;
      out[d] = Number(v.trim());
    }
    return out;
  };
  const running = (() => {
    const n = numbers();
    return n === null ? null : Object.entries(n).reduce((s, [d, c]) => s + Number(d) * c, 0);
  })();
  const variance = counted === null ? null : sub(counted, expected);

  const finishCount = () => {
    if (running === null) return setError(t('close.invalid_count'));
    setCounted(money(running));
    setLeft(plainAmount(running, fmt.minorUnits));
    setError(null);
  };

  const checkPin = async () => {
    if (approver === null || pin === '') return;
    setBusy(true);
    const r = await onAcknowledge(approver, pin);
    setBusy(false);
    setPin('');
    if (r.result === 'approved') {
      setAcknowledged(approver.id);
      return setError(null);
    }
    setError(
      r.result === 'wrong'
        ? t('approval.wrong', { count: PIN_MAX_FAILURES - r.failures, name: approver.fullName })
        : r.result === 'approver_locked'
          ? t('approval.locked', { name: approver.fullName })
          : t('desk.count.notAcknowledger'),
    );
  };

  const submit = async () => {
    if (counted === null) return finishCount();
    if (variance !== 0) {
      if (reason === null) return setError(t('close.reason_required'));
      if (acknowledged === null && !later) {
        if (approver !== null && pin !== '') return void checkPin();
        return setError(t('desk.count.ackNeeded'));
      }
    }
    let stays: Money;
    try {
      stays = parseWholeAmount(left, fmt.minorUnits);
    } catch {
      return setError(t('close.left_invalid'));
    }
    setBusy(true);
    const problem = await onCloseSession({
      counts: numbers() ?? {},
      reason: variance === 0 ? null : reason,
      note: note.trim() === '' ? null : note,
      acknowledgerId: variance === 0 ? null : acknowledged,
      leftInDrawer: stays,
    });
    setBusy(false);
    if (problem) setError(t(problem));
  };

  return (
    <Popup
      title={t('desk.count.title')}
      description={counted === null ? t('desk.count.help') : undefined}
      actionLabel={counted === null ? t('desk.count.done') : t('desk.count.action')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      {counted === null ? (
        <>
          <div className="grid grid-cols-[auto_6rem_auto] items-center gap-x-3 gap-y-1">
            {denominations.map((d, i) => (
              <div key={d} className="contents">
                <label htmlFor={`count-${d}`} className="text-end font-semibold tabular-nums">
                  {m(d)} ×
                </label>
                <Input
                  id={`count-${d}`}
                  inputMode="numeric"
                  autoComplete="off"
                  autoFocus={i === 0}
                  className="font-mono"
                  value={counts[String(d)] ?? ''}
                  onChange={(e) => {
                    setCounts((c) => ({ ...c, [String(d)]: e.target.value }));
                    setError(null);
                  }}
                />
                <span className="text-end tabular-nums text-muted-foreground">
                  {/^\d+$/.test((counts[String(d)] ?? '').trim()) ? m(d * Number(counts[String(d)])) : ''}
                </span>
              </div>
            ))}
          </div>
          <p className="m-0 text-end text-lg font-bold tabular-nums">
            {t('desk.count.counted', { amount: running === null ? '—' : m(running) })}
          </p>
        </>
      ) : (
        <>
          <Facts
            facts={[
              [t('desk.count.countedLabel'), m(counted)],
              [t('desk.expected'), m(expected)],
            ]}
          />
          <p
            role="status"
            className={`m-0 text-2xl font-bold ${variance === 0 ? 'text-ok' : variance! < 0 ? 'text-bad' : 'text-warn'}`}
          >
            {variance === 0
              ? t('desk.count.exact')
              : variance! < 0
                ? t('desk.count.short', { amount: m(negate(variance!)) })
                : t('desk.count.over', { amount: m(variance!) })}
          </p>
          {variance !== 0 && (
            <>
              <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
                <legend className={`${LABEL_CLASS} mb-1`}>{t('desk.count.reasonLabel')}</legend>
                {VARIANCE_REASONS.map((r) => (
                  <label key={r} className={RADIO}>
                    <input
                      type="radio"
                      name="reason"
                      checked={reason === r}
                      onChange={() => {
                        setReason(r);
                        setError(null);
                      }}
                    />
                    {t(`desk.count.reason.${r}`)}
                  </label>
                ))}
              </fieldset>
              <TextField
                label={t('desk.note')}
                autoComplete="off"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              {acknowledged !== null ? (
                <p className="m-0 font-semibold text-ok">
                  {t('desk.count.acknowledgedBy', {
                    name: approvers?.find((s) => s.id === acknowledged)?.fullName ?? '',
                  })}
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  <span className={LABEL_CLASS}>{t('desk.count.ackLabel')}</span>
                  {nobody && <p className="m-0 text-muted-foreground">{t('desk.count.nobody')}</p>}
                  {!later &&
                    (approver === null ? (
                      <ApproverPicker
                        approvers={approvers}
                        nobody={t('desk.count.nobody')}
                        onPick={setApprover}
                      />
                    ) : (
                      <TextField
                        label={t('desk.count.pin', { name: approver.fullName })}
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        autoFocus
                        className="text-center font-mono text-xl tracking-[.4em]"
                        value={pin}
                        onChange={(e) => setPin(e.target.value)}
                      />
                    ))}
                  <label className={RADIO}>
                    <input
                      type="checkbox"
                      checked={later}
                      disabled={nobody}
                      onChange={(e) => {
                        setLater(e.target.checked);
                        setError(null);
                      }}
                    />
                    {t('desk.count.later')}
                  </label>
                </div>
              )}
            </>
          )}
          <TextField
            label={t('desk.count.left')}
            inputMode="numeric"
            autoComplete="off"
            className="font-mono"
            value={left}
            onChange={(e) => {
              setLeft(e.target.value);
              setError(null);
            }}
          />
        </>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </Popup>
  );
}
