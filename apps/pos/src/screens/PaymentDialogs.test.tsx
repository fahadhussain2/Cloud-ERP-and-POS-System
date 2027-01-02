import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { CreditView, Money, Tender } from '@erp/domain';

import type { CheckoutSettings, PaymentMethodRow } from '../db/checkout';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { CashDialog, MethodDialog, OnAccountDialog, RefundDialog } from './PaymentDialogs';
import { SplitDialog } from './SplitDialog';

// The payment pop-ups (W2-59 part C, D-169, POS spec §12, §15). What is wrong is said beside the field it is about, and
// only on Enter. A method that takes several banks shows them one to a row, none chosen, keys 1–9 pick (W2-23, D-131).
// Split payment shows a row only for the methods in use, and the first part nobody typed in takes the rest.

const BANKS = [
  { id: 'b1', name: 'Meezan 1' },
  { id: 'b3', name: 'Meezan 3' },
  { id: 'b2', name: 'Meezan 2' },
  { id: 'b4', name: 'Soneri' },
];
const method = (
  code: PaymentMethodRow['code'],
  name: string,
  sort: number,
  bankOptions: { id: string; name: string }[] = [],
): PaymentMethodRow => ({
  id: `m-${code}`,
  code,
  name,
  isCash: code === 'cash',
  requiresReference: code !== 'cash' && code !== 'on_account',
  sort,
  banks: bankOptions.map((b) => b.id),
  bankOptions,
});
const METHODS = [
  method('cash', 'Cash', 1),
  method('bank_transfer', 'Bank transfer', 2, BANKS),
  method('jazzcash', 'JazzCash', 4, [{ id: 'bj', name: 'JazzCash wallet' }]),
  method('on_account', 'On account', 7),
];
const SETTINGS: CheckoutSettings = {
  increment: 100 as Money,
  timeZone: 'Asia/Karachi',
  cutoffHour: 4,
  labourLimit: 1000000 as Money,
  methods: METHODS,
  known: METHODS,
  printProfile: null,
  receiptHeader: [],
};
const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };

function paying(problem: string | null = null) {
  const paid: Tender[] = [];
  const problems: string[] = [];
  const onPay = (tender: Tender) => {
    paid.push(tender);
    return Promise.resolve(problem);
  };
  return { paid, problems, onPay, onProblem: (text: string) => void problems.push(text) };
}
const wrap = (node: React.ReactNode) => render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
const form = () => screen.getByRole('dialog').querySelector('form')!;
const plain = (el: HTMLElement) => el.textContent.replaceAll(String.fromCharCode(160), ' ');
const finalize = () => within(screen.getByRole('dialog')).getByRole('button', { name: /^Finalize/ });
const TOTAL = 450000 as Money;
afterEach(cleanup);

describe('the cash pop-up', () => {
  const open = (problem: string | null = null) => {
    const p = paying(problem);
    wrap(
      <CashDialog
        settings={SETTINGS}
        total={TOTAL}
        money={MONEY}
        onPay={p.onPay}
        onProblem={p.onProblem}
        onClose={() => {}}
      />,
    );
    const box = screen.getByLabelText<HTMLInputElement>(en.pay.cashReceived);
    const change = () => plain(screen.getByTestId('pay-change'));
    const type = (value: string) => fireEvent.change(box, { target: { value } });
    return { ...p, box, change, type };
  };

  it('shows the exact amount grey in the empty box, and Enter pays it', async () => {
    const p = open();
    expect(document.activeElement).toBe(p.box);
    expect(p.box.placeholder).toBe('4,500');
    expect(p.change()).toBe('ChangeRs 0');
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid).toEqual([
        { payments: [{ method: 'cash', amount: 450000, reference: null }], cashReceived: null },
      ]),
    );
  });

  it('a short amount is quiet while it is typed, and red only on Enter', () => {
    const p = open();
    const tile = () => screen.getByTestId('pay-change').getAttribute('data-tone');
    for (const typed of ['4', '40', '400', '4000']) p.type(typed);
    expect(p.box.value).toBe('4,000');
    expect(p.change()).toBe(`${en.pay.stillShort}Rs 500`);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(tile()).toBe('plain');
    // It looks off, and still says what is wrong.
    expect(finalize().getAttribute('aria-disabled')).toBe('true');
    fireEvent.submit(form());
    expect(screen.getByRole('alert').textContent).toBe(en.pay.lessThanTotal);
    expect(tile()).toBe('bad');
    expect(p.paid).toEqual([]);
    p.type('5000');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(p.change()).toBe('ChangeRs 500');
    expect(tile()).toBe('good');
    expect(finalize().getAttribute('aria-disabled')).toBeNull();
  });

  it('something that isn’t a whole amount is said beside the box, on Enter', () => {
    const p = open();
    p.type('4500.50');
    fireEvent.submit(form());
    expect(screen.getByRole('alert').textContent).toBe(en.pay.badAmount);
    expect(p.paid).toEqual([]);
  });

  it('a bill that couldn’t be saved says so above the pop-up, which stays as it was', async () => {
    const p = open('pay.failed');
    p.type('5000');
    fireEvent.submit(form());
    await waitFor(() => expect(p.problems).toEqual([en.pay.failed]));
    expect(p.box.value).toBe('5,000');
    expect(finalize().getAttribute('aria-disabled')).toBeNull();
  });
});

