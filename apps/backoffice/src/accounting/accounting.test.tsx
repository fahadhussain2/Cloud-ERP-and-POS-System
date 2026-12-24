import type {
  AccountingDocumentView,
  AccountingLookups,
  LockChecklist,
  MoneyListView,
  PeriodsView,
  VoucherView,
} from '@erp/contracts';
import { formatMoney } from '@erp/ui';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { PrintProvider } from '../reports/frame/ReportFrame';
import { href, parseHash } from '../router';
import { MoneyListScreen } from './MoneyListScreens';
import { DocumentScreen } from './MoneyScreen';
import { PeriodsScreen } from './PeriodsScreen';
import { VoucherScreen } from './VoucherScreen';
import { notify, Toaster } from '../ui';
import { chooseOption } from '../ui/testing/choose';

// The accounting screens (W1-19, D-108) over a fake API: a bank receipt posted from its dialog, the duplicate warning
// and Save anyway; a voucher that can't post until it balances, with the customer asked for on an AR line; a reversal;
// locking the next month after its checklist, and reopening for the owner only.

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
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
const lookups = (over: Partial<AccountingLookups> = {}): AccountingLookups => ({
  live: true,
  today: '2026-11-08',
  lockDate: '2026-09-30',
  fiscalYearStartMonth: 1,
  money: MONEY,
  banks: [
    { id: 'hbl', code: 'hbl', name: 'Bank: HBL', kind: 'bank', accountId: 'a1160' },
    { id: 'soneri', code: 'soneri', name: 'Bank: Soneri', kind: 'bank', accountId: 'a1150' },
  ],
  categories: [{ id: 'util', code: 'UTILITIES', name: 'Utilities', accountId: 'a6210', active: true }],
  accounts: [
    {
      id: 'a1130',
      code: '1130',
      name: 'Cash in safe',
      type: 'asset',
      parentId: null,
      postable: true,
      active: true,
      role: 'CASH_SAFE',
    },
    {
      id: 'a1200',
      code: '1200',
      name: 'Accounts receivable',
      type: 'asset',
      parentId: null,
      postable: true,
      active: true,
      role: 'AR_CONTROL',
    },
    {
      id: 'a1300',
      code: '1300',
      name: 'Inventory',
      type: 'asset',
      parentId: null,
      postable: true,
      active: true,
      role: 'INVENTORY',
    },
    {
      id: 'a6300',
      code: '6300',
      name: 'General expenses',
      type: 'expense',
      parentId: null,
      postable: true,
      active: true,
      role: null,
    },
  ],
  can: CAN,
  ...over,
});

const ROW = {
  type: 'expense' as const,
  list: 'expense' as const,
  id: 'e1',
  number: 'EX000001',
  date: '2026-11-08',
  status: 'posted' as const,
  amount: 1850000,
  description: 'Utilities · Bank: Soneri',
  reference: null,
  reversedBy: null,
  reverses: null,
};

/** Each money list (W2-21) with one expense in it. */
const LIST: MoneyListView = {
  money: MONEY,
  from: '2026-11-01',
  to: '2026-11-30',
  rows: [
    {
      kind: 'expense',
      id: 'e1',
      number: 'EX000001',
      date: '2026-11-08',
      status: 'posted',
      amount: 1850000,
      party: null,
      partyId: null,
      category: 'Utilities',
      from: 'Bank: Soneri',
      to: null,
      reference: null,
      note: null,
      source: 'office',
      by: 'Alia',
      branch: null,
      desk: null,
      reversedBy: null,
      reverses: null,
    },
  ],
  truncated: false,
  total: { count: 1, amount: 1850000 },
};

