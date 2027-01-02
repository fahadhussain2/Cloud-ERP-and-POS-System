import { allocate } from './allocate';
import { DomainError } from './errors';
import { parseDecimal, toSafeNumber } from './exact';
import { money, mulQty, parseMoney, sub, sum, type Money } from './money';
import { can, effectiveLimits, type RoleGrant } from './permissions';
import { QTY_SCALE, type Qty } from './quantity';

// The bill being built on the counter (POS spec §10, POS-04, PLT-07, D-004): lines, amounts, the bill discount, which
// prices need an approval and who may give it. The counter computes with these; the server re-checks synced bills with
// the same functions (W1-07) and records exceptions, never rejecting (D-011). Every edit returns a new bill.

/** Approval reasons (owner answer 3 to W1-05); the labels are i18n keys `override.reason.<code>`. */
export const OVERRIDE_REASONS = [
  'customer_bargain',
  'old_stock',
  'market_price',
  'regular_customer',
  'other',
] as const;
export type OverrideReason = (typeof OVERRIDE_REASONS)[number];

/** The override kinds a price can need (data model §5). */
export type ApprovalKind = 'below_list' | 'below_floor';

/** At most 9,999 of anything on one line. */
export const MAX_LINE_QTY = 9_999_000 as Qty;

export interface Approval<V> {
  kind: ApprovalKind;
  requestedBy: string;
  approvedBy: string;
  reason: OverrideReason;
  /** Required for `other`. */
  note: string | null;
  /** ISO time from the counter's clock, passed in. */
  at: string;
  /** What was approved, so a later change can tell whether it still holds. */
  values: V;
}

export interface LineApprovalValues {
  list: Money | null;
  floor: Money | null;
  price: Money;
}

export interface BillApprovalValues {
  billDiscount: Money;
  lines: { id: string; qty: Qty; unitPrice: Money }[];
}

export interface BillLine {
  id: string;
  itemId: string;
  qty: Qty;
  allowsFraction: boolean;
  /** The bill tier's price when added (the default tier's if none there); null when the item has no price. */
  list: Money | null;
  /** The item's floor when added; null = unknown, and then the list price is the floor (owner answer 1). */
  floor: Money | null;
  /** What is paid for a piece, after the line's discount. */
  unitPrice: Money;
  /**
   * Its price before the typed discount, only where that says more than `list` and `unitPrice` do (`shownLine`, W2-79,
   * D-188); absent on every other line, and on every bill from before.
   */
  rate?: Money;
  approval: Approval<LineApprovalValues> | null;
}

export interface Bill {
  version: 1;
  sellerId: string;
  tierId: string;
  lines: BillLine[];
  billDiscount: Money;
  billApproval: Approval<BillApprovalValues> | null;
  /** What comes back on this bill (W1-13, POS spec §19); absent or null on a plain sale, and on every bill before. */
  returns?: BillReturn | null;
  /** Labour Charges (W2-39, D-149); absent on a bill without them, and on every bill before. */
  labour?: BillLabourLine[];
}

/** Why a manager let one line of Labour Charges go above the shop's limit (W2-39, answer 5). */
export const LABOUR_REASONS = ['big_job', 'regular_customer', 'owner_instruction', 'other'] as const;
export type LabourReason = (typeof LABOUR_REASONS)[number];

/** A manager's approval of a charge above the shop's limit: the limit the counter knew and the amount approved. */
export interface LabourApproval {
  requestedBy: string;
  approvedBy: string;
  reason: LabourReason;
  /** Required for `other`. */
  note: string | null;
  at: string;
  values: { limit: Money; amount: Money };
}

/**
 * A line of Labour Charges (W2-39, D-149): a fitter and his charge, the fitter's money and not the shop's sales. In
 * the bill's total, never under the bill discount, with no quantity, list price or floor (plan: The counter).
 */
export interface BillLabourLine {
  id: string;
  fitterId: string;
  /** Above 0. */
  amount: Money;
  approval: LabourApproval | null;
}

export interface LabourApprovedBy {
  approvedBy: string;
  reason: LabourReason;
  note: string | null;
  at: string;
}

