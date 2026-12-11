import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AccountsScreen, ExpenseCategoriesScreen, LedgerScreen } from './accounting/AccountsScreens';
import { BankAccountsScreen } from './accounting/BankAccountsScreen';
import { DocumentScreen } from './accounting/MoneyScreen';
import { PaymentMethodsScreen } from './accounting/PaymentMethodsScreen';
import { PeriodsScreen } from './accounting/PeriodsScreen';
import { VoucherScreen } from './accounting/VoucherScreen';
import type { Api } from './api';
import { CategoriesScreen } from './catalog/CategoriesScreen';
import { ItemEditScreen, NewItemScreen } from './catalog/ItemForm';
import { ItemPage } from './catalog/ItemPage';
import { ItemsScreen } from './catalog/ItemsScreen';
import { CustomerScreen, CustomersScreen } from './customers/CustomersScreen';
import { FitterScreen, FittersScreen } from './fitters/FittersScreen';
import { SalesSettingsScreen } from './fitters/SalesSettingsScreen';
import { i18n } from './i18n';
import { AdjustmentScreen, AdjustmentsScreen } from './inventory/AdjustmentScreen';
import { StockCardScreen, StockSettingsScreen, TransferNeededScreen } from './inventory/StockScreens';
import { TransferScreen, TransfersScreen } from './inventory/TransferScreen';
import en from './locales/en.json';
import { SupplierScreen, SuppliersScreen } from './purchasing/SuppliersScreen';
import { AiConnectionsScreen } from './screens/AiConnectionsScreen';
import { CountersScreen } from './screens/CountersScreen';
import { ShopSettingsScreen } from './screens/ShopSettingsScreen';
import { PersonScreen } from './staff/PersonScreen';
import { StaffScreen } from './staff/StaffScreen';

// Loading, W2-44 part C (D-153): every other screen of the back office. While its data loads, a screen shows its title
// (when the title isn't the data itself) and nothing grey for 250 ms, then grey shapes and one polite "Loading…" for
// screen readers, never a "Loading…" line. A failed load says what could not be loaded, with Try again, which asks
// again: never an empty list ("No items" on a server error was bug 1), never endless loading.

const OWNER = ['admin.users', 'admin.settings', 'reports.view', 'cost.view'];

interface Case {
  name: string;
  ui: (api: Api) => ReactElement;
  /** The page's title, drawn before any answer; null where the title is the data itself. */
  title: string | null;
  /** What a failure says could not be loaded. */
  what: string;
  /** Words a failure must not show: an empty list or "not found". */
  never?: string;
}

