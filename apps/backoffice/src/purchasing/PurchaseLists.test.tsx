import type { DocumentRow, PurchasingLookups } from '@erp/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { href, queryOf } from '../router';
import { PrintProvider } from '../reports/frame/ReportFrame';
import { chooseValue } from '../ui/testing/choose';
import { findList } from '../ui/testing/lists';
import { ReceiptsScreen, ReturnsScreen } from './PurchaseLists';

// The goods receipts and purchase returns lists on the report frame (W2-44 part D, D-154): one Dates button from This
// month, Supplier and Status, one search (the server's), the drafts first, the count and total of the posted ones in
// the totals row, CSV and Print, and the loading states of part A.

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const plain = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');
const p = en.purchasing;

const LOOKUPS: PurchasingLookups = {
  locations: [{ id: 'shop', code: 'SHOP', name: 'Shop' }],
  bankAccounts: [],
  suppliers: [
    { id: 's1', code: '0210', name: 'Naveed Glass' },
    { id: 's2', code: '0311', name: 'Bilal Autos' },
  ],
  live: true,
  money: MONEY,
  can: { receive: true, payByBank: false, amend: false, amendReturn: false },
  lockDate: null,
  today: '2026-11-06',
};
const row = (over: Partial<DocumentRow>): DocumentRow => ({
  id: 'r',
  number: null,
  status: 'posted',
  supplierName: 'Naveed Glass',
  date: '2026-11-06',
  billNo: 'INV-4471',
  amount: 1340100,
  cancelled: false,
  ...over,
});
const RECEIPTS = {
  money: MONEY,
  from: '2026-11-01',
  to: '2026-11-30',
  receipts: [
    row({ id: 'd1', number: null, status: 'draft', billNo: 'NT-990', date: '2026-08-01', amount: 10000 }),
    row({ id: 'r2', number: 'GR000006-1', supplierName: 'Bilal Autos', amount: 270200, cancelled: true }),
    row({ id: 'r1', number: 'GR000002-1', date: '2026-11-03' }),
  ],
  total: { count: 1, amount: 1340100 },
};
const RETURNS = {
  money: MONEY,
  from: '2026-11-01',
  to: '2026-11-30',
  returns: [
    row({ id: 'p1', number: 'PR000001', billNo: null, amount: 375000, cancelled: true }),
    row({ id: 'p3', number: 'PR000002-1', billNo: null, amount: 125000 }),
  ],
  total: { count: 1, amount: 125000 },
};