/** Why a part comes back (PRD W6 step 2); the labels are i18n keys `return.reason.<code>`. */
export const RETURN_REASONS = ['wrong_part', 'unused_option', 'defective', 'changed_mind', 'other'] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

/** Resellable goes back to Shop, defective to Damaged (D-008). */
export const RETURN_CONDITIONS = ['resellable', 'defective'] as const;
export type ReturnCondition = (typeof RETURN_CONDITIONS)[number];

/** What a return can need an approver for (data model §5 override kinds, D-051, owner answer 1 to W1-13). */
export type ReturnApprovalKind =
  | 'return_permission'
  | 'return_outside_policy'
  | 'no_receipt_return'
  // The bill was found by an item on it (W2-77, D-186): always asked, as without a receipt.
  | 'item_found_return'
  | 'refund_transfer'
  // Refunding Labour Charges (W2-39, owner's rule 7): `pos.return.labour`.
  | 'labour_refund';

/** Why an approver allowed it (owner answer 3 to W1-13); the labels are i18n keys `return.approval.<code>`. */
export const RETURN_APPROVAL_REASONS = [
  'regular_customer',
  'manufacturer_defect',
  'lost_bill',
  'before_go_live',
  'owner_instruction',
  'other',
] as const;
export type ReturnApprovalReason = (typeof RETURN_APPROVAL_REASONS)[number];

/** Where the returned lines come from: one bill of this system, or no receipt (with what the customer remembers). */
export type ReturnSource =
  | {
      kind: 'bill';
      id: string;
      number: string;
      businessDate: string;
      customerId: string | null;
      /** The bill was found by an item on it (W2-77): a changed return asks for `item_found_return` again. */
      byItem?: true;
    }
  | { kind: 'none'; ref: string | null };

export interface BillReturnLine {
  id: string;
  itemId: string;
  /** What comes back, above 0 (the document stores it negative). */
  qty: Qty;
  allowsFraction: boolean;
  /** The original bill's line; null without a receipt. */
  originalLineNo: number | null;
  /** What goes back to the customer for this line, above 0. */
  refund: Money;
  /** The refund per whole unit, shown and printed. */
  unitPrice: Money;
  /** Without a receipt: the price the counter suggested (lowestPrice90); null otherwise or when it had none. */
  suggested: Money | null;
  reason: ReturnReason;
  note: string | null;
  condition: ReturnCondition;
}

export interface ReturnApproval {
  kinds: ReturnApprovalKind[];
  requestedBy: string;
  approvedBy: string;
  reason: ReturnApprovalReason;
  note: string | null;
  at: string;
}

export interface BillReturn {
  source: ReturnSource;
  lines: BillReturnLine[];
  /** One approver covers every need (null when none was needed). */
  approval: ReturnApproval | null;
  /** The original bill's Labour Charges refunded with it (W2-39); absent when none are. */
  labour?: BillReturnLabour[];
}

/** Labour Charges a return refunds (W2-39): a whole line of the original bill. */
export interface BillReturnLabour {
  originalLineNo: number;
  fitterId: string;
  /** Above 0: the original line's amount. */
  amount: Money;
}

/** The refunds on the bill, above 0 (0 without returned lines). */
export const returnTotal = (bill: Bill): Money => sum((bill.returns?.lines ?? []).map((l) => l.refund));

/** The Labour Charges a return refunds (W2-39), above 0 (0 without). */
export const labourRefundTotal = (bill: Bill): Money =>
  sum((bill.returns?.labour ?? []).map((l) => l.amount));

/** The bill's Labour Charges, in order (none on a bill from before W2-39). */
export const labourOf = (bill: Bill): readonly BillLabourLine[] => bill.labour ?? [];

/** What the Labour Charges add to the bill (W2-39). */
export const labourTotal = (bill: Bill): Money => sum(labourOf(bill).map((l) => l.amount));

/** Items and Labour Charges: what the counter counts as the bill's lines (hold, clear, pay). */
export const billLineCount = (bill: Bill): number => bill.lines.length + labourOf(bill).length;