describe('the method popup with several banks (W2-23)', () => {
  const open = () => {
    const p = paying();
    wrap(
      <MethodDialog
        method={METHODS[1]!}
        settings={SETTINGS}
        total={TOTAL}
        money={MONEY}
        onPay={p.onPay}
        onProblem={p.onProblem}
        onClose={() => {}}
      />,
    );
    return p;
  };
  const chosen = (group: HTMLElement) => within(group).queryByRole('radio', { checked: true })?.textContent;

  it('shows the banks in the owner’s order, none chosen, focused first', async () => {
    open();
    const group = await screen.findByRole('radiogroup', { name: en.pay.bank });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual(['1Meezan 1', '2Meezan 3', '3Meezan 2', '4Soneri']);
    expect(radios.every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(document.activeElement).toBe(group);
  });

  it('Finalize without a bank says to choose it; a key picks one and goes to the reference', async () => {
    const p = open();
    const group = await screen.findByRole('radiogroup', { name: en.pay.bank });
    const reference = screen.getByLabelText(en.pay.reference.bank_transfer);
    fireEvent.change(reference, { target: { value: 'TRF-1' } });
    fireEvent.submit(form());
    expect((await screen.findByRole('alert')).textContent).toBe(en.tender.bank_required);
    expect(document.activeElement).toBe(group);
    expect(p.paid).toEqual([]);
    fireEvent.keyDown(group, { key: '3' });
    expect(chosen(group)).toBe('3Meezan 2');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(reference);
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid).toEqual([
        {
          payments: [{ method: 'bank_transfer', amount: 450000, reference: 'TRF-1', bankAccountId: 'b2' }],
          cashReceived: null,
        },
      ]),
    );
  });

  it('a click picks a bank too; a key past the last does nothing', async () => {
    open();
    const group = await screen.findByRole('radiogroup', { name: en.pay.bank });
    fireEvent.keyDown(group, { key: '9' });
    expect(chosen(group)).toBeUndefined();
    fireEvent.click(within(group).getByRole('radio', { name: /Soneri/ }));
    expect(chosen(group)).toBe('4Soneri');
  });

  it('↓ and ↑ move through the banks; Enter on one goes to its reference, and there says it is missing', async () => {
    const p = open();
    const group = await screen.findByRole('radiogroup', { name: en.pay.bank });
    const reference = screen.getByLabelText(en.pay.reference.bank_transfer);
    fireEvent.keyDown(group, { key: 'ArrowUp' });
    expect(chosen(group)).toBe('4Soneri');
    fireEvent.keyDown(group, { key: 'ArrowDown' });
    expect(chosen(group)).toBe('1Meezan 1');
    expect(document.activeElement).toBe(group);
    fireEvent.keyDown(group, { key: 'Enter' });
    expect(document.activeElement).toBe(reference);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.submit(form());
    expect((await screen.findByRole('alert')).textContent).toBe(en.tender.reference_required);
    expect(p.paid).toEqual([]);
  });
});

