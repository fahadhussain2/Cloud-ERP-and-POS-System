import type { HeldBillListRow, HeldBillListView, HeldBillView } from '@erp/contracts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { href, parseHash, queryOf } from '../router';
import { notify, Toaster } from '../ui';
import { chooseValue } from '../ui/testing/choose';
import { PrintProvider } from './frame/ReportFrame';
import { HeldBillScreen } from './HeldBillScreen';
import { HeldBillsScreen } from './HeldBillsScreen';

// Held bills in the back office (W2-71, D-180): three views of one list, a page for each bill with its history, a
// Delete only an owner has, and Refresh in place of a list that loads itself.

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const plain = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');
const w = en.heldBills;
const NOW = '2026-12-29T12:30:00.000Z';
const OWNER = ['reports.view', 'pos.held.delete'];
const MANAGER = ['reports.view'];

const row = (over: Partial<HeldBillListRow> = {}): HeldBillListRow => ({
  id: 'h1',
  label: 'White Corolla',
  customer: null,
  walkinPhone: '03001234567',
  heldAt: '2026-12-29T11:50:00.000Z',
  heldBy: 'Bilal',
  heldOn: 'C01',
  items: 3,
  total: 1450000,
  pickListAt: '2026-12-29T11:50:05.000Z',
  open: null,
  billed: null,
  deleted: null,
  ...over,
});
const OPEN = row({
  id: 'h2',
  label: null,
  customer: { id: 'p1', code: 'KHAN', name: 'Khan Motors' },
  walkinPhone: null,
  pickListAt: null,
  open: { on: 'C02', by: 'Usman', at: '2026-12-29T12:20:00.000Z' },
});
const OLD = row({ id: 'h3', label: 'Suzuki van', heldAt: '2026-12-27T12:00:00.000Z', pickListAt: null });
const view = (over: Partial<HeldBillListView> = {}): HeldBillListView => ({
  money: MONEY,
  status: 'held',
  from: null,
  to: null,
  at: NOW,
  counters: ['C01', 'C02'],
  people: [{ id: 'u1', name: 'Bilal' }],
  rows: [row(), OPEN, OLD],
  truncated: false,
  totals: { count: 3, total: 4350000, takenOffValue: 0, billed: 0 },
  ...over,
});
const PERIOD = { from: '2026-12-01', to: '2026-12-31' };
const BILLED = view({
  status: 'billed',
  ...PERIOD,
  rows: [
    row({
      id: 'h4',
      total: 1960000,
      billed: {
        number: 'C02-S000412',
        at: '2026-12-29T12:10:00.000Z',
        on: 'C02',
        by: 'Usman',
        total: 1000000,
        takenOff: 2,
        takenOffValue: 960000,
      },
    }),
  ],
  totals: { count: 1, total: 1960000, takenOffValue: 960000, billed: 1000000 },
});
const DELETED = view({
  status: 'deleted',
  ...PERIOD,
  rows: [
    row({
      id: 'h5',
      deleted: {
        at: '2026-12-29T12:15:00.000Z',
        on: null,
        by: 'Alia',
        reason: 'other',
        note: 'Asked by phone',
      },
    }),
    row({
      id: 'h6',
      label: 'Alto',
      deleted: {
        at: '2026-12-29T12:16:00.000Z',
        on: 'C01',
        by: 'Alia',
        reason: 'held_by_mistake',
        note: null,
      },
    }),
  ],
});

type Answer = { status: number; body: unknown };
function fakeApi(answer: (method: string, path: string, body: unknown) => Answer) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    calls.push({ method, path, body });
    return Promise.resolve(answer(method, path, body));
  };
  return { api, calls };
}
const lists = (_m: string, path: string): Answer => {
  const status = new URL(path, 'http://x').searchParams.get('status');
  return { status: 200, body: status === 'billed' ? BILLED : status === 'deleted' ? DELETED : view() };
};
const show = (ui: ReactElement) =>
  render(
    <I18nextProvider i18n={i18n}>
      <PrintProvider value={{ shopName: 'Delux City Auto Corner', userName: 'Alia' }}>
        {ui}
        <Toaster />
      </PrintProvider>
    </I18nextProvider>,
  );
const untranslated = () =>
  document.body.textContent?.match(/\b(heldBills|reports|nav)\.[a-zA-Z][\w.-]*/g) ?? [];
