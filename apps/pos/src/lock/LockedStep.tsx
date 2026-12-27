import type { PinState } from '@erp/domain';
import { ChevronLeft, Lock } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Key } from '../counter/Key';
import { ManagerPin, useManagerPin } from '../popup/ManagerPin';
import type { ApproverResult } from '../unlock/approve';
import type { ManagerUnlockResult, StaffUser } from '../unlock/unlock';
import { LockCard, lockButton } from './LockCard';
import { useKeys } from './StaffTiles';

const ANSWERS: Record<ManagerUnlockResult, ApproverResult> = {
  unlocked: 'approved',
  // Unlocked meanwhile, by a new temporary PIN from the back office.
  not_locked: 'approved',
  wrong: 'wrong',
  manager_locked: 'approver_locked',
  not_allowed: 'not_allowed',
};

/** Someone locked by 5 wrong PINs, and the manager who unlocks them with their own PIN, on one card (W2-67, W1-04). */
export function LockedStep({
  user,
  paused,
  findUnlockers,
  onManagerUnlock,
  onFreed,
  onBack,
}: {
  user: StaffUser;
  paused: boolean;
  findUnlockers: () => Promise<StaffUser[]>;
  onManagerUnlock: (
    manager: StaffUser,
    pin: string,
  ) => Promise<{ result: ManagerUnlockResult; managerState: PinState }>;
  onFreed: () => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const asked = useManagerPin(findUnlockers);
  const [busy, setBusy] = useState(false);
  const back = () => {
    if (!busy) onBack();
  };
  useKeys((e) => {
    if (e.defaultPrevented || e.key !== 'Escape' || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    back();
  }, paused);

  const submit = async () => {
    if (busy || asked.toMissing()) return;
    setBusy(true);
    const r = await onManagerUnlock(asked.who!, asked.pin).finally(() => setBusy(false));
    if (asked.answer({ result: ANSWERS[r.result], failures: r.managerState.failures })) onFreed();
  };

  return (
    <LockCard
      icon={<Lock className="size-6" />}
      tone="bad"
      title={t('unlock.lockedTitle', { name: user.fullName })}
      text={
        <p role="alert" className="m-0 text-[14.5px] leading-5 text-muted-foreground">
          {t('unlock.locked')}
        </p>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <ManagerPin state={asked} label={t('unlock.whichManager')} nobody={t('unlock.noManager')} />
        {asked.people?.length !== 0 && (
          <button type="submit" className={lockButton} disabled={busy}>
            {busy ? t('unlock.checking') : t('unlock.managerSubmit', { name: user.fullName })}
            <Key aria-hidden className="bg-[#fff3] text-inherit">
              Enter
            </Key>
          </button>
        )}
      </form>
      <button
        type="button"
        onClick={back}
        className="mt-2 inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-[15px] font-medium text-muted-foreground hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-field"
      >
        <ChevronLeft aria-hidden className="size-[18px] rtl:rotate-180" />
        {t('unlock.back')}
        <Key aria-hidden>Esc</Key>
      </button>
    </LockCard>
  );
}