/** Whether a charge needs a manager's approval: above the shop's limit; a limit of 0 never asks (answer 5). */
export const labourNeedsApproval = (amount: Money, limit: Money): boolean => limit > 0 && amount > limit;

const labourCovered = (l: BillLabourLine): boolean =>
  l.approval !== null && l.approval.values.amount >= l.amount;

/** The Labour Charges still waiting for an approval under `limit` (a limit lowered since they went on), by id. */
export const pendingLabour = (bill: Bill, limit: Money): string[] =>
  labourOf(bill)
    .filter((l) => labourNeedsApproval(l.amount, limit) && !labourCovered(l))
    .map((l) => l.id);

/**
 * Puts Labour Charges on the bill (`Alt+B`). A charge above `limit` needs `by`, a manager's approval: whether they may
 * give it is the caller's check (`pos.labour.over_limit`). An approval where none is needed is not kept.
 */
export function addLabour(
  bill: Bill,
  line: { id: string; fitterId: string; amount: Money },
  limit: Money,
  by: LabourApprovedBy | null,
): Bill {
  if (!Number.isSafeInteger(line.amount) || line.amount <= 0)
    throw new DomainError('invalid_labour', `a charge is above 0: ${line.amount}`);
  if (labourOf(bill).some((l) => l.id === line.id) || bill.lines.some((l) => l.id === line.id))
    throw new DomainError('invalid_labour', `line ${line.id} is on the bill already`);
  let approval: LabourApproval | null = null;
  if (labourNeedsApproval(line.amount, limit)) {
    if (by === null)
      throw new DomainError('labour_approval_pending', `a charge above ${limit} needs a manager's approval`);
    if (by.reason === 'other' && (by.note === null || by.note.trim() === ''))
      throw new DomainError('note_required', 'the reason "other" needs a note');
    approval = { requestedBy: bill.sellerId, ...by, values: { limit, amount: line.amount } };
  }
  return {
    ...bill,
    labour: [...labourOf(bill), { id: line.id, fitterId: line.fitterId, amount: line.amount, approval }],
  };
}

/** Takes Labour Charges off the bill. */
export function removeLabour(bill: Bill, lineId: string): Bill {
  if (!labourOf(bill).some((l) => l.id === lineId))
    throw new DomainError('unknown_line', `no Labour Charges ${lineId} on this bill`);
  const labour = labourOf(bill).filter((l) => l.id !== lineId);
  if (labour.length > 0) return { ...bill, labour };
  // The last one gone: the bill reads as one without Labour Charges.
  const rest = { ...bill };
  delete rest.labour;
  return rest;
}

/** An item as it is added: its price in the bill's tier and its floor. */
export interface NewLine {
  itemId: string;
  list: Money | null;
  floor: Money | null;
  allowsFraction: boolean;
}

export interface PriceCheck {
  need: ApprovalKind | null;
  /** The discount below list in basis points, rounded up; null when there is no list price. */
  discountBp: number | null;
}

export interface LineAmounts {
  id: string;
  /** Quantity × list price (the amount itself when there is no list price). */
  listAmount: Money;
  /** Quantity × unit price. */
  amount: Money;
  /** This line's share of the bill discount. */
  billShare: Money;
  net: Money;
}

export interface BillAmounts {
  lines: LineAmounts[];
  subtotal: Money;
  /** List amounts − amounts; negative when lines are above list. */
  lineDiscountTotal: Money;
  billDiscount: Money;
  total: Money;
}

export type ApprovalTarget = { lineId: string } | 'bill';

export interface PendingApproval {
  target: ApprovalTarget;
  need: ApprovalKind;
  discountBp: number | null;
}

export interface ApprovedBy {
  approvedBy: string;
  reason: OverrideReason;
  note: string | null;
  at: string;
}

const RANK: Readonly<Record<ApprovalKind, number>> = { below_list: 1, below_floor: 2 };
const rank = (need: ApprovalKind | null) => (need === null ? 0 : RANK[need]);

