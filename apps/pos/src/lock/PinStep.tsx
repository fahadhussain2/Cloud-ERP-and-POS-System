import { cn } from '@erp/ui';
import { ArrowRight, Delete } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type KeyboardEvent as BoxKeyEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { Key } from '../counter/Key';
import { PersonTile } from './PersonTile';
import { isPinText, nextRun, wasScanned, type Run } from './pin-text';
import { PinDots } from './PinDots';
import { useKeys } from './StaffTiles';

export interface PinMessage {
  text: string;
  tone: 'plain' | 'good' | 'bad';
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const quiet =
  'inline-flex h-10 cursor-pointer items-center gap-2 rounded-full px-3.5 text-[13.5px] font-medium hover:bg-[#ffffffbf] focus-visible:outline-2 focus-visible:outline-field';
const padKey =
  'grid h-[54px] cursor-pointer place-items-center rounded-[14px] text-[21px] font-medium focus-visible:outline-2 focus-visible:outline-field';

/** One person in the middle, and their PIN (W2-67). */
export function PinStep({
  name,
  colour,
  from,
  message,
  paused,
  onSubmit,
  onBack,
}: {
  name: string;
  colour: string;
  /** Where their tile was: it glides from there. */
  from: DOMRect | null;
  message: PinMessage;
  paused: boolean;
  /** The PIN is asked again when this comes back; what went wrong is then in `message`. */
  onSubmit: (pin: string) => Promise<void>;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  /** Not a PIN at all; nothing was tried. */
  const [notPin, setNotPin] = useState(false);
  const [pad, setPad] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const tile = useRef<HTMLSpanElement>(null);
  const run = useRef<Run | null>(null);

  // Before the paint, so the tile is never seen at its new place first.
  const start = useRef(from);
  useLayoutEffect(() => {
    const el = tile.current;
    const was = start.current;
    if (!el?.animate || !was || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const is = el.getBoundingClientRect();
    if (is.width === 0) return;
    const x = was.left + was.width / 2 - (is.left + is.width / 2);
    const y = was.top + was.height / 2 - (is.top + is.height / 2);
    const glide = el.animate(
      [{ transform: `translate(${x}px, ${y}px) scale(${was.width / is.width})` }, { transform: 'none' }],
      { duration: 520, easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)' },
    );
    return () => glide.cancel();
  }, []);

  // Not while the PIN is checked: a right one would open the counter over the names.
  const back = () => {
    if (!busy) onBack();
  };
  useKeys((e) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      return back();
    }
    // A digit typed after a click beside the box still lands in it.
    if (/^\d$/.test(e.key) && document.activeElement !== box.current) box.current?.focus();
  }, paused);

  const change = (text: string) => {
    setPin(text);
    setNotPin(false);
  };
  const submit = async (scanned: boolean) => {
    if (busy || pin === '') return;
    setPin('');
    if (scanned || !isPinText(pin)) return setNotPin(true);
    setNotPin(false);
    setBusy(true);
    // Also when the check itself breaks off, or nobody could leave this step.
    try {
      await onSubmit(pin);
    } finally {
      setBusy(false);
    }
  };
  const onBoxKey = (e: BoxKeyEvent) => {
    if (e.key !== 'Enter') {
      if (e.key.length === 1) run.current = nextRun(run.current, e.timeStamp);
      return;
    }
    e.preventDefault();
    const scanned = wasScanned(run.current, e.timeStamp);
    run.current = null;
    void submit(scanned);
  };
  const press = (next: string) => {
    change(next);
    box.current?.focus();
  };

  const said: PinMessage = busy
    ? { text: t('unlock.checking'), tone: 'plain' }
    : notPin
      ? { text: t('unlock.digits'), tone: 'bad' }
      : message;
  const wrong = said.tone === 'bad' && pin === '';
  return (
    <form
      className="relative mt-3 flex w-[360px] flex-col items-center"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
    >
      <PersonTile
        ref={tile}
        name={name}
        colour={colour}
        className="relative z-10 size-[116px] rounded-[26px] text-[38px] shadow-[0_0_0_4px_#fff,0_8px_24px_4px_rgb(40_56_72_/_0.18)] min-[1700px]:size-36 min-[1700px]:text-5xl"
      />
      <div className="lock-late flex flex-col items-center">
        <h1 className="mt-3 mb-3 text-center text-[22px] leading-7 font-semibold min-[1700px]:text-[28px] min-[1700px]:leading-9">
          {name}
        </h1>
        <div className="relative w-[248px] min-[1700px]:w-[300px]">
          <PinDots
            ref={box}
            label={t('unlock.pin')}
            value={pin}
            bad={wrong}
            autoFocus
            onKeyDown={onBoxKey}
            onText={change}
            className="h-11 rounded-[14px] pe-9 min-[1700px]:h-[54px]"
          />
          <button
            type="submit"
            aria-label={t('unlock.submit')}
            disabled={busy || pin === ''}
            className="absolute inset-y-0 end-[5px] my-auto grid size-[34px] cursor-pointer place-items-center rounded-[10px] bg-primary text-white hover:bg-primary-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field disabled:cursor-default disabled:bg-[#e6ebf0] disabled:text-[#5b6874] min-[1700px]:size-[42px]"
          >
            <ArrowRight aria-hidden className="size-[18px] rtl:rotate-180" />
          </button>
        </div>
        <p
          key={said.tone}
          role={said.tone === 'bad' ? 'alert' : 'status'}
          className={cn(
            'm-0 min-h-[49px] w-[360px] pt-[9px] text-center text-[14.5px] leading-5 font-medium min-[1700px]:text-[17px]',
            said.tone === 'bad' && 'font-semibold text-[#9c1c12]',
            said.tone === 'good' && 'font-semibold text-[#14603a]',
          )}
        >
          {said.text}
        </p>
        <div className="mt-1 flex gap-2">
          <button type="button" className={quiet} onClick={back}>
            {t('unlock.back')}
            <Key aria-hidden className="bg-white">
              Esc
            </Key>
          </button>
          <button
            type="button"
            aria-expanded={pad}
            className={quiet}
            onClick={() => {
              setPad(!pad);
              box.current?.focus();
            }}
          >
            {t(pad ? 'unlock.hidePad' : 'unlock.numberPad')}
          </button>
        </div>
      </div>
      {pad && (
        <div className="absolute start-full top-6 ms-6 grid w-[212px] grid-cols-3 gap-2 rounded-[22px] bg-[#ffffffdb] p-3 shadow-[0_10px_34px_rgb(40_56_72_/_0.14)]">
          {DIGITS.map((n) => (
            <button
              key={n}
              type="button"
              className={cn(padKey, 'border border-line bg-white hover:bg-[#f3f6f9]')}
              onClick={() => press(pin + n)}
            >
              {n}
            </button>
          ))}
          <button type="button" className={cn(padKey, 'text-sm')} onClick={() => press('')}>
            {t('unlock.padClear')}
          </button>
          <button
            type="button"
            className={cn(padKey, 'border border-line bg-white hover:bg-[#f3f6f9]')}
            onClick={() => press(`${pin}0`)}
          >
            0
          </button>
          <button
            type="button"
            aria-label={t('unlock.padDelete')}
            className={padKey}
            onClick={() => press(pin.slice(0, -1))}
          >
            <Delete aria-hidden className="size-[22px] rtl:rotate-180" />
          </button>
        </div>
      )}
    </form>
  );
}
