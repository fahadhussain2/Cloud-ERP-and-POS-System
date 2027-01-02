import { describe, expect, it } from 'vitest';

import { SaleDocumentV1 } from './documents';

// The sale document's wire schema (sync spec §6.1): a counter's finalized bill must pass, a malformed one must not.

const ID = (n: string) => `019a0000-0000-7000-8000-0000000000${n}`;

const sale = () => ({
  version: 1,
  id: '019a3f6e-7b10-7c3a-9d2e-5b8f1a2c3d4e',
  family: 'S',
  seq: 412,
  number: 'C03-S000412',
  kind: 'sale',
  deviceId: ID('d1'),
  branchId: ID('e1'),
  createdAt: '2026-11-02T10:15:30.000Z',
  businessDate: '2026-11-02',
  sellerId: ID('a1'),
  tierId: ID('b1'),
  customerId: null,
  walkinPhone: null,
  lines: [
    {
      lineNo: 1,
      itemId: ID('c1'),
      qty: 2000,
      listPrice: 145000,
      floorPrice: 130000,
      unitPrice: 145000,
      lineDiscount: 0,
      billShare: 3671,
      lineTotal: 286329,
    },
    {
      lineNo: 2,
      itemId: ID('c2'),
      qty: 1000,
      listPrice: 65000,
      floorPrice: 60000,
      unitPrice: 55000,
      lineDiscount: 10000,
      billShare: 696,
      lineTotal: 54304,
    },
    {
      lineNo: 3,
      itemId: ID('c3'),
      qty: 1500,
      listPrice: null,
      floorPrice: null,
      unitPrice: 33300,
      lineDiscount: 0,
      billShare: 633,
      lineTotal: 49317,
    },
  ],
  amounts: {
    subtotal: 404950,
    lineDiscountTotal: 10000,
    billDiscount: 5000,
    rounding: 50,
    taxTotal: 0,
    total: 390000,
  },
  payments: [
    { method: 'cash', amount: 200000, cashReceived: 250000, changeDue: 50000, reference: null },
    { method: 'jazzcash', amount: 190000, cashReceived: null, changeDue: null, reference: 'JC-88123' },
  ],
  cashDue: 200000,
  handoverStatus: 'pending',
  overrides: [
    {
      kind: 'below_floor',
      lineNo: 2,
      requestedBy: ID('a1'),
      approvedBy: ID('a2'),
      reason: 'customer_bargain',
      note: null,
      at: '2026-11-02T10:14:05.000Z',
      values: { list: 65000, floor: 60000, price: 55000 },
    },
    {
      kind: 'below_floor',
      lineNo: null,
      requestedBy: ID('a1'),
      approvedBy: ID('a2'),
      reason: 'other',
      note: 'Owner said so',
      at: '2026-11-02T10:15:00.000Z',
      values: { billDiscount: 5000, lines: [{ lineNo: 1, qty: 2000, unitPrice: 145000 }] },
    },
  ],
  clientVersion: '0.6.0',
});

type Sale = ReturnType<typeof sale>;
const accepts = (doc: unknown) => SaleDocumentV1.safeParse(doc).success;
const without = (key: keyof Sale) => {
  const doc: Partial<Sale> = sale();
  delete doc[key];
  return doc;
};

