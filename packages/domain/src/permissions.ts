// Permissions, role templates and limits (PRD §4, architecture §6.3, D-026, D-051, D-081).
// The POS (offline) and the API evaluate them with the same functions (CLAUDE.md rule 2).

/** Every permission there is. Routes and screens accept only these keys. */
export const PERMISSIONS = [
  // POS selling
  'pos.sale.create',
  'pos.sale.hold',
  // Deletes a held bill, or takes one that is open on a counter with no contact (W2-71, D-180): the owner's only.
  'pos.held.delete',
  'pos.price.below_floor',
  'pos.credit.sell',
  'pos.credit.over_limit',
  'pos.void',
  'pos.return.create',
  'pos.return.no_receipt',
  'pos.return.outside_policy',
  'pos.override.approve',
  // Labour Charges (W2-39, D-149; owner and manager): one line above the shop's limit (answer 5), and a refund of them
  // on a return. Any salesman adds them up to the limit with pos.sale.create (answer 2).
  'pos.labour.over_limit',
  'pos.return.labour',
  // The cost price (the last purchase price) on the counter's Stock position, hidden until C (W2-48, D-157): every
  // role (owner answer 6). The back office's costs, profit and stock value stay behind cost.view.
  'pos.cost.view',
  // Cash desk
  'cash.handover.receive',
  'cash.refund.pay',
  'cash.collection.receive',
  'cash.movement.create',
  'cash.session.close',
  'cash.variance.approve',
  // Acknowledges the variance of one's own session too (W2-22, D-130): the owner's only (through '*').
  'cash.variance.approve_own',
  // Customers (W1-22, D-109): add and edit customers (owner, manager, accountant)…
  'cust.edit',
  // …and set a customer's price tier and credit terms: the owner's only (owner answer 2), as for prices (D-104).
  'cust.terms.edit',
  // The fitters list in the back office (W2-39, answer 3): owner and manager.
  'fitters.edit',
  // Catalog and stock
  'cat.item.edit',
  'cat.price.edit',
  'cat.label.print',
  'inv.adjust',
  // Approves an adjustment whose losses are above the shop's limit (owner answer 3 to W1-18): the owner's only.
  'inv.adjust.approve',
  // Types a transfer; posting (or sending, or receiving) it needs inv.transfer.post (owner answer 2 to W1-18).
  'inv.transfer',
  'inv.transfer.post',
  'inv.count',
  // Correct a finalized bill in the back office by a new version (W2-50, D-159): owner and manager…
  'sales.bill.correct',
  // …and record that money a bank received anyway was given back by transfer: the owner's only (in no template).
  'sales.bill.correct_transfer',
  // Correct a return or exchange the same way (W2-54, D-164; answer 2: owner and manager, apart from bills).
  'sales.return.correct',
  // Purchasing
  'pur.order.create',
  'pur.receive',
  // Amends or cancels a posted goods receipt (W2-31, D-143; owner answer 2: owner and manager).
  'pur.receipt.amend',
  // Amends or cancels a posted purchase return (W2-34, D-144; owner answer 1: owner and manager).
  'pur.return.amend',
  'pur.reprice.propose',
  'pur.reprice.approve',
  // Accounting
  'acc.receipt.create',
  'acc.payment.create',
  'acc.expense.create',
  'acc.journal.post',
  'acc.period.close',
  // Moves the lock date back, with a reason (owner answer 5 to W1-19): the owner's only.
  'acc.period.reopen',
  // Adds and renames accounts and expense categories (owner answer 4 to W1-19).
  'acc.chart.edit',
  // Visibility and administration
  'cost.view',
  'reports.view',
  'reports.financial',
  // The owner's dashboard (W2-06, D-118): only the owner's template holds it (through '*').
  'dashboard.view',
  // Marks an exception reviewed or dismissed, with a note (owner answer 5 to W1-20): owner and manager.
  'exceptions.review',
  // Trace a bill (PLT-12, owner answer 1 to W1-20): the owner's only.
  'support.trace',
  'admin.users',
  'admin.roles',
  'admin.settings',
  'admin.devices',
  // Connects an AI app (ChatGPT, Claude) that reads the shop as this person (D-134): owner, manager, accountant, purchaser.
  'ai.connect',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const CATALOG = new Set<string>(PERMISSIONS);
export const isPermission = (value: string): value is Permission => CATALOG.has(value);

/**
 * How long after a sale it may still be voided (PRD W5, D-002). No window allows a void after the cash handover (owner
 * answer 1 to W1-12): `same_day` stays a valid value and is judged as `same_day_before_handover` (`canVoid`).
 */
export type VoidWindow = 'none' | 'same_day_before_handover' | 'same_day';
const VOID_WINDOWS: readonly VoidWindow[] = ['none', 'same_day_before_handover', 'same_day'];

export interface RoleLimits {
  /** Largest discount below list price without an override, in basis points; the floor price still applies. */
  maxDiscountBp: number;
  voidWindow: VoidWindow;
}

export interface RoleTemplate {
  /** `*` means every permission, including ones added later (Owner only). */
  permissions: readonly (Permission | '*')[];
  limits: RoleLimits;
}

export type RoleTemplateKey = 'owner' | 'manager' | 'cashier' | 'salesman' | 'purchaser' | 'accountant';

const SELL: Permission[] = ['pos.sale.create', 'pos.sale.hold', 'pos.credit.sell', 'pos.return.create'];
/** Every role sees the cost price on the counter (W2-48, D-157, owner answer 6). */
const COUNTER_COST: Permission = 'pos.cost.view';

/** The role templates from PRD §4. Tenants copy them into custom roles (PLT-06). */
export const ROLE_TEMPLATES: Readonly<Record<RoleTemplateKey, RoleTemplate>> = {
  owner: { permissions: ['*'], limits: { maxDiscountBp: 10_000, voidWindow: 'same_day_before_handover' } },
  manager: {
    permissions: [
      ...SELL,
      COUNTER_COST,
      'pos.price.below_floor',
      'pos.credit.over_limit',
      'pos.void',
      'pos.return.no_receipt',
      'pos.return.outside_policy',
      'pos.override.approve',
      'pos.labour.over_limit',
      'pos.return.labour',
      'sales.bill.correct',
      'sales.return.correct',
      'cash.variance.approve',
      'cust.edit',
      'fitters.edit',
      'cat.item.edit',
      // Not cat.price.edit: only the owner changes prices (owner answer 3 to W1-15).
      'cat.label.print',
      'inv.adjust',
      'inv.transfer',
      'inv.transfer.post',
      'inv.count',
      'pur.order.create',
      'pur.receive',
      'pur.receipt.amend',
      'pur.return.amend',
      'pur.reprice.approve',
      'cost.view',
      'reports.view',
      'exceptions.review',
      'admin.devices',
      'ai.connect',
    ],
    limits: { maxDiscountBp: 10_000, voidWindow: 'same_day_before_handover' },
  },
  cashier: {
    permissions: [
      ...SELL,
      COUNTER_COST,
      'cash.handover.receive',
      'cash.refund.pay',
      'cash.collection.receive',
      'cash.movement.create',
      'cash.session.close',
    ],
    limits: { maxDiscountBp: 10_000, voidWindow: 'none' },
  },
  // Discount down to the floor; returns on by default (D-051); no voids.
  salesman: { permissions: [...SELL, COUNTER_COST], limits: { maxDiscountBp: 10_000, voidWindow: 'none' } },
  purchaser: {
    permissions: [
      'pur.order.create',
      'pur.receive',
      'pur.reprice.propose',
      'cat.item.edit',
      'cat.label.print',
      'inv.transfer',
      'inv.count',
      'cost.view',
      COUNTER_COST,
      'reports.view',
      'ai.connect',
    ],
    limits: { maxDiscountBp: 0, voidWindow: 'none' },
  },
  accountant: {
    permissions: [
      'acc.receipt.create',
      'acc.payment.create',
      'acc.expense.create',
      'acc.journal.post',
      'acc.period.close',
      'acc.chart.edit',
      'cust.edit',
      'cost.view',
      COUNTER_COST,
      'reports.view',
      'reports.financial',
      'ai.connect',
    ],
    limits: { maxDiscountBp: 0, voidWindow: 'none' },
  },
};

/** A role assigned to a user; `branchId: null` means every branch. */
export interface RoleGrant {
  permissions: readonly string[];
  limits: RoleLimits;
  branchId: string | null;
}

const applies = (g: RoleGrant, branchId: string | null) => g.branchId === null || g.branchId === branchId;

/** May the user do this, in this branch? (`branchId: null` = not branch-specific; only all-branch roles count.) */
export function can(grants: readonly RoleGrant[], permission: Permission, branchId: string | null): boolean {
  return grants.some(
    (g) => applies(g, branchId) && (g.permissions.includes('*') || g.permissions.includes(permission)),
  );
}

/**
 * May someone with `grants` give (or take away) a role with `rolePermissions` in `branchId` (`null` = every
 * branch)? Only if they hold every one of its permissions there; a `*` role needs a `*` grant (W1-04, D-081).
 */
export function canGrantRole(
  grants: readonly RoleGrant[],
  rolePermissions: readonly string[],
  branchId: string | null,
): boolean {
  const here = grants.filter((g) => applies(g, branchId));
  if (rolePermissions.includes('*')) return here.some((g) => g.permissions.includes('*'));
  return rolePermissions.every((p) => isPermission(p) && can(here, p, branchId));
}

/**
 * May someone with `grants` give a temporary PIN to a person holding `target`? With admin.devices, yes, unless the
 * person manages staff or is an Owner (admin.users or `*`): then only someone who could give them every role they
 * hold, so nobody takes over a stronger person's PIN on the counters (W1-04, D-091).
 */
export function canGivePinTo(grants: readonly RoleGrant[], target: readonly RoleGrant[]): boolean {
  if (!can(grants, 'admin.devices', null)) return false;
  const strong = target.some((g) => g.permissions.includes('*') || g.permissions.includes('admin.users'));
  return !strong || target.every((g) => canGrantRole(grants, g.permissions, g.branchId));
}

/** Every permission the user has here, as catalog keys (for screens and the "me" response). */
export function expandPermissions(grants: readonly RoleGrant[], branchId: string | null): Permission[] {
  return PERMISSIONS.filter((p) => can(grants, p, branchId));
}

/** Several roles combine to the most permissive limit. */
export function effectiveLimits(grants: readonly RoleGrant[], branchId: string | null): RoleLimits {
  let limits: RoleLimits = { maxDiscountBp: 0, voidWindow: 'none' };
  for (const g of grants) {
    if (!applies(g, branchId)) continue;
    limits = {
      maxDiscountBp: Math.max(limits.maxDiscountBp, g.limits.maxDiscountBp),
      voidWindow:
        VOID_WINDOWS.indexOf(g.limits.voidWindow) > VOID_WINDOWS.indexOf(limits.voidWindow)
          ? g.limits.voidWindow
          : limits.voidWindow,
    };
  }
  return limits;
}
