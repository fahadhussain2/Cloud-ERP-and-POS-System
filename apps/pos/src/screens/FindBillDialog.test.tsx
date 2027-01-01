import type { CounterBillView } from '@erp/contracts';
import { money, qty } from '@erp/domain';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CopyOutcome, OpenedBill } from '../bill/bill-view';
import type { FindBillAsk, FindBillDetail, FindBillRow, PulledBill } from '../db/find-bill';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { NEWEST, type FindPeriod } from '../search/bill-query';
import { FindBillDialog } from './FindBillDialog';

// Find bill (`Alt+P`, W2-49 plan part B, D-158, the owner's mockup of 15 Dec): the list of the branch's bills with each
// one's counter (this one marked), customer and phone, lines, payment, total and status; Enter opens it as an invoice
// from the server online, else the summary the counter keeps; ← → move along the list; Esc steps back; P prints a
// copy, never of another counter's bill offline; F3 starts a return of it. W2-76 part B (D-185, the mockup of 1 Jan):
// six periods, sorting by the headings, one line a bill, every bill counted and read 100 at a time.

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
  bills = ROWS as readonly FindBillRow[],
  /** The cash desk's: no Return, and the bills whose cash is still to move. */
  waiting = undefined as ReadonlySet<string> | undefined,
} = {}) {
  const asked: FindBillAsk[] = [];
  /** The pages read after the first. */
  const pages: number[] = [];
  const fetched: string[] = [];
  const printed: OpenedBill[] = [];
  const returned: string[] = [];
  const onClose = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <FindBillDialog
        counter={{
          findBillList: async (ask, split) => {
            asked.push(ask);
            expect(split).toBe(en.findBill.split);
            await held(ask.text);
            const q = ask.text.trim().toLowerCase();
            const found = bills.filter(
              (r) => r.number.toLowerCase().includes(q) || r.customer?.name.toLowerCase().includes(q),
            );
            return { today: TODAY, ids: found.map((r) => r.id), rows: found.slice(0, PAGE) };
          },
          findBillRows: (ids) => {
            pages.push(ids.length);
            return Promise.resolve(bills.filter((r) => ids.includes(r.id)));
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
            : (id, from) => {
                returned.push(`${id} from the ${from}`);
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
