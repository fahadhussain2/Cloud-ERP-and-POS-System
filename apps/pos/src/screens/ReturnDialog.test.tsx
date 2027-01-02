import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { money, qty, type BillReturn, type Money, type Qty } from '@erp/domain';

import type { FoundBill, ReturnableBill, ReturnableLine } from '../db/returns';
import { i18n } from '../i18n';
import { en } from '../words';
import type { BillItem, SearchResult } from '../search/search-index';
import { ReturnDialog, type ReturnChoice } from './ReturnDialog';

// Return or exchange (F3, POS-12, POS spec §19; W2-59 part E, D-169): one step back at a time, what is wrong with a
// quantity said while it is typed, and a marked return opened again as it was marked.

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const plain = (s: string | null | undefined) => (s ?? '').replace(/\u00a0/g, ' ');
const NONE = { qty: qty(0), refund: money(0) };

const found = (number: string, more: Partial<FoundBill> = {}): FoundBill => ({
  id: `id-${number}`,
  number,
  businessDate: '2026-11-03',
  createdAt: '2026-11-03T09:00:00.000Z',
  total: 1000000 as Money,
  customerId: null,
  kind: 'sale',
  lineCount: 3,
  replacedNumber: null,
  ...more,
});
const line = (
  lineNo: number,
  itemId: string,
  q: number,
  total: number,
  more: Partial<ReturnableLine> = {},
): ReturnableLine => ({
  lineNo,
  itemId,
  qty: qty(q),
  lineTotal: money(total),
  unitPrice: money(Math.round((total * 1000) / q)),
  returned: NONE,
  isReturn: false,
  ...more,
});
/** Two pads (Rs 4,350 each), 3 m of hose with 1 m back already (Rs 200 a metre), a belt that came back, a fitter's work. */
const BILL: ReturnableBill = {
  id: 'id-C02-S000409',
  number: 'C02-S000409',
  businessDate: '2026-11-03',
  createdAt: '2026-11-03T09:00:00.000Z',
  customerId: null,
  total: 1000000 as Money,
  paidOnAccount: false,
  lines: [
    line(1, 'pads', 2000, 870000),
    line(2, 'hose', 3000, 60000, { returned: { qty: qty(1000), refund: money(20000) } }),
    line(3, 'belt', 1000, 130000, { returned: { qty: qty(1000), refund: money(130000) } }),
  ],
  labour: [{ lineNo: 4, fitterId: 'f1', amount: money(150000), refunded: false }],
};
const item = (itemId: string, name: string, code: string, allowsFraction = false): BillItem =>
  ({ itemId, name, code, variant: null, spec: null, unit: null, allowsFraction }) as unknown as BillItem;
const ITEMS: Record<string, BillItem> = {
  pads: item('pads', 'BRAKE PADS', 'BRPD001'),
  hose: item('hose', 'FUEL HOSE', 'HOSE001', true),
  belt: item('belt', 'FAN BELT', 'FNBL001'),
};
const HITS = [
  { id: 'pads', code: 'BRPD001', name: 'BRAKE PADS' },
  { id: 'belt', code: 'FNBL001', name: 'FAN BELT' },
] as unknown as SearchResult[];

type Props = ComponentProps<typeof ReturnDialog>;
const COUNTER: Props['counter'] = {
  findBills: () => Promise.resolve([found('C02-S000409')]),
  returnableBill: () => Promise.resolve(BILL),
  billItem: (id) => Promise.resolve(ITEMS[id] ?? null),
  search: () => Promise.resolve(HITS),
  noReceiptPrice: (id) => Promise.resolve(id === 'pads' ? money(380000) : null),
  fitters: () => Promise.resolve([{ id: 'f1', code: 'F01', name: 'Akram', active: true }]),
};
function open(props: Partial<Props> = {}, counter: Partial<Props['counter']> = {}) {
  const chosen: ReturnChoice[] = [];
  const onClose = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <ReturnDialog
        counter={{ ...COUNTER, ...counter }}
        money={MONEY}
        timeZone="Asia/Karachi"
        windowDays={30}
        today="2026-11-03"
        customerName={(id) => (id === null ? 'Walk-in' : 'Khan Motors')}
        onChoose={(c) => {
          chosen.push(c);
          return Promise.resolve(null);
        }}
        onClose={onClose}
        {...props}
      />
    </I18nextProvider>,
  );
  return { chosen, onClose };
}
const main = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });
const off = (name: string) => main(name).getAttribute('aria-disabled') === 'true';
const enter = (el: HTMLElement) => fireEvent.submit(el.closest('form')!);
const esc = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
const findBox = () => screen.getByRole<HTMLInputElement>('combobox', { name: en.return.search });
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const box = (name: string) => screen.getByLabelText<HTMLInputElement>(`${en.return.qtyBack} · ${name}`);
const refund = () => plain(screen.getByTestId('return-refund').textContent);

