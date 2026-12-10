import { describe, expect, it } from 'vitest';

import billCases from '../golden/bill-labour.json';
import documentCases from '../golden/labour-document.json';
import returnCases from '../golden/labour-return.json';
import {
  addLabour,
  addLine,
  billLineCount,
  emptyBill,
  labourOf,
  labourTotal,
  pendingLabour,
  removeLabour,
  setBillDiscount,
  type Bill,
  type BillLabourLine,
  type LabourApprovedBy,
  type ReturnApprovalKind,
  type ReturnSource,
} from './bill';
import { money, type Money } from './money';
import type { RoleGrant } from './permissions';
import { qty } from './quantity';
import { reissueBill } from './reissue';
import {
  addReturn,
  buildReturnDocument,
  canApproveReturn,
  returnNeeds,
  reviewReturn,
  type OriginalLabour,
  type ReturnApprovalBy,
  type ReturnDocument,
} from './return';
import { reviewSale } from './review-sale';
import { buildSaleDocument, saleTotal, type SaleDocument, type SaleDocumentOverride } from './sale-document';
import { runGolden, type GoldenFile } from './testing/golden';
import { DELUX_METHODS } from './testing/methods';

// Labour Charges on the counter (W2-39 part B, D-149): the bill, the sale and its reissue, returns and exchanges, and
// the server's review of a refund. Each golden file's description names the people and the original bill.

const RS = money(100);
const SELLER = '019a0000-0000-7000-8000-0000000000a1';
const MANAGER = '019a0000-0000-7000-8000-0000000000a2';
const TIER = '019a0000-0000-7000-8000-0000000000b1';
const ITEM = '019a0000-0000-7000-8000-0000000000c1';
const BRANCH = '019a0000-0000-7000-8000-0000000000e1';
const F1 = '019a0000-0000-7000-8000-000000000f01';
const F2 = '019a0000-0000-7000-8000-000000000f02';
const ORIGINAL = {
  id: '019a5000-0000-7000-8000-000000000001',
  number: 'C03-S000100',
  businessDate: '2026-12-10',
};

const grant = (permissions: string[]): RoleGrant[] => [
  { permissions, limits: { maxDiscountBp: 10_000, voidWindow: 'none' }, branchId: null },
];
const SELL = ['pos.sale.create', 'pos.sale.hold', 'pos.return.create'];
const GRANTS: Record<string, readonly RoleGrant[]> = {
  [SELLER]: grant(SELL),
  [MANAGER]: grant([...SELL, 'pos.return.labour', 'pos.labour.over_limit', 'pos.override.approve']),
};
const grantsOf = (id: string) => GRANTS[id] ?? [];

const CONTEXT = {
  id: '019a9000-0000-7000-8000-000000000091',
  seq: 101,
  deviceId: '019a0000-0000-7000-8000-0000000000d1',
  deviceCode: 'C03',
  branchId: BRANCH,
  createdAtMs: 1796965200000,
  timeZone: 'Asia/Karachi',
  cutoffHour: 4,
  increment: RS,
  clientVersion: '0.12.0',
};
const REVIEW = {
  deviceCode: 'C03',
  timeZone: 'Asia/Karachi',
  cutoffHour: 4,
  increment: RS,
  methods: DELUX_METHODS,
  grants: GRANTS,
  fitters: { [F1]: { active: true }, [F2]: { active: true } },
  labourLimit: money(1_000_000),
};

const PART = { itemId: ITEM, list: money(450_000), floor: money(400_000), allowsFraction: false };
/** A bill of `items` lines of one Rs 4,500 part at list. */
function billOf(items: number): Bill {
  let b = emptyBill(SELLER, TIER);
  for (let i = 1; i <= items; i++) b = addLine(b, PART, qty(1000), `l${i}`);
  return b;
}
const cash = (amount: Money) => ({
  payments: [{ method: 'cash', amount, reference: null }],
  cashReceived: null,
});

// The open bill.
type Op =
  | { add: { id: string; fitterId: string; amount: number }; by?: LabourApprovedBy }
  | { remove: string }
  | { discount: number };