const CASES: Case[] = [
  // Lists
  {
    name: 'Items',
    ui: (api) => <ItemsScreen api={api} />,
    title: en.catalog.items.title,
    what: en.catalog.items.title,
    never: en.catalog.items.empty,
  },
  {
    name: 'Categories',
    ui: (api) => <CategoriesScreen api={api} />,
    title: en.catalog.categories.title,
    what: en.catalog.categories.title,
  },
  {
    name: 'Customers',
    ui: (api) => <CustomersScreen api={api} />,
    title: en.customers.title,
    what: en.customers.title,
    never: en.customers.empty,
  },
  {
    name: 'Suppliers',
    ui: (api) => <SuppliersScreen api={api} />,
    title: en.purchasing.suppliers.title,
    what: en.purchasing.suppliers.title,
    never: en.purchasing.suppliers.empty,
  },
  {
    name: 'Fitters',
    ui: (api) => <FittersScreen api={api} />,
    title: en.fitters.title,
    what: en.fitters.title,
    never: en.fitters.empty,
  },
  {
    name: 'Staff',
    ui: (api) => <StaffScreen api={api} permissions={OWNER} />,
    title: en.staff.title,
    what: en.staff.title,
  },
  {
    name: 'Counters',
    ui: (api) => <CountersScreen api={api} />,
    title: en.counters.title,
    what: en.counters.title,
  },
  {
    name: 'Adjustments',
    ui: (api) => <AdjustmentsScreen api={api} />,
    title: en.inventory.adjustments.title,
    what: en.inventory.adjustments.title,
  },
  {
    name: 'Transfers',
    ui: (api) => <TransfersScreen api={api} />,
    title: en.inventory.transfers.title,
    what: en.inventory.transfers.title,
  },
  {
    name: 'Transfer needed',
    ui: (api) => <TransferNeededScreen api={api} />,
    title: en.inventory.needed.title,
    what: en.inventory.needed.title,
  },
  {
    name: 'Accounts',
    ui: (api) => <AccountsScreen api={api} />,
    title: en.accounting.accounts.title,
    what: en.accounting.accounts.title,
  },
  {
    name: 'Expense categories',
    ui: (api) => <ExpenseCategoriesScreen api={api} />,
    title: en.accounting.categories.title,
    what: en.accounting.categories.title,
  },
  {
    name: 'Bank accounts',
    ui: (api) => <BankAccountsScreen api={api} />,
    title: en.accounting.banks.title,
    what: en.accounting.banks.title,
  },
  {
    name: 'Payment methods',
    ui: (api) => <PaymentMethodsScreen api={api} />,
    title: en.accounting.paymentMethods.title,
    what: en.accounting.paymentMethods.title,
  },
  {
    name: 'Periods',
    ui: (api) => <PeriodsScreen api={api} />,
    title: en.accounting.periods.title,
    what: en.accounting.periods.title,
  },
  // Settings
  {
    name: 'Sales settings',
    ui: (api) => <SalesSettingsScreen api={api} />,
    title: en.salesSettings.title,
    what: en.salesSettings.title,
  },
  {
    name: 'Stock settings',
    ui: (api) => <StockSettingsScreen api={api} />,
    title: en.inventory.settings.title,
    what: en.inventory.settings.title,
  },
  {
    name: 'Shop settings',
    ui: (api) => <ShopSettingsScreen api={api} />,
    title: en.shop.title,
    what: en.shop.title,
  },
  {
    name: 'AI connections',
    ui: (api) => <AiConnectionsScreen api={api} permissions={OWNER} />,
    title: en.ai.title,
    what: en.ai.title,
  },
  // One record or document: its title is the data itself, so it is grey too.
  {
    name: 'an item',
    ui: (api) => <ItemPage api={api} id="i1" />,
    title: null,
    what: 'This item',
    never: en.catalog.item.notFound,
  },
  {
    name: "an item's form",
    ui: (api) => <ItemEditScreen api={api} id="i1" />,
    title: null,
    what: 'This item',
    never: en.catalog.item.notFound,
  },
  {
    name: 'a new item',
    ui: (api) => <NewItemScreen api={api} />,
    title: en.catalog.newItem.title,
    what: 'The item form',
  },
  {
    name: 'a customer',
    ui: (api) => <CustomerScreen api={api} id="c1" />,
    title: null,
    what: 'This customer',
    never: en.customers.notFound,
  },
  {
    name: 'a supplier',
    ui: (api) => <SupplierScreen api={api} id="s1" />,
    title: null,
    what: 'This supplier',
    never: en.purchasing.suppliers.notFound,
  },
  {
    name: 'a fitter',
    ui: (api) => <FitterScreen api={api} id="f1" />,
    title: null,
    what: 'This fitter',
    never: en.fitters.notFound,
  },
  {
    name: 'a person',
    ui: (api) => <PersonScreen api={api} id="u1" permissions={OWNER} />,
    title: null,
    what: 'This person',
    never: en.staff.notFound,
  },
  {
    name: 'an adjustment',
    ui: (api) => <AdjustmentScreen api={api} id="a1" />,
    title: null,
    what: 'This adjustment',
  },
  {
    name: 'a transfer',
    ui: (api) => <TransferScreen api={api} id="t1" />,
    title: null,
    what: 'This transfer',
  },
  {
    name: 'a stock card',
    ui: (api) => <StockCardScreen api={api} itemId="i1" />,
    title: en.inventory.card.title,
    what: 'This stock card',
  },
  {
    name: 'a money document',
    ui: (api) => <DocumentScreen api={api} type="expense" id="d1" />,
    title: null,
    what: 'This document',
    never: en.accounting.document.notFound,
  },
  {
    name: 'a voucher',
    ui: (api) => <VoucherScreen api={api} id="v1" />,
    title: null,
    what: 'This voucher',
    never: en.accounting.document.notFound,
  },
  {
    name: "an account's ledger (on the report frame since part A)",
    ui: (api) => <LedgerScreen api={api} id="acc1" />,
    title: en.nav.accountLedger,
    what: en.nav.accountLedger,
  },
];

const show = (ui: ReactElement) => render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe.each(CASES)('$name while it loads (W2-44 part C)', ({ ui, title, what, never }) => {
  it('shows its title at once, grey from 250 ms with one polite "Loading…", never a "Loading…" line', async () => {
    vi.useFakeTimers();
    const pending: Api = () => new Promise(() => undefined);
    show(ui(pending));
    if (title !== null) expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy();
    // Nothing grey yet: a quick answer just appears.
    expect(document.querySelectorAll('[data-skeleton]')).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(document.querySelectorAll('[data-skeleton]').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('status').map((s) => s.textContent)).toContain(en.app.loading);
    expect(screen.queryByText(en.app.loading, { selector: 'p' })).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('a failed load says what could not be loaded, with Try again, which asks again', async () => {
    let calls = 0;
    const failing: Api = () => {
      calls += 1;
      return Promise.resolve({ status: 500, body: { error: 'internal' } });
    };
    show(ui(failing));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('heading', { name: `${what} could not be loaded.` })).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    if (never) expect(screen.queryByText(never)).toBeNull();
    const before = calls;
    fireEvent.click(within(alert).getByRole('button', { name: en.app.tryAgain }));
    await waitFor(() => expect(calls).toBeGreaterThan(before));
  });

  it('a dropped connection is a failure too, not endless loading', async () => {
    show(ui(() => Promise.reject(new Error('offline'))));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
