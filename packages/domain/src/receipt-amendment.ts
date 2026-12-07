import { divRound } from './exact';

// Amending or cancelling a posted goods receipt (W2-31, D-143, posting rules §5.1a). A posted receipt never changes
// (rule 3): a new version replaces it, and the books take only the difference, item by item. These are pure: the
// posting computes the entry from `receiptVersionChanges`, the screen shows the same changes, and the API refuses what
// `amendmentProblems` finds.

/** A version's line as it was posted: quantity in thousandths, its net value in paisa (the bill discount in it). */
export interface VersionLine {
  itemId: string;
  qty: number;
  value: number;
}

/** One item's change from the old version to the new (both summed over the item's lines). */
export interface ItemChange {
  itemId: string;
  before: { qty: number; value: number };
  after: { qty: number; value: number };
  /** The pieces in both versions. */
  kept: number;
  /** Pieces taken away, at the old version's own value (the old line's own cost). */
  removed: { qty: number; value: number };
  /** Pieces added, at the new version's value. */
  added: { qty: number; value: number };
  /** The kept pieces' value in the new version less in the old: a cost change. */
  costChange: number;
}

/** `value × part ÷ whole`, half away from zero; the whole value when the part is all of it. */
const share = (value: number, part: number, whole: number): number =>
  part === whole ? value : Number(divRound(BigInt(value) * BigInt(part), BigInt(whole)));

function summed(lines: readonly VersionLine[]): Map<string, { qty: number; value: number }> {
  const out = new Map<string, { qty: number; value: number }>();
  for (const l of lines) {
    const s = out.get(l.itemId) ?? { qty: 0, value: 0 };
    out.set(l.itemId, { qty: s.qty + l.qty, value: s.value + l.value });
  }
  return out;
}

/**
 * Each item that changed between two versions of a receipt: the old version's items first, in their order, then the
 * items only the new one has. Old value − removed + cost change + added = new value, exactly.
 */
export function receiptVersionChanges(
  before: readonly VersionLine[],
  after: readonly VersionLine[],
): ItemChange[] {
  const old = summed(before);
  const now = summed(after);
  const out: ItemChange[] = [];
  for (const itemId of new Set([...old.keys(), ...now.keys()])) {
    const b = old.get(itemId) ?? { qty: 0, value: 0 };
    const a = now.get(itemId) ?? { qty: 0, value: 0 };
    if (b.qty === a.qty && b.value === a.value) continue;
    const kept = Math.min(b.qty, a.qty);
    const oldKept = kept === 0 ? 0 : share(b.value, kept, b.qty);
    const newKept = kept === 0 ? 0 : share(a.value, kept, a.qty);
    out.push({
      itemId,
      before: b,
      after: a,
      kept,
      removed: { qty: b.qty - kept, value: b.value - oldKept },
      added: { qty: a.qty - kept, value: a.value - newKept },
      costChange: newKept - oldKept,
    });
  }
  return out;
}

export type AmendmentProblem =
  | 'replaced'
  | 'cancelled'
  | 'date_locked'
  | 'reason_required'
  | 'use_cancel'
  | 'has_returns'
  | 'below_returned'
  | 'not_on_hand';

export interface AmendmentCheckInput {
  kind: 'amend' | 'cancel';
  /** The number of the later version that already replaces it; null while it is current. */
  replacedBy: string | null;
  /** It is itself a cancellation. */
  cancelled: boolean;
  /** Its date is on or before the lock date. */
  locked: boolean;
  reason: string | null;
  /** The new version has no lines (an amendment). */
  linesEmpty: boolean;
  changes: readonly ItemChange[];
  /** Pieces sent back to the supplier from every version of the receipt, by item, in thousandths. */
  returned: Readonly<Record<string, number>>;
  /** Pieces at the receipt's location now, by item, in thousandths. */
  onHand: Readonly<Record<string, number>>;
}

export interface AmendmentRefusal {
  problem: AmendmentProblem;
  itemId: string | null;
  /** below_returned: what was returned. */
  returned?: number;
  /** not_on_hand: what the location holds. */
  onHand?: number;
}

/**
 * Why a receipt can't be amended or cancelled as asked, in a fixed order (see the golden file); empty = it may. Owner
 * answer 1: taking away more pieces than the location holds is refused, so stock never shows a false negative.
 */
export function amendmentProblems(input: AmendmentCheckInput): AmendmentRefusal[] {
  const out: AmendmentRefusal[] = [];
  const header = (problem: AmendmentProblem) => out.push({ problem, itemId: null });
  if (input.replacedBy !== null) header('replaced');
  if (input.cancelled) header('cancelled');
  if (input.locked) header('date_locked');
  if ((input.reason ?? '').trim() === '') header('reason_required');
  if (input.kind === 'amend' && input.linesEmpty) header('use_cancel');
  if (input.kind === 'cancel' && Object.values(input.returned).some((q) => q > 0)) header('has_returns');
  for (const c of input.changes) {
    const returned = input.returned[c.itemId] ?? 0;
    if (input.kind === 'amend' && c.after.qty < returned)
      out.push({ problem: 'below_returned', itemId: c.itemId, returned });
    const onHand = input.onHand[c.itemId] ?? 0;
    if (c.removed.qty > 0 && c.removed.qty > onHand)
      out.push({ problem: 'not_on_hand', itemId: c.itemId, onHand });
  }
  return out;
}

export type ReturnAmendmentCheckInput = Omit<AmendmentCheckInput, 'changes' | 'returned' | 'onHand'>;

/**
 * Why a posted purchase return can't be amended or cancelled as asked (W2-34, D-144), in a receipt's order; empty = it
 * may. A return has no stock check of its own (owner answer 4: more than the location holds posts as a return does,
 * flagged); the receipt-line limit is the return's own check (`more_than_received`).
 */
export function returnAmendmentProblems(input: ReturnAmendmentCheckInput): AmendmentRefusal[] {
  return amendmentProblems({ ...input, changes: [], returned: {}, onHand: {} });
}
