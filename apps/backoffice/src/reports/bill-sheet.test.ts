import type { BillLineView, BillPaymentView, BillView } from '@erp/contracts';
import { describe, expect, it } from 'vitest';

import { cashOf, discountOf, hasDisc, methodLabel, rateOf, refundOf, sheetTotals } from './bill-sheet';

// The sheet's rules are the counter's printed bill's (packages/print/src/bill/BillPrint.tsx; W2-27 D-139, W2-39 D-149,
// W2-23 D-131), tested on the same cases as BillPrint.test.tsx (W2-40, D-150).

const line = (o: Partial<BillLineView>): BillLineView => ({
  lineNo: 1,
  itemId: 'i1',
  code: 'BRPD001',
  name: 'BRAKE PADS FRONT COROLLA',
  variant: null,
  location: 'SHOP',
  unit: 'PCS',
  qty: 1000,
  allowsFraction: false,
  listPrice: 450000,
  unitPrice: 450000,
  lineDiscount: 0,
  amount: 450000,
  billShare: 0,
  lineTotal: 450000,
  approvals: [],
  returned: null,
  cost: null,
  profit: null,
  noCost: false,
  ...o,
});
const pay = (o: Partial<BillPaymentView>): BillPaymentView => ({
  method: 'cash',
  name: 'Cash',
  amount: 0,
  cashReceived: null,
  change: null,
  reference: null,
  bank: null,
  ...o,
});
const viewOf = (o: Partial<BillView>) =>
  ({
    lines: [],
    labour: [],
    payments: [],
    totals: { lines: 0, billDiscount: 0, rounding: 0, tax: 0, labour: 0, total: 0 },
    ...o,
  }) as BillView;

/** Sold below its list: 2 × Rs 4,500 list, Rs 4,200 paid. */
const pads = line({ qty: 2000, unitPrice: 420000, lineDiscount: 60000, amount: 840000, lineTotal: 840000 });
/** Sold above its list: 1.5 m at Rs 350 against Rs 300 (a negative list − price). */
const hose = line({
  lineNo: 2,
  code: 'HOSE001',
  unit: 'METER',
  qty: 1500,
  allowsFraction: true,
  listPrice: 30000,
  unitPrice: 35000,
  lineDiscount: -7500,
  amount: 52500,
  lineTotal: 52500,
});
/** Back from an earlier bill at its refund rate. */
const back = line({
  code: 'HOSE001',
  unit: 'METER',
  qty: -1000,
  listPrice: null,
  unitPrice: 33300,
  amount: -33300,
  lineTotal: -33300,
  returned: { reason: 'wrong_part', condition: 'resellable', note: null, billNumber: 'C03-S000400' },
});

describe("the sheet's lines (D-139)", () => {
  it('a line sold below its list shows the list price as Rate and what came off as Disc', () => {
    expect([rateOf(pads), discountOf(pads)]).toEqual([450000, 60000]);
    // Qty × Rate − Disc = Amount.
    expect((pads.qty / 1000) * rateOf(pads) - discountOf(pads)!).toBe(pads.amount);
  });

  it('above its list, or with no list price: the price charged, never a negative discount', () => {
    expect([rateOf(hose), discountOf(hose)]).toEqual([35000, null]);
    expect([rateOf(line({ listPrice: null })), discountOf(line({ listPrice: null }))]).toEqual([
      450000,
      null,
    ]);
  });

  it('a lower price is the Rate; only a typed discount is a Disc, off that price (W2-79, D-188)', () => {
    const lower = { ...pads, rate: 420000 };
    expect([rateOf(lower), discountOf(lower)]).toEqual([420000, null]);
    expect(hasDisc(viewOf({ lines: [lower] }))).toBe(false);
    const both = { ...pads, rate: 430000 };
    expect([rateOf(both), discountOf(both)]).toEqual([430000, 20000]);
    // No rate, or null: a bill from before, or a discount off the list price.
    expect([rateOf({ ...pads, rate: null }), discountOf({ ...pads, rate: null })]).toEqual([450000, 60000]);
  });

  it('a returned line shows its refund rate and no discount, even below its list', () => {
    expect([rateOf(back), discountOf(back)]).toEqual([33300, null]);
    const belowList = { ...back, listPrice: 45000, lineDiscount: 11700 };
    expect([rateOf(belowList), discountOf(belowList)]).toEqual([33300, null]);
  });

  it('the Disc column shows only on a bill with a line sold below its list', () => {
    expect(hasDisc(viewOf({ lines: [hose, pads] }))).toBe(true);
    expect(hasDisc(viewOf({ lines: [hose, back] }))).toBe(false);
  });
});

