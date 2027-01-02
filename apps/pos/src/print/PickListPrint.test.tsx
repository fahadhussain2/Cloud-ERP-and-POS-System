import { billFigures, buildSaleDocument, type Bill, type Money, type Qty } from '@erp/domain';
import { code128Svg } from '@erp/print';
import { BILL_BARS, BillPrint } from '@erp/print/bill';
import { cleanup, render } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { OpenBill } from '../bill/open-bill';
import type { PrintProfile } from '../db/checkout';
import { i18n } from '../i18n';
import { en } from '../words';
import { PickListPrint, pickListRows, printPickList, type PickListJob } from './PickListPrint';

// The pick list printed from a held bill (W2-28, D-140, POS spec §17): the parts to fetch for a fitting, sorted by rack,
// with a barcode that opens the bill (W2-72, D-181), and its prices unless they are left out (W2-73, D-182). Never a
// bill number or the walk-in's phone.

const line = (id: string, itemId: string, qty: number, unitPrice: number) => ({
  id,
  itemId,
  qty: qty as Qty,
  allowsFraction: false,
  list: unitPrice as Money,
  floor: null,
  unitPrice: unitPrice as Money,
  approval: null,
});

const bill: Bill = {
  version: 1,
  sellerId: 'sara',
  tierId: 'retail',
  lines: [
    line('l1', 'i-wiper', 2000, 60000),
    line('l2', 'i-bulb', 2000, 35000),
    line('l3', 'i-brake', 1000, 245000),
    line('l4', 'i-filter', 2000, 60000),
    line('l5', 'i-hose', 1500, 33300),
  ],
  billDiscount: 0 as Money,
  billApproval: null,
};

const open: OpenBill = {
  version: 1,
  bill,
  items: {
    'i-wiper': { code: 'WB-022', name: 'WIPER BLADE 22"', variant: null, spec: null, unit: 'PCS' },
    'i-bulb': { code: 'BULB009', name: 'BULB', variant: null, spec: 'H4', unit: 'PCS' },
    'i-brake': { code: 'BPS-114F', name: 'BRAKE PAD SET', variant: 'FRONT', spec: null, unit: 'SET' },
    'i-filter': { code: 'OF-2201', name: 'OIL FILTER', variant: null, spec: null, unit: 'PCS' },
    // A bill held before the unit was kept (W2-27).
    'i-hose': { code: 'HOSE001', name: 'FUEL HOSE', variant: null, spec: null },
  },
  customer: null,
  walkinPhone: '03001234567',
};

const job = (over: Partial<PickListJob> = {}): PickListJob => ({
  number: 'C03-P000128',
  bill: open,
  label: 'White Corolla, bay 2',
  heldAt: '2026-12-05T09:35:00.000Z',
  deviceCode: 'C03',
  sellerName: 'Ali',
  // Read when it prints, from the counter's items: some have no rack.
  racks: { 'i-wiper': 'C-07', 'i-bulb': null, 'i-brake': '12', 'i-filter': '9', 'i-hose': 'GODOWN 479' },
  profile: null,
  prices: null,
  shopName: 'Delux Autos',
  locale: 'en-PK',
  timeZone: 'Asia/Karachi',
  ...over,
});

const show = (j: PickListJob) =>
  render(
    <I18nextProvider i18n={i18n}>
      <PickListPrint job={j} />
    </I18nextProvider>,
  );

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

afterEach(cleanup);

describe('the pick list rows', () => {
  it('are sorted by rack, numbers in number order, with the parts that have no rack last in bill order', () => {
    expect(pickListRows(job()).map((r) => [r.rack, r.code])).toEqual([
      ['9', 'OF-2201'],
      ['12', 'BPS-114F'],
      ['C-07', 'WB-022'],
      ['GODOWN 479', 'HOSE001'],
      [null, 'BULB009'],
    ]);
  });

  it('name each part with its size and spec, and its quantity with its unit', () => {
    const rows = pickListRows(job());
    expect(rows.find((r) => r.code === 'BPS-114F')).toMatchObject({
      part: 'BRAKE PAD SET · FRONT',
      qty: '1',
      unit: 'SET',
    });
    expect(rows.find((r) => r.code === 'BULB009')).toMatchObject({
      part: 'BULB · H4',
      qty: '2',
      unit: 'PCS',
    });
    expect(rows.find((r) => r.code === 'HOSE001')).toMatchObject({ qty: '1.5', unit: null });
  });

  it('keep the bill order among parts on the same rack, and treat a blank rack as none', () => {
    const rows = pickListRows(
      job({ racks: { 'i-wiper': ' ', 'i-bulb': 'A', 'i-brake': 'a', 'i-filter': null, 'i-hose': 'A' } }),
    );
    expect(rows.map((r) => r.code)).toEqual(['BULB009', 'BPS-114F', 'HOSE001', 'WB-022', 'OF-2201']);
    expect(rows.map((r) => r.rack)).toEqual(['A', 'a', 'A', null, null]);
  });

  it('a part this counter no longer has prints its code and name from the bill, with no rack', () => {
    const rows = pickListRows(job({ racks: {} }));
    expect(rows.map((r) => r.rack)).toEqual([null, null, null, null, null]);
    expect(rows.map((r) => r.code)).toEqual(['WB-022', 'BULB009', 'BPS-114F', 'OF-2201', 'HOSE001']);
  });
});