describe('a method with one bank (W2-23): as before', () => {
  it('no bank buttons; the reference has the focus; its bank is filled in when the bill is finalized', async () => {
    const p = paying();
    wrap(
      <MethodDialog
        method={METHODS[2]!}
        settings={SETTINGS}
        total={TOTAL}
        money={MONEY}
        onPay={p.onPay}
        onProblem={p.onProblem}
        onClose={() => {}}
      />,
    );
    const reference = await screen.findByLabelText(en.pay.reference.jazzcash);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(document.activeElement).toBe(reference);
    fireEvent.change(reference, { target: { value: 'JZ-1' } });
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid).toEqual([
        { payments: [{ method: 'jazzcash', amount: 450000, reference: 'JZ-1' }], cashReceived: null },
      ]),
    );
  });
});

describe('split payment (W2-23, W2-59 part C)', () => {
  const open = (customerName: string | null = null) => {
    const p = paying();
    wrap(
      <SplitDialog
        settings={SETTINGS}
        total={TOTAL}
        money={MONEY}
        creditCustomer={customerName}
        onPay={p.onPay}
        onProblem={p.onProblem}
        onClose={() => {}}
      />,
    );
    const d = within(screen.getByRole('dialog'));
    const chips = within(d.getByRole('group', { name: en.pay.paidWith }));
    const amount = (name: string) => d.getByLabelText<HTMLInputElement>(`${name} amount`);
    return {
      ...p,
      d,
      chips,
      chip: (name: string) => chips.getByRole('button', { name }),
      amount,
      type: (name: string, value: string) => fireEvent.change(amount(name), { target: { value } }),
      left: () => plain(screen.getByTestId('split-left')),
    };
  };

  it('is called Split payment; its key belongs on the button only (W2-69)', () => {
    open();
    expect(screen.getByRole('dialog', { name: 'Split payment' })).toBeTruthy();
  });

  it('starts with cash for the whole bill; only the methods in use have a row', () => {
    const p = open();
    expect(
      p.chips.getAllByRole('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')]),
    ).toEqual([
      ['Cash', 'true'],
      ['Bank transfer', 'false'],
      ['JazzCash', 'false'],
    ]);
    expect(p.amount('Cash').value).toBe('4,500');
    expect(document.activeElement).toBe(p.amount('Cash'));
    expect(p.left()).toBe(`${en.pay.left}Rs 0`);
    expect(p.d.queryByLabelText('JazzCash amount')).toBeNull();
  });

  it('the rest fills itself in, and a typed amount is never changed', () => {
    const p = open();
    p.type('Cash', '2000');
    expect(p.left()).toBe(`${en.pay.left}Rs 2,500`);
    expect(finalize().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(p.chip('JazzCash'));
    expect(p.amount('JazzCash').value).toBe('2,500');
    // Its amount is known already: the cursor goes to what is missing.
    expect(document.activeElement).toBe(p.d.getByLabelText(`JazzCash: ${en.pay.reference.jazzcash}`));
    p.type('Cash', '3000');
    expect(p.amount('JazzCash').value).toBe('1,500');
    p.type('JazzCash', '1000');
    p.type('Cash', '2000');
    expect([p.amount('Cash').value, p.amount('JazzCash').value]).toEqual(['2,000', '1,000']);
    expect(p.left()).toBe(`${en.pay.left}Rs 1,500`);
    p.type('Cash', '4000');
    expect(p.left()).toBe(`${en.pay.over}Rs 500`);
    // Emptied and left, it takes the rest again.
    p.type('Cash', '');
    expect(p.amount('Cash').value).toBe('');
    fireEvent.blur(p.amount('Cash'));
    expect(p.amount('Cash').value).toBe('3,500');
  });

  it('a method that joins a covered bill waits for its amount, and cash gives way to it', () => {
    const p = open();
    fireEvent.click(p.chip('JazzCash'));
    expect(document.activeElement).toBe(p.amount('JazzCash'));
    p.type('JazzCash', '2500');
    expect(p.amount('Cash').value).toBe('2,000');
    // Taken off again, its amount goes; the last method in use stays.
    fireEvent.click(p.chip('JazzCash'));
    expect(p.d.queryByLabelText('JazzCash amount')).toBeNull();
    expect(p.amount('Cash').value).toBe('4,500');
    fireEvent.click(p.chip('Cash'));
    expect(p.chip('Cash').getAttribute('aria-pressed')).toBe('true');
  });

  it('Enter says how much is left and goes to the next method; too much is said too', () => {
    const p = open();
    p.type('Cash', '2000');
    fireEvent.submit(form());
    expect(plain(screen.getByRole('alert'))).toBe('Rs 2,500 left: pick how it is paid');
    expect(document.activeElement).toBe(p.chip('Bank transfer'));
    p.type('Cash', '5000');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.submit(form());
    expect(plain(screen.getByRole('alert'))).toBe('Rs 500 too much');
    expect(p.paid).toEqual([]);
  });

  it('cash received less than the cash part is refused; the change is on the cash part only', async () => {
    const p = open();
    p.type('Cash', '2000');
    fireEvent.click(p.chip('JazzCash'));
    fireEvent.change(document.activeElement!, { target: { value: 'JC-1' } });
    const received = p.d.getByLabelText(en.pay.cashReceived);
    fireEvent.change(received, { target: { value: '1000' } });
    fireEvent.submit(form());
    expect(screen.getByRole('alert').textContent).toBe(en.tender.cash_received_short);
    expect(document.activeElement).toBe(received);
    fireEvent.change(received, { target: { value: '5000' } });
    expect(plain(screen.getByTestId('pay-change'))).toBe('ChangeRs 3,000');
    fireEvent.submit(form());
    await waitFor(() => expect(p.paid).toHaveLength(1));
    expect(p.paid[0]!.cashReceived).toBe(500000);
  });

  it('a row with several banks gets a bank list, required once it has an amount', async () => {
    const p = open();
    p.type('Cash', '500');
    fireEvent.click(p.chip('Bank transfer'));
    const bank = p.d.getByRole<HTMLSelectElement>('combobox', { name: 'Bank transfer bank' });
    expect(document.activeElement).toBe(bank);
    expect([...bank.options].map((o) => o.textContent)).toEqual([
      en.pay.bank,
      'Meezan 1',
      'Meezan 3',
      'Meezan 2',
      'Soneri',
    ]);
    const reference = p.d.getByLabelText(`Bank transfer: ${en.pay.reference.bank_transfer}`);
    fireEvent.change(reference, { target: { value: 'TRF-2' } });
    fireEvent.submit(form());
    expect(screen.getByRole('alert').textContent).toBe(en.tender.bank_required);
    expect(document.activeElement).toBe(bank);
    fireEvent.change(bank, { target: { value: 'b3' } });
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid).toEqual([
        {
          payments: [
            { method: 'cash', amount: 50000, reference: null },
            { method: 'bank_transfer', amount: 400000, reference: 'TRF-2', bankAccountId: 'b3' },
          ],
          cashReceived: null,
        },
      ]),
    );
  });

  it('On account only for a credit customer: its row says whose account, and asks for nothing more', async () => {
    const p = open('Khan Motors');
    p.type('Cash', '2000');
    fireEvent.click(p.chip('On account'));
    expect(p.d.getByText('Added to Khan Motors')).toBeDefined();
    expect(document.activeElement).toBe(p.amount('On account'));
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid[0]!.payments).toEqual([
        { method: 'cash', amount: 200000, reference: null },
        { method: 'on_account', amount: 250000, reference: null },
      ]),
    );
  });
});