/** The bill's lines, opened from the search. */
async function openLines(props: Partial<Props> = {}, counter: Partial<Props['counter']> = {}) {
  const f = open(props, counter);
  type(findBox(), '409');
  await screen.findByRole('option', { name: /C02-S000409/ });
  enter(findBox());
  await screen.findByRole('dialog', { name: 'Return from C02-S000409' });
  return f;
}
async function openNoReceipt(props: Partial<Props> = {}, counter: Partial<Props['counter']> = {}) {
  const f = open(props, counter);
  fireEvent.click(screen.getByRole('option', { name: new RegExp(en.return.noReceipt) }));
  await screen.findByRole('dialog', { name: en.return.noReceiptTitle });
  return f;
}
const itemBox = () => screen.getByRole<HTMLInputElement>('combobox', { name: en.return.itemSearch });
async function pick(name: string) {
  type(itemBox(), name);
  await screen.findByRole('option', { name: new RegExp(name) });
  fireEvent.click(screen.getByRole('option', { name: new RegExp(name) }));
  await screen.findByLabelText(`${en.return.qtyBack} · ${name}`);
  // The keys follow a moment after the line: an Enter before that would be taken back (full run, 25 Dec).
  await waitFor(() => expect(document.activeElement).toBe(box(name)));
}

afterEach(cleanup);

