import type { BillView } from '@erp/contracts';
import {
  addReturn,
  billCode,
  buildReturnDocument,
  buildSaleDocument,
  emptyBill,
  isReturnedLine,
  money,
  qty,
  saleTotal,
  type AnySaleDocument,
  type Bill,
  type Money,
  type Qty,
  type SaleDocument,
} from '@erp/domain';
import { BillPrint, printJobFromBillView, type CopyBase, type PrintJob } from '@erp/print/bill';
import { cleanup, render } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import { i18n } from '../i18n';

// A copy of another counter's bill (W2-49 plan part B, D-158): built from the server's Bill details, it prints the same
// page as the bill printed from its own document (owner answer 5): the golden comparison, on a sale with a line below
// its list price, a bill discount, Labour Charges, a customer, cash with change and a second method; on a return; and
// on a voided bill with its VOID band.

const METHODS = [
  { code: 'cash', isCash: true, requiresReference: false },
  { code: 'jazzcash', isCash: false, requiresReference: true },
] as const;
const SARA = '019a0000-0000-7000-8000-0000000000a1';
const RETAIL = '019a0000-0000-7000-8000-0000000000b1';
const KHAN = { id: '019a0000-0000-7000-8000-0000000000f7', code: 'C0042', name: 'Khan Motors' };
const RAFIQ = '019a0000-0000-7000-8000-0000000000e7';
const ITEMS = {
  'i-brpd': { code: 'BRPD001', name: 'BRAKE PADS FRONT COROLLA', unit: 'PCS' },
  'i-hose': { code: 'HOSE001', name: 'FUEL HOSE', unit: 'METER' },
};
const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const NAMES: Record<string, string> = { cash: 'Cash', jazzcash: 'JazzCash' };
let n = 0;
const context = (code = 'C03') => ({
  id: `019a3f6e-7b10-7c3a-9d2e-${String(++n).padStart(12, '0')}`,
  seq: n,
  deviceId: '019a0000-0000-7000-8000-0000000000d1',
  deviceCode: code,
  branchId: '019a0000-0000-7000-8000-0000000000e1',
  createdAtMs: Date.parse('2026-11-02T10:15:30.000Z') + n * 60_000,
  timeZone: 'Asia/Karachi',
  cutoffHour: 4,
  increment: 100 as Money,
  clientVersion: '0.6.0',
});

// Pads at list less Rs 200 (Rs 4,300), 1.5 m of hose at Rs 333, Rs 50 off the bill, Rs 500 for Rafiq's fitting:
// Rs 4,300 + Rs 499.50 − Rs 50 + Rs 500 = Rs 5,249.50, rounded to Rs 5,250: Rs 3,250 cash (Rs 5,000 handed over) and
// Rs 2,000 JazzCash.
const bill: Bill = {
  version: 1,
  sellerId: SARA,
  tierId: RETAIL,
  lines: [
    {
      id: 'l1',
      itemId: 'i-brpd',
      qty: 1000 as Qty,
      allowsFraction: false,
      list: money(450000),
      floor: money(400000),
      unitPrice: money(430000),
      approval: null,
    },
    {
      id: 'l2',
      itemId: 'i-hose',
      qty: 1500 as Qty,
      allowsFraction: true,
      list: money(33300),
      floor: money(30000),
      unitPrice: money(33300),
      approval: null,
    },
  ],
  billDiscount: money(5000),
  billApproval: null,
  labour: [{ id: 'f1', fitterId: RAFIQ, amount: money(50000), approval: null }],
};
const sale = buildSaleDocument({
  bill,
  tender: {
    payments: [
      { method: 'cash', amount: money(325000), reference: null },
      { method: 'jazzcash', amount: money(200000), reference: 'JC-1' },
    ],
    cashReceived: money(500000),
  },
  methods: METHODS,
  // The owner's limit: no approval is asked for (W2-27's rule isn't what this test is about).
  sellerMaxDiscountBp: 10_000,
  customer: { id: KHAN.id, walkinPhone: null },
  credit: null,
  creditApproval: null,
  context: context(),
});

