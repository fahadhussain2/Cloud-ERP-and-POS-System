import {
  billAmounts,
  billLineCount,
  LABOUR_REASONS,
  labourOf,
  labourRefundTotal,
  labourTotal,
  pendingApprovals,
  pendingLabour,
  type Approval,
  type ApprovalKind,
  returnTotal,
  type Bill,
  type LabourReason,
  type OverrideReason,
} from './bill';
import { noteBlock } from './bill-note';
import { businessDate } from './business-date';
import {
  checkCredit,
  onAccountAmount,
  type CreditApproval,
  type CreditNeed,
  type CreditReason,
  type CreditView,
} from './credit';
import { DomainError } from './errors';
import { toSafeNumber } from './exact';
import { money, sub, sum, type Money } from './money';
import { normalizePhone } from './phone';
import type { Qty } from './quantity';
import { roundCash } from './rounding';
import { settleTender, type PaymentMethodInfo, type SettledPayment, type Tender } from './tender';

// Finalizing a sale (POS spec §12–§13, POS-09, POS-13, POS-15): the rounded total, the document number, the bill code
// and the document itself (sync spec §6.1). The worker takes the sequence in its transaction and builds the document
// here; the server re-checks it with the same functions (W1-07). Clock, ids and sequence are passed in.

/** Document families and their number letter (architecture §4.4). */
export type DocumentFamily = 'S' | 'H' | 'R' | 'M' | 'Z' | 'V' | 'P';

export interface SaleTotal {
  /** Lines − bill discount. */
  beforeRounding: Money;
  /** total − beforeRounding; posted to the rounding account (POS-15). */
  rounding: Money;
  total: Money;
}

export interface BillCode {
  number: string;
  /** Cash to collect (negative = to pay out), in minor units. */
  cashDue: Money;
}

export interface SaleDocumentLine {
  lineNo: number;
  itemId: string;
  qty: Qty;
  listPrice: Money | null;
  floorPrice: Money | null;
  unitPrice: Money;
  /** The price before the typed discount (W2-79, D-188), where the bill's line has one (`BillLine.rate`). */
  rate?: Money;
  /** List amount − amount; negative above list. */
  lineDiscount: Money;
  billShare: Money;
  /** Amount − bill share. */
  lineTotal: Money;
}

/**
 * Labour Charges on a bill (W2-39, D-149): the fitter's money, numbered after the item lines. On a sale above 0; on a
 * return a refund is below 0 and names the original bill's labour line (`ReturnedLabourLine`).
 */
export interface SaleDocumentLabour {
  lineNo: number;
  fitterId: string;
  amount: Money;
}

/** Labour Charges refunded on a return (W2-39): below 0, with the original bill's labour line. */
export interface ReturnedLabourLine extends SaleDocumentLabour {
  returnOf: { documentId: string; number: string; lineNo: number };
}

export { LABOUR_REASONS, type LabourReason };

export interface SaleDocumentOverride {
  /** `labour_over_limit` (W2-39): a line of Labour Charges above the shop's limit. */
  kind: ApprovalKind | CreditNeed | 'labour_over_limit';
  /** null for the bill discount and for credit; a labour line's number for `labour_over_limit`. */
  lineNo: number | null;
  requestedBy: string;
  approvedBy: string;
  reason: OverrideReason | CreditReason | LabourReason;
  note: string | null;
  at: string;
  values:
    | { list: Money | null; floor: Money | null; price: Money }
    | { billDiscount: Money; lines: { lineNo: number; qty: Qty; unitPrice: Money }[] }
    | { limit: Money | null; balance: Money; unsynced: Money; amount: Money }
    | { cap: Money; offlineToday: Money; amount: Money }
    | { limit: Money; amount: Money };
}

/** What the counter saw when it sold on account (POS spec §15); only on a bill with an on-account payment. */
export interface SaleDocumentCredit {
  offline: boolean;
  balance: Money;
  balanceAsOf: string | null;
  unsynced: Money;
  offlineToday: Money;
}

