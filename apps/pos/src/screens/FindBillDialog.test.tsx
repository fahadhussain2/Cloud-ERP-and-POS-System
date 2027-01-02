import type { CounterBillView } from '@erp/contracts';
import { money, qty } from '@erp/domain';
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CopyOutcome, OpenedBill } from '../bill/bill-view';
import type { FindBillAsk, FindBillDetail, FindBillRow, FoundItem, PulledBill } from '../db/find-bill';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { NEWEST, type FindPeriod } from '../search/bill-query';
import { FindBillDialog } from './FindBillDialog';

// Find bill (`Alt+P`, W2-49 plan part B, D-158, the owner's mockup of 15 Dec): the list of the branch's bills with each
// one's counter (this one marked), customer and phone, lines, payment, total and status; Enter opens it as an invoice
// from the server online, else the summary the counter keeps; ← → move along the list; Esc steps back; P prints a
// copy, never of another counter's bill offline; F3 starts a return of it. W2-76 part B (D-185, the mockup of 1 Jan):
// six periods, sorting by the headings, one line a bill, every bill counted and read 100 at a time. W2-77 (D-186, boards
// 17 to 25): the items a text finds, and the bills with one of them on it.

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const KHAN = {
  id: 'p-khan',
  code: 'C0042',
  name: 'Khan Motors',
  phone: '0300-1234567',
  balance: money(1250000),
};

const row = (number: string, over: Partial<FindBillRow> = {}): FindBillRow => ({
  id: `id-${number}`,
  number,
  counter: number.split('-')[0]!,
  kind: 'sale',
  businessDate: '2026-12-15',
  createdAt: '2026-12-15T09:32:00.000Z',
  customer: null,
  walkinPhone: null,
  lines: 1,
  paidBy: 'cash',
  total: money(450000),
  status: 'finalized',
  replaces: null,
  ...over,
});
const ROWS = [
  row('C03-S004512', { customer: KHAN, paidBy: 'split', status: 'part_returned', lines: 3 }),
  row('C02-S000412', { walkinPhone: '03219876543' }),
  row('C01-S000100', { status: 'voided' }),
];
const summary = (r: FindBillRow): PulledBill => ({
  id: r.id,
  number: r.number,
  kind: 'sale',
  status: 'finalized',
  businessDate: r.businessDate,
  createdAt: r.createdAt,
  customerId: null,
  walkinPhone: r.walkinPhone,
  total: r.total,
  returnOf: null,
  lines: [
    { lineNo: 1, itemId: 'i-pads', qty: qty(1000), unitPrice: money(450000), lineTotal: money(450000) },
  ],
  labour: [],
  payments: [{ method: 'cash', amount: r.total }],
});
/** What the counter has: C02 and C01 are other counters' (the summary); the list's first bill is its own. */
const detail = (r: FindBillRow): FindBillDetail => ({
  row: r,
  document: null,
  voided: null,
  summary: summary(r),
  customer: r.customer,
  since: [],
  returns: [],
  copiesHere: 0,
  items: { 'i-pads': { code: 'BRPD001', name: 'BRAKE PADS', unit: 'PCS', oem: null, rack: null } },
});
const VIEW = {
  money: MONEY,
  bill: {
    id: 'id-C02-S000412',
    number: 'C02-S000412',
    kind: 'sale',
    status: 'finalized',
    businessDate: '2026-12-15',
    createdAt: '2026-12-15T09:32:00.000Z',
    salesman: 'Sara',
    customer: null,
    walkinPhone: '03219876543',
    returnOfDate: null,
  },
  sheet: { shopName: 'Delux Autos', headerLines: [], policy: null, paperFormat: 'a5' },
  void: null,
  lines: [
    {
      lineNo: 1,
      itemId: 'i-pads',
      code: 'BRPD001',
      name: 'BRAKE PADS',
      unit: 'PCS',
      qty: 1000,
      listPrice: 450000,
      unitPrice: 450000,
      lineDiscount: 0,
      amount: 450000,
      returned: null,
    },
  ],
  labour: [],
  totals: { lines: 450000, billDiscount: 0, rounding: 0, tax: 0, labour: 0, total: 450000 },
  payments: [
    {
      method: 'cash',
      name: 'Cash',
      amount: 450000,
      cashReceived: 500000,
      change: 50000,
      reference: null,
      bank: null,
    },
  ],
  related: { returns: [], returnOf: null, reissueOf: null, approvals: [], journal: null },
  copies: 2,
} as unknown as CounterBillView;

/** An item as the list has it, and its bills: how many each one has of it, and at what price. */
type SoldItem = FoundItem & { on: Record<string, NonNullable<FindBillRow['item']>> };
const sold = (code: string, name: string, over: Partial<SoldItem> = {}): SoldItem => ({
  id: `i-${code}`,
  code,
  name,
  variant: null,
  bills: Object.keys(over.on ?? {}).length,
  sold: qty(1000),
  last: '2026-12-14T09:32:00.000Z',
  on: {},
  ...over,
});
const atOnce: (text: string) => Promise<void> = () => Promise.resolve();
/** A Tuesday. */
const TODAY = '2026-12-15';
/** How many bills the counter reads in full at a time. */
const PAGE = 100;
function show({
  offline = false,
  view = VIEW,
  print = (): Promise<CopyOutcome> => Promise.resolve('printed'),
  /** What the counter's list waits for, by what is typed: nothing, unless a test holds it back. */
  held = atOnce,
  /** Why no return can start, as the counter answers it. */
  noReturn = null as string | null | Promise<string | null>,
  /** The counter's bills; of them a search finds those with its text in the number or the customer's name. */
  bills = ROWS,
  /** The cash desk's: no Return, and the bills whose cash is still to move. */
  waiting = undefined as ReadonlySet<string> | undefined,
  /** The items sold: a text finds those with it in the name or code, a whole code only its own; `on`: their bills. */
  items = [] as SoldItem[],
} = {}) {
  const asked: FindBillAsk[] = [];
  /** The pages read after the first. */
  const pages: number[] = [];
  const fetched: string[] = [];
  const printed: OpenedBill[] = [];
  const returned: string[] = [];
  const onClose = vi.fn();
  /** As `db/find-bill.ts` answers: the items when they are looked for, and by an item only its bills. */
  const looked = (ask: FindBillAsk) => {
    const q = ask.text.trim().toLowerCase();
    const label = items.filter((i) => i.code.toLowerCase() === q);
    const fits =
      q.length < 2 || q.startsWith('c0') ? [] : items.filter((i) => i.name.toLowerCase().includes(q));
    const chosen = label.length > 0 ? undefined : items.find((i) => i.id === ask.item);
    return {
      bills: bills
        .filter((r) => r.number.toLowerCase().includes(q) || r.customer?.name.toLowerCase().includes(q))
        .flatMap((r) => {
          if (chosen === undefined) return [r];
          const item = chosen.on[r.number];
          return item === undefined ? [] : [{ ...r, item }];
        }),
      items: label.length > 0 ? label : ask.item === undefined && fits.length > 0 ? fits : undefined,
    };
  };
  render(
    <I18nextProvider i18n={i18n}>
      <FindBillDialog
        counter={{
          findBillList: async (ask, split) => {
            asked.push(ask);
            expect(split).toBe(en.findBill.split);
            await held(ask.text);
            const found = looked(ask);
            return {
              today: TODAY,
              ids: found.bills.map((r) => r.id),
              rows: found.bills.slice(0, PAGE),
              ...(found.items && { items: found.items }),
            };
          },
          findBillRows: (ids, item) => {
            pages.push(ids.length);
            const read =
              item === undefined ? bills : looked({ text: '', period: null, sort: NEWEST, item }).bills;
            return Promise.resolve(read.filter((r) => ids.includes(r.id)));
          },
          findBillDetail: (id) => {
            const r = bills.find((x) => x.id === id);
            return Promise.resolve(r ? detail(r) : null);
          },
          serverBill: (number) => {
            fetched.push(number);
            return Promise.resolve(number === 'C02-S000412' ? view : null);
          },
        }}
        money={MONEY}
        timeZone="Asia/Karachi"
        deviceCode="C03"
        offline={offline}
        syncedAt="2026-12-15T11:20:00.000Z"
        head={{ shopName: 'Delux Autos', headerLines: ['Shop 14, Auto Market'], policy: null }}
        names={{ method: (c) => ({ cash: 'Cash' })[c] ?? c, person: (id) => id, fitter: () => null }}
        onPrint={(b) => {
          printed.push(b);
          return print();
        }}
        waiting={waiting}
        onReturn={
          waiting
            ? undefined
            : (id, from, item) => {
                returned.push(`${id} from the ${from}${item === undefined ? '' : `, found by ${item}`}`);
                return Promise.resolve(noReturn);
              }
        }
        onClose={onClose}
      />
    </I18nextProvider>,
  );
  const dialog = within(screen.getByRole('dialog'));
  const box = dialog.getByLabelText(en.findBill.search);
  return { dialog, box, asked, pages, fetched, printed, returned, onClose };
}
const plain = (s: string | null | undefined) => (s ?? '').replaceAll(String.fromCharCode(160), ' ');
const key = (el: Element, k: string) => fireEvent.keyDown(el, { key: k });
/** A scanner's key, 5 ms after its last one however busy this PC is. */
let scannedAt = 0;
const scanKey = (el: Element, k: string) => {
  const event = createEvent.keyDown(el, { key: k });
  scannedAt += 5;
  Object.defineProperty(event, 'timeStamp', { value: scannedAt });
  fireEvent(el, event);
};
/** The list, as the keys reach it. */
const table = () => document.querySelector('[aria-keyshortcuts^="ArrowUp"]')!;
const selected = (dialog: ReturnType<typeof show>['dialog']) =>
  dialog.getAllByRole('option').findIndex((o) => o.getAttribute('aria-selected') === 'true');

