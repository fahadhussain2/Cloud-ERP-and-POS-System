import { OVERRIDE_REASONS } from '@erp/domain';
import { cn } from '@erp/ui';
import { Fragment, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ManagerPin, useManagerPin } from '../popup/ManagerPin';
import { boxClass, LabelRow } from '../popup/parts';
import { Popup } from '../popup/Popup';
import type { Approver, ApproverResult } from '../unlock/approve';
import type { StaffUser } from '../unlock/unlock';

// A manager's approval (POS spec §10, §15, §18, §19, PLT-07; W2-59 part D, D-169): one step for whatever asks, over the
// pop-up that asked. What is asked, the reason, who approves and their own PIN are on the screen together, and nothing
// moves while they are filled in. Esc goes back to where it came from, as it was.

export type ApprovalAttempt<R extends string = string> = (
  approver: StaffUser,
  pin: string,
  reason: R,
  note: string | null,
) => Promise<{ result: ApproverResult; failures: number }>;

export interface ApprovalRow {
  /** Before the name: how many come back. */
  qty?: string;
  name: string;
  /** Beside the name, small; `warn` when it is something to look at. */
  note?: string;
  warn?: boolean;
  value: string;
}

/** What is asked: its rows, and the one amount it is about. */
export interface ApprovalAsk {
  /** Why it needs a manager, in a few words each. */
  why: readonly string[];
  /** Who asks. */
  by: string;
  rows: readonly ApprovalRow[];
  total: { label: string; value: string; tone?: 'plain' | 'back' | 'bad' };
}

const TOTAL_TONES = { plain: '', back: 'text-back', bad: 'text-bad' };

/**
 * The PIN is checked by `onApprove`; a refusal says why and stays open. Nobody is picked beforehand, since a wrong PIN
 * counts towards that person's lock: a click, the arrows and Enter, or their short code picks them. A price takes the
 * price reasons; going over a credit limit takes the credit reasons (owner answer 2 to W1-09).
 */
export function ApprovalDialog<R extends string>({
  ask,
  title,
  action,
  approvers: findApprovers,
  reasons = OVERRIDE_REASONS as unknown as readonly R[],
  onApprove,
  onClose,
}: {
  ask: ApprovalAsk;
  /** Another title and main button, where the approval does the thing itself. */
  title?: string;
  action?: string;
  /** Who may approve it (`approversHere` with the approval's rule, W2-22): only they are offered. */
  approvers: () => Promise<Approver[]>;
  /** The reasons to choose from, shown as `override.reason.<r>`; the first is preselected. None: no reason asked. */
  reasons?: readonly R[];
  onApprove: ApprovalAttempt<R>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const asked = useManagerPin(findApprovers);
  const { who, pin, setProblem } = asked;
  const [reason, setReason] = useState<R>(reasons[0] ?? ('' as R));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const noteBox = useRef<HTMLInputElement>(null);

  const noteMissing = reason === 'other' && note.trim() === '';
  const ready = asked.ready && !noteMissing;

  const submit = async () => {
    if (busy) return;
    if (who === null) return void asked.toMissing();
    if (noteMissing) {
      setProblem(t('approval.noteRequired'));
      return noteBox.current?.focus();
    }
    if (asked.toMissing()) return;
    setBusy(true);
    const r = await onApprove(who, pin, reason, reason === 'other' ? note.trim() : null);
    setBusy(false);
    asked.answer(r);
  };

  return (
    <Popup
      title={title ?? t('approval.title')}
      description={
        <>
          {ask.why.map((why) => (
            <Fragment key={why}>
              <span>{why}</span>
              {' · '}
            </Fragment>
          ))}
          {t('approval.askedBy', { name: ask.by })}
        </>
      }
      width={560}
      cancelLabel={t('dialog.back')}
      actionLabel={action ?? t('approval.action')}
      off={!ready}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <dl className="m-0 rounded-xl bg-bg px-3.5 py-1.5">
        <div className="max-h-[136px] overflow-y-auto">
          {ask.rows.map((r, i) => (
            <div key={i} className="flex h-[34px] items-center gap-2 text-[15px]">
              <dt className="flex min-w-0 items-center gap-2">
                {r.qty && (
                  <span className="min-w-7 flex-none text-muted-foreground tabular-nums">{r.qty}</span>
                )}
                <span className="truncate" title={r.name}>
                  {r.name}
                </span>
                {r.note && (
                  <small
                    className={cn(
                      'flex-none text-[12.5px]',
                      r.warn ? 'font-medium text-warn' : 'text-muted-foreground',
                    )}
                  >
                    {r.note}
                  </small>
                )}
              </dt>
              <dd className="m-0 ms-auto max-w-[60%] flex-none truncate font-medium tabular-nums">
                {r.value}
              </dd>
            </div>
          ))}
        </div>
        <div
          className={cn(
            'flex items-baseline justify-between gap-3 pt-2 pb-1 font-semibold',
            ask.rows.length > 0 && 'mt-1 border-t border-line',
          )}
        >
          <dt>{ask.total.label}</dt>
          <dd
            data-testid="approval-amount"
            className={cn(
              'm-0 font-display text-[26px] leading-[1.1] font-bold whitespace-nowrap tabular-nums',
              TOTAL_TONES[ask.total.tone ?? 'plain'],
            )}
          >
            {ask.total.value}
          </dd>
        </div>
      </dl>
      {reasons.length > 0 && (
        <div>
          <LabelRow htmlFor={`${uid}-reason`} label={t('approval.reason')} />
          <div className={cn('grid gap-2', reason === 'other' && 'grid-cols-[200px_minmax(0,1fr)]')}>
            <select
              id={`${uid}-reason`}
              className={cn(boxClass, 'h-11 px-2.5 text-[15px]')}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value as R);
                setProblem(null);
              }}
            >
              {reasons.map((r) => (
                <option key={r} value={r}>
                  {t(`override.reason.${r}`)}
                </option>
              ))}
            </select>
            {reason === 'other' && (
              <input
                ref={noteBox}
                type="text"
                aria-label={t('approval.note')}
                placeholder={t('approval.noteHint')}
                autoComplete="off"
                autoFocus
                maxLength={200}
                className={cn(boxClass, 'h-11 text-[15px]')}
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  setProblem(null);
                }}
              />
            )}
          </div>
        </div>
      )}
      <ManagerPin state={asked} />
    </Popup>
  );
}
