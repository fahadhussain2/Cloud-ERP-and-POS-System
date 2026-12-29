import { PIN_MAX_FAILURES } from '@erp/domain';
import { cn } from '@erp/ui';
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { initials } from '../counter/TopBar';
import { useApprovers } from '../screens/use-approvers';
import type { ApproverResult } from '../unlock/approve';
import type { StaffUser } from '../unlock/unlock';
import { boxClass, LabelRow } from './parts';

// Who says yes, and their own PIN, on one screen (W2-59 part D, D-169, W2-66). Nobody is picked beforehand, since a wrong
// PIN counts towards that person's lock: a click, the arrows and Enter, or their short code picks them.

/** Somebody who may be asked; `locked` when their PIN is locked on this counter already. */
export type Asked = StaffUser & { locked?: boolean };

/** Who a typed short code names: the longest code the typing ends with. */
const byShortCode = <P extends Asked>(people: readonly P[], typed: string): P | undefined =>
  people
    .filter((u) => u.shortCode !== null && u.shortCode !== '' && typed.endsWith(u.shortCode.toLowerCase()))
    .sort((a, b) => b.shortCode!.length - a.shortCode!.length)[0];

export interface ManagerPinState<P extends Asked> {
  /** Null while they are read. */
  people: P[] | null;
  who: P | null;
  pin: string;
  /** What is wrong, already in words. */
  problem: string | null;
  setProblem: (text: string | null) => void;
  /** Somebody is picked and the PIN is long enough. */
  ready: boolean;
  /** Puts the cursor on what is missing; false when nothing is. */
  toMissing: () => boolean;
  /** What the check said: true when it was a yes; else why not is shown, and the PIN is asked again. */
  answer: (r: { result: ApproverResult; failures: number }) => boolean;
  /** Nobody is picked any more. */
  clear: () => void;
  parts: {
    isLocked: (u: P) => boolean;
    pick: (u: P) => void;
    setPin: (pin: string) => void;
    onNamesKey: (e: KeyboardEvent) => void;
    /** The ids of the names and of the PIN's box. */
    namesId: string;
    pinId: string;
  };
}

export function useManagerPin<P extends Asked>(
  find: () => Promise<P[]>,
  /** False while something else on the pop-up has the keys. */
  focusFirst = true,
): ManagerPinState<P> {
  const { t } = useTranslation();
  const people = useApprovers(find);
  /** Locked by a wrong PIN here, since the list was read. */
  const [lockedNow, setLockedNow] = useState<readonly string[]>([]);
  const [who, setWho] = useState<P | null>(null);
  const [pin, setPin] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const uid = useId();
  const namesId = `${uid}-names`;
  const pinId = `${uid}-pin`;
  const typed = useRef('');

  const toPin = useCallback(() => document.getElementById(pinId)?.focus(), [pinId]);
  const toNames = useCallback(() => {
    const names = document.getElementById(namesId);
    // Never the extra answer by itself: while the names are read, Enter would give it.
    (names?.querySelector<HTMLElement>('button:enabled:not([data-extra])') ?? names)?.focus();
  }, [namesId]);

  const isLocked = (u: P) => u.locked === true || lockedNow.includes(u.id);
  const pick = (u: P) => {
    typed.current = '';
    if (isLocked(u)) return setProblem(t('approval.locked', { name: u.fullName }));
    setWho(u);
    setPin('');
    setProblem(null);
    toPin();
  };

  // The names have the keys until one is picked, then the PIN: it opens for typing only once there is a name. A code
  // typed before the names were read picks its person as they come.
  const pickNow = useRef(pick);
  useEffect(() => {
    pickNow.current = pick;
  });
  useEffect(() => {
    if (who !== null) return toPin();
    const named = byShortCode(people ?? [], typed.current);
    if (named) pickNow.current(named);
    else if (focusFirst) toNames();
  }, [who, people, focusFirst, toNames, toPin]);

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
      const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button:enabled')];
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

  return {
    people,
    who,
    pin,
    problem,
    setProblem,
    ready: who !== null && pin.length >= 4,
    toMissing: () => {
      if (who === null) toNames();
      else if (pin.length < 4) toPin();
      else return false;
      return true;
    },
    answer: (r) => {
      setPin('');
      if (r.result === 'approved' || who === null) return true;
      if (r.result === 'approver_locked') {
        setLockedNow((ids) => [...ids, who.id]);
        setWho(null);
        setProblem(t('approval.locked', { name: who.fullName }));
        return false;
      }
      setProblem(
        r.result === 'wrong'
          ? t('approval.wrong', { count: PIN_MAX_FAILURES - r.failures, name: who.fullName })
          : t('approval.notAllowed'),
      );
      toPin();
      return false;
    },
    clear: () => {
      setWho(null);
      setPin('');
      setProblem(null);
    },
    parts: { isLocked, pick, setPin, onNamesKey, namesId, pinId },
  };
}

