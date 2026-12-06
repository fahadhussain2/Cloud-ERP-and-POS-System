import type { AccountingLookups, BankAccountRow } from '@erp/contracts';
import { formatMoney } from '@erp/ui';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import { menuFor } from '../layout/menu';
import en from '../locales/en.json';
import { href, parseHash } from '../router';
import { notify, Toaster } from '../ui';
import { BankAccountsScreen } from './BankAccountsScreen';

// The Bank accounts page (W2-23 part A, D-131) over a fake API: the list with each bank's ledger account, balance and
// the methods that take money into it; a new bank; a rename; a deactivate the server refuses, with its reason.

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const b = en.accounting.banks;
// As the page shows it, its non-breaking space read as a space.
const rs = (minor: number) => formatMoney(minor, MONEY).replace(/\s/g, ' ');

const LOOKUPS = (chart: boolean): AccountingLookups => ({
  live: true,
  today: '2026-12-02',
  lockDate: null,
  fiscalYearStartMonth: 1,
  money: MONEY,
  banks: [],
  categories: [],
  accounts: [],
  can: {
    receipt: true,
    expense: true,
    transfer: true,
    journal: true,
    close: true,
    reopen: false,
    chart,
    financial: true,
  },
});

const ROWS: BankAccountRow[] = [
  {
    id: 'hbl',
    code: 'hbl',
    name: 'Bank: HBL',
    kind: 'bank',
    accountId: 'a1160',
    accountCode: '1160',
    balance: 0,
    active: true,
    methods: ['Bank transfer', 'Raast'],
  },
  {
    id: 'soneri',
    code: 'soneri',
    name: 'Bank: Soneri',
    kind: 'bank',
    accountId: 'a1150',
    accountCode: '1150',
    balance: 12345600,
    active: true,
    methods: [],
  },
  {
    id: 'old',
    code: 'old',
    name: 'Old wallet',
    kind: 'wallet',
    accountId: 'a1172',
    accountCode: '1172',
    balance: 0,
    active: false,
    methods: [],
  },
];

