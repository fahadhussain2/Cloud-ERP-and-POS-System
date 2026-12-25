import {
  QTY_SCALE,
  qty,
  type BillReturnLine,
  type Qty,
  type ReturnCondition,
  type ReturnReason,
} from '@erp/domain';

import { parseQuantity } from '../bill/bill-state';

// What is marked to come back in the return pop-up (W2-59 part E, D-169, POS spec §19): the text in a line's box, what
// it means while it is typed, and a marked return as marks again. The refunds and the refusals are the domain's.

export interface Mark {
  /** As typed. */
  qty: string;
  reason: ReturnReason;
  condition: ReturnCondition;
  note: string;
}
/** The largest quantity of a line (`addReturn`). */
const MOST = qty(9_999_000);
export const NO_MARK: Mark = { qty: '', reason: 'wrong_part', condition: 'resellable', note: '' };

/** What a box says: nothing comes back, so many do, or why it can't be. */
export type Back =
  | { kind: 'none' }
  | { kind: 'ok'; qty: Qty }
  /** More than can still come back. */
  | { kind: 'over'; qty: Qty }
  /** A part of something sold whole. */
  | { kind: 'part'; qty: Qty }
  /** Not a quantity. */
  | { kind: 'bad' };

/** `left` is what can still come back; null without a receipt, where nothing says so. */
export function readBack(text: string, left: Qty | null, allowsFraction: boolean): Back {
  // On the way to 0.5 or 1.5 nothing is wrong yet.
  const typed = text.trim().replace(/\.$/, '');
  if (/^[0.]*$/.test(typed)) return { kind: 'none' };
  const q = parseQuantity(typed);
  if (typeof q === 'string') return { kind: 'bad' };
  if (q > (left ?? MOST)) return { kind: 'over', qty: q };
  if (!allowsFraction && q % QTY_SCALE !== 0) return { kind: 'part', qty: q };
  return { kind: 'ok', qty: q };
}

/** A quantity as somebody types it: 2, 1.5. No grouping, whatever the locale. */
export const typedQty = (q: Qty): string => {
  const rest = q % QTY_SCALE;
  return `${(q - rest) / QTY_SCALE}${rest === 0 ? '' : `.${String(rest).padStart(3, '0').replace(/0+$/, '')}`}`;
};

/** One more or one less than what a box says, never past what is left; nothing is an empty box. */
export function stepBack(back: Back, by: 1 | -1, left: Qty | null): string {
  const now = 'qty' in back ? back.qty : 0;
  const next = Math.min(Math.max(now + by * QTY_SCALE, 0), left ?? MOST);
  return next === 0 ? '' : typedQty(qty(next));
}

/** A returned line on the bill, as the mark it was. */
export const markOf = (l: BillReturnLine): Mark => ({
  qty: typedQty(l.qty),
  reason: l.reason,
  condition: l.condition,
  note: l.note ?? '',
});