/** `SaleDocumentV1` in `@erp/contracts` is its wire schema (sync spec §6.1). */
export interface SaleDocument {
  version: 1;
  id: string;
  family: 'S';
  seq: number;
  number: string;
  kind: 'sale';
  deviceId: string;
  branchId: string;
  createdAt: string;
  businessDate: string;
  sellerId: string;
  tierId: string;
  customerId: string | null;
  walkinPhone: string | null;
  lines: SaleDocumentLine[];
  /** W2-39: absent on a bill without Labour Charges, and on every bill written before. */
  labour?: SaleDocumentLabour[];
  amounts: {
    subtotal: Money;
    lineDiscountTotal: Money;
    billDiscount: Money;
    rounding: Money;
    taxTotal: Money;
    /** W2-39: the Labour Charges, in the total; absent when there are none. */
    labourTotal?: Money;
    total: Money;
  };
  payments: SettledPayment[];
  cashDue: Money;
  handoverStatus: 'pending' | 'not_applicable';
  overrides: SaleDocumentOverride[];
  /** W1-09: absent on a bill without an on-account payment, and on every bill written before. */
  credit?: SaleDocumentCredit;
  /** W1-12: the voided bill this one reissues; absent on every other bill. */
  reissueOf?: { id: string; number: string };
  /** W2-75: the note printed on the bill; absent when there is none, and on every bill written before. */
  note?: string;
  clientVersion: string;
}

/** What the counter knows at finalize, besides the bill and the tender. */
export interface SaleContext {
  /** UUIDv7 made on the counter. */
  id: string;
  seq: number;
  deviceId: string;
  deviceCode: string;
  branchId: string;
  createdAtMs: number;
  timeZone: string;
  cutoffHour: number;
  /** The tenant's cash rounding increment (Delux: 100 = Rs 1). */
  increment: Money;
  clientVersion: string;
}

const DEVICE_CODE = /^[A-Z]\d{2,}$/;
// A bill corrected in the back office keeps its number with its version: -1, -2… (W2-50, D-159).
const DOCUMENT_NUMBER = /^[A-Z]\d{2,}-[A-Z]\d{6,}(?:-[1-9]\d{0,3})?$/;
const SCANNED_BILL_CODE = /^([A-Z]\d{2,}-[A-Z]\d{6,}(?:-[1-9]\d{0,3})?) (-?\d+)$/;

/**
 * The bill's total rounded to the tenant's increment, for every tender (POS-15, owner answer 4 to W1-06): sold lines −
 * bill discount − refunds (W1-13) + Labour Charges − those refunded (W2-39), so a negative total is a refund and 0 an
 * even exchange.
 */
export function saleTotal(bill: Bill, increment: Money): SaleTotal {
  const beforeRounding = sub(
    sum([sub(billAmounts(bill).total, returnTotal(bill)), labourTotal(bill)]),
    labourRefundTotal(bill),
  );
  const { rounded, adjustment } = roundCash(beforeRounding, increment);
  return { beforeRounding, rounding: adjustment, total: rounded };
}

/** `C03` + `S` + 412 → `C03-S000412` (at least 6 digits, POS-13). */
export function documentNumber(deviceCode: string, family: DocumentFamily, seq: number): string {
  if (!Number.isSafeInteger(seq) || seq < 1)
    throw new DomainError('invalid_sequence', `a sequence starts at 1: ${seq}`);
  if (!DEVICE_CODE.test(deviceCode))
    throw new DomainError('invalid_device_code', `not a device code: "${deviceCode}"`);
  return `${deviceCode}-${family}${String(seq).padStart(6, '0')}`;
}

/** The bill code's text (Code 128 on the bill, D-146): `<number> <cash due in whole major units>`, e.g. `C03-S000412 4320` (POS spec §13). */
export function billCode(code: BillCode, unit: Money): string {
  if (!DOCUMENT_NUMBER.test(code.number))
    throw new DomainError('invalid_bill_code', `not a document number: "${code.number}"`);
  if (code.cashDue % unit !== 0)
    throw new DomainError('invalid_bill_code', `the cash due isn't whole major units: ${code.cashDue}`);
  return `${code.number} ${BigInt(code.cashDue) / BigInt(unit)}`;
}

/** Reads a scanned bill code back; spaces around it and a trailing Enter are ignored. */
export function parseBillCode(scanned: string, unit: Money): BillCode {
  const m = SCANNED_BILL_CODE.exec(scanned.trim());
  if (m === null) throw new DomainError('invalid_bill_code', `not a bill code: "${scanned}"`);
  const whole = BigInt(m[2]!);
  // A minus marks a refund (W1-10), so a refund of nothing isn't a code the counter prints.
  if (whole === 0n && m[2]!.startsWith('-'))
    throw new DomainError('invalid_bill_code', `not a bill code: "${scanned}"`);
  return { number: m[1]!, cashDue: toSafeNumber(whole * BigInt(unit)) as Money };
}

/** Who the bill is for (POS spec §15): a customer's party id, or a walk-in with an optional phone. */
export interface SaleCustomer {
  id: string | null;
  walkinPhone: string | null;
}

