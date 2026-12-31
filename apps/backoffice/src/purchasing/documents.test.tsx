import type { PurchasingLookups, ReceiptView, ReturnView } from '@erp/contracts';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { PrintProvider } from '../reports/frame/ReportFrame';
import { href } from '../router';
import { notify, Toaster } from '../ui';
import { ReceiptScreen } from './ReceiptScreen';
import { ReturnScreen } from './ReturnScreen';

// W2-41 (D-151): a posted goods receipt and purchase return drawn as documents — the shop's head, the supplier and
// receipt boxes, the lines, the totals and signature lines, a stamp on a version no longer current — with the
// supplier's account, the stock moved and the history beside them. A draft keeps its form (W2-16).

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const lookups = (over: Partial<PurchasingLookups> = {}): PurchasingLookups => ({
  locations: [
    { id: 'shop', code: 'SHOP', name: 'Shop' },
    { id: 'godown', code: 'GODOWN', name: 'Godown' },
  ],
  bankAccounts: [{ id: 'hbl', code: 'hbl', name: 'Bank: HBL' }],
  suppliers: [{ id: 's1', code: '0210', name: 'Naveed Glass' }],
  live: true,
  money: MONEY,
  can: { receive: true, payByBank: false, amend: true, amendReturn: true },
  lockDate: null,
  today: '2026-11-19',
  ...over,
});

const RECEIPT: ReceiptView = {
  receipt: {
    id: 'r1',
    number: 'GR000001',
    status: 'posted',
    supplierId: 's1',
    supplierName: 'Naveed Glass',
    billNo: 'INV-4471',
    billDate: '2026-11-05',
    receivedOn: '2026-11-06',
    locationId: 'shop',
    paidFrom: null,
    billDiscount: 0,
    billTotal: 1340100,
    total: 1340100,
    dueDate: '2026-12-06',
    notes: 'Two cartons',
    rowVersion: '4',
    postedAt: '2026-11-06T10:00:00Z',
    version: 0,
    cancelled: false,
    amendReason: null,
    replaces: null,
    replacedBy: null,
    openAmendment: null,
    createdBy: 'Maria',
  },
  lines: [
    {
      id: 'l1',
      lineNo: 1,
      itemId: 'i1',
      code: 'ABEA001',
      name: 'ADJUSTER BEARING SALOON',
      qty: 10000,
      unitCost: 125000,
      lineDiscount: 0,
      value: 1250000,
      netUnitCost: 125000,
      allowsFraction: false,
      lastCost: null,
      retail: 160000,
      returnable: 7000,
      unit: 'PCS',
      onHand: null,
    },
    {
      id: 'l2',
      lineNo: 2,
      itemId: 'i2',
      code: 'ABEA002',
      name: 'ADJUSTER BEARING EVERY',
      qty: 2000,
      unitCost: 50000,
      lineDiscount: 9900,
      value: 90100,
      netUnitCost: 45050,
      allowsFraction: false,
      lastCost: null,
      retail: 60000,
      returnable: 2000,
      unit: 'PCS',
      onHand: null,
    },
  ],
  changes: null,
  check: { problems: [], warnings: [], total: 1340100, difference: 0 },
  document: {
    supplierCode: '0210',
    sheet: { shopName: 'Delux Autos', headerLines: ['Plaza Market, Karachi', '021 3456789'] },
    createdAt: '2026-11-06T09:00:00Z',
    postedBy: 'Maria',
    journal: 'JV000012',
    account: { before: 500000, after: 1840100 },
    returns: [{ id: 'p1', number: 'PR000001', date: '2026-11-07', total: 375000, cancelled: false }],
  },
};

const RETURN: ReturnView = {
  purchaseReturn: {
    id: 'p1',
    number: 'PR000001',
    status: 'posted',
    supplierId: 's1',
    supplierName: 'Naveed Glass',
    goodsReceiptId: 'r1',
    goodsReceiptNumber: 'GR000001',
    locationId: 'shop',
    returnedOn: '2026-11-07',
    reason: 'damaged',
    note: 'Cracked in the box',
    total: 375000,
    rowVersion: '3',
    postedAt: '2026-11-07T10:00:00Z',
    version: 0,
    cancelled: false,
    amendReason: null,
    replaces: null,
    replacedBy: null,
    openAmendment: null,
    createdBy: 'Maria',
  },
  lines: [
    {
      id: 'pl1',
      lineNo: 1,
      itemId: 'i1',
      code: 'ABEA001',
      name: 'ADJUSTER BEARING SALOON',
      receiptLineId: 'l1',
      qty: 3000,
      unitCost: 125000,
      allowsFraction: false,
      returnable: 7000,
      unit: 'PCS',
    },
  ],
  check: { problems: [], total: 375000 },
  onHand: null,
  changes: null,
  document: {
    supplierCode: '0210',
    sheet: { shopName: 'Delux Autos', headerLines: [] },
    createdAt: '2026-11-07T09:00:00Z',
    postedBy: 'Maria',
    journal: 'JV000013',
    account: { before: 1840100, after: 1465100 },
    supplierBillNo: 'INV-4471',
  },
};