describe('the printed pick list', () => {
  it('says what it is and is not, with the label, when, the counter and the salesman', () => {
    const { container } = show(job());
    const all = text(container);
    expect(all).toContain(en.pickList.title);
    expect(all).toContain(en.pickList.notABill);
    expect(all).toContain('Delux Autos');
    expect(text(container.querySelector('.pick-label'))).toBe('White Corolla, bay 2');
    expect(all).toContain('C03');
    expect(all).toContain('Ali');
    // 14:35 in Karachi.
    expect(all).toMatch(/2:35/);
    expect(all).toContain(en.pickList.collectedBy);
    expect(all).toContain(en.pickList.fittedBy);
    expect(all).toContain(en.pickList.bringBack);
    expect(all).toContain('5 lines');
  });

  it('one row per part: rack, code, part and quantity with unit; a part with no rack says so', () => {
    const { container } = show(job());
    const rows = [...container.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].slice(1).map((td) => text(td)),
    );
    expect(rows).toEqual([
      ['9', 'OF-2201', 'OIL FILTER', '2 PCS'],
      ['12', 'BPS-114F', 'BRAKE PAD SET · FRONT', '1 SET'],
      ['C-07', 'WB-022', 'WIPER BLADE 22"', '2 PCS'],
      ['GODOWN 479', 'HOSE001', 'FUEL HOSE', '1.5'],
      [en.pickList.noRack, 'BULB009', 'BULB · H4', '2 PCS'],
    ]);
  });

  it('has one barcode, of exactly the number under it, with the bill’s own bars, and says what it is for (W2-72)', () => {
    const { container } = show(job());
    expect(container.querySelectorAll('svg')).toHaveLength(1);
    const code = container.querySelector('.pick-code')!;
    const drawn = document.createElement('div');
    drawn.innerHTML = code128Svg('C03-P000128', BILL_BARS);
    expect(code.querySelector('.bill-bars')!.innerHTML).toBe(drawn.innerHTML);
    expect(text(code)).toBe(`C03-P000128${en.pickList.scan}`);
    // Beside the name, in the head: a long name wraps in its own column and can't reach it.
    expect(code.parentElement!.className).toContain('pick-head');
    expect(code.previousElementSibling!.contains(container.querySelector('.pick-label'))).toBe(true);
  });

  it('without prices shows no price, amount or total, and never a bill number or the walk-in phone', () => {
    const { container } = show(job());
    const all = text(container);
    expect(all).not.toMatch(/Rs|PKR/);
    for (const price of ['600', '350', '2,450', '333']) expect(all).not.toContain(price);
    expect(all).not.toContain(en.pickList.total);
    expect(container.querySelector('.bill-totals')).toBeNull();
    // As it was before it could have prices: the words once, not in a box.
    expect(all.split(en.pickList.notABill)).toHaveLength(2);
    expect(container.querySelector('.pick-band')).toBeNull();
    expect(all).not.toMatch(/S0000/);
    expect(all).not.toContain('03001234567');
    expect(all).not.toContain('4567');
  });

  it('never the note: it is for the customer, on the bill (W2-75, D-184)', () => {
    const { container } = show(job({ bill: { ...open, note: 'Call before coming' } }));
    expect(text(container)).not.toContain('Call before coming');
  });

  it('without a label shows the customer, else Walk-in', () => {
    const named = show(
      job({ label: null, bill: { ...open, customer: { id: 'p1', code: 'C0042', name: 'Khan Motors' } } }),
    );
    expect(text(named.container.querySelector('.pick-label'))).toBe('Khan Motors');
    cleanup();
    const walkIn = show(job({ label: null }));
    expect(text(walkIn.container.querySelector('.pick-label'))).toBe(en.print.walkIn);
  });

  it('prints one copy on the profile’s page, whatever its number of copies', () => {
    const profile: PrintProfile = {
      id: 'p',
      name: 'A4',
      paperFormat: 'a4',
      codeType: 'barcode',
      copies: 2,
      headerLines: [],
      policyText: null,
    };
    const { container } = show(job({ profile }));
    expect(container.querySelectorAll('article')).toHaveLength(1);
    expect(container.querySelector('.bill-print')?.getAttribute('data-page')).toBe('a4');
    cleanup();
    expect(show(job()).container.querySelector('.bill-print')?.getAttribute('data-page')).toBe('a5');
  });
});

