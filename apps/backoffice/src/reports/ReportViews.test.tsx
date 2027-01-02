import type {
  AgeingView,
  BillTraceView,
  ExceptionsView,
  OverridesView,
  SalesRegisterView,
  StockView,
  VoidsReturnsView,
} from '@erp/contracts';
import type { ReturnApprovalKind, SaleDocumentOverride } from '@erp/domain';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { href, parseHash, queryOf } from '../router';
import { notify, Toaster } from '../ui';
import { chooseDates, chooseValue } from '../ui/testing/choose';
import {
  AgeingScreen,
  ExceptionsScreen,
  OverridesScreen,
  SalesRegisterScreen,
  StockReportScreen,
  TraceScreen,
  VoidsReturnsScreen,
} from './ReportViews';
import { findList } from '../ui/testing/lists';

// The W1-20 report screens (D-110) over a fake API: the register's struck-through void, left out of the totals; the
// ageing buckets and their check against the control account; stock without cost.view; reviewing an exception; a
// bill's trace.

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const plain = (s: string) => s.replace(/\s/g, ' ');

function fakeApi(answers: Record<string, unknown>) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path.split('?')[0]}`;
    // The shop's business date, where the report screens start (W2-05).
    if (key === 'GET /api/shop/today') return Promise.resolve({ status: 200, body: { today: '2026-11-19' } });
    return Promise.resolve(
      key in answers ? { status: 200, body: answers[key] } : { status: 404, body: null },
    );
  };
  return { api, calls };
}
const show = (ui: ReactElement) => render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
});
afterEach(cleanup);
const r = en.reports;
/** The reports read (GET) at an address. */
const calledWith = (calls: { method: string; path: string }[], prefix: string) =>
  calls.filter((c) => c.method === 'GET' && c.path.startsWith(prefix)).map((c) => c.path);

describe('the report addresses', () => {
  it('open the report and support screens', () => {
    expect(parseHash(href.salesRegister)).toEqual({ screen: 'salesRegister' });
    expect(parseHash(href.ageing)).toEqual({ screen: 'ageing' });
    expect(parseHash(href.exceptions)).toEqual({ screen: 'exceptions' });
    expect(parseHash(href.trace('S-C1-000001'))).toEqual({ screen: 'trace', number: 'S-C1-000001' });
    expect(parseHash(href.trace())).toEqual({ screen: 'trace', number: null });
  });
});

describe('the sales register', () => {
  it('strikes the voided bill through and shows the totals the server counted without it', async () => {
    const view: SalesRegisterView = {
      money: MONEY,
      from: '2026-11-10',
      to: '2026-11-10',
      bills: [
        {
          id: 'b1',
          number: 'S-C1-000001',
          kind: 'sale',
          status: 'finalized',
          businessDate: '2026-11-10',
          createdAt: '2026-11-10T06:00:00.000Z',
          deviceCode: 'C1',
          salespersonName: 'Sara',
          customerName: null,
          total: 240000,
          labour: 0,
          payments: [{ methodCode: 'cash', methodName: 'Cash', amount: 240000 }],
          voidNumber: null,
          voidReason: null,
          correction: null,
        },
        {
          id: 'b2',
          number: 'S-C1-000002',
          kind: 'sale',
          status: 'voided',
          businessDate: '2026-11-10',
          createdAt: '2026-11-10T06:10:00.000Z',
          deviceCode: 'C1',
          salespersonName: 'Sara',
          customerName: null,
          total: 360000,
          labour: 0,
          payments: [{ methodCode: 'cash', methodName: 'Cash', amount: 360000 }],
          voidNumber: 'V-C1-000001',
          voidReason: 'wrong_price',
          correction: null,
        },
      ],
      totals: {
        bills: 1,
        voided: 1,
        total: 240000,
        labour: 0,
        bySalesperson: [{ id: 'u1', name: 'Sara', bills: 1, total: 240000 }],
        byCounter: [{ code: 'C1', bills: 1, total: 240000 }],
        byTender: [{ code: 'cash', name: 'Cash', amount: 240000 }],
      },
    };
    show(<SalesRegisterScreen api={fakeApi({ 'GET /api/reports/sales-register': view }).api} />);
    const list = await findList({ name: r.register.list });
    const voided = within(list).getByText('S-C1-000002');
    expect(voided.closest('.line-through')).toBeTruthy();
    expect(within(list).getByText('Voided V-C1-000001')).toBeTruthy();
    expect(screen.getByRole('link', { name: r.csv }).getAttribute('href')).toContain('format=csv');
    // The key figures are the server's, the voided bill left out (W2-04 answer 8: no figure moves).
    // In the list's totals row (W2-42): the counts first, the net sales under the Total column.
    const figures = within(list).getByLabelText(r.frame.figures);
    expect(plain(figures.textContent ?? '')).toMatch(/Bills1Voided1Net salesRs 2,400/);
    // Every report reader opens a bill's details from its number (D-125), Trace or not.
    expect(within(list).getByRole('link', { name: 'S-C1-000001' }).getAttribute('href')).toBe(
      href.bill('S-C1-000001'),
    );
  });

  it('marks a corrected bill’s old version Not current and its correction with what it corrects (W2-50)', async () => {
    const base = {
      kind: 'sale' as const,
      businessDate: '2026-11-10',
      createdAt: '2026-11-10T06:00:00.000Z',
      deviceCode: 'C1',
      salespersonName: 'Sara',
      customerName: null,
      labour: 0,
      voidNumber: null,
      voidReason: null,
    };
    const view: SalesRegisterView = {
      money: MONEY,
      from: '2026-11-10',
      to: '2026-11-10',
      bills: [
        {
          ...base,
          id: 'b1',
          number: 'S-C1-000001',
          status: 'replaced',
          total: 240000,
          payments: [{ methodCode: 'cash', methodName: 'Cash', amount: 240000 }],
          correction: null,
        },
        {
          ...base,
          id: 'b2',
          number: 'S-C1-000001-1',
          status: 'finalized',
          total: 300000,
          payments: [{ methodCode: 'cash', methodName: 'Cash', amount: 300000 }],
          correction: { replacesNumber: 'S-C1-000001', difference: 60000 },
        },
      ],
      totals: {
        bills: 1,
        voided: 0,
        total: 300000,
        labour: 0,
        bySalesperson: [{ id: 'u1', name: 'Sara', bills: 1, total: 300000 }],
        byCounter: [{ code: 'C1', bills: 1, total: 300000 }],
        byTender: [{ code: 'cash', name: 'Cash', amount: 300000 }],
      },
    };
    show(<SalesRegisterScreen api={fakeApi({ 'GET /api/reports/sales-register': view }).api} />);
    const list = await findList({ name: r.register.list });
    expect(within(list).getByText(r.register.replaced)).toBeTruthy();
    expect(within(list).getByText('Corrects S-C1-000001')).toBeTruthy();
  });

  it("opens a bill's details from its number, and narrows the bills by a search", async () => {
    const view: SalesRegisterView = {
      money: MONEY,
      from: '2026-11-19',
      to: '2026-11-19',
      bills: ['S-C1-000001', 'S-C2-000009'].map((number, i) => ({
        id: `b${i}`,
        number,
        kind: 'sale' as const,
        status: 'finalized' as const,
        businessDate: '2026-11-19',
        createdAt: '2026-11-19T06:00:00.000Z',
        deviceCode: i === 0 ? 'C1' : 'C2',
        salespersonName: i === 0 ? 'Sara' : 'Bilal',
        customerName: null,
        total: 1000,
        labour: 0,
        payments: [],
        voidNumber: null,
        voidReason: null,
        correction: null,
      })),
      totals: { bills: 2, voided: 0, total: 2000, labour: 0, bySalesperson: [], byCounter: [], byTender: [] },
    };
    show(
      <SalesRegisterScreen
        api={fakeApi({ 'GET /api/reports/sales-register': view }).api}
        permissions={['reports.view', 'support.trace']}
      />,
    );
    const list = await findList({ name: r.register.list });
    expect(within(list).getByRole('link', { name: 'S-C1-000001' }).getAttribute('href')).toBe(
      href.bill('S-C1-000001'),
    );
    fireEvent.change(screen.getByLabelText(r.frame.search), { target: { value: 'bilal' } });
    expect(within(list).queryByText('S-C1-000001')).toBeNull();
    expect(within(list).getByText('S-C2-000009')).toBeTruthy();
  });
});

describe('overrides', () => {
  it('lists each approval with its prices, a dash for the floor without cost, and the counts by kind', async () => {
    const view: OverridesView = {
      money: MONEY,
      from: '2026-11-19',
      to: '2026-11-19',
      overrides: [
        {
          id: 'o1',
          kind: 'below_list',
          billNumber: 'S-C1-000003',
          businessDate: '2026-11-19',
          at: '2026-11-19T07:00:00.000Z',
          itemCode: 'OIL001',
          itemName: 'ENGINE OIL 4L',
          requestedByName: 'Sara',
          approvedByName: 'Imran',
          reasonCode: 'regular',
          note: 'old customer',
          listPrice: 300000,
          unitPrice: 280000,
          floorPrice: null,
        },
      ],
      byRequester: [{ name: 'Sara', count: 1 }],
      byApprover: [{ name: 'Imran', count: 1 }],
      byKind: [{ kind: 'below_list', count: 1 }],
    };
    const f = fakeApi({ 'GET /api/reports/overrides': view });
    show(<OverridesScreen api={f.api} />);
    const list = await findList({ name: r.ovr.list });
    expect(calledWith(f.calls, '/api/reports/overrides')).toEqual([
      '/api/reports/overrides?from=2026-11-19&to=2026-11-19',
    ]);
    const row = within(list).getAllByRole('row')[1]!;
    expect(plain(row.textContent ?? '')).toContain('regular: old customer');
    expect(plain(row.textContent ?? '')).toMatch(/Rs 3,000.*Rs 2,800.*—$/);
    const byKind = screen.getByRole('table', { name: r.ovr.byKind });
    expect(plain(byKind.textContent ?? '')).toContain(`${r.ovr.kinds.below_list}1`);
  });
});

// W2-77: every approval the counter or the server can record has a name on both pages that show one. A kind added to
// the domain fails this at compile time until it is named here.
describe('the names of the approvals', () => {
  const KINDS = {
    below_list: true,
    below_floor: true,
    credit_limit: true,
    offline_cap: true,
    labour_over_limit: true,
    return_permission: true,
    return_outside_policy: true,
    no_receipt_return: true,
    item_found_return: true,
    refund_transfer: true,
    labour_refund: true,
    void: true,
    reprint: true,
  } satisfies Record<SaleDocumentOverride['kind'] | ReturnApprovalKind | 'void' | 'reprint', true>;

  it.each(Object.keys(KINDS))('%s has one in the overrides report and on the bill', (kind) => {
    const report = (r.ovr.kinds as Record<string, string>)[kind];
    expect(report).toBeTruthy();
    expect((en.billDetails.approvalKinds as Record<string, string>)[kind]).toBe(report);
  });

  it('the overrides report lists a return of a bill found by its item by that name', async () => {
    const row = {
      id: 'o1',
      kind: 'item_found_return',
      billNumber: 'C03-S000415',
      businessDate: '2026-11-19',
      at: '2026-11-19T07:00:00.000Z',
      itemCode: null,
      itemName: null,
      requestedByName: 'Sara',
      approvedByName: 'Imran',
      reasonCode: 'lost_bill',
      note: null,
      listPrice: null,
      unitPrice: null,
      floorPrice: null,
    };
    const view: OverridesView = {
      money: MONEY,
      from: '2026-11-19',
      to: '2026-11-19',
      overrides: [row],
      byRequester: [{ name: 'Sara', count: 1 }],
      byApprover: [{ name: 'Imran', count: 1 }],
      byKind: [{ kind: 'item_found_return', count: 1 }],
    };
    const f = fakeApi({ 'GET /api/reports/overrides': view });
    show(<OverridesScreen api={f.api} />);
    const list = await findList({ name: r.ovr.list });
    expect(plain(list.textContent ?? '')).toContain('Return, bill found by item');
  });
});

describe('voids and returns', () => {
  it('lists the voids with the bill issued in their place, and two equal returned lines both', async () => {
    const line = {
      billNumber: 'R-C1-000002',
      businessDate: '2026-11-19',
      salespersonName: 'Sara',
      itemCode: 'OIL001',
      itemName: 'ENGINE OIL 4L',
      qty: 1000,
      amount: 300000,
      reasonCode: 'wrong_item',
      condition: 'resellable' as const,
      originalBillNumber: null,
    };
    const view: VoidsReturnsView = {
      money: MONEY,
      from: '2026-11-19',
      to: '2026-11-19',
      corrections: [],
      voids: [
        {
          number: 'V-C1-000001',
          saleNumber: 'S-C1-000004',
          businessDate: '2026-11-19',
          at: '2026-11-19T08:00:00.000Z',
          reasonCode: 'wrong_price',
          note: null,
          voidedByName: 'Sara',
          approvedByName: 'Imran',
          saleTotal: 450000,
          reissueNumber: 'S-C1-000005',
        },
      ],
      returns: [line, line],
      voidsByReason: [{ reason: 'wrong_price', count: 1 }],
      returnsByReason: [{ reason: 'wrong_item', count: 2, amount: 600000 }],
      returnsByCondition: [{ condition: 'resellable', count: 2, amount: 600000 }],
    };
    show(<VoidsReturnsScreen api={fakeApi({ 'GET /api/reports/voids-returns': view }).api} />);
    const voids = await findList({ name: r.vr.voids });
    expect(plain(within(voids).getAllByRole('row')[1]!.textContent ?? '')).toMatch(
      /V-C1-000001S-C1-000004wrong_priceSaraImranS-C1-000005Rs 4,500/,
    );
    const returns = screen.getByRole('table', { name: r.vr.returns });
    expect(within(returns).getAllByText(r.vr.noReceipt)).toHaveLength(2);
    const byCondition = screen.getByRole('table', { name: r.vr.returnsByCondition });
    expect(plain(byCondition.textContent ?? '')).toContain(`${r.vr.condition.resellable}2Rs 6,000`);
  });

  // W2-50 (D-159): corrections, with the totals before and after, the desk's part and each bank answer.
  it('lists the bills corrected in the dates with the answers about the bank', async () => {
    const view: VoidsReturnsView = {
      money: MONEY,
      from: '2026-11-19',
      to: '2026-11-19',
      voids: [],
      returns: [],
      voidsByReason: [],
      returnsByReason: [],
      returnsByCondition: [],
      corrections: [
        {
          number: 'S-C1-000004-1',
          replacesNumber: 'S-C1-000004',
          businessDate: '2026-11-19',
          at: '2026-11-19T09:00:00.000Z',
          reasonCode: 'wrong_payment',
          note: null,
          byName: 'Imran',
          before: 570000,
          after: 570000,
          cashDue: 480000,
          answers: [
            {
              methodName: 'Bank transfer',
              bankName: 'Meezan 1',
              amount: 480000,
              received: false,
              giveBack: null,
              direction: 'received',
              reference: null,
              answeredByName: 'Imran',
            },
          ],
        },
        // W2-54: a return whose Raast refund was lowered after the bank sent it; the extra on the customer's account.
        {
          number: 'S-C5-000031-1',
          replacesNumber: 'S-C5-000031',
          businessDate: '2026-11-19',
          at: '2026-11-19T10:00:00.000Z',
          reasonCode: 'wrong_condition',
          note: null,
          byName: 'Imran',
          before: -240000,
          after: -120000,
          cashDue: 0,
          answers: [
            {
              methodName: 'Raast',
              bankName: 'Meezan 1',
              amount: 120000,
              received: true,
              giveBack: 'on_account',
              direction: 'sent',
              reference: null,
              answeredByName: 'Imran',
            },
          ],
        },
      ],
    };
    show(<VoidsReturnsScreen api={fakeApi({ 'GET /api/reports/voids-returns': view }).api} />);
    const list = await findList({ name: r.vr.corrections });
    const row = plain(within(list).getAllByRole('row')[1]!.textContent ?? '');
    expect(row).toContain('S-C1-000004-1S-C1-000004');
    expect(row).toContain(en.correctBill.reasons.wrong_payment);
    expect(row).toMatch(/Meezan 1 Rs 4,800: not received/);
    const corrected = plain(within(list).getAllByRole('row')[2]!.textContent ?? '');
    expect(corrected).toContain(en.correctReturn.reasons.wrong_condition);
    expect(corrected).toMatch(/Meezan 1 Rs 1,200: sent, collected back on the customer’s account/);
  });
});

describe('ageing', () => {
  it('shows the five buckets and says the total equals Accounts receivable', async () => {
    const view: AgeingView = {
      money: MONEY,
      side: 'customers',
      asOf: '2026-11-10',
      rows: [
        {
          partyId: 'p1',
          code: 'C0077',
          name: 'Rehman Autos',
          termsDays: 30,
          balance: 150000,
          notDue: 50000,
          days1to30: 0,
          days31to60: 0,
          days61to90: 0,
          over90: 100000,
        },
      ],
      totals: { balance: 150000, notDue: 50000, days1to30: 0, days31to60: 0, days61to90: 0, over90: 100000 },
      controlBalance: 150000,
    };
    show(<AgeingScreen api={fakeApi({ 'GET /api/reports/ageing': view }).api} />);
    const table = await findList({ name: r.ageing.customers });
    for (const b of Object.values(r.ageing.buckets)) expect(within(table).getByText(b)).toBeTruthy();
    expect(plain(screen.getByText(/^Equals Accounts receivable/).textContent ?? '')).toMatch(/Rs 1,500/);
    // The totals under the list, as the server counted them.
    // The control account's figure fills the one empty cell (W2-42).
    const foot = within(table).getAllByRole('row').at(-1)!;
    expect(plain(foot.textContent ?? '')).toBe(
      `${r.ageing.total}${r.ageing.control.customers}Rs 1,500Rs 500Rs 0Rs 0Rs 0Rs 1,000Rs 1,500`,
    );
  });

  it('remembers the side but not the date, which starts on the business date again (D-117)', async () => {
    window.location.hash = href.ageing;
    const f = fakeApi({});
    show(<AgeingScreen api={f.api} />);
    await waitFor(() =>
      expect(calledWith(f.calls, '/api/reports/ageing')).toEqual([
        '/api/reports/ageing?side=customers&asOf=2026-11-19',
      ]),
    );
    await chooseValue(r.ageing.side, 'suppliers');
    fireEvent.change(screen.getByLabelText(r.ageing.asOf), { target: { value: '31/10/2026' } });
    expect(Object.fromEntries(queryOf(window.location.hash))).toEqual({
      side: 'suppliers',
      asOf: '2026-10-31',
    });
    await waitFor(() =>
      expect(calledWith(f.calls, '/api/reports/ageing')).toContain(
        '/api/reports/ageing?side=suppliers&asOf=2026-10-31',
      ),
    );
    cleanup();
    window.location.hash = href.ageing;
    const again = fakeApi({});
    show(<AgeingScreen api={again.api} />);
    await waitFor(() =>
      expect(calledWith(again.calls, '/api/reports/ageing')).toEqual([
        '/api/reports/ageing?side=suppliers&asOf=2026-11-19',
      ]),
    );
  });
});

describe('stock', () => {
  const view: StockView = {
    money: MONEY,
    values: false,
    rows: [
      {
        itemId: 'i1',
        itemCode: 'OIL001',
        itemName: 'ENGINE OIL 4L',
        categoryName: 'Oil',
        locationCode: 'SHOP',
        qty: 8000,
        avgCost: null,
        value: null,
      },
    ],
    truncated: false,
    byLocation: [{ code: 'SHOP', name: 'Shop', qty: 8000, value: null }],
    byCategory: [{ name: 'Oil', qty: 8000, value: null }],
    total: { qty: 8000, value: null },
    noCost: 0,
  };
  it('shows quantities only when the server sends no values (no cost.view)', async () => {
    show(<StockReportScreen api={fakeApi({ 'GET /api/reports/stock': view }).api} />);
    const list = await findList({ name: r.stock.list });
    expect(within(list).queryByText(r.stock.value)).toBeNull();
    expect(within(list).getAllByText('8').length).toBeGreaterThan(0);
  });

  it('searches the server once typing stops and keeps the search and "below zero" in the address', async () => {
    window.location.hash = href.stockReport;
    const f = fakeApi({ 'GET /api/reports/stock': view });
    show(<StockReportScreen api={f.api} />);
    await findList({ name: r.stock.list });
    expect(calledWith(f.calls, '/api/reports/stock')).toEqual(['/api/reports/stock?q=']);
    fireEvent.change(screen.getByLabelText(r.stock.search), { target: { value: 'oil 4l ' } });
    await waitFor(() =>
      expect(calledWith(f.calls, '/api/reports/stock')).toContain('/api/reports/stock?q=oil+4l'),
    );
    fireEvent.click(screen.getByRole('checkbox', { name: r.stock.below }));
    await waitFor(() =>
      expect(calledWith(f.calls, '/api/reports/stock')).toContain('/api/reports/stock?q=oil+4l&below=1'),
    );
    expect(Object.fromEntries(queryOf(window.location.hash))).toEqual({ q: 'oil 4l', below: '1' });
    // Typing that stops before the wait sends nothing in between.
    expect(calledWith(f.calls, '/api/reports/stock')).toHaveLength(3);
  });
});

describe('exceptions', () => {
  const view: ExceptionsView = {
    from: '2026-11-10',
    to: '2026-11-10',
    exceptions: [
      {
        id: 'e1',
        kind: 'negative_stock',
        severity: 'high',
        businessDate: '2026-11-10',
        createdAt: '2026-11-10T06:00:00.000Z',
        deviceCode: 'C1',
        userName: null,
        documentType: 'sale',
        documentNumber: 'S-C1-000001',
        details: { item: 'OIL001' },
        status: 'open',
        reviewedByName: null,
        reviewedAt: null,
        reviewNote: null,
      },
    ],
    byKind: [{ kind: 'negative_stock', open: 1, total: 1 }],
  };

  it('a manager marks one reviewed with a note', async () => {
    const f = fakeApi({ 'GET /api/reports/exceptions': view, 'POST /api/reports/exceptions/e1/review': {} });
    show(<ExceptionsScreen api={f.api} permissions={['reports.view', 'exceptions.review']} />);
    expect(await screen.findByText(r.exc.kinds.negative_stock)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: r.exc.review }));
    fireEvent.change(screen.getByLabelText(r.exc.note), { target: { value: 'Counted: 8 on the shelf' } });
    fireEvent.click(screen.getByRole('button', { name: r.exc.save }));
    await waitFor(() =>
      expect(f.calls.find((c) => c.method === 'POST')?.body).toEqual({
        status: 'reviewed',
        note: 'Counted: 8 on the shelf',
      }),
    );
    // The list is read again, open ones only, so the reviewed one leaves it.
    await waitFor(() =>
      expect(calledWith(f.calls, '/api/reports/exceptions')).toEqual([
        '/api/reports/exceptions?from=2026-11-19&to=2026-11-19&status=open',
        '/api/reports/exceptions?from=2026-11-19&to=2026-11-19&status=open',
      ]),
    );
  });

  // W2-26 (D-138): marking one reviewed says so in the frame's green toast (W2-12, owner answer 6).
  it('says it is marked reviewed (W2-26, D-138)', async () => {
    const f = fakeApi({ 'GET /api/reports/exceptions': view, 'POST /api/reports/exceptions/e1/review': {} });
    render(
      <I18nextProvider i18n={i18n}>
        <ExceptionsScreen api={f.api} permissions={['reports.view', 'exceptions.review']} />
        <Toaster />
      </I18nextProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: r.exc.review }));
    fireEvent.click(screen.getByRole('button', { name: r.exc.save }));
    const el = await screen.findByText('S-C1-000001: marked reviewed.');
    expect(el.closest('[data-toaster] [role="status"]')).not.toBeNull();
    notify.clear();
  });

  it('shows the reviewed and dismissed ones too when asked, and keeps that in the address', async () => {
    window.location.hash = href.exceptions;
    const f = fakeApi({ 'GET /api/reports/exceptions': view });
    show(<ExceptionsScreen api={f.api} permissions={['reports.view']} />);
    expect(await screen.findByText(r.exc.kinds.negative_stock)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: r.exc.showReviewed }));
    expect(Object.fromEntries(queryOf(window.location.hash))).toEqual({ preset: 'today', status: 'all' });
    await waitFor(() =>
      expect(calledWith(f.calls, '/api/reports/exceptions')).toContain(
        '/api/reports/exceptions?from=2026-11-19&to=2026-11-19',
      ),
    );
  });

  it('offers no review without exceptions.review', async () => {
    show(
      <ExceptionsScreen
        api={fakeApi({ 'GET /api/reports/exceptions': view }).api}
        permissions={['reports.view']}
      />,
    );
    expect(await screen.findByText(r.exc.kinds.negative_stock)).toBeTruthy();
    expect(screen.queryByRole('button', { name: r.exc.review })).toBeNull();
  });
});

describe('Trace a bill', () => {
  it("lists the bill's steps in words", async () => {
    const trace: BillTraceView = {
      money: MONEY,
      bill: {
        id: 'b1',
        number: 'S-C1-000001',
        kind: 'sale',
        status: 'finalized',
        businessDate: '2026-11-10',
        total: 240000,
        deviceCode: 'C1',
        salespersonName: 'Sara',
        handoverStatus: 'received',
      },
      steps: [
        {
          at: '2026-11-10T06:00:00.000Z',
          step: 'created',
          source: 'counter',
          detail: { device: 'C1', salesman: 'Sara', total: 240000 },
        },
        { at: '2026-11-10T06:00:05.000Z', step: 'posted', source: 'books', detail: { journal: 'J000001' } },
      ],
    };
    show(
      <TraceScreen api={fakeApi({ 'GET /api/support/bills/S-C1-000001': trace }).api} number="S-C1-000001" />,
    );
    expect(await screen.findByText('Posted to the books: J000001')).toBeTruthy();
    expect(plain(screen.getByText(/^Made on C1 by Sara/).textContent ?? '')).toMatch(/Rs 2,400/);
  });

  it('says when no such bill is here', async () => {
    show(<TraceScreen api={fakeApi({}).api} number="S-X" />);
    expect(await screen.findByText('No bill S-X in this shop.')).toBeTruthy();
  });
});

// W2-04 answer 8: the W1 reports on the frame keep a preset in the address and remember it, but never two dates, so
// they open on the shop's business date again (D-117).
describe('the dates of a W1 report on the frame', () => {
  it('remember a preset, worked out on the business date, and forget two dates', async () => {
    window.location.hash = href.salesRegister;
    const f = fakeApi({});
    show(<SalesRegisterScreen api={f.api} />);
    await waitFor(() =>
      expect(calledWith(f.calls, '/api/reports/sales-register')).toEqual([
        '/api/reports/sales-register?from=2026-11-19&to=2026-11-19',
      ]),
    );
    await chooseValue(r.frame.period, 'weekToToday');
    expect(Object.fromEntries(queryOf(window.location.hash))).toEqual({ preset: 'weekToToday' });
    await waitFor(() =>
      expect(calledWith(f.calls, '/api/reports/sales-register')).toContain(
        '/api/reports/sales-register?from=2026-11-12&to=2026-11-19',
      ),
    );
    cleanup();

    window.location.hash = href.salesRegister;
    const again = fakeApi({});
    show(<SalesRegisterScreen api={again.api} />);
    await waitFor(() =>
      expect(calledWith(again.calls, '/api/reports/sales-register')).toEqual([
        '/api/reports/sales-register?from=2026-11-12&to=2026-11-19',
      ]),
    );
    await chooseDates({ from: '01/11/2026' });
    expect(Object.fromEntries(queryOf(window.location.hash))).toEqual({
      from: '2026-11-01',
      to: '2026-11-19',
    });
    cleanup();

    // Two dates stay in the address (a shared link), but the report opens on the business date again.
    window.location.hash = href.salesRegister;
    const third = fakeApi({});
    show(<SalesRegisterScreen api={third.api} />);
    await waitFor(() =>
      expect(calledWith(third.calls, '/api/reports/sales-register')).toEqual([
        '/api/reports/sales-register?from=2026-11-19&to=2026-11-19',
      ]),
    );
  });
});

// W2-05: the dates a report starts on come from the shop's business date (the API), not this browser's calendar.
// The browser's clock is set days away from the shop's day (19 November), so the test holds anywhere.
describe("the shop's business date (W2-05)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-21T12:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('a register opens on it, and the ageing is as on it', async () => {
    const register = fakeApi({});
    show(<SalesRegisterScreen api={register.api} />);
    await waitFor(() =>
      expect(register.calls.map((c) => c.path)).toContain(
        '/api/reports/sales-register?from=2026-11-19&to=2026-11-19',
      ),
    );
    cleanup();
    const ageing = fakeApi({});
    show(<AgeingScreen api={ageing.api} />);
    await waitFor(() =>
      expect(ageing.calls.map((c) => c.path)).toContain('/api/reports/ageing?side=customers&asOf=2026-11-19'),
    );
  });
});