/** The hose back on another counter, refunded in cash. */
const returnBill = addReturn(emptyBill(SARA, RETAIL), {
  source: {
    kind: 'bill',
    id: sale.id,
    number: sale.number,
    businessDate: sale.businessDate,
    customerId: KHAN.id,
  },
  lines: [
    {
      id: 'r1',
      itemId: 'i-hose',
      qty: qty(1500),
      allowsFraction: true,
      reason: 'wrong_part',
      note: null,
      condition: 'resellable',
      original: { line: sale.lines[1]!, returned: { qty: qty(0), refund: money(0) } },
      price: null,
      suggested: null,
    },
  ],
  needs: [],
  approval: null,
});
const back = buildReturnDocument({
  bill: returnBill,
  tender: {
    payments: [{ method: 'cash', amount: saleTotal(returnBill, money(100)).total, reference: null }],
    cashReceived: null,
  },
  methods: METHODS,
  sellerMaxDiscountBp: 0,
  customer: { id: KHAN.id, walkinPhone: null },
  credit: null,
  creditApproval: null,
  refundApproval: null,
  context: context('C01'),
});

/** The server's Bill details of a document, as part A answers it for a counter (no cost, no trace). */
function viewOf(d: AnySaleDocument, over: Partial<BillView> = {}): BillView {
  const amounts = d.lines.map((l) => l.lineTotal + l.billShare);
  return {
    money: MONEY,
    values: false,
    canTrace: false,
    bill: {
      id: d.id,
      number: d.number,
      kind: d.kind,
      status: 'finalized',
      businessDate: d.businessDate,
      createdAt: d.createdAt,
      device: d.number.split('-')[0]!,
      priceTier: 'Retail',
      salesman: 'Sara',
      held: null,
      customer: d.customerId === KHAN.id ? KHAN : null,
      walkinPhone: d.walkinPhone,
      code: billCode({ number: d.number, cashDue: d.cashDue }, money(100)),
      returnOfDate: d.version === 2 ? (d.returnOf?.businessDate ?? null) : null,
      noReceiptRef: d.version === 2 ? (d.noReceipt?.ref ?? null) : null,
      ...(d.note === undefined ? {} : { note: d.note }),
    },
    sheet: { shopName: 'Delux Autos', headerLines: [], policy: null, paperFormat: 'a5' },
    handover: { status: 'pending', number: null, desk: null, cashier: null, at: null },
    void: null,
    lines: d.lines.map((l, i) => ({
      lineNo: l.lineNo,
      itemId: l.itemId,
      code: ITEMS[l.itemId as keyof typeof ITEMS].code,
      name: ITEMS[l.itemId as keyof typeof ITEMS].name,
      variant: null,
      location: 'SHOP',
      unit: ITEMS[l.itemId as keyof typeof ITEMS].unit,
      qty: l.qty,
      allowsFraction: l.itemId === 'i-hose',
      listPrice: l.listPrice,
      unitPrice: l.unitPrice,
      rate: isReturnedLine(l) ? null : (l.rate ?? null),
      lineDiscount: l.lineDiscount,
      amount: amounts[i]!,
      billShare: l.billShare,
      lineTotal: l.lineTotal,
      approvals: [],
      returned: isReturnedLine(l)
        ? { reason: l.reason, condition: l.condition, note: l.note, billNumber: l.returnOf?.number ?? null }
        : null,
      cost: null,
      profit: null,
      noCost: false,
    })),
    labour: (d.labour ?? []).map((l) => ({
      lineNo: l.lineNo,
      fitterCode: 'F01',
      fitterName: 'Rafiq',
      amount: l.amount,
    })),
    totals: {
      lines: amounts.reduce((s, a) => s + a, 0),
      billDiscount: d.amounts.billDiscount,
      rounding: d.amounts.rounding,
      tax: d.amounts.taxTotal,
      labour: d.amounts.labourTotal ?? 0,
      total: d.amounts.total,
    },
    billApprovals: [],
    payments: d.payments.map((p) => ({
      method: p.method,
      name: NAMES[p.method]!,
      amount: p.amount,
      cashReceived: p.cashReceived,
      change: p.changeDue,
      reference: p.reference,
      bank: null,
    })),
    cost: null,
    related: {
      returns: [],
      returnOf: d.version === 2 ? (d.returnOf?.number ?? null) : null,
      reissueOf: d.version === 1 ? (d.reissueOf?.number ?? null) : null,
      approvals: [],
      journal: null,
    },
    ...over,
  };
}