// The mockup of D-182: two discs Rs 150 off each, Labour Charges of Rs 1,500 and Rs 340 off the bill.
const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const FITTER = '019a0000-0000-7000-8000-000000000f01';
const at = (l: ReturnType<typeof line>, list: number) => ({ ...l, list: list as Money });
const FULL: Bill = {
  ...bill,
  lines: [
    line('l1', 'i-wiper', 1000, 450000),
    at(line('l2', 'i-brake', 2000, 350000), 365000),
    line('l3', 'i-bulb', 2000, 62000),
    line('l4', 'i-filter', 4000, 9000),
    line('l5', 'i-hose', 1000, 124000),
  ],
  billDiscount: 34000 as Money,
  labour: [{ id: 'k1', fitterId: FITTER, amount: 150000 as Money, approval: null }],
};
const priced = (of: Bill, over: Partial<OpenBill> = {}): PickListJob =>
  job({
    bill: { ...open, bill: of, fitters: { [FITTER]: { code: 'F1', name: 'Akram' } }, ...over },
    prices: { figures: billFigures(of, 100 as Money), money: MONEY },
  });
const cells = (row: Element) => [...row.querySelectorAll('td, dt, dd')].map((c) => text(c));
const rowsOf = (root: Element) => [...root.querySelectorAll('tbody tr')].map(cells);
const totalsOf = (root: Element) => [...root.querySelectorAll('.bill-totals > div')].map(cells);