describe('the On account pop-up', () => {
  const FIGURES: CreditView = {
    account: { creditAllowed: true, creditLimit: 1000000 as Money, offlineDailyCap: 200000 as Money },
    balance: 450000 as Money,
    balanceAsOf: '2026-11-02T09:00:00.000Z',
    unsynced: 0 as Money,
    offline: false,
    offlineToday: 0 as Money,
  };
  const open = (over: Partial<CreditView> = {}) => {
    const p = paying();
    wrap(
      <OnAccountDialog
        total={TOTAL}
        money={MONEY}
        customer={{ name: 'Khan Motors', details: 'C0042 · Karachi' }}
        figures={{ ...FIGURES, ...over }}
        timeZone="Asia/Karachi"
        onPay={p.onPay}
        onProblem={p.onProblem}
        onClose={() => {}}
      />,
    );
    return { ...p, text: () => plain(screen.getByRole('dialog')) };
  };

  it('within the limit: the new balance and what is left; nothing about syncing or the offline cap', async () => {
    const p = open();
    expect(p.text()).toContain('New balanceRs 9,000');
    expect(plain(screen.getByTestId('credit-left'))).toBe('Rs 1,000 left');
    expect(p.text()).toContain('Balance now Rs 4,500');
    expect(p.text()).not.toContain(en.credit.unsynced);
    expect(p.text()).not.toContain(en.credit.capToday);
    // Enter finalizes at once.
    expect(document.activeElement).toBe(finalize());
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid[0]!.payments).toEqual([{ method: 'on_account', amount: 450000, reference: null }]),
    );
  });

  it('over the limit it says by how much, and its button asks a manager', () => {
    open({ balance: 800000 as Money });
    expect(plain(screen.getByTestId('credit-left'))).toBe('Rs 2,500 over');
    expect(screen.getByRole('button', { name: new RegExp(`^${en.pay.askManager}`) })).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Finalize/ })).toBeNull();
  });

  it('bills not synced yet count, and are named; offline, today’s cap is too', () => {
    const p = open({ unsynced: 50000 as Money, offline: true, offlineToday: 50000 as Money });
    expect(p.text()).toContain('New balanceRs 9,500');
    expect(plain(screen.getByTestId('credit-unsynced'))).toBe(`${en.credit.unsynced}Rs 500`);
    // Rs 500 already today and Rs 4,500 more, against Rs 2,000.
    expect(plain(screen.getByTestId('credit-cap'))).toBe(
      `${en.credit.capToday}Rs 500 of Rs 2,000 · Rs 3,000 over`,
    );
    expect(screen.getByRole('button', { name: new RegExp(`^${en.pay.askManager}`) })).toBeDefined();
  });

  it('a customer without a limit has no limit bar', () => {
    const p = open({ account: { ...FIGURES.account!, creditLimit: null } });
    expect(plain(screen.getByTestId('credit-left'))).toBe(en.credit.noLimit);
    expect(p.text()).toContain('New balanceRs 9,000');
  });
});

