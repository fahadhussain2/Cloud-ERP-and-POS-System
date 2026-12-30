import type { Bill, Money, Qty } from '@erp/domain';
import { code128Svg } from '@erp/print';
import { cleanup, render } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { OpenBill } from '../bill/open-bill';
import type { PrintProfile } from '../db/checkout';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { BILL_BARS } from './page-style';
import { PickListPrint, pickListRows, printPickList, type PickListJob } from './PickListPrint';

// The pick list printed from a held bill (W2-28, D-140, POS spec §17): the parts to fetch for a fitting, sorted by rack,
// with a barcode that opens the bill (W2-72, D-181). No price, amount, total or bill number; never the walk-in's phone.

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

  it('never shows a price, an amount, a total, a bill number or the walk-in phone', () => {
    const { container } = show(job());
    const all = text(container);
    expect(all).not.toMatch(/Rs|PKR/);
    for (const price of ['600', '350', '2,450', '333']) expect(all).not.toContain(price);
    expect(all).not.toContain(en.print.total);
    expect(all).not.toMatch(/S0000/);
    expect(all).not.toContain('03001234567');
    expect(all).not.toContain('4567');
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