function fakeApi(answers: Record<string, unknown>, l = lookups()) {
  const api: Api = (method, path) => {
    const key = `${method} ${path.split('?')[0]}`;
    if (key === 'GET /api/purchasing/lookups') return Promise.resolve({ status: 200, body: l });
    if (key in answers) return Promise.resolve({ status: 200, body: answers[key] });
    return Promise.resolve({ status: 404, body: { error: 'not_found' } });
  };
  return api;
}
const show = (ui: ReactElement) =>
  render(
    <I18nextProvider i18n={i18n}>
      <PrintProvider value={{ shopName: 'Delux Autos', userName: 'Fahad Hussain' }}>
        {ui}
        <Toaster />
      </PrintProvider>
    </I18nextProvider>,
  );
afterEach(() => {
  cleanup();
  notify.clear();
  vi.restoreAllMocks();
});

const receipt = async (view: ReceiptView = RECEIPT, l = lookups()) => {
  show(
    <ReceiptScreen
      api={fakeApi({ [`GET /api/purchasing/receipts/${view.receipt.id}`]: view }, l)}
      id={view.receipt.id}
    />,
  );
  return screen.findByRole('article', {
    name: i18n.t('purchasing.doc.receiptLabel', { number: view.receipt.number }),
  });
};
const purchaseReturn = async (view: ReturnView = RETURN) => {
  show(
    <ReturnScreen
      api={fakeApi({ [`GET /api/purchasing/returns/${view.purchaseReturn.id}`]: view })}
      id={view.purchaseReturn.id}
    />,
  );
  return screen.findByRole('article', {
    name: i18n.t('purchasing.doc.returnLabel', { number: view.purchaseReturn.number }),
  });
};
const rowsOf = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .map((r) => r.textContent);
const panel = (name: string) => screen.getByRole('region', { name });
const H = en.purchasing.doc.history;
/** The History timeline's events, by their bold titles (W2-43: drawn as on Bill details). */
const events = () =>
  within(panel(H.title))
    .getAllByRole('listitem')
    .map((e) => ({
      title: e.querySelector('strong')?.textContent,
      text: e.textContent,
      dot: e.querySelector('[data-dot]'),
    }));
/** The page's own head (the sheet has a head of its own). */
const pageHead = () => screen.getByRole('heading', { level: 1 }).closest('header')!;

