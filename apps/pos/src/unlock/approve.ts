import {
  can,
  canAcknowledgeVariance,
  canApprove,
  canApproveReturn,
  canDeleteHeld,
  canVoid,
  nextPinState,
  type ApprovalKind,
  type PinState,
  type ReturnApprovalKind,
  type RoleGrant,
} from '@erp/domain';

import { unlockableStaff, unlockers, type ApproverRule, type StaffUser } from './unlock';

export type { ApproverRule } from './unlock';

// An approval on the same screen (POS spec §10, PLT-07): the approver's own PIN, checked offline against their verifier
// like the manager unlock (§5). Wrong PINs count towards the approver's own lock. The seller may approve their own
// price when they hold the permission (owner answer 2 to W1-05).

export type ApproverResult = 'approved' | 'wrong' | 'approver_locked' | 'not_allowed';

// Who may approve, one rule per approval (W2-22): the PIN check below uses it, and so does the list the dialog offers,
// so the list never shows someone whose PIN would only end in "not allowed".

/** A price past the seller's limit, or below the floor (`canApprove`). The seller too, when they may (D-092). */
export const priceApprovers =
  (branchId: string | null, need: ApprovalKind, discountBp: number | null): ApproverRule =>
  (_, grants) =>
    canApprove(grants, branchId, need, discountBp);

/** Over a customer's credit limit or the offline cap: `pos.credit.over_limit`. */
export const creditApprovers =
  (branchId: string | null): ApproverRule =>
  (_, grants) =>
    can(grants, 'pos.credit.over_limit', branchId);

/** Labour Charges above the shop's limit (W2-39, answer 5): `pos.labour.over_limit`; the seller too, when they may. */
export const labourApprovers =
  (branchId: string | null): ApproverRule =>
  (_, grants) =>
    can(grants, 'pos.labour.over_limit', branchId);

/** A void: `pos.void` with a window other than `none` (`canVoid`). */
export const voidApprovers =
  (branchId: string): ApproverRule =>
  (_, grants) =>
    canVoid(grants, branchId) === null;

/** A return's approvals: every permission its needs take (`canApproveReturn`). */
export const returnApprovers =
  (branchId: string, kinds: readonly ReturnApprovalKind[]): ApproverRule =>
  (_, grants) =>
    canApproveReturn(grants, branchId, kinds);

/** Deleting a held bill, or taking one over from a counter with no contact (W2-71): `pos.held.delete`, an owner. */
export const heldOwners =
  (branchId: string): ApproverRule =>
  (_, grants) =>
    canDeleteHeld(grants, branchId);

/** A manager's *Try again* on a refused bill: `admin.devices`. */
export const pinManagers =
  (branchId: string | null): ApproverRule =>
  (_, grants) =>
    can(grants, 'admin.devices', branchId);

/** A drawer variance: `canAcknowledgeVariance`; the session's own cashier only when they may (the owner, D-130). */
export const varianceApprovers =
  (branchId: string | null, sessionCashierId: string): ApproverRule =>
  (approver, grants) =>
    canAcknowledgeVariance(grants, branchId, approver.id === sessionCashierId);

/** Cash given back for a voided bill: `pos.void`, never the session's cashier (D-111). */
export const voidCashApprovers =
  (branchId: string | null, sessionCashierId: string): ApproverRule =>
  (approver, grants) =>
    approver.id !== sessionCashierId && can(grants, 'pos.void', branchId);

/**
 * The people an approval offers: those with a PIN of their own (not a temporary one) whom `rule` lets approve, with
 * their grants on this counter (offline). Empty: nobody here may.
 */
export async function approversAmong(
  staff: readonly StaffUser[],
  grantsOf: (userId: string) => Promise<readonly RoleGrant[]>,
  rule: ApproverRule,
): Promise<StaffUser[]> {
  const people = unlockableStaff(staff).filter((u) => !u.pinMustChange);
  const grants = await Promise.all(people.map((u) => grantsOf(u.id)));
  return people.filter((u, i) => rule(u, grants[i]!));
}

/** Somebody an approval offers. `locked`: too many wrong PINs on this counter, until a manager unlocks them. */
export interface Approver extends StaffUser {
  locked: boolean;
}

/** `approversAmong` with the grants and the locks of this counter. */
export async function approversHere(
  counter: {
    grants(userId: string): Promise<RoleGrant[]>;
    getPinState(userId: string): Promise<PinState>;
  },
  staff: readonly StaffUser[],
  rule: ApproverRule,
): Promise<Approver[]> {
  const people = await approversAmong(staff, (id) => counter.grants(id), rule);
  const pins = await Promise.all(people.map((u) => counter.getPinState(u.id)));
  return people.map((u, i) => ({ ...u, locked: pins[i]!.locked }));
}

export { unlockers };

export async function checkApprover(opts: {
  approver: StaffUser;
  approverState: PinState;
  approverGrants: readonly RoleGrant[];
  branchId: string | null;
  need: ApprovalKind;
  discountBp: number | null;
  pin: string;
  verify: (verifier: string, pin: string) => Promise<boolean>;
}): Promise<{ result: ApproverResult; approverState: PinState }> {
  return checkStaffPin({
    ...opts,
    rule: priceApprovers(opts.branchId, opts.need, opts.discountBp),
  });
}