describe('a refund by transfer (W2-23)', () => {
  it('names the bank it is paid from, as a sale does', async () => {
    const p = paying();
    wrap(
      <RefundDialog
        to="transfer"
        settings={SETTINGS}
        total={-435000 as Money}
        money={MONEY}
        customerName={null}
        onPay={p.onPay}
        onProblem={p.onProblem}
        onClose={() => {}}
      />,
    );
    const d = within(await screen.findByRole('dialog'));
    fireEvent.click(d.getByRole('radio', { name: 'Bank transfer' }));
    const banks = d.getByRole('radiogroup', { name: en.pay.bank });
    fireEvent.change(d.getByLabelText(en.pay.reference.bank_transfer), { target: { value: 'TRF-9' } });
    fireEvent.submit(form());
    expect((await d.findByRole('alert')).textContent).toBe(en.tender.bank_required);
    fireEvent.click(within(banks).getByRole('radio', { name: /Meezan 1/ }));
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid).toEqual([
        {
          payments: [{ method: 'bank_transfer', amount: -435000, reference: 'TRF-9', bankAccountId: 'b1' }],
          cashReceived: null,
        },
      ]),
    );
  });
});

// The shop's methods since W2-78 (D-187): none asks for its reference. The tests above keep the rule for one that does.
describe('a payment without its reference (W2-78)', () => {
  const FREE = METHODS.map((m) => ({ ...m, requiresReference: false }));
  const settings = { ...SETTINGS, methods: FREE, known: FREE };
  const label = (code: 'bank_transfer' | 'jazzcash') => `${en.pay.reference[code]} (optional)`;
  const open = (index: number) => {
    const p = paying();
    wrap(
      <MethodDialog
        method={FREE[index]!}
        settings={settings}
        total={TOTAL}
        money={MONEY}
        onPay={p.onPay}
        onProblem={p.onProblem}
        onClose={() => {}}
      />,
    );
    return p;
  };
  const transfer = (bankAccountId: string, reference: string | null) => ({
    payments: [{ method: 'bank_transfer', amount: 450000, reference, bankAccountId }],
    cashReceived: null,
  });

  it('the box says it is optional and has the cursor; Enter there saves, empty or filled in', async () => {
    for (const [typed, reference] of [
      ['', null],
      ['  ', null],
      [' JZ-7 ', 'JZ-7'],
    ] as const) {
      const p = open(2);
      const box = await screen.findByLabelText(label('jazzcash'));
      expect(document.activeElement).toBe(box);
      fireEvent.change(box, { target: { value: typed } });
      fireEvent.submit(form());
      await waitFor(() =>
        expect(p.paid).toEqual([
          { payments: [{ method: 'jazzcash', amount: 450000, reference }], cashReceived: null },
        ]),
      );
      expect(screen.queryByRole('alert')).toBeNull();
      cleanup();
    }
  });

  it('a bank picked by its number: the cursor still goes to the reference, and Enter there saves', async () => {
    const p = open(1);
    const group = await screen.findByRole('radiogroup', { name: en.pay.bank });
    fireEvent.keyDown(group, { key: '2' });
    expect(document.activeElement).toBe(screen.getByLabelText(label('bank_transfer')));
    expect(p.paid).toEqual([]);
    fireEvent.submit(form());
    await waitFor(() => expect(p.paid).toEqual([transfer('b3', null)]));
  });

  it('Enter on a bank the arrows chose saves at once; before one is chosen it says to choose', async () => {
    const p = open(1);
    const group = await screen.findByRole('radiogroup', { name: en.pay.bank });
    fireEvent.keyDown(group, { key: 'Enter' });
    expect((await screen.findByRole('alert')).textContent).toBe(en.tender.bank_required);
    expect(p.paid).toEqual([]);
    fireEvent.keyDown(group, { key: 'ArrowDown' });
    fireEvent.keyDown(group, { key: 'Enter' });
    await waitFor(() => expect(p.paid).toEqual([transfer('b1', null)]));
  });

  it('split payment saves a row without one; its box says so', async () => {
    const p = paying();
    wrap(
      <SplitDialog
        settings={settings}
        total={TOTAL}
        money={MONEY}
        creditCustomer={null}
        onPay={p.onPay}
        onProblem={p.onProblem}
        onClose={() => {}}
      />,
    );
    const d = within(screen.getByRole('dialog'));
    fireEvent.change(d.getByLabelText('Cash amount'), { target: { value: '2000' } });
    fireEvent.click(d.getByRole('button', { name: 'JazzCash' }));
    const box = d.getByLabelText<HTMLInputElement>(`JazzCash: ${label('jazzcash')}`);
    expect(box.placeholder).toBe(label('jazzcash'));
    expect(document.activeElement).toBe(box);
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid).toEqual([
        {
          payments: [
            { method: 'cash', amount: 200000, reference: null },
            { method: 'jazzcash', amount: 250000, reference: null },
          ],
          cashReceived: null,
        },
      ]),
    );
  });

  it('a refund by transfer goes on without one; it is still the manager who is asked next', async () => {
    const p = paying();
    wrap(
      <RefundDialog
        to="transfer"
        settings={settings}
        total={-435000 as Money}
        money={MONEY}
        customerName={null}
        onPay={p.onPay}
        onProblem={p.onProblem}
        onClose={() => {}}
      />,
    );
    const d = within(await screen.findByRole('dialog'));
    expect(d.getByRole('button', { name: new RegExp(`^${en.refund.askManager}`) })).toBeDefined();
    fireEvent.click(d.getByRole('radio', { name: 'Bank transfer' }));
    expect(d.getByLabelText(label('bank_transfer'))).toBeDefined();
    fireEvent.submit(form());
    expect((await d.findByRole('alert')).textContent).toBe(en.tender.bank_required);
    fireEvent.click(
      within(d.getByRole('radiogroup', { name: en.pay.bank })).getByRole('radio', { name: /Meezan 1/ }),
    );
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid).toEqual([
        {
          payments: [{ method: 'bank_transfer', amount: -435000, reference: null, bankAccountId: 'b1' }],
          cashReceived: null,
        },
      ]),
    );
  });
});
