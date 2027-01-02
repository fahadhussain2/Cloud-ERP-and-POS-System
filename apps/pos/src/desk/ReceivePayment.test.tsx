import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import { money } from '@erp/domain';

import type { CounterCustomer } from '../db/customers';
import type { DeskCustomer, DeskLookups } from '../db/desk';
import { i18n } from '../i18n';
import { ReceivePayment, type PaymentInput } from './ReceivePayment';

// Receive payment on one screen (W2-66 part D, D-174, CSH-05): who, how much, how. Enter goes to what is still open,
// then receives. The rules are checkCollection's; the worker answers with a problem and it shows beside its field.

const person = (id: string, code: string, name: string, balance: number, phones: string[] = []) =>
  ({
    id,
    code,
    name,
    phones,
    city: null,
    account: { tierId: 't', creditAllowed: true, creditLimit: null, offlineDailyCap: money(0) },
    balance: money(balance),
  }) satisfies CounterCustomer;
const PEOPLE = [
  person('c1', 'C0042', 'Khan Motors', 4500000, ['0321 9994567']),
  person('c2', 'C0178', 'Al Madina Motors', 0),
  person('c3', 'C0200', 'Metro Motors', -200000),
];
const METHODS: DeskLookups['methods'] = [
  { id: 'm1', code: 'cash', name: 'Cash', isCash: true, requiresReference: false, isActive: true },
  {
    id: 'm2',
    code: 'bank_transfer',
    name: 'Bank transfer',
    isCash: false,
    requiresReference: true,
    isActive: true,
    banks: ['b1', 'b2'],
    bankOptions: [
      { id: 'b1', name: 'HBL' },
      { id: 'b2', name: 'Meezan' },
    ],
  },
  {
    id: 'm3',
    code: 'jazzcash',
    name: 'JazzCash',
    isCash: false,
    requiresReference: true,
    isActive: true,
    banks: ['b3'],
    bankOptions: [{ id: 'b3', name: 'JazzCash' }],
  },
];

function show({
  answer = () => null,
  last = null,
  methods = METHODS,
}: {
  answer?: (input: PaymentInput) => string | null;
  last?: DeskCustomer['lastCollection'];
  methods?: DeskLookups['methods'];
} = {}) {
  const received: PaymentInput[] = [];
  let closed = 0;
  render(
    <I18nextProvider i18n={i18n}>
      <ReceivePayment
        customers={PEOPLE}
        methods={methods}
        money={{ locale: 'en-PK', currency: 'PKR', minorUnits: 2 }}
        at={() => '12-Dec-2026'}
        load={(id) => {
          const c = PEOPLE.find((x) => x.id === id)!;
          return Promise.resolve({
            partyId: c.id,
            code: c.code,
            name: c.name,
            phones: c.phones,
            balance: c.balance,
            lastCollection: last,
          });
        }}
        onReceive={(input) => {
          received.push(input);
          return Promise.resolve(answer(input));
        }}
        onClose={() => closed++}
      />
    </I18nextProvider>,
  );
  return { received, closed: () => closed };
}

const plain = (el: Element | null | undefined) =>
  (el?.textContent ?? '').replaceAll(String.fromCharCode(160), ' ');
const dialog = () => screen.getByRole('dialog', { name: 'Receive payment' });
const who = () => screen.getByRole<HTMLInputElement>('combobox', { name: 'Customer' });
const amount = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount received' });
const bank = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Bank' });
const reference = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Reference' });
const way = (name: string) => screen.getByRole('radio', { name });
const main = () => screen.getByRole('button', { name: 'Receive and print' });
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
/** Enter in a box sends the pop-up's form, as in a browser. */
const enter = (el: HTMLElement) => {
  if (fireEvent.keyDown(el, { key: 'Enter' }) && el.tagName === 'INPUT')
    fireEvent.submit(el.closest('form')!);
};
const choose = async (text: string) => {
  type(who(), text);
  enter(who());
  await waitFor(() => expect(document.activeElement).toBe(amount()));
};

afterEach(() => cleanup());

