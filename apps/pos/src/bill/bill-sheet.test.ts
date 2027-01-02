import type { CounterBillView } from '@erp/contracts';
import { buildSaleDocument, money, qty, type Money, type Qty } from '@erp/domain';
import { describe, expect, it } from 'vitest';

import type { FindBillDetail, PulledBill } from '../db/find-bill';
import {
  sheetFromDocument,
  sheetFromSummary,
  sheetFromView,
  type SheetHead,
  type SheetNames,
} from './bill-sheet';

// Find bill's invoice (W2-49 plan part B, D-158): one model, three sources. This counter's document is whole; the
// server's answer is whole and carries every counter's copies; the pulled summary has the fitter but not the
// salesman, the discounts, cash received or change (the invoice reads *When online*).

const SARA = '019a0000-0000-7000-8000-0000000000a1';
const RAFIQ = '019a0000-0000-7000-8000-0000000000e7';
const KHAN = {
  id: '019a0000-0000-7000-8000-0000000000f7',
  code: 'C0042',
  name: 'Khan Motors',
  phone: '0300-1234567',
  balance: money(1250000),
};
const HEAD: SheetHead = { shopName: 'Delux Autos', headerLines: ['Shop 14, Auto Market'], policy: null };
const NAMES: SheetNames = {
  method: (code) => ({ cash: 'Cash', on_account: 'On account' })[code] ?? code,
  person: (id) => (id === SARA ? 'Sara' : id),
  fitter: (id) => (id === RAFIQ ? 'Rafiq' : null),
};
const ITEMS = {
  'i-brpd': { code: 'BRPD001', name: 'BRAKE PADS CIVIC', unit: 'PCS', oem: '45022-S5A', rack: 'A-12' },
};

// Two pads, list Rs 4,500, sold at Rs 4,300; Rafiq's Rs 500; Rs 10,000 handed over for Rs 9,100.
const sale = buildSaleDocument({
  bill: {
    version: 1,
    sellerId: SARA,
    tierId: '019a0000-0000-7000-8000-0000000000b1',
    lines: [
      {
        id: 'l1',
        itemId: 'i-brpd',
        qty: 2000 as Qty,
        allowsFraction: false,
        list: money(450000),
        floor: money(400000),
        unitPrice: money(430000),
        approval: null,
      },
    ],
    billDiscount: money(0),
    billApproval: null,
    labour: [{ id: 'f1', fitterId: RAFIQ, amount: money(50000), approval: null }],
  },
  tender: {
    payments: [{ method: 'cash', amount: money(910000), reference: null }],
    cashReceived: money(1000000),
  },
  methods: [{ code: 'cash', isCash: true, requiresReference: false }],
  sellerMaxDiscountBp: 10_000,
  customer: { id: KHAN.id, walkinPhone: null },
  credit: null,
  creditApproval: null,
  context: {
    id: '019a3f6e-7b10-7c3a-9d2e-000000000001',
    seq: 4512,
    deviceId: '019a0000-0000-7000-8000-0000000000d1',
    deviceCode: 'C03',
    branchId: '019a0000-0000-7000-8000-0000000000e1',
    createdAtMs: Date.parse('2026-12-15T09:32:00.000Z'),
    timeZone: 'Asia/Karachi',
    cutoffHour: 4,
    increment: 100 as Money,
    clientVersion: '0.9.0',
  },
});

const detail = (over: Partial<FindBillDetail> = {}): FindBillDetail => ({
  row: {
    id: sale.id,
    number: sale.number,
    counter: 'C03',
    kind: 'sale',
    businessDate: sale.businessDate,
    createdAt: sale.createdAt,
    customer: KHAN,
    walkinPhone: null,
    lines: 1,
    paidBy: 'cash',
    total: sale.amounts.total,
    status: 'part_returned',
    replaces: null,
  },
  document: null,
  voided: null,
  summary: null,
  customer: KHAN,
  since: [{ lineNo: 1, qty: qty(1000), number: 'C01-S002110', date: '2026-12-15' }],
  returns: [{ number: 'C01-S002110', date: '2026-12-15', total: money(-430000), voided: false }],
  copiesHere: 1,
  items: ITEMS,
  ...over,
});

