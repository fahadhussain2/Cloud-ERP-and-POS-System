import type { CounterBillView } from '@erp/contracts';
import { money, qty } from '@erp/domain';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CopyOutcome, OpenedBill } from '../bill/bill-view';
import type { FindBillDetail, FindBillRow, PulledBill } from '../db/find-bill';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { FindBillDialog } from './FindBillDialog';

// Find bill (`Alt+P`, W2-49 plan part B, D-158, the owner's mockup of 15 Dec): the list of the branch's bills with each
// one's counter (this one marked), customer and phone, lines, payment, total and status; Enter opens it as an invoice
// from the server online, else the summary the counter keeps; ← → move along the list; Esc steps back; P prints a
// copy, never of another counter's bill offline; F3 starts a return of it.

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
  replacedNumber: null,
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
function show({
  offline = false,
  view = VIEW,
  print = (): Promise<CopyOutcome> => Promise.resolve('printed'),
  /** What the counter's list waits for, by what is typed: nothing, unless a test holds it back. */
  held = atOnce,
  /** Why no return can start, as the counter answers it. */
  noReturn = null as string | null | Promise<string | null>,
} = {}) {
  const asked: string[] = [];
  const fetched: string[] = [];
  const printed: OpenedBill[] = [];
  const returned: string[] = [];
  const onClose = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <FindBillDialog
        counter={{
          findBillList: async (q) => {
            asked.push(q);
            await held(q);
            // W2-50: a bill corrected in the back office, asked for by its old number.
            if (q.trim() === 'C02-S000612') return [row('C02-S000612-1', { replacedNumber: 'C02-S000612' })];
            return q.trim() === '' ? ROWS : ROWS.filter((r) => r.number.includes(q.trim()));
          },
          findBillDetail: (id) => {
            const r = ROWS.find((x) => x.id === id);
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
        onReturn={(id, from) => {
          returned.push(`${id} from the ${from}`);
          return Promise.resolve(noReturn);
        }}
        onClose={onClose}
      />
    </I18nextProvider>,
  );
  const dialog = within(screen.getByRole('dialog'));
  const box = dialog.getByLabelText(en.findBill.search);
  return { dialog, box, asked, fetched, printed, returned, onClose };
}
const plain = (s: string | null | undefined) => (s ?? '').replaceAll(String.fromCharCode(160), ' ');
const key = (el: Element, k: string) => fireEvent.keyDown(el, { key: k });

afterEach(cleanup);

describe('Find bill: the list', () => {
  it("today's bills of every counter, this counter's marked, with customer, phone, payment, total and status", async () => {
    const { dialog, asked } = show();
    const options = await dialog.findAllByRole('option');
    expect(asked).toEqual(['']);
    expect(options).toHaveLength(3);
    expect(dialog.getByText('Today · 3 bills')).toBeTruthy();
    const first = plain(options[0]!.textContent);
    for (const text of [
      'C03-S004512',
      en.findBill.this,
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
    expect(options[1]!.textContent).not.toContain(en.findBill.this);
    expect(within(options[2]!).getByTestId('status').textContent).toBe('Voided');
    expect(
      dialog.getByText(/^Synced .* a counter that's offline shows its bills once it syncs$/),
    ).toBeTruthy();
  });

  it('searches as the text is typed, and counts what it found', async () => {
    const { dialog, box, asked } = show();
    await dialog.findAllByRole('option');
    fireEvent.change(box, { target: { value: '412' } });
    await waitFor(() => expect(dialog.getAllByRole('option')).toHaveLength(1));
    expect(asked.at(-1)).toBe('412');
    expect(dialog.getByText('1 bill found')).toBeTruthy();
  });

  it('a bill corrected in the back office, asked for by its old number, is listed as its current version (W2-50)', async () => {
    const { dialog, box } = show();
    await dialog.findAllByRole('option');
    fireEvent.change(box, { target: { value: 'C02-S000612' } });
    await waitFor(() => expect(dialog.getAllByRole('option')).toHaveLength(1));
    const only = dialog.getByRole('option');
    expect(only.textContent).toContain('C02-S000612-1');
    expect(only.textContent).toContain('current version of C02-S000612');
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
    expect(await dialog.findByText(en.findBill.none)).toBeTruthy();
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
  const words = (dialog: ReturnType<typeof show>['dialog']) =>
    dialog.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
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
    expect(await dialog.findByText(en.findBill.none)).toBeTruthy();
    expect(dialog.getByText(en.findBill.noneHelp)).toBeTruthy();
    // Said once: the bar's line about the last sync says the same.
    expect(dialog.queryByText(/^Synced /)).toBeNull();
    for (const name of [en.findBill.open, en.findBill.print, en.findBill.return])
      expect(dialog.getByRole('button', { name: new RegExp(`^${name}`) }).getAttribute('aria-disabled')).toBe(
        'true',
      );
  });
});