const BASE: CopyBase = {
  profile: null,
  shopName: 'Delux Autos',
  headerLines: ['Shop 14, Auto Market', '021-1234567'],
  money: MONEY,
  timeZone: 'Asia/Karachi',
  reprint: { at: '2026-11-15T11:32:00.000Z', by: 'Asif Khan', counter: 'C02' },
};
/** The job the counter makes for its own bill (CounterScreen's printDocument). */
const own = (document: AnySaleDocument, over: Partial<PrintJob> = {}): PrintJob => ({
  ...BASE,
  document,
  items: ITEMS,
  fitters: { [RAFIQ]: 'Rafiq' },
  sellerName: 'Sara',
  customer: document.customerId === KHAN.id ? { code: KHAN.code, name: KHAN.name } : null,
  methodNames: NAMES,
  bankNames: {},
  voided: null,
  ...over,
});
const reason = (code: string) => i18n.t(`override.reason.${code}`);
const html = (job: PrintJob) => {
  const { container } = render(
    <I18nextProvider i18n={i18n}>
      <BillPrint job={job} />
    </I18nextProvider>,
  );
  const out = container.innerHTML;
  cleanup();
  return out;
};

afterEach(cleanup);

describe("a copy of another counter's bill from the server's answer (golden)", () => {
  it('prints the same page as the sale printed from its own document', () => {
    const copy = html(printJobFromBillView(viewOf(sale), BASE, reason));
    expect(copy).toBe(html(own(sale)));
    for (const text of ['Khan Motors (C0042)', 'Rafiq', 'JC-1', 'printed on C02', sale.number])
      expect(copy).toContain(text);
  });

  it("has the item's size after its name, as the counter's own bill does; none from an older server (W2-74)", () => {
    const items = { ...ITEMS, 'i-hose': { ...ITEMS['i-hose'], name: 'FUEL HOSE 8MM' } };
    const view = viewOf(sale);
    const sized = (variant?: string) => ({
      ...view,
      lines: view.lines.map((l) => (l.itemId === 'i-hose' ? { ...l, variant } : l)) as BillView['lines'],
    });
    expect(html(printJobFromBillView(sized('8MM'), BASE, reason))).toBe(html(own(sale, { items })));
    expect(html(printJobFromBillView(sized(), BASE, reason))).toBe(html(own(sale)));
  });

  it('prints the note as the counter does, on a sale and on a return (W2-75, D-184)', () => {
    for (const d of [sale, back]) {
      const noted = { ...d, note: 'Deliver to House 14-B. Call before coming.' };
      const view = viewOf(noted);
      const page = html(printJobFromBillView(view, BASE, reason));
      expect(page).toBe(html(own(noted)));
      expect(page).toContain('Call before coming.');
    }
    // An answer from before the note prints as it did.
    expect(html(printJobFromBillView(viewOf(sale), BASE, reason))).not.toContain('bill-note');
  });

  it('prints a lower price and a typed discount as the counter does (W2-79, D-188)', () => {
    const [pads, hose] = sale.lines;
    const sold = (rate: number) => ({ ...sale, lines: [{ ...pads!, rate: money(rate) }, hose!] });
    for (const [rate, rows] of [
      [430000, ['Rs 4,300', 'Rs 4,300']],
      [440000, ['Rs 4,400', 'Rs 100', 'Rs 4,300']],
    ] as const) {
      const page = html(printJobFromBillView(viewOf(sold(rate)), BASE, reason));
      expect(page).toBe(html(own(sold(rate))));
      for (const text of rows)
        expect(page.replaceAll('\u00a0', ' ').replaceAll('&nbsp;', ' ')).toContain(text);
    }
    // A server from before sends no such field: the page is today's.
    const view = viewOf(sale);
    const lines = structuredClone(view.lines);
    for (const l of lines) delete l.rate;
    const before = { ...view, lines };
    expect(html(printJobFromBillView(before, BASE, reason))).toBe(html(own(sale)));
  });

  it('prints the same page as a return printed from its own document', () => {
    expect(html(printJobFromBillView(viewOf(back), BASE, reason))).toBe(html(own(back)));
  });

  it('prints a voided bill with the same VOID band: who asked, who approved, the note', () => {
    const view = viewOf(sale, {
      bill: { ...viewOf(sale).bill, status: 'voided' },
      void: {
        number: 'C03-V000004',
        at: '2026-11-02T10:40:00.000Z',
        reason: 'wrong_price',
        note: 'Rang up the wrong pads',
        by: 'Sara',
        approvedBy: 'Tariq',
        reissue: null,
      },
    });
    const voided = {
      number: 'C03-V000004',
      at: '2026-11-02T10:40:00.000Z',
      by: 'Sara',
      approvedBy: 'Tariq',
      reason: 'Rang up the wrong pads',
    };
    expect(html(printJobFromBillView(view, BASE, reason))).toBe(html(own(sale, { voided })));
  });

  it("names the bank where the cashier chose one, as the counter's own print does", () => {
    const view = viewOf(sale);
    const job = printJobFromBillView(
      {
        ...view,
        payments: view.payments.map((p) => (p.method === 'jazzcash' ? { ...p, bank: 'Meezan 3' } : p)),
      },
      BASE,
      reason,
    );
    expect(html(job)).toContain('JazzCash · Meezan 3');
  });
});