// Only the clock: 4:30 pm in Karachi, ten minutes after the last sync.
beforeEach(() => void vi.setSystemTime('2026-12-15T11:30:00.000Z'));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Find bill: the list', () => {
  it("today's bills of every counter, this counter's marked, with customer, phone, payment, total and status", async () => {
    const { dialog, asked } = show();
    const options = await dialog.findAllByRole('option');
    expect(asked).toEqual([{ text: '', period: null, sort: NEWEST }]);
    expect(options).toHaveLength(3);
    expect(dialog.getByText('3 bills')).toBeTruthy();
    const first = plain(options[0]!.textContent);
    for (const text of [
      'C03-S004512',
      'Khan Motors',
      // A phone shows its last four digits only, as everywhere on the counter.
      'C0042 · •••• 4567',
      '3',
      'Split',
      'Rs 4,500',
    ])
      expect(first).toContain(text);
    expect(first).not.toContain('0300');
    expect(within(options[0]!).getByTestId('status').textContent).toBe('Part returned');
    expect(plain(options[1]!.textContent)).toContain(`${en.findBill.walkIn}•••• 6543`);
    // This counter's own bill has a dot, and says what it means.
    expect(options.map((o) => within(o).queryAllByText(en.findBill.mine).length)).toEqual([1, 0, 0]);
    expect(within(options[0]!).getByTitle(en.findBill.mine)).toBeTruthy();
    expect(within(options[2]!).getByTestId('status').textContent).toBe('Voided');
    // Only the time; what it means for other counters is in its tooltip.
    expect(plain(dialog.getByText(/^Synced/).textContent)).toBe('Synced 4:20 pm');
    expect(dialog.getByTitle(en.findBill.syncedHelp)).toBeTruthy();
  });

  it('searches as the text is typed, and counts what it found', async () => {
    const { dialog, box, asked } = show();
    await dialog.findAllByRole('option');
    fireEvent.change(box, { target: { value: '412' } });
    await waitFor(() => expect(dialog.getAllByRole('option')).toHaveLength(1));
    expect(asked.at(-1)!.text).toBe('412');
    expect(dialog.getByText('1 bill')).toBeTruthy();
  });

  it('one tag a bill: Voided, then Waiting at the desk, then what came back, then Corrected (W2-50, D-185)', async () => {
    const fixed = { replaces: 'C02-S000612' };
    const bills = [
      row('C02-S000612-1', fixed),
      row('C02-S000613-1', { ...fixed, status: 'returned' }),
      row('C02-S000614-1', { ...fixed, status: 'voided' }),
      row('C02-S000615'),
    ];
    const tags = (dialog: ReturnType<typeof show>['dialog']) =>
      dialog.getAllByRole('option').map((o) => within(o).queryByTestId('status')?.textContent ?? '');
    const counter = show({ bills });
    await counter.dialog.findAllByRole('option');
    expect(tags(counter.dialog)).toEqual(['Corrected', 'Returned', 'Voided', '']);
    // Which one it replaces is in the tooltip; the number's column holds only the number.
    expect(counter.dialog.getByText('Corrected').title).toBe('Replaces C02-S000612');
    expect(counter.dialog.getAllByRole('option')[0]!.textContent).not.toContain('C02-S000612C02');
    cleanup();

    const desk = show({ bills, waiting: new Set(bills.map((b) => b.id)) });
    await desk.dialog.findAllByRole('option');
    expect(tags(desk.dialog)).toEqual(['Waiting', 'Waiting', 'Voided', 'Waiting']);
  });
});

describe('Find bill: the periods (W2-76, D-185)', () => {
  const button = (dialog: ReturnType<typeof show>['dialog'], name: string) =>
    within(dialog.getByRole('group', { name: en.findBill.period })).getByRole('button', { name });
  const lit = (dialog: ReturnType<typeof show>['dialog']) =>
    within(dialog.getByRole('group', { name: en.findBill.period }))
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => b.textContent);
  /** What stands at the end of the row. */
  const said = (dialog: ReturnType<typeof show>['dialog']) =>
    plain(dialog.getByTestId('found').textContent).replaceAll(String.fromCharCode(8201), ' ');
  const alt = (el: Element, n: number, code = `Digit${n}`) =>
    fireEvent.keyDown(el, { key: String(n), code, altKey: true });

  it('opens on Today; each button lists its period, and its days stand at the end of the row', async () => {
    const { dialog, asked } = show();
    await dialog.findAllByRole('option');
    expect(lit(dialog)).toEqual(['Today']);
    expect(said(dialog)).toBe('3 billsTue, 15 Dec');
    const days: [FindPeriod, string][] = [
      ['yesterday', 'Mon, 14 Dec'],
      ['thisWeek', '14–15 Dec'],
      ['thisMonth', '1–15 Dec'],
      ['lastMonth', '1–30 Nov'],
      ['last90', 'since 17 Sept'],
      ['today', 'Tue, 15 Dec'],
    ];
    for (const [period, dates] of days) {
      fireEvent.click(button(dialog, en.findBill.periods[period]));
      await waitFor(() => expect(asked.at(-1)!.period).toBe(period));
      expect(lit(dialog)).toEqual([en.findBill.periods[period]]);
      await waitFor(() => expect(said(dialog).replaceAll(' – ', '–')).toBe(`3 bills${dates}`));
    }
  });

  it("Alt+1 to Alt+6 choose them, from the search box and from the list; each button's tooltip says its key", async () => {
    const { dialog, box, asked } = show();
    await dialog.findAllByRole('option');
    expect(button(dialog, 'Yesterday').title).toBe('Mon, 14 Dec (Alt+2)');
    alt(box, 2);
    await waitFor(() => expect(asked.at(-1)!.period).toBe('yesterday'));
    expect(document.activeElement).toBe(box);
    key(box, 'ArrowDown');
    alt(table(), 5);
    await waitFor(() => expect(asked.at(-1)!.period).toBe('lastMonth'));
    expect(document.activeElement).toBe(table());
    alt(table(), 6);
    await waitFor(() => expect(asked.at(-1)!.period).toBe('last90'));
    // The keys on the right of the keyboard write a letter with Alt in Windows.
    const before = asked.length;
    alt(table(), 1, 'Numpad1');
    alt(table(), 7);
    expect(asked).toHaveLength(before);
    expect(lit(dialog)).toEqual(['90 days']);
  });

  it('on an opened bill they do nothing', async () => {
    const { dialog, box, asked } = show();
    await dialog.findAllByRole('option');
    key(box, 'Enter');
    alt(await dialog.findByTestId('bill-sheet'), 2);
    expect(asked).toHaveLength(1);
    expect(dialog.queryByRole('group', { name: en.findBill.period })).toBeNull();
  });

  it('a number lights 90 days whatever was chosen; choosing a period takes the number out', async () => {
    const { dialog, box, asked } = show();
    await dialog.findAllByRole('option');
    fireEvent.click(button(dialog, 'Yesterday'));
    fireEvent.change(box, { target: { value: 'C02-S000412' } });
    expect(lit(dialog)).toEqual(['90 days']);
    await waitFor(() => expect(dialog.getAllByRole('option')).toHaveLength(1));
    expect(asked.at(-1)).toMatchObject({ text: 'C02-S000412', period: 'yesterday' });
    fireEvent.click(button(dialog, 'This week'));
    expect((box as HTMLInputElement).value).toBe('');
    expect(lit(dialog)).toEqual(['This week']);
    await waitFor(() => expect(asked.at(-1)).toMatchObject({ text: '', period: 'thisWeek' }));
    // A typed date: its day stands at the end.
    fireEvent.change(box, { target: { value: '2/12/2026' } });
    await waitFor(() => expect(said(dialog)).toBe('0 billsWed, 2 Dec'));
    expect(lit(dialog)).toEqual(['90 days']);
  });

  it('a name stays when a period is chosen; with none chosen it looks in all 90 days', async () => {
    const { dialog, box, asked } = show();
    await dialog.findAllByRole('option');
    fireEvent.change(box, { target: { value: 'khan' } });
    expect(lit(dialog)).toEqual(['90 days']);
    await waitFor(() => expect(dialog.getAllByRole('option')).toHaveLength(1));
    alt(box, 2);
    expect((box as HTMLInputElement).value).toBe('khan');
    await waitFor(() => expect(asked.at(-1)).toMatchObject({ text: 'khan', period: 'yesterday' }));
    expect(lit(dialog)).toEqual(['Yesterday']);
  });
});

