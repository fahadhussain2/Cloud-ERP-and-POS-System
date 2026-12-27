import { billLineCount, PIN_MAX_FAILURES, type PinState } from '@erp/domain';
import { cn } from '@erp/ui';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { OpenBill } from '../bill/open-bill';
import type { PinChangeResult } from '../sync/pin';
import type { ManagerUnlockResult, StaffUser, UnlockResult } from '../unlock/unlock';
import { ChoosePinStep } from './ChoosePinStep';
import { clockAt, useMinute } from './clock';
import blurred from './disc-blurred.webp';
import disc from './disc.webp';
import { LockedStep } from './LockedStep';
import { personColour } from './person-colour';
import { PinStep, type PinMessage } from './PinStep';
import { StaffTiles } from './StaffTiles';

// The counter while nobody is selling (W2-67, D-175, POS spec §5): the clock, the staff as tiles, one person and their
// PIN, a manager's unlock, the first PIN. All in front of one background, which blurs once somebody is chosen: a second,
// ready-blurred picture fades in, since a live blur is too much for the shop's old PCs.

type Step =
  | { name: 'names' }
  | { name: 'pin'; user: StaffUser; from: DOMRect | null; said: PinMessage | null }
  | { name: 'locked'; user: StaffUser };

/** With more people than two rows hold, the clock makes room for a third. */
const TWO_ROWS = 10;

