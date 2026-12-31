import type { BillView } from '@erp/contracts';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { href, parseHash } from '../router';
import { formatDate, formatDateTime, notify, Toaster } from '../ui';
import { BillScreen } from './BillScreen';
import { PrintProvider } from './frame/ReportFrame';

// Bill details shown as the bill (W2-40, D-150; the owner's mockup): the sheet the counter printed, in its order and
// words (BillPrint.tsx), with cost and profit, the cash handover, approvals and the history beside it. With cost.view
// a switch adds Cost and Profit to the lines. Approvals only beside the sheet; no line locations (owner, 10 Dec).

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const SHOP = { locale: 'en-PK', timeZone: 'Asia/Karachi' };
const plain = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');
const b = en.billDetails;
const sh = en.billDetails.sheet;
const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, SHOP);

function fakeApi(answers: Record<string, unknown>) {
  const calls: string[] = [];
  const api: Api = (method, path) => {
    calls.push(path);
    const key = `${method} ${path.split('?')[0]}`;
    return Promise.resolve(
      key in answers ? { status: 200, body: answers[key] } : { status: 404, body: { error: 'not_found' } },
    );
  };
  return { api, calls };
}
const show = (ui: ReactElement) =>
  render(
    <I18nextProvider i18n={i18n}>
      <PrintProvider value={{ shopName: 'Delux City Auto Corner', userName: 'Alia' }}>{ui}</PrintProvider>
    </I18nextProvider>,
  );
const untranslated = () =>
  document.body.textContent?.match(/\b(billDetails|reports|nav)\.[a-zA-Z][\w.-]*/g) ?? [];
/** Each body row of a table, its cells' text. */
const cells = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .slice(1)
    .map((r) => [...r.querySelectorAll('td')].map((c) => plain(c.textContent)));
const heads = (table: HTMLElement) =>
  within(table)
    .getAllByRole('columnheader')
    .map((h) => h.textContent);

beforeEach(() => {
  window.location.hash = '';
});
afterEach(cleanup);

const BILL: BillView = {
  money: MONEY,
  values: true,
  canTrace: true,
  bill: {
    id: 'd1',
    number: 'C03-S000415',
    kind: 'sale',
    status: 'finalized',
    businessDate: '2026-11-12',
    createdAt: '2026-11-12T09:32:00.000Z',
    device: 'C03',
    priceTier: 'Retail',
    salesman: 'Sara Ahmed',
    held: null,
    customer: { id: 'p1', code: 'KHAN', name: 'Khan Motors' },
    walkinPhone: null,
    code: 'C03-S000415 8330',
    returnOfDate: null,
    noReceiptRef: null,
  },
  sheet: {
    shopName: 'Delux Autos',
    headerLines: ['Shop 4, Test Road', '021 000 0000'],
    policy: null,
    paperFormat: 'a5',
  },
  handover: {
    status: 'received',
    number: 'D01-H000031',
    desk: 'D01',
    cashier: 'Kashif',
    at: '2026-11-12T09:40:00.000Z',
  },
  void: null,
  lines: [
    {
      lineNo: 1,
      itemId: 'i1',
      code: 'BPAD-CIV16',
      name: 'BRAKE PAD CIVIC 2016',
      variant: null,
      location: 'SHOP',
      unit: 'PCS',
      qty: 2000,
      allowsFraction: false,
      listPrice: 450000,
      unitPrice: 420000,
      lineDiscount: 60000,
      amount: 840000,
      billShare: 23000,
      lineTotal: 817000,
      approvals: [
        {
          kind: 'below_list',
          reason: 'customer_bargain',
          approvedBy: 'Tariq',
          at: '2026-11-12T09:31:00.000Z',
        },
      ],
      returned: null,
      cost: 620000,
      profit: 197000,
      noCost: false,
    },
    {
      lineNo: 2,
      itemId: 'i2',
      code: 'HOSE-FUEL8',
      name: 'FUEL HOSE 8MM',
      variant: null,
      location: 'SHOP',
      unit: 'METER',
      qty: 1500,
      allowsFraction: true,
      listPrice: 45000,
      unitPrice: 45000,
      lineDiscount: 0,
      amount: 67500,
      billShare: 1800,
      lineTotal: 65700,
      approvals: [],
      returned: null,
      cost: 52500,
      profit: 13200,
      noCost: false,
    },
    {
      lineNo: 3,
      itemId: 'i3',
      code: 'LAMP-H4',
      name: 'HEAD LAMP BULB H4',
      variant: null,
      location: 'SHOP',
      unit: 'PCS',
      qty: 2000,
      allowsFraction: false,
      listPrice: 180000,
      unitPrice: 180000,
      lineDiscount: 0,
      amount: 360000,
      billShare: 9700,
      lineTotal: 350300,
      approvals: [],
      returned: null,
      cost: 0,
      profit: 350300,
      noCost: true,
    },
  ],
  labour: [],
  totals: { lines: 1267500, billDiscount: 34500, rounding: 0, tax: 0, labour: 0, total: 1233000 },
  billApprovals: [
    { kind: 'below_list', reason: 'regular_customer', approvedBy: 'Tariq', at: '2026-11-12T09:32:00.000Z' },
  ],
  payments: [
    {
      method: 'cash',
      name: 'Cash',
      amount: 833000,
      cashReceived: 833000,
      change: 0,
      reference: null,
      bank: null,
    },
    {
      method: 'jazzcash',
      name: 'JazzCash',
      amount: 400000,
      cashReceived: null,
      change: null,
      reference: '71839204',
      bank: null,
    },
  ],
  cost: { cost: 672500, profit: 560500, marginBp: 4546, noCostLines: 1 },
  related: {
    returns: [{ number: 'C03-S000431', date: '2026-11-14', status: 'finalized', total: -420000 }],
    returnOf: null,
    reissueOf: null,
    approvals: [],
    journal: 'J000812',
  },
};

