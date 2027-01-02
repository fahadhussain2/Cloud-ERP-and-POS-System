import type { KeyboardEvent } from 'react';

import type { BoxField } from '../bill/line-box';

// A key pressed while the cursor is in one of the bill's boxes (W2-59 part B, D-169): a line's quantity, price or
// discount, or the walk-in's phone. A scan must never land there: a shop code starts with letters, a maker's barcode
// has 8 or more digits, and a scanner sends its keys faster than anyone types. It goes to the search instead, and the
// box stays as it was before the scan, with whatever the person had typed. The bill's note takes letters and digits
// alike, so there only the speed tells a scan, once its Enter has come (W2-75, D-184). Q, P and D do their work on the
// bill lines at once; the key after one of them tells whether it began a scan (W2-80, D-189).

/** Keys closer together than a person types (ms). */
export const SCAN_MS = 50;
/** More digits than this in one run are a barcode. */
const RUN_DIGITS = 7;
/** As many keys as this in one run, with their Enter, are a scan (the note). */
const SCAN_KEYS = 4;

/** Keys that came one right after another, and what the box showed before the first of them. */
export interface KeyRun {
  before: string;
  keys: string;
  at: number;
}

export interface BoxRules {
  /** The keys this box takes. */
  own: RegExp;
  /** The most digits its text can have, however slowly they come. */
  maxDigits: number;
  /** A line's box: Q, P and D go on from it. */
  letters?: boolean;
}

/** A box of the line, or the bill's discount. */
export type LineKey = BoxField | 'bill';
const LETTERS: Readonly<Record<string, BoxField>> = { q: 'qty', p: 'price', d: 'discount' };

/** Where a letter goes on the bill's lines and in their boxes (W2-80, D-189): `Shift+D` is the bill's discount. */
export const lineKey = (key: string, shift: boolean): LineKey | null => {
  const to = LETTERS[key.toLowerCase()] ?? null;
  return to === 'discount' && shift ? 'bill' : to;
};

export type BoxKey =
  | { kind: 'type'; run: KeyRun }
  /** A sign that means nothing in this box. */
  | { kind: 'ignore' }
  | { kind: 'go'; to: LineKey }
  /** A scan: the box goes back to `keep` (null: to what it was before anything was typed), the search takes `keys`. */
  | { kind: 'scan'; keep: string | null; keys: string };

export interface Press {
  key: string;
  shift?: boolean;
  /** When the key was pressed (the event's own time, so a busy screen doesn't change it). */
  at: number;
  /** What the box shows. */
  text: string;
  /** What of it stays: without the selected part, which the key replaces. */
  rest: string;
}

/** A price has at most 7 digits: Rs 9,999,999. */
export const LINE_KEYS: Readonly<Record<BoxField, BoxRules>> = {
  qty: { own: /[0-9.]/, maxDigits: 7, letters: true },
  price: { own: /[0-9.,]/, maxDigits: 7, letters: true },
  discount: { own: /[0-9.,%]/, maxDigits: 7, letters: true },
};
export const PHONE_KEYS: BoxRules = { own: /[0-9+\-() ]/, maxDigits: Infinity };

const digits = (text: string) => text.replace(/\D/g, '').length;
/** Whether a key pressed at `at` came right after the run's last one. */
export const follows = (run: KeyRun | null, at: number): run is KeyRun =>
  run !== null && at - run.at < SCAN_MS;

/** The run with this key: it goes on when the key came right after the last one, else a new one starts. */
export const runWith = (run: KeyRun | null, { key, at, text }: Pick<Press, 'key' | 'at' | 'text'>): KeyRun =>
  follows(run, at) ? { before: run.before, keys: run.keys + key, at } : { before: text, keys: key, at };

/** At Enter in the note: the scan it ends, and what the note was before it; null when a person typed. */
export const scanEnded = (run: KeyRun | null, at: number): { before: string; keys: string } | null =>
  follows(run, at) && [...run.keys].length >= SCAN_KEYS ? { before: run.before, keys: run.keys } : null;

export function readBoxKey(run: KeyRun | null, press: Press, rules: BoxRules): BoxKey {
  const { key, at, rest } = press;
  const goesOn = follows(run, at);
  const now = runWith(run, press);
  const scan: BoxKey = { kind: 'scan', keep: now.before, keys: now.keys };
  const to = rules.letters && !goesOn ? lineKey(key, press.shift ?? false) : null;
  if (to !== null) return { kind: 'go', to };
  // Its own letter, or one that began the run and moved the cursor here.
  if (/\p{L}/u.test(now.keys)) return scan;
  // A dash inside a run of keys is part of a code (04465-02220); on its own it is a slip.
  if (!rules.own.test(key)) return goesOn ? scan : { kind: 'ignore' };
  if (digits(now.keys) > RUN_DIGITS) return scan;
  if (digits(rest + key) > rules.maxDigits) return { kind: 'scan', keep: null, keys: rest + key };
  return { kind: 'type', run: now };
}

/** A key that types something: not Enter, an arrow or a shortcut. */
export const types = (e: KeyboardEvent<HTMLElement>) =>
  [...e.key].length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;

/** The press, or null for a key that types nothing. */
export function pressOf(e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): Press | null {
  if (!types(e)) return null;
  const { value, selectionStart, selectionEnd } = e.currentTarget;
  const rest = value.slice(0, selectionStart ?? value.length) + value.slice(selectionEnd ?? value.length);
  return { key: e.key, shift: e.shiftKey, at: e.timeStamp, text: value, rest };
}
