import { cn } from '@erp/ui';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import type { StaffUser } from '../unlock/unlock';
import { byCode, isArrow, matching, moveTile } from './find-staff';
import { PersonTile } from './PersonTile';

/** What was typed and left is forgotten, or the next person's short code would be added to it. */
const FORGET_MS = 10_000;

/**
 * The staff as tiles (W2-67, POS spec §5). The keys work wherever the cursor is: the arrows and Enter, a short code, or
 * the first letters of a name, which leave the matching tiles bright.
 */
export function StaffTiles({
  staff,
  colourOf,
  startOn,
  paused,
  onPick,
}: {
  staff: StaffUser[];
  colourOf: (u: StaffUser) => string;
  /** Who is chosen at first: the last to use this counter. */
  startOn: string | null;
  /** Something else has the keys (Counter health). */
  paused: boolean;
  /** `from`: where the person's tile was, for it to glide from. */
  onPick: (u: StaffUser, from: DOMRect | null) => void;
}) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState('');
  const [chosen, setChosen] = useState(startOn);
  const list = useRef<HTMLUListElement>(null);
  const bright = matching(staff, typed);
  const nobody = bright.length === 0;
  const isBright = (u: StaffUser) => nobody || bright.includes(u);

  const tileOf = (id: string) =>
    list.current?.querySelector<HTMLElement>(`[data-person="${CSS.escape(id)}"]`);
  const pick = (u: StaffUser) =>
    onPick(u, tileOf(u.id)?.querySelector('span')?.getBoundingClientRect() ?? null);

  const type = (text: string) => {
    const named = byCode(staff, text);
    if (named) return pick(named);
    setTyped(text);
    setChosen(text.trim() === '' ? startOn : (matching(staff, text)[0]?.id ?? null));
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    if (isArrow(e.key)) {
      e.preventDefault();
      const at = staff.findIndex((u) => u.id === chosen);
      const to = nobody ? undefined : staff[moveTile(staff.map(isBright), at, e.key)];
      if (to) setChosen(to.id);
      return;
    }
    if (e.key === 'Enter') {
      // A button that isn't a tile (the sync figures) keeps its own Enter.
      const button = (e.target as Element | null)?.closest?.('button');
      if (button && !list.current?.contains(button)) return;
      e.preventDefault();
      const who = byCode(staff, typed, true) ?? staff.find((u) => u.id === chosen);
      if (who) pick(who);
      else type('');
      return;
    }
    if (e.key === 'Escape' || e.key === 'Backspace') {
      if (typed === '') return;
      e.preventDefault();
      return type(e.key === 'Escape' ? '' : typed.slice(0, -1));
    }
    // A space goes on a name that has begun; before that it presses the button it is on.
    if ([...e.key].length !== 1 || (e.key === ' ' && typed === '')) return;
    e.preventDefault();
    type(typed + e.key);
  };
  useKeys(onKey, paused);

  useEffect(() => {
    if (typed === '') return;
    const timer = window.setTimeout(() => {
      setTyped('');
      setChosen(startOn);
    }, FORGET_MS);
    return () => window.clearTimeout(timer);
  }, [typed, startOn]);

  // The chosen tile has the keys too, so a screen reader says who it is.
  useLayoutEffect(() => {
    if (paused) return;
    const tile = chosen === null ? null : list.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (tile) tile.focus();
    else if (list.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }, [chosen, paused]);

  return (
    <div className="lock-in flex min-h-0 w-full flex-col items-center">
      <p role="status" className="m-0 h-7 flex-none text-lg leading-6 font-semibold min-[1700px]:text-xl">
        {typed !== '' && nobody ? t('unlock.noMatch') : typed}
      </p>
      <ul
        ref={list}
        className="m-0 flex min-h-0 w-[666px] max-w-full list-none flex-wrap justify-center gap-3 overflow-y-auto p-2 min-[1700px]:w-[846px]"
      >
        {staff.map((u) => (
          <li key={u.id}>
            <button
              type="button"
              data-person={u.id}
              tabIndex={u.id === chosen || (chosen === null && u === staff[0]) ? 0 : -1}
              aria-current={u.id === chosen ? 'true' : undefined}
              onClick={() => pick(u)}
              className={cn(
                'group flex h-[108px] scroll-my-2 w-[118px] cursor-pointer flex-col items-center justify-center gap-[7px] rounded-[20px] border-[1.5px] border-transparent px-1 outline-none hover:bg-[#f4f6f8] focus-visible:border-field aria-current:border-field aria-current:bg-white aria-current:shadow-[0_6px_18px_rgb(40_56_72_/_0.1)] min-[1700px]:h-[138px] min-[1700px]:w-[154px] min-[1700px]:gap-3',
                !isBright(u) && 'opacity-25',
              )}
            >
              <PersonTile
                name={u.fullName}
                colour={colourOf(u)}
                className="size-[58px] rounded-2xl text-[19px] group-aria-current:shadow-[0_0_0_3px_#fff,0_0_0_5.5px_var(--field)] min-[1700px]:size-[76px] min-[1700px]:text-[25px]"
              />
              <span
                title={u.fullName}
                className="max-w-full truncate text-sm leading-5 font-semibold min-[1700px]:text-[17px] min-[1700px]:leading-6"
              >
                {u.fullName}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Listens for keys anywhere on the page, with what the screen shows now. */
export function useKeys(onKey: (e: KeyboardEvent) => void, paused: boolean) {
  const now: RefObject<(e: KeyboardEvent) => void> = useRef(onKey);
  useLayoutEffect(() => {
    now.current = onKey;
  });
  // Before the paint, like the screen's phase in App: a key can come as soon as the tiles show.
  useLayoutEffect(() => {
    if (paused) return;
    const listen = (e: KeyboardEvent) => now.current(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, [paused]);
}