/** Back from C03-S000400: a metre of hose refunded at Rs 333, in cash at the desk. */
const RETURN: BillView = {
  ...BILL,
  bill: {
    ...BILL.bill,
    kind: 'return',
    customer: null,
    code: 'C03-S000416 -333',
    returnOfDate: '2026-11-01',
  },
  lines: [
    {
      ...BILL.lines[1]!,
      lineNo: 1,
      qty: -1000,
      listPrice: null,
      unitPrice: 33300,
      amount: -33300,
      billShare: 0,
      lineTotal: -33300,
      returned: { reason: 'wrong_part', condition: 'resellable', note: null, billNumber: 'C03-S000400' },
      cost: -26000,
      profit: -7300,
    },
  ],
  totals: { lines: -33300, billDiscount: 0, rounding: 0, tax: 0, labour: 0, total: -33300 },
  billApprovals: [],
  payments: [
    {
      method: 'cash',
      name: 'Cash',
      amount: -33300,
      cashReceived: null,
      change: null,
      reference: null,
      bank: null,
    },
  ],
  cost: { cost: -26000, profit: -7300, marginBp: null, noCostLines: 0 },
  handover: { status: 'pending', number: null, desk: null, cashier: null, at: null },
  related: { returns: [], returnOf: 'C03-S000400', reissueOf: null, approvals: [], journal: null },
};

const at = (number: string) => `GET /api/sales/bills/${encodeURIComponent(number)}`;
const open = async (view: BillView) => {
  show(<BillScreen api={fakeApi({ [at(view.bill.number)]: view }).api} number={view.bill.number} />);
  return screen.findByRole('article');
};