const headers = async () =>
  within(await screen.findByRole('table', { name: en.nav.heldBills }))
    .getAllByRole('columnheader')
    .map((h) => plain(h.textContent))
    .filter(Boolean);
const cells = (name: RegExp) =>
  within(screen.getByRole('row', { name }))
    .getAllByRole('cell')
    .map((c) => plain(c.textContent));
const goTo = (hash: string) =>
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });

beforeEach(() => {
  localStorage.clear();
  window.location.hash = href.heldBills;
});
afterEach(() => {
  cleanup();
  act(() => notify.clear());
  vi.useRealTimers();
});

describe('the addresses', () => {
  it('the list and one of them', () => {
    expect(parseHash(href.heldBills)).toEqual({ screen: 'heldBills' });
    expect(parseHash(href.heldBill('h1'))).toEqual({ screen: 'heldBill', id: 'h1' });
  });
});

describe('Held bills', () => {
  it('lists what waits: who holds it, for how long, or which counter has it open', async () => {
    const { api } = fakeApi(lists);
    show(<HeldBillsScreen api={api} permissions={MANAGER} />);
    await screen.findByRole('link', { name: 'White Corolla' });
    expect(await headers()).toEqual([
      w.col.name,
      w.col.customer,
      w.col.heldAt,
      w.col.heldBy,
      w.col.items,
      w.col.total,
      w.col.pickList,
      w.col.status,
    ]);
    const first = cells(/White Corolla/);
    expect(first[1]).toBe('Walk-in, 03001234567');
    expect(first[3]).toBe('Bilal · C01');
    expect(first[5]).toContain('14,500');
    expect(first.slice(6)).toEqual(['Printed', 'Waiting 40 min']);
    // Without a name it goes by its customer.
    expect(cells(/Open on C02/).slice(0, 2)).toEqual(['Khan Motors', 'Khan Motors (KHAN)']);
    expect(cells(/Suzuki van/).slice(6)).toEqual(['—', 'Waiting 2 days']);
    expect(screen.getByRole('link', { name: 'White Corolla' }).getAttribute('href')).toBe(
      href.heldBill('h1'),
    );
    expect(screen.getByText(w.help.held)).toBeTruthy();
    expect(untranslated()).toEqual([]);
  });

  it('billed ones say what came off before, in amber when a pick list was printed, and link to the bill', async () => {
    window.location.hash = `${href.heldBills}?status=billed`;
    const { api, calls } = fakeApi(lists);
    show(<HeldBillsScreen api={api} permissions={OWNER} />);
    const bill = await screen.findByRole('link', { name: 'C02-S000412' });
    expect(bill.getAttribute('href')).toBe(href.bill('C02-S000412'));
    expect(await headers()).toEqual([
      w.col.name,
      w.col.customer,
      w.col.heldBy,
      w.col.totalHeld,
      w.col.takenOff,
      w.col.totalBilled,
      w.col.bill,
      w.col.billedAt,
    ]);
    const off = screen.getByText(/^2 parts, /);
    expect(plain(off.textContent)).toContain('9,600');
    expect(off.closest('[data-tone]')?.getAttribute('data-tone')).toBe('warn');
    expect(calls.at(-1)!.path).toContain('status=billed');
    expect(calls.at(-1)!.path).toContain('preset=thisMonth');
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
    expect(untranslated()).toEqual([]);
  });

  it('deleted ones say when, by whom and where, and why', async () => {
    window.location.hash = `${href.heldBills}?status=deleted`;
    const { api } = fakeApi(lists);
    show(<HeldBillsScreen api={api} permissions={OWNER} />);
    await screen.findByRole('link', { name: 'Alto' });
    expect(cells(/White Corolla/).slice(-2)).toEqual(['Alia · Back office', 'Other: Asked by phone']);
    expect(cells(/Alto/).slice(-2)).toEqual(['Alia · C01', w.reasons.held_by_mistake]);
  });

  it('sends each view only its own filters', async () => {
    window.location.hash = `${href.heldBills}?pickList=printed&counter=C01`;
    const { api, calls } = fakeApi(lists);
    show(<HeldBillsScreen api={api} permissions={MANAGER} />);
    await screen.findByRole('link', { name: 'White Corolla' });
    const query = () => Object.fromEntries(new URL(calls.at(-1)!.path, 'http://x').searchParams);
    expect(query()).toEqual({ status: 'held', pickList: 'printed', counter: 'C01' });
    await chooseValue(w.filter.status, 'billed');
    await screen.findByRole('link', { name: 'C02-S000412' });
    expect(queryOf(window.location.hash).get('status')).toBe('billed');
    expect(query()).toMatchObject({ status: 'billed', counter: 'C01' });
    expect(query()).not.toHaveProperty('pickList');
  });

  it('never loads again by itself; Refresh does, keeping the filters, and says when it was read', async () => {
    const { api, calls } = fakeApi(lists);
    show(<HeldBillsScreen api={api} permissions={MANAGER} />);
    await screen.findByRole('link', { name: 'White Corolla' });
    expect(screen.getByText(/^Updated /)).toBeTruthy();
    vi.useFakeTimers();
    act(() => void vi.advanceTimersByTime(30 * 60_000));
    vi.useRealTimers();
    expect(calls).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: w.refresh }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]!.path).toBe(calls[0]!.path);
  });
});