describe('Receive payment (W2-66 part D)', () => {
  it('takes cash from a customer with three Enters: the name, the amount, received', async () => {
    const f = show();
    expect(document.activeElement).toBe(who());
    await choose('khan');
    expect(who().value).toBe('Khan Motors');
    expect(plain(dialog())).toContain('C0042 · owes Rs 45,000');
    type(amount(), '20000');
    expect(plain(dialog())).toContain('Owes Rs 25,000 after this');
    enter(amount());
    await waitFor(() =>
      expect(f.received).toEqual([
        { partyId: 'c1', methodId: 'm1', amount: 2000000, reference: null, bankAccountId: null },
      ]),
    );
  });

  it('lists who matches with what they owe; ↓ moves, and a click picks', async () => {
    show();
    type(who(), 'motors');
    const names = () => screen.getAllByRole('option').map((o) => plain(o));
    expect(names()).toHaveLength(3);
    expect(names().find((n) => n.startsWith('Khan'))).toMatch(/C0042 · •••• 4567owes Rs 45,000$/);
    expect(names().find((n) => n.startsWith('Al Madina'))).toMatch(/owes nothing$/);
    expect(names().find((n) => n.startsWith('Metro'))).toMatch(/Rs 2,000 paid ahead$/);
    const first = plain(screen.getByRole('option', { selected: true }));
    fireEvent.keyDown(who(), { key: 'ArrowDown' });
    expect(plain(screen.getByRole('option', { selected: true }))).not.toBe(first);
    fireEvent.click(screen.getByRole('option', { name: /Al Madina/ }));
    await waitFor(() => expect(who().value).toBe('Al Madina Motors'));
    expect(screen.queryByRole('listbox')).toBeNull();
    who().focus();
    type(who(), 'nobody by that name');
    expect(await screen.findByText(/No customer matches/)).toBeTruthy();
  });

  it('another name typed over the picked one forgets them: money never goes to the wrong account', async () => {
    const f = show();
    await choose('khan');
    type(amount(), '500');
    type(who(), 'al mad');
    expect(plain(dialog())).not.toContain('C0042 · owes');
    enter(amount());
    expect(document.activeElement).toBe(who());
    expect(f.received).toEqual([]);
  });

  it('says when nothing is owed after this, and when they pay ahead', async () => {
    show();
    await choose('khan');
    type(amount(), '45000');
    expect(plain(dialog())).toContain('Owes nothing after this');
    type(amount(), '50000');
    expect(plain(dialog())).toContain('Rs 5,000 paid ahead');
  });

  it('shows the last payment taken here, when there is one', async () => {
    show({ last: { number: 'D01-R000007', amount: money(500000), at: '2026-12-12T10:00:00.000Z' } });
    await choose('khan');
    expect(plain(dialog())).toContain('Last paid here Rs 5,000 · 12-Dec-2026');
  });

  it('asks for a bank only when the method takes several, and Enter goes to what is still open', async () => {
    const f = show();
    await choose('khan');
    type(amount(), '20000');
    fireEvent.click(way('JazzCash'));
    expect(screen.queryByRole('combobox', { name: 'Bank' })).toBeNull();
    expect(document.activeElement).toBe(reference());
    fireEvent.click(way('Bank transfer'));
    expect(document.activeElement).toBe(bank());
    enter(amount());
    expect(f.received).toEqual([]);
    type(bank(), 'b2');
    expect(document.activeElement).toBe(reference());
    enter(reference());
    expect(within(dialog()).getByText('This method needs its reference.')).toBeTruthy();
    type(reference(), '4471 2093');
    enter(reference());
    await waitFor(() =>
      expect(f.received).toEqual([
        { partyId: 'c1', methodId: 'm2', amount: 2000000, reference: '4471 2093', bankAccountId: 'b2' },
      ]),
    );
  });

  it('the arrows go along the methods; another method starts without the last one’s bank and reference', async () => {
    const f = show();
    await choose('khan');
    type(amount(), '100');
    const ways = screen.getByRole('radiogroup', { name: 'Paid by' });
    fireEvent.keyDown(ways, { key: 'ArrowRight' });
    expect(way('Bank transfer').getAttribute('aria-checked')).toBe('true');
    type(bank(), 'b1');
    type(reference(), 'X-1');
    fireEvent.keyDown(ways, { key: 'ArrowRight' });
    expect(way('JazzCash').getAttribute('aria-checked')).toBe('true');
    expect(reference().value).toBe('');
    fireEvent.keyDown(ways, { key: 'ArrowRight' });
    expect(way('Cash').getAttribute('aria-checked')).toBe('true');
    enter(ways);
    await waitFor(() => expect(f.received).toHaveLength(1));
    expect(f.received[0]).toMatchObject({ methodId: 'm1', reference: null, bankAccountId: null });
  });

  it('the button looks off until all is there, and still says what is missing', async () => {
    const f = show();
    expect(main().getAttribute('aria-disabled')).toBe('true');
    main().focus();
    fireEvent.click(main());
    expect(within(dialog()).getByText('Choose the customer first.')).toBeTruthy();
    expect(document.activeElement).toBe(who());
    await choose('khan');
    enter(amount());
    expect(within(dialog()).getByText('Type the amount received.')).toBeTruthy();
    type(amount(), '100');
    expect(main().getAttribute('aria-disabled')).toBeNull();
    expect(f.received).toEqual([]);
  });

  it('a refusal stays beside its field, and one about no field beside the button; nothing typed is lost', async () => {
    const f = show({
      answer: (i) => (i.amount === 10050 ? 'collection.amount_not_rounded' : 'collection.not_permitted'),
    });
    await choose('khan');
    type(amount(), '100.50');
    enter(amount());
    expect(await within(dialog()).findByText('Cash is whole rupees.')).toBeTruthy();
    expect(document.activeElement).toBe(amount());
    type(amount(), '100');
    enter(amount());
    expect(await within(dialog()).findByText('Your role can’t receive customer payments.')).toBeTruthy();
    expect(f.received).toHaveLength(2);
    expect(who().value).toBe('Khan Motors');
  });

  it('a second Enter while the first is being saved writes nothing twice', async () => {
    const f = show();
    await choose('khan');
    type(amount(), '100');
    enter(amount());
    enter(amount());
    await waitFor(() => expect(f.received).toHaveLength(1));
  });

  it('Esc closes', () => {
    const f = show();
    fireEvent.keyDown(who(), { key: 'Escape' });
    expect(f.closed()).toBe(1);
  });
});

