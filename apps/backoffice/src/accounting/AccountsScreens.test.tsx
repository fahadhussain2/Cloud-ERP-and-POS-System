import type { AccountBalanceRow, AccountingLookups } from '@erp/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { notify, Toaster } from '../ui';
import { AccountsScreen, ExpenseCategoriesScreen } from './AccountsScreens';

// W2-26 (D-138): the chart of accounts and the expense categories say so after each save, in the frame's green toast
// (W2-12, owner answer 6). Before, the list reloaded without a word.

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const a = en.accounting;

const LOOKUPS: AccountingLookups = {
  live: true,
  today: '2026-12-04',
  lockDate: null,
  fiscalYearStartMonth: 1,
  money: MONEY,
  banks: [],
  categories: [{ id: 'util', code: 'UTILITIES', name: 'Utilities', accountId: 'a6210', active: true }],
  accounts: [
    {
      id: 'a6210',
      code: '6210',
      name: 'Utilities',
      type: 'expense',
      parentId: 'a6200',
      postable: true,
      active: true,
      role: null,
    },
  ],
  can: {
    receipt: true,
    expense: true,
    transfer: true,
    journal: true,
    close: true,
    reopen: false,
    chart: true,
    financial: true,
  },
};

const row = (over: Partial<AccountBalanceRow>): AccountBalanceRow => ({
  id: 'x',
  code: '0',
  name: '',
  type: 'expense',
  parentId: null,
  postable: true,
  active: true,
  role: null,
  balance: 0,
  inUse: false,
  ...over,
});
const ROWS: AccountBalanceRow[] = [
  row({ id: 'a6200', code: '6200', name: 'Running costs', postable: false }),
  row({ id: 'a6210', code: '6210', name: 'Utilities', parentId: 'a6200' }),
  row({ id: 'a6220', code: '6220', name: 'Old rent', parentId: 'a6200', active: false }),
];

function fakeApi(answers: Record<string, { status: number; body: unknown }> = {}): Api {
  return (method, path) => {
    const key = `${method} ${path.split('?')[0]}`;
    if (answers[key]) return Promise.resolve(answers[key]);
    if (key === 'GET /api/accounting/lookups') return Promise.resolve({ status: 200, body: LOOKUPS });
    if (key === 'GET /api/accounting/accounts') return Promise.resolve({ status: 200, body: ROWS });
    return Promise.resolve({ status: 200, body: {} });
  };
}

const show = (ui: ReactElement) =>
  render(
    <I18nextProvider i18n={i18n}>
      {ui}
      <Toaster />
    </I18nextProvider>,
  );
afterEach(() => {
  cleanup();
  notify.clear();
});

const toast = async (text: string) => {
  const el = await screen.findByText(text);
  expect(el.closest('[data-toaster]')).not.toBeNull();
  expect(el.closest('[role="status"]')).not.toBeNull();
};

describe('the chart of accounts says so after each save (W2-26, D-138)', () => {
  it('a new account', async () => {
    show(
      <AccountsScreen
        api={fakeApi({ 'POST /api/accounting/accounts': { status: 201, body: { id: 'n' } } })}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: `${a.accounts.add} · 6200 Running costs` }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(a.accounts.name), { target: { value: 'Internet' } });
    fireEvent.click(within(dialog).getByRole('button', { name: a.accounts.add }));
    await toast('6230 Internet added.');
  });

  it('Stop using and Use again', async () => {
    show(<AccountsScreen api={fakeApi()} />);
    fireEvent.click(await screen.findByRole('button', { name: `${a.accounts.deactivate} 6210 Utilities` }));
    await toast('6210 Utilities is no longer used. Its history stays.');
    fireEvent.click(screen.getByRole('button', { name: `${a.accounts.activate} 6220 Old rent` }));
    await toast('6220 Old rent is in use again.');
  });
});

describe('the expense categories say so after each save (W2-26, D-138)', () => {
  it('a new category', async () => {
    show(
      <ExpenseCategoriesScreen
        api={fakeApi({ 'POST /api/accounting/categories': { status: 201, body: { id: 'n' } } })}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: a.categories.new }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(a.accounts.code), { target: { value: 'NET' } });
    fireEvent.change(within(dialog).getByLabelText(a.accounts.name), { target: { value: 'Internet' } });
    const account = within(dialog).getByRole('combobox', { name: a.fields.account });
    fireEvent.change(account, { target: { value: '6210' } });
    fireEvent.keyDown(account, { key: 'Enter' });
    fireEvent.click(within(dialog).getByRole('button', { name: a.new.save }));
    await toast('Internet added.');
  });

  it('an edited category', async () => {
    show(<ExpenseCategoriesScreen api={fakeApi()} />);
    fireEvent.click(await screen.findByRole('button', { name: `${a.categories.edit} Utilities` }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(a.accounts.name), { target: { value: 'Electricity' } });
    fireEvent.click(within(dialog).getByRole('button', { name: a.new.save }));
    await toast('Electricity saved.');
  });
});

// Bug (owner, 2026-12-05, W2-29): the Account list in New expense category was drawn inside the dialog's scrolling
// middle, under its last field, and was cut off. It hangs from the dialog itself now: over it, still clickable.
describe('the Account list in New expense category (W2-29)', () => {
  it('is drawn over the dialog, not inside its scrolling middle, and picks with a click', async () => {
    show(<ExpenseCategoriesScreen api={fakeApi()} />);
    fireEvent.click(await screen.findByRole('button', { name: a.categories.new }));
    const dialog = await screen.findByRole('dialog');
    const account = within(dialog).getByRole('combobox', { name: a.fields.account });
    fireEvent.change(account, { target: { value: '62' } });
    const list = screen.getByRole('listbox');
    expect(list.closest('[data-slot="dialog-body"]')).toBeNull();
    expect(list.parentElement).toBe(dialog);
    fireEvent.click(within(list).getByRole('option', { name: /6210/ }));
    expect((account as HTMLInputElement).value).toBe('6210 · Utilities');
    expect(screen.getByRole('dialog')).toBe(dialog);
  });
});

// W2-29 (D-141, owner 2026-12-05): a screen that only shows takes an emptied date as today. Balances at, emptied, shows
// today's balances and today's date again, day first.
describe('Balances at, emptied (W2-29)', () => {
  it('shows today', async () => {
    const asked: string[] = [];
    const api = fakeApi();
    show(<AccountsScreen api={(method, path, body) => (asked.push(path), api(method, path, body))} />);
    const at = await screen.findByLabelText<HTMLInputElement>(a.accounts.at);
    expect(at.value).toBe('04/12/2026');
    fireEvent.change(at, { target: { value: '30/11/2026' } });
    await waitFor(() => expect(asked).toContain('/api/accounting/accounts?at=2026-11-30'));
    fireEvent.change(at, { target: { value: '' } });
    fireEvent.blur(at);
    expect(at.value).toBe('04/12/2026');
    await waitFor(() => expect(asked.at(-1)).toBe('/api/accounting/accounts'));
  });
});
