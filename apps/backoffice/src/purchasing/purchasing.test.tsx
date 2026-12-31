import type { PurchasingLookups, ReceiptView, ReturnView, SupplierDetail, SupplierRow } from '@erp/contracts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { href, navigate } from '../router';
import { formatDateTime, notify, Toaster } from '../ui';
import { chooseOption } from '../ui/testing/choose';
import { ReceiptScreen } from './ReceiptScreen';
import { ReturnScreen } from './ReturnScreen';
import { SupplierScreen, SuppliersScreen } from './SuppliersScreen';

// The purchasing screens (W1-16) over a fake API: a receipt checked against the bill as you type (the difference,
// line warnings, Post waiting until it matches), the supplier's ledger with its running balance, and Pay by bank only
// for those who may (owner answer 2).

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
/** The shop's business date, from the API (W2-05). */
const TODAY = '2026-11-19';
const lookups = (over: Partial<PurchasingLookups> = {}): PurchasingLookups => ({
  locations: [
    { id: 'shop', code: 'SHOP', name: 'Shop' },
    { id: 'godown', code: 'GODOWN', name: 'Godown' },
  ],
  bankAccounts: [{ id: 'hbl', code: 'hbl', name: 'Bank: HBL' }],
  suppliers: [{ id: 's1', code: '0210', name: 'Naveed Glass' }],
  live: false,
  money: MONEY,
  can: { receive: true, payByBank: false, amend: false, amendReturn: false },
  lockDate: null,
  today: TODAY,
  ...over,
});
const DRAFT: ReceiptView = {
  receipt: {
    id: 'r1',
    number: null,
    status: 'draft',
    supplierId: 's1',
    supplierName: 'Naveed Glass',
    billNo: 'INV-4471',
    billDate: '2026-11-05',
    receivedOn: '2026-11-06',
    locationId: 'shop',
    paidFrom: null,
    billDiscount: 0,
    billTotal: 1340000,
    total: null,
    dueDate: null,
    notes: null,
    rowVersion: '3',
    postedAt: null,
    version: 0,
    cancelled: false,
    amendReason: null,
    replaces: null,
    replacedBy: null,
    openAmendment: null,
    createdBy: null,
  },
  lines: [
    {
      id: 'l1',
      lineNo: 1,
      itemId: 'i1',
      code: 'ABEA001',
      name: 'ADJUSTER BEARING SALOON',
      qty: 10000,
      unitCost: 125000,
      lineDiscount: 0,
      value: null,
      netUnitCost: null,
      allowsFraction: false,
      lastCost: 100000,
      retail: 160000,
      returnable: null,
      unit: 'PCS',
      onHand: 14000,
    },
    {
      id: 'l2',
      lineNo: 2,
      itemId: 'i2',
      code: 'ABEA002',
      name: 'ADJUSTER BEARING EVERY',
      qty: 2000,
      unitCost: 45050,
      lineDiscount: 0,
      value: null,
      netUnitCost: null,
      allowsFraction: false,
      lastCost: null,
      retail: null,
      returnable: null,
      unit: 'PCS',
      onHand: -3000,
    },
  ],
  changes: null,
  check: { problems: [], warnings: [], total: null, difference: null },
  document: {
    supplierCode: '0210',
    sheet: { shopName: 'Delux Autos', headerLines: [] },
    createdAt: '2026-11-06T09:00:00Z',
    postedBy: null,
    journal: null,
    account: null,
    returns: [],
  },
};
const LEDGER: SupplierDetail = {
  supplier: {
    id: 's1',
    code: '0210',
    name: 'Naveed Glass',
    phones: [],
    termsDays: 30,
    labelAbbr: 'NG',
    status: 'active',
    balance: 1090100,
    contactPerson: null,
    address: null,
    city: null,
    notes: null,
    rowVersion: '5',
    deletable: false,
  },
  balance: 1090100,
  ledger: [
    {
      entryDate: '2026-11-06',
      dueDate: '2026-12-05',
      kind: 'goods_receipt',
      sourceId: 'r1',
      number: 'GR000001',
      amount: 1340100,
      balance: 1340100,
      place: null,
    },
    {
      entryDate: '2026-11-06',
      dueDate: '2026-11-06',
      kind: 'purchase_return',
      sourceId: 'p1',
      number: 'PR000001',
      amount: -250000,
      balance: 1090100,
      place: null,
    },
  ],
};