// The shop's methods since W2-78 (D-187): none asks for its reference. The tests above keep the rule for one that does.
describe('Receive payment without a reference (W2-78)', () => {
  const methods = METHODS.map((m) => ({ ...m, requiresReference: false }));
  const box = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Reference (optional)' });
  const filled = async () => {
    const f = show({ methods });
    await choose('khan');
    type(amount(), '20000');
    return f;
  };

  it('its box is there for every method but cash, and says it is optional', async () => {
    await filled();
    const shown = () => screen.queryByRole('textbox', { name: /Reference/ }) !== null;
    expect(shown()).toBe(false);
    fireEvent.click(way('JazzCash'));
    expect(box()).toBe(document.activeElement);
    fireEvent.click(way('Bank transfer'));
    expect(shown()).toBe(true);
    expect(document.activeElement).toBe(bank());
    fireEvent.click(way('Cash'));
    expect(shown()).toBe(false);
  });

  it('with the amount still to type, choosing a method goes there first', async () => {
    show({ methods });
    await choose('khan');
    fireEvent.click(way('JazzCash'));
    expect(document.activeElement).toBe(amount());
  });

  it('Enter in the empty box receives the payment; what is typed there is kept', async () => {
    for (const [typed, reference] of [
      ['', null],
      [' 4471 2093 ', '4471 2093'],
    ] as const) {
      const f = await filled();
      fireEvent.click(way('JazzCash'));
      type(box(), typed);
      enter(box());
      await waitFor(() =>
        expect(f.received).toEqual([
          { partyId: 'c1', methodId: 'm3', amount: 2000000, reference, bankAccountId: null },
        ]),
      );
      cleanup();
    }
  });

  it('the bank is still asked; picked from the list the cursor goes to the reference, and Enter on the bank receives', async () => {
    const f = await filled();
    fireEvent.click(way('Bank transfer'));
    enter(amount());
    expect(f.received).toEqual([]);
    expect(document.activeElement).toBe(bank());
    type(bank(), 'b2');
    expect(document.activeElement).toBe(box());
    bank().focus();
    enter(bank());
    await waitFor(() =>
      expect(f.received).toEqual([
        { partyId: 'c1', methodId: 'm2', amount: 2000000, reference: null, bankAccountId: 'b2' },
      ]),
    );
  });
});
