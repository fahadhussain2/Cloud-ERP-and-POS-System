import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import { money, type FitterToPay } from '@erp/domain';

import { i18n } from '../i18n';
import { CashOut, type CashOutInput } from './CashOut';

// Cash out on one screen (W2-66 part D, D-174, CSH-06): what for, to whom, how much, the note. The fitters are a list in
// it, with what each can be paid now. The rules are checkCashMovement's.

const fitter = (partyId: string, name: string, over: Partial<FitterToPay> = {}): FitterToPay => ({
  partyId,
  code: partyId.toUpperCase(),
  name,
  owed: money(0),
  waiting: money(0),
  payableNow: money(0),
  jobs: 0,
  paidToday: money(0),
  lastPaidAt: null,
  ...over,
});
const FITTERS = [
  fitter('f1', 'Naveed', { owed: money(70000), waiting: money(70000), jobs: 1 }),
  fitter('f2', 'Rashid', {
    owed: money(295000),
    waiting: money(145000),
    payableNow: money(150000),
    jobs: 3,
  }),
  fitter('f3', 'Imran', {
    owed: money(80000),
    payableNow: money(80000),
    jobs: 2,
    paidToday: money(100000),
    lastPaidAt: '2026-12-26T08:40:00.000Z',
  }),
  fitter('f4', 'Yousuf', { owed: money(-30000) }),
];

function show({
  answer = () => null,
  fitters = FITTERS,
}: { answer?: (input: CashOutInput) => string | null; fitters?: FitterToPay[] } = {}) {
  const recorded: CashOutInput[] = [];
  let closed = 0;
  render(
    <I18nextProvider i18n={i18n}>
      <CashOut
        categories={[
          { id: 'e1', name: 'Tea and food', isActive: true },
          { id: 'e2', name: 'Transport', isActive: true },
        ]}
        suppliers={[
          { partyId: 's1', code: 'S001', name: 'Karachi Filters', balance: money(1200000) },
          { partyId: 's2', code: 'S002', name: 'Orient Spares', balance: money(0) },
        ]}
        banks={[{ id: 'b1', name: 'HBL', kind: 'bank', isActive: true }]}
        fitters={fitters}
        expected={money(500000)}
        money={{ locale: 'en-PK', currency: 'PKR', minorUnits: 2 }}
        time={() => '1:40 pm'}
        onRecord={(input) => {
          recorded.push(input);
          return Promise.resolve(answer(input));
        }}
        onClose={() => closed++}
      />
    </I18nextProvider>,
  );
  return { recorded, closed: () => closed };
}

const plain = (el: Element | null | undefined) =>
  (el?.textContent ?? '').replaceAll(String.fromCharCode(160), ' ');
const dialog = () => screen.getByRole('dialog', { name: 'Cash out' });
const kinds = () => screen.getByRole('radiogroup', { name: 'What is the cash for?' });
const kind = (name: RegExp) => within(kinds()).getByRole('radio', { name });
const chosenKind = () => plain(within(kinds()).getByRole('radio', { checked: true }));
const target = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name });
const fitters = () => screen.getByRole('radiogroup', { name: 'Fitter' });
const row = (name: RegExp) => within(fitters()).getByRole<HTMLButtonElement>('radio', { name });
const amount = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
const note = () => screen.getByRole<HTMLInputElement>('textbox', { name: /^Note/ });
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const enter = (el: HTMLElement) => {
  if (fireEvent.keyDown(el, { key: 'Enter' }) && el.tagName === 'INPUT')
    fireEvent.submit(el.closest('form')!);
};
const NOTHING = {
  expenseCategoryId: null,
  supplierId: null,
  fitterId: null,
  bankAccountId: null,
  note: null,
  overDrawerConfirmed: false,
};

afterEach(() => cleanup());

