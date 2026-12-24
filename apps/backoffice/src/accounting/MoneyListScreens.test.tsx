import type {
  AccountingDocumentView,
  AccountingLookups,
  MoneyListRow,
  MoneyListView,
  PurchasingLookups,
} from '@erp/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { PrintProvider } from '../reports/frame/ReportFrame';
import { mayOpen } from '../layout/menu';
import { href, parseHash, queryOf } from '../router';
import { notify, Toaster } from '../ui';
import { chooseValue } from '../ui/testing/choose';
import { DocumentScreen } from './MoneyScreen';
import { MoneyListScreen } from './MoneyListScreens';

// The money documents' own pages (W2-21, D-129): customer payments, supplier payments, expenses, transfers and
// journal vouchers, each on the report frame with the cash desk's records of its kind, read only and marked; each
// page's New button at the top right; a desk record's details with no Reverse.

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const plain = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');
const l = en.accounting.lists;
const CAN = {
  receipt: true,
  expense: true,
  transfer: true,
  journal: true,
  close: true,
  reopen: false,
  chart: true,
  financial: true,
};
const LOOKUPS: AccountingLookups = {
  live: true,
  today: '2026-11-29',
  lockDate: null,
  fiscalYearStartMonth: 1,
  money: MONEY,
  banks: [{ id: 'hbl', code: 'hbl', name: 'Bank: HBL', kind: 'bank', accountId: 'a1160' }],
  categories: [
    { id: 'petrol', code: 'PETROL', name: 'Petrol Mazda Scrum', accountId: 'a6311', active: true },
    { id: 'tea', code: 'TEA', name: 'Tea', accountId: 'a6312', active: true },
  ],
  accounts: [],
  can: CAN,
};
const PURCHASING: PurchasingLookups = {
  live: true,
  locations: [],
  bankAccounts: [{ id: 'hbl', name: 'Bank: HBL' }],
  money: MONEY,
  can: { receive: false, payByBank: true },
  lockDate: null,
  today: '2026-11-29',
} as unknown as PurchasingLookups;

const row = (over: Partial<MoneyListRow>): MoneyListRow => ({
  kind: 'expense',
  id: 'e1',
  number: 'EX000001',
  date: '2026-11-29',
  status: 'posted',
  amount: 1800000,
  party: null,
  partyId: null,
  category: 'Tea',
  from: 'Cash in safe',
  to: null,
  reference: null,
  note: 'office tea',
  source: 'office',
  by: 'Alia',
  branch: null,
  desk: null,
  reversedBy: null,
  reverses: null,
  ...over,
});

const EXPENSES: MoneyListView = {
  money: MONEY,
  from: '2026-11-01',
  to: '2026-11-30',
  rows: [
    row({}),
    row({
      kind: 'cash_movement',
      id: 'm1',
      number: 'D01-M000001',
      amount: 300000,
      category: 'Petrol Mazda Scrum',
      from: 'Cash drawer',
      note: 'petrol for the Mazda',
      source: 'desk',
      by: 'Nadia',
      branch: 'Main',
      desk: 'D01',
    }),
    row({
      kind: 'cash_movement',
      id: 'm2',
      number: 'D01-M000002',
      amount: 120000,
      category: null,
      from: 'Cash drawer',
      note: null,
      source: 'desk',
      by: 'Nadia',
      branch: 'Main',
      desk: 'D01',
      status: 'not_posted',
    }),
    row({ id: 'e2', number: 'EX000002', amount: 90000, reversedBy: { id: 'j2', number: 'JV000002' } }),
  ],
  truncated: false,
  total: { count: 3, amount: 2220000 },
};

const listOf = (rows: MoneyListRow[]): MoneyListView => ({
  ...EXPENSES,
  rows,
  total: { count: rows.length, amount: 0 },
});

