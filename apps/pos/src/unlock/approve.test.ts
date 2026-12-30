import { ROLE_TEMPLATES, type RoleGrant, type RoleTemplateKey } from '@erp/domain';
import { describe, expect, it } from 'vitest';

import {
  approversAmong,
  checkApprover,
  checkCreditApprover,
  checkHeldApprover,
  checkManager,
  checkVarianceApprover,
  creditApprovers,
  heldOwners,
  pinManagers,
  priceApprovers,
  returnApprovers,
  unlockers,
  varianceApprovers,
  voidApprovers,
  voidCashApprovers,
  type ApproverRule,
} from './approve';
import type { StaffUser } from './unlock';

// An approver's PIN on the same screen (POS spec §10, PLT-07), checked offline like the manager unlock (§5).

const person = (over: Partial<StaffUser> = {}): StaffUser => ({
  id: 'm1',
  fullName: 'Tariq',
  shortCode: '41',
  pinVerifier: 'pin:4321',
  pinMustChange: false,
  status: 'active',
  deletedAt: null,
  ...over,
});
const verify = (verifier: string, pin: string) => Promise.resolve(verifier === `pin:${pin}`);
const open = { failures: 0, locked: false };
const role = (template: RoleTemplateKey, branchId: string | null = null): RoleGrant => ({
  ...ROLE_TEMPLATES[template],
  branchId,
});
const check = (over: Partial<Parameters<typeof checkApprover>[0]> = {}) =>
  checkApprover({
    approver: person(),
    approverState: open,
    approverGrants: [role('manager')],
    branchId: 'b1',
    need: 'below_floor',
    discountBp: 1725,
    pin: '4321',
    verify,
    ...over,
  });

describe('an approval by PIN', () => {
  it("a manager's right PIN approves below the floor, and clears their earlier mistakes", async () => {
    expect(await check({ approverState: { failures: 2, locked: false } })).toEqual({
      result: 'approved',
      approverState: open,
    });
  });

  it('a wrong PIN counts towards the approver’s own lock; the 5th locks them', async () => {
    let approverState = open;
    for (let i = 1; i <= 5; i++) {
      const r = await check({ pin: '0000', approverState });
      approverState = r.approverState;
      expect(r.result).toBe(i < 5 ? 'wrong' : 'approver_locked');
    }
    expect(approverState).toEqual({ failures: 5, locked: true });
    expect((await check({ approverState })).result).toBe('approver_locked');
  });

  it("a salesman's right PIN is refused (no pos.price.below_floor)", async () => {
    expect(await check({ approverGrants: [role('salesman')] })).toEqual({
      result: 'not_allowed',
      approverState: open,
    });
  });

  it('a manager role for another branch is refused', async () => {
    expect((await check({ approverGrants: [role('manager', 'b2')] })).result).toBe('not_allowed');
  });

  it('a temporary PIN not yet replaced is refused', async () => {
    expect((await check({ approver: person({ pinMustChange: true }) })).result).toBe('not_allowed');
  });

  it('someone without a PIN, or no longer active, is refused without counting', async () => {
    expect(await check({ approver: person({ pinVerifier: null }) })).toEqual({
      result: 'not_allowed',
      approverState: open,
    });
    expect((await check({ approver: person({ status: 'disabled' }) })).result).toBe('not_allowed');
  });

  it('past the seller’s limit: the approver’s own limit must cover the discount', async () => {
    const limited: RoleGrant = {
      permissions: ['pos.override.approve'],
      limits: { maxDiscountBp: 1000, voidWindow: 'none' },
      branchId: null,
    };
    expect((await check({ need: 'below_list', discountBp: 1000, approverGrants: [limited] })).result).toBe(
      'approved',
    );
    expect((await check({ need: 'below_list', discountBp: 1001, approverGrants: [limited] })).result).toBe(
      'not_allowed',
    );
  });
});

describe("a manager's Try again on a refused bill (POS spec §14, W1-07)", () => {
  const manager = (over: Partial<Parameters<typeof checkManager>[0]> = {}) =>
    checkManager({
      approver: person(),
      approverState: open,
      approverGrants: [role('manager')],
      branchId: 'b1',
      pin: '4321',
      verify,
      ...over,
    });

  it('a manager with admin.devices here may; a salesman or another branch’s manager may not', async () => {
    expect((await manager()).result).toBe('approved');
    expect((await manager({ approverGrants: [role('salesman')] })).result).toBe('not_allowed');
    expect((await manager({ approverGrants: [role('manager', 'b2')] })).result).toBe('not_allowed');
  });

  it('a wrong PIN counts towards the manager’s own lock', async () => {
    expect(await manager({ pin: '0000' })).toEqual({
      result: 'wrong',
      approverState: { failures: 1, locked: false },
    });
  });
});