describe('finding the bill', () => {
  it('a scan (the number and Enter at once) opens the bill scanned, never one found for a part of its number', async () => {
    const answers = new Map<string, (bills: FoundBill[]) => void>();
    const opened: string[] = [];
    open(
      {},
      {
        findBills: (text) => new Promise((resolve) => answers.set(text, resolve)),
        returnableBill: (id) => {
          opened.push(id);
          return Promise.resolve(BILL);
        },
      },
    );
    // "C02-S00040" is what is typed on the way to 409, and it finds bill 40.
    type(findBox(), 'C02-S00040');
    await act(async () => {
      answers.get('C02-S00040')!([found('C02-S000040')]);
      await Promise.resolve();
    });
    type(findBox(), 'C02-S000409');
    enter(findBox());
    expect(opened).toEqual([]);
    await act(async () => {
      answers.get('C02-S000409')!([found('C02-S000409')]);
      await Promise.resolve();
    });
    await waitFor(() => expect(opened).toEqual(['id-C02-S000409']));
  });

  it('says what to scan or type, then lists the bills with their day, customer and size; an old one says so', async () => {
    open(
      { today: '2026-12-10' },
      {
        findBills: () =>
          Promise.resolve([
            found('C02-S000409', { customerId: 'k1', lineCount: 2 }),
            found('C01-S000409', { businessDate: '2026-12-09', createdAt: '2026-12-09T09:00:00.000Z' }),
          ]),
      },
    );
    expect(screen.getByText(en.return.scan)).toBeDefined();
    expect(off(en.return.open)).toBe(true);
    type(findBox(), '409');
    const old = await screen.findByRole('option', { name: /C02-S000409/ });
    expect(plain(old.textContent)).toMatch(/03-Nov-2026.* · Khan Motors · 2 lines/);
    expect(old.textContent).toContain('Older than 30 days');
    expect(screen.getByRole('option', { name: /C01-S000409/ }).textContent).not.toContain('Older than');
    expect(screen.getByText('2 bills')).toBeDefined();
    expect(off(en.return.open)).toBe(false);
  });

  it('↓ goes on to No receipt, which Enter opens; Esc comes back to the search as it was', async () => {
    const { onClose } = open();
    type(findBox(), '409');
    await screen.findByRole('option', { name: /C02-S000409/ });
    fireEvent.keyDown(findBox(), { key: 'ArrowDown' });
    const none = screen.getByRole('option', { name: new RegExp(en.return.noReceipt) });
    expect(none.getAttribute('aria-selected')).toBe('true');
    expect(main(en.return.continue)).toBeDefined();
    enter(findBox());
    await screen.findByRole('dialog', { name: en.return.noReceiptTitle });
    esc();
    await screen.findByRole('dialog', { name: en.return.title });
    expect(findBox().value).toBe('409');
    expect(onClose).not.toHaveBeenCalled();
    esc();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('with no such bill it says so, and Enter opens nothing, not even No receipt', async () => {
    const { chosen } = open({}, { findBills: () => Promise.resolve([]) });
    type(findBox(), '777');
    expect(await screen.findByText(new RegExp(en.return.none))).toBeDefined();
    expect(off(en.return.open)).toBe(true);
    enter(findBox());
    await act(() => Promise.resolve());
    expect(screen.getByRole('dialog', { name: en.return.title })).toBeDefined();
    expect(chosen).toEqual([]);
  });

  it("a bill this counter doesn't have in full says so and stays in the search", async () => {
    open({}, { returnableBill: () => Promise.resolve(null) });
    type(findBox(), '409');
    await screen.findByRole('option', { name: /C02-S000409/ });
    enter(findBox());
    expect((await screen.findByRole('alert')).textContent).toBe(en.return.notHere);
  });
});

describe('the lines of a bill', () => {
  it('Esc goes one step back, to the search with its text, and from there closes', async () => {
    const { onClose } = await openLines();
    type(box('BRAKE PADS'), '1');
    esc();
    await screen.findByRole('dialog', { name: en.return.title });
    expect(findBox().value).toBe('409');
    await waitFor(() => expect(document.activeElement).toBe(findBox()));
    expect(onClose).not.toHaveBeenCalled();
    esc();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('starts in the first line that can come back, with nothing marked and nothing to add yet', async () => {
    const { chosen } = await openLines();
    await waitFor(() => expect(document.activeElement).toBe(box('BRAKE PADS')));
    expect(screen.getByText(en.return.nothing)).toBeDefined();
    expect(off(en.return.add)).toBe(true);
    enter(box('BRAKE PADS'));
    expect(screen.getByRole('alert').textContent).toBe(en.return.markSomething);
    expect(chosen).toEqual([]);
    // What came back before has no box.
    const gone = screen.getAllByTestId('return-line').find((r) => r.textContent.includes('FAN BELT'))!;
    expect(within(gone).getByText(en.return.gone)).toBeDefined();
    expect(within(gone).queryByRole('textbox')).toBeNull();
  });

  it('says a quantity is too many while it is typed, and Enter keeps it there', async () => {
    const { chosen } = await openLines();
    const pads = box('BRAKE PADS');
    const row = pads.closest<HTMLElement>('[data-testid="return-line"]')!;
    expect(row.textContent).toContain('of 2');
    type(pads, '3');
    expect(pads.getAttribute('aria-invalid')).toBe('true');
    expect(row.textContent).toContain('only 2');
    expect(off(en.return.add)).toBe(true);
    pads.blur();
    enter(pads);
    expect(document.activeElement).toBe(pads);
    expect(chosen).toEqual([]);
    type(pads, '2');
    expect(pads.getAttribute('aria-invalid')).toBeNull();
    expect(refund()).toBe('Rs 8,700');
    expect(off(en.return.add)).toBe(false);
  });

  it('takes whole pieces only, but half a metre of hose, at what is left of its price', async () => {
    await openLines();
    type(box('BRAKE PADS'), '1.5');
    expect(box('BRAKE PADS').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText(en.return.whole)).toBeDefined();
    // On the way to a number nothing is wrong yet.
    type(box('BRAKE PADS'), '1.');
    expect(box('BRAKE PADS').getAttribute('aria-invalid')).toBeNull();
    type(box('BRAKE PADS'), '');
    type(box('FUEL HOSE'), '0.5');
    expect(refund()).toBe('Rs 100');
    type(box('FUEL HOSE'), '2.5');
    expect(screen.getByText('only 2')).toBeDefined();
  });

  it('− and + step by one within what is left; ↑ ↓ go from box to box', async () => {
    await openLines();
    const button = (name: string) => screen.getByRole('button', { name });
    expect(button('One less: BRAKE PADS').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button('One more: BRAKE PADS'));
    fireEvent.click(button('One more: BRAKE PADS'));
    expect(box('BRAKE PADS').value).toBe('2');
    expect(button('One more: BRAKE PADS').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button('One more: BRAKE PADS'));
    expect(box('BRAKE PADS').value).toBe('2');
    fireEvent.click(button('One less: BRAKE PADS'));
    fireEvent.click(button('One less: BRAKE PADS'));
    expect(box('BRAKE PADS').value).toBe('');
    box('BRAKE PADS').focus();
    fireEvent.keyDown(box('BRAKE PADS'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(box('FUEL HOSE'));
    fireEvent.keyDown(box('FUEL HOSE'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(box('BRAKE PADS'));
  });

  it('Return everything marks all that is left; pressed again it clears', async () => {
    const { chosen } = await openLines();
    fireEvent.click(screen.getByRole('button', { name: en.return.everything }));
    expect([box('BRAKE PADS').value, box('FUEL HOSE').value]).toEqual(['2', '2']);
    expect(refund()).toBe('Rs 9,100');
    fireEvent.click(screen.getByRole('button', { name: en.return.clearAll }));
    expect([box('BRAKE PADS').value, box('FUEL HOSE').value]).toEqual(['', '']);
    fireEvent.click(screen.getByRole('button', { name: en.return.everything }));
    enter(box('BRAKE PADS'));
    await waitFor(() => expect(chosen).toHaveLength(1));
    expect(chosen[0]!.source).toMatchObject({ kind: 'bill', number: 'C02-S000409' });
    expect(chosen[0]!.lines.map((l) => [l.itemId, l.qty, l.reason, l.condition])).toEqual([
      ['pads', 2000, 'wrong_part', 'resellable'],
      ['hose', 2000, 'wrong_part', 'resellable'],
    ]);
    // The fitter's work is not part of everything: it is ticked on its own.
    expect(chosen[0]!.labour).toBeUndefined();
  });

  it('a defective part goes to Damaged, and either answer can be changed; Other needs its reason written', async () => {
    const { chosen } = await openLines();
    type(box('BRAKE PADS'), '1');
    const reason = screen.getByLabelText(`${en.return.reasonLabel} · BRAKE PADS`);
    const goes = within(
      screen.getByRole('group', { name: `${en.return.conditionLabel} · BRAKE PADS` }),
    ).getAllByRole('button');
    const pressed = () => goes.map((b) => b.getAttribute('aria-pressed'));
    expect(pressed()).toEqual(['true', 'false']);
    type(reason, 'defective');
    expect(pressed()).toEqual(['false', 'true']);
    fireEvent.click(goes[0]!);
    expect(pressed()).toEqual(['true', 'false']);

    type(reason, 'other');
    const note = screen.getByLabelText<HTMLInputElement>(`${en.return.note} · BRAKE PADS`);
    await waitFor(() => expect(document.activeElement).toBe(note));
    expect(off(en.return.add)).toBe(true);
    enter(note);
    expect(screen.getByRole('alert').textContent).toBe(en.approval.noteRequired);
    type(note, 'Wrong side');
    enter(note);
    await waitFor(() => expect(chosen).toHaveLength(1));
    expect(chosen[0]!.lines[0]).toMatchObject({
      reason: 'other',
      note: 'Wrong side',
      condition: 'resellable',
    });
  });

  it("the fitter's work comes back only when it is ticked, and then counts in the refund", async () => {
    const { chosen } = await openLines();
    const labour = screen.getByTestId('return-labour');
    expect(labour.textContent).toContain('Akram');
    expect(labour.textContent).toContain(en.return.labourKept);
    fireEvent.click(within(labour).getByLabelText(en.return.refundLabour_one));
    expect(refund()).toBe('Rs 1,500');
    enter(box('BRAKE PADS'));
    await waitFor(() => expect(chosen).toHaveLength(1));
    expect([chosen[0]!.lines, chosen[0]!.labour]).toEqual([[], [BILL.labour[0]]]);
  });

  it('an old bill says a manager approves the return next', async () => {
    await openLines({ today: '2026-12-10' });
    expect(screen.getByText(i18n.t('return.windowNote', { days: 30 }))).toBeDefined();
  });

  it('what the counter answers is said in the bar, and the marks stay', async () => {
    await openLines({ onChoose: () => Promise.resolve('error.return_over_quantity') });
    type(box('BRAKE PADS'), '1');
    enter(box('BRAKE PADS'));
    expect((await screen.findByRole('alert')).textContent).toBe(en.error.return_over_quantity);
    expect(box('BRAKE PADS').value).toBe('1');
  });

  it('a bill opened from elsewhere starts on its lines, and Esc closes', async () => {
    const { onClose } = open({ initialBillId: 'id-C02-S000409' });
    await screen.findByRole('dialog', { name: 'Return from C02-S000409' });
    await waitFor(() => expect(document.activeElement).toBe(box('BRAKE PADS')));
    esc();
    expect(onClose).toHaveBeenCalledOnce();
  });

  // W2-77 (D-186, board 23): the bill was found in Find bill by an item on it.
  it('a bill found by its item starts on that item, says a manager approves it, and hands that on', async () => {
    const { chosen } = open({ initialBillId: 'id-C02-S000409', foundBy: 'hose' });
    const dialog = await screen.findByRole('dialog', { name: 'Return from C02-S000409' });
    await waitFor(() => expect(document.activeElement).toBe(box('FUEL HOSE')));
    expect(within(dialog).getByText('Bill found by its item: a manager approves it next.')).toBeDefined();
    type(box('FUEL HOSE'), '1');
    enter(box('FUEL HOSE'));
    await waitFor(() => expect(chosen).toHaveLength(1));
    expect(chosen[0]!.source).toMatchObject({ kind: 'bill', number: 'C02-S000409', byItem: true });
  });

  it('when all of that item has come back it starts on the first line that can', async () => {
    open({ initialBillId: 'id-C02-S000409', foundBy: 'belt' });
    await screen.findByRole('dialog', { name: 'Return from C02-S000409' });
    await waitFor(() => expect(document.activeElement).toBe(box('BRAKE PADS')));
  });

  it('a bill found any other way says nothing of it', async () => {
    const { chosen } = await openLines();
    expect(screen.queryByText(en.return.foundByItem)).toBeNull();
    type(box('BRAKE PADS'), '1');
    enter(box('BRAKE PADS'));
    await waitFor(() => expect(chosen).toHaveLength(1));
    expect(chosen[0]!.source).not.toHaveProperty('byItem');
  });

  it("when that bill isn't here, the one searched for next was not found by its item", async () => {
    const reads = vi.fn(() => Promise.resolve(reads.mock.calls.length === 1 ? null : BILL));
    const { chosen } = open({ initialBillId: 'gone', foundBy: 'hose' }, { returnableBill: reads });
    type(await screen.findByRole('combobox', { name: en.return.search }), '409');
    fireEvent.click(await screen.findByRole('option', { name: /C02-S000409/ }));
    await screen.findByRole('dialog', { name: 'Return from C02-S000409' });
    expect(screen.queryByText(en.return.foundByItem)).toBeNull();
    type(box('BRAKE PADS'), '1');
    enter(box('BRAKE PADS'));
    await waitFor(() => expect(chosen).toHaveLength(1));
    expect(chosen[0]!.source).not.toHaveProperty('byItem');
  });
});

describe('without a receipt', () => {
  it('a scan (the code and Enter at once) adds the item scanned, never one found for a part of its code', async () => {
    const answers = new Map<string, (items: SearchResult[]) => void>();
    await openNoReceipt({}, { search: (text) => new Promise((resolve) => answers.set(text, resolve)) });
    const answer = (text: string, items: SearchResult[]) =>
      act(async () => {
        answers.get(text)!(items);
        await Promise.resolve();
      });
    type(itemBox(), 'FNBL');
    await answer('FNBL', [HITS[0]!]);
    type(itemBox(), 'FNBL001');
    fireEvent.keyDown(itemBox(), { key: 'Enter' });
    await answer('FNBL001', [HITS[1]!]);
    expect(await screen.findByLabelText(`${en.return.qtyBack} · FAN BELT`)).toBeDefined();
    expect(screen.queryByLabelText(`${en.return.qtyBack} · BRAKE PADS`)).toBeNull();
  });

  it("each item starts at one, at the lowest price; the approver's price and the suggestion both go on", async () => {
    const { chosen } = await openNoReceipt();
    expect(screen.getByText(en.return.firstItem)).toBeDefined();
    expect(off(en.return.add)).toBe(true);
    await pick('BRAKE PADS');
    await waitFor(() => expect(document.activeElement).toBe(box('BRAKE PADS')));
    expect(itemBox().value).toBe('');
    const price = screen.getByLabelText<HTMLInputElement>(`${en.return.price} · BRAKE PADS`);
    expect([box('BRAKE PADS').value, price.value]).toEqual(['1', '3,800']);
    expect(plain(screen.getByTestId('return-line').textContent)).toContain('lowest in 90 days Rs 3,800');
    type(price, '4000');
    type(box('BRAKE PADS'), '2');
    expect(refund()).toBe('Rs 8,000');
    type(screen.getByLabelText(en.return.ref), ' 023956 ');
    enter(price);
    await waitFor(() => expect(chosen).toHaveLength(1));
    expect(chosen[0]!.source).toEqual({ kind: 'none', ref: '023956' });
    expect(chosen[0]!.lines[0]).toMatchObject({
      itemId: 'pads',
      qty: 2000 as Qty,
      reason: 'changed_mind',
      original: null,
      price: 400000,
      suggested: 380000,
    });
  });

  it('an item nobody sold has no price: Enter goes to the box, and the bin takes the item off', async () => {
    const { chosen } = await openNoReceipt();
    await pick('FAN BELT');
    const price = screen.getByLabelText<HTMLInputElement>(`${en.return.price} · FAN BELT`);
    expect(price.value).toBe('');
    expect(off(en.return.add)).toBe(true);
    enter(box('FAN BELT'));
    expect(screen.getByRole('alert').textContent).toBe(en.return.typePrice);
    expect(document.activeElement).toBe(price);
    expect(chosen).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete: FAN BELT' }));
    expect(screen.queryByTestId('return-line')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(itemBox()));
  });

  it('↑ ↓ and Enter pick from the search; Esc empties it first, then goes back', async () => {
    const { onClose } = await openNoReceipt();
    type(itemBox(), 'b');
    await screen.findByRole('option', { name: /FAN BELT/ });
    itemBox().focus();
    esc();
    expect(itemBox().value).toBe('');
    expect(screen.queryByRole('option')).toBeNull();
    type(itemBox(), 'b');
    await screen.findByRole('option', { name: /FAN BELT/ });
    fireEvent.keyDown(itemBox(), { key: 'ArrowDown' });
    fireEvent.keyDown(itemBox(), { key: 'Enter' });
    await screen.findByLabelText(`${en.return.qtyBack} · FAN BELT`);
    esc();
    await screen.findByRole('dialog', { name: en.return.title });
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('Change: a marked return opens as it was marked', () => {
  const by = {
    kinds: ['labour_refund' as const],
    requestedBy: 's1',
    approvedBy: 'm1',
    reason: 'regular_customer' as const,
    note: null,
    at: '2026-11-03T09:10:00.000Z',
  };
  const back = {
    id: 'r1',
    itemId: 'pads',
    qty: qty(1000),
    allowsFraction: false,
    reason: 'other' as const,
    note: 'Wrong side',
    condition: 'defective' as const,
  };
  const FROM_BILL: BillReturn = {
    source: {
      kind: 'bill',
      id: 'id-C02-S000409',
      number: 'C02-S000409',
      businessDate: '2026-11-03',
      customerId: null,
    },
    lines: [{ ...back, originalLineNo: 1, refund: money(435000), unitPrice: money(435000), suggested: null }],
    labour: [{ originalLineNo: 4, fitterId: 'f1', amount: money(150000) }],
    approval: by,
  };

  it('from a bill: the quantities, reasons, notes and the ticked labour; Save hands them back', async () => {
    const { chosen } = open({ marked: FROM_BILL });
    await screen.findByRole('dialog', { name: 'Return from C02-S000409' });
    expect(box('BRAKE PADS').value).toBe('1');
    expect(screen.getByLabelText<HTMLSelectElement>(`${en.return.reasonLabel} · BRAKE PADS`).value).toBe(
      'other',
    );
    expect(screen.getByLabelText<HTMLInputElement>(`${en.return.note} · BRAKE PADS`).value).toBe(
      'Wrong side',
    );
    expect(refund()).toBe('Rs 5,850');
    type(box('BRAKE PADS'), '2');
    enter(box('BRAKE PADS'));
    await waitFor(() => expect(chosen).toHaveLength(1));
    expect(main(en.return.save)).toBeDefined();
    expect(chosen[0]!.lines[0]).toMatchObject({
      qty: 2000,
      reason: 'other',
      note: 'Wrong side',
      condition: 'defective',
    });
    expect(chosen[0]!.labour).toEqual([BILL.labour[0]]);
  });

  it('of a bill found by its item, it still is: a manager is asked again (W2-77, D-186)', async () => {
    const { chosen } = open({
      marked: { ...FROM_BILL, source: { ...FROM_BILL.source, byItem: true } as BillReturn['source'] },
    });
    await screen.findByRole('dialog', { name: 'Return from C02-S000409' });
    expect(screen.getByText(en.return.foundByItem)).toBeDefined();
    enter(box('BRAKE PADS'));
    await waitFor(() => expect(chosen).toHaveLength(1));
    expect(chosen[0]!.source).toMatchObject({ byItem: true });
  });

  it('Esc closes it and changes nothing', async () => {
    const { chosen, onClose } = open({ marked: FROM_BILL });
    await screen.findByRole('dialog', { name: 'Return from C02-S000409' });
    expect(screen.getByRole('button', { name: /^Cancel/ })).toBeDefined();
    type(box('BRAKE PADS'), '2');
    esc();
    expect(onClose).toHaveBeenCalledOnce();
    expect(chosen).toEqual([]);
  });

  it("what another return took meanwhile isn't there any more: the box says how many are", async () => {
    const less: ReturnableBill = {
      ...BILL,
      lines: [line(1, 'pads', 2000, 870000, { returned: { qty: qty(2000), refund: money(870000) } })],
      labour: [],
    };
    open({ marked: FROM_BILL }, { returnableBill: () => Promise.resolve(less) });
    await screen.findByRole('dialog', { name: 'Return from C02-S000409' });
    expect(screen.getByText(en.return.gone)).toBeDefined();
    expect(screen.getByText(en.return.nothing)).toBeDefined();
  });

  it('without a receipt: the items with their prices and the old number', async () => {
    const { chosen } = open({
      marked: {
        source: { kind: 'none', ref: '023956' },
        lines: [
          {
            ...back,
            originalLineNo: null,
            refund: money(400000),
            unitPrice: money(400000),
            suggested: money(380000),
          },
        ],
        approval: { ...by, kinds: ['no_receipt_return'] },
      },
    });
    await screen.findByRole('dialog', { name: en.return.noReceiptTitle });
    expect(screen.getByLabelText<HTMLInputElement>(en.return.ref).value).toBe('023956');
    expect(screen.getByLabelText<HTMLInputElement>(`${en.return.price} · BRAKE PADS`).value).toBe('4,000');
    enter(box('BRAKE PADS'));
    await waitFor(() => expect(chosen).toHaveLength(1));
    expect(chosen[0]!.lines[0]).toMatchObject({ qty: 1000, price: 400000, suggested: 380000 });
  });
});