function fakeApi(l: PurchasingLookups, answers: Record<string, { status: number; body: unknown }> = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path.split('?')[0]}`;
    if (answers[key]) return Promise.resolve(answers[key]);
    if (key === 'GET /api/purchasing/lookups') return Promise.resolve({ status: 200, body: l });
    if (key === 'GET /api/purchasing/receipts/r1') return Promise.resolve({ status: 200, body: DRAFT });
    if (key === 'GET /api/purchasing/suppliers/s1') return Promise.resolve({ status: 200, body: LEDGER });
    return Promise.resolve({ status: 200, body: { rowVersion: '4' } });
  };
  return { api, calls };
}

// With the frame's toasts (W2-12, owner answer 6), which start empty for each test.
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

describe('a goods receipt', () => {
  // W2-16: the difference sits in the bar at the bottom of the window; Post stays clickable, and with problems it
  // sends nothing, marks them at their field and puts the cursor on the first (owner, 2026-11-28).
  it('shows the difference from the printed total in the bar, and Post sends nothing until it matches', async () => {
    const f = fakeApi(lookups());
    show(<ReceiptScreen api={f.api} id="r1" />);
    const bar = await screen.findByRole('region', { name: en.purchasing.bar });
    // 10 × 1,250 + 2 × 450.50 = 13,401; the bill says 13,400.
    expect(within(bar).getByRole('status').textContent).toMatch(/-Rs\s?1/);
    const post = screen.getByRole<HTMLButtonElement>('button', { name: en.purchasing.post });
    expect(post.disabled).toBe(false);
    fireEvent.click(post);
    const total = screen.getByLabelText(en.purchasing.fields.billTotal);
    expect(total.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(total.getAttribute('aria-describedby')!)!.textContent).toBe(
      en.purchasing.problems.total_mismatch,
    );
    expect(document.activeElement).toBe(total);
    expect(within(bar).getByText('1 to fix before posting')).toBeDefined();
    expect(f.calls.some((c) => c.method !== 'GET')).toBe(false);
    fireEvent.change(total, { target: { value: '13401' } });
    expect(within(bar).getByRole('status').textContent).toContain(en.purchasing.totals.matches);
    expect(total.getAttribute('aria-invalid')).toBeNull();
  });

  it('shows the last cost under the unit cost, and how far it moved when more than 10 %', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    // Line 1: 1,250 against a last cost of 1,000.
    const cost = await screen.findByLabelText('Unit cost of line 1');
    const note = document.getElementById(cost.getAttribute('aria-describedby')!.split(' ')[0]!)!;
    expect(note.textContent).toMatch(/^Last Rs\s?1,000 · 25 % up$/);
  });

  it('saves the draft with the row version, then posts it', async () => {
    const f = fakeApi(lookups(), {
      'POST /api/purchasing/receipts/r1/post': { status: 200, body: { number: 'GR000001' } },
    });
    show(<ReceiptScreen api={f.api} id="r1" />);
    fireEvent.change(await screen.findByLabelText(en.purchasing.fields.billTotal), {
      target: { value: '13401' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    await waitFor(() =>
      expect(f.calls.some((c) => c.path === '/api/purchasing/receipts/r1/post')).toBe(true),
    );
    expect(f.calls.find((c) => c.method === 'PUT')).toMatchObject({
      body: {
        rowVersion: '3',
        billTotal: 1340100,
        lines: [
          { itemId: 'i1', qty: 10000, unitCost: 125000 },
          { itemId: 'i2', qty: 2000, unitCost: 45050 },
        ],
      },
    });
    expect(f.calls.find((c) => c.path.endsWith('/post'))!.body).toEqual({ rowVersion: '4' });
  });

  // W2-51 (D-160): paid from the safe below its balance in the books, Post asks once, then posts anyway.
  it('asks before a receipt paid from the safe takes it below zero, then posts anyway', async () => {
    const f = fakeApi(lookups(), {
      'POST /api/purchasing/receipts/r1/post': {
        status: 409,
        body: { error: 'safe_below_zero', balance: 0 },
      },
    });
    show(<ReceiptScreen api={f.api} id="r1" />);
    fireEvent.change(await screen.findByLabelText(en.purchasing.fields.billTotal), {
      target: { value: '13401' },
    });
    await chooseOption(en.purchasing.fields.paid, 'Paid from Cash in safe');
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    const ask = await screen.findByRole('dialog', { name: en.purchasing.receipts.safeTitle });
    expect(within(ask).getByText(/The books show Rs\s?0 in the safe/)).toBeDefined();
    expect(f.calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ paidFrom: 'safe' });
    fireEvent.click(within(ask).getByRole('button', { name: en.purchasing.receipts.postAnyway }));
    await waitFor(() => expect(f.calls.filter((c) => c.path.endsWith('/post'))).toHaveLength(2));
    expect(f.calls.filter((c) => c.path.endsWith('/post')).map((c) => c.body)).toEqual([
      { rowVersion: '4' },
      { rowVersion: '4', allowSafeBelowZero: true },
    ]);
  });

  // W2-16: the note is in the Paid dropdown, where someone looking for Cash finds it, not a line on every receipt.
  it('says a cash bill is paid at the desk, in the Paid dropdown, with no go-live notice (D-113)', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    const paid = await screen.findByRole('combobox', { name: en.purchasing.fields.paid });
    expect(screen.queryByText(en.purchasing.receipts.cashNote)).toBeNull();
    fireEvent.keyDown(paid, { key: 'ArrowDown' });
    const list = await screen.findByRole('listbox');
    expect(within(list).getByText(en.purchasing.receipts.cashNote)).toBeDefined();
    expect(screen.queryByText(/legacy app/i)).toBeNull();
  });

  // Owner's review of W1-19: a receipt with nothing on its lines isn't saved.
  it('refuses to save a new receipt with no item on any line', async () => {
    const f = fakeApi(lookups());
    show(<ReceiptScreen api={f.api} id="new" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.saveDraft }));
    expect(await screen.findByText(en.purchasing.errors.empty_draft)).toBeDefined();
    expect(f.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  // Owner's review of W1-19: a receipt received in a locked month is greyed out before Post, so Post can't leave a
  // surprise draft. Save draft still keeps what was typed.
  // W2-16: Post stays clickable; it sends nothing while the date can't post, and puts the cursor on the date.
  it('says why and posts nothing when Received on is on or before the lock date', async () => {
    const f = fakeApi(lookups({ lockDate: '2026-11-06' }));
    show(<ReceiptScreen api={f.api} id="r1" />);
    fireEvent.change(await screen.findByLabelText(en.purchasing.fields.billTotal), {
      target: { value: '13401' },
    });
    expect(screen.getByText('The books are locked up to 2026-11-06. Pick a later date.')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    expect(document.activeElement).toBe(screen.getByLabelText(en.purchasing.fields.receivedOn));
    expect(f.calls.some((c) => c.method !== 'GET')).toBe(false);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.purchasing.saveDraft }).disabled).toBe(
      false,
    );
    fireEvent.change(screen.getByLabelText(en.purchasing.fields.receivedOn), {
      target: { value: '07/11/2026' },
    });
    expect(screen.queryByText('The books are locked up to 2026-11-06. Pick a later date.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    await waitFor(() => expect(f.calls.some((c) => c.path.endsWith('/post'))).toBe(true));
  });

  // Owner's staging test of W1-19: a receipt received in a locked month said "Something went wrong".
  it('says the books are locked when Post is refused for the date', async () => {
    const f = fakeApi(lookups(), {
      'POST /api/purchasing/receipts/r1/post': {
        status: 409,
        body: { error: 'date_locked', lockDate: '2026-10-31' },
      },
    });
    show(<ReceiptScreen api={f.api} id="r1" />);
    fireEvent.change(await screen.findByLabelText(en.purchasing.fields.billTotal), {
      target: { value: '13401' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    expect(
      await screen.findByText('The books are locked up to 2026-10-31. Pick a later date.'),
    ).toBeDefined();
  });

  // A new receipt is saved, refused, then opened at its own address: the refusal must still show there.
  it('keeps the refusal when a new receipt opens at its own address', async () => {
    navigate(href.receipt('r1'), 'The books are locked up to 2026-10-31. Pick a later date.');
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    expect(
      await screen.findByText('The books are locked up to 2026-10-31. Pick a later date.'),
    ).toBeDefined();
  });
});

describe('a supplier', () => {
  it('shows the ledger with its running balance, and Pay by bank only with acc.payment.create', async () => {
    const f = fakeApi(lookups());
    show(<SupplierScreen api={f.api} id="s1" />);
    const ledger = await screen.findByRole('table', { name: en.purchasing.ledger.title });
    expect(within(ledger).getByText('GR000001')).toBeDefined();
    expect(within(ledger).getAllByText(/Rs\s?10,901/).length).toBe(1);
    expect(screen.queryByRole('button', { name: en.purchasing.pay.action })).toBeNull();
    cleanup();
    show(
      <SupplierScreen
        api={
          fakeApi(lookups({ can: { receive: false, payByBank: true, amend: false, amendReturn: false } })).api
        }
        id="s1"
      />,
    );
    expect(await screen.findByRole('button', { name: en.purchasing.pay.action })).toBeDefined();
  });

  // W2-58 (the owner, on staging): the safe read "Paid by bank", a reversal "Entry journal_voucher".
  it('says where each payment came from, and names a reversal by its voucher', async () => {
    const line = {
      entryDate: '2026-11-07',
      dueDate: '2026-11-07',
      sourceId: 'x',
      balance: 0,
      place: null,
    };
    const ledger = [
      { ...line, kind: 'supplier_payment', number: 'SP000003', amount: -895000, place: 'Cash in safe' },
      { ...line, kind: 'supplier_payment', number: 'SP000004', amount: -100000, place: 'Wallet: JazzCash' },
      { ...line, kind: 'journal_voucher', number: 'JV000001', amount: 895000 },
      { ...line, kind: 'cash_movement', number: 'D01-M000001', amount: -5000 },
    ];
    const f = fakeApi(lookups(), {
      'GET /api/purchasing/suppliers/s1': { status: 200, body: { ...LEDGER, ledger } },
    });
    show(<SupplierScreen api={f.api} id="s1" />);
    const table = await screen.findByRole('table', { name: en.purchasing.ledger.title });
    const documents = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((r) => within(r).getAllByRole('cell')[1]!.textContent);
    expect(documents).toEqual([
      'Paid from Cash in safe SP000003',
      'Paid from Wallet: JazzCash SP000004',
      'Voucher JV000001',
      'Paid at the desk D01-M000001',
    ]);
  });

  it('pays by bank with the amount in paisa', async () => {
    const f = fakeApi(
      lookups({ can: { receive: false, payByBank: true, amend: false, amendReturn: false } }),
      {
        'POST /api/purchasing/payments': { status: 201, body: { id: 'p9', number: 'SP000001' } },
      },
    );
    show(<SupplierScreen api={f.api} id="s1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.pay.action }));
    fireEvent.change(screen.getByLabelText(en.purchasing.pay.amount), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.pay.confirm }));
    expect(await screen.findByText('SP000001 recorded.')).toBeDefined();
    expect(f.calls.find((c) => c.method === 'POST')!.body).toMatchObject({
      supplierId: 's1',
      paidFrom: 'hbl',
      amount: 500000,
    });
  });

  // W2-51 (D-160): from the safe, never the drawer; below the safe's balance in the books it asks once.
  it('pays a supplier from the safe, says the drawer is the desk, and asks once below zero', async () => {
    const f = fakeApi(
      lookups({ can: { receive: false, payByBank: true, amend: false, amendReturn: false } }),
      {
        'POST /api/purchasing/payments': { status: 409, body: { error: 'safe_below_zero', balance: 0 } },
      },
    );
    show(<SupplierScreen api={f.api} id="s1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.pay.action }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(en.purchasing.pay.drawerHint)).toBeDefined();
    await chooseOption(en.purchasing.pay.bank, en.purchasing.pay.safe, dialog);
    fireEvent.change(within(dialog).getByLabelText(en.purchasing.pay.amount), { target: { value: '5000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: en.purchasing.pay.confirm }));
    expect(await screen.findByText(/The books show Rs\s?0 in the safe/)).toBeDefined();
    fireEvent.click(within(dialog).getByRole('button', { name: en.accounting.new.saveAnyway }));
    await waitFor(() => expect(f.calls.filter((c) => c.method === 'POST')).toHaveLength(2));
    const posts = f.calls.filter((c) => c.method === 'POST').map((c) => c.body);
    expect(posts[0]).toMatchObject({ paidFrom: 'safe', amount: 500000, allowSafeBelowZero: false });
    expect(posts[1]).toMatchObject({ paidFrom: 'safe', allowSafeBelowZero: true });
  });
});

// Owner review of W1-16 on staging (2026-11-07): a line not filled in yet, the last cost on picking an item, the
// supplier dialogs and the suppliers table's actions.

describe('a receipt line (owner review)', () => {
  it('a new empty line is not flagged, keeps its fields in line, and the totals still show', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.line.add }));
    expect(screen.queryByText(en.purchasing.problems.item_required)).toBeNull();
    expect(screen.queryByText(en.purchasing.problems.qty_positive)).toBeNull();
    const rows = within(screen.getByRole('table', { name: en.purchasing.receipts.lines })).getAllByRole(
      'row',
    );
    // Every cell at the top, on the cell itself: the shared cell's own centring beat the row's (W2-16 point 4).
    for (const row of rows.slice(1))
      for (const cell of within(row).getAllByRole('cell')) expect(cell.className).toContain('align-top');
    // 10 × Rs 1,250 = Rs 12,500 on the first line, with the empty third line there.
    expect(within(rows[1]!).getAllByText(/Rs\s?12,500/).length).toBe(1);
  });

  // W2-74 (owner, 30 Dec): what the shop has of the item, to read beside what the bill brings.
  describe('On hand', () => {
    const found = (over: Record<string, unknown>) => ({
      'GET /api/purchasing/items': {
        status: 200,
        body: {
          items: [
            {
              id: 'i3',
              code: 'OIL050',
              name: 'ENGINE OIL',
              allowsFraction: true,
              lastCost: null,
              retail: null,
              onHand: 0,
              ...over,
            },
          ],
        },
      },
    });
    const table = () => screen.findByRole('table', { name: en.purchasing.receipts.lines });
    const cells = async () =>
      within(await table())
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('cell')[2]!);
    const pick = async (line: number) => {
      const name = `Item of line ${line}`;
      fireEvent.click(await screen.findByRole('button', { name }));
      fireEvent.change(screen.getByRole('combobox', { name }), { target: { value: 'oil' } });
      fireEvent.click(await screen.findByRole('option', { name: /OIL050/ }));
    };

    it('stands between Item and Quantity, a figure below zero in red, and is no box to type in', async () => {
      show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
      const heads = within(await table())
        .getAllByRole('columnheader')
        .map((h) => h.textContent);
      expect(heads.slice(1, 4)).toEqual([
        en.purchasing.line.item,
        en.purchasing.line.onHand,
        en.purchasing.line.qty,
      ]);
      const [some, below] = await cells();
      expect(some!.textContent).toBe('14');
      expect(some!.querySelector('.text-bad')).toBeNull();
      expect(below!.textContent).toBe('-3');
      expect(below!.querySelector('.text-bad')).not.toBeNull();
      expect(some!.querySelector('input, button')).toBeNull();
    });

    it('is a dash before an item is picked, then the item picked, 0 too, and changes with it', async () => {
      const f = fakeApi(lookups(), found({ onHand: 0 }));
      show(<ReceiptScreen api={f.api} id="r1" />);
      fireEvent.click(await screen.findByRole('button', { name: en.purchasing.line.add }));
      expect((await cells())[2]!.textContent).toBe('—');
      await pick(3);
      expect((await cells())[2]!.textContent).toBe('0');
      await pick(1);
      expect((await cells())[0]!.textContent).toBe('0');
    });

    it('shows part of a unit, and never adds what is typed beside it', async () => {
      show(<ReceiptScreen api={fakeApi(lookups(), found({ onHand: 2500 })).api} id="r1" />);
      await pick(1);
      fireEvent.change(screen.getByLabelText('Quantity of line 1'), { target: { value: '100' } });
      expect((await cells())[0]!.textContent).toBe('2.5');
    });

    it('is only shown: what is saved has no trace of it', async () => {
      const f = fakeApi(lookups());
      show(<ReceiptScreen api={f.api} id="r1" />);
      fireEvent.click(await screen.findByRole('button', { name: en.purchasing.saveDraft }));
      await waitFor(() => expect(f.calls.some((c) => c.method === 'PUT')).toBe(true));
      expect(JSON.stringify(f.calls.find((c) => c.method === 'PUT')!.body)).not.toContain('onHand');
    });
  });

  it('picking an item fills in its last purchase cost, which stays editable', async () => {
    const f = fakeApi(lookups(), {
      'GET /api/purchasing/items': {
        status: 200,
        body: {
          items: [
            {
              id: 'i3',
              code: 'OIL050',
              name: 'ENGINE OIL',
              allowsFraction: true,
              lastCost: 245000,
              retail: 300000,
              onHand: 0,
            },
          ],
        },
      },
    });
    show(<ReceiptScreen api={f.api} id="r1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.line.add }));
    fireEvent.click(screen.getByRole('button', { name: 'Item of line 3' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Item of line 3' }), { target: { value: 'oil' } });
    fireEvent.click(await screen.findByRole('option', { name: /OIL050/ }));
    const cost = screen.getByLabelText<HTMLInputElement>('Unit cost of line 3');
    expect(cost.value).toBe('2450');
    fireEvent.change(cost, { target: { value: '2500' } });
    expect(cost.value).toBe('2500');
  });
});

const row = (over: Partial<SupplierRow>): SupplierRow => ({
  id: 's1',
  code: '0210',
  name: 'Naveed Glass',
  phones: [],
  termsDays: 30,
  labelAbbr: 'NG',
  status: 'active',
  balance: 1090100,
  deletable: false,
  ...over,
});

describe('the suppliers table (owner review)', () => {
  const listApi = (answers: Record<string, { status: number; body: unknown }> = {}) =>
    fakeApi(lookups(), {
      'GET /api/purchasing/suppliers': {
        status: 200,
        body: {
          suppliers: [
            row({}),
            row({ id: 's2', code: '0301', name: 'Typo Traders', balance: 0, deletable: true }),
          ],
        },
      },
      ...answers,
    });

  // W2-46 (the owner, on staging): laid out as Bills.
  it('puts the search above the box and the count in the totals row at the bottom', async () => {
    show(<SuppliersScreen api={listApi().api} />);
    const table = await screen.findByRole('table', { name: en.purchasing.suppliers.title });
    const box = table.closest('[data-slot="table-box"]')!;
    expect(box.contains(screen.getByLabelText(en.purchasing.suppliers.search))).toBe(false);
    expect(table.querySelector('tfoot')?.textContent).toBe(`${en.purchasing.suppliers.title}2`);
  });

  it('opens Add supplier in a dialog', async () => {
    show(<SuppliersScreen api={listApi().api} />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.suppliers.add }));
    expect(within(screen.getByRole('dialog')).getByLabelText(en.purchasing.fields.code)).toBeDefined();
  });

  it('offers Edit and Deactivate on every row, Delete only on a supplier never used', async () => {
    show(<SuppliersScreen api={listApi().api} />);
    expect(
      await screen.findByRole('button', { name: `${en.purchasing.suppliers.edit} Naveed Glass` }),
    ).toBeDefined();
    expect(
      screen.getByRole('button', { name: `${en.purchasing.suppliers.deactivate} Naveed Glass` }),
    ).toBeDefined();
    expect(
      screen.queryByRole('button', { name: `${en.purchasing.suppliers.delete} Naveed Glass` }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: `${en.purchasing.suppliers.delete} Typo Traders` }),
    ).toBeDefined();
  });

  it('says what the shop still owes when Deactivate is refused', async () => {
    const f = listApi({
      'PATCH /api/purchasing/suppliers/s1': {
        status: 409,
        body: { error: 'balance_open', balance: 1090100 },
      },
    });
    show(<SuppliersScreen api={f.api} />);
    fireEvent.click(
      await screen.findByRole('button', { name: `${en.purchasing.suppliers.deactivate} Naveed Glass` }),
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: en.purchasing.suppliers.deactivate }));
    // A toast, and the question stays open (owner answer 6).
    expect((await screen.findByRole('alert')).textContent).toMatch(/still owes this supplier Rs\s?10,901/);
    expect(dialog.isConnected).toBe(true);
    expect(f.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ rowVersion: '5', status: 'inactive' });
  });

  it('deletes a supplier never used, after asking', async () => {
    const f = listApi({ 'DELETE /api/purchasing/suppliers/s2': { status: 200, body: { deleted: true } } });
    show(<SuppliersScreen api={f.api} />);
    fireEvent.click(
      await screen.findByRole('button', { name: `${en.purchasing.suppliers.delete} Typo Traders` }),
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: en.purchasing.suppliers.delete }));
    expect(await screen.findByText('Typo Traders is deleted.')).toBeDefined();
  });
});

// Bugs (owner's review of New goods receipt, 2026-11-28; W2-16 points 7 and 8): a purchase return draft couldn't be
// deleted (the API could, the screen had no button); a receipt draft was deleted at once, without asking, by a button
// beside Post; Make labels opened the labels page with the receipt's id in its "Goods receipt number" field.
const RETURN_DRAFT: ReturnView = {
  purchaseReturn: {
    id: 'p1',
    number: null,
    status: 'draft',
    supplierId: 's1',
    supplierName: 'Naveed Glass',
    goodsReceiptId: null,
    goodsReceiptNumber: null,
    locationId: 'shop',
    returnedOn: '2026-11-07',
    reason: 'damaged',
    note: null,
    total: null,
    rowVersion: '2',
    postedAt: null,
    version: 0,
    cancelled: false,
    amendReason: null,
    replaces: null,
    replacedBy: null,
    openAmendment: null,
    createdBy: null,
  },
  lines: [
    {
      id: 'pl1',
      lineNo: 1,
      itemId: 'i1',
      code: 'ABEA001',
      name: 'ADJUSTER BEARING SALOON',
      receiptLineId: null,
      qty: 1000,
      unitCost: 125000,
      allowsFraction: false,
      returnable: null,
      unit: 'PCS',
    },
  ],
  check: { problems: [], total: 125000 },
  onHand: null,
  changes: null,
  document: {
    supplierCode: '0210',
    sheet: { shopName: 'Delux Autos', headerLines: [] },
    createdAt: '2026-11-07T09:00:00Z',
    postedBy: null,
    journal: null,
    account: null,
    supplierBillNo: null,
  },
};

describe('deleting a draft, and the labels of a receipt (W2-16)', () => {
  it('asks before deleting a goods receipt draft', async () => {
    const f = fakeApi(lookups(), {
      'DELETE /api/purchasing/receipts/r1': { status: 200, body: { deleted: true } },
    });
    show(<ReceiptScreen api={f.api} id="r1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.deleteDraft }));
    const dialog = await screen.findByRole('dialog');
    expect(f.calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: en.purchasing.deleteDraft }));
    await waitFor(() =>
      expect(f.calls.some((c) => c.method === 'DELETE' && c.path === '/api/purchasing/receipts/r1')).toBe(
        true,
      ),
    );
  });

  it('deletes a purchase return draft, after asking', async () => {
    const f = fakeApi(lookups(), {
      'GET /api/purchasing/returns/p1': { status: 200, body: RETURN_DRAFT },
      'DELETE /api/purchasing/returns/p1': { status: 200, body: { deleted: true } },
    });
    show(<ReturnScreen api={f.api} id="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.deleteDraft }));
    const dialog = await screen.findByRole('dialog');
    expect(f.calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: en.purchasing.deleteDraft }));
    await waitFor(() =>
      expect(f.calls.some((c) => c.method === 'DELETE' && c.path === '/api/purchasing/returns/p1')).toBe(
        true,
      ),
    );
  });

  it("opens a posted receipt's labels by its number", async () => {
    const posted: ReceiptView = {
      ...DRAFT,
      receipt: { ...DRAFT.receipt, status: 'posted', number: 'GR000001', dueDate: '2026-12-05' },
    };
    const f = fakeApi(lookups(), { 'GET /api/purchasing/receipts/r1': { status: 200, body: posted } });
    show(<ReceiptScreen api={f.api} id="r1" />);
    const link = await screen.findByRole('link', { name: en.labels.makeLabels });
    expect(link.getAttribute('href')).toBe(href.receiptLabels('GR000001'));
  });
});

// W2-16 (owner's review, 2026-11-28): each problem under its own field, once the field is left or on Save draft /
// Post; Enter on the last line adds one; a return from a receipt knows how much can go back before it is saved.
const noteOf = (el: HTMLElement) =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');

describe('a goods receipt line, field by field (W2-16)', () => {
  it('shows a quantity problem under Quantity once you leave it, not while you type and not under Item', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    const qty = await screen.findByLabelText('Quantity of line 2');
    fireEvent.focus(qty);
    fireEvent.change(qty, { target: { value: '0' } });
    expect(screen.queryByText(en.purchasing.short.qty_positive)).toBeNull();
    fireEvent.blur(qty);
    expect(qty.getAttribute('aria-invalid')).toBe('true');
    // In short words under a line's box: the column already names the field (W2-17).
    expect(noteOf(qty)).toBe(en.purchasing.short.qty_positive);
    expect(noteOf(screen.getByRole('button', { name: 'Item of line 2' }))).not.toContain(
      en.purchasing.short.qty_positive,
    );
    // The other boxes of the line keep their places: nothing is added to their cells.
    expect(screen.getByLabelText('Discount of line 2').getAttribute('aria-invalid')).toBeNull();
  });

  // W2-17 (owner answer 2): Save draft marks nothing red; it keeps the draft and says what is left before posting.
  it('Save draft keeps a draft with problems, marks nothing, and says what is left', async () => {
    const f = fakeApi(lookups());
    show(<ReceiptScreen api={f.api} id="r1" />);
    const billNo = await screen.findByLabelText(en.purchasing.fields.billNo);
    fireEvent.change(billNo, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.saveDraft }));
    await waitFor(() => expect(f.calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(billNo.getAttribute('aria-invalid')).toBeNull();
    // The bill number, and the lines that don't add up to the bill.
    expect(await screen.findByText('Draft saved. 2 to fix before posting.')).toBeDefined();
  });

  it('a saved draft says quietly in the bar what is left, and in red once Post is pressed', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    const bar = await screen.findByRole('region', { name: en.purchasing.bar });
    const left = within(bar).getByText('1 to fix before posting');
    expect(left.className).toContain('text-muted-foreground');
    fireEvent.click(within(bar).getByRole('button', { name: en.purchasing.post }));
    expect(within(bar).getByText('1 to fix before posting').className).toContain('text-bad');
  });

  it('says a cost over Rs 1 crore under Unit cost, and Save draft keeps nothing until it is fixed', async () => {
    const f = fakeApi(lookups());
    show(<ReceiptScreen api={f.api} id="r1" />);
    const cost = await screen.findByLabelText('Unit cost of line 2');
    fireEvent.change(cost, { target: { value: '10000001' } });
    fireEvent.blur(cost);
    expect(noteOf(cost)).toMatch(/^Over Rs\s?10,000,000/);
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.saveDraft }));
    expect(await screen.findByText(en.purchasing.cantSave)).toBeDefined();
    expect(f.calls.some((c) => c.method !== 'GET')).toBe(false);
  });

  it('says "Not an amount" under a discount that isn\'t one, and "More than the line" when it is too big', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    const discount = await screen.findByLabelText('Discount of line 2');
    fireEvent.change(discount, { target: { value: 's' } });
    fireEvent.blur(discount);
    expect(noteOf(discount)).toBe(en.purchasing.short.not_amount);
    fireEvent.change(discount, { target: { value: '5000' } });
    expect(noteOf(discount)).toBe(en.purchasing.short.discount_invalid);
  });

  it('names the payment: not paid yet, or paid from a bank, with the cash note in the list', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    const payment = await screen.findByRole('combobox', { name: en.purchasing.fields.paid });
    expect(payment.textContent).toContain("Not paid yet (on the supplier's account)");
    fireEvent.keyDown(payment, { key: 'ArrowDown' });
    const list = await screen.findByRole('listbox');
    expect(within(list).getByRole('option', { name: 'Paid from Bank: HBL' })).toBeDefined();
    // W2-51 (D-160): the safe too.
    expect(within(list).getByRole('option', { name: 'Paid from Cash in safe' })).toBeDefined();
    expect(within(list).getByText(en.purchasing.receipts.cashNote)).toBeDefined();
  });

  it('adds a line on Enter in the last Discount, with the cursor in its Item', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    fireEvent.keyDown(await screen.findByLabelText('Discount of line 2'), { key: 'Enter' });
    const item = await screen.findByRole('button', { name: 'Item of line 3' });
    expect(document.activeElement).toBe(item);
    // Enter in an earlier line's Discount adds nothing.
    fireEvent.keyDown(screen.getByLabelText('Discount of line 1'), { key: 'Enter' });
    expect(screen.queryByRole('button', { name: 'Item of line 4' })).toBeNull();
  });

  it('has a red bin on each line, and its numbers in a # column', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    const bin = await screen.findByRole('button', { name: 'Remove line 1' });
    expect(bin.className).toContain('text-bad');
    const table = screen.getByRole('table', { name: en.purchasing.receipts.lines });
    expect(within(table).getByRole('columnheader', { name: en.purchasing.line.number })).toBeDefined();
  });
});

describe('a purchase return from a receipt (W2-16)', () => {
  const RECEIPT: ReceiptView = {
    ...DRAFT,
    receipt: { ...DRAFT.receipt, id: 'r9', status: 'posted', number: 'GR000009' },
    lines: DRAFT.lines.map((l, n) => ({
      ...l,
      netUnitCost: l.unitCost,
      returnable: n === 0 ? 6000 : 2000,
      onHand: null,
    })),
  };

  it('says how many can go back, and marks more than that before saving', async () => {
    const f = fakeApi(lookups(), { 'GET /api/purchasing/receipts/r9': { status: 200, body: RECEIPT } });
    show(<ReturnScreen api={f.api} id="new-r9" />);
    const qty = await screen.findByLabelText('Quantity of line 1');
    expect(noteOf(qty)).toBe('Up to 6');
    fireEvent.change(qty, { target: { value: '8' } });
    fireEvent.blur(qty);
    expect(qty.getAttribute('aria-invalid')).toBe('true');
    expect(noteOf(qty)).toContain(en.purchasing.short.more_than_received);
    expect(f.calls.some((c) => c.method !== 'GET')).toBe(false);
  });

  it('keeps Save and Post in the bar at the bottom, with what the supplier owes back', async () => {
    const f = fakeApi(lookups(), { 'GET /api/purchasing/receipts/r9': { status: 200, body: RECEIPT } });
    show(<ReturnScreen api={f.api} id="new-r9" />);
    const bar = await screen.findByRole('region', { name: en.purchasing.bar });
    fireEvent.change(screen.getByLabelText('Quantity of line 1'), { target: { value: '2' } });
    expect(within(bar).getByRole('status').textContent).toMatch(/Rs\s?2,500/);
    expect(within(bar).getByRole('button', { name: en.purchasing.post })).toBeDefined();
  });
});

// W2-05: every purchasing form is dated by the shop's business date from the API (04:00 cut-off), never by this
// browser's calendar, and Post waits on a date after it. The browser's clock is set days away from the shop's day,
// so the test holds in any time zone.
describe("the shop's business date (W2-05)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-21T12:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());
  // Shown day first (W2-29, D-141). The date box itself refuses a later day, says so, and keeps the business date.
  const noLater = (input: HTMLInputElement) => {
    const was = input.value;
    fireEvent.change(input, { target: { value: '20/11/2026' } });
    fireEvent.blur(input);
    expect(input.value).toBe(was);
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Not after 19/11/2026.',
    );
  };
  const onToday = (input: HTMLInputElement) => {
    expect(input.value).toBe('19/11/2026');
    noLater(input);
  };
  const ahead = "The date can't be after 2026-11-19, the shop's business date.";

  it('a new goods receipt is received and billed on it, and received no later', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="new" />);
    onToday(await screen.findByLabelText<HTMLInputElement>(en.purchasing.fields.receivedOn));
    // The bill date is the supplier's paper: the same default, no limit (owner answer 3).
    const bill = screen.getByLabelText<HTMLInputElement>(en.purchasing.fields.billDate);
    expect(bill.value).toBe('19/11/2026');
    fireEvent.change(bill, { target: { value: '25/11/2026' } });
    fireEvent.blur(bill);
    expect(bill.value).toBe('25/11/2026');
  });

  it('a draft’s Received on takes no day after it', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    noLater(await screen.findByLabelText<HTMLInputElement>(en.purchasing.fields.receivedOn));
  });

  it('says why when Post is refused for a date after it', async () => {
    const f = fakeApi(lookups(), {
      'POST /api/purchasing/receipts/r1/post': {
        status: 400,
        body: { error: 'date_in_future', today: TODAY },
      },
    });
    show(<ReceiptScreen api={f.api} id="r1" />);
    fireEvent.change(await screen.findByLabelText(en.purchasing.fields.billTotal), {
      target: { value: '13401' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    expect(await screen.findByText(ahead)).toBeDefined();
  });

  it('a new purchase return is returned on it', async () => {
    show(<ReturnScreen api={fakeApi(lookups()).api} id="new" />);
    onToday(await screen.findByLabelText<HTMLInputElement>(en.purchasing.fields.returnedOn));
  });

  it('a supplier payment is paid on it, and no later', async () => {
    const f = fakeApi(
      lookups({ can: { receive: false, payByBank: true, amend: false, amendReturn: false } }),
    );
    show(<SupplierScreen api={f.api} id="s1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.pay.action }));
    onToday(await screen.findByLabelText<HTMLInputElement>(en.purchasing.pay.date));
  });
});

// W2-17 (owner's staging test of W2-16, 2026-11-28): bugs, each test written before its fix.
describe('the fixes from the staging test (W2-17)', () => {
  it('a unit cost too big to work out is a problem under Unit cost, and the page stays', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    const qty = await screen.findByLabelText('Quantity of line 2');
    fireEvent.change(qty, { target: { value: '100' } });
    const cost = screen.getByLabelText('Unit cost of line 2');
    fireEvent.change(cost, { target: { value: '2000000000000' } });
    fireEvent.blur(cost);
    expect(cost.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('button', { name: en.purchasing.post })).toBeDefined();
  });

  it('a line discount that is not a number is a problem under Discount, not 0', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    const discount = await screen.findByLabelText('Discount of line 2');
    fireEvent.change(discount, { target: { value: 's' } });
    fireEvent.blur(discount);
    expect(discount.getAttribute('aria-invalid')).toBe('true');
  });

  it('a bill discount too big to read never makes the bill match', async () => {
    show(<ReceiptScreen api={fakeApi(lookups()).api} id="r1" />);
    const bar = await screen.findByRole('region', { name: en.purchasing.bar });
    fireEvent.change(screen.getByLabelText(en.purchasing.fields.billTotal), { target: { value: '13401' } });
    expect(within(bar).getByRole('status').textContent).toContain(en.purchasing.totals.matches);
    const discount = screen.getByLabelText(en.purchasing.fields.billDiscount);
    fireEvent.change(discount, { target: { value: '100000000000000' } });
    fireEvent.blur(discount);
    expect(within(bar).getByRole('status').textContent).not.toContain(en.purchasing.totals.matches);
    expect(discount.getAttribute('aria-invalid')).toBe('true');
  });

  it('Save draft sends nothing while a quantity is not a number, and marks it', async () => {
    const f = fakeApi(lookups());
    show(<ReceiptScreen api={f.api} id="r1" />);
    const qty = await screen.findByLabelText('Quantity of line 2');
    fireEvent.change(qty, { target: { value: 'dsasd' } });
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.saveDraft }));
    expect(qty.getAttribute('aria-invalid')).toBe('true');
    await Promise.resolve();
    expect(f.calls.some((c) => c.method !== 'GET')).toBe(false);
  });

  it('two quick clicks on Save draft save a receipt once', async () => {
    const f = fakeApi(lookups());
    show(<ReceiptScreen api={f.api} id="r1" />);
    const save = await screen.findByRole('button', { name: en.purchasing.saveDraft });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(f.calls.filter((c) => c.method === 'PUT')).toHaveLength(1));
    await new Promise((done) => setTimeout(done, 20));
    expect(f.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });

  it('two quick clicks on Save draft make one new receipt, not two', async () => {
    const f = fakeApi(lookups(), {
      'POST /api/purchasing/receipts': { status: 201, body: { id: 'r1', rowVersion: '1' } },
      'GET /api/purchasing/items': {
        status: 200,
        body: {
          items: [
            {
              id: 'i3',
              code: 'OIL050',
              name: 'ENGINE OIL',
              allowsFraction: true,
              lastCost: null,
              retail: null,
              onHand: 0,
            },
          ],
        },
      },
    });
    show(<ReceiptScreen api={f.api} id="new" />);
    // A line with an item: a line with none is nothing to keep, and nothing would be sent at all.
    fireEvent.click(await screen.findByRole('button', { name: 'Item of line 1' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Item of line 1' }), { target: { value: 'oil' } });
    fireEvent.click(await screen.findByRole('option', { name: /OIL050/ }));
    fireEvent.change(screen.getByLabelText('Quantity of line 1'), { target: { value: '1' } });
    const save = screen.getByRole('button', { name: en.purchasing.saveDraft });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(f.calls.filter((c) => c.method === 'POST')).toHaveLength(1));
    await new Promise((done) => setTimeout(done, 20));
    expect(f.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('two quick clicks on Save draft save a purchase return once', async () => {
    const f = fakeApi(lookups(), { 'GET /api/purchasing/returns/p1': { status: 200, body: RETURN_DRAFT } });
    show(<ReturnScreen api={f.api} id="p1" />);
    const save = await screen.findByRole('button', { name: en.purchasing.saveDraft });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(f.calls.filter((c) => c.method === 'PUT')).toHaveLength(1));
    await new Promise((done) => setTimeout(done, 20));
    expect(f.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });
});

// W2-18 (owner, 2026-11-28): one supplier's bill is posted once. The screen asks who else has it when the bill number
// is left (and when a draft opens), and says it under Supplier's bill no.
describe("a supplier's bill, posted once (W2-18)", () => {
  const POSTED = { status: 200, body: { posted: { id: 'r14', number: 'GR000014' }, drafts: 0 } };
  const NEW = (answer: { status: number; body: unknown }) =>
    fakeApi(lookups(), { 'GET /api/purchasing/receipts/bill-no': answer });
  const pickSupplier = async () => {
    fireEvent.change(await screen.findByRole('combobox', { name: en.purchasing.fields.supplier }), {
      target: { value: 'naveed' },
    });
    fireEvent.click(await screen.findByRole('option', { name: /Naveed Glass/ }));
  };

  it('says under the bill number which posted receipt has it, as a link to that receipt', async () => {
    const answers: Record<string, { status: number; body: unknown }> = {
      'GET /api/purchasing/receipts/bill-no': { status: 200, body: { posted: null, drafts: 0 } },
    };
    const f = fakeApi(lookups(), answers);
    show(<ReceiptScreen api={f.api} id="new" />);
    await pickSupplier();
    const billNo = screen.getByLabelText(en.purchasing.fields.billNo);
    fireEvent.change(billNo, { target: { value: 'INV-4471' } });
    expect(f.calls.some((c) => c.path.startsWith('/api/purchasing/receipts/bill-no'))).toBe(false);
    answers['GET /api/purchasing/receipts/bill-no'] = POSTED;
    fireEvent.blur(billNo);
    const link = await screen.findByRole('link', { name: 'GR000014' });
    expect(link.getAttribute('href')).toBe(href.receipt('r14'));
    expect(billNo.getAttribute('aria-invalid')).toBe('true');
    expect(noteOf(billNo)).toBe('Already on GR000014.');
    const asked = f.calls.find((c) => c.path.startsWith('/api/purchasing/receipts/bill-no'))!;
    expect(asked.path).toContain('supplier=s1');
    expect(asked.path).toContain('billNo=INV-4471');
  });

  it('a draft opened with a posted bill says so at once, and Post sends nothing and goes to the bill number', async () => {
    const f = NEW(POSTED);
    show(<ReceiptScreen api={f.api} id="r1" />);
    const billNo = await screen.findByLabelText(en.purchasing.fields.billNo);
    await waitFor(() => expect(noteOf(billNo)).toBe('Already on GR000014.'));
    const asked = f.calls.find((c) => c.path.startsWith('/api/purchasing/receipts/bill-no'))!;
    expect(asked.path).toContain('except=r1');
    fireEvent.change(screen.getByLabelText(en.purchasing.fields.billTotal), { target: { value: '13401' } });
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    expect(document.activeElement).toBe(billNo);
    expect(f.calls.some((c) => c.method !== 'GET')).toBe(false);
  });

  it('another draft with the bill is an amber note only, and Post goes ahead', async () => {
    const f = NEW({ status: 200, body: { posted: null, drafts: 1 } });
    show(<ReceiptScreen api={f.api} id="r1" />);
    const note = await screen.findByText(en.purchasing.warnings.bill_no_on_draft);
    expect(note.className).toContain('text-warn');
    fireEvent.change(screen.getByLabelText(en.purchasing.fields.billTotal), { target: { value: '13401' } });
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    await waitFor(() => expect(f.calls.some((c) => c.method === 'PUT')).toBe(true));
  });

  it('says which receipt has the bill when the server refuses Post a moment later', async () => {
    const f = fakeApi(lookups(), {
      'GET /api/purchasing/receipts/bill-no': { status: 200, body: { posted: null, drafts: 0 } },
      'POST /api/purchasing/receipts/r1/post': {
        status: 409,
        body: { error: 'bill_no_taken', number: 'GR000015' },
      },
    });
    show(<ReceiptScreen api={f.api} id="r1" />);
    fireEvent.change(await screen.findByLabelText(en.purchasing.fields.billTotal), {
      target: { value: '13401' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    expect(await screen.findByText('This bill is already on GR000015.')).toBeDefined();
  });
});

// Owner's staging test (2026-11-28): the unit cost an item filled in went with it. Changing the line's item replaced
// nothing, so the old item's last cost stayed against the new item. A cost the purchaser typed stays.
describe("changing a line's item", () => {
  const ITEMS = {
    status: 200,
    body: {
      items: [
        {
          id: 'i3',
          code: 'OIL050',
          name: 'ENGINE OIL',
          allowsFraction: true,
          lastCost: 245000,
          retail: 300000,
          onHand: 0,
        },
        {
          id: 'i4',
          code: 'FNBL005',
          name: 'FAN BELT SWIFT',
          allowsFraction: false,
          lastCost: null,
          retail: null,
          onHand: 0,
        },
        {
          id: 'i5',
          code: 'FNBL002',
          name: 'FAN BELT CIVIC',
          allowsFraction: false,
          lastCost: 68600,
          retail: null,
          onHand: 0,
        },
      ],
    },
  };
  const choose = async (code: RegExp) => {
    fireEvent.click(screen.getByRole('button', { name: 'Item of line 3' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Item of line 3' }), { target: { value: 'a' } });
    fireEvent.click(await screen.findByRole('option', { name: code }));
  };
  const start = async () => {
    show(<ReceiptScreen api={fakeApi(lookups(), { 'GET /api/purchasing/items': ITEMS }).api} id="r1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.line.add }));
    await choose(/OIL050/);
    const cost = screen.getByLabelText<HTMLInputElement>('Unit cost of line 3');
    expect(cost.value).toBe('2450');
    return cost;
  };

  it('empties the cost the old item filled in when the new item has no last cost', async () => {
    const cost = await start();
    await choose(/FNBL005/);
    expect(cost.value).toBe('');
  });

  it("puts the new item's last cost in place of the one the old item filled in", async () => {
    const cost = await start();
    await choose(/FNBL002/);
    expect(cost.value).toBe('686');
  });

  it('keeps a cost the purchaser typed', async () => {
    const cost = await start();
    fireEvent.change(cost, { target: { value: '2500' } });
    await choose(/FNBL002/);
    expect(cost.value).toBe('2500');
  });
});

// W2-20 (owner, 2026-11-29): Add supplier opens with the next free S code, as Add customer does with a C code.
describe("a new supplier's code (W2-20)", () => {
  const withCode = (answers: Record<string, { status: number; body: unknown }> = {}) =>
    fakeApi(lookups(), {
      'GET /api/purchasing/suppliers': { status: 200, body: { suppliers: [row({})] } },
      'GET /api/purchasing/suppliers/next-code': { status: 200, body: { code: 'S0042' } },
      ...answers,
    });

  it('Add supplier opens with the suggested code, which can be changed', async () => {
    const f = withCode();
    show(<SuppliersScreen api={f.api} />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.suppliers.add }));
    const code = within(screen.getByRole('dialog')).getByLabelText<HTMLInputElement>(
      en.purchasing.fields.code,
    );
    await waitFor(() => expect(code.value).toBe('S0042'));
    fireEvent.change(code, { target: { value: 'S0100' } });
    expect(code.value).toBe('S0100');
  });

  it('keeps a code typed before the suggestion arrives', async () => {
    let answer: (v: { status: number; body: unknown }) => void = () => undefined;
    const f = withCode();
    const api: typeof f.api = (method, path, body) =>
      path === '/api/purchasing/suppliers/next-code'
        ? new Promise((done) => {
            answer = done;
          })
        : f.api(method, path, body);
    show(<SuppliersScreen api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.suppliers.add }));
    const code = within(screen.getByRole('dialog')).getByLabelText<HTMLInputElement>(
      en.purchasing.fields.code,
    );
    fireEvent.change(code, { target: { value: 'MINE1' } });
    answer({ status: 200, body: { code: 'S0042' } });
    await new Promise((done) => setTimeout(done, 20));
    expect(code.value).toBe('MINE1');
  });

  it('Edit supplier asks for no code', async () => {
    const f = withCode();
    show(<SuppliersScreen api={f.api} />);
    fireEvent.click(
      await screen.findByRole('button', { name: `${en.purchasing.suppliers.edit} Naveed Glass` }),
    );
    await screen.findByRole('dialog');
    await new Promise((done) => setTimeout(done, 20));
    expect(f.calls.some((c) => c.path === '/api/purchasing/suppliers/next-code')).toBe(false);
  });
});

// W2-26 (D-138): posting a goods receipt or a purchase return says so in the frame's green toast (W2-12, owner
// answer 6), with the number it got. Save draft and Delete draft already did.
describe('a message after posting (W2-26, D-138)', () => {
  const toast = async (text: string) => {
    const el = await screen.findByText(text);
    expect(el.closest('[data-toaster]')).not.toBeNull();
    expect(el.closest('[role="status"]')).not.toBeNull();
  };

  it('a goods receipt', async () => {
    const f = fakeApi(lookups(), {
      'POST /api/purchasing/receipts/r1/post': { status: 200, body: { number: 'GR000001' } },
    });
    show(<ReceiptScreen api={f.api} id="r1" />);
    fireEvent.change(await screen.findByLabelText(en.purchasing.fields.billTotal), {
      target: { value: '13401' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    await toast('GR000001 is posted.');
  });

  it('a purchase return', async () => {
    const f = fakeApi(lookups(), {
      'GET /api/purchasing/returns/p1': { status: 200, body: RETURN_DRAFT },
      'POST /api/purchasing/returns/p1/post': { status: 200, body: { number: 'PR000001' } },
    });
    show(<ReturnScreen api={f.api} id="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.post }));
    await toast('PR000001 is posted.');
  });
});

// W2-29 (D-141, owner 2026-12-05): on a screen that saves, an emptied date stays empty, says "Enter the date." under
// the box, and Save draft, Post or Pay sends nothing; the cursor goes to the date.
describe('a purchasing document with its date emptied (W2-29)', () => {
  const emptyAndTry = async (label: string, button: string, f: ReturnType<typeof fakeApi>) => {
    const date = await screen.findByLabelText<HTMLInputElement>(label);
    fireEvent.change(date, { target: { value: '' } });
    fireEvent.blur(date);
    expect(date.value).toBe('');
    expect(document.getElementById(date.getAttribute('aria-describedby')!)?.textContent).toBe(
      en.app.date.required,
    );
    fireEvent.click(screen.getByRole('button', { name: button }));
    await waitFor(() => expect(document.activeElement).toBe(date));
    expect(f.calls.some((c) => c.method !== 'GET')).toBe(false);
  };

  it('a goods receipt: Save draft and Post', async () => {
    const f = fakeApi(lookups());
    show(<ReceiptScreen api={f.api} id="r1" />);
    await emptyAndTry(en.purchasing.fields.receivedOn, en.purchasing.saveDraft, f);
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    expect(f.calls.some((c) => c.method !== 'GET')).toBe(false);
  });

  it('a purchase return: Save draft', async () => {
    const f = fakeApi(lookups(), { 'GET /api/purchasing/returns/p1': { status: 200, body: RETURN_DRAFT } });
    show(<ReturnScreen api={f.api} id="p1" />);
    await emptyAndTry(en.purchasing.fields.returnedOn, en.purchasing.saveDraft, f);
  });

  it('a supplier payment', async () => {
    const f = fakeApi(
      lookups({ can: { receive: false, payByBank: true, amend: false, amendReturn: false } }),
    );
    show(<SupplierScreen api={f.api} id="s1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.pay.action }));
    fireEvent.change(await screen.findByLabelText(en.purchasing.pay.amount), { target: { value: '5000' } });
    await emptyAndTry(en.purchasing.pay.date, en.purchasing.pay.confirm, f);
  });
});

// W2-31 (D-143): a posted receipt is amended (a draft copy posted as GR…-1 with a reason; the books take only the
// difference) or cancelled, by the owner or a manager (pur.receipt.amend, owner answer 2); a reason is required (owner
// answer 3). A replaced version says which one replaced it and offers nothing.
describe('amending or cancelling a posted receipt (W2-31)', () => {
  const POSTED: ReceiptView = {
    ...DRAFT,
    receipt: {
      ...DRAFT.receipt,
      status: 'posted',
      number: 'GR000001',
      total: 1340100,
      dueDate: '2026-12-05',
      postedAt: '2026-11-06T10:00:00Z',
    },
  };
  const AMENDMENT: ReceiptView = {
    ...DRAFT,
    receipt: {
      ...DRAFT.receipt,
      id: 'r2',
      billTotal: 1340100,
      version: 1,
      replaces: { id: 'r1', number: 'GR000001' },
    },
    changes: [
      {
        itemId: 'i1',
        code: 'ABEA001',
        name: 'ADJUSTER BEARING SALOON',
        before: { qty: 12000, value: 1500000 },
        after: { qty: 10000, value: 1250000 },
        kept: 10000,
        removed: { qty: 2000, value: 250000 },
        added: { qty: 0, value: 0 },
        costChange: 0,
      },
    ],
  };
  const amender = () =>
    lookups({ can: { receive: true, payByBank: false, amend: true, amendReturn: false } });

  it('offers Amend and Cancel receipt on a posted receipt only with pur.receipt.amend', async () => {
    const answers = { 'GET /api/purchasing/receipts/r1': { status: 200, body: POSTED } };
    show(<ReceiptScreen api={fakeApi(amender(), answers).api} id="r1" />);
    expect(await screen.findByRole('button', { name: en.purchasing.amend.amend })).toBeDefined();
    expect(screen.getByRole('button', { name: en.purchasing.amend.cancel })).toBeDefined();
    cleanup();
    show(<ReceiptScreen api={fakeApi(lookups(), answers).api} id="r1" />);
    await screen.findByRole('link', { name: en.labels.makeLabels });
    expect(screen.queryByRole('button', { name: en.purchasing.amend.amend })).toBeNull();
    expect(screen.queryByRole('button', { name: en.purchasing.amend.cancel })).toBeNull();
  });

  it('Amend opens the draft copy at its own address', async () => {
    const f = fakeApi(amender(), {
      'GET /api/purchasing/receipts/r1': { status: 200, body: POSTED },
      'POST /api/purchasing/receipts/r1/amend': { status: 201, body: { id: 'r2', rowVersion: '1' } },
    });
    show(<ReceiptScreen api={f.api} id="r1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.amend.amend }));
    await waitFor(() => expect(window.location.hash).toBe(href.receipt('r2')));
  });

  it('an open amendment is opened, not started again', async () => {
    const open = { ...POSTED, receipt: { ...POSTED.receipt, openAmendment: { id: 'r2' } } };
    const f = fakeApi(amender(), { 'GET /api/purchasing/receipts/r1': { status: 200, body: open } });
    show(<ReceiptScreen api={f.api} id="r1" />);
    const link = await screen.findByRole('link', { name: en.purchasing.amend.openDraft });
    expect(link.getAttribute('href')).toBe(href.receipt('r2'));
    expect(screen.queryByRole('button', { name: en.purchasing.amend.amend })).toBeNull();
  });

  it('a replaced version links to the one that replaced it, with the reason, and offers nothing', async () => {
    const replaced: ReceiptView = {
      ...POSTED,
      receipt: {
        ...POSTED.receipt,
        replacedBy: {
          id: 'r2',
          number: 'GR000001-1',
          cancelled: false,
          reason: 'Line 1 was 10, not 12',
          by: 'Maria',
          at: '2026-11-07T10:00:00Z',
        },
      },
    };
    const f = fakeApi(amender(), { 'GET /api/purchasing/receipts/r1': { status: 200, body: replaced } });
    show(<ReceiptScreen api={f.api} id="r1" />);
    const link = await screen.findByRole('link', { name: 'GR000001-1' });
    expect(link.getAttribute('href')).toBe(href.receipt('r2'));
    expect(link.closest('p')!.textContent).toBe('Replaced by GR000001-1. Reason: Line 1 was 10, not 12');
    expect(screen.queryByRole('button', { name: en.purchasing.amend.amend })).toBeNull();
    expect(screen.queryByRole('link', { name: en.labels.makeLabels })).toBeNull();
    expect(screen.queryByRole('link', { name: en.purchasing.returns.fromReceipt })).toBeNull();
  });

  it('a draft amendment keeps the date, location and payment, shows what changes, and needs a reason to post', async () => {
    const f = fakeApi(amender(), {
      'GET /api/purchasing/receipts/r2': { status: 200, body: AMENDMENT },
      'POST /api/purchasing/receipts/r2/post': { status: 200, body: { number: 'GR000001-1' } },
    });
    show(<ReceiptScreen api={f.api} id="r2" />);
    expect(await screen.findByRole('heading', { name: /Amending GR000001/ })).toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>(en.purchasing.fields.receivedOn).disabled).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>('combobox', { name: en.purchasing.fields.location }).disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>('combobox', { name: en.purchasing.fields.paid }).disabled,
    ).toBe(true);
    const changes = screen.getByRole('list', { name: en.purchasing.amend.changes });
    expect(changes.textContent).toMatch(/ABEA001.*12 → 10 \(-Rs\s?2,500\)/);
    // No reason: Post sends nothing and marks it.
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    const reason = screen.getByLabelText(en.purchasing.amend.reason);
    expect(reason.getAttribute('aria-invalid')).toBe('true');
    expect(f.calls.some((c) => c.method !== 'GET')).toBe(false);
    fireEvent.change(reason, { target: { value: 'Line 1 was 10, not 12' } });
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    await waitFor(() => expect(f.calls.some((c) => c.path.endsWith('/r2/post'))).toBe(true));
    expect(f.calls.find((c) => c.method === 'PUT')).toMatchObject({
      body: {
        amendReason: 'Line 1 was 10, not 12',
        receivedOn: '2026-11-06',
        locationId: 'shop',
        paidFrom: null,
      },
    });
  });

  it('says which item the location no longer holds enough of', async () => {
    const f = fakeApi(amender(), {
      'GET /api/purchasing/receipts/r2': {
        status: 200,
        body: { ...AMENDMENT, receipt: { ...AMENDMENT.receipt, amendReason: 'Wrong qty' } },
      },
      'POST /api/purchasing/receipts/r2/post': {
        status: 400,
        body: { error: 'amendment', problems: [{ problem: 'not_on_hand', itemId: 'i1', onHand: 1000 }] },
      },
    });
    show(<ReceiptScreen api={f.api} id="r2" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.post }));
    expect(
      await screen.findByText(
        'ABEA001: the location holds only 1, fewer than this takes out. Correct the stock first (an adjustment), then try again.',
      ),
    ).toBeDefined();
  });

  it('Cancel receipt asks for the reason, then cancels it', async () => {
    const f = fakeApi(amender(), {
      'GET /api/purchasing/receipts/r1': { status: 200, body: POSTED },
      'POST /api/purchasing/receipts/r1/cancel': { status: 200, body: { number: 'GR000001-1' } },
    });
    show(<ReceiptScreen api={f.api} id="r1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.amend.cancel }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/The bill from Naveed Glass \(Rs\s?13,401\) is reversed/)).toBeDefined();
    const confirm = within(dialog).getByRole('button', { name: en.purchasing.amend.cancel });
    fireEvent.click(confirm);
    const reason = within(dialog).getByLabelText(en.purchasing.amend.reason);
    await waitFor(() => expect(reason.getAttribute('aria-invalid')).toBe('true'));
    expect(f.calls.some((c) => c.method === 'POST')).toBe(false);
    fireEvent.change(reason, { target: { value: 'Wrong supplier' } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(f.calls.find((c) => c.path === '/api/purchasing/receipts/r1/cancel')?.body).toEqual({
        reason: 'Wrong supplier',
      }),
    );
    expect(await screen.findByText('Cancelled as GR000001-1.')).toBeDefined();
  });
});

describe('a cancellation reads as one, not as an empty receipt (W2-32)', () => {
  const POSTED: ReceiptView = {
    ...DRAFT,
    receipt: {
      ...DRAFT.receipt,
      status: 'posted',
      number: 'GR000001',
      total: 1340100,
      dueDate: '2026-12-05',
      postedAt: '2026-11-06T10:00:00Z',
    },
  };
  const CANCELLATION: ReceiptView = {
    ...DRAFT,
    receipt: {
      ...DRAFT.receipt,
      id: 'r2',
      number: 'GR000001-1',
      status: 'posted',
      billTotal: 0,
      total: 0,
      dueDate: '2026-12-05',
      postedAt: '2026-11-07T09:35:00Z',
      version: 1,
      cancelled: true,
      amendReason: 'Typed on the wrong bill',
      replaces: { id: 'r1', number: 'GR000001' },
      createdBy: 'Maria',
    },
    lines: [],
    changes: [
      {
        itemId: 'i1',
        code: 'ABEA001',
        name: 'ADJUSTER BEARING SALOON',
        before: { qty: 10000, value: 1250000 },
        after: { qty: 0, value: 0 },
        kept: 0,
        removed: { qty: 10000, value: 1250000 },
        added: { qty: 0, value: 0 },
        costChange: 0,
      },
      {
        itemId: 'i2',
        code: 'ABEA002',
        name: 'ADJUSTER BEARING EVERY',
        before: { qty: 2000, value: 90100 },
        after: { qty: 0, value: 0 },
        kept: 0,
        removed: { qty: 2000, value: 90100 },
        added: { qty: 0, value: 0 },
        costChange: 0,
      },
    ],
    check: { problems: [], warnings: [], total: 0, difference: null },
  };
  it('a cancellation shows who cancelled it and what went out of stock, not an empty receipt', async () => {
    const f = fakeApi(lookups(), { 'GET /api/purchasing/receipts/r2': { status: 200, body: CANCELLATION } });
    show(<ReceiptScreen api={f.api} id="r2" />);
    expect(await screen.findByRole('heading', { name: 'GR000001-1' })).toBeDefined();
    expect(screen.getByText(en.purchasing.amend.cancellation)).toBeDefined();
    const at = formatDateTime('2026-11-07T09:35:00Z', { locale: 'en-PK', timeZone: 'Asia/Karachi' });
    expect(screen.getByText(`by Maria, ${at}`)).toBeDefined();
    // Not in the page's head (History still tells when it was posted, W2-43).
    expect(
      within(screen.getByRole('heading', { level: 1 }).closest('header')!).queryByText(en.purchasing.posted),
    ).toBeNull();
    expect(screen.getByRole('note').textContent).toContain('Cancels GR000001');

    const out = screen.getByRole('region', { name: en.purchasing.amend.takenOut });
    expect(out.textContent).toMatch(/The bill INV-4471 from Naveed Glass was reversed: Rs\s?13,401\./);
    const table = within(out).getByRole('table', { name: en.purchasing.amend.takenOut });
    const rows = within(table)
      .getAllByRole('row')
      .map((r) => r.textContent);
    expect(rows[1]).toMatch(/^ABEA001ADJUSTER BEARING SALOON10Rs\s?12,500$/);
    expect(rows[2]).toMatch(/^ABEA002ADJUSTER BEARING EVERY2Rs\s?901$/);
    expect(rows[3]).toMatch(/^TotalRs\s?13,401$/);

    // No bill head, lines or foot of an empty receipt.
    expect(screen.queryByRole('region', { name: en.purchasing.receipts.bill })).toBeNull();
    expect(screen.queryByRole('table', { name: en.purchasing.receipts.lines })).toBeNull();
    expect(screen.queryByLabelText(en.purchasing.fields.billTotal)).toBeNull();
  });

  it('a cancelled receipt says Cancelled, and an amended one Replaced, in place of Posted', async () => {
    const by = (cancelled: boolean): ReceiptView => ({
      ...POSTED,
      receipt: {
        ...POSTED.receipt,
        replacedBy: {
          id: 'r2',
          number: 'GR000001-1',
          cancelled,
          reason: 'x',
          by: 'Maria',
          at: '2026-11-07T09:35:00Z',
        },
      },
    });
    let f = fakeApi(lookups(), { 'GET /api/purchasing/receipts/r1': { status: 200, body: by(true) } });
    show(<ReceiptScreen api={f.api} id="r1" />);
    expect(await screen.findByText(en.purchasing.amend.cancelled)).toBeDefined();
    // Not in the page's head (History still tells when it was posted, W2-43).
    expect(
      within(screen.getByRole('heading', { level: 1 }).closest('header')!).queryByText(en.purchasing.posted),
    ).toBeNull();
    cleanup();
    f = fakeApi(lookups(), { 'GET /api/purchasing/receipts/r1': { status: 200, body: by(false) } });
    show(<ReceiptScreen api={f.api} id="r1" />);
    expect(await screen.findByText(en.purchasing.amend.replaced)).toBeDefined();
    // Not in the page's head (History still tells when it was posted, W2-43).
    expect(
      within(screen.getByRole('heading', { level: 1 }).closest('header')!).queryByText(en.purchasing.posted),
    ).toBeNull();
  });
});

// W2-34 (D-144): a posted purchase return is amended (a draft copy; the books take only the difference) or cancelled,
// by the owner or a manager (pur.return.amend, owner answer 1); a reason is required (owner answer 3). A replaced
// version says which one replaced it and offers nothing; a cancellation reads as one.
describe('amending or cancelling a posted purchase return (W2-34)', () => {
  const VERSIONED = {
    version: 0,
    cancelled: false,
    amendReason: null,
    replaces: null,
    replacedBy: null,
    openAmendment: null,
    createdBy: null,
    postedAt: null,
  };
  const POSTED: ReturnView = {
    ...RETURN_DRAFT,
    purchaseReturn: {
      ...RETURN_DRAFT.purchaseReturn,
      ...VERSIONED,
      status: 'posted',
      number: 'PR000001',
      total: 375000,
      postedAt: '2026-11-07T10:00:00Z',
    },
    lines: [{ ...RETURN_DRAFT.lines[0]!, qty: 3000 }],
    changes: null,
  };
  const AMENDMENT: ReturnView = {
    ...RETURN_DRAFT,
    purchaseReturn: {
      ...RETURN_DRAFT.purchaseReturn,
      ...VERSIONED,
      id: 'p2',
      version: 1,
      replaces: { id: 'p1', number: 'PR000001' },
    },
    changes: [
      {
        itemId: 'i1',
        code: 'ABEA001',
        name: 'ADJUSTER BEARING SALOON',
        before: { qty: 3000, value: 375000 },
        after: { qty: 1000, value: 125000 },
        kept: 1000,
        removed: { qty: 2000, value: 250000 },
        added: { qty: 0, value: 0 },
        costChange: 0,
      },
    ],
  };
  const CANCELLATION: ReturnView = {
    ...RETURN_DRAFT,
    purchaseReturn: {
      ...RETURN_DRAFT.purchaseReturn,
      ...VERSIONED,
      id: 'p2',
      number: 'PR000001-1',
      status: 'posted',
      total: 0,
      postedAt: '2026-11-08T09:35:00Z',
      version: 1,
      cancelled: true,
      amendReason: 'Sent back by mistake',
      replaces: { id: 'p1', number: 'PR000001' },
      createdBy: 'Maria',
    },
    lines: [],
    changes: [
      {
        itemId: 'i1',
        code: 'ABEA001',
        name: 'ADJUSTER BEARING SALOON',
        before: { qty: 3000, value: 375000 },
        after: { qty: 0, value: 0 },
        kept: 0,
        removed: { qty: 3000, value: 375000 },
        added: { qty: 0, value: 0 },
        costChange: 0,
      },
    ],
    check: { problems: [], total: 0 },
  };
  const amender = () =>
    lookups({ can: { receive: true, payByBank: false, amend: false, amendReturn: true } });
  const replacedBy = (cancelled: boolean): ReturnView => ({
    ...POSTED,
    purchaseReturn: {
      ...POSTED.purchaseReturn,
      replacedBy: {
        id: 'p2',
        number: 'PR000001-1',
        cancelled,
        reason: 'Only 1 went back',
        by: 'Maria',
        at: '2026-11-08T09:35:00Z',
      },
    },
  });

  it('offers Amend and Cancel return on a posted return only with pur.return.amend', async () => {
    const answers = { 'GET /api/purchasing/returns/p1': { status: 200, body: POSTED } };
    show(<ReturnScreen api={fakeApi(amender(), answers).api} id="p1" />);
    expect(await screen.findByRole('button', { name: en.purchasing.amend.amend })).toBeDefined();
    expect(screen.getByRole('button', { name: en.purchasing.returnAmend.cancel })).toBeDefined();
    cleanup();
    // pur.receipt.amend alone isn't enough.
    const receiptsOnly = lookups({
      can: { receive: true, payByBank: false, amend: true, amendReturn: false },
    });
    show(<ReturnScreen api={fakeApi(receiptsOnly, answers).api} id="p1" />);
    expect(await screen.findByRole('heading', { name: 'PR000001' })).toBeDefined();
    expect(screen.queryByRole('button', { name: en.purchasing.amend.amend })).toBeNull();
    expect(screen.queryByRole('button', { name: en.purchasing.returnAmend.cancel })).toBeNull();
  });

  it('Amend opens the draft copy at its own address', async () => {
    const f = fakeApi(amender(), {
      'GET /api/purchasing/returns/p1': { status: 200, body: POSTED },
      'POST /api/purchasing/returns/p1/amend': { status: 201, body: { id: 'p2', rowVersion: '1' } },
    });
    show(<ReturnScreen api={f.api} id="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.amend.amend }));
    await waitFor(() => expect(window.location.hash).toBe(href.purchaseReturn('p2')));
  });

  it('an open amendment is opened, not started again', async () => {
    const open = { ...POSTED, purchaseReturn: { ...POSTED.purchaseReturn, openAmendment: { id: 'p2' } } };
    const f = fakeApi(amender(), { 'GET /api/purchasing/returns/p1': { status: 200, body: open } });
    show(<ReturnScreen api={f.api} id="p1" />);
    const link = await screen.findByRole('link', { name: en.purchasing.amend.openDraft });
    expect(link.getAttribute('href')).toBe(href.purchaseReturn('p2'));
    expect(screen.queryByRole('button', { name: en.purchasing.amend.amend })).toBeNull();
  });

  it('a replaced version links to the one that replaced it, with the reason, says Replaced, and offers nothing', async () => {
    const f = fakeApi(amender(), {
      'GET /api/purchasing/returns/p1': { status: 200, body: replacedBy(false) },
    });
    show(<ReturnScreen api={f.api} id="p1" />);
    const link = await screen.findByRole('link', { name: 'PR000001-1' });
    expect(link.getAttribute('href')).toBe(href.purchaseReturn('p2'));
    expect(link.closest('p')!.textContent).toBe('Replaced by PR000001-1. Reason: Only 1 went back');
    expect(screen.getByText(en.purchasing.amend.replaced)).toBeDefined();
    // Not in the page's head (History still tells when it was posted, W2-43).
    expect(
      within(screen.getByRole('heading', { level: 1 }).closest('header')!).queryByText(en.purchasing.posted),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: en.purchasing.amend.amend })).toBeNull();
    expect(screen.queryByRole('button', { name: en.purchasing.returnAmend.cancel })).toBeNull();
  });

  it('a cancelled return says Cancelled in place of Posted', async () => {
    const f = fakeApi(amender(), {
      'GET /api/purchasing/returns/p1': { status: 200, body: replacedBy(true) },
    });
    show(<ReturnScreen api={f.api} id="p1" />);
    expect(await screen.findByText(en.purchasing.amend.cancelled)).toBeDefined();
    // Not in the page's head (History still tells when it was posted, W2-43).
    expect(
      within(screen.getByRole('heading', { level: 1 }).closest('header')!).queryByText(en.purchasing.posted),
    ).toBeNull();
    expect(screen.getByRole('link', { name: 'PR000001-1' }).closest('p')!.textContent).toBe(
      'Cancelled by PR000001-1. Reason: Only 1 went back',
    );
  });

  // Owner review (D-145): a return never sends back more than its location holds. The draft says how many it holds,
  // what the version it amends sent back included, and marks more than that as it is typed.
  it('says how many the location holds, and marks more than that before posting (D-145)', async () => {
    const held: ReturnView = { ...AMENDMENT, onHand: { i1: 15000 } };
    const f = fakeApi(amender(), { 'GET /api/purchasing/returns/p2': { status: 200, body: held } });
    show(<ReturnScreen api={f.api} id="p2" />);
    const qty = await screen.findByLabelText('Quantity of line 1');
    expect(noteOf(qty)).toContain('In stock: 15');
    fireEvent.change(qty, { target: { value: '20' } });
    fireEvent.blur(qty);
    expect(qty.getAttribute('aria-invalid')).toBe('true');
    expect(noteOf(qty)).toContain(en.purchasing.short.not_on_hand);
    fireEvent.change(qty, { target: { value: '15' } });
    expect(qty.getAttribute('aria-invalid')).not.toBe('true');
    expect(f.calls.some((c) => c.method !== 'GET')).toBe(false);
    cleanup();
    // A posted return says nothing of stock.
    show(
      <ReturnScreen
        api={fakeApi(amender(), { 'GET /api/purchasing/returns/p1': { status: 200, body: POSTED } }).api}
        id="p1"
      />,
    );
    expect(await screen.findByRole('heading', { name: 'PR000001' })).toBeDefined();
    expect(screen.queryByText(/In stock/)).toBeNull();
  });

  it('a draft amendment keeps the date, location and receipt, shows what changes, and needs a reason to post', async () => {
    const f = fakeApi(amender(), {
      'GET /api/purchasing/returns/p2': { status: 200, body: AMENDMENT },
      'POST /api/purchasing/returns/p2/post': { status: 200, body: { number: 'PR000001-1' } },
    });
    show(<ReturnScreen api={f.api} id="p2" />);
    expect(await screen.findByRole('heading', { name: /Amending PR000001/ })).toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>(en.purchasing.fields.returnedOn).disabled).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>('combobox', { name: en.purchasing.fields.location }).disabled,
    ).toBe(true);
    const changes = screen.getByRole('list', { name: en.purchasing.amend.changes });
    expect(changes.textContent).toMatch(/ABEA001.*3 → 1 \(-Rs\s?2,500\)/);
    // No reason: Post sends nothing and marks it.
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    const reason = screen.getByLabelText(en.purchasing.returnAmend.reason);
    expect(reason.getAttribute('aria-invalid')).toBe('true');
    expect(f.calls.some((c) => c.method !== 'GET')).toBe(false);
    fireEvent.change(reason, { target: { value: 'Only 1 went back' } });
    fireEvent.click(screen.getByRole('button', { name: en.purchasing.post }));
    await waitFor(() => expect(f.calls.some((c) => c.path.endsWith('/p2/post'))).toBe(true));
    expect(f.calls.find((c) => c.method === 'PUT')).toMatchObject({
      body: { amendReason: 'Only 1 went back', returnedOn: '2026-11-07', locationId: 'shop' },
    });
  });

  it('says why when the server refuses the amendment', async () => {
    const f = fakeApi(amender(), {
      'GET /api/purchasing/returns/p2': {
        status: 200,
        body: { ...AMENDMENT, purchaseReturn: { ...AMENDMENT.purchaseReturn, amendReason: 'Wrong qty' } },
      },
      'POST /api/purchasing/returns/p2/post': {
        status: 400,
        body: { error: 'amendment', problems: [{ problem: 'date_locked', itemId: null }] },
      },
    });
    show(<ReturnScreen api={f.api} id="p2" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.post }));
    expect(await screen.findByText(en.purchasing.returnAmend.problems.date_locked)).toBeDefined();
  });

  it('Cancel return asks for the reason, then cancels it', async () => {
    const f = fakeApi(amender(), {
      'GET /api/purchasing/returns/p1': { status: 200, body: POSTED },
      'POST /api/purchasing/returns/p1/cancel': { status: 200, body: { number: 'PR000001-1' } },
    });
    show(<ReturnScreen api={f.api} id="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.purchasing.returnAmend.cancel }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/The debit note to Naveed Glass \(Rs\s?3,750\) is reversed/),
    ).toBeDefined();
    const confirm = within(dialog).getByRole('button', { name: en.purchasing.returnAmend.cancel });
    fireEvent.click(confirm);
    const reason = within(dialog).getByLabelText(en.purchasing.returnAmend.reason);
    await waitFor(() => expect(reason.getAttribute('aria-invalid')).toBe('true'));
    expect(f.calls.some((c) => c.method === 'POST')).toBe(false);
    fireEvent.change(reason, { target: { value: 'Sent back by mistake' } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(f.calls.find((c) => c.path === '/api/purchasing/returns/p1/cancel')?.body).toEqual({
        reason: 'Sent back by mistake',
      }),
    );
    expect(await screen.findByText('Cancelled as PR000001-1.')).toBeDefined();
  });

  it('a cancellation shows who cancelled it and what came back into stock, not an empty return', async () => {
    const f = fakeApi(lookups(), { 'GET /api/purchasing/returns/p2': { status: 200, body: CANCELLATION } });
    show(<ReturnScreen api={f.api} id="p2" />);
    expect(await screen.findByRole('heading', { name: 'PR000001-1' })).toBeDefined();
    expect(screen.getByText(en.purchasing.amend.cancellation)).toBeDefined();
    const at = formatDateTime('2026-11-08T09:35:00Z', { locale: 'en-PK', timeZone: 'Asia/Karachi' });
    expect(screen.getByText(`by Maria, ${at}`)).toBeDefined();
    // Not in the page's head (History still tells when it was posted, W2-43).
    expect(
      within(screen.getByRole('heading', { level: 1 }).closest('header')!).queryByText(en.purchasing.posted),
    ).toBeNull();
    expect(screen.getByRole('note').textContent).toContain('Cancels PR000001');

    const back = screen.getByRole('region', { name: en.purchasing.returnAmend.broughtBack });
    expect(back.textContent).toMatch(/The debit note to Naveed Glass was reversed: Rs\s?3,750\./);
    const table = within(back).getByRole('table', { name: en.purchasing.returnAmend.broughtBack });
    const rows = within(table)
      .getAllByRole('row')
      .map((r) => r.textContent);
    expect(rows[1]).toMatch(/^ABEA001ADJUSTER BEARING SALOON3Rs\s?3,750$/);
    expect(rows[2]).toMatch(/^TotalRs\s?3,750$/);
    expect(screen.queryByRole('table', { name: en.purchasing.returns.lines })).toBeNull();
  });
});

// Loading (W2-44 part B, D-153): a goods receipt's or a purchase return's labels at once, its values grey; a server
// error is a failure with Try again, and only an unknown one says "No such …".
describe('a purchase document while it loads', () => {
  const lookupsOnly =
    (rest: () => Promise<{ status: number; body: unknown }>): Api =>
    (_method: string, path: string) =>
      path === '/api/purchasing/lookups' ? Promise.resolve({ status: 200, body: lookups() }) : rest();

  it('a goods receipt: its labels before the answer, the values grey', async () => {
    vi.useFakeTimers();
    try {
      show(<ReceiptScreen api={lookupsOnly(() => new Promise(() => undefined))} id="r1" />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      for (const label of [
        en.purchasing.fields.supplier,
        en.purchasing.fields.billNo,
        en.purchasing.fields.billDate,
      ])
        expect(screen.getByText(label)).toBeTruthy();
      expect(document.querySelectorAll('[data-skeleton]').length).toBeGreaterThan(0);
      expect(screen.getByRole('status').textContent).toBe(en.app.loading);
      expect(screen.queryByText(en.app.loading, { selector: 'p' })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a goods receipt the server fails to send: could not be loaded, with Try again; unknown says so', async () => {
    let tries = 0;
    show(
      <ReceiptScreen
        api={lookupsOnly(() => {
          tries += 1;
          return Promise.resolve({ status: 500, body: null });
        })}
        id="r1"
      />,
    );
    const alert = await screen.findByRole('alert');
    expect(
      within(alert).getByRole('heading', { name: 'This goods receipt could not be loaded.' }),
    ).toBeTruthy();
    expect(screen.queryByText(en.purchasing.receipts.notFound)).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(tries).toBe(2));
    cleanup();
    show(
      <ReceiptScreen
        api={lookupsOnly(() => Promise.resolve({ status: 404, body: { error: 'not_found' } }))}
        id="r9"
      />,
    );
    expect(await screen.findByText(en.purchasing.receipts.notFound)).toBeTruthy();
  });

  it('a purchase return the server fails to send: could not be loaded, with Try again', async () => {
    show(<ReturnScreen api={lookupsOnly(() => Promise.resolve({ status: 503, body: null }))} id="p1" />);
    const alert = await screen.findByRole('alert');
    expect(
      within(alert).getByRole('heading', { name: 'This purchase return could not be loaded.' }),
    ).toBeTruthy();
    expect(screen.queryByText(en.purchasing.returns.notFound)).toBeNull();
  });
});
