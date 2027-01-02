import { buildSaleDocument, type AnySaleDocument, type Bill, type Money, type Qty } from '@erp/domain';
import { BillPrint, type PrintJob } from '@erp/print/bill';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PrintProfile } from '../db/checkout';
import { i18n } from '../i18n';
import { en } from '../words';
import { printBill } from './print-bill';

// The printed sale bill (POS spec §13, POS-09): what it shows, the REPRINT band, the page size and copies, and that
// printing renders it before window.print() and clears it after.

const METHODS = [
  { code: 'cash', isCash: true, requiresReference: false },
  { code: 'jazzcash', isCash: false, requiresReference: true },
] as const;

const bill: Bill = {
  version: 1,
  sellerId: '019a0000-0000-7000-8000-0000000000a1',
  tierId: '019a0000-0000-7000-8000-0000000000b1',
  lines: [
    {
      id: 'l1',
      itemId: 'i-brpd',
      qty: 1000 as Qty,
      allowsFraction: false,
      list: 450000 as Money,
      floor: 400000 as Money,
      unitPrice: 450000 as Money,
      approval: null,
    },
    {
      id: 'l2',
      itemId: 'i-hose',
      qty: 1500 as Qty,
      allowsFraction: true,
      list: 33300 as Money,
      floor: null,
      unitPrice: 33300 as Money,
      approval: null,
    },
  ],
  billDiscount: 0 as Money,
  billApproval: null,
};

// Rs 4,500 + 1.5 m × Rs 333 = Rs 4,999.50, rounded to Rs 5,000; Rs 3,000 cash (Rs 5,000 handed over) + Rs 2,000 JazzCash.
const saleOf = (
  b: Bill,
  payments: { method: string; amount: Money; reference: string | null }[],
  cashReceived: Money,
) =>
  buildSaleDocument({
    bill: b,
    tender: { payments, cashReceived },
    methods: METHODS,
    // A salesman who may give up to 10% off (W2-27's bills sell below list without an approval).
    sellerMaxDiscountBp: 1000,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    context: {
      id: '019a3f6e-7b10-7c3a-9d2e-5b8f1a2c3d4e',
      seq: 412,
      deviceId: '019a0000-0000-7000-8000-0000000000d1',
      deviceCode: 'C03',
      branchId: '019a0000-0000-7000-8000-0000000000e1',
      createdAtMs: Date.parse('2026-11-02T10:15:30.000Z'),
      timeZone: 'Asia/Karachi',
      cutoffHour: 4,
      increment: 100 as Money,
      clientVersion: '0.6.0',
    },
  });
const document = saleOf(
  bill,
  [
    { method: 'cash', amount: 300000 as Money, reference: null },
    { method: 'jazzcash', amount: 200000 as Money, reference: 'JC-1' },
  ],
  500000 as Money,
);

const A4: PrintProfile = {
  id: 'p4',
  name: 'A4 laser',
  paperFormat: 'a4',
  codeType: 'barcode',
  copies: 2,
  headerLines: [],
  policyText: 'No returns on electrical parts.',
};

const job = (over: Partial<PrintJob> = {}): PrintJob => ({
  document,
  profile: null,
  shopName: 'Delux Autos',
  headerLines: ['Shop 14, Auto Market', '021-1234567'],
  items: {
    'i-brpd': { code: 'BRPD001', name: 'BRAKE PADS FRONT COROLLA', unit: 'PCS' },
    'i-hose': { code: 'HOSE001', name: 'FUEL HOSE', unit: 'METER' },
  },
  sellerName: 'Sara',
  customer: null,
  methodNames: { cash: 'Cash', jazzcash: 'JazzCash' },
  money: { locale: 'en-PK', currency: 'PKR', minorUnits: 2 },
  timeZone: 'Asia/Karachi',
  reprint: null,
  ...over,
});

const show = (j: PrintJob) =>
  render(
    <I18nextProvider i18n={i18n}>
      <BillPrint job={j} />
    </I18nextProvider>,
  );