/** The names and the PIN of `useManagerPin`. */
export function ManagerPin<P extends Asked>({
  state: { people, who, pin, problem, setProblem, parts },
  label,
  nobody,
  extra,
}: {
  state: ManagerPinState<P>;
  /** Who is asked for; *Which manager?* without it. */
  label?: string;
  /** What shows when nobody may, already in words. */
  nobody?: string;
  /** One more answer beside the names, that needs no PIN (*Later, in the back office*). */
  extra?: { text: string; help: string; on: boolean; pick: () => void } | undefined;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const choice =
    'group flex h-[52px] min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border border-box bg-surface px-3 text-[15px] font-medium hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field disabled:cursor-default disabled:opacity-50 aria-pressed:border-focus aria-pressed:bg-select aria-pressed:font-semibold';
  return (
    <>
      <div>
        <LabelRow id={`${uid}-who`} label={label ?? t('approval.who')} />
        <div
          id={parts.namesId}
          data-autofocus=""
          role="group"
          aria-labelledby={`${uid}-who`}
          tabIndex={-1}
          onKeyDown={parts.onNamesKey}
          className="grid min-h-[52px] grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-2 outline-none"
        >
          {people?.length === 0 && (
            <p role="alert" className="m-0 self-center font-medium text-bad">
              {nobody ?? t('approval.nobody')}
            </p>
          )}
          {people?.map((u) => (
            <button
              key={u.id}
              type="button"
              aria-pressed={u.id === who?.id}
              disabled={parts.isLocked(u)}
              onClick={() => parts.pick(u)}
              className={choice}
            >
              <span
                aria-hidden
                className="grid size-8 flex-none place-items-center rounded-full bg-key-strong text-[12px] font-semibold text-key-ink group-aria-pressed:bg-focus group-aria-pressed:text-primary-foreground"
              >
                {initials(u.fullName)}
              </span>
              {/* Beside other people and *Later* there is room for a dozen letters: a longer name takes two lines. */}
              <span className="line-clamp-2 min-w-0 text-start leading-[1.2] break-words" title={u.fullName}>
                {u.fullName}
              </span>
            </button>
          ))}
          {extra && (
            <button
              type="button"
              data-extra=""
              aria-pressed={extra.on}
              onClick={extra.pick}
              className={choice}
            >
              <span className="truncate" title={extra.text}>
                {extra.text}
              </span>
            </button>
          )}
        </div>
      </div>
      <div>
        <LabelRow htmlFor={parts.pinId} label={t('approval.pin')} />
        <div className="flex items-center gap-3.5">
          <input
            id={parts.pinId}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            disabled={who === null}
            aria-describedby={`${uid}-said`}
            className={cn(boxClass, 'h-11 w-[200px] flex-none text-[22px] tracking-[0.3em] disabled:bg-bg')}
            value={pin}
            onChange={(e) => {
              parts.setPin(e.target.value.replace(/\D/g, ''));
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
              (who !== null
                ? t('approval.ownPin', { name: who.fullName })
                : extra?.on
                  ? extra.help
                  : t('approval.pickFirst'))}
          </span>
        </div>
      </div>
    </>
  );
}