describe('Cash out (W2-66 part D)', () => {
  it('an expense by keys alone: 1, what it was, the amount, the note', async () => {
    const f = show();
    expect(document.activeElement).toBe(kinds());
    expect(chosenKind()).toContain('Shop expense');
    fireEvent.keyDown(kinds(), { key: '1' });
    expect(document.activeElement).toBe(target('Expense category'));
    fireEvent.keyDown(target('Expense category'), { key: 'ArrowDown' });
    type(target('Expense category'), 'e1');
    enter(target('Expense category'));
    expect(document.activeElement).toBe(amount());
    type(amount(), '200');
    enter(amount());
    expect(document.activeElement).toBe(note());
    expect(within(dialog()).queryByRole('alert')).toBeNull();
    type(note(), 'tea, slip 12');
    enter(note());
    await waitFor(() =>
      expect(f.recorded).toEqual([
        { ...NOTHING, kind: 'expense', expenseCategoryId: 'e1', amount: 20000, note: 'tea, slip 12' },
      ]),
    );
  });

  it('an expense, a supplier and a bank deposit need a note; the button says so when pressed', async () => {
    const f = show();
    for (const [key, name, id] of [
      ['1', 'Expense category', 'e2'],
      ['2', 'Supplier', 's1'],
      ['4', 'Bank account', 'b1'],
    ] as const) {
      fireEvent.keyDown(kinds(), { key });
      type(target(name), id);
      type(amount(), '100');
      const go = screen.getByRole('button', { name: 'Pay out and print' });
      expect(go.getAttribute('aria-disabled')).toBe('true');
      go.focus();
      fireEvent.click(go);
      expect(within(dialog()).getByText('Say what it was for, and who took it.')).toBeTruthy();
      expect(document.activeElement).toBe(note());
    }
    expect(f.recorded).toEqual([]);
  });

  it('a supplier shows with what the shop owes them', async () => {
    const f = show();
    fireEvent.click(kind(/Supplier payment/));
    type(target('Supplier'), 's1');
    expect(plain(dialog())).toContain('The shop owes Rs 12,000');
    type(target('Supplier'), 's2');
    expect(plain(dialog())).toContain('The shop owes nothing');
    type(amount(), '3500');
    type(note(), 'Oil filters, slip 1182');
    enter(note());
    await waitFor(() =>
      expect(f.recorded).toEqual([
        {
          ...NOTHING,
          kind: 'supplier_payment',
          supplierId: 's2',
          amount: 350000,
          note: 'Oil filters, slip 1182',
        },
      ]),
    );
  });

  it('the safe needs only an amount, and its button never says it prints: no slip does', async () => {
    const f = show();
    fireEvent.keyDown(kinds(), { key: '5' });
    expect(document.activeElement).toBe(amount());
    expect(screen.getByRole('button', { name: 'Move to the safe' })).toBeTruthy();
    fireEvent.keyDown(kinds(), { key: '6' });
    type(amount(), '9000');
    // More than is in the drawer is no question when the cash comes in.
    expect(plain(dialog())).not.toContain('should be in the drawer');
    fireEvent.click(screen.getByRole('button', { name: 'Take in' }));
    await waitFor(() => expect(f.recorded).toEqual([{ ...NOTHING, kind: 'from_safe', amount: 900000 }]));
  });

  it('the arrows go over the six choices, three in a row', () => {
    show();
    fireEvent.keyDown(kinds(), { key: 'ArrowRight' });
    expect(chosenKind()).toContain('Supplier payment');
    fireEvent.keyDown(kinds(), { key: 'ArrowDown' });
    expect(chosenKind()).toContain('To the safe');
    fireEvent.keyDown(kinds(), { key: 'ArrowUp' });
    fireEvent.keyDown(kinds(), { key: 'ArrowLeft' });
    expect(chosenKind()).toContain('Shop expense');
    expect(document.activeElement).toBe(kinds());
  });

  it('more than the drawer should hold: says so, asks once more, then pays', async () => {
    const f = show({ answer: (i) => (i.overDrawerConfirmed ? null : 'cashOut.over_drawer') });
    type(target('Expense category'), 'e1');
    type(amount(), '9000');
    expect(plain(dialog())).toContain('Only Rs 5,000 should be in the drawer.');
    type(note(), 'diesel');
    enter(note());
    const anyway = await screen.findByRole('button', { name: 'Pay out anyway' });
    // Another amount is another question.
    type(amount(), '9500');
    expect(screen.queryByRole('button', { name: 'Pay out anyway' })).toBeNull();
    type(amount(), '9000');
    enter(note());
    await screen.findByRole('button', { name: 'Pay out anyway' });
    enter(note());
    await waitFor(() => expect(f.recorded.at(-1)?.overDrawerConfirmed).toBe(true));
    expect(f.recorded.map((r) => r.overDrawerConfirmed)).toEqual([false, false, true]);
    expect(anyway).toBeTruthy();
  });

  it('to the safe above the drawer: Move anyway', async () => {
    show({ answer: () => 'cashOut.over_drawer' });
    fireEvent.keyDown(kinds(), { key: '5' });
    type(amount(), '6000');
    enter(amount());
    expect(await screen.findByRole('button', { name: 'Move anyway' })).toBeTruthy();
  });

  describe('fitters', () => {
    it('lists who can be paid first, with jobs, what waits and what was paid today; nothing payable is off', () => {
      show();
      expect(within(kinds()).getByLabelText('2 fitters to pay')).toBeTruthy();
      fireEvent.keyDown(kinds(), { key: '3' });
      expect(document.activeElement).toBe(fitters());
      expect(within(fitters()).getAllByRole('radio').map(plain)).toEqual([
        'Rashid3 jobsRs 1,450 more once the bill is paidRs 1,500',
        'Imran2 jobsPaid Rs 1,000 at 1:40 pmRs 800',
        'YousufOwes the shop Rs 300',
        'Naveed1 jobRs 700 once the bill is paidRs 0',
      ]);
      expect(row(/Naveed/).disabled).toBe(true);
    });

    it('↓ and Enter pick a fitter and fill in what they can be paid; Enter pays it', async () => {
      const f = show();
      fireEvent.keyDown(kinds(), { key: '3' });
      fireEvent.keyDown(fitters(), { key: 'ArrowDown' });
      expect(amount().value).toBe('1,500');
      fireEvent.keyDown(fitters(), { key: 'ArrowDown' });
      expect(row(/Imran/).getAttribute('aria-checked')).toBe('true');
      expect(amount().value).toBe('800');
      expect(f.recorded).toEqual([]);
      enter(fitters());
      expect(document.activeElement).toBe(amount());
      expect(f.recorded).toEqual([]);
      enter(amount());
      await waitFor(() =>
        expect(f.recorded).toEqual([{ ...NOTHING, kind: 'fitter_payment', fitterId: 'f3', amount: 80000 }]),
      );
    });

    it('never pays a fitter more than can be paid now, and says how much that is', () => {
      const f = show();
      fireEvent.click(kind(/Fitter payment/));
      fireEvent.click(row(/Rashid/));
      expect(document.activeElement).toBe(amount());
      type(amount(), '2000');
      expect(plain(dialog())).toContain('Rashid can be paid Rs 1,500 at most.');
      enter(amount());
      expect(f.recorded).toEqual([]);
      type(amount(), '1000');
      expect(plain(dialog())).not.toContain('at most');
    });

    it('a fitter who owes the shop pays back: the cash comes in, never more than they owe', async () => {
      const f = show();
      fireEvent.click(kind(/Fitter payment/));
      fireEvent.click(row(/Yousuf/));
      expect(amount().value).toBe('300');
      expect(screen.getByRole('button', { name: 'Take in and print' })).toBeTruthy();
      type(amount(), '400');
      expect(plain(dialog())).toContain('Yousuf owes the shop only Rs 300.');
      enter(amount());
      expect(f.recorded).toEqual([]);
      type(amount(), '300');
      enter(amount());
      await waitFor(() =>
        expect(f.recorded).toEqual([{ ...NOTHING, kind: 'fitter_payback', fitterId: 'f4', amount: 30000 }]),
      );
    });

    it('nobody to pay: one line instead of the list, and no dot', () => {
      show({ fitters: [] });
      expect(screen.queryByLabelText(/to pay$/)).toBeNull();
      fireEvent.keyDown(kinds(), { key: '3' });
      expect(within(dialog()).getByText('No fitter to pay now.')).toBeTruthy();
    });

    it('a fitter’s amount never stays for another kind, nor another kind’s for a fitter', () => {
      show();
      fireEvent.click(kind(/Fitter payment/));
      fireEvent.click(row(/Rashid/));
      fireEvent.click(kind(/Shop expense/));
      expect(amount().value).toBe('');
      type(amount(), '250');
      fireEvent.click(kind(/Supplier payment/));
      expect(amount().value).toBe('250');
      fireEvent.click(kind(/Fitter payment/));
      expect(amount().value).toBe('');
    });
  });

  it('another refusal shows beside the button, and nothing typed is lost', async () => {
    show({ answer: () => 'cashOut.not_permitted' });
    fireEvent.keyDown(kinds(), { key: '5' });
    type(amount(), '100');
    enter(amount());
    expect(await within(dialog()).findByText('Your role can’t pay cash out of the drawer.')).toBeTruthy();
    expect(amount().value).toBe('100');
  });

  it('Esc closes', () => {
    const f = show();
    fireEvent.keyDown(kinds(), { key: 'Escape' });
    expect(f.closed()).toBe(1);
  });
});
