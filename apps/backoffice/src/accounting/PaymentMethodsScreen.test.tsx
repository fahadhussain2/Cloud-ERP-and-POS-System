import type { AccountingLookups, BankAccountRow, PaymentMethodRow } from '@erp/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import { menuFor } from '../layout/menu';
import en from '../locales/en.json';
import { href, parseHash } from '../router';
import { notify, Toaster } from '../ui';
import { PaymentMethodsScreen } from './PaymentMethodsScreen';

// The Payment methods page (W2-23 part B, D-131) over a fake API: each non-cash method with the banks it takes money
// into, in the order the cashier sees them; ticking banks and moving them up; a refusal from the server, in words.

const p = en.accounting.paymentMethods;
const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };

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

const bankRow = (id: string, name: string, active = true): BankAccountRow => ({
  id,
  code: id,
  name,
  kind: 'bank',
  accountId: `a-${id}`,
  accountCode: '1160',
  balance: 0,
  active,
  methods: [],
});
const BANKS = [
  bankRow('hbl', 'Bank: HBL'),
  bankRow('m1', 'Meezan 1'),
  bankRow('soneri', 'Soneri'),
  bankRow('old', 'Old bank', false),
];
const link = (id: string, name: string) => ({ id, code: id, name, kind: 'bank' as const });
const METHODS: PaymentMethodRow[] = [
  { id: 'pm-cash', code: 'cash', name: 'Cash', active: true, takesBanks: false, banks: [] },
  {
    id: 'pm-bt',
    code: 'bank_transfer',
    name: 'Bank transfer',
    active: true,
    takesBanks: true,
    banks: [link('hbl', 'Bank: HBL')],
  },
  {
    id: 'pm-raast',
    code: 'raast',
    name: 'Raast',
    active: true,
    takesBanks: true,
    banks: [link('m1', 'Meezan 1'), link('soneri', 'Soneri')],
  },
  { id: 'pm-oa', code: 'on_account', name: 'On account', active: true, takesBanks: false, banks: [] },
];

