import { OVERRIDE_REASONS, PIN_MAX_FAILURES } from '@erp/domain';
import { cn } from '@erp/ui';
import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { initials } from '../counter/TopBar';
import { boxClass, LabelRow } from '../popup/parts';
import { Popup } from '../popup/Popup';
import type { Approver, ApproverResult } from '../unlock/approve';
import type { StaffUser } from '../unlock/unlock';
import { useApprovers } from './ApproverPicker';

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

/** Who a typed short code names: the longest code the typing ends with. */
const byShortCode = (people: readonly Approver[], typed: string): Approver | undefined =>
  people
    .filter((u) => u.shortCode !== null && u.shortCode !== '' && typed.endsWith(u.shortCode.toLowerCase()))
    .sort((a, b) => b.shortCode!.length - a.shortCode!.length)[0];

/**
 * The PIN is checked by `onApprove`; a refusal says why and stays open. Nobody is picked beforehand, since a wrong PIN
 * counts towards that person's lock: a click, the arrows and Enter, or their short code picks them. A price takes the
 * price reasons; going over a credit limit takes the credit reasons (owner answer 2 to W1-09).
 */
export function ApprovalDialog<R extends string>({
  ask,
  approvers: findApprovers,
  reasons = OVERRIDE_REASONS as unknown as readonly R[],
  onApprove,
  onClose,
}: {
  ask: ApprovalAsk;
  /** Who may approve it (`approversHere` with the approval's rule, W2-22): only they are offered. */
  approvers: () => Promise<Approver[]>;
  /** The reasons to choose from, shown as `override.reason.<r>`; the first is preselected. None: no reason asked. */
  reasons?: readonly R[];
  onApprove: ApprovalAttempt<R>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const people = useApprovers(findApprovers);
  /** Locked by a wrong PIN here, since the list was read. */
  const [lockedNow, setLockedNow] = useState<readonly string[]>([]);
  const [who, setWho] = useState<Approver | null>(null);
  const [pin, setPin] = useState('');
  const [reason, setReason] = useState<R>(reasons[0] ?? ('' as R));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const names = useRef<HTMLDivElement>(null);
  const pinBox = useRef<HTMLInputElement>(null);
  const noteBox = useRef<HTMLInputElement>(null);
  const typed = useRef('');

  const isLocked = (u: Approver) => u.locked || lockedNow.includes(u.id);
  const noteMissing = reason === 'other' && note.trim() === '';
  const ready = who !== null && pin.length >= 4 && !noteMissing;

  const pick = (u: Approver) => {
    typed.current = '';
    if (isLocked(u)) return setProblem(t('approval.locked', { name: u.fullName }));
    setWho(u);
    setPin('');
    setProblem(null);
    pinBox.current?.focus();
  };
  const toNames = () =>
    (names.current?.querySelector<HTMLElement>('button:enabled') ?? names.current)?.focus();

  // The names have the keys until one is picked, then the PIN: it opens for typing only once there is a name. A code
  // typed before the names were read picks its person as they come.
  const pickNow = useRef(pick);
  useEffect(() => {
    pickNow.current = pick;
  });
  useEffect(() => {
    if (who !== null) return pinBox.current?.focus();
    const named = byShortCode(people ?? [], typed.current);
    if (named) pickNow.current(named);
    else toNames();
  }, [who, people]);

  const onNamesKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const by =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (by !== 0) {
      e.preventDefault();
      const all = [...(names.current?.querySelectorAll<HTMLElement>('button:enabled') ?? [])];
      const at = all.indexOf(document.activeElement as HTMLElement);
      all[at === -1 ? 0 : (at + by + all.length) % all.length]?.focus();
      return;
    }
    if (e.key.length !== 1 || e.key === ' ') return;
    typed.current = (typed.current + e.key.toLowerCase()).slice(-12);
    const named = byShortCode(people ?? [], typed.current);
    if (!named) return;
    e.preventDefault();
    pick(named);
  };

  const submit = async () => {
    if (busy) return;
    if (who === null) return toNames();
    if (noteMissing) {
      setProblem(t('approval.noteRequired'));
      return noteBox.current?.focus();
    }
    if (pin.length < 4) return pinBox.current?.focus();
    setBusy(true);
    const r = await onApprove(who, pin, reason, reason === 'other' ? note.trim() : null);
    setBusy(false);
    setPin('');
    if (r.result === 'approved') return;
    if (r.result === 'approver_locked') {
      setLockedNow((ids) => [...ids, who.id]);
      setWho(null);
      return setProblem(t('approval.locked', { name: who.fullName }));
    }
    setProblem(
      r.result === 'wrong'
        ? t('approval.wrong', { count: PIN_MAX_FAILURES - r.failures, name: who.fullName })
        : t('approval.notAllowed'),
    );
    pinBox.current?.focus();
  };

  return (
    <Popup
      title={t('approval.title')}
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
      actionLabel={t('approval.action')}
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
      <div>
        <LabelRow id={`${uid}-who`} label={t('approval.who')} />
        <div
          ref={names}
          data-autofocus=""
          role="group"
          aria-labelledby={`${uid}-who`}
          tabIndex={-1}
          onKeyDown={onNamesKey}
          className="grid min-h-[52px] grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-2 outline-none"
        >
          {people?.length === 0 && (
            <p role="alert" className="m-0 self-center font-medium text-bad">
              {t('approval.nobody')}
            </p>
          )}
          {people?.map((u) => (
            <button
              key={u.id}
              type="button"
              aria-pressed={u.id === who?.id}
              disabled={isLocked(u)}
              onClick={() => pick(u)}
              className="group flex h-[52px] min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border border-box bg-surface px-3 text-[15px] font-medium hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field disabled:cursor-default disabled:opacity-50 aria-pressed:border-focus aria-pressed:bg-select aria-pressed:font-semibold"
            >
              <span
                aria-hidden
                className="grid size-8 flex-none place-items-center rounded-full bg-key-strong text-[12px] font-semibold text-key-ink group-aria-pressed:bg-focus group-aria-pressed:text-white"
              >
                {initials(u.fullName)}
              </span>
              <span className="truncate" title={u.fullName}>
                {u.fullName}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div>
        <LabelRow htmlFor={`${uid}-pin`} label={t('approval.pin')} />
        <div className="flex items-center gap-3.5">
          <input
            ref={pinBox}
            id={`${uid}-pin`}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            disabled={who === null}
            aria-describedby={`${uid}-said`}
            className={cn(boxClass, 'h-11 w-[200px] flex-none text-[22px] tracking-[0.3em] disabled:bg-bg')}
            value={pin}
            onChange={(e) => {
              setPin(e.target.value.replace(/\D/g, ''));
              setProblem(null);
            }}
          />
          <span
            id={`${uid}-said`}
            role={problem === null ? 'status' : 'alert'}
            className={cn(
              'line-clamp-2 text-sm leading-[1.3]',
              problem === null ? 'text-muted-foreground' : 'font-semibold text-bad',
            )}
          >
            {problem ??
              (who === null ? t('approval.pickFirst') : t('approval.ownPin', { name: who.fullName }))}
          </span>
        </div>
      </div>
    </Popup>
  );
}