/** Whether a line has a list price: 0 counts as none (legacy items without a price). The counter asks this too. */
export const hasListPrice = (list: Money | null): list is Money => list !== null && list > 0;

const ZERO = money(0);
const MAX_QTY: number = MAX_LINE_QTY;

export const emptyBill = (sellerId: string, tierId: string): Bill => ({
  version: 1,
  sellerId,
  tierId,
  lines: [],
  billDiscount: ZERO,
  billApproval: null,
});

/** What a line's price needs, given its net amount after its share of the bill discount (POS spec §10). */
export function priceNeed(input: {
  qty: Qty;
  list: Money | null;
  floor: Money | null;
  net: Money;
  maxDiscountBp: number;
}): PriceCheck {
  const { qty, list, net } = input;
  if (!hasListPrice(list)) return { need: 'below_floor', discountBp: null };
  const listAmount = mulQty(qty, list);
  if (net >= listAmount) return { need: null, discountBp: 0 };
  // Rounded up, so "within the limit" (≤) means exactly that.
  const off = BigInt(listAmount - net) * 10_000n;
  const discountBp = Number((off + BigInt(listAmount) - 1n) / BigInt(listAmount));
  // Unknown floor: the list price is the floor (owner answer 1).
  if (net < mulQty(qty, input.floor ?? list)) return { need: 'below_floor', discountBp };
  if (discountBp > input.maxDiscountBp) return { need: 'below_list', discountBp };
  return { need: null, discountBp };
}

/** May someone with `grants` give this approval in `branchId`? The seller may approve themselves (owner answer 2). */
export function canApprove(
  grants: readonly RoleGrant[],
  branchId: string | null,
  need: ApprovalKind,
  discountBp: number | null,
): boolean {
  if (need === 'below_floor') return can(grants, 'pos.price.below_floor', branchId);
  // A below_list need always has a discount to measure; without one, nobody's limit can be shown to cover it.
  if (discountBp === null) return false;
  return (
    can(grants, 'pos.override.approve', branchId) &&
    effectiveLimits(grants, branchId).maxDiscountBp >= discountBp
  );
}

const lineAmount = (l: BillLine) => mulQty(l.qty, l.unitPrice);

export function billAmounts(bill: Bill): BillAmounts {
  const amounts = bill.lines.map(lineAmount);
  const shares = bill.billDiscount === 0 ? amounts.map(() => ZERO) : allocate(bill.billDiscount, amounts);
  const lines = bill.lines.map((l, i) => {
    const amount = amounts[i]!;
    const billShare = shares[i]!;
    return {
      id: l.id,
      listAmount: hasListPrice(l.list) ? mulQty(l.qty, l.list) : amount,
      amount,
      billShare,
      net: sub(amount, billShare),
    };
  });
  const subtotal = sum(lines.map((l) => l.listAmount));
  const linesTotal = sum(amounts);
  return {
    lines,
    subtotal,
    lineDiscountTotal: sub(subtotal, linesTotal),
    billDiscount: bill.billDiscount,
    total: sub(linesTotal, bill.billDiscount),
  };
}

const lineCovered = (line: BillLine, need: ApprovalKind): boolean => {
  const a = line.approval;
  return (
    a !== null &&
    rank(a.kind) >= rank(need) &&
    a.values.list === line.list &&
    a.values.floor === line.floor &&
    line.unitPrice >= a.values.price
  );
};

const fingerprint = (lines: readonly BillLine[]) =>
  lines.map(({ id, qty, unitPrice }) => ({ id, qty, unitPrice }));

const sameLines = (approved: BillApprovalValues['lines'], lines: readonly BillLine[]): boolean =>
  approved.length === lines.length &&
  lines.every((l, i) => {
    const a = approved[i]!;
    return a.id === l.id && a.qty === l.qty && a.unitPrice === l.unitPrice;
  });

const billCovered = (bill: Bill, need: ApprovalKind): boolean => {
  const a = bill.billApproval;
  return (
    a !== null &&
    rank(a.kind) >= rank(need) &&
    bill.billDiscount <= a.values.billDiscount &&
    sameLines(a.values.lines, bill.lines)
  );
};