function fakeApi(chart: boolean, answers: Record<string, { status: number; body: unknown }> = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path}`;
    if (answers[key]) return Promise.resolve(answers[key]);
    if (key === 'GET /api/accounting/lookups') return Promise.resolve({ status: 200, body: LOOKUPS(chart) });
    if (key === 'GET /api/accounting/payment-methods') return Promise.resolve({ status: 200, body: METHODS });
    if (key === 'GET /api/accounting/bank-accounts') return Promise.resolve({ status: 200, body: BANKS });
    return Promise.resolve({ status: 200, body: {} });
  };
  return { api, calls };
}

const show = (api: Api) =>
  render(
    <I18nextProvider i18n={i18n}>
      <PaymentMethodsScreen api={api} />
      <Toaster />
    </I18nextProvider>,
  );
afterEach(() => {
  cleanup();
  notify.clear();
});

describe('the Payment methods page (W2-23)', () => {
  it('has its own address and menu entry, for whoever may edit the chart', () => {
    expect(parseHash(href.paymentMethods)).toEqual({ screen: 'paymentMethods' });
    const entries = (grants: string[]) =>
      menuFor(grants)
        .flatMap((g) => g.items)
        .map((i) => i.key);
    expect(entries(['acc.chart.edit'])).toContain('paymentMethods');
    expect(entries(['reports.financial'])).toContain('paymentMethods');
    expect(entries(['pos.sale.create'])).not.toContain('paymentMethods');
  });

  it('lists each method with its banks in order; cash and on account take none', async () => {
    show(fakeApi(true).api);
    const table = await screen.findByRole('table', { name: p.title });
    const raast = within(table).getByRole('row', { name: /Raast/ });
    expect(within(raast).getByText('1. Meezan 1, 2. Soneri')).toBeTruthy();
    const cash = within(table).getByRole('row', { name: /Cash/ });
    expect(within(cash).getByText(p.noBanks)).toBeTruthy();
    expect(within(cash).queryByRole('button')).toBeNull();
    expect(within(raast).getByRole('button', { name: `${p.edit} Raast` })).toBeTruthy();
  });

  it('ticks banks, moves one up, and saves them in that order', async () => {
    const { api, calls } = fakeApi(true);
    show(api);
    fireEvent.click(await screen.findByRole('button', { name: `${p.edit} Bank transfer` }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(p.dialogHelp)).toBeTruthy();
    // Only banks in use are offered.
    expect(within(dialog).queryByRole('checkbox', { name: 'Old bank' })).toBeNull();
    const box = (name: string) => within(dialog).getByRole('checkbox', { name });
    expect(box('Bank: HBL').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(box('Meezan 1'));
    fireEvent.click(box('Soneri'));
    fireEvent.click(box('Bank: HBL'));
    fireEvent.click(within(dialog).getByRole('button', { name: `${p.moveUp} Soneri` }));
    fireEvent.click(within(dialog).getByRole('button', { name: en.accounting.new.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')).toEqual({
        method: 'PUT',
        path: '/api/accounting/payment-methods/pm-bt/banks',
        body: { banks: ['soneri', 'm1'] },
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says why the server refused', async () => {
    const { api } = fakeApi(true, {
      'PUT /api/accounting/payment-methods/pm-raast/banks': { status: 409, body: { error: 'bank_required' } },
    });
    show(api);
    fireEvent.click(await screen.findByRole('button', { name: `${p.edit} Raast` }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: en.accounting.new.save }));
    expect(await screen.findByText(en.accounting.errors.bank_required)).toBeTruthy();
  });

  it('reads only, without the chart permission', async () => {
    show(fakeApi(false).api);
    await screen.findByRole('table', { name: p.title });
    expect(screen.queryByRole('button', { name: `${p.edit} Raast` })).toBeNull();
  });
});

// W2-26 (D-138): saving a method's banks says so in the frame's green toast (W2-12, owner answer 6).
describe('the Payment methods page says so after a save (W2-26, D-138)', () => {
  it("a method's banks", async () => {
    show(fakeApi(true).api);
    fireEvent.click(await screen.findByRole('button', { name: `${p.edit} Bank transfer` }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: en.accounting.new.save }));
    const el = await screen.findByText('Bank transfer: banks saved.');
    expect(el.closest('[data-toaster] [role="status"]')).not.toBeNull();
  });
});

// W2-69 (D-177): a switch for each method the counters may offer; Cash and On account are always on.
describe('which methods the counters show (W2-69, D-177)', () => {
  const HIDDEN = METHODS.map((m) => (m.code === 'raast' ? { ...m, active: false } : m));
  const switchOf = (name: string) =>
    screen.findByRole<HTMLButtonElement>('switch', { name: `${name}: ${p.atCounter}` });

  it('has a switch for each method, and none for Cash and On account', async () => {
    show(fakeApi(true, { 'GET /api/accounting/payment-methods': { status: 200, body: HIDDEN } }).api);
    expect((await switchOf('Bank transfer')).getAttribute('aria-checked')).toBe('true');
    expect((await switchOf('Raast')).getAttribute('aria-checked')).toBe('false');
    expect(screen.getAllByRole('switch')).toHaveLength(2);
    const table = screen.getByRole('table', { name: p.title });
    for (const name of [/^Cash/, /^On account/])
      expect(within(within(table).getByRole('row', { name })).getByText(p.alwaysOn)).toBeTruthy();
  });

  it('hides a method at once and says so', async () => {
    const { api, calls } = fakeApi(true);
    show(api);
    fireEvent.click(await switchOf('Raast'));
    expect(await screen.findByText('Raast is hidden at the counters.')).toBeTruthy();
    expect(calls.find((c) => c.method === 'PUT')).toEqual({
      method: 'PUT',
      path: '/api/accounting/payment-methods/pm-raast',
      body: { active: false },
    });
    // The page reads the list again.
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/api/accounting/payment-methods')).toHaveLength(2),
    );
  });

  it('shows one again', async () => {
    const { api, calls } = fakeApi(true, {
      'GET /api/accounting/payment-methods': { status: 200, body: HIDDEN },
    });
    show(api);
    fireEvent.click(await switchOf('Raast'));
    expect(await screen.findByText('Raast is shown at the counters.')).toBeTruthy();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ active: true });
  });

  it('says why the server refused, and stays as it was', async () => {
    show(
      fakeApi(true, {
        'GET /api/accounting/payment-methods': { status: 200, body: HIDDEN },
        'PUT /api/accounting/payment-methods/pm-raast': { status: 409, body: { error: 'method_needs_bank' } },
      }).api,
    );
    fireEvent.click(await switchOf('Raast'));
    expect(await screen.findByText(en.accounting.errors.method_needs_bank)).toBeTruthy();
    expect((await switchOf('Raast')).getAttribute('aria-checked')).toBe('false');
  });

  it('can’t be pressed without the chart permission', async () => {
    const { api, calls } = fakeApi(false);
    show(api);
    const raast = await switchOf('Raast');
    expect(raast.disabled).toBe(true);
    fireEvent.click(raast);
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });
});