describe("Find bill's invoice", () => {
  it('has the note of the bill from its document and from the server; offline it is not known (W2-75, D-184)', () => {
    const noted = { ...sale, note: 'Call before coming' };
    expect(sheetFromDocument(detail({ document: noted }), noted, HEAD, NAMES).note).toBe(
      'Call before coming',
    );
    expect(sheetFromDocument(detail({ document: sale }), sale, HEAD, NAMES).note).toBeNull();
  });

  it("from this counter's own document: whole, with the list price and Disc, the cash, and the copies here", () => {
    const s = sheetFromDocument(detail({ document: sale }), sale, HEAD, NAMES);
    expect(s).toMatchObject({
      source: 'counter',
      number: sale.number,
      counter: 'C03',
      status: 'part_returned',
      salesman: 'Sara',
      customer: KHAN,
      head: HEAD,
      discounts: true,
      subtotal: 910000,
      refunds: null,
      billDiscount: 0,
      total: 910000,
      payments: [{ name: 'Cash', amount: 910000, reference: null }],
      cash: { received: 1000000, change: 90000 },
      copies: 1,
      void: null,
    });
    expect(s.lines).toEqual([
      {
        no: 1,
        itemId: 'i-brpd',
        code: 'BRPD001',
        name: 'BRAKE PADS CIVIC',
        oem: '45022-S5A',
        rack: 'A-12',
        qty: 2000,
        unit: 'PCS',
        rate: 450000,
        disc: 40000,
        amount: 860000,
        returned: null,
        since: [{ qty: 1000, number: 'C01-S002110', date: '2026-12-15' }],
      },
    ]);
    expect(s.labour).toEqual([{ no: 2, fitter: 'Rafiq', amount: 50000 }]);
  });

  it('a lower price is the rate, and only a typed discount is a Disc: here and from the server (W2-79, D-188)', () => {
    // The pads at Rs 4,300 against a list of Rs 4,500.
    for (const [rate, expected, discounts] of [
      [430000, { rate: 430000, disc: null, amount: 860000 }, false],
      [440000, { rate: 440000, disc: 20000, amount: 860000 }, true],
    ] as const) {
      const sold = { ...sale, lines: [{ ...sale.lines[0]!, rate: money(rate) }] };
      const mine = sheetFromDocument(detail({ document: sold }), sold, HEAD, NAMES);
      expect(mine.lines[0]).toMatchObject(expected);
      expect(mine.discounts).toBe(discounts);
      const view = {
        bill: { customer: null, returnOfDate: null },
        sheet: HEAD,
        void: null,
        lines: sold.lines.map((l) => ({
          ...l,
          code: 'BRPD001',
          name: 'PADS',
          amount: 860000,
          returned: null,
        })),
        labour: [],
        totals: { billDiscount: 0, rounding: 0, total: 860000 },
        payments: [],
        related: { returns: [], returnOf: null },
        copies: 0,
      } as unknown as CounterBillView;
      const theirs = sheetFromView(detail(), view);
      expect(theirs.lines[0]).toMatchObject(expected);
      expect(theirs.discounts).toBe(discounts);
    }
  });

  it("from the server's answer: its salesman, the bank, every counter's copies, the balance this counter has", () => {
    const view = {
      bill: {
        id: sale.id,
        number: sale.number,
        kind: 'sale',
        status: 'finalized',
        businessDate: sale.businessDate,
        createdAt: sale.createdAt,
        salesman: 'Sara Ahmed',
        customer: { id: KHAN.id, code: KHAN.code, name: KHAN.name },
        walkinPhone: null,
        returnOfDate: null,
      },
      sheet: {
        shopName: 'Delux Autos',
        headerLines: ['Main branch'],
        policy: 'No returns on electrical parts.',
      },
      void: null,
      lines: [
        {
          lineNo: 1,
          itemId: 'i-brpd',
          code: 'BRPD001',
          name: 'BRAKE PADS',
          unit: 'PCS',
          qty: 2000,
          listPrice: 450000,
          unitPrice: 430000,
          lineDiscount: 40000,
          amount: 860000,
          returned: null,
        },
      ],
      labour: [{ lineNo: 2, fitterCode: 'F01', fitterName: 'Rafiq', amount: 50000 }],
      totals: { lines: 860000, billDiscount: 0, rounding: 0, tax: 0, labour: 50000, total: 910000 },
      payments: [
        {
          method: 'cash',
          name: 'Cash',
          amount: 600000,
          cashReceived: 1000000,
          change: 400000,
          reference: null,
          bank: null,
        },
        {
          method: 'bank',
          name: 'Bank transfer',
          amount: 310000,
          cashReceived: null,
          change: null,
          reference: 'T-9',
          bank: 'Meezan 3',
        },
      ],
      related: {
        returns: [{ number: 'C01-S002110', date: '2026-12-15', status: 'finalized', total: -430000 }],
        returnOf: null,
      },
      copies: 4,
    } as unknown as CounterBillView;
    const s = sheetFromView(detail(), view);
    expect(s).toMatchObject({
      source: 'server',
      salesman: 'Sara Ahmed',
      customer: KHAN,
      head: view.sheet,
      discounts: true,
      payments: [
        { name: 'Cash', amount: 600000, reference: null },
        { name: 'Bank transfer · Meezan 3', amount: 310000, reference: 'T-9' },
      ],
      cash: { received: 1000000, change: 400000 },
      returns: [{ number: 'C01-S002110', date: '2026-12-15', total: -430000, voided: false }],
      copies: 4,
      // An answer from before the note has none (W2-75).
      note: null,
    });
    expect(sheetFromView(detail(), { ...view, bill: { ...view.bill, note: 'Call first' } }).note).toBe(
      'Call first',
    );
    // The name as this counter has it (with the size), the part number and rack from its catalog.
    expect(s.lines[0]).toMatchObject({
      name: 'BRAKE PADS CIVIC',
      oem: '45022-S5A',
      rack: 'A-12',
      rate: 450000,
      disc: 40000,
    });
    expect(s.labour).toEqual([{ no: 2, fitter: 'Rafiq', amount: 50000 }]);
  });

  it('from the pulled summary: the fitter, and When online for the salesman, discounts, cash received and change', () => {
    const summary: PulledBill = {
      id: sale.id,
      number: 'C02-S000412',
      kind: 'sale',
      status: 'finalized',
      businessDate: '2026-12-15',
      createdAt: sale.createdAt,
      customerId: KHAN.id,
      walkinPhone: null,
      total: money(910000),
      returnOf: null,
      lines: [
        { lineNo: 1, itemId: 'i-brpd', qty: qty(2000), unitPrice: money(430000), lineTotal: money(860000) },
      ],
      labour: [{ lineNo: 2, fitterId: RAFIQ, amount: money(50000) }],
      payments: [{ method: 'cash', amount: money(910000) }],
    };
    const s = sheetFromSummary(detail({ summary }), summary, HEAD, NAMES);
    expect(s).toMatchObject({
      source: 'summary',
      salesman: null,
      discounts: null,
      billDiscount: null,
      subtotal: 910000,
      total: 910000,
      cash: { received: null, change: null },
      payments: [{ name: 'Cash', amount: 910000, reference: null }],
      copies: 1,
    });
    expect(s.lines[0]).toMatchObject({ code: 'BRPD001', rate: 430000, disc: null, amount: 860000 });
    expect(s.labour).toEqual([{ no: 2, fitter: 'Rafiq', amount: 50000 }]);
  });
});