function fakeApi(l: AccountingLookups, answers: Record<string, { status: number; body: unknown }[]> = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path.split('?')[0]}`;
    const queue = answers[key];
    if (queue?.length) return Promise.resolve(queue.length > 1 ? queue.shift()! : queue[0]!);
    if (key === 'GET /api/accounting/lookups') return Promise.resolve({ status: 200, body: l });
    if (key === 'GET /api/accounting/documents') return Promise.resolve({ status: 200, body: LIST });
    return Promise.resolve({ status: 200, body: {} });
  };
  return { api, calls };
}

// With the frame's toasts (W2-12, owner answer 6), which start empty for each test.
const show = (ui: ReactElement) =>
  render(
    <I18nextProvider i18n={i18n}>
      <PrintProvider value={{ shopName: 'Delux City Auto Corner', userName: 'Alia' }}>
        {ui}
        <Toaster />
      </PrintProvider>
    </I18nextProvider>,
  );
afterEach(() => {
  cleanup();
  notify.clear();
});
const a = en.accounting;

describe('the accounting addresses', () => {
  it('open the accounting screens', () => {
    expect(parseHash(href.expenses)).toEqual({ screen: 'expenses' });
    expect(parseHash(href.accountingDocument('expense', 'e1'))).toEqual({
      screen: 'accountingDocument',
      type: 'expense',
      id: 'e1',
      list: 'expense',
    });
    expect(parseHash(href.voucher('new'))).toEqual({ screen: 'voucher', id: 'new' });
    expect(parseHash(href.periods)).toEqual({ screen: 'periods' });
    expect(parseHash(href.accounts)).toEqual({ screen: 'accounts' });
    expect(parseHash(href.ledger('a1'))).toEqual({ screen: 'ledger', id: 'a1' });
    expect(parseHash(href.expenseCategories)).toEqual({ screen: 'expenseCategories' });
  });
});

// The money documents' forms, now opened from their own pages (W2-21, D-129).
describe('the money forms', () => {
  it('posts a customer payment by bank; a duplicate is saved only on Save anyway', async () => {
    const { api, calls } = fakeApi(lookups(), {
      'GET /api/accounting/parties': [
        {
          status: 200,
          body: [
            {
              id: 'c1',
              code: 'KHAN',
              name: 'Khan Motors',
              customer: true,
              supplier: false,
              customerBalance: 0,
              supplierBalance: 0,
            },
          ],
        },
      ],
      'POST /api/accounting/receipts': [
        { status: 409, body: { error: 'possible_duplicate', warnings: ['possible_duplicate'] } },
        { status: 201, body: { id: 'r2', number: 'CR000002' } },
      ],
    });
    show(<MoneyListScreen api={api} list="customer_receipt" />);
    expect(await screen.findByText('EX000001')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: a.lists.new.customer_receipt }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('combobox', { name: a.fields.customer }), {
      target: { value: 'khan' },
    });
    fireEvent.click(await within(dialog).findByRole('option', { name: /Khan Motors/ }));
    fireEvent.change(within(dialog).getByLabelText(a.fields.amount), { target: { value: '25,000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: a.new.save }));
    // Not a field's problem: a toast, and the dialog stays with Save anyway (owner answer 6).
    expect(await screen.findByText(a.problems.possible_duplicate)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: a.new.saveAnyway }));
    expect(await screen.findByText('CR000002 is posted.')).toBeTruthy();
    const posts = calls.filter((c) => c.path === '/api/accounting/receipts');
    expect(posts.map((p) => (p.body as { allowDuplicate: boolean }).allowDuplicate)).toEqual([false, true]);
    expect(posts[0]!.body).toMatchObject({
      customerId: 'c1',
      receivedInto: 'hbl',
      amount: 2500000,
      receivedOn: '2026-11-08',
    });
  });

  // W2-51 (D-160): cash taken at the office goes into the safe.
  it('takes a customer receipt into the safe', async () => {
    const { api, calls } = fakeApi(lookups(), {
      'GET /api/accounting/parties': [
        {
          status: 200,
          body: [
            {
              id: 'c1',
              code: 'KHAN',
              name: 'Khan Motors',
              customer: true,
              supplier: false,
              customerBalance: 0,
              supplierBalance: 0,
            },
          ],
        },
      ],
      'POST /api/accounting/receipts': [{ status: 201, body: { id: 'r3', number: 'CR000003' } }],
    });
    show(<MoneyListScreen api={api} list="customer_receipt" />);
    fireEvent.click(await screen.findByRole('button', { name: a.lists.new.customer_receipt }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('combobox', { name: a.fields.customer }), {
      target: { value: 'khan' },
    });
    fireEvent.click(await within(dialog).findByRole('option', { name: /Khan Motors/ }));
    await chooseOption(a.fields.intoBank, 'Cash in safe', dialog);
    fireEvent.change(within(dialog).getByLabelText(a.fields.amount), { target: { value: '1,000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: a.new.save }));
    expect(await screen.findByText('CR000003 is posted.')).toBeTruthy();
    expect(calls.find((c) => c.path === '/api/accounting/receipts')!.body).toMatchObject({
      receivedInto: 'safe',
      amount: 100000,
    });
  });

  it('asks once before an expense takes the safe below zero, then Save anyway sends it (D-160)', async () => {
    const { api, calls } = fakeApi(lookups(), {
      'POST /api/accounting/expenses': [
        { status: 409, body: { error: 'safe_below_zero', balance: 20000 } },
        { status: 201, body: { id: 'e9', number: 'EX000009' } },
      ],
    });
    show(<MoneyListScreen api={api} list="expense" />);
    fireEvent.click(await screen.findByRole('button', { name: a.lists.new.expense }));
    const dialog = await screen.findByRole('dialog');
    await chooseOption(a.fields.paidFrom, 'Cash in safe', dialog);
    fireEvent.change(within(dialog).getByLabelText(a.fields.amount), { target: { value: '450' } });
    fireEvent.click(within(dialog).getByRole('button', { name: a.new.save }));
    expect(await screen.findByText(/The books show Rs\s?200 in the safe/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: a.new.saveAnyway }));
    expect(await screen.findByText('EX000009 is posted.')).toBeTruthy();
    const posts = calls.filter((c) => c.path === '/api/accounting/expenses');
    expect(posts.map((p) => (p.body as { allowSafeBelowZero: boolean }).allowSafeBelowZero)).toEqual([
      false,
      true,
    ]);
    expect(posts[0]!.body).toMatchObject({ paidFrom: 'safe', amount: 45000 });
  });

  it('shows only what this person may start', async () => {
    const { api } = fakeApi(lookups({ can: { ...CAN, receipt: false, transfer: false } }));
    for (const [list, label, shown] of [
      ['customer_receipt', a.lists.new.customer_receipt, false],
      ['fund_transfer', a.lists.new.fund_transfer, false],
      ['supplier_payment', a.lists.new.supplier_payment, false],
      ['expense', a.lists.new.expense, true],
    ] as const) {
      show(<MoneyListScreen api={api} list={list} />);
      await screen.findByText('EX000001');
      expect(screen.queryByRole('button', { name: label }) !== null).toBe(shown);
      cleanup();
    }
  });

  it('shows no go-live notice during the pilot (D-113)', async () => {
    show(<MoneyListScreen api={fakeApi(lookups({ live: false })).api} list="expense" />);
    await screen.findByText('EX000001');
    expect(screen.queryByText(/legacy app/i)).toBeNull();
  });
});

/** Picks an account by its code in a searchable account box (owner answer 3, W2-15): types it, Enter. */
const pickAccount = (label: string, code: string) => {
  const box = screen.getByRole('combobox', { name: label });
  fireEvent.change(box, { target: { value: code } });
  fireEvent.keyDown(box, { key: 'Enter' });
};

describe('a journal voucher', () => {
  it("can't post until it balances; an AR line asks for the customer; Inventory isn't offered", async () => {
    const { api } = fakeApi(lookups());
    show(<VoucherScreen api={api} id="new" />);
    const post = await screen.findByRole('button', { name: a.voucher.post });
    expect((post as HTMLButtonElement).disabled).toBe(true);
    // Inventory isn't offered: searching for it finds nothing.
    fireEvent.change(screen.getByRole('combobox', { name: 'Account, line 1' }), {
      target: { value: 'invent' },
    });
    expect(screen.queryByRole('option', { name: /Inventory/ })).toBeNull();
    pickAccount('Account, line 1', '6300');
    pickAccount('Account, line 2', '1200');
    expect(screen.getByRole('combobox', { name: 'Customer or supplier, line 2' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Debit, line 1'), { target: { value: '1,500' } });
    fireEvent.change(screen.getByLabelText('Credit, line 2'), { target: { value: '1,000' } });
    expect(screen.getByText(/Off by/)).toBeTruthy();
    expect((post as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Credit, line 2'), { target: { value: '1,500' } });
    await waitFor(() => expect((post as HTMLButtonElement).disabled).toBe(false));
  });

  // Owner's review of W1-19: nothing typed is nothing to save, and a new voucher has no draft to delete.
  it('refuses to save an empty voucher, and offers Delete draft only on a saved one', async () => {
    const { api, calls } = fakeApi(lookups());
    show(<VoucherScreen api={api} id="new" />);
    fireEvent.click(await screen.findByRole('button', { name: a.voucher.save }));
    expect(await screen.findByText(a.errors.empty_draft)).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    expect(screen.queryByRole('button', { name: a.voucher.delete })).toBeNull();
  });

  // Owner's review of W1-19: each line says what it does to its account, so a wrong-way line shows before posting.
  it('says under each account what the line does to it', async () => {
    const { api } = fakeApi(lookups());
    show(<VoucherScreen api={api} id="new" />);
    await screen.findByRole('button', { name: a.voucher.post });
    pickAccount('Account, line 1', '6300');
    pickAccount('Account, line 2', '1130');
    fireEvent.change(screen.getByLabelText('Debit, line 1'), { target: { value: '1,500' } });
    fireEvent.change(screen.getByLabelText('Credit, line 2'), { target: { value: '1,500' } });
    // The page's text is matched with its spaces made plain; money has a non-breaking one.
    const amount = formatMoney(150000, MONEY).replace(/\s/g, ' ');
    expect(screen.getByText(`↑ General expenses goes up ${amount}`)).toBeTruthy();
    expect(screen.getByText(`↓ Cash in safe goes down ${amount}`)).toBeTruthy();
    pickAccount('Account, line 2', '1200');
    expect(screen.getByText(`↓ The customer owes you less: ${amount}`)).toBeTruthy();
  });

  it('a new voucher posts in one go: saved as a draft, then posted, then shown as posted', async () => {
    const { api, calls } = fakeApi(lookups(), {
      'POST /api/accounting/vouchers': [{ status: 201, body: { id: 'jv1' } }],
      'GET /api/accounting/vouchers/jv1': [
        {
          status: 200,
          body: {
            id: 'jv1',
            number: null,
            status: 'draft',
            date: '2026-11-08',
            narration: 'Drawings',
            rowVersion: '1',
            lines: [],
            check: { problems: [], debit: 500000, credit: 500000 },
            updatedBy: null,
            updatedAt: '2026-11-08T06:00:00.000Z',
          },
        },
      ],
      'POST /api/accounting/vouchers/jv1/post': [{ status: 200, body: { number: 'JV000001' } }],
    });
    show(<VoucherScreen api={api} id="new" />);
    await screen.findByRole('button', { name: a.voucher.post });
    pickAccount('Account, line 1', '6300');
    pickAccount('Account, line 2', '1130');
    fireEvent.change(screen.getByLabelText('Debit, line 1'), { target: { value: '5,000' } });
    fireEvent.change(screen.getByLabelText('Credit, line 2'), { target: { value: '5,000' } });
    fireEvent.click(screen.getByRole('button', { name: a.voucher.post }));
    await waitFor(() => expect(window.location.hash).toBe(href.accountingDocument('journal_voucher', 'jv1')));
    expect(
      calls
        .filter((c) => c.method !== 'GET' || c.path.includes('vouchers'))
        .map((c) => `${c.method} ${c.path}`),
    ).toEqual([
      'POST /api/accounting/vouchers',
      'GET /api/accounting/vouchers/jv1',
      'POST /api/accounting/vouchers/jv1/post',
    ]);
  });
});

describe('a posted document', () => {
  it('is reversed from its own screen, on a chosen date', async () => {
    const view: AccountingDocumentView = {
      ...ROW,
      note: null,
      createdBy: 'Alia',
      createdAt: '2026-11-08T06:00:00.000Z',
      journal: {
        number: 'J000004',
        entryDate: '2026-11-08',
        lines: [
          {
            accountId: 'a6210',
            accountCode: '6210',
            accountName: 'Utilities',
            partyName: null,
            debit: 1850000,
            credit: 0,
          },
          {
            accountId: 'a1150',
            accountCode: '1150',
            accountName: 'Bank: Soneri',
            partyName: null,
            debit: 0,
            credit: 1850000,
          },
        ],
      },
      from: 'Bank: Soneri',
      to: null,
      canReverse: true,
      source: 'office',
      desk: null,
      exception: null,
    };
    const { api, calls } = fakeApi(lookups(), {
      'GET /api/accounting/documents/expense/e1': [{ status: 200, body: view }],
      'POST /api/accounting/reverse': [{ status: 201, body: { id: 'jv2', number: 'JV000002' } }],
    });
    show(<DocumentScreen api={api} type="expense" id="e1" />);
    expect(await screen.findByText('Journal J000004')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: a.document.reverse }));
    const dialog = await screen.findByRole('dialog');
    // Emptied, the date stays empty and the reversal waits for it (W2-29, D-141).
    const date = within(dialog).getByLabelText<HTMLInputElement>(a.fields.date);
    emptied(date);
    fireEvent.click(within(dialog).getByRole('button', { name: a.document.reverse }));
    await waitFor(() => expect(document.activeElement).toBe(date));
    asksForDate(date);
    expect(calls.some((c) => c.path === '/api/accounting/reverse')).toBe(false);
    fireEvent.change(date, { target: { value: '08/11/2026' } });
    fireEvent.click(within(dialog).getByRole('button', { name: a.document.reverse }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/api/accounting/reverse')?.body).toEqual({
        type: 'expense',
        id: 'e1',
        date: '2026-11-08',
      }),
    );
  });
});

describe('periods', () => {
  const PERIODS: PeriodsView = {
    startMonth: 1,
    startMonthFixed: true,
    lockDate: '2026-09-30',
    today: '2026-11-08',
    years: [
      {
        label: '2026',
        start: '2026-01-01',
        end: '2026-12-31',
        months: Array.from({ length: 12 }, (_, i) => {
          const m = String(i + 1).padStart(2, '0');
          const end = new Date(Date.UTC(2026, i + 1, 0)).toISOString().slice(0, 10);
          return { start: `2026-${m}-01`, end, locked: end <= '2026-09-30' };
        }),
      },
    ],
    next: '2026-10-31',
    history: [],
  };
  const CHECK: LockChecklist = {
    lockDate: '2026-10-31',
    items: [
      { kind: 'draft_vouchers', count: 2, amount: null },
      { kind: 'suspense', count: 0, amount: 300 },
    ],
  };

  it('locks the next month after showing what still looks open; the accountant gets no Reopen', async () => {
    const { api, calls } = fakeApi(lookups(), {
      'GET /api/accounting/periods': [{ status: 200, body: PERIODS }],
      'GET /api/accounting/periods/checklist': [{ status: 200, body: CHECK }],
      'POST /api/accounting/lock': [{ status: 200, body: { lockDate: '2026-10-31' } }],
    });
    show(<PeriodsScreen api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Lock up to 2026-10-31' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Journal vouchers still drafts: 2')).toBeTruthy();
    expect(within(dialog).getByText(/Posting suspense holds/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: a.periods.reopen })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: a.periods.lock }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/api/accounting/lock')?.body).toEqual({
        lockDate: '2026-10-31',
        reason: null,
      }),
    );
  });

  it('the owner reopens the last locked month, saying why', async () => {
    const { api, calls } = fakeApi(lookups({ can: { ...CAN, reopen: true } }), {
      'GET /api/accounting/periods': [{ status: 200, body: PERIODS }],
    });
    show(<PeriodsScreen api={api} />);
    const reopen = await screen.findAllByRole('button', { name: a.periods.reopen });
    expect(reopen).toHaveLength(1);
    fireEvent.click(reopen[0]!);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(a.periods.reason), {
      target: { value: 'A missed receipt' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: a.periods.reopen }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/api/accounting/lock')?.body).toEqual({
        lockDate: '2026-08-31',
        reason: 'A missed receipt',
      }),
    );
  });
});

// W2-05: the accounting forms were already dated by the shop's business date from the API; they stay so, whatever
// this browser's calendar says (its clock is set days away from the shop's day).
describe("the shop's business date (W2-05)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-21T12:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());
  // Shown day first (W2-29, D-141); a later day is refused and the box keeps the business date.
  const onToday = (input: HTMLInputElement) => {
    expect(input.value).toBe('08/11/2026');
    fireEvent.change(input, { target: { value: '09/11/2026' } });
    fireEvent.blur(input);
    expect(input.value).toBe('08/11/2026');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Not after 08/11/2026.',
    );
  };

  it('a receipt, an expense and a transfer are dated on it, and no later', async () => {
    for (const [list, start] of [
      ['customer_receipt', a.lists.new.customer_receipt],
      ['expense', a.lists.new.expense],
      ['fund_transfer', a.lists.new.fund_transfer],
    ] as const) {
      show(<MoneyListScreen api={fakeApi(lookups()).api} list={list} />);
      await screen.findByText('EX000001');
      fireEvent.click(screen.getByRole('button', { name: start }));
      const dialog = await screen.findByRole('dialog');
      onToday(within(dialog).getByLabelText<HTMLInputElement>(a.fields.date));
      cleanup();
    }
  });

  it('a new journal voucher is dated on it, and no later', async () => {
    show(<VoucherScreen api={fakeApi(lookups()).api} id="new" />);
    onToday(await screen.findByLabelText<HTMLInputElement>(a.fields.date));
  });
});

// W2-26 (D-138): every action that saves says so in the frame's green toast (W2-12, owner answer 6), in words that
// name the thing and what happened. These saved without a word before.
describe('a message after each save (W2-26, D-138)', () => {
  const toast = async (text: string) => {
    const el = await screen.findByText(text);
    expect(el.closest('[data-toaster]')).not.toBeNull();
    expect(el.closest('[role="status"]')).not.toBeNull();
  };
  const DRAFT: VoucherView = {
    id: 'jv1',
    number: null,
    status: 'draft',
    date: '2026-11-08',
    narration: 'Drawings',
    rowVersion: '1',
    lines: [
      { accountId: 'a6300', partyId: null, partyName: null, debit: 500000, credit: 0, memo: null },
      { accountId: 'a1130', partyId: null, partyName: null, debit: 0, credit: 500000, memo: null },
    ],
    check: { problems: [], debit: 500000, credit: 500000 },
    updatedBy: null,
    updatedAt: '2026-11-08T06:00:00.000Z',
  };

  it('a journal voucher: Save draft, Post and Delete draft each say so', async () => {
    const answers = () => ({
      'GET /api/accounting/vouchers/jv1': [{ status: 200, body: DRAFT }],
      'PUT /api/accounting/vouchers/jv1': [{ status: 200, body: { ...DRAFT, rowVersion: '2' } }],
      'POST /api/accounting/vouchers/jv1/post': [{ status: 200, body: { number: 'JV000001' } }],
      'DELETE /api/accounting/vouchers/jv1': [{ status: 200, body: {} }],
    });
    show(<VoucherScreen api={fakeApi(lookups(), answers()).api} id="jv1" />);
    fireEvent.click(await screen.findByRole('button', { name: a.voucher.save }));
    await toast('Draft saved.');
    cleanup();
    notify.clear();

    show(<VoucherScreen api={fakeApi(lookups(), answers()).api} id="jv1" />);
    const post = await screen.findByRole('button', { name: a.voucher.post });
    await waitFor(() => expect((post as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(post);
    await toast('JV000001 is posted.');
    cleanup();
    notify.clear();

    show(<VoucherScreen api={fakeApi(lookups(), answers()).api} id="jv1" />);
    fireEvent.click(await screen.findByRole('button', { name: a.voucher.delete }));
    await toast('Draft deleted.');
  });

  it('a new voucher saved as a draft says so', async () => {
    const { api } = fakeApi(lookups(), {
      'POST /api/accounting/vouchers': [{ status: 201, body: { id: 'jv9' } }],
    });
    show(<VoucherScreen api={api} id="new" />);
    await screen.findByRole('button', { name: a.voucher.post });
    pickAccount('Account, line 1', '6300');
    fireEvent.change(screen.getByLabelText('Debit, line 1'), { target: { value: '5,000' } });
    fireEvent.click(screen.getByRole('button', { name: a.voucher.save }));
    await toast('Draft saved.');
  });

  it('a reversal names the document and the voucher that reverses it', async () => {
    const view: AccountingDocumentView = {
      ...ROW,
      note: null,
      createdBy: 'Alia',
      createdAt: '2026-11-08T06:00:00.000Z',
      journal: { number: 'J000004', entryDate: '2026-11-08', lines: [] },
      from: 'Bank: Soneri',
      to: null,
      canReverse: true,
      source: 'office',
      desk: null,
      exception: null,
    };
    const { api } = fakeApi(lookups(), {
      'GET /api/accounting/documents/expense/e1': [{ status: 200, body: view }],
      'POST /api/accounting/reverse': [{ status: 201, body: { id: 'jv2', number: 'JV000002' } }],
    });
    show(<DocumentScreen api={api} type="expense" id="e1" />);
    fireEvent.click(await screen.findByRole('button', { name: a.document.reverse }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: a.document.reverse }));
    await toast('EX000001 is reversed by JV000002.');
  });

  it('locking and reopening say what the lock date is now', async () => {
    const PERIODS: PeriodsView = {
      startMonth: 1,
      startMonthFixed: true,
      lockDate: '2026-09-30',
      today: '2026-11-08',
      years: [
        {
          label: '2026',
          start: '2026-01-01',
          end: '2026-12-31',
          months: Array.from({ length: 12 }, (_, i) => {
            const m = String(i + 1).padStart(2, '0');
            const end = new Date(Date.UTC(2026, i + 1, 0)).toISOString().slice(0, 10);
            return { start: `2026-${m}-01`, end, locked: end <= '2026-09-30' };
          }),
        },
      ],
      next: '2026-10-31',
      history: [],
    };
    const lock = fakeApi(lookups({ can: { ...CAN, reopen: true } }), {
      'GET /api/accounting/periods': [{ status: 200, body: PERIODS }],
      'GET /api/accounting/periods/checklist': [
        { status: 200, body: { lockDate: '2026-10-31', items: [] } satisfies LockChecklist },
      ],
      'POST /api/accounting/lock': [{ status: 200, body: { lockDate: '2026-10-31' } }],
    });
    show(<PeriodsScreen api={lock.api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Lock up to 2026-10-31' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: a.periods.lock }));
    await toast('Locked up to 2026-10-31.');
    cleanup();
    notify.clear();

    const reopen = fakeApi(lookups({ can: { ...CAN, reopen: true } }), {
      'GET /api/accounting/periods': [{ status: 200, body: PERIODS }],
      'POST /api/accounting/lock': [{ status: 200, body: { lockDate: '2026-08-31' } }],
    });
    show(<PeriodsScreen api={reopen.api} />);
    fireEvent.click((await screen.findAllByRole('button', { name: a.periods.reopen }))[0]!);
    const again = await screen.findByRole('dialog');
    fireEvent.change(within(again).getByLabelText(a.periods.reason), {
      target: { value: 'A missed receipt' },
    });
    fireEvent.click(within(again).getByRole('button', { name: a.periods.reopen }));
    await toast('Reopened: the lock date is now 2026-08-31.');
  });

  it('a refused save shows only its problem, no green message', async () => {
    const { api } = fakeApi(lookups(), {
      'GET /api/accounting/vouchers/jv1': [{ status: 200, body: DRAFT }],
      'PUT /api/accounting/vouchers/jv1': [{ status: 409, body: { error: 'stale' } }],
    });
    show(<VoucherScreen api={api} id="jv1" />);
    fireEvent.click(await screen.findByRole('button', { name: a.voucher.save }));
    await screen.findByRole('alert');
    expect(document.querySelector('[data-toaster] [role="status"]')).toBeNull();
  });
});

// Bug (owner's screenshot, 2026-12-05, W2-29): a line's Account list in New journal voucher was cut off by the lines'
// table, three accounts showing. It is drawn over the page now, outside the table.
describe("a journal voucher line's lists (W2-29)", () => {
  it('the Account list is drawn over the page, not inside the lines’ table, and picks with a click', async () => {
    show(<VoucherScreen api={fakeApi(lookups()).api} id="new" />);
    const account = await screen.findByRole('combobox', { name: 'Account, line 1' });
    fireEvent.change(account, { target: { value: '1' } });
    const list = screen.getByRole('listbox');
    expect(list.closest('[data-slot="table-container"]')).toBeNull();
    expect(list.parentElement).toBe(document.body);
    fireEvent.click(within(list).getByRole('option', { name: /1200/ }));
    expect((account as HTMLInputElement).value).toMatch(/^1200 · /);
    expect(screen.getByRole('combobox', { name: 'Customer or supplier, line 1' })).toBeTruthy();
  });
});

// W2-29 (D-141, owner 2026-12-05): an emptied date is never filled in again by itself. The voucher put today's date
// back; now its Date stays empty, says so, and neither Save nor Post goes to the server until it is given.
describe("a journal voucher's emptied date (W2-29)", () => {
  it('stays empty, says Enter the date, and Save and Post are refused with focus on it', async () => {
    const fake = fakeApi(lookups());
    show(<VoucherScreen api={fake.api} id="new" />);
    const date = await screen.findByLabelText<HTMLInputElement>(a.fields.date);
    fireEvent.change(date, { target: { value: '' } });
    fireEvent.blur(date);
    expect(date.value).toBe('');
    const before = fake.calls.length;
    fireEvent.click(screen.getByRole('button', { name: a.voucher.save }));
    await waitFor(() => expect(document.activeElement).toBe(date));
    expect(date.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(date.getAttribute('aria-describedby')!)?.textContent).toBe(
      en.app.date.required,
    );
    expect(fake.calls.length).toBe(before);
    fireEvent.change(date, { target: { value: '07/11/2026' } });
    expect(date.getAttribute('aria-invalid')).toBeNull();
  });
});

// W2-29 (D-141, owner 2026-12-05): on a screen that saves, an emptied date stays empty, says "Enter the date." under
// the box, and Save is refused with focus on it.
function emptied(date: HTMLInputElement) {
  fireEvent.change(date, { target: { value: '' } });
  fireEvent.blur(date);
  expect(date.value).toBe('');
}
function asksForDate(date: HTMLInputElement) {
  expect(date.getAttribute('aria-invalid')).toBe('true');
  expect(document.getElementById(date.getAttribute('aria-describedby')!)?.textContent).toBe(
    en.app.date.required,
  );
}

describe('a money form with its date emptied (W2-29)', () => {
  it('is not sent, and the date says why', async () => {
    const { api, calls } = fakeApi(lookups());
    show(<MoneyListScreen api={api} list="expense" />);
    expect(await screen.findByText('EX000001')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: a.lists.new.expense }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(a.fields.amount), { target: { value: '1,000' } });
    const date = within(dialog).getByLabelText<HTMLInputElement>(a.fields.date);
    emptied(date);
    fireEvent.click(within(dialog).getByRole('button', { name: a.new.save }));
    await waitFor(() => expect(document.activeElement).toBe(date));
    asksForDate(date);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
});