describe('Find bill: the order (W2-76, D-185)', () => {
  const heading = (dialog: ReturnType<typeof show>['dialog'], name: string) =>
    dialog.getByRole('columnheader', { name });
  const press = (dialog: ReturnType<typeof show>['dialog'], name: string) =>
    fireEvent.click(within(heading(dialog, name)).getByRole('button'));

  it('a press on a heading sorts, the next reverses, the third goes back to newest first', async () => {
    const { dialog, box, asked } = show();
    await dialog.findAllByRole('option');
    expect(heading(dialog, 'Date and time').getAttribute('aria-sort')).toBe('descending');
    const total = within(heading(dialog, 'Total')).getByRole('button');
    expect(total.title).toBe('Total, highest first');
    key(box, 'ArrowDown');
    press(dialog, 'Total');
    await waitFor(() => expect(asked.at(-1)!.sort).toEqual({ by: 'total', up: false }));
    expect(heading(dialog, 'Total').getAttribute('aria-sort')).toBe('descending');
    expect(heading(dialog, 'Date and time').getAttribute('aria-sort')).toBe('none');
    // From the top of the new order, with the keys in the list.
    await waitFor(() => expect(selected(dialog)).toBe(0));
    expect(document.activeElement).toBe(table());
    press(dialog, 'Total');
    await waitFor(() => expect(asked.at(-1)!.sort).toEqual({ by: 'total', up: true }));
    press(dialog, 'Total');
    await waitFor(() => expect(asked.at(-1)!.sort).toEqual(NEWEST));
    // The first press of each: the newest and the highest first, or from A.
    for (const [name, sort] of [
      ['Bill no.', { by: 'number', up: true }],
      ['Customer', { by: 'customer', up: true }],
      ['Items', { by: 'lines', up: false }],
      ['Paid by', { by: 'paidBy', up: true }],
      ['Date and time', { by: 'when', up: false }],
    ] as const) {
      press(dialog, name);
      await waitFor(() => expect(asked.at(-1)!.sort).toEqual(sort));
    }
    press(dialog, 'Date and time');
    await waitFor(() => expect(asked.at(-1)!.sort).toEqual({ by: 'when', up: true }));
    // The tags have no heading to read, and nothing to sort.
    expect(within(heading(dialog, en.findBill.col.status)).queryByRole('button')).toBeNull();
  });

  it('← → and S do it in the list; in the search box they stay keys of the box', async () => {
    const { dialog, box, asked } = show();
    await dialog.findAllByRole('option');
    for (const k of ['ArrowLeft', 'ArrowRight', 's']) key(box, k);
    expect(asked).toHaveLength(1);
    key(box, 'ArrowDown');
    key(table(), 'ArrowRight');
    await waitFor(() => expect(asked.at(-1)!.sort).toEqual({ by: 'customer', up: true }));
    key(table(), 's');
    await waitFor(() => expect(asked.at(-1)!.sort).toEqual({ by: 'customer', up: false }));
    key(table(), 'ArrowLeft');
    await waitFor(() => expect(asked.at(-1)!.sort).toEqual(NEWEST));
    key(table(), 'ArrowLeft');
    key(table(), 'ArrowLeft');
    // Round, from the first column to the last.
    await waitFor(() => expect(asked.at(-1)!.sort).toEqual({ by: 'total', up: false }));
  });

  it('the order stays when the period or the text changes', async () => {
    const { dialog, box, asked } = show();
    await dialog.findAllByRole('option');
    press(dialog, 'Total');
    fireEvent.click(dialog.getByRole('button', { name: 'Yesterday' }));
    fireEvent.change(box, { target: { value: 'khan' } });
    await waitFor(() =>
      expect(asked.at(-1)).toEqual({ text: 'khan', period: 'yesterday', sort: { by: 'total', up: false } }),
    );
  });
});

describe('Find bill: more bills than are read at once (W2-76, D-185)', () => {
  const many = Array.from({ length: 250 }, (_, i) => row(`C02-S${String(900000 - i)}`));
  /** Rows of 36 px in a list of 500: a browser's numbers, which jsdom has none of. */
  const sized = () => {
    const el = table();
    Object.defineProperties(el, {
      clientHeight: { configurable: true, value: 500 },
      scrollHeight: { configurable: true, get: () => el.querySelectorAll('[role=option]').length * 36 },
    });
    return el;
  };
  const count = (dialog: ReturnType<typeof show>['dialog']) => dialog.getAllByRole('option').length;

  it('counts them all, and reads more as the list is scrolled; the chosen bill stays', async () => {
    const { dialog, pages } = show({ bills: many });
    await dialog.findAllByRole('option');
    expect(dialog.getByText('250 bills')).toBeTruthy();
    expect(count(dialog)).toBe(100);
    const el = sized();
    fireEvent.click(dialog.getAllByRole('option')[3]!);
    el.scrollTop = 1000;
    fireEvent.scroll(el);
    expect(pages).toEqual([]);
    el.scrollTop = 3000;
    fireEvent.scroll(el);
    // Twice for the same bills is once.
    fireEvent.scroll(el);
    await waitFor(() => expect(count(dialog)).toBe(200));
    expect(pages).toEqual([100]);
    expect(el.scrollTop).toBe(3000);
    expect(selected(dialog)).toBe(3);
    el.scrollTop = 6700;
    fireEvent.scroll(el);
    await waitFor(() => expect(count(dialog)).toBe(250));
    fireEvent.scroll(el);
    expect(pages).toEqual([100, 50]);
    expect(dialog.getAllByRole('option').map((o) => o.textContent.slice(0, 11))).toEqual(
      many.map((r) => r.number),
    );
  });

  it('so do the keys, and the next bill of an opened one', async () => {
    const { dialog, box, pages } = show({ bills: many });
    await dialog.findAllByRole('option');
    key(box, 'PageDown');
    for (let i = 0; i < 7; i += 1) key(table(), 'PageDown');
    await waitFor(() => expect(count(dialog)).toBe(200));
    expect(selected(dialog)).toBe(80);
    for (let i = 0; i < 2; i += 1) key(table(), 'PageDown');
    key(table(), 'ArrowUp');
    // The 100th, then the one after it.
    key(table(), 'Enter');
    const sheet = await dialog.findByTestId('bill-sheet');
    expect(sheet.getAttribute('aria-label')).toBe(many[99]!.number);
    key(sheet, 'ArrowRight');
    await waitFor(() =>
      expect(dialog.getByTestId('bill-sheet').getAttribute('aria-label')).toBe(many[100]!.number),
    );
    expect(pages).toEqual([100]);
  });

  it('bills read for a list that has gone are not added to the new one', async () => {
    const { dialog, pages } = show({ bills: many });
    await dialog.findAllByRole('option');
    const el = sized();
    el.scrollTop = 3000;
    fireEvent.scroll(el);
    fireEvent.click(dialog.getByRole('button', { name: 'Yesterday' }));
    await waitFor(() => expect(el.scrollTop).toBe(0));
    expect(pages).toEqual([100]);
    expect(count(dialog)).toBe(100);
  });
});

