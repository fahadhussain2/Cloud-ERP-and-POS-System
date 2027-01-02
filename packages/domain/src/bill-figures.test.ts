import { describe, expect, it } from 'vitest';

import approvedCases from '../golden/bill-prices-approved.json';
import figureCases from '../golden/bill-figures.json';
import { billFigures, pricesApproved } from './bill-figures';
import { emptyBill, type Approval, type Bill, type BillLine, type LineApprovalValues } from './bill';
import { money } from './money';
import { qty } from './quantity';
import { buildReturnDocument, isReturnedLine, type AnySaleDocument } from './return';
import { buildSaleDocument, saleTotal } from './sale-document';
import { shownLine } from './shown-line';
import { CONTEXT } from './testing/counter';
import { runGolden, type GoldenFile } from './testing/golden';
import { DELUX_METHODS } from './testing/methods';

// The figures of a bill that isn't paid yet (W2-73, D-182): for the pick list with prices and the back office's held
// bill. They must be the ones its finished bill prints.

const RS = money(100);
const SELLER = '019a0000-0000-7000-8000-0000000000a1';
const TIER = '019a0000-0000-7000-8000-0000000000b1';
const APPROVED = { requestedBy: SELLER, approvedBy: 'm', reason: 'regular_customer', note: null, at: 'now' };

interface FigureInput {
  /** `rate`: the price before a typed discount, where the line has one (W2-79). */
  lines: { qty: number; list: number | null; price: number; rate?: number }[];
  labour?: { fitter: string; amount: number }[];
  billDiscount?: number;
  back?: number[];
  backLabour?: number[];
}

const lineOf = (id: string, l: FigureInput['lines'][number]): BillLine => ({
  id,
  itemId: `item-${id}`,
  qty: qty(l.qty),
  allowsFraction: true,
  list: l.list === null ? null : money(l.list),
  floor: null,
  unitPrice: money(l.price),
  ...(l.rate === undefined ? {} : { rate: money(l.rate) }),
  approval: null,
});

const billOf = (i: FigureInput): Bill => ({
  ...emptyBill(SELLER, TIER),
  lines: i.lines.map((l, n) => lineOf(`l${n + 1}`, l)),
  billDiscount: money(i.billDiscount ?? 0),
  ...(i.labour && {
    labour: i.labour.map((l, n) => ({
      id: `k${n + 1}`,
      fitterId: l.fitter,
      amount: money(l.amount),
      approval: null,
    })),
  }),
  ...((i.back ?? i.backLabour) && {
    returns: {
      source: { kind: 'bill', id: 'o1', number: 'C03-S000100', businessDate: '2026-12-10', customerId: null },
      lines: (i.back ?? []).map((refund, n) => ({
        id: `r${n + 1}`,
        itemId: `back-${n + 1}`,
        qty: qty(1000),
        allowsFraction: false,
        originalLineNo: n + 1,
        refund: money(refund),
        unitPrice: money(refund),
        suggested: null,
        reason: 'wrong_part',
        note: null,
        condition: 'resellable',
      })),
      approval: null,
      labour: (i.backLabour ?? []).map((amount, n) => ({
        originalLineNo: 90 + n,
        fitterId: 'f1',
        amount: money(amount),
      })),
    },
  }),
});

const figures = figureCases as unknown as GoldenFile<FigureInput>;
runGolden(figures, (i) => {
  const f = billFigures(billOf(i), RS);
  return {
    ...f,
    lines: f.lines.map(({ rate, discount, amount }) => ({ rate, discount, amount })),
    labour: f.labour.map((l) => ({ fitter: l.fitterId, amount: l.amount })),
  };
});

/** The same figures, read off a finished bill the way the counter prints it (D-139, D-149, D-188; print/BillPrint.tsx). */
const printed = (d: AnySaleDocument) => {
  const labour = (d.labour ?? []).map((l) => l.amount as number);
  const amounts = d.lines.map((l) => l.lineTotal + l.billShare);
  const total = (all: number[], wanted: (n: number) => boolean) =>
    all.filter(wanted).reduce((n, a) => n + a, 0);
  return {
    lines: d.lines
      .filter((l) => !isReturnedLine(l))
      .map((l) => ({
        ...shownLine(l),
        amount: l.lineTotal + l.billShare,
      })),
    labour: labour.filter((a) => a > 0),
    subtotal: total([...amounts, ...labour], (a) => a > 0),
    returned: total([...amounts, ...labour], (a) => a < 0),
    discount: 0 - d.amounts.billDiscount,
    rounding: d.amounts.rounding,
    total: d.amounts.total,
  };
};

/** The bill paid in cash, or given back in cash, by somebody who may give any discount. */
const paid = (bill: Bill): AnySaleDocument => {
  const input = {
    // Nothing is below its floor here; a part without a list price would need an approval, so it has one.
    bill: {
      ...bill,
      lines: bill.lines.map((l) =>
        l.list !== null
          ? { ...l, floor: money(0) }
          : {
              ...l,
              approval: {
                ...APPROVED,
                kind: 'below_floor',
                values: { list: null, floor: null, price: l.unitPrice },
              } as unknown as Approval<LineApprovalValues>,
            },
      ),
    },
    methods: DELUX_METHODS,
    sellerMaxDiscountBp: 10_000,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    context: { ...CONTEXT, seq: 412, createdAtMs: Date.parse('2027-01-14T11:50:00.000Z'), increment: RS },
  };
  const total = saleTotal(bill, RS).total;
  const tender = {
    payments: total === 0 ? [] : [{ method: 'cash', amount: total, reference: null }],
    cashReceived: total > 0 ? total : null,
  };
  return bill.returns
    ? buildReturnDocument({ ...input, tender, refundApproval: null })
    : buildSaleDocument({ ...input, tender });
};

describe('are the ones the finished bill prints', () => {
  for (const c of figures.cases)
    it(c.name, () => {
      const f = billFigures(billOf(c.input), RS);
      expect(printed(paid(billOf(c.input)))).toEqual({
        ...f,
        lines: f.lines.map(({ rate, discount, amount }) => ({ rate, discount, amount })),
        labour: f.labour.map((l) => l.amount),
      });
    });

  it('and each line says which of the bill it is', () => {
    const bill = billOf(figures.cases[5]!.input);
    expect(billFigures(bill, RS).lines.map((l) => l.id)).toEqual(bill.lines.map((l) => l.id));
  });
});

interface ApprovedInput {
  price: number;
  billDiscount?: number;
  labour?: number;
  approved?: boolean;
}
runGolden(approvedCases as unknown as GoldenFile<ApprovedInput>, (i) => {
  const base = lineOf('l1', { qty: 1000, list: 100_000, price: i.price });
  const line: BillLine = { ...base, floor: money(80_000) };
  const bill: Bill = {
    ...emptyBill(SELLER, TIER),
    lines: [
      i.approved === true
        ? {
            ...line,
            approval: {
              ...APPROVED,
              kind: 'below_list',
              values: { list: line.list, floor: line.floor, price: line.unitPrice },
            } as unknown as Approval<LineApprovalValues>,
          }
        : line,
    ],
    billDiscount: money(i.billDiscount ?? 0),
    labour:
      i.labour === undefined
        ? []
        : [
            {
              id: 'k1',
              fitterId: 'f1',
              amount: money(i.labour),
              approval:
                i.approved === true
                  ? ({ ...APPROVED, values: { limit: 200_000, amount: i.labour } } as never)
                  : null,
            },
          ],
  };
  return pricesApproved(bill, { maxDiscountBp: 1000, labourLimit: money(200_000) });
});