describe('bill details', () => {
  it('has its own address, and a bill number opens it', () => {
    expect(href.bill('C03-S000415')).toBe('#/sales/bills/C03-S000415');
    expect(parseHash('#/sales/bills/C03-S000415')).toEqual({ screen: 'bill', number: 'C03-S000415' });
    // Without a number, the address is the Bills list (W2-11, D-126).
    expect(parseHash('#/sales/bills')).toEqual({ screen: 'bills' });
  });

  it('draws the bill as the counter printed it: head, facts, lines, totals, payments, code and policy', async () => {
    const { api, calls } = fakeApi({ [at('C03-S000415')]: BILL });
    show(<BillScreen api={api} number="C03-S000415" />);
    const sheet = await screen.findByRole('article');
    expect(calls).toContain('/api/sales/bills/C03-S000415');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('C03-S000415');
    expect(screen.getByText(b.status.finalized)).toBeTruthy();
    expect(screen.getByRole('link', { name: b.trace }).getAttribute('href')).toBe(href.trace('C03-S000415'));
    expect(screen.getByRole('button', { name: b.print })).toBeTruthy();

    const text = plain(sheet.textContent);
    for (const s of ['Delux Autos', 'Shop 4, Test Road', '021 000 0000', sh.title.sale])
      expect(text).toContain(s);
    expect(text).toContain(`${sh.facts.number}C03-S000415`);
    expect(text).toContain(`${sh.facts.date}${plain(formatDateTime(BILL.bill.createdAt, SHOP))}`);
    expect(text).toContain(
      `${sh.facts.counter}${i18n.t('billDetails.sheet.counterTier', { device: 'C03', tier: 'Retail' })}`,
    );
    expect(text).toContain(`${sh.facts.salesman}Sara Ahmed`);
    expect(text).toContain(`${sh.facts.businessDate}${plain(day('2026-11-12'))}`);
    expect(within(sheet).getByRole('link', { name: 'Khan Motors (KHAN)' }).getAttribute('href')).toBe(
      href.customer('p1'),
    );

    const lines = within(sheet).getByRole('table', { name: sh.lines });
    expect(heads(lines)).toEqual([
      sh.head.no,
      sh.head.code,
      sh.head.description,
      sh.head.qty,
      sh.head.unit,
      sh.head.rate,
      sh.head.discount,
      sh.head.amount,
    ]);
    // D-139: below its list, Rate is the list price and Disc what came off; the others an empty Disc.
    expect(cells(lines)).toEqual([
      ['1', 'BPAD-CIV16', 'BRAKE PAD CIVIC 2016', '2', 'PCS', 'Rs 4,500', 'Rs 600', 'Rs 8,400'],
      ['2', 'HOSE-FUEL8', 'FUEL HOSE 8MM', '1.5', 'METER', 'Rs 450', '', 'Rs 675'],
      ['3', 'LAMP-H4', 'HEAD LAMP BULB H4', '2', 'PCS', 'Rs 1,800', '', 'Rs 3,600'],
    ]);
    expect(within(lines).getByRole('link', { name: 'BPAD-CIV16' }).getAttribute('href')).toBe(
      href.item('i1'),
    );
    // No approvals and no locations on the sheet (owner, 10 Dec).
    expect(text).not.toContain('Tariq');
    expect(text).not.toContain('SHOP');

    for (const s of [
      `${sh.subtotal}Rs 12,675`,
      `${sh.discount}-Rs 345`,
      `${sh.total}Rs 12,330`,
      'CashRs 8,330',
      'JazzCash · 71839204Rs 4,000',
      `${sh.cashReceived}Rs 8,330`,
      `${sh.change}Rs 0`,
    ])
      expect(text).toContain(s);
    expect(text).not.toContain(sh.returned);

    // The bill code: bars and text on screen, left out of the printed page (D-125); the counter's default policy.
    expect(within(sheet).getByText('C03-S000415 8330')).toBeTruthy();
    const bars = sheet.querySelector('[data-slot="bill-code"]')!;
    expect(bars.querySelector('svg')).toBeTruthy();
    expect(bars.className).toContain('print:hidden');
    expect(text).toContain(sh.policy);
    expect(within(sheet).queryByText(sh.void)).toBeNull();
    expect(untranslated()).toEqual([]);
  });

  it('a bill that was held names who held it, with its held bill, and who billed it (W2-71)', async () => {
    const heldBy = (by: string): BillView => ({ ...BILL, bill: { ...BILL.bill, held: { id: 'h1', by } } });
    await open(heldBy('Bilal'));
    const link = await screen.findByRole('link', { name: 'Held by Bilal' });
    expect(link.getAttribute('href')).toBe(href.heldBill('h1'));
    expect(plain(link.closest('dd')!.textContent)).toBe('Held by Bilal · billed by Sara Ahmed');
    // Held and billed by one person: one name, still leading to the held bill.
    cleanup();
    await open(heldBy('Sara Ahmed'));
    expect(plain((await screen.findByRole('link', { name: 'Sara Ahmed' })).closest('dd')!.textContent)).toBe(
      'Sara Ahmed',
    );
  });

  it('with cost.view, the switch adds Cost and Profit to the lines and a strip under the totals', async () => {
    const sheet = await open(BILL);
    const group = screen.getByRole('group', { name: sh.show });
    const printed = within(group).getByRole('button', { name: sh.asPrinted });
    const withCost = within(group).getByRole('button', { name: sh.withCost });
    expect([printed.getAttribute('aria-pressed'), withCost.getAttribute('aria-pressed')]).toEqual([
      'true',
      'false',
    ]);
    const lines = within(sheet).getByRole('table', { name: sh.lines });
    expect(heads(lines)).not.toContain(sh.head.cost);

    fireEvent.click(withCost);
    expect(withCost.getAttribute('aria-pressed')).toBe('true');
    expect(heads(lines).slice(-2)).toEqual([sh.head.cost, sh.head.profit]);
    expect(cells(lines).map((r) => r.slice(-2))).toEqual([
      ['Rs 6,200', 'Rs 1,970'],
      ['Rs 525', 'Rs 132'],
      [sh.noCostYet, 'Rs 3,503'],
    ]);
    const strip = plain(within(sheet).getByRole('note').textContent);
    for (const s of [b.cost, 'Rs 6,725', b.profit, 'Rs 5,605', '45.5%', sh.lineProfitNote])
      expect(strip).toContain(s);

    fireEvent.click(printed);
    expect(heads(lines)).not.toContain(sh.head.cost);
    expect(within(sheet).queryByRole('note')).toBeNull();
  });

  it('beside the sheet: cost and profit, the cash handover, the approvals and the history', async () => {
    await open(BILL);
    const profit = plain(screen.getByRole('region', { name: b.costProfit }).textContent);
    for (const s of [sh.sales, 'Rs 12,330', b.cost, 'Rs 6,725', b.profit, 'Rs 5,605', '45.5%'])
      expect(profit).toContain(s);
    expect(profit).toContain(i18n.t('billDetails.noCostNote', { count: 1 }));

    const handover = plain(screen.getByRole('region', { name: b.handover }).textContent);
    for (const s of ['D01-H000031', i18n.t('billDetails.sheet.deskBy', { desk: 'D01', cashier: 'Kashif' })])
      expect(handover).toContain(s);

    const approvals = plain(screen.getByRole('region', { name: sh.approvals }).textContent);
    expect(approvals).toContain(
      i18n.t('billDetails.sheet.lineApproval', { no: 1, kind: b.approvalKinds.below_list }),
    );
    expect(approvals).toContain(b.reasons.customer_bargain);
    expect(approvals).toContain(i18n.t('billDetails.sheet.billDiscountApproval', { amount: 'Rs 345' }));
    expect(approvals).toContain(b.reasons.regular_customer);
    expect(approvals).toContain('Tariq');

    const history = screen.getByRole('region', { name: sh.history });
    const story = plain(history.textContent);
    expect(story).toContain(i18n.t('billDetails.sheet.events.sold', { device: 'C03' }));
    expect(story).toContain(i18n.t('billDetails.sheet.events.received', { desk: 'D01' }));
    expect(story).toContain(i18n.t('billDetails.sheet.events.postedDetail', { number: 'J000812' }));
    expect(within(history).getByRole('link', { name: 'C03-S000431' }).getAttribute('href')).toBe(
      href.bill('C03-S000431'),
    );
    expect(untranslated()).toEqual([]);
  });

  it('without cost.view: no switch, no cost panel and no cost columns; without support.trace: no Trace', async () => {
    const lines = BILL.lines.map((l) => ({ ...l, cost: null, profit: null }));
    const sheet = await open({ ...BILL, values: false, canTrace: false, cost: null, lines });
    expect(screen.queryByRole('group', { name: sh.show })).toBeNull();
    expect(heads(within(sheet).getByRole('table', { name: sh.lines }))).not.toContain(sh.head.cost);
    expect(screen.queryByRole('region', { name: b.costProfit })).toBeNull();
    expect(screen.queryByRole('link', { name: b.trace })).toBeNull();
  });

  it('a voided bill: the banner with its reissue, VOID across the sheet, and the void in its history', async () => {
    const sheet = await open({
      ...BILL,
      bill: { ...BILL.bill, status: 'voided' },
      void: {
        number: 'C03-V000004',
        at: '2026-11-12T10:05:00.000Z',
        reason: 'wrong_price',
        note: null,
        by: 'Sara',
        approvedBy: 'Tariq',
        reissue: 'C03-S000416',
      },
    });
    const banner = screen.getByRole('status');
    expect(plain(banner.textContent)).toContain('C03-V000004');
    expect(plain(banner.textContent)).toContain(b.voidReasons.wrong_price);
    expect(within(banner).getByRole('link', { name: 'C03-S000416' }).getAttribute('href')).toBe(
      href.bill('C03-S000416'),
    );
    expect(screen.getByText(b.status.voided)).toBeTruthy();
    expect(within(sheet).getByText(sh.void)).toBeTruthy();
    const story = plain(screen.getByRole('region', { name: sh.history }).textContent);
    expect(story).toContain(i18n.t('billDetails.sheet.events.voided', { number: 'C03-V000004' }));
    expect(story).toContain(b.voidReasons.wrong_price);
  });

  it('a return: its title, where it came from, the line with its reason, the Returned row and the refund', async () => {
    const sheet = await open(RETURN);
    const text = plain(sheet.textContent);
    expect(text).toContain(sh.title.return);
    expect(text).toContain(`${sh.returnedFrom} C03-S000400 (${plain(day('2026-11-01'))})`);
    expect(within(sheet).getByRole('link', { name: 'C03-S000400' }).getAttribute('href')).toBe(
      href.bill('C03-S000400'),
    );
    expect(text).toContain(`${sh.facts.customer}${b.walkIn}`);
    const lines = within(sheet).getByRole('table', { name: sh.lines });
    const reason = i18n.t('billDetails.sheet.returnedLine', {
      reason: b.returnReasons.wrong_part,
      condition: b.conditions.resellable,
    });
    expect(cells(lines)).toEqual([
      ['1', 'HOSE-FUEL8', `FUEL HOSE 8MM · ${reason}`, '-1', 'METER', 'Rs 333', '-Rs 333'],
    ]);
    expect(text).toContain(`${sh.returned}-Rs 333`);
    expect(text).toContain(`${sh.total}-Rs 333`);
    expect(text).toContain(i18n.t('billDetails.sheet.refundAtDesk', { amount: 'Rs 333' }));
    const handover = plain(screen.getByRole('region', { name: b.handover }).textContent);
    expect(handover).toContain(b.handoverStates.pending);
    expect(back(en.nav.returns)).toBe(href.returns);

    cleanup();
    const noReceipt = await open({
      ...RETURN,
      bill: { ...RETURN.bill, returnOfDate: null, noReceiptRef: '1' },
      lines: RETURN.lines.map((l) => ({ ...l, returned: { ...l.returned!, billNumber: null } })),
      related: { ...RETURN.related, returnOf: null },
    });
    expect(plain(noReceipt.textContent)).toContain(i18n.t('billDetails.sheet.noReceiptRef', { ref: '1' }));
  });

  it('Labour Charges after the items, by fitter; a bank named after its method; a policy set; no bars', async () => {
    const sheet = await open({
      ...BILL,
      bill: { ...BILL.bill, code: null },
      sheet: { ...BILL.sheet, policy: 'No return on electrical parts.' },
      labour: [
        { lineNo: 4, fitterCode: 'F01', fitterName: 'Fitter One', amount: 250000 },
        { lineNo: 5, fitterCode: null, fitterName: null, amount: 100000 },
      ],
      totals: { ...BILL.totals, labour: 350000, total: BILL.totals.total + 350000 },
      payments: [
        {
          method: 'bank_transfer',
          name: 'Bank transfer',
          amount: 1583000,
          cashReceived: null,
          change: null,
          reference: 'TRX 77',
          bank: 'Bank: Meezan 3',
        },
      ],
    });
    const rows = cells(within(sheet).getByRole('table', { name: sh.lines }));
    expect(rows.slice(3)).toEqual([
      ['4', '', i18n.t('billDetails.sheet.labourOf', { fitter: 'Fitter One' }), '', '', '', '', 'Rs 2,500'],
      ['5', '', sh.labour, '', '', '', '', 'Rs 1,000'],
    ]);
    const text = plain(sheet.textContent);
    expect(text).toContain(`${sh.subtotal}Rs 16,175`);
    expect(text).toContain(`${sh.total}Rs 15,830`);
    expect(text).toContain('Bank transfer · Bank: Meezan 3 · TRX 77Rs 15,830');
    expect(text).not.toContain(sh.cashReceived);
    expect(text).toContain('No return on electrical parts.');
    expect(text).not.toContain(sh.policy);
    expect(sheet.querySelector('[data-slot="bill-code"]')).toBeNull();
  });

  it('the cash handover: a refund paid out at the desk, or a bill paid without cash', async () => {
    await open({
      ...RETURN,
      handover: {
        status: 'paid_out',
        number: 'D01-H000040',
        desk: 'D01',
        cashier: 'Kashif',
        at: BILL.bill.createdAt,
      },
    });
    const paid = plain(screen.getByRole('region', { name: b.handover }).textContent);
    for (const s of [
      'D01-H000040',
      sh.paidOutAt,
      i18n.t('billDetails.sheet.deskBy', { desk: 'D01', cashier: 'Kashif' }),
    ])
      expect(paid).toContain(s);
    expect(plain(screen.getByRole('region', { name: sh.history }).textContent)).toContain(
      i18n.t('billDetails.sheet.events.paidOut', { desk: 'D01' }),
    );
    cleanup();
    await open({
      ...BILL,
      handover: { status: 'not_applicable', number: null, desk: null, cashier: null, at: null },
    });
    expect(plain(screen.getByRole('region', { name: b.handover }).textContent)).toBe(
      `${b.handover}${b.handoverStates.not_applicable}`,
    );
    expect(plain(screen.getByRole('region', { name: sh.history }).textContent)).not.toContain(
      sh.events.pending,
    );
  });

  it('goes back to Bills for a sale (W2-11); an unknown number says so', async () => {
    await open(BILL);
    expect(back(en.nav.bills)).toBe(href.bills);
    cleanup();
    show(<BillScreen api={fakeApi({}).api} number="C99-S000001" />);
    expect(await screen.findByText(i18n.t('billDetails.notFound', { number: 'C99-S000001' }))).toBeTruthy();
  });
});