// W2-50 (D-159): the desk prints a bill corrected in the back office once it settles the difference.
describe('a corrected bill from the server', () => {
  const corrected = (cashDue: number) => {
    const number = `${sale.number}-1`;
    const view = viewOf(sale);
    return printJobFromBillView(
      {
        ...view,
        bill: { ...view.bill, number, code: billCode({ number, cashDue: money(cashDue) }, money(100)) },
        correction: {
          replaces: { id: 'old', number: sale.number },
          replacedBy: null,
          reason: 'wrong_qty',
          note: null,
          by: 'Owner',
          at: '2026-11-02T12:00:00.000Z',
          paidBefore: { number: sale.number, total: 900000, payments: [] },
          cashDue,
        },
      },
      { ...BASE, reprint: null },
      reason,
    );
  };

  it('prints CORRECTED BILL, what was paid on the old number and the difference to pay, without change', () => {
    const job = corrected(60000);
    expect(job.corrected).toEqual({ replaces: sale.number, paidBefore: 900000, cashDue: 60000 });
    const page = html(job);
    expect(page).toContain(`CORRECTED BILL · replaces ${sale.number}`);
    expect(page).toContain(`Paid on ${sale.number}`);
    expect(page).toMatch(/To pay now<\/dt><dd>Rs(\s|&nbsp;)?600/);
    expect(page).toContain(`${sale.number}-1 600`);
    expect(page).not.toContain('CHANGE');
  });

  it('a difference given back says so', () => {
    expect(html(corrected(-44000))).toMatch(/Given back<\/dt><dd>Rs(\s|&nbsp;)?440/);
  });

  it("a counter's own bill has no band", () => {
    expect(printJobFromBillView(viewOf(sale), BASE, reason).corrected).toBeNull();
  });
});

// W2-54 part C (D-164): the desk prints a return corrected in the back office in a return's words.
describe('a corrected return from the server', () => {
  const corrected = (cashDue: number) => {
    const number = `${back.number}-1`;
    const view = viewOf(back);
    return printJobFromBillView(
      {
        ...view,
        bill: { ...view.bill, number, code: billCode({ number, cashDue: money(cashDue) }, money(100)) },
        correction: {
          replaces: { id: 'old', number: back.number },
          replacedBy: null,
          reason: 'wrong_qty',
          note: null,
          by: 'Owner',
          at: '2026-11-02T12:00:00.000Z',
          paidBefore: { number: back.number, total: -240000, payments: [] },
          cashDue,
        },
      },
      { ...BASE, reprint: null },
      reason,
    );
  };

  it('prints CORRECTED RETURN, what was refunded on the old number and what the customer gave back', () => {
    const page = html(corrected(120000));
    expect(page).toContain(`CORRECTED RETURN · replaces ${back.number}`);
    expect(page).not.toContain('CORRECTED BILL');
    expect(page).toMatch(new RegExp(`Refunded on ${back.number}</dt><dd>Rs(\\s|&nbsp;)?2,400`));
    expect(page).toMatch(/Collected<\/dt><dd>Rs(\s|&nbsp;)?1,200/);
    // The desk has settled it: no refund left to collect at the desk.
    expect(page).not.toContain('collect at the cash desk');
  });

  it('a refund raised says what the desk paid out', () => {
    expect(html(corrected(-50000))).toMatch(/Paid out<\/dt><dd>Rs(\s|&nbsp;)?500/);
  });
});

/** The sale as a SaleDocument, for the type check of the fixture. */
export const fixture: SaleDocument = sale;