describe('going over a credit limit or the offline cap (POS spec §15, W1-09)', () => {
  const credit = (over: Partial<Parameters<typeof checkCreditApprover>[0]> = {}) =>
    checkCreditApprover({
      approver: person(),
      approverState: open,
      approverGrants: [role('manager')],
      branchId: 'b1',
      pin: '4321',
      verify,
      ...over,
    });

  it('a manager (pos.credit.over_limit) may; a salesman or a cashier may not', async () => {
    expect((await credit()).result).toBe('approved');
    expect((await credit({ approverGrants: [role('salesman')] })).result).toBe('not_allowed');
    expect((await credit({ approverGrants: [role('cashier')] })).result).toBe('not_allowed');
    expect((await credit({ approverGrants: [role('manager', 'b2')] })).result).toBe('not_allowed');
  });

  it('a wrong PIN counts towards the approver’s own lock', async () => {
    expect((await credit({ pin: '0000' })).approverState).toEqual({ failures: 1, locked: false });
  });
});

describe('deleting a held bill, or taking one over from a counter with no contact (POS spec §17, W2-71)', () => {
  const held = (over: Partial<Parameters<typeof checkHeldApprover>[0]> = {}) =>
    checkHeldApprover({
      approver: person(),
      approverState: open,
      approverGrants: [role('owner')],
      branchId: 'b1',
      pin: '4321',
      verify,
      ...over,
    });

  it('an owner (pos.held.delete) may; a manager, a salesman or a cashier may not', async () => {
    expect((await held()).result).toBe('approved');
    for (const other of ['manager', 'salesman', 'cashier'] as const)
      expect((await held({ approverGrants: [role(other)] })).result).toBe('not_allowed');
  });

  it('a wrong PIN counts towards the owner’s own lock', async () => {
    expect((await held({ pin: '0000' })).approverState).toEqual({ failures: 1, locked: false });
  });
});

// W2-22: each approval offers only who may approve it, by the same rule as its PIN check.
describe('who an approval offers (W2-22)', () => {
  const OWNER = person({ id: 'o1', fullName: 'Owner' });
  const MANAGER = person({ id: 'm1', fullName: 'Manager' });
  const CASHIER = person({ id: 'c1', fullName: 'Cashier' });
  const SALESMAN = person({ id: 's1', fullName: 'Salesman' });
  const ROLES: Record<string, RoleGrant[]> = {
    o1: [role('owner')],
    m1: [role('manager')],
    c1: [role('cashier')],
    s1: [role('salesman')],
  };
  const everyone = [OWNER, MANAGER, CASHIER, SALESMAN];
  const offered = async (rule: ApproverRule, staff = everyone) =>
    (await approversAmong(staff, (id) => Promise.resolve(ROLES[id] ?? []), rule)).map((u) => u.fullName);

  it('below the floor, credit over the limit, a void, a no-receipt return and a refund by transfer: owner and manager', async () => {
    for (const rule of [
      priceApprovers('b1', 'below_floor', null),
      creditApprovers('b1'),
      voidApprovers('b1'),
      returnApprovers('b1', ['no_receipt_return']),
      returnApprovers('b1', ['refund_transfer']),
      pinManagers('b1'),
    ])
      expect(await offered(rule)).toEqual(['Manager', 'Owner']);
  });

  it('a held bill: the owner only (W2-71)', async () => {
    expect(await offered(heldOwners('b1'))).toEqual(['Owner']);
  });

  it('past the seller’s limit: whoever has pos.override.approve and a limit that covers it, the seller too', async () => {
    const small: RoleGrant = { ...role('manager'), limits: { maxDiscountBp: 500, voidWindow: 'none' } };
    const roles: Record<string, RoleGrant[]> = { ...ROLES, m1: [small] };
    const among = async (discountBp: number) =>
      (
        await approversAmong(
          everyone,
          (id) => Promise.resolve(roles[id] ?? []),
          priceApprovers('b1', 'below_list', discountBp),
        )
      ).map((u) => u.fullName);
    expect(await among(400)).toEqual(['Manager', 'Owner']);
    expect(await among(1000)).toEqual(['Owner']);
  });

  it('a drawer variance: the owner on their own session too, a manager only on someone else’s (D-130)', async () => {
    expect(await offered(varianceApprovers('b1', 'c1'))).toEqual(['Manager', 'Owner']);
    expect(await offered(varianceApprovers('b1', 'm1'))).toEqual(['Owner']);
    expect(await offered(varianceApprovers('b1', 'o1'))).toEqual(['Manager', 'Owner']);
  });

  it('cash given back for a voided bill and a manager unlock: never the session’s cashier, or the locked person', async () => {
    expect(await offered(voidCashApprovers('b1', 'o1'))).toEqual(['Manager']);
    expect(await offered(unlockers('b1', 'm1'))).toEqual(['Owner']);
  });

  it('nobody: an empty list; a temporary PIN or no PIN is never offered', async () => {
    expect(await offered(creditApprovers('b1'), [CASHIER, SALESMAN])).toEqual([]);
    expect(
      await offered(creditApprovers('b1'), [
        person({ id: 'm1', pinMustChange: true }),
        person({ id: 'o1', pinVerifier: null }),
      ]),
    ).toEqual([]);
  });

  it("the owner's PIN acknowledges their own session's variance; a manager's is refused (D-130)", async () => {
    const own = (approver: StaffUser) =>
      checkVarianceApprover({
        approver,
        approverState: open,
        approverGrants: ROLES[approver.id]!,
        branchId: 'b1',
        sessionCashierId: approver.id,
        pin: '4321',
        verify,
      });
    expect((await own(OWNER)).result).toBe('approved');
    expect((await own(MANAGER)).result).toBe('not_allowed');
  });
});