interface BillCase {
  items: number;
  limit: number;
  pendingAt?: number;
  ops: Op[];
}
runGolden(billCases as unknown as GoldenFile<BillCase>, (i) => {
  const limit = money(i.limit);
  let b = billOf(i.items);
  for (const op of i.ops)
    if ('add' in op) b = addLabour(b, { ...op.add, amount: money(op.add.amount) }, limit, op.by ?? null);
    else if ('remove' in op) b = removeLabour(b, op.remove);
    else b = setBillDiscount(b, money(op.discount));
  const total = buildSaleTotal(b);
  return {
    labour: labourOf(b),
    labourTotal: labourTotal(b),
    pending: pendingLabour(b, money(i.pendingAt ?? i.limit)),
    total,
    billDiscount: b.billDiscount,
    lineCount: billLineCount(b),
    ...(i.ops.some((o) => 'remove' in o) && b.labour === undefined ? { hasLabour: false } : {}),
  };
});
// saleTotal through the document's own path, so the bill and the document agree.
const buildSaleTotal = (b: Bill) => saleTotal(b, RS);

// The finalized sale and its reissue.
interface DocumentCase {
  sale?: { items: number; limit: number; labour: BillLabourLine[] };
  reissue?: {
    labourIds: string[];
    document: { lines: number; labour: SaleDocument['labour']; overrides: SaleDocumentOverride[] };
  };
}
const projectSale = (d: SaleDocument | ReturnDocument) => ({
  ...('kind' in d && d.version === 2 ? { kind: d.kind } : {}),
  lines: d.lines.length,
  ...(d.labour !== undefined ? { labour: d.labour } : {}),
  amounts: d.amounts,
  cashDue: d.cashDue,
  overrides: d.overrides,
});
function saleOf(s: NonNullable<DocumentCase['sale']>): SaleDocument {
  const b = billOf(s.items);
  const bill: Bill = s.labour.length > 0 ? { ...b, labour: s.labour } : b;
  const total = saleTotalOf(bill);
  return buildSaleDocument({
    bill,
    tender: cash(total),
    methods: DELUX_METHODS,
    sellerMaxDiscountBp: 0,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    labourLimit: money(s.limit),
    context: CONTEXT,
  });
}
const saleTotalOf = (b: Bill) => buildSaleTotal(b).total;
const documents = documentCases as unknown as GoldenFile<DocumentCase>;
runGolden(documents, (i) => {
  if (i.sale !== undefined) return projectSale(saleOf(i.sale));
  const r = i.reissue!;
  // Any sale of that many items will do as the voided one: the reissue reads its lines, labour and overrides.
  const placeholder: BillLabourLine = { id: 'x', fitterId: F1, amount: money(100), approval: null };
  const sold = saleOf({ items: r.document.lines, limit: 0, labour: [placeholder] });
  const document: SaleDocument = {
    ...sold,
    ...(r.document.labour !== undefined ? { labour: r.document.labour } : {}),
    overrides: r.document.overrides,
  };
  const bill = reissueBill({
    document,
    sellerId: SELLER,
    allowsFraction: { [ITEM]: false },
    lineIds: Array.from({ length: r.document.lines }, (_, k) => `n${k + 1}`),
    labourIds: r.labourIds,
  });
  return { lines: bill.lines.length, labour: labourOf(bill), pending: pendingLabour(bill, money(1_000_000)) };
});

describe('every sale with Labour Charges reviews clean with the counter’s own rules (rule 2)', () => {
  for (const c of documents.cases.filter((x) => x.error === undefined && x.input.sale !== undefined))
    it(c.name, () => {
      expect(reviewSale(saleOf(c.input.sale!), REVIEW)).toStrictEqual([]);
    });
});

// Returns and exchanges.
interface ReturnCase {
  labourRefunded?: boolean;
  labourTwice?: boolean;
  noReceipt?: boolean;
  return?: {
    items: number;
    labour: boolean;
    needs: ReturnApprovalKind[];
    approval: ReturnApprovalBy | null;
    charge?: { id: string; fitterId: string; amount: number };
  };
  needs?: { seller: string; approver: string; refundsLabour: boolean };
  review?: {
    seller: string;
    approver: string | null;
    refund?: number;
    /** The original bill was voided on the server. */
    voided?: boolean;
    /** null: the server doesn't have the original bill. */
    serverLabour: { lineNo: number; fitterId: string; amount: number; refunded: number }[] | null;
  };
}

const SOURCE: ReturnSource = { kind: 'bill', ...ORIGINAL, customerId: null };
const LINE = { lineNo: 1, itemId: ITEM, qty: qty(1000), lineTotal: money(450_000) };
const labourLine = (refunded: boolean): OriginalLabour => ({
  lineNo: 2,
  fitterId: F1,
  amount: money(200_000),
  refunded,
});