function fakeApi(answers: Record<string, unknown>) {
  const calls: string[] = [];
  const api: Api = (method, path) => {
    calls.push(path);
    const key = `${method} ${path.split('?')[0]}`;
    return Promise.resolve(
      key in answers ? { status: 200, body: answers[key] } : { status: 500, body: { error: 'internal' } },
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
const headers = (table: HTMLElement) =>
  within(table)
    .getAllByRole('columnheader')
    .map((h) => plain(h.textContent));
const untranslated = () =>
  document.body.textContent?.match(/\b(purchasing|reports|nav)\.[a-zA-Z][\w.-]*/g) ?? [];
const ANSWERS = { 'GET /api/purchasing/lookups': LOOKUPS, 'GET /api/purchasing/receipts': RECEIPTS };

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
});
afterEach(cleanup);

describe('Goods receipts', () => {
  it('opens on This month, drafts first, a cancelled one marked, the posted ones counted in the totals row', async () => {
    window.location.hash = href.receipts;
    const { api, calls } = fakeApi(ANSWERS);
    show(<ReceiptsScreen api={api} />);
    const table = await findList({ name: p.receipts.title });
    expect(calls).toContain('/api/purchasing/receipts?preset=thisMonth');
    expect(headers(table)).toEqual([
      p.fields.number,
      p.fields.supplier,
      p.fields.date,
      p.fields.billNo,
      p.fields.amount,
    ]);
    const rows = within(table).getAllByRole('row').slice(1, 4);
    // The draft first, though it is from August: unfinished work.
    expect(plain(rows[0]!.textContent)).toContain(p.draft);
    expect(within(rows[0]!).getByRole('link').getAttribute('href')).toBe(href.receipt('d1'));
    const cancelled = within(table).getByRole('link', { name: 'GR000006-1' }).closest('tr')!;
    expect(within(cancelled).getByText(p.amend.cancelled)).toBeTruthy();
    expect(plain(cancelled.textContent)).toMatch(/Rs\s?2,702/);
    // Its reason is on its page (W2-33).
    expect(cancelled.textContent).not.toContain('Reason');
    expect(
      plain(within(table).getByRole('link', { name: 'GR000002-1' }).closest('tr')!.textContent),
    ).not.toMatch(/Cancel/);
    // The posted ones that stand: their count first, their total under Amount.
    const foot = within(table).getByLabelText(en.reports.frame.figures);
    expect(plain(foot.textContent)).toContain(p.list.countReceipts);
    expect(plain(within(foot).getAllByRole('cell').at(-1)!.textContent)).toMatch(/Rs\s?13,401/);
    expect(screen.getByRole('link', { name: p.receipts.add }).getAttribute('href')).toBe(href.receipt('new'));
    expect(screen.getByRole('link', { name: en.reports.frame.csv }).getAttribute('href')).toContain(
      '/api/purchasing/receipts?preset=thisMonth&format=csv',
    );
    expect(untranslated()).toEqual([]);
  });

  it('puts the supplier, the status and the search in the address and asks the server', async () => {
    window.location.hash = href.receipts;
    const { api, calls } = fakeApi(ANSWERS);
    show(<ReceiptsScreen api={api} />);
    await findList({ name: p.receipts.title });
    await chooseValue(p.fields.supplier, 's1');
    await chooseValue(p.list.status, 'draft');
    fireEvent.change(screen.getByRole('searchbox', { name: p.list.searchReceipts }), {
      target: { value: ' NT-990 ' },
    });
    await waitFor(() =>
      expect(Object.fromEntries(queryOf(window.location.hash))).toEqual({
        preset: 'thisMonth',
        supplier: 's1',
        status: 'draft',
        q: 'NT-990',
      }),
    );
    await waitFor(() =>
      expect(calls).toContain('/api/purchasing/receipts?preset=thisMonth&q=NT-990&status=draft&supplier=s1'),
    );
  });

  it('offers Any, Draft, Posted and Cancelled', async () => {
    window.location.hash = href.receipts;
    show(<ReceiptsScreen api={fakeApi(ANSWERS).api} />);
    await findList({ name: p.receipts.title });
    fireEvent.keyDown(screen.getByRole('combobox', { name: p.list.status }), { key: 'Enter' });
    const list = await screen.findByRole('listbox');
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => plain(o.textContent)),
    ).toEqual([p.list.any, p.draft, p.list.posted, p.amend.cancelled]);
  });

  it('a failed load says so, with Try again, not "Nothing here yet"', async () => {
    window.location.hash = href.receipts;
    show(<ReceiptsScreen api={fakeApi({ 'GET /api/purchasing/lookups': LOOKUPS }).api} />);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('button', { name: en.app.tryAgain })).toBeTruthy();
    expect(screen.queryByText(p.receipts.empty)).toBeNull();
  });
});

describe('Purchase returns', () => {
  it('lists the returns without a bill number column, the cancelled one marked, and counts the posted ones', async () => {
    window.location.hash = href.purchaseReturns;
    const { api, calls } = fakeApi({
      'GET /api/purchasing/lookups': LOOKUPS,
      'GET /api/purchasing/returns': RETURNS,
    });
    show(<ReturnsScreen api={api} />);
    const table = await findList({ name: p.returns.title });
    expect(calls).toContain('/api/purchasing/returns?preset=thisMonth');
    expect(headers(table)).toEqual([p.fields.number, p.fields.supplier, p.fields.date, p.fields.amount]);
    const cancelled = within(table).getByRole('link', { name: 'PR000001' }).closest('tr')!;
    expect(within(cancelled).getByText(p.amend.cancelled)).toBeTruthy();
    expect(
      plain(within(table).getByRole('link', { name: 'PR000002-1' }).closest('tr')!.textContent),
    ).not.toMatch(/Cancel/);
    expect(plain(within(table).getByLabelText(en.reports.frame.figures).textContent)).toContain(
      p.list.countReturns,
    );
    expect(screen.getByRole('searchbox', { name: p.list.searchReturns })).toBeTruthy();
    expect(screen.getByRole('link', { name: p.returns.add }).getAttribute('href')).toBe(
      href.purchaseReturn('new'),
    );
    expect(untranslated()).toEqual([]);
  });
});