/** The approvals the bill still needs: lines first, in order, then the bill discount. */
export function pendingApprovals(bill: Bill, sellerMaxDiscountBp: number): PendingApproval[] {
  const amounts = billAmounts(bill);
  const pending: PendingApproval[] = [];
  let billNeed: ApprovalKind | null = null;
  let billBp = 0;
  bill.lines.forEach((line, i) => {
    const a = amounts.lines[i]!;
    const check = (net: Money) =>
      priceNeed({
        qty: line.qty,
        list: line.list,
        floor: line.floor,
        net,
        maxDiscountBp: sellerMaxDiscountBp,
      });
    // The line on its own price…
    const own = check(a.amount);
    if (own.need !== null && !lineCovered(line, own.need))
      pending.push({ target: { lineId: line.id }, need: own.need, discountBp: own.discountBp });
    // …then what its share of the bill discount adds. Below the floor has no depth; past the limit does. A line made
    // worse by the discount always has a list price, so its discount is a number.
    const shared = check(a.net);
    const worse =
      rank(shared.need) > rank(own.need) ||
      (shared.need === 'below_list' && own.need === 'below_list' && shared.discountBp! > own.discountBp!);
    if (worse) {
      if (rank(shared.need) > rank(billNeed)) billNeed = shared.need;
      billBp = Math.max(billBp, shared.discountBp!);
    }
  });
  if (billNeed !== null && !billCovered(bill, billNeed))
    pending.push({ target: 'bill', need: billNeed, discountBp: billBp });
  return pending;
}

function checkQty(q: number, allowsFraction: boolean): Qty {
  if (q <= 0 || q > MAX_QTY || (!allowsFraction && q % QTY_SCALE !== 0))
    throw new DomainError('invalid_quantity', `not a quantity this line can have: ${q}`);
  return q as Qty;
}

function checkPrice(price: Money): Money {
  if (price < 0) throw new DomainError('invalid_price', `a price can't be negative: ${price}`);
  return price;
}

/**
 * A line's price before its discount (W2-79, D-188), what its price box shows: its `rate`, else the list price on a line
 * sold below it, else what is paid.
 */
export const linePrice = (line: {
  list: Money | null;
  unitPrice: Money;
  rate?: Money | null | undefined;
}): Money =>
  line.rate ?? (hasListPrice(line.list) && line.list > line.unitPrice ? line.list : line.unitPrice);

/** The line at `price` with `paid` left of it a piece; `rate` is kept only where the two don't say it already. */
function priced(line: BillLine, price: Money, paid: Money): BillLine {
  const next: BillLine = { ...line, unitPrice: paid };
  delete next.rate;
  return linePrice(next) === price ? next : { ...next, rate: price };
}

function lineIndex(bill: Bill, lineId: string): number {
  const i = bill.lines.findIndex((l) => l.id === lineId);
  if (i < 0) throw new DomainError('unknown_line', `no line ${lineId} on this bill`);
  return i;
}

/**
 * Any change to the lines drops the bill-discount approval (the lines it covered changed), and a bill discount that
 * no longer fits under the lines goes back to 0.
 */
export function withLines(bill: Bill, lines: BillLine[]): Bill {
  const next: Bill = { ...bill, lines, billApproval: null };
  return next.billDiscount > sum(lines.map(lineAmount)) ? { ...next, billDiscount: ZERO } : next;
}

const replaceLine = (bill: Bill, i: number, line: BillLine): Bill =>
  withLines(
    bill,
    bill.lines.map((l, j) => (j === i ? line : l)),
  );