function returnBill(seller: string, r: NonNullable<ReturnCase['return']>, c: ReturnCase): Bill {
  const lines =
    r.items === 0
      ? []
      : [
          {
            id: 'r1',
            itemId: ITEM,
            qty: qty(1000),
            allowsFraction: false,
            reason: 'wrong_part' as const,
            note: null,
            condition: 'resellable' as const,
            original:
              c.noReceipt === true ? null : { line: LINE, returned: { qty: qty(0), refund: money(0) } },
            price: null,
            suggested: null,
          },
        ];
  let b = addReturn(emptyBill(seller, TIER), {
    source: c.noReceipt === true ? { kind: 'none', ref: null } : SOURCE,
    lines,
    labour: r.labour
      ? [labourLine(c.labourRefunded === true), ...(c.labourTwice === true ? [labourLine(false)] : [])]
      : [],
    needs: r.needs,
    approval: r.approval,
  });
  if (r.charge !== undefined)
    b = addLabour(b, { ...r.charge, amount: money(r.charge.amount) }, money(1_000_000), null);
  return b;
}
const returnDocumentOf = (b: Bill) =>
  buildReturnDocument({
    bill: b,
    tender: cash(saleTotalOf(b)),
    methods: DELUX_METHODS,
    sellerMaxDiscountBp: 0,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    refundApproval: null,
    labourLimit: money(1_000_000),
    context: CONTEXT,
  });

const serverOriginal = (labour: NonNullable<NonNullable<ReturnCase['review']>['serverLabour']>) => ({
  ...ORIGINAL,
  status: 'finalized' as const,
  lines: [{ ...LINE, returned: { qty: qty(0), refund: money(0) }, isReturn: false }],
  // A bill with no Labour Charges has no `labour` at all, as the server reads one from before W2-39.
  ...(labour.length > 0
    ? { labour: labour.map((l) => ({ ...l, amount: money(l.amount), refunded: money(l.refunded) })) }
    : {}),
});
const reviewOf = (
  d: ReturnDocument,
  labour: NonNullable<ReturnCase['review']>['serverLabour'],
  voided = false,
) =>
  reviewReturn(d, {
    original:
      labour === null
        ? null
        : { ...serverOriginal(labour), ...(voided ? { status: 'voided' as const } : {}) },
    windowDays: 30,
    items: {},
    grants: GRANTS,
  });

const returns = returnCases as unknown as GoldenFile<ReturnCase>;
runGolden(returns, (i) => {
  if (i.needs !== undefined) {
    const n = returnNeeds({
      sellerGrants: grantsOf(i.needs.seller),
      branchId: BRANCH,
      original: { businessDate: ORIGINAL.businessDate },
      today: '2026-12-11',
      windowDays: 30,
      items: [],
      refundsLabour: i.needs.refundsLabour,
    }).needs;
    return { needs: n, approverMay: canApproveReturn(grantsOf(i.needs.approver), BRANCH, n) };
  }
  if (i.review !== undefined) {
    const v = i.review;
    const needs: ReturnApprovalKind[] = v.seller === MANAGER ? [] : ['labour_refund'];
    const approval =
      v.approver === null
        ? null
        : {
            approvedBy: v.approver,
            reason: 'regular_customer' as const,
            note: null,
            at: '2026-12-11T05:00:00.000Z',
          };
    const b = returnBill(
      v.seller,
      { items: 1, labour: true, needs: v.approver === null ? [] : needs, approval },
      {},
    );
    let d = returnDocumentOf(b);
    if (v.refund !== undefined)
      d = { ...d, labour: d.labour!.map((l) => ({ ...l, amount: money(-v.refund!) })) };
    return reviewOf(d, v.serverLabour, v.voided === true);
  }
  const b = returnBill(SELLER, i.return!, i);
  return { returns: b.returns, document: projectSale(returnDocumentOf(b)) };
});

describe('every return with Labour Charges reviews clean with the counter’s own rules (rule 2)', () => {
  for (const c of returns.cases.filter((x) => x.error === undefined && x.input.return !== undefined))
    it(c.name, () => {
      const d = returnDocumentOf(returnBill(SELLER, c.input.return!, c.input));
      expect(reviewSale(d, REVIEW)).toStrictEqual([]);
      expect(reviewOf(d, [{ lineNo: 2, fitterId: F1, amount: 200_000, refunded: 0 }])).toStrictEqual([]);
    });
});

describe('a bill whose return marks nothing', () => {
  it('is no return to finalize', () => {
    const bill: Bill = { ...emptyBill(SELLER, TIER), returns: { source: SOURCE, lines: [], approval: null } };
    expect(() => returnDocumentOf(bill)).toThrow(expect.objectContaining({ code: 'no_return' }) as object);
  });
});
