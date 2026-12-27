import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import { money, type FitterToPay } from '@erp/domain';

import { i18n } from '../i18n';
import { CashOut, type CashOutInput } from './CashOut';

// Cash out (W2-66 part D, W2-68, D-174, D-176, CSH-06): what for and to whom in two drop-downs, how much, the note. The
// rules are checkCashMovement's.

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
  fitter('f5', 'Akram', { jobs: 1, paidToday: money(50000), lastPaidAt: '2026-12-26T08:40:00.000Z' }),
];

function show({
  answer = () => null,
  fitters = FITTERS,
  startFitterId,
}: {
  answer?: (input: CashOutInput) => string | null;
  fitters?: FitterToPay[];
  startFitterId?: string;
} = {}) {
  const recorded: CashOutInput[] = [];
  let closed = 0;
  const popup = (now: FitterToPay[]) => (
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
        fitters={now}
        startFitterId={startFitterId}
        expected={money(500000)}
        money={{ locale: 'en-PK', currency: 'PKR', minorUnits: 2 }}
        onRecord={(input) => {
          recorded.push(input);
          return Promise.resolve(answer(input));
        }}
        onClose={() => closed++}
      />
    </I18nextProvider>
  );
  const { rerender } = render(popup(fitters));
  return {
    recorded,
    closed: () => closed,
    /** A pull while the pop-up is open. */
    pulled: (now: FitterToPay[]) => rerender(popup(now)),
  };
}

const plain = (el: Element | null | undefined) =>
  (el?.textContent ?? '').replaceAll(String.fromCharCode(160), ' ');
const dialog = () => screen.getByRole('dialog', { name: 'Cash out' });
const target = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name });
const kinds = () => target('What for');
/** What an open or closed drop-down offers, without its placeholder. */
const offered = (el: HTMLSelectElement) =>
  [...el.options].filter((o) => o.value !== '').map((o) => `${plain(o)}${o.disabled ? ' (off)' : ''}`);
const shown = (el: HTMLSelectElement) => plain(el.selectedOptions[0]);
/** The keys walk through a closed drop-down: one change each. */
const byKeys = (el: HTMLSelectElement, value: string) => {
  fireEvent.keyDown(el, { key: 'ArrowDown' });
  type(el, value);
};
const byMouse = (el: HTMLSelectElement, value: string) => {
  fireEvent.pointerDown(el);
  type(el, value);
};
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