/** Adds an item; it joins a line of the same item with nothing typed on it. A typed price or discount never merges. */
export function addLine(bill: Bill, item: NewLine, qty: Qty, lineId: string, unitPrice?: Money): Bill {
  checkQty(qty, item.allowsFraction);
  const added = (price: Money): Bill =>
    withLines(bill, [
      ...bill.lines,
      priced(
        {
          id: lineId,
          itemId: item.itemId,
          qty,
          allowsFraction: item.allowsFraction,
          list: item.list,
          floor: item.floor,
          unitPrice: price,
          approval: null,
        },
        price,
        price,
      ),
    ]);
  if (unitPrice !== undefined) return added(checkPrice(unitPrice));
  const list = item.list;
  if (!hasListPrice(list))
    throw new DomainError('price_required', `item ${item.itemId} has no price: type one`);
  const i = bill.lines.findIndex(
    (l) =>
      l.itemId === item.itemId &&
      l.list === list &&
      l.unitPrice === list &&
      l.rate === undefined &&
      l.approval === null,
  );
  if (i < 0) return added(list);
  const line = bill.lines[i]!;
  return replaceLine(bill, i, { ...line, qty: checkQty(line.qty + qty, line.allowsFraction) });
}

export function setQty(bill: Bill, lineId: string, qty: Qty): Bill {
  const i = lineIndex(bill, lineId);
  const line = bill.lines[i]!;
  return replaceLine(bill, i, { ...line, qty: checkQty(qty, line.allowsFraction) });
}

/** What is paid keeps the line's approval only while it is at or above the approved price and still below list. */
function repriced(bill: Bill, i: number, price: Money, paid: Money): Bill {
  const line = bill.lines[i]!;
  const a = line.approval;
  const keeps = a !== null && paid >= a.values.price && !(hasListPrice(line.list) && paid >= line.list);
  return replaceLine(bill, i, { ...priced(line, price, paid), approval: keeps ? a : null });
}

/** A typed price (W2-79, D-188): the discount on the line stays what it was a piece, and comes off the new price. */
export function setLinePrice(bill: Bill, lineId: string, price: Money): Bill {
  const i = lineIndex(bill, lineId);
  const line = bill.lines[i]!;
  const off = sub(linePrice(line), line.unitPrice);
  if (checkPrice(price) < off)
    throw new DomainError(
      'discount_too_large',
      `a price of ${price} is less than the discount on it (${off})`,
    );
  return repriced(bill, i, price, sub(price, off));
}

/** A typed discount (`discountedPrice`): it comes off the line's own price, which stays; nothing typed is none. */
export function setLineDiscount(bill: Bill, lineId: string, text: string, minorUnits: number): Bill {
  const i = lineIndex(bill, lineId);
  const line = bill.lines[i]!;
  const price = linePrice(line);
  return repriced(bill, i, price, discountedPrice(price, line.qty, text, minorUnits));
}

export function removeLine(bill: Bill, lineId: string): Bill {
  const i = lineIndex(bill, lineId);
  return withLines(
    bill,
    bill.lines.filter((_, j) => j !== i),
  );
}

/**
 * Moves the bill to another tier; `prices` gives each item's list price there (missing or null = none). Lines at list
 * with nothing typed take the new price; the others keep their price, their discount and so what is paid. A line whose
 * list price changes loses its approval.
 */
export function changeTier(bill: Bill, tierId: string, prices: Readonly<Record<string, Money | null>>): Bill {
  const lines = bill.lines.map((line) => {
    const list = prices[line.itemId] ?? null;
    const atList = line.unitPrice === line.list && line.rate === undefined;
    const to = { ...line, list, approval: list === line.list ? line.approval : null };
    return atList && list !== null ? { ...to, unitPrice: list } : priced(to, linePrice(line), line.unitPrice);
  });
  return withLines({ ...bill, tierId }, lines);
}

/** A bill discount keeps its approval only while it is at or below the approved one. */
export function setBillDiscount(bill: Bill, amount: Money): Bill {
  if (amount < 0) throw new DomainError('invalid_discount', `a discount can't be negative: ${amount}`);
  const linesTotal = sum(bill.lines.map(lineAmount));
  if (amount > linesTotal)
    throw new DomainError(
      'discount_too_large',
      `a discount of ${amount} is more than the lines (${linesTotal})`,
    );
  const a = bill.billApproval;
  return {
    ...bill,
    billDiscount: amount,
    billApproval: a !== null && amount <= a.values.billDiscount ? a : null,
  };
}