describe('the pick list with prices (W2-73, D-182)', () => {
  it('a lower price is the rate, and only a typed discount came off, as the bill prints them (W2-79, D-188)', () => {
    const rated = (l: ReturnType<typeof line>, list: number, rate: number) => ({
      ...at(l, list),
      rate: rate as Money,
    });
    const { container } = show(
      priced({
        ...bill,
        lines: [
          rated(line('l1', 'i-wiper', 1000, 420000), 450000, 420000),
          rated(line('l2', 'i-brake', 2000, 340000), 365000, 350000),
        ],
      }),
    );
    expect(rowsOf(container).map((r) => r.slice(5))).toEqual([
      ['Rs 3,500', 'Rs 200', 'Rs 6,800'],
      ['Rs 4,200', '', 'Rs 4,200'],
    ]);
    expect(text(container)).not.toMatch(/Rs (4,500|3,650)/);
  });

  it('adds each part’s rate, what came off and its amount, then the Labour Charges with no box to tick', () => {
    const { container } = show(priced(FULL));
    expect([...container.querySelectorAll('th')].map((th) => text(th)).slice(4)).toEqual([
      en.pickList.head.qty,
      en.print.head.rate,
      en.print.head.discount,
      en.print.head.amount,
    ]);
    expect(rowsOf(container)).toEqual([
      ['', '9', 'OF-2201', 'OIL FILTER', '4 PCS', 'Rs 90', '', 'Rs 360'],
      ['', '12', 'BPS-114F', 'BRAKE PAD SET · FRONT', '2 SET', 'Rs 3,650', 'Rs 300', 'Rs 7,000'],
      ['', 'C-07', 'WB-022', 'WIPER BLADE 22"', '1 PCS', 'Rs 4,500', '', 'Rs 4,500'],
      ['', 'GODOWN 479', 'HOSE001', 'FUEL HOSE', '1', 'Rs 1,240', '', 'Rs 1,240'],
      ['', en.pickList.noRack, 'BULB009', 'BULB · H4', '2 PCS', 'Rs 620', '', 'Rs 1,240'],
      ['', '', '', 'Labour Charges · Akram', '', '', '', 'Rs 1,500'],
    ]);
    expect(container.querySelectorAll('.pick-tick')).toHaveLength(5);
    // The lines counted are the parts to fetch.
    expect(text(container)).toContain('5 lines');
  });

  it('ends with the subtotal, the discount and an estimated total', () => {
    const { container } = show(priced(FULL));
    expect(totalsOf(container)).toEqual([
      [en.print.subtotal, 'Rs 15,840'],
      [en.print.discount, '-Rs 340'],
      ['Estimated total', 'Rs 15,500'],
    ]);
  });

  it('says that it is no bill twice: in a box at the top, and under the total, wherever the page ends', () => {
    const { container } = show(priced(FULL));
    expect(text(container.querySelector('.pick-band'))).toBe(en.pickList.notABill);
    const foot = container.querySelector('.pick-foot')!;
    expect(foot.contains(container.querySelector('.bill-totals'))).toBe(true);
    expect(text(foot)).toContain(en.pickList.notABill);
    expect(text(container)).not.toMatch(/S0000|03001234567|4567/);
  });

  it('has no Disc column and no Discount row when nothing was taken off', () => {
    const plain = { ...FULL, billDiscount: 0 as Money, lines: [FULL.lines[0]!], labour: [] };
    const { container } = show(priced(plain));
    const heads = [...container.querySelectorAll('th')].map((th) => text(th));
    expect(heads).not.toContain(en.print.head.discount);
    expect(heads).toHaveLength(7);
    expect(rowsOf(container)).toEqual([
      ['', 'C-07', 'WB-022', 'WIPER BLADE 22"', '1 PCS', 'Rs 4,500', 'Rs 4,500'],
    ]);
    expect(totalsOf(container)).toEqual([
      [en.print.subtotal, 'Rs 4,500'],
      ['Estimated total', 'Rs 4,500'],
    ]);
  });

  it('names the rounding, and what comes back on an exchange', () => {
    const refund = 62000 as Money;
    const exchange = {
      ...FULL,
      billDiscount: 0 as Money,
      labour: [],
      lines: [line('l1', 'i-wiper', 1000, 450000), line('l2', 'i-hose', 1500, 33300)],
      returns: {
        source: { kind: 'none', ref: null },
        lines: [{ id: 'r1', itemId: 'i-bulb', qty: 1000 as Qty, refund, unitPrice: refund }],
        approval: null,
      },
    } as unknown as Bill;
    const { container } = show(priced(exchange));
    expect(rowsOf(container)).toHaveLength(2);
    expect(totalsOf(container)).toEqual([
      [en.print.subtotal, 'Rs 4,999.50'],
      [en.print.returned, '-Rs 620'],
      [en.print.rounding, 'Rs 0.50'],
      ['Estimated total', 'Rs 4,380'],
    ]);
  });

  it('a fitter this counter doesn’t know prints without a name', () => {
    const { container } = show(priced(FULL, { fitters: {} }));
    expect(rowsOf(container).at(-1)![3]).toBe(en.print.labour);
  });

  // The promise of D-182: the customer compares the two papers.
  it('shows the figures its bill prints once it is paid', () => {
    const { container: list } = show(priced(FULL));
    const figuresOf = (rows: string[][]) =>
      rows.map((r) => r.slice(-3)).sort((a, b) => a.join().localeCompare(b.join()));
    const [parts, totals] = [figuresOf(rowsOf(list)), totalsOf(list)];
    cleanup();
    const document = buildSaleDocument({
      // Nothing is below its floor: no approval is needed.
      bill: { ...FULL, lines: FULL.lines.map((l) => ({ ...l, floor: 0 as Money })) },
      tender: {
        payments: [{ method: 'cash', amount: 1550000 as Money, reference: null }],
        cashReceived: 1550000 as Money,
      },
      methods: [{ code: 'cash', isCash: true, requiresReference: false }],
      sellerMaxDiscountBp: 10_000,
      customer: { id: null, walkinPhone: null },
      credit: null,
      creditApproval: null,
      context: {
        id: '019a3f6e-7b10-7c3a-9d2e-5b8f1a2c3d4e',
        seq: 412,
        deviceId: '019a0000-0000-7000-8000-0000000000d1',
        deviceCode: 'C03',
        branchId: '019a0000-0000-7000-8000-0000000000e1',
        createdAtMs: Date.parse('2027-01-14T11:50:00.000Z'),
        timeZone: 'Asia/Karachi',
        cutoffHour: 4,
        increment: 100 as Money,
        clientVersion: '0.9.0',
      },
    });
    const { container: paid } = render(
      <I18nextProvider i18n={i18n}>
        <BillPrint
          job={{
            document,
            profile: null,
            shopName: 'Delux Autos',
            headerLines: [],
            items: {},
            sellerName: 'Ali',
            customer: null,
            methodNames: {},
            money: MONEY,
            timeZone: 'Asia/Karachi',
            reprint: null,
          }}
        />
      </I18nextProvider>,
    );
    expect(figuresOf(rowsOf(paid))).toEqual(parts);
    const [estimate, total] = [totals.pop()!, totalsOf(paid)[totals.length]!];
    expect(totalsOf(paid).slice(0, totals.length)).toEqual(totals);
    expect(total).toEqual([en.print.total, estimate[1]]);
  });
});

describe('printing it', () => {
  it('renders the list before window.print() and clears it after', () => {
    let seen = '';
    const print = vi.spyOn(window, 'print').mockImplementation(() => {
      seen = document.getElementById('print-root')?.textContent ?? '';
    });
    printPickList(job());
    expect(print).toHaveBeenCalledTimes(1);
    expect(seen).toContain(en.pickList.title);
    expect(seen).toContain('White Corolla, bay 2');
    expect(document.getElementById('print-root')?.textContent).toBe('');
    print.mockRestore();
  });
});