/** Going over a customer's credit limit or the offline cap (POS spec §15, D-013): `pos.credit.over_limit` here. */
export function checkCreditApprover(opts: {
  approver: StaffUser;
  approverState: PinState;
  approverGrants: readonly RoleGrant[];
  branchId: string | null;
  pin: string;
  verify: (verifier: string, pin: string) => Promise<boolean>;
}): Promise<{ result: ApproverResult; approverState: PinState }> {
  return checkStaffPin({ ...opts, rule: creditApprovers(opts.branchId) });
}

/** Labour Charges above the shop's limit (W2-39): `pos.labour.over_limit` here. */
export function checkLabourApprover(opts: {
  approver: StaffUser;
  approverState: PinState;
  approverGrants: readonly RoleGrant[];
  branchId: string | null;
  pin: string;
  verify: (verifier: string, pin: string) => Promise<boolean>;
}): Promise<{ result: ApproverResult; approverState: PinState }> {
  return checkStaffPin({ ...opts, rule: labourApprovers(opts.branchId) });
}

/** A void (POS spec §18, W1-12): `pos.void` here with a window other than `none` (`canVoid`). */
export function checkVoidApprover(opts: {
  approver: StaffUser;
  approverState: PinState;
  approverGrants: readonly RoleGrant[];
  branchId: string;
  pin: string;
  verify: (verifier: string, pin: string) => Promise<boolean>;
}): Promise<{ result: ApproverResult; approverState: PinState }> {
  return checkStaffPin({ ...opts, rule: voidApprovers(opts.branchId) });
}

/**
 * A return's approval (POS spec §19, D-051, W1-13): every permission its needs take here (`canApproveReturn`), e.g.
 * `pos.return.no_receipt` without a receipt, or `pos.override.approve` for a refund by transfer.
 */
export function checkReturnApprover(opts: {
  approver: StaffUser;
  approverState: PinState;
  approverGrants: readonly RoleGrant[];
  branchId: string;
  kinds: readonly ReturnApprovalKind[];
  pin: string;
  verify: (verifier: string, pin: string) => Promise<boolean>;
}): Promise<{ result: ApproverResult; approverState: PinState }> {
  return checkStaffPin({ ...opts, rule: returnApprovers(opts.branchId, opts.kinds) });
}

/** An owner for a held bill (POS spec §17, W2-71): `pos.held.delete` here. */
export function checkHeldApprover(opts: {
  approver: StaffUser;
  approverState: PinState;
  approverGrants: readonly RoleGrant[];
  branchId: string;
  pin: string;
  verify: (verifier: string, pin: string) => Promise<boolean>;
}): Promise<{ result: ApproverResult; approverState: PinState }> {
  return checkStaffPin({ ...opts, rule: heldOwners(opts.branchId) });
}

/** A manager's *Try again* on a refused bill (POS spec §14, owner answer 4 to W1-07): `admin.devices` here. */
export function checkManager(opts: {
  approver: StaffUser;
  approverState: PinState;
  approverGrants: readonly RoleGrant[];
  branchId: string | null;
  pin: string;
  verify: (verifier: string, pin: string) => Promise<boolean>;
}): Promise<{ result: ApproverResult; approverState: PinState }> {
  return checkStaffPin({ ...opts, rule: pinManagers(opts.branchId) });
}

/**
 * A manager acknowledging a drawer variance at the close (CSH-07, owner answer 1 to W1-11): `cash.variance.approve`,
 * and never the session's own cashier (PRD §4), unless the owner (W2-22, D-130).
 */
export function checkVarianceApprover(opts: {
  approver: StaffUser;
  approverState: PinState;
  approverGrants: readonly RoleGrant[];
  branchId: string | null;
  sessionCashierId: string;
  pin: string;
  verify: (verifier: string, pin: string) => Promise<boolean>;
}): Promise<{ result: ApproverResult; approverState: PinState }> {
  return checkStaffPin({ ...opts, rule: varianceApprovers(opts.branchId, opts.sessionCashierId) });
}

/**
 * Giving back cash taken for a voided bill (W1-23, D-111, owner answer 1): someone who may void (`pos.void`), never
 * the session's cashier.
 */
export function checkVoidCashApprover(opts: {
  approver: StaffUser;
  approverState: PinState;
  approverGrants: readonly RoleGrant[];
  branchId: string | null;
  sessionCashierId: string;
  pin: string;
  verify: (verifier: string, pin: string) => Promise<boolean>;
}): Promise<{ result: ApproverResult; approverState: PinState }> {
  return checkStaffPin({ ...opts, rule: voidCashApprovers(opts.branchId, opts.sessionCashierId) });
}

async function checkStaffPin(opts: {
  approver: StaffUser;
  approverState: PinState;
  approverGrants: readonly RoleGrant[];
  rule: ApproverRule;
  pin: string;
  verify: (verifier: string, pin: string) => Promise<boolean>;
}): Promise<{ result: ApproverResult; approverState: PinState }> {
  const { approver, approverState } = opts;
  if (approverState.locked) return { result: 'approver_locked', approverState };
  if (approver.pinVerifier === null || unlockableStaff([approver]).length === 0)
    return { result: 'not_allowed', approverState };
  const checked = nextPinState(
    approverState,
    (await opts.verify(approver.pinVerifier, opts.pin)) ? 'correct' : 'wrong',
  );
  if (checked.result === 'wrong') return { result: 'wrong', approverState: checked.state };
  if (checked.result === 'locked') return { result: 'approver_locked', approverState: checked.state };
  // A right PIN, but not someone who may: a temporary PIN not yet replaced, or no permission in this branch.
  if (approver.pinMustChange || !opts.rule(approver, opts.approverGrants))
    return { result: 'not_allowed', approverState: checked.state };
  return { result: 'approved', approverState: checked.state };
}
