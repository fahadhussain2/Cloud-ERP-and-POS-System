import type { FitterDetail, FitterLookups, FitterRow } from '@erp/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { notify, Toaster } from '../ui';
import { FitterScreen, FittersScreen } from './FittersScreen';
import { SalesSettingsScreen } from './SalesSettingsScreen';

// Sales › Fitters and Settings › Sales settings (W2-39, D-149) over a fake API: the list with what the shop owes each
// fitter and what waits for a bill's cash, Add fitter with the suggested code, a refused Deactivate, a fitter's ledger,
// and the Labour Charges approval limit saved in paisa.

const LOOKUPS: FitterLookups = {
  money: { locale: 'en-PK', currency: 'PKR', minorUnits: 2 },
  today: '2026-12-10',
};
const row = (over: Partial<FitterRow> = {}): FitterRow => ({
  id: 'f1',
  code: 'F01',
  name: 'Fitter One',
  phones: ['03001234567'],
  status: 'active',
  owed: 400000,
  waiting: 250000,
  payableNow: 150000,
  jobs: 2,
  paidToday: 0,
  lastPaidAt: null,
  ...over,
});
const DETAIL: FitterDetail = {
  fitter: { ...row(), notes: null, rowVersion: '7' },
  balance: 250000,
  ledger: [
    {
      entryDate: '2026-12-10',
      kind: 'sale',
      sourceId: 'b1',
      number: 'C01-S000012',
      amount: 400000,
      balance: 400000,
    },
    {
      entryDate: '2026-12-10',
      kind: 'cash_movement',
      sourceId: 'm1',
      number: 'D01-M000003',
      amount: -150000,
      balance: 250000,
    },
  ],
};