describe('SaleDocumentV1', () => {
  it("accepts a counter's finalized sale", () => {
    expect(SaleDocumentV1.safeParse(sale()).error).toBeUndefined();
  });

  it('accepts a sale paid without cash and without overrides', () => {
    expect(
      accepts({
        ...sale(),
        payments: [{ method: 'raast', amount: 390000, cashReceived: null, changeDue: null, reference: 'R1' }],
        cashDue: 0,
        handoverStatus: 'not_applicable',
        overrides: [],
      }),
    ).toBe(true);
  });

  it('refuses money that is not whole minor units', () => {
    expect(accepts({ ...sale(), cashDue: 2000.5 })).toBe(false);
    expect(accepts({ ...sale(), amounts: { ...sale().amounts, total: '390000' } })).toBe(false);
  });

  it('refuses a quantity that is not whole thousandths, or not above 0', () => {
    const line = sale().lines[0]!;
    expect(accepts({ ...sale(), lines: [{ ...line, qty: 1.5 }] })).toBe(false);
    expect(accepts({ ...sale(), lines: [{ ...line, qty: 0 }] })).toBe(false);
  });

  it('refuses another version, family or kind', () => {
    expect(accepts({ ...sale(), version: 2 })).toBe(false);
    expect(accepts({ ...sale(), family: 'H' })).toBe(false);
    expect(accepts({ ...sale(), kind: 'return' })).toBe(false);
  });

  it('refuses an id that is not a UUID, a bad date or a bad number', () => {
    expect(accepts({ ...sale(), id: 'doc-1' })).toBe(false);
    expect(accepts({ ...sale(), businessDate: '02/11/2026' })).toBe(false);
    expect(accepts({ ...sale(), createdAt: 'yesterday' })).toBe(false);
    expect(accepts({ ...sale(), number: 'C03-412' })).toBe(false);
  });

  it('refuses an unknown payment method, override kind or reason', () => {
    const p = sale().payments[0]!;
    const o = sale().overrides[0]!;
    expect(accepts({ ...sale(), payments: [{ ...p, method: 'voucher' }] })).toBe(false);
    expect(accepts({ ...sale(), overrides: [{ ...o, kind: 'void' }] })).toBe(false);
    expect(accepts({ ...sale(), overrides: [{ ...o, reason: 'because' }] })).toBe(false);
  });

  it("refuses an override whose values don't match it: a line's price, or the bill discount (W1-07)", () => {
    const [line, bill] = sale().overrides;
    expect(accepts({ ...sale(), overrides: [{ ...line!, values: bill!.values }] })).toBe(false);
    expect(accepts({ ...sale(), overrides: [{ ...bill!, values: line!.values }] })).toBe(false);
  });

  it('refuses a document without lines or payments, or missing a field', () => {
    expect(accepts({ ...sale(), lines: [] })).toBe(false);
    expect(accepts({ ...sale(), payments: [] })).toBe(false);
    expect(accepts(without('amounts'))).toBe(false);
    expect(accepts(without('sellerId'))).toBe(false);
  });

  it('refuses fields it does not know', () => {
    expect(accepts({ ...sale(), discountCode: 'X' })).toBe(false);
  });

  // W1-09 (sync spec §6.1, D-096): additive fields, so every bill written before still parses (the base sale above).
  const onAccount = () => ({
    ...sale(),
    customerId: ID('f1'),
    payments: [
      { method: 'on_account', amount: 390000, cashReceived: null, changeDue: null, reference: null },
    ],
    cashDue: 0,
    handoverStatus: 'not_applicable',
    overrides: [
      {
        kind: 'credit_limit',
        lineNo: null,
        requestedBy: ID('a1'),
        approvedBy: ID('a2'),
        reason: 'pay_soon',
        note: null,
        at: '2026-11-02T10:15:20.000Z',
        values: { limit: 10000000, balance: 9800000, unsynced: 0, amount: 390000 },
      },
      {
        kind: 'offline_cap',
        lineNo: null,
        requestedBy: ID('a1'),
        approvedBy: ID('a2'),
        reason: 'owner_instruction',
        note: null,
        at: '2026-11-02T10:15:20.000Z',
        values: { cap: 2500000, offlineToday: 2400000, amount: 390000 },
      },
    ],
    credit: {
      offline: true,
      balance: 9800000,
      balanceAsOf: '2026-11-02T06:00:00.000Z',
      unsynced: 0,
      offlineToday: 2400000,
    },
  });

  it('accepts a sale on account with its credit approvals and the counter’s credit view (W1-09)', () => {
    expect(SaleDocumentV1.safeParse(onAccount()).error).toBeUndefined();
    expect(
      accepts({ ...onAccount(), credit: { ...onAccount().credit, balance: -50000, balanceAsOf: null } }),
    ).toBe(true);
  });

  it('accepts a walk-in phone without a customer, and refuses one with a customer (W1-09)', () => {
    expect(accepts({ ...sale(), walkinPhone: '03001234567' })).toBe(true);
    expect(accepts({ ...sale(), customerId: ID('f1'), walkinPhone: '03001234567' })).toBe(false);
  });

  it("refuses a credit override whose values don't match its kind, or tied to a line (W1-09)", () => {
    const [limit, cap] = onAccount().overrides;
    expect(accepts({ ...onAccount(), overrides: [{ ...limit!, values: cap!.values }] })).toBe(false);
    expect(accepts({ ...onAccount(), overrides: [{ ...cap!, values: limit!.values }] })).toBe(false);
    expect(accepts({ ...onAccount(), overrides: [{ ...limit!, lineNo: 1 }] })).toBe(false);
    expect(accepts({ ...onAccount(), overrides: [{ ...limit!, reason: 'customer_bargain' }] })).toBe(false);
  });

  it('accepts a note of 1 to 200 characters, and a bill without one as before (W2-75, D-184)', () => {
    expect(accepts({ ...sale(), note: 'Call before coming' })).toBe(true);
    expect(accepts({ ...sale(), note: 'x'.repeat(200) })).toBe(true);
    expect(accepts({ ...sale(), note: '' })).toBe(false);
    expect(accepts({ ...sale(), note: 'x'.repeat(201) })).toBe(false);
    // No note is no field, never null: the counter that sends one is on this version.
    expect(accepts({ ...sale(), note: null })).toBe(false);
    expect('note' in SaleDocumentV1.parse(sale())).toBe(false);
  });

  it('accepts a line with its price before the typed discount, and one without as before (W2-79, D-188)', () => {
    const [line, lower] = sale().lines;
    const rated = (rate: unknown) => ({ ...sale(), lines: [line!, { ...lower!, rate }] });
    expect(SaleDocumentV1.parse(rated(55000)).lines[1]).toMatchObject({ unitPrice: 55000, rate: 55000 });
    expect(accepts(rated(60000))).toBe(true);
    // Below the price charged it doesn't add up: the server takes the bill and reports it (rule 7).
    expect(accepts(rated(50000))).toBe(true);
    for (const rate of [-1, 550.5, '55000', null]) expect(accepts(rated(rate))).toBe(false);
    expect('rate' in SaleDocumentV1.parse(sale()).lines[1]!).toBe(false);
  });

  it('refuses a credit view with unknown fields or negative totals (W1-09)', () => {
    const credit = onAccount().credit;
    expect(accepts({ ...onAccount(), credit: { ...credit, limit: 1 } })).toBe(false);
    expect(accepts({ ...onAccount(), credit: { ...credit, unsynced: -1 } })).toBe(false);
  });
});