function fakeApi(chart: boolean, answers: Record<string, { status: number; body: unknown }> = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path}`;
    if (answers[key]) return Promise.resolve(answers[key]);
    if (key === 'GET /api/accounting/lookups') return Promise.resolve({ status: 200, body: LOOKUPS(chart) });
    if (key === 'GET /api/accounting/bank-accounts') return Promise.resolve({ status: 200, body: ROWS });
    return Promise.resolve({ status: 200, body: {} });
  };
  return { api, calls };
}

const show = (api: Api) =>
  render(
    <I18nextProvider i18n={i18n}>
      <BankAccountsScreen api={api} />
      <Toaster />
    </I18nextProvider>,
  );
afterEach(() => {
  cleanup();
  notify.clear();
});

describe('the Bank accounts page (W2-23)', () => {
  it('has its own address and menu entry, for whoever may edit the chart', () => {
    expect(parseHash(href.bankAccounts)).toEqual({ screen: 'bankAccounts' });
    const entries = (grants: string[]) =>
      menuFor(grants)
        .flatMap((g) => g.items)
        .map((i) => i.key);
    expect(entries(['acc.chart.edit'])).toContain('bankAccounts');
    expect(entries(['reports.financial'])).toContain('bankAccounts');
    expect(entries(['pos.sale.create'])).not.toContain('bankAccounts');
  });

  it('lists each bank with its ledger account, balance and the methods that take money into it', async () => {
    show(fakeApi(true).api);
    const table = await screen.findByRole('table', { name: b.title });
    const hbl = within(table).getByRole('row', { name: /Bank: HBL/ });
    expect(within(hbl).getByText('1160')).toBeTruthy();
    expect(within(hbl).getByText('Bank transfer, Raast')).toBeTruthy();
    expect(within(hbl).getByText(b.kinds.bank)).toBeTruthy();
    const soneri = within(table).getByRole('row', { name: /Bank: Soneri/ });
    expect(within(soneri).getByText(rs(12345600))).toBeTruthy();
    const old = within(table).getByRole('row', { name: /Old wallet/ });
    expect(within(old).getByText(en.accounting.accounts.inactive)).toBeTruthy();
    expect(within(old).getByRole('button', { name: `${b.activate} Old wallet` })).toBeTruthy();
  });

  it('adds a bank by name and kind', async () => {
    const { api, calls } = fakeApi(true, {
      'POST /api/accounting/bank-accounts': { status: 201, body: { id: 'new' } },
    });
    show(api);
    fireEvent.click(await screen.findByRole('button', { name: b.new }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(b.dialogHelp)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(b.name), { target: { value: 'Meezan · One' } });
    fireEvent.click(within(dialog).getByRole('button', { name: en.accounting.new.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')).toEqual({
        method: 'POST',
        path: '/api/accounting/bank-accounts',
        body: { name: 'Meezan · One', kind: 'bank' },
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('renames a bank; its kind stays', async () => {
    const { api, calls } = fakeApi(true);
    show(api);
    fireEvent.click(await screen.findByRole('button', { name: `${b.rename} Bank: Soneri` }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByLabelText(b.name);
    expect((name as HTMLInputElement).value).toBe('Bank: Soneri');
    fireEvent.change(name, { target: { value: 'Soneri' } });
    fireEvent.click(within(dialog).getByRole('button', { name: en.accounting.new.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')).toEqual({
        method: 'PATCH',
        path: '/api/accounting/bank-accounts/soneri',
        body: { name: 'Soneri' },
      }),
    );
  });

  it('a refused deactivate says which methods still use the bank, or what it still holds', async () => {
    const { api } = fakeApi(true, {
      'PATCH /api/accounting/bank-accounts/hbl': {
        status: 409,
        body: { error: 'bank_in_use', methods: ['Bank transfer', 'Raast'] },
      },
      'PATCH /api/accounting/bank-accounts/soneri': {
        status: 409,
        body: { error: 'bank_has_balance', balance: 12345600 },
      },
    });
    show(api);
    fireEvent.click(await screen.findByRole('button', { name: `${b.deactivate} Bank: HBL` }));
    expect(
      await screen.findByText(
        'Bank transfer, Raast still take money into this bank. Give them another bank first.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `${b.deactivate} Bank: Soneri` }));
    expect(
      await screen.findByText(`This bank still holds ${rs(12345600)}. Move it out with a transfer first.`),
    ).toBeTruthy();
  });

  it('reads only, without the chart permission', async () => {
    show(fakeApi(false).api);
    await screen.findByRole('table', { name: b.title });
    expect(screen.queryByRole('button', { name: b.new })).toBeNull();
    expect(screen.queryByRole('button', { name: `${b.rename} Bank: Soneri` })).toBeNull();
  });
});

// W2-26 (D-138): each save says so in the frame's green toast (W2-12, owner answer 6). A deactivate said nothing.
describe('the Bank accounts page says so after each save (W2-26, D-138)', () => {
  const toast = async (text: string) => {
    const el = await screen.findByText(text);
    expect(el.closest('[data-toaster]')).not.toBeNull();
    expect(el.closest('[role="status"]')).not.toBeNull();
  };

  it('a new bank', async () => {
    show(fakeApi(true, { 'POST /api/accounting/bank-accounts': { status: 201, body: { id: 'new' } } }).api);
    fireEvent.click(await screen.findByRole('button', { name: b.new }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(b.name), { target: { value: 'Meezan 3' } });
    fireEvent.click(within(dialog).getByRole('button', { name: en.accounting.new.save }));
    await toast('Meezan 3 added.');
  });

  it('a renamed bank', async () => {
    show(fakeApi(true).api);
    fireEvent.click(await screen.findByRole('button', { name: `${b.rename} Bank: Soneri` }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(b.name), { target: { value: 'Soneri' } });
    fireEvent.click(within(dialog).getByRole('button', { name: en.accounting.new.save }));
    await toast('Soneri saved.');
  });

  it('Stop using and Use again', async () => {
    show(fakeApi(true).api);
    fireEvent.click(await screen.findByRole('button', { name: `${b.deactivate} Bank: HBL` }));
    await toast('Bank: HBL is no longer used. Its history stays.');
    fireEvent.click(screen.getByRole('button', { name: `${b.activate} Old wallet` }));
    await toast('Old wallet is in use again.');
  });
});