function fakeApi(answers: Record<string, { status: number; body: unknown }> = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path}`;
    if (answers[key]) return Promise.resolve(answers[key]);
    if (key === 'GET /api/fitters/lookups') return Promise.resolve({ status: 200, body: LOOKUPS });
    if (key === 'GET /api/fitters')
      return Promise.resolve({
        status: 200,
        body: {
          fitters: [row(), row({ id: 'f2', code: 'F02', name: 'Fitter Two', owed: 0, waiting: 0, jobs: 0 })],
        },
      });
    if (key === 'GET /api/fitters/next-code') return Promise.resolve({ status: 200, body: { code: 'F03' } });
    if (key === 'GET /api/fitters/f1') return Promise.resolve({ status: 200, body: DETAIL });
    if (key === 'GET /api/settings/sales')
      return Promise.resolve({
        status: 200,
        body: { labourApprovalLimit: 1000000, correctionWindowDays: 90 },
      });
    return Promise.resolve({ status: 200, body: {} });
  };
  return { api, calls };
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

describe('Sales › Fitters', () => {
  it('lists each fitter with jobs today, what is owed and what waits for a bill’s cash', async () => {
    show(<FittersScreen api={fakeApi().api} />);
    const table = await screen.findByRole('table', { name: en.fitters.title });
    const first = within(table).getByText('Fitter One').closest('tr')!;
    expect(first.textContent).toMatch(/F01/);
    expect(first.textContent).toMatch(/Rs\s?4,000/);
    expect(first.textContent).toMatch(/Rs\s?2,500 waiting/);
    expect(within(table).getByText('Fitter Two')).toBeDefined();
  });

  // W2-46 (the owner, on staging): laid out as Bills.
  it('puts the search above the box and the count in the totals row at the bottom', async () => {
    show(<FittersScreen api={fakeApi().api} />);
    const table = await screen.findByRole('table', { name: en.fitters.title });
    const box = table.closest('[data-slot="table-box"]')!;
    expect(box.contains(screen.getByLabelText(en.fitters.search))).toBe(false);
    const listed = table.querySelectorAll('tbody tr').length;
    expect(table.querySelector('tfoot')?.textContent).toBe(`${en.fitters.title}${listed}`);
  });

  it('finds a fitter by code or name', async () => {
    show(<FittersScreen api={fakeApi().api} />);
    await screen.findByText('Fitter Two');
    fireEvent.change(screen.getByLabelText(en.fitters.search), { target: { value: 'f02' } });
    expect(screen.queryByText('Fitter One')).toBeNull();
    expect(screen.getByText('Fitter Two')).toBeDefined();
  });

  it('adds a fitter with the suggested code', async () => {
    const f = fakeApi({ 'POST /api/fitters': { status: 201, body: { id: 'f3' } } });
    show(<FittersScreen api={f.api} />);
    fireEvent.click(await screen.findByRole('button', { name: en.fitters.add }));
    const dialog = screen.getByRole('dialog');
    await waitFor(() =>
      expect(within(dialog).getByLabelText<HTMLInputElement>(en.fitters.fields.code).value).toBe('F03'),
    );
    fireEvent.change(within(dialog).getByLabelText(en.fitters.fields.name), {
      target: { value: 'Fitter Three' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: en.fitters.create }));
    await waitFor(() => expect(f.calls.some((c) => c.method === 'POST')).toBe(true));
    expect(f.calls.find((c) => c.method === 'POST')!.body).toEqual({
      code: 'F03',
      name: 'Fitter Three',
      phones: [],
      notes: '',
    });
  });

  it('shows a taken code at the code field', async () => {
    const f = fakeApi({ 'POST /api/fitters': { status: 409, body: { error: 'code_taken' } } });
    show(<FittersScreen api={f.api} />);
    fireEvent.click(await screen.findByRole('button', { name: en.fitters.add }));
    const dialog = screen.getByRole('dialog');
    await waitFor(() =>
      expect(within(dialog).getByLabelText<HTMLInputElement>(en.fitters.fields.code).value).toBe('F03'),
    );
    fireEvent.change(within(dialog).getByLabelText(en.fitters.fields.name), { target: { value: 'X' } });
    fireEvent.click(within(dialog).getByRole('button', { name: en.fitters.create }));
    expect(await within(dialog).findByText(en.fitters.errors.code_taken)).toBeDefined();
  });

  it('says what the shop still owes when Deactivate is refused', async () => {
    const f = fakeApi({
      'PATCH /api/fitters/f1': { status: 409, body: { error: 'balance_open', balance: 250000 } },
    });
    show(<FittersScreen api={f.api} />);
    fireEvent.click(await screen.findByRole('button', { name: `${en.fitters.deactivate} Fitter One` }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: en.fitters.deactivate }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/still owes this fitter Rs\s?2,500/);
    expect(f.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ rowVersion: '7', status: 'inactive' });
  });
});

describe("a fitter's page", () => {
  it('shows what can be paid now and the ledger with its running balance, a bill linking to its page', async () => {
    show(<FitterScreen api={fakeApi().api} id="f1" />);
    expect(await screen.findByText(/The shop owes Rs\s?2,500/)).toBeDefined();
    const ledger = screen.getByRole('table', { name: en.fitters.ledger.title });
    const bill = within(ledger).getByRole('link', { name: 'C01-S000012' });
    expect(bill.getAttribute('href')).toBe('#/sales/bills/C01-S000012');
    expect(within(ledger).getByText('D01-M000003').closest('tr')!.textContent).toMatch(/Paid at the desk/);
  });
});

// W2-50 (D-159): a charge taken off a corrected bill after the fitter was paid turns his balance round.
describe('a fitter who owes the shop', () => {
  it('says so on the list and on their page', async () => {
    const owing = row({ owed: -50000, waiting: 0, payableNow: 0 });
    const api = fakeApi({
      'GET /api/fitters': { status: 200, body: { fitters: [owing] } },
      'GET /api/fitters/f1': {
        status: 200,
        body: { ...DETAIL, fitter: { ...owing, notes: null, rowVersion: '7' }, balance: -50000 },
      },
    }).api;
    show(<FittersScreen api={api} />);
    const table = await screen.findByRole('table', { name: en.fitters.title });
    expect(within(table).getByText('Fitter One').closest('tr')!.textContent).toMatch(
      /Owes the shop Rs\s?500/,
    );
    cleanup();
    show(<FitterScreen api={api} id="f1" />);
    expect(await screen.findByText(/^Owes the shop Rs\s?500/)).toBeDefined();
    expect(screen.queryByText(/The shop owes/)).toBeNull();
  });
});

describe('Settings › Sales settings', () => {
  it('saves how old a bill may be to be corrected (W2-50), 0 to 3650 days', async () => {
    const f = fakeApi({
      'PUT /api/settings/sales': {
        status: 200,
        body: { labourApprovalLimit: 1000000, correctionWindowDays: 30 },
      },
    });
    show(<SalesSettingsScreen api={f.api} />);
    const days = await screen.findByLabelText<HTMLInputElement>(en.salesSettings.correctionDays);
    expect(days.value).toBe('90');
    fireEvent.change(days, { target: { value: '4000' } });
    expect(screen.getByText(en.salesSettings.problems.days)).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.salesSettings.save }).disabled).toBe(
      true,
    );
    fireEvent.change(days, { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: en.salesSettings.save }));
    await waitFor(() => expect(f.calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(f.calls.find((c) => c.method === 'PUT')!.body).toEqual({
      labourApprovalLimit: 1000000,
      correctionWindowDays: 30,
    });
  });

  it('saves the Labour Charges approval limit in paisa', async () => {
    const f = fakeApi({ 'PUT /api/settings/sales': { status: 200, body: { labourApprovalLimit: 500000 } } });
    show(<SalesSettingsScreen api={f.api} />);
    const limit = await screen.findByLabelText<HTMLInputElement>(en.salesSettings.labourLimit);
    expect(limit.value).toBe('10000');
    fireEvent.change(limit, { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: en.salesSettings.save }));
    await waitFor(() => expect(f.calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(f.calls.find((c) => c.method === 'PUT')!.body).toEqual({
      labourApprovalLimit: 500000,
      correctionWindowDays: 90,
    });
    expect(await screen.findByText(en.salesSettings.saved)).toBeDefined();
  });

  it('takes 0 (never ask) and refuses an amount that isn’t one', async () => {
    show(<SalesSettingsScreen api={fakeApi().api} />);
    const limit = await screen.findByLabelText(en.salesSettings.labourLimit);
    fireEvent.change(limit, { target: { value: 'abc' } });
    expect(screen.getByText(en.salesSettings.problems.amount)).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.salesSettings.save }).disabled).toBe(
      true,
    );
    fireEvent.change(limit, { target: { value: '0' } });
    expect(screen.queryByText(en.salesSettings.problems.amount)).toBeNull();
  });
});