describe("the sheet's totals", () => {
  it('Subtotal is the sold Amounts with Labour Charges charged; Returned is the refunds, Labour refunds too', () => {
    const t = sheetTotals(
      viewOf({
        lines: [back, pads],
        labour: [
          { lineNo: 3, fitterCode: 'F1', fitterName: 'Akram', amount: 150000 },
          { lineNo: 4, fitterCode: 'F1', fitterName: 'Akram', amount: -50000 },
        ],
        totals: { lines: 806700, billDiscount: 0, rounding: 0, tax: 0, labour: 100000, total: 906700 },
      }),
    );
    expect(t).toEqual({
      subtotal: 990000,
      returned: -83300,
      discount: null,
      rounding: null,
      tax: null,
      total: 906700,
    });
  });

  it('no Returned row without a refund; a bill discount, rounding and tax show as they are', () => {
    const t = sheetTotals(
      viewOf({
        lines: [pads, hose],
        totals: { lines: 892500, billDiscount: 2500, rounding: 50, tax: 1000, labour: 0, total: 891050 },
      }),
    );
    expect(t).toEqual({
      subtotal: 892500,
      returned: null,
      discount: -2500,
      rounding: 50,
      tax: 1000,
      total: 891050,
    });
  });
});

describe("the sheet's payments", () => {
  it('a bank is named after its method (W2-23); the cash row gives what was handed over and the change', () => {
    expect(methodLabel(pay({ name: 'Bank transfer', bank: 'Bank: Meezan 3' }))).toBe(
      'Bank transfer · Bank: Meezan 3',
    );
    expect(methodLabel(pay({ name: 'JazzCash' }))).toBe('JazzCash');
    const v = viewOf({
      payments: [
        pay({ method: 'jazzcash', name: 'JazzCash', amount: 500000 }),
        pay({ amount: 619000, cashReceived: 700000, change: 81000 }),
      ],
    });
    expect(cashOf(v)).toEqual({ received: 700000, change: 81000 });
    // The exact amount handed over: none stored, so the amount itself.
    expect(cashOf(viewOf({ payments: [pay({ amount: 619000, change: 0 })] }))).toEqual({
      received: 619000,
      change: 0,
    });
    expect(cashOf(viewOf({ payments: [pay({ method: 'jazzcash', amount: 5000 })] }))).toBeNull();
  });

  it('a refund: due at the cash desk, credited to the account, or refunded by its method', () => {
    expect(refundOf(viewOf({ payments: [pay({ amount: -116000 })] }))).toEqual({
      kind: 'desk',
      amount: 116000,
      method: 'Cash',
    });
    expect(
      refundOf(viewOf({ payments: [pay({ method: 'on_account', name: 'On account', amount: -116000 })] })),
    ).toMatchObject({ kind: 'account', amount: 116000 });
    expect(
      refundOf(
        viewOf({
          payments: [
            pay({ method: 'bank_transfer', name: 'Bank transfer', bank: 'Bank: HBL', amount: -5000 }),
          ],
        }),
      ),
    ).toEqual({ kind: 'method', amount: 5000, method: 'Bank transfer · Bank: HBL' });
    expect(refundOf(viewOf({ payments: [pay({ amount: 5000 })] }))).toBeNull();
  });
});