describe('Find bill: nothing to show (W2-76, D-185)', () => {
  const nothing = (dialog: ReturnType<typeof show>['dialog']) => dialog.findByTestId('nothing');

  it('says what it looked for and where, and what to try; Enter does nothing', async () => {
    const { dialog, box, fetched } = show({ bills: [] });
    expect((await nothing(dialog)).textContent).toBe(
      'No bills yet todayPick another period above, or press F2 to search',
    );
    const pick = (name: string) => fireEvent.click(dialog.getByRole('button', { name }));
    for (const [name, says] of [
      ['Yesterday', 'No bills yesterday'],
      ['This week', 'No bills this week'],
      ['This month', 'No bills this month'],
      ['Last month', 'No bills last month'],
      ['90 days', 'No bills in the last 90 days'],
    ] as const) {
      pick(name);
      await waitFor(() => expect(dialog.getByTestId('nothing').textContent).toContain(says));
    }
    pick('Yesterday');
    fireEvent.change(box, { target: { value: 'rehman' } });
    await waitFor(() =>
      expect(dialog.getByTestId('nothing').textContent).toBe(
        'No bill for “rehman” yesterdayPick a longer period above, or press F2 to search again',
      ),
    );
    fireEvent.change(box, { target: { value: 'C03-S009999' } });
    await waitFor(() =>
      expect(dialog.getByTestId('nothing').textContent).toBe(
        'No bill found for “C03-S009999”It may be older than 90 days, or made on a counter that’s offline. Press F2 to search again',
      ),
    );
    for (const k of ['Enter', 'F3']) key(box, k);
    expect(dialog.queryByTestId('bill-sheet')).toBeNull();
    expect(fetched).toEqual([]);
    // There is nothing to sort either, and no button in the middle.
    expect(within(dialog.getByRole('columnheader', { name: 'Total' })).queryByRole('button')).toBeNull();
    expect(within(dialog.getByTestId('nothing')).queryByRole('button')).toBeNull();
  });
});