/** Records an approval for what `target` needs now. Who may approve is checked by the caller (`canApprove`). */
export function approve(
  bill: Bill,
  target: ApprovalTarget,
  sellerMaxDiscountBp: number,
  by: ApprovedBy,
): Bill {
  if (by.reason === 'other' && (by.note === null || by.note.trim() === ''))
    throw new DomainError('note_required', 'the reason "other" needs a note');
  const i = target === 'bill' ? -1 : lineIndex(bill, target.lineId);
  const pending = pendingApprovals(bill, sellerMaxDiscountBp).find((p) =>
    target === 'bill' ? p.target === 'bill' : p.target !== 'bill' && p.target.lineId === target.lineId,
  );
  if (pending === undefined) throw new DomainError('nothing_to_approve', 'this needs no approval');
  const base = { kind: pending.need, requestedBy: bill.sellerId, ...by };
  if (i < 0)
    return {
      ...bill,
      billApproval: { ...base, values: { billDiscount: bill.billDiscount, lines: fingerprint(bill.lines) } },
    };
  return {
    ...bill,
    lines: bill.lines.map((l, j) =>
      j === i
        ? { ...l, approval: { ...base, values: { list: l.list, floor: l.floor, price: l.unitPrice } } }
        : l,
    ),
  };
}

/** A typed price in whole major units (D-056): "1,450" → 145000 with 2 minor units. */
export function parseWholeAmount(text: string, minorUnits: number): Money {
  const amount = parseMoney(text, minorUnits);
  if (amount < 0) throw new DomainError('negative_amount', `"${text}" is negative`);
  if (amount % parseMoney('1', minorUnits) !== 0)
    throw new DomainError('too_many_decimals', `"${text}" isn't a whole amount`);
  return amount;
}

/** A typed bill discount: an amount, or a percent of `base` rounded down to whole major units ("5%"). */
export function parseDiscount(text: string, base: Money, minorUnits: number): Money {
  const t = text.trim();
  if (!t.endsWith('%')) return parseWholeAmount(t, minorUnits);
  const bp = parseDecimal(t.slice(0, -1), 2);
  if (bp < 0n) throw new DomainError('negative_amount', `"${text}" is negative`);
  if (bp > 10_000n) throw new DomainError('invalid_discount', `"${text}" is more than 100%`);
  const unit = BigInt(parseMoney('1', minorUnits));
  return toSafeNumber(((BigInt(base) * bp) / (10_000n * unit)) * unit) as Money;
}

/**
 * What is paid for a piece after a typed line discount (W2-59, D-169), which comes off `list`: the price in the line's
 * box since W2-79 (D-188). An amount comes off the whole line and is shared over its pieces; a percent comes off the
 * price of one piece, as `parseDiscount` takes it. A piece is paid in whole major units, so an amount that doesn't split
 * goes down to the next one and a little more comes off than typed (owner answer 3): Rs 100 off 3 pieces at Rs 500 is
 * Rs 466 each. Nothing typed is no discount.
 */
export function discountedPrice(list: Money | null, qty: Qty, text: string, minorUnits: number): Money {
  if (!hasListPrice(list))
    throw new DomainError('price_required', 'a line without a list price has nothing to discount');
  const t = text.trim();
  if (t === '') return list;
  const unit = BigInt(parseMoney('1', minorUnits));
  const whole = (n: bigint) => toSafeNumber((n / unit) * unit) as Money;
  if (t.endsWith('%')) {
    const off = parseDiscount(t, list, minorUnits);
    return off === 0 ? list : whole(BigInt(sub(list, off)));
  }
  const off = parseWholeAmount(t, minorUnits);
  if (off === 0) return list;
  if (off > mulQty(qty, list))
    throw new DomainError('discount_too_large', `a discount of ${off} is more than the line`);
  // What is left of the line, in thousandths of a minor unit; a line amount rounded up may pass it by a hair.
  const left = BigInt(list) * BigInt(qty) - BigInt(off) * BigInt(QTY_SCALE);
  return left <= 0n ? ZERO : whole(left / BigInt(qty));
}