describe('Delete', () => {
  const ask = async (answer: Answer = { status: 200, body: { id: 'h1' } }) => {
    const fake = fakeApi((m, path) => (m === 'POST' ? answer : lists(m, path)));
    show(<HeldBillsScreen api={fake.api} permissions={OWNER} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete White Corolla' }));
    const dialog = within(await screen.findByRole('dialog', { name: w.delete.title }));
    return { ...fake, dialog, posts: () => fake.calls.filter((c) => c.method === 'POST') };
  };
  const press = (dialog: Awaited<ReturnType<typeof ask>>['dialog']) =>
    fireEvent.click(dialog.getByRole('button', { name: w.delete.action }));

  it('is an owner’s, and never for a bill a counter has open', async () => {
    const { api } = fakeApi(lists);
    const { unmount } = show(<HeldBillsScreen api={api} permissions={MANAGER} />);
    await screen.findByRole('link', { name: 'White Corolla' });
    expect(screen.queryByRole('button', { name: /^Delete / })).toBeNull();
    unmount();
    show(<HeldBillsScreen api={api} permissions={OWNER} />);
    await screen.findByRole('link', { name: 'White Corolla' });
    expect(
      screen.getAllByRole('button', { name: /^Delete / }).map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Delete White Corolla', 'Delete Suzuki van']);
  });

  it('asks for a reason, warns about the pick list, and reads the list again', async () => {
    const { dialog, posts, calls } = await ask();
    expect(dialog.getByText(w.delete.pickList)).toBeTruthy();
    press(dialog);
    expect(dialog.getByText(w.delete.reasonRequired)).toBeTruthy();
    expect(posts()).toEqual([]);
    await chooseValue(w.delete.reason, 'customer_did_not_return');
    press(dialog);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts()).toEqual([
      {
        method: 'POST',
        path: '/api/held-bills/h1/delete',
        body: { reason: 'customer_did_not_return', note: null },
      },
    ]);
    expect(await screen.findByText('White Corolla deleted. It is under Status: Deleted.')).toBeTruthy();
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2));
  });

  it('Other needs a note', async () => {
    const { dialog, posts } = await ask();
    await chooseValue(w.delete.reason, 'other');
    press(dialog);
    expect(dialog.getByText(w.delete.noteRequired)).toBeTruthy();
    fireEvent.change(dialog.getByLabelText(w.delete.note), { target: { value: '  Asked by phone ' } });
    press(dialog);
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]!.body).toEqual({ reason: 'other', note: 'Asked by phone' });
  });

  it('says why the server refused, and reads the list again', async () => {
    const { dialog, calls } = await ask({
      status: 409,
      body: { error: 'held_open', on: 'C02', by: 'Usman' },
    });
    await chooseValue(w.delete.reason, 'held_by_mistake');
    press(dialog);
    expect(await screen.findByText('Not deleted: it is open on C02 (Usman).')).toBeTruthy();
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays open when the server can’t be reached', async () => {
    const { dialog } = await ask({ status: 500, body: null });
    await chooseValue(w.delete.reason, 'held_by_mistake');
    press(dialog);
    expect(await screen.findByText(w.delete.failed)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('One held bill', () => {
  const event = (over: Partial<HeldBillView['history'][number]>): HeldBillView['history'][number] => ({
    id: 'e1',
    kind: 'held',
    at: '2026-12-29T11:50:00.000Z',
    by: 'Bilal',
    on: 'C01',
    again: false,
    tookOver: false,
    approvedBy: null,
    refused: false,
    takenOff: [],
    number: null,
    total: null,
    reason: null,
    note: null,
    ...over,
  });
  const ONE: HeldBillView = {
    money: MONEY,
    shopName: 'Delux City Auto Corner',
    at: NOW,
    bill: row(),
    tier: 'Retail',
    lastRecalled: { at: '2026-12-29T12:00:00.000Z', by: 'Usman', on: 'C02' },
    lines: [
      {
        itemId: 'i1',
        code: 'H4-BULB',
        name: 'HEAD LAMP BULB H4',
        bin: 'A-12',
        unit: 'PCS',
        qty: 2000,
        unitPrice: 65000,
        rate: 65000,
        discount: null,
        amount: 130000,
      },
      {
        itemId: 'i2',
        code: 'PAD-01',
        name: 'BRAKE PAD',
        bin: null,
        unit: 'SET',
        qty: 1000,
        unitPrice: 1200000,
        rate: 1200000,
        discount: null,
        amount: 1200000,
      },
    ],
    labour: [{ fitter: 'Ustad Rafiq', amount: 120000 }],
    figures: { subtotal: 1450000, returned: 0, discount: 0, rounding: 0 },
    other: 0,
    total: 1450000,
    prices: [{ itemId: 'i1', code: 'H4-BULB', name: 'HEAD LAMP BULB H4', was: 65000, now: 70000 }],
    history: [
      event({}),
      event({ id: 'e2', kind: 'pick_list' }),
      event({ id: 'e3', kind: 'recalled', at: '2026-12-29T12:00:00.000Z', by: 'Usman', on: 'C02' }),
      event({
        id: 'e4',
        at: '2026-12-29T12:05:00.000Z',
        by: 'Usman',
        on: 'C02',
        again: true,
        takenOff: [
          {
            kind: 'item',
            code: 'H4-BULB',
            name: 'HEAD LAMP BULB H4',
            unit: 'PCS',
            before: 3000,
            after: 2000,
            value: 65000,
          },
        ],
      }),
    ],
  };
  const page = (body: unknown, permissions = OWNER, status = 200) => {
    const fake = fakeApi((m) => (m === 'POST' ? { status: 200, body: { id: 'h1' } } : { status, body }));
    show(<HeldBillScreen api={fake.api} id="h1" permissions={permissions} />);
    return fake;
  };

  it('is a sheet marked as no bill, with its lines, its racks and its total', async () => {
    page(ONE);
    const sheet = within(await screen.findByRole('article', { name: 'Held bill, White Corolla' }));
    expect(sheet.getByText(w.sheet.notABill)).toBeTruthy();
    expect(sheet.getByText('C01 · Retail price')).toBeTruthy();
    const lines = within(sheet.getByRole('table', { name: w.sheet.lines })).getAllByRole('row');
    expect(
      within(lines[1]!)
        .getAllByRole('cell')
        .map((c) => plain(c.textContent))
        .slice(1, 6),
    ).toEqual(['H4-BULB', 'HEAD LAMP BULB H4', 'A-12', '2', 'PCS']);
    expect(within(lines[2]!).getByText(w.sheet.noRack)).toBeTruthy();
    expect(sheet.getByText('Labour Charges, Ustad Rafiq')).toBeTruthy();
    expect(sheet.queryByText(w.sheet.other)).toBeNull();
    expect(sheet.getByText(w.sheet.notSold)).toBeTruthy();
    expect(untranslated()).toEqual([]);
  });

  // The figures of the counter's list with prices (W2-73, D-182), on the screen and on paper.
  const totalsOf = () =>
    [...[...screen.getByRole('article').querySelectorAll('dl')].at(-1)!.children].map((d) =>
      [...d.children].map((c) => plain(c.textContent)),
    );
  const cellsOf = () =>
    within(screen.getByRole('table', { name: w.sheet.lines }))
      .getAllByRole('row')
      .map((r) => [...r.children].map((c) => plain(c.textContent)).slice(6));

  it('shows each discount as the counter’s list does, and calls the total estimated', async () => {
    page({
      ...ONE,
      lines: [ONE.lines[0]!, { ...ONE.lines[1]!, rate: 1250000, discount: 50000 }],
      figures: { subtotal: 1450000, returned: -62000, discount: -25050, rounding: 50 },
      other: -87000,
      total: 1363000,
    });
    await screen.findByRole('article');
    expect(cellsOf()).toEqual([
      ['Rate', 'Disc', 'Amount'],
      ['Rs 650', '', 'Rs 1,300'],
      ['Rs 12,500', 'Rs 500', 'Rs 12,000'],
    ]);
    expect(totalsOf()).toEqual([
      ['Labour Charges, Ustad Rafiq', 'Rs 1,200'],
      ['Subtotal', 'Rs 14,500'],
      ['Returned', '-Rs 620'],
      ['Discount', '-Rs 250.50'],
      ['Rounding', 'Rs 0.50'],
      ['Estimated total', 'Rs 13,630'],
    ]);
    expect(untranslated()).toEqual([]);
  });

  it('has no Disc column, Discount, Returned or Rounding without one; over, its total is no estimate', async () => {
    page(ONE);
    await screen.findByRole('article');
    expect(cellsOf()[0]).toEqual(['Rate', 'Amount']);
    expect(totalsOf().slice(1)).toEqual([
      ['Subtotal', 'Rs 14,500'],
      ['Estimated total', 'Rs 14,500'],
    ]);
    for (const bill of [BILLED.rows[0]!, DELETED.rows[0]!]) {
      cleanup();
      page({ ...ONE, bill });
      await screen.findByRole('article');
      expect(totalsOf().at(-1)).toEqual(['Total', 'Rs 14,500']);
    }
  });

  it('a hold whose copy the server can’t read shows as before: what is off or back in one line', async () => {
    page({ ...ONE, figures: null, other: -5000, total: 1445000 });
    await screen.findByRole('article');
    expect(totalsOf()).toEqual([
      ['Items', 'Rs 13,300'],
      ['Labour Charges, Ustad Rafiq', 'Rs 1,200'],
      [w.sheet.other, '-Rs 50'],
      ['Estimated total', 'Rs 14,450'],
    ]);
  });

  it('says which prices changed, and what came off after the pick list was printed', async () => {
    page(ONE);
    const prices = within(await screen.findByRole('region', { name: w.sheet.prices }));
    expect(plain(prices.getByText('H4-BULB').closest('li')!.textContent)).toMatch(/650.*700/);
    const story = within(screen.getByRole('region', { name: w.sheet.history }));
    expect(story.getByText('Recalled on C02')).toBeTruthy();
    expect(story.getByText('1 part taken off')).toBeTruthy();
    expect(story.getByText('HEAD LAMP BULB H4: 3 PCS, now 2')).toBeTruthy();
    expect(story.getByText(w.event.heldAgain)).toBeTruthy();
    expect(story.getByText(w.sheet.checkShelf)).toBeTruthy();
  });

  it('gives an owner Delete while it waits, and nobody once a counter has it or it is over', async () => {
    const button = () => screen.queryByRole('button', { name: w.delete.action });
    page(ONE);
    await screen.findByRole('article');
    expect(button()).toBeTruthy();
    cleanup();
    page(ONE, MANAGER);
    await screen.findByRole('article');
    expect(button()).toBeNull();
    for (const bill of [OPEN, BILLED.rows[0]!, DELETED.rows[0]!]) {
      cleanup();
      page({ ...ONE, bill });
      await screen.findByRole('article');
      expect(button()).toBeNull();
    }
  });

  it('a billed one names its bill; a deleted one says nothing was sold', async () => {
    page({ ...ONE, bill: BILLED.rows[0]!, prices: [] });
    const link = await screen.findByRole('link', { name: 'C02-S000412' });
    expect(link.getAttribute('href')).toBe(href.bill('C02-S000412'));
    expect(screen.queryByRole('region', { name: w.sheet.prices })).toBeNull();
    cleanup();
    page({ ...ONE, bill: DELETED.rows[0]!, prices: [] });
    expect(await screen.findByText(w.sheet.wasDeleted)).toBeTruthy();
  });

  it('says so when there is no such held bill', async () => {
    page({ error: 'not_found' }, OWNER, 404);
    expect(await screen.findByText(w.sheet.notFound)).toBeTruthy();
    goTo(href.heldBills);
  });
});
