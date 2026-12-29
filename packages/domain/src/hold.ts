import { trimmedOrNull } from './desk-text';
import { can, type RoleGrant } from './permissions';

// Holding (parking) the open bill (POS-08, POS spec §17, W1-12). What becomes of it after that is in `held.ts`
// (W2-71): it is on every counter until it is billed or an owner deletes it, however many there are.

/** At most this many characters in a held bill's label. */
export const MAX_HOLD_LABEL_LENGTH = 40;

export type HoldProblem = 'not_permitted' | 'empty_bill' | 'label_too_long';

export type HoldCheck = { ok: true; label: string | null } | { ok: false; problem: HoldProblem };

/** May this person hold their open bill now, and with what label? The first problem found, in a fixed order. */
export function checkHold(input: {
  grants: readonly RoleGrant[];
  branchId: string;
  /** Lines on the open bill. */
  lineCount: number;
  label: string | null;
}): HoldCheck {
  if (!can(input.grants, 'pos.sale.hold', input.branchId)) return { ok: false, problem: 'not_permitted' };
  if (input.lineCount === 0) return { ok: false, problem: 'empty_bill' };
  const label = trimmedOrNull(input.label);
  if (label !== null && [...label].length > MAX_HOLD_LABEL_LENGTH)
    return { ok: false, problem: 'label_too_long' };
  return { ok: true, label };
}