/**
 * The finalized sale. Refuses an empty bill, a pending price approval, a tender `checkTender` refuses, a walk-in
 * phone that isn't one (or on a customer's bill), and an on-account part over the limit or the cap without a credit
 * approval.
 */
export function buildSaleDocument(input: {
  bill: Bill;
  tender: Tender;
  methods: readonly PaymentMethodInfo[];
  sellerMaxDiscountBp: number;
  customer: SaleCustomer;
  /** The counter's credit figures; needed for an on-account payment. */
  credit: CreditView | null;
  creditApproval: CreditApproval | null;
  /** The voided bill this one reissues (POS spec §18), or null. */
  reissueOf?: { id: string; number: string } | null;
  /** The note as typed (W2-75); it is tidied here and never refused. */
  note?: string | null;
  /**
   * The shop's Labour Charges approval limit as the counter has it (W2-39, answer 5); 0 = never ask. The counter always
   * passes it; without it (a document built elsewhere) the charges' approvals are not checked again.
   */
  labourLimit?: Money;
  context: SaleContext;
}): SaleDocument {
  const { bill, customer, credit, context: c } = input;
  if (billLineCount(bill) === 0) throw new DomainError('empty_bill', 'a bill needs at least one line');
  if (pendingApprovals(bill, input.sellerMaxDiscountBp).length > 0)
    throw new DomainError('approval_pending', 'a price on this bill still needs an approval');
  if (input.labourLimit !== undefined) checkLabour(bill, input.labourLimit);
  const walkinPhone = walkinPhoneOf(customer);
  const total = saleTotal(bill, c.increment);
  const settlement = settleTender({
    total: total.total,
    increment: c.increment,
    methods: input.methods,
    tender: input.tender,
    hasCreditCustomer: customer.id !== null && credit?.account?.creditAllowed === true,
  });
  const onAccount = onAccountAmount(settlement.payments);
  // settleTender has refused on account without a credit customer, so the view is there when it's needed.
  const creditOverrides = onAccount > 0 ? creditOverridesOf(onAccount, credit!, input.creditApproval) : [];
  const amounts = billAmounts(bill);
  const overrides = priceOverridesOf(bill, 0);
  return {
    version: 1,
    id: c.id,
    family: 'S',
    seq: c.seq,
    number: documentNumber(c.deviceCode, 'S', c.seq),
    kind: 'sale',
    deviceId: c.deviceId,
    branchId: c.branchId,
    createdAt: new Date(c.createdAtMs).toISOString(),
    businessDate: businessDate(c.createdAtMs, c.timeZone, c.cutoffHour),
    sellerId: bill.sellerId,
    tierId: bill.tierId,
    customerId: customer.id,
    walkinPhone,
    lines: soldLinesOf(bill, 0),
    ...labourBlock(soldLabourOf(bill, bill.lines.length)),
    amounts: {
      subtotal: amounts.subtotal,
      lineDiscountTotal: amounts.lineDiscountTotal,
      billDiscount: amounts.billDiscount,
      rounding: total.rounding,
      taxTotal: money(0),
      ...(labourOf(bill).length > 0 ? { labourTotal: labourTotal(bill) } : {}),
      total: total.total,
    },
    payments: settlement.payments,
    cashDue: settlement.cashDue,
    handoverStatus: settlement.cashDue > 0 ? 'pending' : 'not_applicable',
    overrides: [...overrides, ...labourOverridesOf(bill, bill.lines.length), ...creditOverrides],
    ...(onAccount > 0 ? { credit: creditBlock(credit!) } : {}),
    ...(input.reissueOf ? { reissueOf: { id: input.reissueOf.id, number: input.reissueOf.number } } : {}),
    ...noteBlock(input.note),
    clientVersion: c.clientVersion,
  };
}

/** The walk-in's phone, normalized; refused on a customer's bill and when it isn't a phone (POS spec §15). */
export function walkinPhoneOf(customer: SaleCustomer): string | null {
  if (customer.walkinPhone === null) return null;
  if (customer.id !== null)
    throw new DomainError('invalid_customer', "a customer's bill doesn't take a walk-in phone");
  const phone = normalizePhone(customer.walkinPhone);
  if (phone === null) throw new DomainError('invalid_phone', `not a phone number: "${customer.walkinPhone}"`);
  return phone;
}