// Corrected bills (W2-50 part B, D-159; mockup B5): the correction's banner and band, what was paid on the old
// version and what the desk takes now, every handover of the versions, and Correct this bill for those who may.
const CORRECTED: BillView = {
  ...BILL,
  bill: { ...BILL.bill, number: 'C03-S000415-1' },
  handover: { status: 'pending', number: null, desk: null, cashier: null, at: null },
  correction: {
    replaces: { id: 'd1', number: 'C03-S000415' },
    replacedBy: null,
    reason: 'wrong_item',
    note: 'Two pads, not one',
    by: 'Owner',
    at: '2026-11-13T07:10:00.000Z',
    paidBefore: { number: 'C03-S000415', total: 1173000, payments: [{ name: 'Cash', amount: 1173000 }] },
    cashDue: 60000,
  },
  handovers: [
    {
      number: 'D01-H000031',
      billNumber: 'C03-S000415',
      kind: 'in',
      amount: 1173000,
      desk: 'D01',
      cashier: 'Kashif',
      at: '2026-11-12T09:40:00.000Z',
    },
  ],
  canCorrect: { problems: ['cash_waiting'] },
};

describe('the note on the bill (W2-75, D-184)', () => {
  const NOTED: BillView = { ...BILL, bill: { ...BILL.bill, note: 'Call before coming' } };

  it('is on the sheet under the lines, as on the paper; none, and nothing is there', async () => {
    const sheet = await open(NOTED);
    const note = within(sheet).getByText('Call before coming').closest('p')!;
    expect(plain(note.textContent)).toBe(`${sh.note} Call before coming`);
    expect(note.getAttribute('dir')).toBe('auto');
    // An Urdu note reads from the right: the word before it, with its own `dir`, doesn't count.
    expect(note.querySelector('strong')!.hasAttribute('dir')).toBe(true);
    expect(
      within(sheet).getAllByRole('table')[0]!.compareDocumentPosition(note) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    cleanup();
    expect(plain((await open(BILL)).textContent)).not.toContain(sh.note);
  });

  it('isn’t the correction’s Details, which stay in its banner', async () => {
    const sheet = await open({ ...CORRECTED, bill: { ...CORRECTED.bill, note: 'Call before coming' } });
    expect(plain(screen.getByRole('status').textContent)).not.toContain('Call before coming');
    expect(plain(sheet.textContent)).not.toContain('Two pads, not one');
  });
});

describe('a corrected bill', () => {
  it('says what it corrects, shows what was paid before and what is due now, and its history', async () => {
    const sheet = await open(CORRECTED);
    const banner = screen.getByRole('status');
    expect(plain(banner.textContent)).toContain(b.correctionOf);
    expect(plain(banner.textContent)).toContain(en.correctBill.reasons.wrong_item);
    expect(plain(banner.textContent)).toContain('“Two pads, not one”');
    expect(within(banner).getByRole('link', { name: 'C03-S000415' }).getAttribute('href')).toBe(
      href.bill('C03-S000415'),
    );
    expect(plain(sheet.textContent)).toContain(sh.correctedBand);
    expect(plain(sheet.textContent)).toContain(
      `${i18n.t('billDetails.sheet.paidOn', { number: 'C03-S000415' })} (Cash)`,
    );
    expect(plain(sheet.textContent)).toMatch(/To pay now\s*Rs\s?600/);
    const desk = plain(screen.getByRole('region', { name: b.handover }).textContent);
    expect(desk).toContain('D01-H000031');
    expect(desk).toContain(b.handoverStates.pending);
    const story = plain(screen.getByRole('region', { name: sh.history }).textContent);
    expect(story).toContain(sh.events.correctedFrom);
    // Its cash not at the desk yet: Correct this bill is greyed, its reason only in a tooltip (W2-52).
    const correct = screen.getByRole<HTMLButtonElement>('button', { name: b.correct });
    expect(correct.disabled).toBe(true);
    expect(screen.queryByText(new RegExp(en.correctBill.problems.cash_waiting))).toBeNull();
    act(() => {
      correct.parentElement!.focus();
    });
    const tip = plain((await screen.findByRole('tooltip')).textContent);
    expect(tip).toContain(b.cannotCorrectTitle);
    expect(tip).toContain(en.correctBill.problems.cash_waiting);
  });

  it('W2-52: no "Sold at the counter" over the bill and no "Read only" under it', async () => {
    await open(BILL);
    expect(screen.queryByText(/Sold at the counter/)).toBeNull();
    expect(screen.queryByText(/Read only/)).toBeNull();
  });

  it('the version it replaced is Not current and links to its correction', async () => {
    await open({
      ...BILL,
      bill: { ...BILL.bill, status: 'replaced' },
      correction: {
        replaces: null,
        replacedBy: { id: 'd2', number: 'C03-S000415-1' },
        reason: null,
        note: null,
        by: null,
        at: null,
        paidBefore: null,
        cashDue: 0,
      },
      canCorrect: { problems: ['not_current'] },
    });
    expect(screen.getByText(b.status.replaced)).toBeTruthy();
    const banner = screen.getByRole('status');
    expect(within(banner).getByRole('link', { name: 'C03-S000415-1' }).getAttribute('href')).toBe(
      href.bill('C03-S000415-1'),
    );
    expect(plain(screen.getByRole('region', { name: sh.history }).textContent)).toContain(
      sh.events.correctedAs,
    );
    expect(screen.queryByRole('button', { name: b.correct })).toBeNull();
    expect(screen.queryByRole('link', { name: b.correct })).toBeNull();
  });

  it('Correct this bill opens the correction page for those who may; nobody else sees it', async () => {
    await open({ ...BILL, canCorrect: { problems: [] } });
    expect(screen.getByRole('link', { name: b.correct }).getAttribute('href')).toBe(
      href.correctBill('C03-S000415'),
    );
    cleanup();
    await open({ ...BILL, canCorrect: null });
    expect(screen.queryByRole('link', { name: b.correct })).toBeNull();
    expect(untranslated()).toEqual([]);
  });
});

describe('a corrected return (W2-54 part B)', () => {
  it('Correct this return opens the same correction page, for those who may', async () => {
    await open({ ...RETURN, canCorrect: { problems: [] } });
    expect(screen.getByRole('link', { name: b.correctReturn }).getAttribute('href')).toBe(
      href.correctBill(RETURN.bill.number),
    );
    expect(screen.queryByRole('link', { name: b.correct })).toBeNull();
    expect(untranslated()).toEqual([]);
  });

  it("says what it corrects in a return's words: the band, Refunded on the old number, and what the desk does", async () => {
    const sheet = await open({
      ...RETURN,
      correction: {
        replaces: { id: 'r0', number: 'C03-S000420' },
        replacedBy: null,
        reason: 'wrong_condition',
        note: null,
        by: 'Owner',
        at: '2026-11-13T07:10:00.000Z',
        paidBefore: { number: 'C03-S000420', total: -66600, payments: [{ name: 'Cash', amount: -66600 }] },
        cashDue: 33300,
      },
      canCorrect: { problems: ['cash_waiting'] },
    });
    const banner = screen.getByRole('status');
    expect(plain(banner.textContent)).toContain(en.correctReturn.reasons.wrong_condition);
    const text = plain(sheet.textContent);
    expect(text).toContain(sh.correctedReturnBand);
    expect(text).not.toContain(sh.correctedBand);
    expect(text).toContain(`${i18n.t('billDetails.sheet.refundedOn', { number: 'C03-S000420' })} (Cash)`);
    expect(text).toMatch(/To collect\s*Rs\s?333/);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: b.correctReturn }).disabled).toBe(true);
  });
});