describe('Cash out', () => {
  it('opens on what it is for, a shop expense, with the six choices', () => {
    show();
    expect(document.activeElement).toBe(kinds());
    expect(shown(kinds())).toBe('Shop expense');
    expect(offered(kinds())).toEqual([
      'Shop expense',
      'Supplier payment',
      'Fitter payment',
      'Bank deposit',
      'To the safe',
      'From the safe',
    ]);
    // No buttons and no rows any more (W2-68).
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('an expense by keys alone: what it was, the amount, the note', async () => {
    const f = show();
    enter(kinds());
    expect(document.activeElement).toBe(target('Expense category'));
    expect(within(dialog()).queryByRole('alert')).toBeNull();
    byKeys(target('Expense category'), 'e1');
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

  it('the keys only walk through the choices; the mouse picks one for sure and goes on to what it needs', () => {
    show();
    byKeys(kinds(), 'supplier_payment');
    expect(document.activeElement).toBe(kinds());
    byKeys(kinds(), 'fitter_payment');
    enter(kinds());
    expect(document.activeElement).toBe(target('Fitter'));
    byMouse(kinds(), 'bank_deposit');
    expect(document.activeElement).toBe(target('Bank account'));
    byMouse(target('Bank account'), 'b1');
    expect(document.activeElement).toBe(amount());
    byMouse(kinds(), 'to_safe');
    expect(document.activeElement).toBe(amount());
  });

  it('an expense, a supplier and a bank deposit need a note; the button says so when pressed', () => {
    const f = show();
    for (const [kind, name, id] of [
      ['expense', 'Expense category', 'e2'],
      ['supplier_payment', 'Supplier', 's1'],
      ['bank_deposit', 'Bank account', 'b1'],
    ] as const) {
      byMouse(kinds(), kind);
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
    byMouse(kinds(), 'supplier_payment');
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
    byMouse(kinds(), 'to_safe');
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Move to the safe' })).toBeTruthy();
    byMouse(kinds(), 'from_safe');
    type(amount(), '9000');
    // More than is in the drawer is no question when the cash comes in.
    expect(plain(dialog())).not.toContain('should be in the drawer');
    fireEvent.click(screen.getByRole('button', { name: 'Take in' }));
    await waitFor(() => expect(f.recorded).toEqual([{ ...NOTHING, kind: 'from_safe', amount: 900000 }]));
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
    byMouse(kinds(), 'to_safe');
    type(amount(), '6000');
    enter(amount());
    expect(await screen.findByRole('button', { name: 'Move anyway' })).toBeTruthy();
  });

  describe('fitters', () => {
    it('offers who can be paid first, each with what matters; who has nothing to pay is off', () => {
      show();
      byMouse(kinds(), 'fitter_payment');
      expect(offered(target('Fitter'))).toEqual([
        'Rashid · Rs 1,500',
        'Imran · Rs 800',
        'Yousuf · owes Rs 300',
        'Naveed · bill not paid yet (off)',
        'Akram · nothing to pay (off)',
      ]);
    });

    it('choosing one by keys fills in what they can be paid; Enter goes to the amount, and Enter there pays', async () => {
      const f = show();
      byKeys(kinds(), 'fitter_payment');
      enter(kinds());
      byKeys(target('Fitter'), 'f2');
      expect(amount().value).toBe('1,500');
      byKeys(target('Fitter'), 'f3');
      expect(amount().value).toBe('800');
      enter(target('Fitter'));
      expect(document.activeElement).toBe(amount());
      expect(f.recorded).toEqual([]);
      enter(amount());
      await waitFor(() =>
        expect(f.recorded).toEqual([{ ...NOTHING, kind: 'fitter_payment', fitterId: 'f3', amount: 80000 }]),
      );
    });

    it('never pays a fitter more than can be paid now, and says how much that is', () => {
      const f = show();
      byMouse(kinds(), 'fitter_payment');
      byMouse(target('Fitter'), 'f2');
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
      byMouse(kinds(), 'fitter_payment');
      byMouse(target('Fitter'), 'f4');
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

    it('nobody to pay: the box says so', () => {
      show({ fitters: [] });
      byMouse(kinds(), 'fitter_payment');
      expect(offered(target('Fitter'))).toEqual([]);
      expect(shown(target('Fitter'))).toBe('No fitter to pay');
    });

    it('a fitter’s amount never stays for another kind, nor another kind’s for a fitter', () => {
      show();
      byMouse(kinds(), 'fitter_payment');
      byMouse(target('Fitter'), 'f2');
      byMouse(kinds(), 'expense');
      expect(amount().value).toBe('');
      type(amount(), '250');
      byMouse(kinds(), 'supplier_payment');
      expect(amount().value).toBe('250');
      byMouse(kinds(), 'fitter_payment');
      expect(amount().value).toBe('');
    });

    it('one who can no longer be paid while the pop-up is open is not paid', () => {
      const f = show();
      byMouse(kinds(), 'fitter_payment');
      byMouse(target('Fitter'), 'f2');
      f.pulled([fitter('f2', 'Rashid')]);
      enter(amount());
      expect(f.recorded).toEqual([]);
      expect(within(dialog()).getByRole('alert')).toBeTruthy();
    });
  });

  // W2-68 (D-176): Pay fitter on the Fitters tab opens it.
  describe('opened for a fitter', () => {
    it('is filled in, with the keys in the amount; Enter pays it', async () => {
      const f = show({ startFitterId: 'f2' });
      expect(shown(kinds())).toBe('Fitter payment');
      expect(shown(target('Fitter'))).toBe('Rashid · Rs 1,500');
      expect(amount().value).toBe('1,500');
      expect(document.activeElement).toBe(amount());
      expect(f.recorded).toEqual([]);
      enter(amount());
      await waitFor(() =>
        expect(f.recorded).toEqual([{ ...NOTHING, kind: 'fitter_payment', fitterId: 'f2', amount: 150000 }]),
      );
    });

    it('the Enter that opened it, still held down, pays nothing', async () => {
      const f = show({ startFitterId: 'f2' });
      const held = (el: HTMLElement) => fireEvent.keyDown(el, { key: 'Enter', repeat: true });
      // The browser submits a form only when the key press wasn't taken.
      expect(held(amount())).toBe(false);
      kinds().focus();
      held(kinds());
      expect(document.activeElement).toBe(kinds());
      expect(f.recorded).toEqual([]);
      amount().focus();
      enter(amount());
      await waitFor(() => expect(f.recorded).toHaveLength(1));
    });

    it('for one who owes the shop, takes the cash in; and another fitter can be chosen in it', async () => {
      const f = show({ startFitterId: 'f4' });
      expect(amount().value).toBe('300');
      expect(screen.getByRole('button', { name: 'Take in and print' })).toBeTruthy();
      byMouse(target('Fitter'), 'f3');
      expect(amount().value).toBe('800');
      enter(amount());
      await waitFor(() =>
        expect(f.recorded).toEqual([{ ...NOTHING, kind: 'fitter_payment', fitterId: 'f3', amount: 80000 }]),
      );
    });

    it('for one who can’t be paid any more, asks for a fitter', () => {
      show({ startFitterId: 'f1' });
      expect(shown(kinds())).toBe('Fitter payment');
      expect(target('Fitter').value).toBe('');
      expect(amount().value).toBe('');
    });
  });

  it('another refusal shows beside the button, and nothing typed is lost', async () => {
    show({ answer: () => 'cashOut.not_permitted' });
    byMouse(kinds(), 'to_safe');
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