describe('Find bill: the bill', () => {
  it("opens another counter's bill from the server, whole: its salesman, cash received and copies", async () => {
    const { dialog, box, fetched } = show();
    await dialog.findAllByRole('option');
    key(box, 'ArrowDown');
    key(dialog.getAllByRole('option')[1]!, 'Enter');
    const sheet = await dialog.findByTestId('bill-sheet');
    expect(fetched).toEqual(['C02-S000412']);
    const text = plain(sheet.textContent);
    for (const t of [
      'SALE BILL',
      // The whole phone: the bill is this customer's.
      '03219876543',
      'Sara',
      'Rs 5,000',
      '2 copies printed',
      en.findBill.sheet.source.server,
    ])
      expect(text).toContain(t);
    expect(dialog.getByRole('heading', { name: 'Bill C02-S000412' })).toBeTruthy();
  });

  it('has the note of the bill, as it is on the paper; a bill without one says nothing of it (W2-75, D-184)', async () => {
    const note = 'Deliver to House 14-B, Block 5';
    const { dialog, box } = show({ view: { ...VIEW, bill: { ...VIEW.bill, note } } });
    await dialog.findAllByRole('option');
    key(box, 'ArrowDown');
    key(dialog.getAllByRole('option')[1]!, 'Enter');
    await dialog.findByText(en.findBill.sheet.source.server);
    expect(plain(dialog.getByTestId('sheet-note').textContent)).toBe(`${en.findBill.sheet.note}${note}`);
    cleanup();

    const without = show();
    await without.dialog.findAllByRole('option');
    key(without.box, 'ArrowDown');
    key(without.dialog.getAllByRole('option')[1]!, 'Enter');
    await without.dialog.findByText(en.findBill.sheet.source.server);
    expect(without.dialog.queryByTestId('sheet-note')).toBeNull();
  });

  it('offline, or without an answer, it is the summary: When online for what the counter lacks', async () => {
    const { dialog, box, fetched } = show({ offline: true });
    await dialog.findAllByRole('option');
    key(box, 'ArrowDown');
    key(dialog.getAllByRole('option')[1]!, 'Enter');
    const sheet = await dialog.findByTestId('bill-sheet');
    expect(fetched).toEqual([]);
    expect(within(sheet).getByRole('status').textContent).toBe(en.findBill.sheet.offline);
    expect(within(sheet).getAllByText(en.findBill.sheet.whenOnline).length).toBeGreaterThanOrEqual(3);
  });

  it('← → move to the previous or next bill of the list; Esc steps back to the list, then closes', async () => {
    const { dialog, box, onClose } = show();
    await dialog.findAllByRole('option');
    key(box, 'Enter');
    let sheet = await dialog.findByTestId('bill-sheet');
    expect(sheet.getAttribute('aria-label')).toBe('C03-S004512');
    key(sheet, 'ArrowRight');
    await waitFor(() =>
      expect(dialog.getByTestId('bill-sheet').getAttribute('aria-label')).toBe('C02-S000412'),
    );
    sheet = dialog.getByTestId('bill-sheet');
    key(sheet, 'ArrowLeft');
    await waitFor(() =>
      expect(dialog.getByTestId('bill-sheet').getAttribute('aria-label')).toBe('C03-S004512'),
    );
    key(dialog.getByTestId('bill-sheet'), 'Escape');
    await waitFor(() => expect(dialog.queryByTestId('bill-sheet')).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    key(await dialog.findByLabelText(en.findBill.search), 'Escape');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('Find bill: the copy and the return', () => {
  it("P prints a copy of another counter's bill from the server's whole bill", async () => {
    const { dialog, box, printed } = show();
    await dialog.findAllByRole('option');
    key(box, 'ArrowDown');
    key(dialog.getAllByRole('option')[1]!, 'p');
    await dialog.findByText('Copy of C02-S000412 printed');
    expect(printed).toHaveLength(1);
    expect(printed[0]!.view).toBe(VIEW);
    expect(printed[0]!.detail.row.id).toBe('id-C02-S000412');
  });

  it("offline, P on another counter's bill prints nothing and says why; its button is off", async () => {
    const { dialog, box, printed } = show({ offline: true });
    await dialog.findAllByRole('option');
    const copy = () => dialog.getByRole('button', { name: new RegExp(`^${en.findBill.print}`) });
    // This counter's own bill copies offline too.
    expect(copy().getAttribute('aria-disabled')).toBeNull();
    key(box, 'ArrowDown');
    expect(copy().getAttribute('aria-disabled')).toBe('true');
    key(dialog.getAllByRole('option')[1]!, 'p');
    await dialog.findByText(en.findBill.needsConnection);
    expect(printed).toEqual([]);
  });

  // CI, 15 Dec (PR #338): Enter takes the search box away, and the dialog's focus guard puts the focus on the dialog
  // itself; P pressed there printed nothing, because the keys were heard only inside it.
  it('the keys work wherever the focus is in the dialog, and Enter puts it on the bill', async () => {
    const { dialog, box, printed } = show();
    await dialog.findAllByRole('option');
    // The second bill: another counter's, which the server answers whole, so its copy prints.
    key(box, 'ArrowDown');
    key(screen.getByRole('dialog'), 'Enter');
    const sheet = await dialog.findByTestId('bill-sheet');
    expect(sheet.getAttribute('aria-label')).toBe('C02-S000412');
    // The focus is on the bill's panel (it scrolls with ↑ ↓), which holds the sheet.
    await waitFor(() => expect(document.activeElement?.contains(sheet)).toBe(true));
    expect(document.activeElement).not.toBe(screen.getByRole('dialog'));
    key(screen.getByRole('dialog'), 'p');
    await dialog.findByText('Copy of C02-S000412 printed');
    expect(printed).toHaveLength(1);
    key(screen.getByRole('dialog'), 'ArrowLeft');
    await waitFor(() =>
      expect(dialog.getByTestId('bill-sheet').getAttribute('aria-label')).toBe('C03-S004512'),
    );
  });

  it('P in the search box is a letter of the search, not a copy', async () => {
    const { dialog, box, printed } = show();
    await dialog.findAllByRole('option');
    key(box, 'p');
    expect(printed).toEqual([]);
  });

  it('F3 starts a return of the selected bill, from the list or the bill', async () => {
    const { dialog, box, returned } = show();
    await dialog.findAllByRole('option');
    key(box, 'F3');
    key(box, 'ArrowDown');
    key(dialog.getAllByRole('option')[1]!, 'Enter');
    key(await dialog.findByTestId('bill-sheet'), 'F3');
    expect(returned).toEqual(['id-C03-S004512 from the list', 'id-C02-S000412 from the bill']);
  });

  it('says why no return can start, until the next move (W2-76, D-185)', async () => {
    const { dialog, box } = show({ noReturn: en.findBill.holdFirst });
    await dialog.findAllByRole('option');
    key(box, 'F3');
    expect(await dialog.findByText(en.findBill.holdFirst)).toBeTruthy();
    key(box, 'ArrowDown');
    expect(dialog.queryByText(en.findBill.holdFirst)).toBeNull();
  });

  it('while the desk is asked about the bill it says so, and F3 again or P asks nothing more (W2-76)', async () => {
    let answer: (why: string | null) => void = () => {};
    const { dialog, box, returned, printed } = show({
      noReturn: new Promise<string | null>((go) => (answer = go)),
    });
    await dialog.findAllByRole('option');
    key(box, 'F3');
    expect(dialog.getByText(en.findBill.reading)).toBeTruthy();
    key(box, 'F3');
    key(dialog.getAllByRole('option')[0]!, 'p');
    await act(() => {
      answer(null);
      return Promise.resolve();
    });
    expect(returned).toEqual(['id-C03-S004512 from the list']);
    expect(printed).toEqual([]);
    expect(dialog.queryByText(en.findBill.reading)).toBeNull();
  });

  it('back from Return in the search box, its text is selected: the next scan takes its place (W2-76)', async () => {
    const { dialog, box } = show();
    fireEvent.change(box, { target: { value: 'C02-S000412' } });
    await waitFor(() => expect(dialog.getAllByRole('option')).toHaveLength(1));
    const field = box as HTMLInputElement;
    const end = field.value.length;
    field.setSelectionRange(end, end);
    // Return had the keys, and gave them back.
    field.blur();
    field.focus();
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, end]);
  });

  it('a voided bill has no return: the button is off, and F3 says why', async () => {
    const { dialog, box, returned } = show();
    await dialog.findAllByRole('option');
    key(box, 'ArrowDown');
    key(dialog.getAllByRole('option')[1]!, 'ArrowDown');
    const back = dialog.getByRole('button', { name: new RegExp(`^${en.findBill.return}`) });
    expect(back.getAttribute('aria-disabled')).toBe('true');
    key(dialog.getAllByRole('option')[2]!, 'F3');
    expect(returned).toEqual([]);
    expect(dialog.getByText(en.findBill.voidedNoReturn)).toBeTruthy();
  });
});

// CI, 30 Dec (till.spec.ts): a bill's number and Enter opened another bill, the first of the list still on the screen. A
// scanner's Enter comes right after the number, before the counter has listed what was scanned.
describe('Find bill: Enter before the list is back', () => {
  /** The list of today is there; the one of what is typed comes only when the test lets it. */
  const slowly = async (over: Parameters<typeof show>[0] = {}) => {
    const answers = new Map<string, () => void>();
    const shown = show({
      ...over,
      held: (text) => (text === '' ? Promise.resolve() : new Promise((go) => answers.set(text, go))),
    });
    await shown.dialog.findAllByRole('option');
    const scan = (text: string, k = 'Enter') => {
      fireEvent.change(shown.box, { target: { value: text } });
      key(shown.box, k);
    };
    const answer = (text: string) =>
      act(async () => {
        answers.get(text)!();
        await Promise.resolve();
      });
    return { ...shown, scan, answer };
  };
  const button = (dialog: ReturnType<typeof show>['dialog'], name: string) =>
    dialog.getByRole('button', { name: new RegExp(`^${name}`) });

  it('a scanned number opens its own bill, once it is found', async () => {
    const { dialog, scan, answer } = await slowly();
    scan('C02-S000412');
    expect(dialog.queryByTestId('bill-sheet')).toBeNull();
    await answer('C02-S000412');
    const sheet = await dialog.findByTestId('bill-sheet');
    expect(sheet.getAttribute('aria-label')).toBe('C02-S000412');
    // One bill was found, and it is this one: nothing before or after it.
    for (const name of [en.findBill.previous, en.findBill.next])
      expect(button(dialog, name).getAttribute('aria-disabled')).toBe('true');
  });

  it('so do F3 and Print copy: never the first bill of the old list', async () => {
    const back = await slowly();
    back.scan('C02-S000412', 'F3');
    expect(back.returned).toEqual([]);
    await back.answer('C02-S000412');
    expect(back.returned).toEqual(['id-C02-S000412 from the list']);
    cleanup();

    const copy = await slowly();
    fireEvent.change(copy.box, { target: { value: 'C02-S000412' } });
    fireEvent.click(button(copy.dialog, en.findBill.print));
    await copy.answer('C02-S000412');
    await copy.dialog.findByText('Copy of C02-S000412 printed');
    expect(copy.printed.map((b) => b.detail.row.id)).toEqual(['id-C02-S000412']);
  });

  it('a voided bill scanned for a return says why it has none', async () => {
    const { dialog, returned, scan, answer } = await slowly();
    scan('C01-S000100', 'F3');
    await answer('C01-S000100');
    expect(await dialog.findByText(en.findBill.voidedNoReturn)).toBeTruthy();
    expect(returned).toEqual([]);
  });

  it('a number nobody has opens nothing', async () => {
    const { dialog, fetched, scan, answer } = await slowly();
    scan('C09-S999999');
    await answer('C09-S999999');
    expect(await dialog.findByText('No bill found for “C09-S999999”')).toBeTruthy();
    expect(dialog.queryByTestId('bill-sheet')).toBeNull();
    expect(fetched).toEqual([]);
  });

  it('typed on after Enter: it waits for a new Enter', async () => {
    const { dialog, box, scan, answer } = await slowly();
    scan('C02');
    fireEvent.change(box, { target: { value: 'C02-S000412' } });
    await answer('C02');
    await answer('C02-S000412');
    await waitFor(() => expect(dialog.getAllByRole('option')).toHaveLength(1));
    expect(dialog.queryByTestId('bill-sheet')).toBeNull();
    key(box, 'Enter');
    expect((await dialog.findByTestId('bill-sheet')).getAttribute('aria-label')).toBe('C02-S000412');
  });

  it('closed before the list is back: no return starts after it', async () => {
    const { returned, scan, answer } = await slowly();
    scan('C02-S000412', 'F3');
    cleanup();
    await answer('C02-S000412');
    expect(returned).toEqual([]);
  });

  it('scanned as soon as the screen opens, before its first list', async () => {
    let first = () => {};
    const { dialog, box } = show({
      held: (text) => (text === '' ? new Promise((go) => (first = go)) : Promise.resolve()),
    });
    fireEvent.change(box, { target: { value: 'C02-S000412' } });
    key(box, 'Enter');
    first();
    expect((await dialog.findByTestId('bill-sheet')).getAttribute('aria-label')).toBe('C02-S000412');
  });
});

// W2-59 part F (D-169): one bar under the screen; its buttons do what their keys do.
describe('Find bill: the bar', () => {
  /** The buttons outside the list and its periods. */
  const words = (dialog: ReturnType<typeof show>['dialog']) =>
    dialog
      .getAllByRole('button')
      .filter((b) => b.closest('[role=group], [role=columnheader]') === null)
      .map((b) => b.getAttribute('aria-label') ?? b.textContent);
  const press = (dialog: ReturnType<typeof show>['dialog'], name: string) =>
    fireEvent.click(dialog.getByRole('button', { name: new RegExp(`^${name}`) }));

  it('the list and the bill each have their own buttons, and the main one last', async () => {
    const { dialog, onClose } = show();
    await dialog.findAllByRole('option');
    expect(words(dialog)).toEqual([
      `${en.findBill.close}Esc`,
      `${en.findBill.return}F3`,
      `${en.findBill.print}P`,
      `${en.findBill.open}Enter`,
    ]);
    press(dialog, en.findBill.open);
    await dialog.findByTestId('bill-sheet');
    expect(words(dialog)).toEqual([
      en.findBill.previous,
      en.findBill.next,
      `${en.findBill.back}Esc`,
      `${en.findBill.return}F3`,
      `${en.findBill.print}P`,
    ]);
    // The first bill of the list: nothing before it.
    expect(dialog.getByRole('button', { name: en.findBill.previous }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    press(dialog, en.findBill.next);
    expect(await dialog.findByRole('heading', { name: 'Bill C02-S000412' })).toBeTruthy();
    expect(dialog.getByTestId('copies').textContent).toBe('2 copies printed');
    press(dialog, en.findBill.print);
    await dialog.findByText('Copy of C02-S000412 printed');
    // The bill on the screen counts the copy just made.
    expect(dialog.getByTestId('copies').textContent).toBe('3 copies printed');
    press(dialog, en.findBill.back);
    await waitFor(() => expect(dialog.queryByTestId('bill-sheet')).toBeNull());
    press(dialog, en.findBill.close);
    expect(onClose).toHaveBeenCalled();
  });

  it('nothing found: it says so and why a bill may be missing, and there is nothing to open', async () => {
    const { dialog, box } = show();
    await dialog.findAllByRole('option');
    fireEvent.change(box, { target: { value: '999999' } });
    expect(await dialog.findByText('No bill found for “999999”')).toBeTruthy();
    expect(dialog.getByText(en.findBill.noneHelp.all)).toBeTruthy();
    for (const name of [en.findBill.open, en.findBill.print, en.findBill.return])
      expect(dialog.getByRole('button', { name: new RegExp(`^${name}`) }).getAttribute('aria-disabled')).toBe(
        'true',
      );
  });
});

// W2-77 (D-186), the owner's boards 17 to 25 of 2 Jan: somebody comes back with a part, and no bill.
describe('Find bill: by an item', () => {
  const each = (units: number, ...prices: number[]) => ({
    qty: qty(units * 1000),
    prices: prices.map(money),
  });
  const CULTUS = sold('FNBL001', 'FAN BELT CULTUS', {
    variant: '4PK-855',
    sold: qty(1234500),
    on: { 'C03-S004512': each(1, 130000), 'C01-S000100': each(2, 130000, 125000) },
  });
  const COROLLA = sold('FNBL002', 'FAN BELT COROLLA', { on: { 'C02-S000412': each(-1, 185000) } });
  /** Its name has a customer's in it. */
  const MAT = sold('FLMT004', 'KHANPUR FLOOR MAT', { on: { 'C02-S000412': each(1, 90000) } });
  const ITEMS = [CULTUS, COROLLA, MAT];
  type Shown = ReturnType<typeof show>;

  const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
  const button = (dialog: Shown['dialog'], name: string) =>
    dialog.getByRole('button', { name: new RegExp(`^${name}`) });
  const off = (dialog: Shown['dialog'], name: string) =>
    button(dialog, name).getAttribute('aria-disabled') === 'true';
  const headings = (dialog: Shown['dialog']) => dialog.getAllByRole('columnheader').map((h) => h.textContent);
  const numbers = (dialog: Shown['dialog']) =>
    dialog.getAllByRole('option').map((o) => /C0\d-S\d{6}/.exec(o.textContent)?.[0]);
  const chip = () => document.querySelector<HTMLElement>('[data-testid="item"]');
  const counted = (dialog: Shown['dialog']) => plain(dialog.getByTestId('found').textContent);
  const lit = (dialog: Shown['dialog']) =>
    within(dialog.getByRole('group', { name: en.findBill.period })).getByRole('button', { pressed: true })
      .textContent;
  const itemList = (dialog: Shown['dialog']) =>
    dialog.findByRole('listbox', { name: en.findBill.items.list });
  const billList = (dialog: Shown['dialog']) => dialog.findByRole('listbox', { name: en.findBill.results });
  const BILLS = ['Bill no.', 'Date and time', 'Customer', 'Items', 'Paid by', 'Total', ''];
  const ITEM_BILLS = ['Bill no.', 'Date and time', 'Customer', 'Qty', 'Price', 'Paid by', 'Bill total', ''];

  /** The fan belts are listed; the keys are still in the search box. */
  const belts = async (over: Parameters<typeof show>[0] = {}) => {
    const shown = show({ items: ITEMS, ...over });
    await shown.dialog.findAllByRole('option');
    type(shown.box, 'fan belt');
    await itemList(shown.dialog);
    return shown;
  };
  /** The bills of the first one are. */
  const cultus = async (over: Parameters<typeof show>[0] = {}) => {
    const shown = await belts(over);
    key(shown.box, 'Enter');
    await waitFor(() => expect(headings(shown.dialog)).toEqual(ITEM_BILLS));
    return shown;
  };

  it('a text no bill fits lists the items sold: their code and size, bills, how many and when last', async () => {
    const { dialog, asked } = await belts();
    const options = dialog.getAllByRole('option');
    expect(headings(dialog)).toEqual(['Item', 'Bills', 'Sold', 'Last sold']);
    expect(plain(options[0]!.textContent)).toBe(
      'FAN BELT CULTUSFNBL001 · 4PK-85521,234.514-Dec-2026, 2:32 pm',
    );
    expect(plain(options[1]!.textContent)).toBe('FAN BELT COROLLAFNBL0021114-Dec-2026, 2:32 pm');
    expect(counted(dialog)).toBe('2 itemssince 17 Sept');
    expect(lit(dialog)).toBe('90 days');
    expect(selected(dialog)).toBe(0);
    // Nothing to return or to copy here, and no order to change.
    for (const name of [en.findBill.return, en.findBill.print]) expect(off(dialog, name)).toBe(true);
    expect(button(dialog, en.findBill.items.open)).toBeTruthy();
    key(table(), 's');
    key(table(), 'ArrowRight');
    expect(asked.every((a) => a.sort.by === 'when' && !a.sort.up)).toBe(true);
    expect(chip()).toBeNull();
  });

  it('F3 and P do nothing on an item', async () => {
    const { dialog, box, returned, printed } = await belts();
    key(box, 'F3');
    key(table(), 'p');
    await act(() => new Promise((done) => setTimeout(done, 80)));
    expect([returned, printed]).toEqual([[], []]);
    expect(dialog.queryByTestId('bill-sheet')).toBeNull();
  });

  it('a text bills fit lists them as before, and Enter opens the first', async () => {
    const { dialog, box } = show({ items: ITEMS });
    await dialog.findAllByRole('option');
    type(box, '412');
    await waitFor(() => expect(numbers(dialog)).toEqual(['C02-S000412']));
    expect(headings(dialog)).toEqual(BILLS);
    key(box, 'Enter');
    expect((await dialog.findByTestId('bill-sheet')).getAttribute('aria-label')).toBe('C02-S000412');
  });

  it('Enter, a double click or the button on an item opens its bills: the chip, Qty and Price, newest first', async () => {
    const { dialog, box, asked } = await belts();
    key(box, 'Enter');
    await waitFor(() => expect(numbers(dialog)).toEqual(['C03-S004512', 'C01-S000100']));
    expect(asked.at(-1)).toEqual({ text: '', period: null, sort: NEWEST, item: CULTUS.id });
    expect(headings(dialog)).toEqual(ITEM_BILLS);
    expect(chip()!.textContent).toBe('FAN BELT CULTUSFNBL001 · 4PK-855');
    expect((box as HTMLInputElement).value).toBe('');
    expect((box as HTMLInputElement).placeholder).toBe('Customer or phone…');
    // It opens with the days it was counted in.
    expect(lit(dialog)).toBe('90 days');
    expect(counted(dialog)).toBe('2 billssince 17 Sept');
    const [first, second] = dialog.getAllByRole('option');
    expect(plain(first!.textContent)).toContain('•••• 45671Rs 1,300SplitRs 4,500');
    // On it twice, at two prices: both in the tooltip.
    expect(within(second!).getByText('Mixed').title.replaceAll(String.fromCharCode(160), ' ')).toBe(
      'Rs 1,300 · Rs 1,250',
    );
    cleanup();

    const clicked = await belts();
    fireEvent.doubleClick(clicked.dialog.getAllByRole('option')[1]!);
    // Brought back: below zero.
    await waitFor(() =>
      expect(plain(clicked.dialog.getAllByRole('option')[0]!.textContent)).toContain(
        '-1Rs 1,850CashRs 4,500',
      ),
    );
    expect(chip()!.textContent).toContain('FAN BELT COROLLA');
    cleanup();

    const pressed = await belts();
    fireEvent.click(button(pressed.dialog, en.findBill.items.open));
    await waitFor(() => expect(chip()).not.toBeNull());
  });

  it('opens with the days it was counted in, also when digits looked in all of them', async () => {
    const belt = sold('HOSE001', 'FUEL HOSE 44650', { on: { 'C02-S000412': each(1, 1000) } });
    const { dialog, box, asked } = show({ items: [belt] });
    await dialog.findAllByRole('option');
    fireEvent.click(button(dialog, 'Yesterday'));
    type(box, '44650');
    await itemList(dialog);
    expect(lit(dialog)).toBe('90 days');
    key(box, 'Enter');
    await waitFor(() => expect(asked.at(-1)!.item).toBe(belt.id));
    expect(asked.at(-1)!.period).toBe('last90');
    expect(lit(dialog)).toBe('90 days');
  });

  describe('when bills and items fit', () => {
    /** Khan Motors has one bill; one mat has his name in its own. */
    const both = async () => {
      const shown = show({ items: ITEMS });
      await shown.dialog.findAllByRole('option');
      type(shown.box, 'khan');
      await shown.dialog.findByText('1 item named “khan”');
      return shown;
    };
    const alsoRow = (dialog: Shown['dialog']) =>
      dialog.getByText('1 item named “khan”').closest('[role="option"]')!;

    it('the bills are shown with one row above them, never chosen by itself; Enter opens the first bill', async () => {
      const { dialog, box } = await both();
      expect(headings(dialog)).toEqual(BILLS);
      expect(counted(dialog)).toBe('1 billsince 17 Sept');
      expect(alsoRow(dialog).getAttribute('aria-selected')).toBe('false');
      key(box, 'Enter');
      expect((await dialog.findByTestId('bill-sheet')).getAttribute('aria-label')).toBe('C03-S004512');
    });

    it('↑ goes to it, its button says Show items, and Enter shows them', async () => {
      const { dialog, box } = await both();
      key(box, 'ArrowUp');
      expect(alsoRow(dialog).getAttribute('aria-selected')).toBe('true');
      expect(box.getAttribute('aria-activedescendant')).toBe(alsoRow(dialog).id);
      expect(off(dialog, en.findBill.return)).toBe(true);
      expect(button(dialog, en.findBill.items.show)).toBeTruthy();
      key(table(), 'ArrowDown');
      expect(alsoRow(dialog).getAttribute('aria-selected')).toBe('false');
      expect(button(dialog, en.findBill.open)).toBeTruthy();
      key(table(), 'ArrowUp');
      key(table(), 'Enter');
      await itemList(dialog);
      expect(counted(dialog)).toBe('1 itemsince 17 Sept');
      key(table(), 'Enter');
      await waitFor(() => expect(chip()!.textContent).toContain('KHANPUR FLOOR MAT'));
    });

    it('so does a click; typing on shows the bills again', async () => {
      const { dialog, box } = await both();
      fireEvent.click(alsoRow(dialog));
      await itemList(dialog);
      type(box, 'khan m');
      await billList(dialog);
      expect(numbers(dialog)).toEqual(['C03-S004512']);
    });

    it('Backspace in those items goes back to the bills', async () => {
      const { dialog } = await both();
      fireEvent.click(alsoRow(dialog));
      await itemList(dialog);
      key(table(), 'Backspace');
      await billList(dialog);
    });
  });

  describe('a scan', () => {
    /** What is typed is answered only when the test lets it; the first list is there. */
    const slowly = async () => {
      const answers = new Map<string, () => void>();
      const shown = show({
        items: ITEMS,
        held: (text) => (text === '' ? Promise.resolve() : new Promise((go) => answers.set(text, go))),
      });
      await shown.dialog.findAllByRole('option');
      const scan = (text: string) => {
        type(shown.box, text);
        key(shown.box, 'Enter');
      };
      const answer = (text: string) =>
        act(async () => {
          answers.get(text)!();
          await Promise.resolve();
        });
      return { ...shown, scan, answer };
    };

    it("of an item's label opens its bills, whatever the Enter found on the screen", async () => {
      const { dialog, scan, answer } = await slowly();
      scan('FNBL002');
      expect(dialog.queryByTestId('bill-sheet')).toBeNull();
      await answer('FNBL002');
      await waitFor(() => expect(numbers(dialog)).toEqual(['C02-S000412']));
      expect(chip()!.textContent).toContain('FAN BELT COROLLA');
    });

    it('of a bill leaves the item, and opens that bill', async () => {
      const { dialog, scan, answer } = await slowly();
      scan('FNBL001');
      await answer('FNBL001');
      await waitFor(() => expect(chip()).not.toBeNull());
      // Not one of the item's bills.
      scan('C02-S000412');
      expect(chip()).toBeNull();
      await answer('C02-S000412');
      expect((await dialog.findByTestId('bill-sheet')).getAttribute('aria-label')).toBe('C02-S000412');
    });

    it("of another item's label takes the place of the item; without Enter it lists that one", async () => {
      const { dialog, box, scan, answer } = await slowly();
      scan('FNBL001');
      await answer('FNBL001');
      await waitFor(() => expect(chip()).not.toBeNull());
      scan('FNBL002');
      await answer('FNBL002');
      await waitFor(() => expect(chip()!.textContent).toContain('FAN BELT COROLLA'));
      await waitFor(() => expect(numbers(dialog)).toEqual(['C02-S000412']));

      type(box, 'FNBL001');
      await answer('FNBL001');
      await waitFor(() => expect(chip()).toBeNull());
      await answer('FNBL001');
      await itemList(dialog);
      expect(counted(dialog)).toBe('1 itemsince 17 Sept');
      expect((box as HTMLInputElement).value).toBe('FNBL001');
    });

    it('while the keys are in the list is no row of keys: it goes to the search box', async () => {
      const shown = await cultus();
      const { dialog, box, printed, asked } = shown;
      key(box, 'ArrowDown');
      expect(document.activeElement).toBe(table());
      // P would print, S would sort and Enter would open a bill.
      const scan = (text: string) => {
        for (const k of text) {
          const at = document.activeElement!;
          if (at === box) type(box, (box as HTMLInputElement).value + k);
          else scanKey(at, k);
        }
        key(document.activeElement!, 'Enter');
      };
      const before = asked.length;
      scan('SPARK-P');
      expect(document.activeElement).toBe(box);
      expect((box as HTMLInputElement).value).toBe('SPARK-P');
      scan('');
      await act(() => new Promise((done) => setTimeout(done, 80)));
      expect(printed).toEqual([]);
      expect(asked.slice(before).every((a) => a.sort.by === 'when' && !a.sort.up)).toBe(true);
      expect(dialog.queryByTestId('bill-sheet')).toBeNull();

      // One key at a time is still a key.
      key(box, 'F2');
      type(box, '');
      await waitFor(() => expect(numbers(dialog)).toHaveLength(2));
      key(box, 'ArrowDown');
      key(table(), 'p');
      // Another counter's bill, which the server hasn't here: P was heard.
      await dialog.findByText(en.findBill.needsConnection);
    });

    it('on an opened bill closes it and is looked for', async () => {
      const { dialog, box } = await cultus();
      key(box, 'Enter');
      await dialog.findByTestId('bill-sheet');
      for (const k of 'FN') scanKey(screen.getByRole('dialog'), k);
      const again = await dialog.findByLabelText<HTMLInputElement>(en.findBill.search);
      expect(dialog.queryByTestId('bill-sheet')).toBeNull();
      expect(document.activeElement).toBe(again);
      // The next key comes after these, not in their place.
      expect([again.value, again.selectionStart, again.selectionEnd]).toEqual(['FN', 2, 2]);
    });

    it('the moment the bill is drawn too: the keys are in the search box after it', async () => {
      const { dialog, box } = await cultus();
      // Before React has run what comes after the drawing: a scan can be that fast.
      const drawn = new Promise<void>((done) => {
        const seen = new MutationObserver(() => {
          if (dialog.queryByTestId('bill-sheet') === null) return;
          seen.disconnect();
          done();
        });
        seen.observe(document.body, { childList: true, subtree: true });
      });
      key(box, 'Enter');
      await drawn;
      for (const k of 'FN') scanKey(document.querySelector('[role=dialog]')!, k);
      const again = dialog.getByLabelText<HTMLInputElement>(en.findBill.search);
      expect(document.activeElement).toBe(again);
      expect([again.value, again.selectionStart, again.selectionEnd]).toEqual(['FN', 2, 2]);
    });

    it('a letter held down is one press', async () => {
      const { dialog, box } = await cultus();
      key(box, 'ArrowDown');
      key(table(), 'p');
      fireEvent.keyDown(table(), { key: 'p', repeat: true });
      fireEvent.keyDown(table(), { key: 'p', repeat: true });
      await dialog.findByText(en.findBill.needsConnection);
      expect((box as HTMLInputElement).value).toBe('');
    });
  });

  describe('leaving the item', () => {
    it('its × goes back to the items, with what was typed before and the keys in the search box', async () => {
      const { dialog, box } = await cultus();
      type(box, 'khan');
      await waitFor(() => expect(numbers(dialog)).toEqual(['C03-S004512']));
      const leave = within(chip()!).getByRole('button', { name: en.findBill.items.leave });
      expect(leave.title).toBe('Choose another item (Backspace)');
      fireEvent.click(leave);
      await itemList(dialog);
      expect(chip()).toBeNull();
      expect((box as HTMLInputElement).value).toBe('fan belt');
      expect(document.activeElement).toBe(box);
      expect(headings(dialog)[0]).toBe('Item');
    });

    it('so does Backspace in the list or in an empty box; with text in the box it only takes a letter', async () => {
      const { dialog, box } = await cultus();
      type(box, 'kh');
      key(box, 'Backspace');
      expect(chip()).not.toBeNull();
      type(box, '');
      key(box, 'Backspace');
      await itemList(dialog);
      expect((box as HTMLInputElement).value).toBe('fan belt');

      key(box, 'Enter');
      await billList(dialog);
      key(box, 'ArrowDown');
      key(table(), 'Backspace');
      await itemList(dialog);
      expect(document.activeElement).toBe(box);
    });

    it('Backspace held down empties the box and stops there', async () => {
      const { box } = await cultus();
      fireEvent.keyDown(box, { key: 'Backspace', repeat: true });
      expect(chip()).not.toBeNull();
    });

    it('a date, a phone or the end of a number stays in it', async () => {
      const { box } = await cultus();
      for (const text of ['15/12/2026', '4567', '512', 'khan']) {
        type(box, text);
        expect(chip()).not.toBeNull();
      }
    });
  });

  it('Qty and Price sort as the others do, the most first; the order is of the item and goes with it', async () => {
    const { dialog, box, asked } = await cultus();
    const order = () => asked.at(-1)!.sort;
    const press = (name: string) => fireEvent.click(dialog.getByRole('button', { name }));
    expect(dialog.getByRole('button', { name: 'Qty' }).title).toBe('Quantity, highest first');
    press('Qty');
    await waitFor(() => expect(order()).toEqual({ by: 'qty', up: false }));
    expect(dialog.getByRole('button', { name: 'Qty' }).title).toBe('Quantity, lowest first');
    press('Price');
    await waitFor(() => expect(order()).toEqual({ by: 'price', up: false }));
    expect(dialog.getByRole('button', { name: 'Price' }).title).toBe('Price, lowest first');
    // ← → go along these columns, and not to *Items*, which isn't here.
    key(table(), 'ArrowLeft');
    await waitFor(() => expect(order().by).toBe('qty'));
    key(table(), 'ArrowLeft');
    await waitFor(() => expect(order().by).toBe('customer'));
    key(table(), 'ArrowRight');
    await waitFor(() => expect(order().by).toBe('qty'));

    type(box, '');
    key(box, 'Backspace');
    await itemList(dialog);
    expect(order()).toEqual(NEWEST);
  });

  it('opens newest first whatever the order was, and another order stays when it is left', async () => {
    const { dialog, box, asked } = show({ items: ITEMS });
    await dialog.findAllByRole('option');
    fireEvent.click(dialog.getByRole('button', { name: 'Items' }));
    type(box, 'fan belt');
    await itemList(dialog);
    key(box, 'Enter');
    await waitFor(() => expect(asked.at(-1)).toMatchObject({ item: CULTUS.id, sort: NEWEST }));
    await billList(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Bill total' }));
    await waitFor(() => expect(asked.at(-1)!.sort).toEqual({ by: 'total', up: false }));
    key(table(), 'Backspace');
    await waitFor(() => expect(asked.at(-1)!.item).toBeUndefined());
    expect(asked.at(-1)!.sort).toEqual({ by: 'total', up: false });
  });

  it('the periods stay in the item, and say when no bill of it is there', async () => {
    const { dialog, box, asked } = await cultus({
      bills: ROWS.filter((r) => r.number !== 'C02-S000412'),
    });
    fireEvent.click(button(dialog, 'Yesterday'));
    await waitFor(() => expect(asked.at(-1)).toMatchObject({ period: 'yesterday', item: CULTUS.id }));
    type(box, 'nobody');
    expect(await dialog.findByText('No bill for “nobody” with this item yesterday')).toBeTruthy();
    expect(dialog.getByText(en.findBill.noneHelp.longer)).toBeTruthy();
    expect(headings(dialog)).toEqual(ITEM_BILLS);
    // It is the item that is searched: *Choose another item* stays.
    expect(chip()).not.toBeNull();
    fireEvent.click(button(dialog, '90 days'));
    expect(await dialog.findByText('No bill for “nobody” with this item in the last 90 days')).toBeTruthy();
    expect(dialog.getByText('Press F2 to search again')).toBeTruthy();
  });

  it('a bill of it opens, and ← → go to the next one that has it', async () => {
    const { dialog, box } = await cultus();
    key(box, 'Enter');
    expect((await dialog.findByTestId('bill-sheet')).getAttribute('aria-label')).toBe('C03-S004512');
    expect(chip()).toBeNull();
    key(screen.getByRole('dialog'), 'ArrowRight');
    await waitFor(() =>
      expect(dialog.getByTestId('bill-sheet').getAttribute('aria-label')).toBe('C01-S000100'),
    );
    key(screen.getByRole('dialog'), 'Escape');
    await billList(dialog);
    expect(chip()).not.toBeNull();
  });

  it('a return of it says by which item it was found, from the list and from the bill; of another, nothing', async () => {
    const { dialog, box, returned } = await cultus();
    key(box, 'F3');
    await waitFor(() => expect(returned).toHaveLength(1));
    key(box, 'Enter');
    key(await dialog.findByTestId('bill-sheet'), 'F3');
    await waitFor(() => expect(returned).toHaveLength(2));
    key(screen.getByRole('dialog'), 'Escape');
    await billList(dialog);
    type(dialog.getByLabelText(en.findBill.search), 'C02-S000412');
    await waitFor(() => expect(numbers(dialog)).toEqual(['C02-S000412']));
    key(dialog.getByLabelText(en.findBill.search), 'F3');
    await waitFor(() =>
      expect(returned).toEqual([
        'id-C03-S004512 from the list, found by i-FNBL001',
        'id-C03-S004512 from the bill, found by i-FNBL001',
        'id-C02-S000412 from the list',
      ]),
    );
  });

  it('a bill opened from the list of an item was found by it, whatever list comes meanwhile', async () => {
    const answers = new Map<string, () => void>();
    const { dialog, box, returned } = await cultus({
      held: (text) =>
        text.startsWith('C0') ? new Promise((go) => answers.set(text, go)) : Promise.resolve(),
    });
    // Its number is typed, which leaves the item; its row is opened before the list for that is back.
    type(box, 'C03-S004512');
    fireEvent.doubleClick(dialog.getAllByRole('option')[0]!);
    await dialog.findByTestId('bill-sheet');
    await act(async () => {
      answers.get('C03-S004512')!();
      await Promise.resolve();
    });
    key(screen.getByRole('dialog'), 'F3');
    await waitFor(() => expect(returned).toEqual(['id-C03-S004512 from the bill, found by i-FNBL001']));
  });

  it('the cash desk has the same search, without Return', async () => {
    const { dialog, box } = await cultus({ waiting: new Set(['id-C03-S004512']) });
    expect(numbers(dialog)).toEqual(['C03-S004512', 'C01-S000100']);
    expect(dialog.getByText('Waiting')).toBeTruthy();
    expect(dialog.queryByRole('button', { name: new RegExp(`^${en.findBill.return}`) })).toBeNull();
    key(box, 'F3');
    expect(chip()).not.toBeNull();
  });

  it('counts every item, and draws them as the list is scrolled', async () => {
    const many = Array.from({ length: 250 }, (_, i) =>
      sold(`GSKT${String(i).padStart(3, '0')}`, `GASKET ${i}`, { on: { 'C02-S000412': each(1, 1000) } }),
    );
    const { dialog, box } = show({ items: many });
    await dialog.findAllByRole('option');
    type(box, 'gasket');
    await itemList(dialog);
    expect(counted(dialog)).toBe('250 itemssince 17 Sept');
    // Not by role: that takes seconds for so many rows.
    const rows = () => [...table().querySelectorAll('[role=option]')];
    expect(rows().length).toBeLessThanOrEqual(PAGE);
    key(box, 'ArrowDown');
    for (let i = 0; i < 24; i += 1) key(table(), 'PageDown');
    await waitFor(() => expect(rows()).toHaveLength(250));
    expect(rows().findIndex((o) => o.getAttribute('aria-selected') === 'true')).toBe(241);
    key(table(), 'Enter');
    await waitFor(() => expect(chip()!.textContent).toContain('GASKET 241'));
  });

  it('scrolled to its end the list of items stays there, also when every item is drawn already', async () => {
    const some = Array.from({ length: 60 }, (_, i) =>
      sold(`GSKT${String(i).padStart(3, '0')}`, `GASKET ${i}`, { on: { 'C02-S000412': each(1, 1000) } }),
    );
    const { dialog, box } = show({ items: some });
    await dialog.findAllByRole('option');
    type(box, 'gasket');
    await itemList(dialog);
    const el = table();
    Object.defineProperties(el, {
      clientHeight: { configurable: true, value: 500 },
      scrollHeight: { configurable: true, value: 60 * 36 },
    });
    // What takes the list back to the chosen item: jsdom has none of its own.
    const toChosen = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: toChosen });
    try {
      el.scrollTop = 60 * 36 - 500;
      fireEvent.scroll(el);
      fireEvent.scroll(el);
      expect(toChosen).not.toHaveBeenCalled();
      key(el, 'ArrowDown');
      expect(toChosen).toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    }
  });

  it('an item chosen over bills that fit too: those bills are never under its chip', async () => {
    let hold: Promise<void> = Promise.resolve();
    const { dialog, box } = show({ items: ITEMS, held: () => hold });
    await dialog.findAllByRole('option');
    type(box, 'khan');
    fireEvent.click(await dialog.findByText('1 item named “khan”'));
    await itemList(dialog);
    let go = () => {};
    hold = new Promise((done) => (go = done));
    key(table(), 'Enter');
    expect(chip()).not.toBeNull();
    expect(dialog.queryByRole('listbox', { name: en.findBill.results })).toBeNull();
    await act(async () => {
      go();
      await Promise.resolve();
    });
    await waitFor(() => expect(numbers(dialog)).toEqual(['C02-S000412']));
  });
});