function back(name: string) {
  return screen.getByRole('link', { name: new RegExp(name) }).getAttribute('href');
}

// Print (W2-74 part B, D-183): the counter's own bill, from the same code (packages/print), marked REPRINT with who and
// when, and logged before it prints. Cost, profit, the handover and the history stay on the screen.
describe('Print gives the counter\u2019s bill', () => {
  const COPIED = { status: 201, body: { at: '2027-01-04T10:20:00.000Z' } };
  const word = (key: string, o: Record<string, unknown> = {}) => plain(i18n.t(`print.${key}`, o));
  const REPRINT = () =>
    word('reprintOffice', { at: formatDateTime('2027-01-04T10:20:00.000Z', SHOP), by: 'Alia' });

  /** Bill details of `view`, what was asked of the API, and each paper as it was when the browser printed it. */
  async function details(view: BillView, copy: { status: number; body: unknown } | Error = COPIED) {
    const events: string[] = [];
    const papers: (HTMLElement | null)[] = [];
    vi.spyOn(window, 'print').mockImplementation(() => {
      events.push('print');
      papers.push(
        document.querySelector<HTMLElement>('body > .bill-host')?.cloneNode(true) as HTMLElement | null,
      );
    });
    const api: Api = (method, path) => {
      if (method === 'GET') return Promise.resolve({ status: 200, body: view });
      events.push(`${method} ${path}`);
      return copy instanceof Error ? Promise.reject(copy) : Promise.resolve(copy);
    };
    show(
      <>
        <BillScreen api={api} number={view.bill.number} />
        <Toaster />
      </>,
    );
    const sheet = await screen.findByRole('article');
    const press = async () => {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: b.print }));
        await Promise.resolve();
      });
    };
    return { events, papers, sheet, press };
  }
  const paperOf = async (view: BillView) => {
    const d = await details(view);
    await d.press();
    expect(d.papers).toHaveLength(1);
    return { ...d, paper: d.papers[0]! };
  };
  const rowsOf = (paper: HTMLElement) =>
    [...paper.querySelectorAll('.bill-lines tbody tr')].map((r) =>
      [...r.querySelectorAll('td')].map((c) => plain(c.textContent)),
    );
  const pairs = (list: Element) =>
    [...list.querySelectorAll(':scope > div')].map((d) => [
      plain(d.querySelector('dt')!.textContent),
      plain(d.querySelector('dd')!.textContent),
    ]);

  afterEach(() => {
    vi.restoreAllMocks();
    notify.clear();
  });

  const REPLACED: BillView = {
    ...BILL,
    bill: { ...BILL.bill, status: 'replaced' },
    correction: {
      replaces: null,
      replacedBy: { id: 'd2', number: 'C03-S000415-1' },
      reason: null,
      note: null,
      by: null,
      at: null,
      paidBefore: null,
      cashDue: 0,
    },
  };
  const VOIDED: BillView = {
    ...BILL,
    bill: { ...BILL.bill, status: 'voided' },
    void: {
      number: 'C03-V000004',
      at: '2026-11-12T10:05:00.000Z',
      reason: 'wrong_item',
      approvedBy: 'Asif Khan',
      note: null,
      by: 'Sara Ahmed',
      reissue: null,
    },
  };

  it('logs the copy, then prints one A5 bill: the shop, the lines, the totals, the barcode, REPRINT', async () => {
    const { events, paper } = await paperOf(BILL);
    expect(events).toEqual(['POST /api/sales/bills/C03-S000415/copies', 'print']);
    const text = plain(paper.textContent);
    for (const part of [
      'Delux Autos',
      'Shop 4, Test Road',
      word('saleBill'),
      REPRINT(),
      `${word('counter')}C03`,
      'Khan Motors (KHAN)',
      `${word('total')}Rs 12,330`,
      `${word('change')}Rs 0`,
      'C03-S000415 8330',
      word('policy'),
    ])
      expect(text).toContain(part);
    expect(REPRINT()).toMatch(/^REPRINT · 0?4-Jan-2027, 3:20 pm · Alia · printed in the back office$/i);
    expect(paper.querySelectorAll('.bill-page')).toHaveLength(1);
    expect(paper.querySelector('[data-page]')!.getAttribute('data-page')).toBe('a5');
    expect(paper.querySelector('style')!.textContent).toContain('A5 landscape');
    expect(paper.querySelector('.bill-bars svg')).toBeTruthy();
    expect(text).not.toMatch(/\b(print|return|billDetails)\.\w/);
    // Gone after printing: a report printed next would be blank with it still there.
    expect(document.querySelector('.bill-host')).toBeNull();
  });

  it('the bill’s note is on the paper; a correction’s Details never are (W2-75)', async () => {
    const { paper } = await paperOf({
      ...CORRECTED,
      bill: { ...CORRECTED.bill, note: 'Call before coming' },
    });
    expect(plain(paper.querySelector('.bill-note')!.textContent)).toBe(`${word('note')} Call before coming`);
    expect(plain(paper.textContent)).not.toContain('Two pads, not one');
  });

  it('no cost, profit, approval or history on the paper, even while the screen shows them', async () => {
    const d = await details(BILL);
    await d.press();
    fireEvent.click(screen.getByRole('button', { name: sh.withCost }));
    expect(heads(within(d.sheet).getByRole('table', { name: sh.lines }))).toContain(sh.head.profit);
    await d.press();
    const [asPrinted, withCost] = d.papers;
    expect(withCost!.innerHTML).toBe(asPrinted!.innerHTML);
    const text = plain(withCost!.textContent);
    for (const word of [sh.head.cost, sh.head.profit, sh.history, 'Tariq', 'Kashif', 'J000812'])
      expect(text).not.toContain(word);
  });

  it('Ctrl+P prints the bill too, not the page; once, however often it is pressed meanwhile', async () => {
    const d = await details(BILL);
    const ctrlP = () => fireEvent.keyDown(window, { key: 'p', ctrlKey: true });
    await act(async () => {
      // false: the browser's own print was kept from starting.
      expect(ctrlP()).toBe(false);
      expect(ctrlP()).toBe(false);
      await Promise.resolve();
    });
    expect(d.events).toEqual(['POST /api/sales/bills/C03-S000415/copies', 'print']);
    expect(plain(d.papers[0]!.textContent)).toContain(REPRINT());
    expect(fireEvent.keyDown(window, { key: 'p' })).toBe(true);
    // An Urdu keyboard writes another letter with the P key; another key's letter is never P.
    await act(async () => {
      expect(fireEvent.keyDown(window, { key: 'پ', code: 'KeyP', ctrlKey: true })).toBe(false);
      expect(fireEvent.keyDown(window, { key: 'l', code: 'KeyP', ctrlKey: true })).toBe(true);
      await Promise.resolve();
    });
    expect(d.papers).toHaveLength(2);
    cleanup();
    // The page gone, so is its Ctrl+P.
    expect(ctrlP()).toBe(true);
  });

  it.each([
    ['the server says no', { status: 500, body: null }],
    ['no connection', new Error('offline')],
  ])('a copy that can\u2019t be logged doesn\u2019t print, and says so: %s', async (_, answer) => {
    const d = await details(BILL, answer);
    await d.press();
    expect(d.papers).toEqual([]);
    expect(await screen.findByText(b.notPrinted)).toBeTruthy();
    // It can be tried again.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: b.print }).disabled).toBe(false);
  });

  it('a voided bill has its VOID line; the shop\u2019s A4 paper and policy are kept', async () => {
    const { paper } = await paperOf({
      ...VOIDED,
      sheet: { ...BILL.sheet, paperFormat: 'a4', policy: 'No return on electrical parts.' },
    });
    const text = plain(paper.textContent);
    expect(text).toContain(
      word('void', {
        number: 'C03-V000004',
        at: formatDateTime('2026-11-12T10:05:00.000Z', SHOP),
        by: 'Sara Ahmed',
        approvedBy: 'Asif Khan',
        reason: b.voidReasons.wrong_item,
      }),
    );
    expect(paper.querySelector('[data-page]')!.getAttribute('data-page')).toBe('a4');
    expect(text).toContain('No return on electrical parts.');
  });

  it('a corrected bill says what it replaces; the version it replaced says NOT CURRENT and has no barcode', async () => {
    const now = await paperOf(CORRECTED);
    expect(plain(now.paper.textContent)).toContain(word('corrected', { number: 'C03-S000415' }));
    expect(now.paper.querySelector('.bill-bars')).toBeTruthy();
    cleanup();
    const old = await paperOf(REPLACED);
    const text = plain(old.paper.textContent);
    expect(text).toContain(word('notCurrent', { number: 'C03-S000415-1' }));
    expect(word('notCurrent', { number: 'C03-S000415-1' })).toBe('NOT CURRENT · replaced by C03-S000415-1');
    expect(old.paper.querySelector('.bill-bars')).toBeNull();
    expect(text).not.toContain('C03-S000415 8330');
  });

  it('the item\u2019s size is on the screen and on the paper, after its name', async () => {
    const { sheet, paper } = await paperOf({
      ...BILL,
      lines: BILL.lines.map((l, i) => (i === 0 ? { ...l, variant: 'STD 0.25' } : l)),
    });
    expect(cells(within(sheet).getByRole('table', { name: sh.lines }))[0]![2]).toBe(
      'BRAKE PAD CIVIC 2016 STD 0.25',
    );
    expect(rowsOf(paper)[0]![2]).toBe('BRAKE PAD CIVIC 2016 STD 0.25');
  });

  // The bill on the screen keeps its own code (bill-sheet.ts), so the two are held together here: the same rows and the
  // same totals, for every kind of bill.
  const LABOUR: BillView = {
    ...BILL,
    labour: [
      { lineNo: 4, fitterCode: 'F01', fitterName: 'Fitter One', amount: 250000 },
      { lineNo: 5, fitterCode: null, fitterName: null, amount: 100000 },
    ],
    totals: { ...BILL.totals, labour: 350000, rounding: 50, total: BILL.totals.total + 350050 },
  };
  const EXCHANGE: BillView = {
    ...RETURN,
    bill: { ...RETURN.bill, kind: 'exchange', code: 'C03-S000416 8367' },
    lines: [...RETURN.lines, { ...BILL.lines[0]!, lineNo: 2, billShare: 0, lineTotal: 840000 }],
    totals: { lines: 806700, billDiscount: 0, rounding: 0, tax: 0, labour: 0, total: 806700 },
    payments: [{ ...BILL.payments[0]!, amount: 806700, cashReceived: 900000, change: 93300 }],
  };
  const by = (method: string, name: string): BillView => ({
    ...RETURN,
    bill: { ...RETURN.bill, code: 'C03-S000416 0' },
    payments: [{ ...RETURN.payments[0]!, method, name, bank: method === 'bank' ? 'Meezan 3' : null }],
  });
  it.each<[string, BillView]>([
    ['a sale with discounts', BILL],
    ['Labour Charges and rounding', LABOUR],
    ['a voided bill', VOIDED],
    ['a version that was replaced', REPLACED],
    ['a return', RETURN],
    ['a return credited to the account', by('on_account', 'On account')],
    ['a return refunded into a bank', by('bank', 'Bank transfer')],
    ['an exchange', EXCHANGE],
  ])('the screen and the paper say the same: %s', async (_, view) => {
    const { sheet, paper } = await paperOf(view);
    const table = within(sheet).getByRole('table', { name: sh.lines });
    expect(rowsOf(paper)).toEqual(cells(table));
    expect([...paper.querySelectorAll('.bill-lines th')].map((c) => c.textContent)).toEqual(heads(table));
    expect(pairs(paper.querySelector('.bill-totals')!)).toEqual(
      pairs([...sheet.querySelectorAll('dl')].at(-1)!),
    );
  });
});