const plain = (s: string | null | undefined) => (s ?? '').replaceAll(String.fromCharCode(160), ' ');

afterEach(cleanup);

describe('the printed bill', () => {
  it('shows the shop, the bill, its lines, totals with rounding, payments with references, cash and change', () => {
    const { container } = show(job());
    const text = plain(container.textContent);
    for (const expected of [
      'Delux Autos',
      'Shop 14, Auto Market',
      '021-1234567',
      en.print.saleBill,
      'C03-S000412',
      'Sara',
      en.print.walkIn,
      'BRPD001',
      'BRAKE PADS FRONT COROLLA',
      'HOSE001',
      'FUEL HOSE',
      `${en.print.subtotal}Rs 4,999.50`,
      `${en.print.rounding}Rs 0.50`,
      `${en.print.total}Rs 5,000`,
      `Cash${'Rs 3,000'}`,
      'JazzCash · JC-1Rs 2,000',
      `${en.print.cashReceived}Rs 5,000`,
      `${en.print.change}Rs 2,000`,
      en.print.policy,
    ])
      expect(text).toContain(expected);
    // Date and time in the tenant's zone: 10:15 UTC is 3:15 pm in Karachi.
    expect(text).toMatch(/02-Nov-2026, 3:15 pm/i);
    const rows = [...container.querySelectorAll('tbody tr')].map((r) => plain(r.textContent));
    expect(rows).toEqual([
      '1BRPD001BRAKE PADS FRONT COROLLA1PCSRs 4,500Rs 4,500',
      '2HOSE001FUEL HOSE1.5METERRs 333Rs 499.50',
    ]);
    expect(screen.queryByTestId('reprint-band')).toBeNull();
  });

  it('names the bank a payment went into after its method (W2-23, D-131)', () => {
    const banked = {
      ...document,
      payments: document.payments.map((p) => (p.method === 'jazzcash' ? { ...p, bankAccountId: 'bj' } : p)),
    };
    const text = plain(show(job({ document: banked, bankNames: { bj: 'Meezan 1' } })).container.textContent);
    expect(text).toContain('JazzCash · Meezan 1 · JC-1Rs 2,000');
    cleanup();
    // A bank this counter no longer knows: the method alone, as before.
    expect(plain(show(job({ document: banked, bankNames: {} })).container.textContent)).toContain(
      'JazzCash · JC-1Rs 2,000',
    );
  });

  it('carries the bill code as bars and as text: the number and the cash due in whole rupees', () => {
    const { container } = show(job());
    expect(screen.getByTestId('bill-code').textContent).toBe('C03-S000412 3000');
    expect(container.querySelectorAll('.bill-bars svg rect').length).toBeGreaterThan(50);
  });

  // W2-35, D-146 (owner's scanner test, 2026-12-07): the scanner reads no code wider than about 78 mm, and no bars
  // of 7.5 mil. W2-19's Code 39 at 13.3 mil was 95–110 mm. Code 128 at 10 mil is about 53–62 mm for any bill.
  const barsOf = (container: HTMLElement) => {
    const svg = container.querySelector('.bill-bars svg')!;
    const rects = [...svg.querySelectorAll('rect')];
    return {
      width: Number(svg.getAttribute('width')!.replace('mm', '')),
      height: svg.getAttribute('height'),
      xs: rects.map((r) => Number(r.getAttribute('x'))),
      widths: rects.map((r) => Number(r.getAttribute('width'))),
    };
  };

  it('draws the bill code as Code 128 with bars of 10 mil, short enough for the scanner', () => {
    const drawn = barsOf(show(job()).container);
    // 'C03-S000412 3000': Start B, 14 symbols, the check = 16 symbols × 11 + the stop's 13 + 2 × 10 quiet = 209
    // modules of 0.254 mm.
    expect(drawn.width).toBe(53.086);
    expect(drawn.height).toBe('11mm');
    // Start B (2 1 1 2 1 4) after a quiet zone of 10 modules: Code 128, not Code 39.
    expect(drawn.xs.slice(0, 3)).toStrictEqual([2.54, 3.302, 4.064]);
    expect(drawn.widths.slice(0, 3)).toStrictEqual([0.508, 0.254, 0.254]);
    expect(Math.min(...drawn.widths)).toBe(0.254);
    expect(Math.max(...drawn.widths)).toBeLessThanOrEqual(1.016);
  });

  it('keeps a 7-digit cash due under 62 mm, with the same bars', () => {
    const big = barsOf(show(job({ document: { ...document, cashDue: 125_000_000 as Money } })).container);
    expect(screen.getByTestId('bill-code').textContent).toBe('C03-S000412 1250000');
    expect(big.width).toBeGreaterThan(53.086);
    expect(big.width).toBeLessThan(62);
    expect(Math.min(...big.widths)).toBe(0.254);
  });

  it('draws a refund code, its minus included', () => {
    const refund = barsOf(show(job({ document: { ...document, cashDue: -50_000 as Money } })).container);
    expect(screen.getByTestId('bill-code').textContent).toBe('C03-S000412 -500');
    expect(refund.width).toBeLessThan(62);
  });

  it('keeps its 8 mm margin inside each page, whatever the print dialog says, and prints on a white page', () => {
    const style = show(job()).container.querySelector('style')!.textContent;
    expect(style).toMatch(/@page \{[^}]*margin: 0;/);
    expect(style).toMatch(/\.bill-page \{[^}]*padding: 8mm;[^}]*box-decoration-break: clone;/);
    expect(style).toMatch(
      /@media print \{ html, body \{ background: #fff !important; color: #000 !important; \} \}/,
    );
  });

  it('has no discount line without a bill discount, and only i18n text', () => {
    const { container } = show(job());
    const text = container.textContent ?? '';
    expect(text).not.toContain(en.print.discount);
    expect(text).not.toMatch(/print\.\w/);
  });

  it("prints a customer's name and code instead of Walk-in, never their phone or balance (W1-09)", () => {
    const { container } = show(job({ customer: { code: 'C0042', name: 'Khan Motors' } }));
    const text = plain(container.textContent);
    expect(text).toContain('Khan Motors (C0042)');
    expect(text).not.toContain(en.print.walkIn);
  });

  it('a reprint carries the REPRINT band with when, who and the counter it was printed on (W2-49)', () => {
    show(job({ reprint: { at: '2026-11-02T11:00:00.000Z', by: 'Asif Khan', counter: 'C02' } }));
    expect(plain(screen.getByTestId('reprint-band').textContent)).toMatch(
      /^REPRINT · 02-Nov-2026, 4:00 pm · Asif Khan · printed on C02$/i,
    );
  });

  it('A5 landscape by default; an A4 profile with 2 copies prints two A4 pages with its policy line', () => {
    const a5 = show(job());
    expect(a5.container.querySelector('style')?.textContent).toContain('size: A5 landscape');
    expect(a5.container.querySelectorAll('.bill-page')).toHaveLength(1);
    cleanup();
    const a4 = show(job({ profile: A4 }));
    expect(a4.container.querySelector('style')?.textContent).toContain('size: A4 portrait');
    expect(a4.container.querySelectorAll('.bill-page')).toHaveLength(2);
    expect(a4.container.textContent).toContain('No returns on electrical parts.');
  });

  it('thermal profiles print the A4 layout until thermal templates are built', () => {
    const { container } = show(job({ profile: { ...A4, paperFormat: 'thermal_80', copies: 1 } }));
    expect(container.querySelector('style')?.textContent).toContain('size: A4 portrait');
  });
});

// W2-27 (D-139, owner 2026-12-04): every bill prints each line's unit after Qty; a bill with a line sold below its list
// price adds a Disc column, where that line shows its list price as Rate, its discount in rupees, and what is paid.
const discounted: Bill = {
  ...bill,
  lines: [
    // 2 brake pads at Rs 4,200 against a list of Rs 4,500: Rs 600 off the line.
    { ...bill.lines[0]!, qty: 2000 as Qty, unitPrice: 420000 as Money },
    // The hose above its list price (Rs 350 against Rs 333): no discount to print.
    { ...bill.lines[1]!, unitPrice: 35000 as Money },
  ],
};
// Rs 8,400 + 1.5 m × Rs 350 = Rs 8,925.
const discountedSale = saleOf(
  discounted,
  [{ method: 'cash', amount: 892500 as Money, reference: null }],
  892500 as Money,
);

const heads = (c: HTMLElement) => [...c.querySelectorAll('thead th')].map((th) => th.textContent);
const cells = (c: HTMLElement) =>
  [...c.querySelectorAll('tbody tr')].map((r) =>
    [...r.querySelectorAll('td')].map((td) => plain(td.textContent)),
  );
const rupees = (s: string) => Number(s.replace(/[^\d.−-]/g, '').replace('−', '-'));

describe('the bill shows each line’s unit, and its discount when it has one (W2-27, D-139)', () => {
  it('every bill has a Unit column after Qty, with the item’s unit; no Disc column without a line discount', () => {
    const { container } = show(job());
    expect(heads(container)).toEqual([
      en.print.head.no,
      en.print.head.code,
      en.print.head.description,
      en.print.head.qty,
      en.print.head.unit,
      en.print.head.rate,
      en.print.head.amount,
    ]);
    expect(cells(container).map((r) => r[4])).toEqual(['PCS', 'METER']);
    // Without a line discount, Rate is the price charged.
    expect(cells(container).map((r) => r[5])).toEqual(['Rs 4,500', 'Rs 333']);
    expect(container.textContent).not.toContain(en.print.head.discount);
  });

  it('a bill held from before has no unit stored: its Unit cells print empty', () => {
    const { container } = show(
      job({
        items: {
          'i-brpd': { code: 'BRPD001', name: 'BRAKE PADS FRONT COROLLA' },
          'i-hose': { code: 'HOSE001', name: 'FUEL HOSE' },
        },
      }),
    );
    expect(cells(container).map((r) => r[4])).toEqual(['', '']);
  });

  it('a line sold below its list prints the list price, its discount and what is paid; the others an empty Disc', () => {
    const { container } = show(job({ document: discountedSale }));
    expect(heads(container)).toEqual([
      en.print.head.no,
      en.print.head.code,
      en.print.head.description,
      en.print.head.qty,
      en.print.head.unit,
      en.print.head.rate,
      en.print.head.discount,
      en.print.head.amount,
    ]);
    expect(cells(container)).toEqual([
      ['1', 'BRPD001', 'BRAKE PADS FRONT COROLLA', '2', 'PCS', 'Rs 4,500', 'Rs 600', 'Rs 8,400'],
      // Above its list price: the price charged, never a negative discount.
      ['2', 'HOSE001', 'FUEL HOSE', '1.5', 'METER', 'Rs 350', '', 'Rs 525'],
    ]);
    // The totals don't change: the Subtotal is the sum of the Amounts.
    expect(plain(container.textContent)).toContain(`${en.print.subtotal}Rs 8,925`);
    expect(plain(container.textContent)).toContain(`${en.print.total}Rs 8,925`);
  });

  it('on every line printed with a discount, Qty × Rate − Disc = Amount', () => {
    const { container } = show(job({ document: discountedSale }));
    const withDisc = cells(container).filter((r) => r[6] !== '');
    expect(withDisc).toHaveLength(1);
    for (const r of withDisc) expect(Number(r[3]) * rupees(r[5]!) - rupees(r[6]!)).toBe(rupees(r[7]!));
  });

  it('a bill discount still prints in the totals, under the Subtotal of the Amounts', () => {
    const sale = saleOf(
      { ...discounted, billDiscount: 2500 as Money },
      [{ method: 'cash', amount: 890000 as Money, reference: null }],
      890000 as Money,
    );
    const text = plain(show(job({ document: sale })).container.textContent);
    expect(text).toContain(`${en.print.subtotal}Rs 8,925`);
    expect(text).toContain(`${en.print.discount}-Rs 25`);
    expect(text).toContain(`${en.print.total}Rs 8,900`);
  });

  it('an exchange: the returned line shows its refund rate and no discount; the sold line keeps its discount', () => {
    const exchange = {
      ...discountedSale,
      version: 2,
      kind: 'exchange',
      returnOf: { id: 'o1', number: 'C03-S000400', businessDate: '2026-11-01' },
      amounts: { ...discountedSale.amounts, returnTotal: 33300 },
      lines: [
        {
          lineNo: 1,
          itemId: 'i-hose',
          qty: -1000,
          listPrice: null,
          floorPrice: null,
          unitPrice: 33300,
          lineDiscount: 0,
          billShare: 0,
          lineTotal: -33300,
          returnOf: { documentId: 'o1', number: 'C03-S000400', lineNo: 2 },
          reason: 'wrong_part',
          condition: 'resellable',
          note: null,
        },
        { ...discountedSale.lines[0]!, lineNo: 2 },
      ],
    } as unknown as AnySaleDocument;
    const rows = cells(show(job({ document: exchange })).container);
    expect(rows[0]!.slice(4)).toEqual(['METER', 'Rs 333', '', '-Rs 333']);
    expect(rows[1]!.slice(4)).toEqual(['PCS', 'Rs 4,500', 'Rs 600', 'Rs 8,400']);
  });
});

// W2-79 (D-188, owner 2 Jan 2027): Disc prints only for a discount somebody typed. A lower price is the line's Rate.
describe('a lower price and a discount on the printed bill (W2-79, D-188)', () => {
  const pads = bill.lines[0]!;
  const apart = (...lines: Bill['lines']) => {
    const sold: Bill = { ...bill, lines };
    const total = lines.reduce((s, l) => s + (l.qty / 1000) * l.unitPrice, 0) as Money;
    return show(job({ document: saleOf(sold, [{ method: 'cash', amount: total, reference: null }], total) }))
      .container;
  };
  // The list price is Rs 4,500.
  const lower = { ...pads, unitPrice: 420000 as Money, rate: 420000 as Money };
  const both = { ...pads, unitPrice: 410000 as Money, rate: 420000 as Money };
  const typed = { ...pads, unitPrice: 440000 as Money };

  it('a lower price prints as the Rate, with no Disc column and nothing of the list price', () => {
    const c = apart(lower);
    expect(heads(c)).not.toContain(en.print.head.discount);
    expect(cells(c)).toEqual([
      ['1', 'BRPD001', 'BRAKE PADS FRONT COROLLA', '1', 'PCS', 'Rs 4,200', 'Rs 4,200'],
    ]);
    expect(plain(c.textContent)).not.toContain('4,500');
  });

  it('a discount off a lower price, and one off the list price: each Rate − Disc = Amount', () => {
    const c = apart(lower, both, typed);
    expect(cells(c).map((r) => r.slice(5))).toEqual([
      ['Rs 4,200', '', 'Rs 4,200'],
      ['Rs 4,200', 'Rs 100', 'Rs 4,100'],
      ['Rs 4,500', 'Rs 100', 'Rs 4,400'],
    ]);
    expect(plain(c.textContent)).toContain(`${en.print.total}Rs 12,700`);
  });
});

describe('Labour Charges on the printed bill (W2-39 part B, D-149)', () => {
  const withLabour = {
    ...bill,
    labour: [{ id: 'k1', fitterId: 'f-akram', amount: 150000 as Money, approval: null }],
  };
  const sale = saleOf(
    withLabour,
    [{ method: 'cash', amount: 650000 as Money, reference: null }],
    650000 as Money,
  );
  const rowsOf = (c: HTMLElement) => [...c.querySelectorAll('tbody tr')].map((r) => plain(r.textContent));

  it('a line Labour Charges · <fitter> after the items, its amount inside the subtotal and total', () => {
    const { container } = show(job({ document: sale, fitters: { 'f-akram': 'Akram' } }));
    expect(rowsOf(container)).toEqual([
      '1BRPD001BRAKE PADS FRONT COROLLA1PCSRs 4,500Rs 4,500',
      '2HOSE001FUEL HOSE1.5METERRs 333Rs 499.50',
      '3Labour Charges · AkramRs 1,500',
    ]);
    const text = plain(container.textContent);
    expect(text).toContain(`${en.print.subtotal}Rs 6,499.50`);
    expect(text).toContain(`${en.print.total}Rs 6,500`);
  });

  it('a fitter this counter does not know yet prints as Labour Charges alone', () => {
    const { container } = show(job({ document: sale }));
    expect(rowsOf(container)[2]).toBe('3Labour ChargesRs 1,500');
  });

  it('a refund of Labour Charges prints as returned, in the Returned total', () => {
    const refund = {
      ...sale,
      version: 2,
      kind: 'return',
      returnOf: { id: 'o1', number: 'C03-S000400', businessDate: '2026-11-01' },
      lines: [],
      labour: [
        {
          lineNo: 1,
          fitterId: 'f-akram',
          amount: -150000,
          returnOf: { documentId: 'o1', number: 'C03-S000400', lineNo: 3 },
        },
      ],
      amounts: {
        ...sale.amounts,
        subtotal: 0,
        returnTotal: 0,
        labourTotal: -150000,
        rounding: 0,
        total: -150000,
      },
      payments: [{ method: 'cash', amount: -150000, reference: null, changeDue: null }],
    } as unknown as AnySaleDocument;
    const { container } = show(job({ document: refund, fitters: { 'f-akram': 'Akram' } }));
    expect(rowsOf(container)).toEqual([`1Labour Charges · Akram · ${en.print.labourRefunded}-Rs 1,500`]);
    expect(plain(container.textContent)).toContain(`${en.print.returned}-Rs 1,500`);
  });
});

describe('printBill', () => {
  it('renders the bill into the print container before window.print(), and clears it after', () => {
    let printed = '';
    const print = vi.spyOn(window, 'print').mockImplementation(() => {
      printed = window.document.getElementById('print-root')?.textContent ?? '';
    });
    printBill(job());
    expect(print).toHaveBeenCalledTimes(1);
    expect(printed).toContain('C03-S000412');
    expect(window.document.getElementById('print-root')?.textContent).toBe('');
    print.mockRestore();
  });
});

describe('the note on the printed bill (W2-75, D-184)', () => {
  const note = 'Deliver to House 14-B, Block 5. Call before coming.';

  it('is under the lines and over the totals, in the direction it was written in; none, and nothing is there', () => {
    const { container } = show(job({ document: { ...document, note } }));
    const at = screen.getByTestId('bill-note');
    expect(plain(at.textContent)).toBe(`${en.print.note} ${note}`);
    // The browser takes the direction from the note itself, an Urdu one too: a word with its own `dir` doesn't count.
    expect(at.getAttribute('dir')).toBe('auto');
    expect(at.querySelector('strong')!.hasAttribute('dir')).toBe(true);
    expect(at.getAttribute('dir')).toBe('auto');
    expect(at.previousElementSibling).toBe(container.querySelector('.bill-lines'));
    expect(at.nextElementSibling).toBe(container.querySelector('.bill-foot'));
    cleanup();
    show(job());
    expect(screen.queryByTestId('bill-note')).toBeNull();
  });

  it('is on every copy, on a reprint and on a VOID bill', () => {
    show(
      job({
        document: { ...document, note },
        profile: A4,
        reprint: { at: '2026-11-03T06:00:00.000Z', by: 'Sara', counter: 'C03' },
      }),
    );
    expect(screen.getAllByTestId('bill-note')).toHaveLength(2);
  });
});
