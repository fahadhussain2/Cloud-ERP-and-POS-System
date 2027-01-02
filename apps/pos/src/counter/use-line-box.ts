import type { DomainErrorCode } from '@erp/domain';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

import { tryEdit } from '../bill/bill-state';
import { applyBox, type BoxEdit, type BoxField } from '../bill/line-box';
import type { OpenBill } from '../bill/open-bill';
import type { useOpenBill } from '../bill/use-open-bill';
import { follows, LINE_KEYS, pressOf, readBoxKey, SCAN_MS, types, type KeyRun } from './box-keys';

/** What a box needs from the screen (W2-59 part B). */
export interface LineBoxes {
  /** What is being typed, and where; null when no box holds anything unkept. */
  edit: BoxEdit | null;
  onChange: (at: { lineId: string; field: BoxField }, text: string, shown: string) => void;
  onKeyDown: (at: { lineId: string; field: BoxField }, e: KeyboardEvent<HTMLInputElement>) => void;
  onBlur: () => void;
}

/** A box's place on the page, for `P` and `Q`. */
export const boxId = (lineId: string, field: BoxField) => `line-${field}-${lineId}`;

/** The last box of its line: an item without a list price has nothing to discount. */
const lastBox = (lineId: string, field: BoxField) =>
  field === 'discount' ||
  (field === 'price' &&
    (document.getElementById(boxId(lineId, 'discount')) as HTMLInputElement | null)?.disabled === true);

/**
 * Typing in the boxes of the bill's lines (W2-59 part B, D-169). The text stays as typed while the cursor is in the box;
 * it becomes part of the bill when it is kept: on Enter, when the cursor leaves, or right before any other action
 * (`keep`, so a payment never misses a price typed a moment ago). Until then the screen shows what it would come to.
 */
export function useLineBox({
  bill,
  change,
  minorUnits,
  onKept,
  onProblem,
  toLines,
  toSearch,
  onEntered,
}: {
  /** The bill as kept. */
  bill: OpenBill | null;
  change: ReturnType<typeof useOpenBill>['change'];
  minorUnits: number;
  onKept: () => void;
  /** What is typed breaks a rule. */
  onProblem: (code: DomainErrorCode, field: BoxField) => void;
  /** The cursor goes to the lines (Enter, Esc). */
  toLines: () => void;
  /** The cursor goes to the search, with the keys of a scan if there were any. */
  toSearch: (keys: string | null) => void;
  /** Enter kept a price: it may need an approval. */
  onEntered: (lineId: string) => void;
}) {
  const now = useRef<(BoxEdit & { was: string }) | null>(null);
  const run = useRef<KeyRun | null>(null);
  /** What a letter opens, once the time in which a scan goes on is over. */
  const waiting = useRef<{ open: () => void; timer: ReturnType<typeof setTimeout> } | null>(null);
  const [edit, setEdit] = useState<BoxEdit | null>(null);
  const set = (next: (BoxEdit & { was: string }) | null) => {
    now.current = next;
    setEdit(next);
  };

  /** Puts what is typed on the bill; false when it breaks a rule (it stays in the box, and the message says why). */
  const keep = (): boolean => {
    const e = now.current;
    if (e === null) return true;
    if (e.text !== e.was) {
      const err = change((ob) => tryEdit(ob, (b) => applyBox(b, e, minorUnits)));
      if (err) {
        onProblem(err, e.field);
        return false;
      }
      onKept();
    }
    set(null);
    return true;
  };
  /** The same when the box can't wait: a value that can't be kept goes. */
  const settle = () => {
    if (!keep()) set(null);
    run.current = null;
  };

  const stopWaiting = () => {
    if (waiting.current) clearTimeout(waiting.current.timer);
    waiting.current = null;
  };
  /**
   * A letter did its work on the lines, or will (`open`, which a scan must not open): it may be the first key of a scan,
   * and the next key tells (W2-80, D-189).
   */
  const began = (e: KeyboardEvent<HTMLElement>, open?: () => void) => {
    stopWaiting();
    run.current = { before: '', keys: e.key, at: e.timeStamp };
    if (!open) return;
    const timer = setTimeout(() => {
      waiting.current = null;
      open();
    }, SCAN_MS);
    waiting.current = { open, timer };
  };
  const scanned = (keys: string) => {
    stopWaiting();
    settle();
    toSearch(keys);
  };
  /** A key on the lines while a letter's work is open: the rest of a scan goes to the search with it. True when used. */
  const goesOn = (e: KeyboardEvent<HTMLElement>): boolean => {
    if (!types(e)) return false;
    if (follows(run.current, e.timeStamp)) {
      e.preventDefault();
      scanned(run.current.keys + e.key);
      return true;
    }
    if (!waiting.current) return false;
    // A busy screen got to both keys at once: what the first one opens comes first, and this key is not for the lines.
    e.preventDefault();
    const { open } = waiting.current;
    stopWaiting();
    open();
    return true;
  };

  // A lock or a new screen in the middle of typing keeps it too.
  const last = useRef(settle);
  useLayoutEffect(() => {
    last.current = settle;
  });
  useEffect(
    () => () => {
      stopWaiting();
      last.current();
    },
    [],
  );

  const onKeyDown: LineBoxes['onKeyDown'] = ({ lineId, field }, e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!keep()) return e.currentTarget.select();
      toLines();
      if (field !== 'qty') onEntered(lineId);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      set(null);
      return toLines();
    }
    // Tab: quantity, price, discount; past either end the keys go where they are useful.
    if (e.key === 'Tab' && (e.shiftKey ? field === 'qty' : lastBox(lineId, field))) {
      e.preventDefault();
      settle();
      return e.shiftKey ? toLines() : toSearch(null);
    }
    const press = pressOf(e);
    if (press === null) return;
    const read = readBoxKey(run.current, press, LINE_KEYS[field]);
    if (read.kind === 'type') {
      run.current = read.run;
      return;
    }
    e.preventDefault();
    if (read.kind === 'ignore') return;
    const typed = now.current;
    set(typed !== null && read.keep !== null ? { ...typed, text: read.keep } : null);
    scanned(read.keys);
  };

  const typed = edit && bill ? tryEdit(bill, (b) => applyBox(b, edit, minorUnits)) : null;
  return {
    /** The bill with what is being typed on it, when that can be kept. */
    shown: typed?.ok ? typed.bill : bill,
    keep,
    settle,
    began,
    goesOn,
    boxes: {
      edit,
      onChange: (at, text, shown) => set({ ...at, text, was: now.current?.was ?? shown }),
      onKeyDown,
      onBlur: settle,
    } satisfies LineBoxes,
  };
}