// Loading (W2-44 part B, D-153): the sheet's labels and line headings at once, the values grey, Print off; a server
// error is a failure with Try again, and only an unknown number says "No bill … in this shop".
describe('Bill details while it loads', () => {
  it('shows the labels and the line headings before the answer, with Print off', async () => {
    vi.useFakeTimers();
    try {
      show(<BillScreen api={() => new Promise(() => undefined)} number="C01-S000007" />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      for (const label of [sh.facts.number, sh.facts.date, sh.facts.customer, sh.facts.salesman])
        expect(screen.getByText(label)).toBeTruthy();
      for (const head of [sh.head.description, sh.head.qty, sh.head.amount])
        expect(screen.getByRole('columnheader', { name: head })).toBeTruthy();
      expect(document.querySelectorAll('[data-skeleton]').length).toBeGreaterThan(0);
      expect(screen.getByRole<HTMLButtonElement>('button', { name: b.print }).disabled).toBe(true);
      expect(screen.getByRole('status').textContent).toBe(en.app.loading);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a server error says the bill could not be loaded, with Try again, not that it is unknown', async () => {
    let tries = 0;
    const api: Api = () => {
      tries += 1;
      return Promise.resolve({ status: 500, body: null });
    };
    show(<BillScreen api={api} number="C01-S000007" />);
    const alert = await screen.findByRole('alert');
    expect(
      within(alert).getByRole('heading', { name: 'Bill C01-S000007 could not be loaded.' }),
    ).toBeTruthy();
    expect(screen.queryByText(i18n.t('billDetails.notFound', { number: 'C01-S000007' }))).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(tries).toBe(2);
  });
});