export function LockScreen({
  staff,
  everyone,
  lastUserId,
  timeZone,
  paused,
  choosing,
  onUnlock,
  onManagerUnlock,
  findUnlockers,
  pinState,
  openBill,
}: {
  staff: StaffUser[];
  /** Everybody this counter knows, for each one's colour. */
  everyone: readonly { id: string }[];
  /** Who used this counter last; null after the page loaded. */
  lastUserId: string | null;
  timeZone: string | undefined;
  /** Counter health is open over it and has the keys. */
  paused: boolean;
  /** Someone whose temporary PIN was right: they choose their own now. */
  choosing: { user: StaffUser; onChoose: (newPin: string) => Promise<PinChangeResult> } | null;
  onUnlock: (user: StaffUser, pin: string) => Promise<{ result: UnlockResult; pinState: PinState }>;
  onManagerUnlock: (
    locked: StaffUser,
    manager: StaffUser,
    pin: string,
  ) => Promise<{ result: ManagerUnlockResult; managerState: PinState }>;
  /** Who may unlock `locked` (`unlockers`, W2-22): only they are offered. */
  findUnlockers: (locked: StaffUser) => Promise<StaffUser[]>;
  pinState: (userId: string) => Promise<PinState>;
  openBill: (userId: string) => Promise<OpenBill | null>;
}) {
  const { t, i18n } = useTranslation();
  const [step, setStep] = useState<Step>({ name: 'names' });
  const [startOn, setStartOn] = useState(lastUserId);
  const [waiting, setWaiting] = useState<string | null>(null);

  const who = step.name === 'names' ? null : step.user.id;
  // What is known about the person chosen: locked already, or with a bill waiting. Read beside the PIN, never before it.
  useEffect(() => {
    if (who === null) return;
    let live = true;
    void pinState(who).then((s) => {
      if (live && s.locked) setStep((now) => (now.name === 'pin' ? { name: 'locked', user: now.user } : now));
    });
    void openBill(who).then((open) => {
      if (live && open && (billLineCount(open.bill) > 0 || open.bill.returns != null)) setWaiting(who);
    });
    return () => {
      live = false;
    };
    // Once per person: the two readers are new functions at every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [who]);

  const back = () => {
    setStartOn(who);
    setStep({ name: 'names' });
  };

  const submit = async (user: StaffUser, pin: string) => {
    const r = await onUnlock(user, pin);
    if (r.result === 'locked') return setStep({ name: 'locked', user });
    const text =
      r.result === 'wrong'
        ? t('unlock.wrong', { count: PIN_MAX_FAILURES - r.pinState.failures })
        : r.result === 'no_pin'
          ? t('unlock.no_pin')
          : null;
    if (text !== null) setStep((now) => (now.name === 'pin' ? { ...now, said: { text, tone: 'bad' } } : now));
  };

  const compact = staff.length > TWO_ROWS;
  const card = choosing !== null || step.name === 'locked';
  return (
    <main className="lock flex min-h-0 flex-1 flex-col items-center" data-asked={card || step.name === 'pin'}>
      <div aria-hidden className="lock-back fixed inset-0 overflow-hidden bg-white">
        <img src={disc} alt="" className="lock-picture" />
        <img src={blurred} alt="" className="lock-picture lock-blurred" />
      </div>
      <div className="lock-front relative flex min-h-0 w-full flex-1 flex-col items-center">
        {step.name === 'names' && !card && <h1 className="sr-only">{t('unlock.title')}</h1>}
        {!card && <Clock timeZone={timeZone} language={i18n.language} compact={compact} />}
        {choosing ? (
          <ChoosePinStep user={choosing.user} onChoose={choosing.onChoose} />
        ) : step.name === 'locked' ? (
          <LockedStep
            key={step.user.id}
            user={step.user}
            paused={paused}
            findUnlockers={() => findUnlockers(step.user)}
            onManagerUnlock={(manager, pin) => onManagerUnlock(step.user, manager, pin)}
            onFreed={() =>
              setStep({
                name: 'pin',
                user: step.user,
                from: null,
                said: { text: t('unlock.managerDone', { name: step.user.fullName }), tone: 'good' },
              })
            }
            onBack={back}
          />
        ) : step.name === 'pin' ? (
          <PinStep
            key={step.user.id}
            name={step.user.fullName}
            colour={personColour(everyone, step.user.id)}
            from={step.from}
            message={
              step.said ?? {
                tone: 'plain',
                text: t(
                  step.user.pinMustChange
                    ? 'unlock.temporaryPin'
                    : waiting === step.user.id
                      ? 'unlock.billWaiting'
                      : 'unlock.yourPin',
                ),
              }
            }
            paused={paused}
            onSubmit={(pin) => submit(step.user, pin)}
            onBack={back}
          />
        ) : staff.length === 0 ? (
          <p className="mt-8 max-w-[460px] text-center text-lg font-medium">{t('unlock.noStaff')}</p>
        ) : (
          <StaffTiles
            staff={staff}
            colourOf={(u) => personColour(everyone, u.id)}
            startOn={staff.some((u) => u.id === startOn) ? startOn : null}
            paused={paused}
            onPick={(user, from) => setStep({ name: 'pin', user, from, said: null })}
          />
        )}
      </div>
    </main>
  );
}

function Clock({
  timeZone,
  language,
  compact,
}: {
  timeZone: string | undefined;
  language: string;
  compact: boolean;
}) {
  const { t } = useTranslation();
  const face = clockAt(useMinute(), language, timeZone);
  return (
    <div
      data-slot="clock"
      className={cn(
        'mb-4 flex-none text-center',
        compact ? 'pt-[2vh]' : 'pt-[calc(15.6vh-62px)] min-[1700px]:mb-8',
      )}
    >
      <p
        className={cn(
          'm-0 flex items-baseline justify-center font-display font-semibold tabular-nums',
          compact ? 'text-[84px]/[0.9]' : 'text-[118px]/[0.9] min-[1700px]:text-[150px]/[0.9]',
        )}
      >
        {/* As wide as the AM or PM on the other side, so the time itself is in the middle. */}
        {face.half !== null && <Half text={face.half} hidden />}
        {face.time}
        {face.half !== null && <Half text={face.half} />}
      </p>
      <p className="m-0 mt-2 text-lg leading-[26px] font-semibold text-[#3b4856] min-[1700px]:text-[22px]">
        {t('unlock.date', { weekday: face.weekday, day: face.day, month: face.month })}
      </p>
    </div>
  );
}

const Half = ({ text, hidden = false }: { text: string; hidden?: boolean }) => (
  <small
    aria-hidden={hidden || undefined}
    className={cn('mx-2.5 text-[32px] tracking-[0.04em] text-muted-foreground', hidden && 'invisible')}
  >
    {text}
  </small>
);