/** The sold lines as the document carries them, numbered from `offset + 1` (after a return's lines, W1-13). */
export function soldLinesOf(bill: Bill, offset: number): SaleDocumentLine[] {
  const amounts = billAmounts(bill);
  return bill.lines.map((l, i) => {
    const a = amounts.lines[i]!;
    return {
      lineNo: offset + i + 1,
      itemId: l.itemId,
      qty: l.qty,
      listPrice: l.list,
      floorPrice: l.floor,
      unitPrice: l.unitPrice,
      ...(l.rate === undefined ? {} : { rate: l.rate }),
      lineDiscount: sub(a.listAmount, a.amount),
      billShare: a.billShare,
      lineTotal: a.net,
    };
  });
}

/** The price approvals on the sold lines and the bill discount, as overrides, lines numbered from `offset + 1`. */
export function priceOverridesOf(bill: Bill, offset: number): SaleDocumentOverride[] {
  const lineNo = new Map(bill.lines.map((l, i) => [l.id, offset + i + 1]));
  const overrides: SaleDocumentOverride[] = [];
  bill.lines.forEach((l, i) => {
    if (l.approval !== null)
      overrides.push({ ...overrideOf(l.approval), lineNo: offset + i + 1, values: l.approval.values });
  });
  if (bill.billApproval !== null) {
    const v = bill.billApproval.values;
    overrides.push({
      ...overrideOf(bill.billApproval),
      lineNo: null,
      values: {
        billDiscount: v.billDiscount,
        lines: v.lines.map((l) => ({ lineNo: lineNo.get(l.id)!, qty: l.qty, unitPrice: l.unitPrice })),
      },
    });
  }
  return overrides;
}

/** Refuses a bill whose Labour Charges still need an approval under the limit the counter has now (W2-39). */
export function checkLabour(bill: Bill, limit: Money): void {
  if (pendingLabour(bill, limit).length > 0)
    throw new DomainError('labour_approval_pending', 'a charge on this bill still needs an approval');
}

/** The bill's Labour Charges as the document carries them, numbered from `offset + 1` (after every item line). */
export const soldLabourOf = (bill: Bill, offset: number): SaleDocumentLabour[] =>
  labourOf(bill).map((l, i) => ({ lineNo: offset + i + 1, fitterId: l.fitterId, amount: l.amount }));

/** `labour` on the document only when there is some, so a bill without Labour Charges reads as it always did. */
export const labourBlock = <L>(labour: L[]): { labour?: L[] } => (labour.length > 0 ? { labour } : {});

/** The approvals of charges above the limit, as overrides on their labour lines, numbered from `offset + 1`. */
export function labourOverridesOf(bill: Bill, offset: number): SaleDocumentOverride[] {
  return labourOf(bill).flatMap((l, i): SaleDocumentOverride[] =>
    l.approval === null
      ? []
      : [
          {
            kind: 'labour_over_limit',
            lineNo: offset + i + 1,
            requestedBy: l.approval.requestedBy,
            approvedBy: l.approval.approvedBy,
            reason: l.approval.reason,
            note: l.approval.note,
            at: l.approval.at,
            values: { limit: l.approval.values.limit, amount: l.approval.values.amount },
          },
        ],
  );
}

export const creditBlock = (v: CreditView): SaleDocumentCredit => ({
  offline: v.offline,
  balance: v.balance,
  balanceAsOf: v.balanceAsOf,
  unsynced: v.unsynced,
  offlineToday: v.offlineToday,
});

/** The approvals an on-account part needs, as overrides (the limit first); refused when the approval is missing. */
export function creditOverridesOf(
  amount: Money,
  credit: CreditView,
  approval: CreditApproval | null,
): SaleDocumentOverride[] {
  const check = checkCredit({ ...credit, amount });
  if (!check.allowed || check.needs.length === 0) return [];
  if (approval === null)
    throw new DomainError(
      'credit_approval_pending',
      `this sale needs a credit approval: ${check.needs.join(', ')}`,
    );
  if (approval.reason === 'other' && (approval.note === null || approval.note.trim() === ''))
    throw new DomainError('note_required', 'the reason "other" needs a note');
  const account = credit.account!;
  const base = { lineNo: null, ...approval };
  return check.needs.map((kind): SaleDocumentOverride =>
    kind === 'credit_limit'
      ? {
          ...base,
          kind,
          values: { limit: account.creditLimit, balance: credit.balance, unsynced: credit.unsynced, amount },
        }
      : {
          ...base,
          kind,
          values: { cap: account.offlineDailyCap, offlineToday: credit.offlineToday, amount },
        },
  );
}

const overrideOf = (a: Approval<unknown>) => ({
  kind: a.kind,
  requestedBy: a.requestedBy,
  approvedBy: a.approvedBy,
  reason: a.reason,
  note: a.note,
  at: a.at,
});
