import { pinProblem } from '@erp/domain';
import { cn } from '@erp/ui';
import { Check, KeyRound } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Key } from '../counter/Key';
import type { PinChangeResult } from '../sync/pin';
import type { StaffUser } from '../unlock/unlock';
import { LockCard, lockButton } from './LockCard';
import { PinDots } from './PinDots';

type Problem = ReturnType<typeof pinProblem>;

/**
 * The rules, ticked while typing. `pinProblem` looks at them in this order and names the first that is broken, so those
 * before it are kept.
 */
const RULES = [
  { key: 'digits', broken: ['not_digits', 'too_short', 'too_long'] },
  { key: 'pattern', broken: ['all_same', 'sequence'] },
  { key: 'code', broken: ['is_short_code'] },
] as const satisfies readonly { key: string; broken: readonly NonNullable<Problem>[] }[];

const rulesKept = (problem: Problem): number => {
  const broken = RULES.findIndex((r) => (r.broken as readonly Problem[]).includes(problem));
  return broken === -1 ? RULES.length : broken;
};

/** After a temporary PIN (owner answer 2 to W1-02): the person chooses their own, online, before selling. */
export function ChoosePinStep({
  user,
  onChoose,
}: {
  user: StaffUser;
  onChoose: (newPin: string) => Promise<PinChangeResult>;
}) {
  const { t } = useTranslation();
  const [newPin, setNewPin] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const again = useRef<HTMLInputElement>(null);
  // The same rules as the server (W0-10), checked here first so the person gets an answer offline too.
  const problem = pinProblem(newPin, user.shortCode);
  const kept = rulesKept(problem);

  const submit = async () => {
    if (busy) return;
    if (problem) return setMessage(t(`pinProblem.${problem}`));
    if (repeat === '') return again.current?.focus();
    if (newPin !== repeat) return setMessage(t('choosePin.mismatch'));
    setBusy(true);
    const r = await onChoose(newPin).finally(() => setBusy(false));
    if (r === 'pin_locked') setMessage(t('unlock.locked'));
    else if (r !== 'ok') setMessage(t(`choosePin.${r}`));
  };

  const label = 'mb-2 text-sm font-semibold';
  const box = 'h-[50px] rounded-xl';
  return (
    <LockCard
      icon={<KeyRound className="size-6" />}
      tone="plain"
      title={t('choosePin.title')}
      text={
        <p className="m-0 text-[14.5px] leading-5 text-muted-foreground">
          {t('choosePin.onlyYou', { name: user.fullName })}
        </p>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p aria-hidden className={cn(label, 'mt-0')}>
          {t('choosePin.newPin')}
        </p>
        <PinDots
          label={t('choosePin.newPin')}
          value={newPin}
          autoFocus
          onText={(text) => {
            setNewPin(text);
            setMessage(null);
          }}
          className={box}
        />
        <ul className="mt-3 mb-4 grid list-none gap-1.5 p-0 text-sm">
          {RULES.map((rule, i) => (
            <li
              key={rule.key}
              data-kept={i < kept}
              className={cn('flex items-center gap-2', i < kept ? 'text-ok' : 'text-muted-foreground')}
            >
              <Check aria-hidden className={cn('size-4', i >= kept && 'text-faint')} />
              {t(`choosePin.rules.${rule.key}`)}
            </li>
          ))}
        </ul>
        <p aria-hidden className={cn(label, 'mt-0')}>
          {t('choosePin.repeat')}
        </p>
        <PinDots
          ref={again}
          label={t('choosePin.repeat')}
          value={repeat}
          onText={(text) => {
            setRepeat(text);
            setMessage(null);
          }}
          className={box}
        />
        <p role="alert" className="m-0 min-h-[52px] py-1.5 text-sm leading-5 font-semibold text-bad">
          {message}
        </p>
        <button type="submit" className={lockButton} disabled={busy}>
          {busy ? t('choosePin.busy') : t('choosePin.submit')}
          <Key aria-hidden className="bg-[#fff3] text-inherit">
            Enter
          </Key>
        </button>
      </form>
    </LockCard>
  );
}