describe('a posted goods receipt as a document', () => {
  it("draws the shop's head, the supplier and receipt boxes, in place of the form", async () => {
    const sheet = await receipt();
    const text = sheet.textContent;
    expect(within(sheet).getByRole('heading', { name: 'Delux Autos' })).toBeDefined();
    for (const words of [
      'Plaza Market, Karachi',
      '021 3456789',
      en.purchasing.doc.receiptTitle,
      en.purchasing.doc.fromSupplier,
      'Naveed Glass',
      '0210',
      'INV-4471',
      en.purchasing.doc.received,
      'GR000001',
      'Shop',
      en.purchasing.doc.notPaid,
      'Two cartons',
      en.purchasing.doc.receivedBy,
      en.purchasing.doc.checkedBy,
    ])
      expect(text).toContain(words);
    // The draft's form is gone: no boxes to type in, and no Save draft or Post.
    expect(screen.queryByLabelText(en.purchasing.fields.billTotal)).toBeNull();
    expect(screen.queryByRole('button', { name: en.purchasing.saveDraft })).toBeNull();
    expect(screen.queryByRole('button', { name: en.purchasing.post })).toBeNull();
  });

  it('lists the lines in the document’s columns, with the totals and the match with the bill', async () => {
    const sheet = await receipt();
    const rows = rowsOf(within(sheet).getByRole('table', { name: en.purchasing.doc.receiptLines }));
    expect(rows[0]).toBe('#CodeItemQtyUnitUnit costDiscNet costValue');
    expect(rows[1]).toMatch(/^1ABEA001ADJUSTER BEARING SALOON10PCSRs\s?1,250—Rs\s?1,250Rs\s?12,500$/);
    expect(rows[2]).toMatch(/^2ABEA002ADJUSTER BEARING EVERY2PCSRs\s?500Rs\s?99Rs\s?450\.50Rs\s?901$/);
    const code = within(sheet).getByRole('link', { name: 'ABEA001' });
    expect(code.getAttribute('href')).toBe(href.item('i1'));
    const totals = within(sheet).getByRole('table', { name: en.purchasing.doc.totals.label });
    expect(rowsOf(totals)).toEqual([
      expect.stringMatching(/^LinesRs\s?13,500$/),
      expect.stringMatching(/^Line discountsRs\s?99$/),
      expect.stringMatching(/^Bill discount—$/),
      expect.stringMatching(/^TotalRs\s?13,401$/),
      expect.stringMatching(/^As printed on the billRs\s?13,401$/),
      expect.stringMatching(/^Difference—$/),
    ]);
    expect(sheet.textContent).toContain(en.purchasing.doc.matches);
  });

  it('says the difference when the total isn’t as printed', async () => {
    const off: ReceiptView = {
      ...RECEIPT,
      receipt: { ...RECEIPT.receipt, billTotal: 1340000 },
      check: { ...RECEIPT.check, difference: 100 },
    };
    const sheet = await receipt(off);
    expect(sheet.textContent).toMatch(/Differs from the supplier's bill by Rs\s?1(?![\d,.])/);
  });

  it("shows the supplier's account, the stock in and its retail check, and the history beside it", async () => {
    await receipt();
    const account = panel(en.purchasing.doc.account.title);
    expect(account.textContent).toMatch(/Owed beforeRs\s?5,000/);
    expect(account.textContent).toMatch(/This receiptRs\s?13,401/);
    expect(account.textContent).toMatch(/Owed afterRs\s?18,401/);
    const stock = panel(en.purchasing.doc.stock.in);
    expect(stock.textContent).toContain('Shop');
    expect(stock.textContent).toContain(i18n.t('purchasing.doc.stock.count', { count: 2, pieces: '12' }));
    expect(stock.textContent).toContain(en.purchasing.doc.retail.allAbove);
    const history = panel(en.purchasing.doc.history.title);
    expect(history.textContent).toContain('JV000012');
    expect(history.textContent).toMatch(/Maria/);
    const back = within(history).getByRole('link', { name: 'PR000001' });
    expect(back.getAttribute('href')).toBe(href.purchaseReturn('p1'));
  });

  it('draws its history as a timeline, as Bill details does (W2-43)', async () => {
    await receipt();
    const list = events();
    expect(list.map((e) => e.title)).toEqual([
      H.savedTitle,
      H.postedTitle,
      H.journalTitle,
      `${H.returnWord} PR000001`,
    ]);
    expect(list[1]!.text).toContain('Maria');
    expect(list[2]!.text).toContain(i18n.t('purchasing.doc.history.journalDetail', { number: 'JV000012' }));
    for (const e of list) expect(e.dot).not.toBeNull();
  });

  it('keeps its buttons in the head and Print just above the document; who posted it is in History (W2-43)', async () => {
    const sheet = await receipt();
    const head = pageHead();
    expect(within(head).getByRole('link', { name: en.labels.makeLabels })).toBeDefined();
    expect(within(head).queryByRole('button', { name: en.purchasing.doc.print })).toBeNull();
    expect(head.textContent).not.toContain('Maria');
    const print = screen.getByRole('button', { name: en.purchasing.doc.print });
    expect(print.compareDocumentPosition(sheet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('names the lines whose retail is at or below cost, and says when nothing was returned yet', async () => {
    const low: ReceiptView = {
      ...RECEIPT,
      lines: [{ ...RECEIPT.lines[0]!, retail: 120000 }, RECEIPT.lines[1]!],
      document: { ...RECEIPT.document, returns: [] },
    };
    await receipt(low);
    expect(panel(en.purchasing.doc.stock.in).textContent).toContain(
      i18n.t('purchasing.doc.retail.below', { codes: 'ABEA001' }),
    );
    expect(panel(en.purchasing.doc.history.title).textContent).toContain(en.purchasing.doc.history.noReturns);
  });

  it('a version no longer current carries a stamp, and its account says Not current', async () => {
    const replaced: ReceiptView = {
      ...RECEIPT,
      receipt: {
        ...RECEIPT.receipt,
        replacedBy: {
          id: 'r2',
          number: 'GR000001-1',
          cancelled: false,
          reason: 'x',
          by: 'Maria',
          at: '2026-11-07T09:35:00Z',
        },
      },
    };
    const sheet = await receipt(replaced);
    expect(within(sheet).getByText(en.purchasing.doc.stamp.replaced)).toBeDefined();
    expect(panel(en.purchasing.doc.account.title).textContent).toContain(
      en.purchasing.doc.account.notCurrent,
    );
  });

  it('a cancellation is titled as one, with what went out of stock', async () => {
    const cancellation: ReceiptView = {
      ...RECEIPT,
      receipt: {
        ...RECEIPT.receipt,
        id: 'r2',
        number: 'GR000001-1',
        billTotal: 0,
        total: 0,
        version: 1,
        cancelled: true,
        amendReason: 'Typed on the wrong bill',
        replaces: { id: 'r1', number: 'GR000001' },
      },
      lines: [],
      changes: [
        {
          itemId: 'i1',
          code: 'ABEA001',
          name: 'ADJUSTER BEARING SALOON',
          before: { qty: 10000, value: 1250000 },
          after: { qty: 0, value: 0 },
          kept: 0,
          removed: { qty: 10000, value: 1250000 },
          added: { qty: 0, value: 0 },
          costChange: 0,
        },
      ],
      check: { problems: [], warnings: [], total: 0, difference: null },
    };
    const sheet = await receipt(cancellation);
    // The cancellation is the version that stands now: its account is not marked Not current.
    expect(panel(en.purchasing.doc.account.title).textContent).not.toContain(
      en.purchasing.doc.account.notCurrent,
    );
    expect(sheet.textContent).toContain(i18n.t('purchasing.doc.cancellationOf', { number: 'GR000001' }));
    expect(within(sheet).getByRole('table', { name: en.purchasing.amend.takenOut })).toBeDefined();
  });

  it('prints the document alone, with who printed it at its foot', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const sheet = await receipt();
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.doc.print }));
    expect(print).toHaveBeenCalledOnce();
    expect(sheet.textContent).toMatch(/Printed by Fahad Hussain on /);
    // The side panels and the page's head stay off the paper.
    expect(panel(en.purchasing.doc.history.title).closest('aside')!.className).toContain('print:hidden');
  });

  it('every word on the page is translated', async () => {
    await receipt();
    expect(document.body.textContent).not.toMatch(/purchasing\.doc\./);
  });
});

describe('a posted purchase return as a document', () => {
  it('draws the return, its link to the receipt, its lines, and what the supplier owes back', async () => {
    const sheet = await purchaseReturn();
    const text = sheet.textContent;
    for (const words of [
      en.purchasing.doc.returnTitle,
      en.purchasing.doc.toSupplier,
      'Naveed Glass',
      '0210',
      'INV-4471',
      en.purchasing.doc.returned,
      'PR000001',
      'Cracked in the box',
      i18n.t('purchasing.doc.takenOff', { supplier: 'Naveed Glass' }),
      en.purchasing.doc.sentBy,
      en.purchasing.doc.receivedBySupplier,
    ])
      expect(text).toContain(words);
    expect(within(sheet).getByRole('link', { name: 'GR000001' }).getAttribute('href')).toBe(
      href.receipt('r1'),
    );
    const rows = rowsOf(within(sheet).getByRole('table', { name: en.purchasing.doc.returnLines }));
    expect(rows[0]).toBe('#CodeItemQtyUnitUnit cost backValue');
    expect(rows[1]).toMatch(/^1ABEA001ADJUSTER BEARING SALOON3PCSRs\s?1,250Rs\s?3,750$/);
    expect(text).toMatch(/Supplier owes backRs\s?3,750/);
    expect(screen.queryByRole('button', { name: en.purchasing.saveDraft })).toBeNull();
  });

  it("shows the supplier's account, the stock out and the history beside it", async () => {
    await purchaseReturn();
    const account = panel(en.purchasing.doc.account.title);
    expect(account.textContent).toMatch(/Owed beforeRs\s?18,401/);
    expect(account.textContent).toMatch(/This returnRs\s?-?3,750|This return-Rs\s?3,750/);
    expect(account.textContent).toMatch(/Owed afterRs\s?14,651/);
    expect(panel(en.purchasing.doc.stock.out).textContent).toContain('Shop');
    expect(panel(en.purchasing.doc.history.title).textContent).toContain('JV000013');
  });

  it('draws its history as a timeline, with Print just above the document (W2-43)', async () => {
    const sheet = await purchaseReturn();
    const list = events();
    expect(list.map((e) => e.title)).toEqual([H.savedTitle, H.postedTitle, H.journalTitle]);
    for (const e of list) expect(e.dot).not.toBeNull();
    const head = pageHead();
    expect(within(head).queryByRole('button', { name: en.purchasing.doc.print })).toBeNull();
    expect(head.textContent).not.toContain('Maria');
    const print = screen.getByRole('button', { name: en.purchasing.doc.print });
    expect(print.compareDocumentPosition(sheet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('prints', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    await purchaseReturn();
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.doc.print }));
    expect(print).toHaveBeenCalledOnce();
  });
});