function fakeApi(
  answers: Record<string, { status: number; body: unknown }[]> = {},
  lists: Record<string, MoneyListView> = {},
) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path.split('?')[0]}`;
    const queue = answers[key];
    if (queue?.length) return Promise.resolve(queue.length > 1 ? queue.shift()! : queue[0]!);
    if (key === 'GET /api/accounting/lookups') return Promise.resolve({ status: 200, body: LOOKUPS });
    if (key === 'GET /api/purchasing/lookups') return Promise.resolve({ status: 200, body: PURCHASING });
    if (key === 'GET /api/accounting/documents') {
      const type = new URLSearchParams(path.split('?')[1] ?? '').get('type') ?? '';
      return Promise.resolve({ status: 200, body: lists[type] ?? listOf([]) });
    }
    return Promise.resolve({ status: 200, body: {} });
  };
  return { api, calls };
}

const show = (ui: ReactElement) =>
  render(
    <I18nextProvider i18n={i18n}>
      <PrintProvider value={{ shopName: 'Delux City Auto Corner', userName: 'Alia' }}>
        {ui}
        <Toaster />
      </PrintProvider>
    </I18nextProvider>,
  );
const headers = (table: HTMLElement) =>
  within(table)
    .getAllByRole('columnheader')
    .map((h) => h.textContent);
const untranslated = () =>
  document.body.textContent?.match(/\b(accounting|nav|reports)\.[a-zA-Z][\w.-]*/g) ?? [];
const listCalls = (calls: { path: string }[]) =>
  calls.map((c) => c.path).filter((p) => p.startsWith('/api/accounting/documents?'));

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  notify.clear();
});

describe('the money pages’ addresses', () => {
  it('each page has its own; the old Money address opens Customer payments', () => {
    expect(parseHash(href.customerPayments)).toEqual({ screen: 'customerPayments' });
    expect(parseHash(href.supplierPayments)).toEqual({ screen: 'supplierPayments' });
    expect(parseHash(href.expenses)).toEqual({ screen: 'expenses' });
    expect(parseHash(href.fundTransfers)).toEqual({ screen: 'fundTransfers' });
    expect(parseHash(href.vouchers)).toEqual({ screen: 'vouchers' });
    expect(parseHash('#/accounting/money')).toEqual({ screen: 'customerPayments' });
    expect(parseHash(href.voucher('new'))).toEqual({ screen: 'voucher', id: 'new' });
  });

  it("a document's details know their list, a desk record's from its address", () => {
    expect(parseHash(href.accountingDocument('expense', 'e1'))).toEqual({
      screen: 'accountingDocument',
      type: 'expense',
      id: 'e1',
      list: 'expense',
    });
    expect(parseHash(href.accountingDocument('payment', 'p1'))).toMatchObject({ list: 'customer_receipt' });
    expect(parseHash(href.accountingDocument('cash_movement', 'm1', 'fund_transfer'))).toEqual({
      screen: 'accountingDocument',
      type: 'cash_movement',
      id: 'm1',
      list: 'fund_transfer',
    });
  });
});

describe('Expenses', () => {
  it('opens on this month with its columns; desk rows are marked and open their details', async () => {
    window.location.hash = href.expenses;
    const { api, calls } = fakeApi({}, { expense: EXPENSES });
    show(<MoneyListScreen api={api} list="expense" />);
    const table = await screen.findByRole('table', { name: en.nav.expenses });
    expect(listCalls(calls)).toContain('/api/accounting/documents?type=expense&preset=thisMonth');
    expect(headers(table)).toEqual([
      l.col.number,
      l.col.date,
      l.col.category,
      l.col.paidFrom,
      l.col.note,
      l.col.amount,
      l.col.source,
      l.col.status,
    ]);
    const desk = within(table).getByText('D01-M000001').closest('tr')!;
    expect(plain(desk.textContent)).toContain(
      i18n.t('accounting.lists.fromDesk', { branch: 'Main', desk: 'D01', by: 'Nadia' }),
    );
    expect(plain(desk.textContent)).toContain('Cash drawer');
    expect(within(table).getByRole('link', { name: 'D01-M000001' }).getAttribute('href')).toBe(
      href.accountingDocument('cash_movement', 'm1', 'expense'),
    );
    const office = within(table).getByText('EX000001').closest('tr')!;
    expect(plain(office.textContent)).toContain(i18n.t('accounting.lists.fromOffice', { by: 'Alia' }));
    expect(within(table).getByRole('link', { name: 'EX000001' }).getAttribute('href')).toBe(
      href.accountingDocument('expense', 'e1'),
    );
    expect(plain(within(table).getByText('D01-M000002').closest('tr')!.textContent)).toContain(
      en.accounting.status.not_posted,
    );
    expect(plain(within(table).getByText('EX000002').closest('tr')!.textContent)).toContain(
      i18n.t('accounting.status.reversed', { number: 'JV000002' }),
    );
    expect(plain(screen.getByLabelText(en.reports.frame.figures).textContent)).toContain('22,200');
    expect(untranslated()).toEqual([]);
  });

  it('From: the back office or the cash desk, and the category, in the address and the request', async () => {
    window.location.hash = href.expenses;
    const { api, calls } = fakeApi({}, { expense: EXPENSES });
    show(<MoneyListScreen api={api} list="expense" />);
    await screen.findByRole('table', { name: en.nav.expenses });
    await chooseValue(l.source.label, 'desk');
    await chooseValue(l.category, 'petrol');
    expect(Object.fromEntries(queryOf(window.location.hash))).toEqual({
      preset: 'thisMonth',
      source: 'desk',
      categoryId: 'petrol',
    });
    await waitFor(() =>
      expect(listCalls(calls).at(-1)).toBe(
        '/api/accounting/documents?type=expense&preset=thisMonth&source=desk&categoryId=petrol',
      ),
    );
  });

  it('New expense sits at the top and posts from its dialog; the list reloads', async () => {
    window.location.hash = href.expenses;
    const { api, calls } = fakeApi(
      { 'POST /api/accounting/expenses': [{ status: 201, body: { id: 'e9', number: 'EX000009' } }] },
      { expense: EXPENSES },
    );
    show(<MoneyListScreen api={api} list="expense" />);
    await screen.findByRole('table', { name: en.nav.expenses });
    expect(screen.queryByRole('button', { name: l.new.customer_receipt })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: l.new.expense }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(en.accounting.fields.amount), {
      target: { value: '500' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: en.accounting.new.save }));
    expect(await screen.findByText(i18n.t('accounting.money.saved', { number: 'EX000009' }))).toBeTruthy();
    await waitFor(() => expect(listCalls(calls).length).toBeGreaterThan(1));
  });

  it('shows no New button to someone who may not record one', async () => {
    window.location.hash = href.expenses;
    const { api } = fakeApi(
      {
        'GET /api/accounting/lookups': [
          { status: 200, body: { ...LOOKUPS, can: { ...CAN, expense: false } } },
        ],
      },
      { expense: EXPENSES },
    );
    show(<MoneyListScreen api={api} list="expense" />);
    await screen.findByRole('table', { name: en.nav.expenses });
    expect(screen.queryByRole('button', { name: l.new.expense })).toBeNull();
  });
});

// W2-58 (the owner): the name opens the customer or the supplier, for whoever may open that page.
describe('the names on the payment lists', () => {
  const party = (over: Partial<MoneyListRow>) =>
    row({ category: null, from: null, party: 'Khan Motors', partyId: 'c1', ...over });
  const desk = { source: 'desk', by: 'Nadia', branch: 'Main', desk: 'D01' } as const;

  it("open the customer's page, for the back office's payments and the desk's", async () => {
    const rows = [
      party({ kind: 'customer_receipt', id: 'r1', number: 'CR000001', to: 'Cash in safe' }),
      party({ kind: 'payment', id: 'p1', number: 'D01-R000001', to: 'Cash', ...desk }),
    ];
    const { api } = fakeApi({}, { customer_receipt: listOf(rows) });
    show(<MoneyListScreen api={api} list="customer_receipt" parties />);
    const table = await screen.findByRole('table', { name: en.nav.customerPayments });
    const links = within(table).getAllByRole('link', { name: 'Khan Motors' });
    expect(links.map((a) => a.getAttribute('href'))).toEqual([href.customer('c1'), href.customer('c1')]);
  });

  it("open the supplier's page", async () => {
    const rows = [
      party({
        kind: 'supplier_payment',
        number: 'SP000003',
        party: 'Oil Co',
        partyId: 's1',
        from: 'Cash in safe',
      }),
    ];
    const { api } = fakeApi({}, { supplier_payment: listOf(rows) });
    show(<MoneyListScreen api={api} list="supplier_payment" parties />);
    const table = await screen.findByRole('table', { name: en.nav.supplierPayments });
    expect(within(table).getByRole('link', { name: 'Oil Co' }).getAttribute('href')).toBe(
      href.supplier('s1'),
    );
  });

  it('stay plain text for someone who may not open the page, and for a desk record with no party', async () => {
    const rows = [
      party({ kind: 'customer_receipt', id: 'r1', number: 'CR000001', to: 'Bank: HBL' }),
      party({ kind: 'payment', id: 'p2', number: 'D01-R000002', party: null, partyId: null, ...desk }),
    ];
    const { api } = fakeApi({}, { customer_receipt: listOf(rows) });
    show(<MoneyListScreen api={api} list="customer_receipt" />);
    const table = await screen.findByRole('table', { name: en.nav.customerPayments });
    expect(within(table).getByText('Khan Motors')).toBeTruthy();
    expect(within(table).queryByRole('link', { name: 'Khan Motors' })).toBeNull();
    // The menu's own rule decides.
    expect(mayOpen('customer', ['acc.receipt.create'])).toBe(false);
    expect(mayOpen('customer', ['acc.receipt.create', 'cust.edit'])).toBe(true);
    expect(mayOpen('supplier', ['reports.financial'])).toBe(false);
    expect(mayOpen('supplier', ['acc.payment.create'])).toBe(true);
  });
});

describe('the other pages', () => {
  it('Customer payments: the customer and what it was received by; New customer payment', async () => {
    window.location.hash = href.customerPayments;
    const rows = [
      row({
        kind: 'customer_receipt',
        id: 'r1',
        number: 'CR000001',
        party: 'Khan Motors',
        category: null,
        from: null,
        to: 'Bank: HBL',
        reference: 'HBL 77',
      }),
      row({
        kind: 'payment',
        id: 'p1',
        number: 'D01-R000001',
        party: 'Khan Motors',
        category: null,
        from: null,
        to: 'Cash',
        source: 'desk',
        by: 'Nadia',
        branch: 'Main',
        desk: 'D01',
      }),
    ];
    const { api } = fakeApi({}, { customer_receipt: listOf(rows) });
    show(<MoneyListScreen api={api} list="customer_receipt" />);
    const table = await screen.findByRole('table', { name: en.nav.customerPayments });
    expect(headers(table)).toEqual([
      l.col.number,
      l.col.date,
      l.col.customer,
      l.col.receivedBy,
      l.col.reference,
      l.col.amount,
      l.col.source,
      l.col.status,
    ]);
    expect(within(table).getByRole('link', { name: 'D01-R000001' }).getAttribute('href')).toBe(
      href.accountingDocument('payment', 'p1'),
    );
    fireEvent.click(screen.getByRole('button', { name: l.new.customer_receipt }));
    // The window is named as its button: the money may go into the safe or a wallet (W2-58).
    expect(await screen.findByRole('dialog', { name: l.new.customer_receipt })).toBeTruthy();
  });

  it('Supplier payments: New supplier payment asks for the supplier first, then pays by bank', async () => {
    window.location.hash = href.supplierPayments;
    const { api, calls } = fakeApi(
      {
        'GET /api/accounting/parties': [
          {
            status: 200,
            body: [
              {
                id: 's1',
                code: 'S0001',
                name: 'Oil Co',
                customer: false,
                supplier: true,
                customerBalance: 0,
                supplierBalance: 500000,
              },
            ],
          },
        ],
        'POST /api/purchasing/payments': [{ status: 201, body: { id: 'sp1', number: 'SP000001' } }],
      },
      {
        supplier_payment: listOf([
          row({
            kind: 'cash_movement',
            id: 'm3',
            number: 'D01-M000003',
            party: 'Oil Co',
            category: null,
            from: 'Cash drawer',
            source: 'desk',
            by: 'Nadia',
            branch: 'Main',
            desk: 'D01',
          }),
        ]),
      },
    );
    show(<MoneyListScreen api={api} list="supplier_payment" />);
    const table = await screen.findByRole('table', { name: en.nav.supplierPayments });
    expect(headers(table)).toEqual([
      l.col.number,
      l.col.date,
      l.col.supplier,
      l.col.paidFrom,
      l.col.reference,
      l.col.amount,
      l.col.source,
      l.col.status,
    ]);
    expect(within(table).getByRole('link', { name: 'D01-M000003' }).getAttribute('href')).toBe(
      href.accountingDocument('cash_movement', 'm3', 'supplier_payment'),
    );
    fireEvent.click(await screen.findByRole('button', { name: l.new.supplier_payment }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(en.purchasing.pay.amount), { target: { value: '1,000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: en.purchasing.pay.confirm }));
    // No supplier yet: asked for at its field, nothing sent.
    expect(await within(dialog).findByText(en.accounting.lists.supplierRequired)).toBeTruthy();
    expect(calls.some((c) => c.path === '/api/purchasing/payments')).toBe(false);
    fireEvent.change(within(dialog).getByRole('combobox', { name: en.accounting.lists.col.supplier }), {
      target: { value: 'oil' },
    });
    fireEvent.click(await within(dialog).findByRole('option', { name: /Oil Co/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: en.purchasing.pay.confirm }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/api/purchasing/payments')?.body).toEqual({
        supplierId: 's1',
        paidFrom: 'hbl',
        amount: 100000,
        paidOn: '2026-11-29',
        reference: '',
        allowSafeBelowZero: false,
      }),
    );
  });

  it('Transfers: from → to, with the desk’s deposits and safe moves', async () => {
    window.location.hash = href.fundTransfers;
    const rows = [
      row({
        kind: 'cash_movement',
        id: 'm4',
        number: 'D01-M000004',
        category: null,
        from: 'Cash drawer',
        to: 'Bank: HBL',
        source: 'desk',
        by: 'Nadia',
        branch: 'Main',
        desk: 'D01',
      }),
    ];
    const { api } = fakeApi({}, { fund_transfer: listOf(rows) });
    show(<MoneyListScreen api={api} list="fund_transfer" />);
    const table = await screen.findByRole('table', { name: en.nav.fundTransfers });
    expect(headers(table)).toEqual([
      l.col.number,
      l.col.date,
      l.col.route,
      l.col.reference,
      l.col.amount,
      l.col.source,
      l.col.status,
    ]);
    expect(plain(within(table).getByText('D01-M000004').closest('tr')!.textContent)).toContain(
      'Cash drawer → Bank: HBL',
    );
    expect(screen.getByRole('button', { name: l.new.fund_transfer })).toBeTruthy();
  });

  it('Journal vouchers: no From; a draft opens its editor; New journal voucher opens a new one', async () => {
    window.location.hash = href.vouchers;
    const rows = [
      row({
        kind: 'journal_voucher',
        id: 'j1',
        number: null,
        status: 'draft',
        category: null,
        from: null,
        note: 'Half done',
      }),
      row({
        kind: 'journal_voucher',
        id: 'j2',
        number: 'JV000002',
        category: null,
        from: null,
        note: null,
        reverses: { type: 'expense', id: 'e2', number: 'EX000002' },
      }),
    ];
    const { api } = fakeApi({}, { journal_voucher: listOf(rows) });
    show(<MoneyListScreen api={api} list="journal_voucher" />);
    const table = await screen.findByRole('table', { name: en.nav.vouchers });
    expect(headers(table)).toEqual([
      l.col.number,
      l.col.date,
      l.col.narration,
      l.col.amount,
      l.col.reverses,
      l.col.status,
    ]);
    expect(screen.queryByRole('combobox', { name: l.source.label })).toBeNull();
    expect(within(table).getByRole('link', { name: en.accounting.voucher.draft }).getAttribute('href')).toBe(
      href.voucher('j1'),
    );
    expect(within(table).getByRole('link', { name: 'EX000002' }).getAttribute('href')).toBe(
      href.accountingDocument('expense', 'e2'),
    );
    fireEvent.click(screen.getByRole('button', { name: l.new.journal_voucher }));
    expect(window.location.hash).toBe(href.voucher('new'));
  });
});

describe("a desk record's details", () => {
  const view = (over: Partial<AccountingDocumentView> = {}): AccountingDocumentView => ({
    type: 'cash_movement',
    list: 'expense',
    id: 'm1',
    number: 'D01-M000001',
    date: '2026-11-29',
    status: 'posted',
    amount: 300000,
    description: 'Petrol Mazda Scrum',
    reference: null,
    reversedBy: null,
    reverses: null,
    note: 'petrol for the Mazda',
    createdBy: 'Nadia',
    createdAt: '2026-11-29T06:00:00.000Z',
    journal: {
      number: 'J000010',
      entryDate: '2026-11-29',
      lines: [
        {
          accountId: 'a6311',
          accountCode: '6311',
          accountName: 'Petrol Mazda Scrum',
          partyName: null,
          debit: 300000,
          credit: 0,
        },
        {
          accountId: 'a1110',
          accountCode: '1110',
          accountName: 'Cash drawer',
          partyName: null,
          debit: 0,
          credit: 300000,
        },
      ],
    },
    canReverse: false,
    from: 'Cash drawer',
    to: null,
    source: 'desk',
    desk: {
      branch: 'Main',
      desk: 'D01',
      cashier: 'Nadia',
      at: '2026-11-29T06:00:00.000Z',
      kind: 'expense',
      from: 'Cash drawer',
      to: null,
    },
    exception: null,
    ...over,
  });

  it('shows who, where and its journal, with no Reverse, and goes back to its list', async () => {
    const { api } = fakeApi({
      'GET /api/accounting/documents/cash_movement/m1': [{ status: 200, body: view() }],
    });
    show(<DocumentScreen api={api} type="cash_movement" id="m1" />);
    expect(await screen.findByText('Journal J000010')).toBeTruthy();
    const page = plain(document.body.textContent);
    expect(page).toContain(i18n.t('accounting.lists.fromDesk', { branch: 'Main', desk: 'D01', by: 'Nadia' }));
    expect(page).toContain('Cash drawer');
    expect(screen.queryByRole('button', { name: en.accounting.document.reverse })).toBeNull();
    expect(screen.getByRole('link', { name: en.nav.expenses }).getAttribute('href')).toBe(href.expenses);
    expect(untranslated()).toEqual([]);
  });

  it('one not posted says why and links to the exceptions', async () => {
    const { api } = fakeApi({
      'GET /api/accounting/documents/cash_movement/m2': [
        {
          status: 200,
          body: view({
            id: 'm2',
            status: 'not_posted',
            journal: { number: null, entryDate: null, lines: [] },
            exception: { kind: 'posting_failed', code: 'unknown_category' },
          }),
        },
      ],
    });
    show(<DocumentScreen api={api} type="cash_movement" id="m2" />);
    expect(await screen.findByText(en.accounting.status.not_posted)).toBeTruthy();
    expect(plain(document.body.textContent)).toContain(en.reports.exc.kinds.posting_failed);
    expect(screen.getByRole('link', { name: en.accounting.lists.seeExceptions }).getAttribute('href')).toBe(
      href.exceptions,
    );
  });

  // W2-58: "Bank receipt", with the place only in the journal.
  it.each([
    ['customer_receipt', 'CR000002', 'Customer receipt CR000002', 'Received into', null, 'Wallet: JazzCash'],
    ['supplier_payment', 'SP000003', 'Supplier payment SP000003', 'Paid from', 'Cash in safe', null],
  ] as const)('a %s says where the money went', async (type, number, title, label, from, to) => {
    const { api } = fakeApi({
      [`GET /api/accounting/documents/${type}/x1`]: [
        {
          status: 200,
          body: view({ type, list: type, id: 'x1', number, from, to, source: 'office', desk: null }),
        },
      ],
    });
    show(<DocumentScreen api={api} type={type} id="x1" />);
    expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByText(label).parentElement!.textContent).toBe(`${label}${from ?? to}`);
    expect(untranslated()).toEqual([]);
  });

  it("a voucher's page goes back to Journal vouchers", async () => {
    const { api } = fakeApi({
      'GET /api/accounting/documents/journal_voucher/j2': [
        {
          status: 200,
          body: view({
            type: 'journal_voucher',
            list: 'journal_voucher',
            id: 'j2',
            number: 'JV000002',
            source: 'office',
            desk: null,
          }),
        },
      ],
    });
    show(<DocumentScreen api={api} type="journal_voucher" id="j2" />);
    await screen.findByText('Journal J000010');
    expect(screen.getByRole('link', { name: en.nav.vouchers }).getAttribute('href')).toBe(href.vouchers);
  });
});