// W2-39 (D-149): Labour Charges, the fitter's money on the bill, numbered after the item lines; optional and additive,
// so every bill written before still parses (D-096).
describe('SaleDocumentV1 with Labour Charges (W2-39)', () => {
  const labour = (lines: object[], labourTotal: number) => ({
    ...sale(),
    labour: lines,
    amounts: { ...sale().amounts, labourTotal, total: sale().amounts.total + labourTotal },
  });
  const charge = (lineNo: number, amount: number, extra: object = {}) => ({
    lineNo,
    fitterId: ID('f1'),
    amount,
    ...extra,
  });
  const overLimit = {
    kind: 'labour_over_limit',
    lineNo: 4,
    requestedBy: ID('a1'),
    approvedBy: ID('a2'),
    reason: 'big_job',
    note: null,
    at: '2026-11-02T10:14:30.000Z',
    values: { limit: 1000000, amount: 1200000 },
  };

  it('accepts Labour Charges after the item lines, and two fitters on one bill', () => {
    expect(SaleDocumentV1.safeParse(labour([charge(4, 250000)], 250000)).error).toBeUndefined();
    expect(accepts(labour([charge(4, 250000), charge(5, 150000, { fitterId: ID('f2') })], 400000))).toBe(
      true,
    );
  });

  it('still accepts a bill written before, with neither labour nor a labour total', () => {
    expect(accepts(sale())).toBe(true);
  });

  it('accepts a bill of Labour Charges only, and still refuses one with neither lines nor labour', () => {
    expect(accepts({ ...labour([charge(1, 250000)], 250000), lines: [] })).toBe(true);
    expect(accepts({ ...labour([], 0), lines: [] })).toBe(false);
  });

  it.each([
    ['a charge of 0', charge(4, 0)],
    ['a negative charge (a refund is only on a return)', charge(4, -250000)],
    ['a charge that is not whole minor units', charge(4, 2500.5)],
    ['no fitter', { lineNo: 4, amount: 250000 }],
    ['an unknown field', charge(4, 250000, { note: 'x' })],
    [
      'an original bill line on a sale',
      charge(4, 250000, { returnOf: { documentId: ID('99'), number: 'C03-S000400', lineNo: 2 } }),
    ],
  ])('refuses %s', (_name, line) => {
    expect(accepts(labour([line], 250000))).toBe(false);
  });

  it('accepts an approval for Labour Charges above the limit, tied to its line', () => {
    expect(
      SaleDocumentV1.safeParse({ ...labour([charge(4, 1200000)], 1200000), overrides: [overLimit] }).error,
    ).toBeUndefined();
  });

  it("refuses a labour approval with no line, another kind's values or an unknown reason", () => {
    const doc = labour([charge(4, 1200000)], 1200000);
    expect(accepts({ ...doc, overrides: [{ ...overLimit, lineNo: null }] })).toBe(false);
    expect(accepts({ ...doc, overrides: [{ ...overLimit, values: { list: 1, floor: 1, price: 1 } }] })).toBe(
      false,
    );
    expect(accepts({ ...doc, overrides: [{ ...overLimit, reason: 'customer_bargain' }] })).toBe(false);
  });
});
