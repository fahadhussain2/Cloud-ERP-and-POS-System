import type { SaleCorrectionView } from '@erp/contracts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { href, parseHash } from '../router';
import { notify, Toaster } from '../ui';
import { chooseOption } from '../ui/testing/choose';
import { CorrectBillScreen } from './CorrectBillScreen';

// Correct a bill (W2-50 part B, D-159; mockups B2–B4): the page opens as the bill is, shows what changed, asks about a
// bank amount taken off, and sends the corrected version; a bill that can't be corrected shows why and no form.

const c = en.correctBill;
const MEEZAN = 'bank-meezan';
const plain = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');

function viewOf(over: Partial<SaleCorrectionView> = {}, bill: Partial<SaleCorrectionView['bill']> = {}) {
  const view: SaleCorrectionView = {
    bill: {
      id: 'bill-1',
      number: 'C02-S000412',
      nextNumber: 'C02-S000412-1',
      soldOn: '2026-12-16',
      soldAt: '2026-12-16T12:12:00.000Z',
      businessDate: '2026-12-16',
      counter: 'C02',
      tierName: 'Retail price',
      salesman: 'Asif Khan',
      version: 0,
      customer: null,
      tierId: 'retail',
      lines: [
        {
          lineNo: 1,
          itemId: 'brake',
          code: 'BRPD001',
          name: 'BRAKE PADS',
          qty: 1000,
          unitPrice: 450000,
          listPrice: 450000,
          allowsFraction: false,
          prices: [{ tierId: 'retail', price: 450000 }],
        },
        {
          lineNo: 2,
          itemId: 'filter',
          code: 'OILF003',
          name: 'OIL FILTER',
          qty: 2000,
          unitPrice: 60000,
          listPrice: 65000,
          allowsFraction: false,
          prices: [{ tierId: 'retail', price: 65000 }],
        },
      ],
      billDiscount: 0,
      labour: [],
      payments: [
        {
          method: 'cash',
          methodName: 'Cash',
          bankAccountId: null,
          bankName: null,
          amount: 570000,
          reference: null,
        },
      ],
      total: 570000,
      cashDue: 570000,
      handoverStatus: 'received',
      handoverAt: '2026-12-16T06:44:00.000Z',
      replacedBy: null,
      note: null,
      ...bill,
    },
    problems: [],
    lookups: {
      defaultTierId: 'retail',
      methods: [
        { code: 'cash', name: 'Cash', requiresReference: false, banks: [] },
        {
          code: 'bank_transfer',
          name: 'Bank transfer',
          requiresReference: false,
          banks: [{ id: MEEZAN, name: 'Meezan 1' }],
        },
      ],
      fitters: [],
    },
    can: { correct: true, giveBackByTransfer: true },
    windowDays: 90,
    today: '2026-12-16',
    money: { locale: 'en-PK', currency: 'PKR', minorUnits: 2 },
    ...over,
  };
  return view;
}

function fakeApi(
  view: SaleCorrectionView,
  answer: { status: number; body: unknown } = { status: 201, body: {} },
) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    sent.push({ method, path, body });
    if (method === 'GET' && path === `/api/sales/bills/${view.bill.number}/correction`)
      return Promise.resolve({ status: 200, body: view });
    if (method === 'POST') return Promise.resolve(answer);
    return Promise.resolve({ status: 404, body: { error: 'not_found' } });
  };
  return { api, sent };
}
const show = (api: Api, number = 'C02-S000412') =>
  render(
    <I18nextProvider i18n={i18n}>
      <CorrectBillScreen api={api} number={number} />
      <Toaster />
    </I18nextProvider>,
  );
const untranslated = () => document.body.textContent?.match(/\bcorrectBill\.[a-zA-Z][\w.-]*/g) ?? [];
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: c.save });
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } });
const bar = () => plain(screen.getByRole('region', { name: c.bar }).textContent);
/** What a line's dot says on keyboard focus (W2-52). */
async function markOf(name: string) {
  const dot = screen.getByRole('button', { name });
  act(() => {
    dot.focus();
  });
  const tip = plain((await screen.findByRole('tooltip')).textContent);
  act(() => {
    dot.blur();
  });
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  return tip;
}

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  notify.clear();
});

describe('the correction page', () => {
  it('has its own address under the bill', () => {
    expect(href.correctBill('C02-S000412')).toBe('#/sales/bills/C02-S000412/correct');
    expect(parseHash('#/sales/bills/C02-S000412/correct')).toEqual({
      screen: 'correctBill',
      number: 'C02-S000412',
    });
    expect(parseHash('#/sales/bills/C02-S000412')).toEqual({ screen: 'bill', number: 'C02-S000412' });
  });

  it('opens as the bill is: its number to be, the lines, the cash at the desk, nothing to save yet', async () => {
    show(fakeApi(viewOf()).api);
    expect(await screen.findByRole('heading', { name: /Correct C02-S000412/ })).toBeTruthy();
    expect(screen.getByText('Becomes C02-S000412-1')).toBeTruthy();
    const lines = screen.getByRole('region', { name: c.lines });
    expect(within(lines).getByText('BRPD001')).toBeTruthy();
    expect(within(lines).getByText('OILF003')).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Quantity of line 2' }).value).toBe('2');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Rate of line 2' }).value).toBe('650');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount of payment 1' }).value).toBe('5700');
    expect(untranslated()).toEqual([]);
  });

  it('W2-52: says no more than it must: no help line, the count at the top of the lines, no Status, no desk panel', async () => {
    show(fakeApi(viewOf()).api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    expect(screen.queryByText(/Starts as the bill is now/)).toBeNull();
    const lines = screen.getByRole('region', { name: c.lines });
    expect(plain(lines.textContent)).toContain('2 lines · 0 changed');
    expect(screen.queryByText(/Prices follow the usual rules/)).toBeNull();
    const payment = screen.getByRole('region', { name: c.payment });
    expect(within(payment).queryByRole('columnheader', { name: 'Status' })).toBeNull();
    expect(plain(payment.textContent)).not.toMatch(/at the desk since|As the old bill was paid|covered/);
    type('Quantity of line 2', '3');
    type('Amount of payment 1', '6300');
    expect(plain(document.body.textContent)).not.toMatch(/Collect at the cash desk|joins the cash desk/);
    // The bar: the totals and what the desk does, without "At the cash desk".
    expect(bar()).toMatch(/Old total\s*Rs\s?5,700\s*New total\s*Rs\s?6,300\s*Collect Rs\s?600/);
    expect(bar()).not.toContain('At the cash desk');
  });

  it('W2-52: a changed line and a new one get a dot that tells what it was; no Was under the boxes', async () => {
    show(fakeApi(viewOf()).api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    expect(screen.queryByRole('button', { name: 'Line 2 changed' })).toBeNull();
    type('Quantity of line 2', '3');
    type('Rate of line 2', '620');
    expect(screen.queryByText('Was 2')).toBeNull();
    expect(screen.queryByText(/^Was Rs/)).toBeNull();
    expect(screen.queryByText(c.changed)).toBeNull();
    const tip = await markOf('Line 2 changed');
    expect(tip).toContain(c.changed);
    expect(tip).toContain('Quantity was 2');
    expect(tip).toMatch(/Rate was Rs\s?650/);
    expect(plain(screen.getByRole('region', { name: c.lines }).textContent)).toContain('2 lines · 1 changed');
  });

  it('W2-52: Labour Charges are rows of the Lines table, numbered after the items, with their own dots', async () => {
    const fitters = [
      { id: 'f1', code: 'F01', name: 'Fitter One' },
      { id: 'f2', code: 'F02', name: 'Fitter Two' },
    ];
    show(
      fakeApi(
        viewOf(
          { lookups: { ...viewOf().lookups, fitters } },
          { labour: [{ fitterId: 'f1', name: 'Fitter One', amount: 100000 }] },
        ),
      ).api,
    );
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    expect(screen.queryByRole('region', { name: 'Labour Charges' })).toBeNull();
    const lines = screen.getByRole('region', { name: c.lines });
    const charge = within(lines).getByRole('combobox', { name: 'Fitter of charge 1' });
    expect(within(charge.closest('tr')!).getAllByRole('cell')[0]?.textContent).toBe('3');
    expect(plain(lines.textContent)).toContain('3 lines · 0 changed');
    expect(screen.queryByText(/comes off their next pay/)).toBeNull();

    type('Amount of charge 1', '1200');
    expect(await markOf('Line 3 changed')).toMatch(/Amount was Rs\s?1,000/);
    await chooseOption('Fitter of charge 1', 'Fitter Two (F02)');
    expect(await markOf('Line 3 changed')).toContain('Fitter was Fitter One (F01)');

    fireEvent.click(within(lines).getByRole('button', { name: c.addLabour }));
    expect(within(lines).getByRole('combobox', { name: 'Fitter of charge 2' })).toBeTruthy();
    expect(await markOf('Line 4 new')).toContain(c.addedNow);
    expect(plain(lines.textContent)).toContain('4 lines · 2 changed');
  });

  it('W2-52: as on goods receipt: Correct the bill stays clickable; pressed with problems it sends nothing, marks each at its box and goes to the first', async () => {
    const { api, sent } = fakeApi(viewOf());
    show(api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    // Nothing under the button, and no problem shown before it is pressed.
    expect(save().disabled).toBe(false);
    expect(screen.queryByText(c.blockers.unchanged)).toBeNull();
    expect(screen.queryByText(c.blockers.reason)).toBeNull();

    fireEvent.click(save());
    expect(sent.some((x) => x.method === 'POST')).toBe(false);
    // The whole bill's problem is a toast; the reason's is under its box, and the cursor goes there.
    expect(await screen.findByText(c.blockers.unchanged)).toBeTruthy();
    expect(screen.getByText(c.blockers.reason)).toBeTruthy();
    const reason = screen.getByRole('combobox', { name: c.reason });
    await waitFor(() => expect(document.activeElement).toBe(reason));
    expect(reason.getAttribute('aria-invalid')).toBe('true');
  });

  it('W2-52: a box’s problem shows once the box is left, not while it is typed in', async () => {
    show(fakeApi(viewOf()).api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    const qty = screen.getByRole('textbox', { name: 'Quantity of line 2' });
    fireEvent.change(qty, { target: { value: '' } });
    expect(screen.queryByText(c.blockers.qty)).toBeNull();
    fireEvent.blur(qty);
    expect(screen.getByText(c.blockers.qty)).toBeTruthy();
    expect(qty.getAttribute('aria-invalid')).toBe('true');
  });

  it('B2: a quantity changed and paid in cash: the desk collects the difference, and the bill is corrected', async () => {
    const view = viewOf();
    const { api, sent } = fakeApi(view, {
      status: 201,
      body: { id: 'bill-2', number: 'C02-S000412-1', version: 1, total: 630000, cashDue: 60000 },
    });
    show(api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    type('Quantity of line 2', '3');
    // While the payments don't add up, the bar names no figure for the desk (it isn't known yet).
    expect(bar()).not.toMatch(/Nothing to settle|Collect|Give back/);
    // Paid as before: pressing says the payments must add up, and sends nothing.
    fireEvent.click(save());
    expect(await screen.findByText(c.blockers.payments_mismatch)).toBeTruthy();
    expect(sent.some((x) => x.method === 'POST')).toBe(false);
    type('Amount of payment 1', '6300');
    expect(bar()).toMatch(/Collect Rs\s?600/);
    await chooseOption(c.reason, c.reasons.wrong_item);
    fireEvent.click(save());
    await waitFor(() => expect(window.location.hash).toBe(href.bill('C02-S000412-1')));
    const post = sent.find((x) => x.method === 'POST');
    expect(post?.path).toBe('/api/sales/bills/bill-1/correct');
    expect(post?.body).toMatchObject({
      customerId: null,
      lines: [
        { itemId: 'brake', qty: 1000, rate: 450000, unitPrice: 450000 },
        { itemId: 'filter', qty: 3000, rate: 65000, unitPrice: 60000 },
      ],
      payments: [{ method: 'cash', bankAccountId: null, amount: 630000, reference: null }],
      answers: [],
      reason: 'wrong_item',
      note: null,
    });
  });

  it('B3: a bank amount removed is asked about; Yes asks how it goes back', async () => {
    const view = viewOf(
      {},
      {
        payments: [
          {
            method: 'cash',
            methodName: 'Cash',
            bankAccountId: null,
            bankName: null,
            amount: 90000,
            reference: null,
          },
          {
            method: 'bank_transfer',
            methodName: 'Bank transfer',
            bankAccountId: MEEZAN,
            bankName: 'Meezan 1',
            amount: 480000,
            reference: '4471',
          },
        ],
        cashDue: 90000,
      },
    );
    show(fakeApi(view).api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    fireEvent.click(screen.getByRole('button', { name: 'Remove payment 2' }));
    type('Amount of payment 1', '5700');
    expect(screen.getByText(/Has Meezan 1 received Rs\s?4,800 for this bill \(ref 4471\)\?/)).toBeTruthy();
    expect(screen.queryByText(c.blockers.answer)).toBeNull();
    // Pressed unanswered: the question says so in its own box, and the cursor goes to it (the reason, above the lines
    // since W2-53, is given first, so the question is the first problem).
    await chooseOption(c.reason, c.reasons.wrong_item);
    fireEvent.click(save());
    const question = screen.getByRole('group', { name: /Has Meezan 1 received/ });
    expect(within(question).getByText(c.blockers.answer)).toBeTruthy();
    await waitFor(() => expect(question.contains(document.activeElement)).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: c.yesArrived }));
    expect(screen.getByText(c.blockers.give_back)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: c.viaCash }));
    expect(screen.queryByText(c.blockers.give_back)).toBeNull();
    expect(bar()).toMatch(/Nothing to settle/);

    fireEvent.click(screen.getByRole('button', { name: c.no }));
    expect(screen.queryByRole('button', { name: c.viaCash })).toBeNull();
    expect(bar()).toMatch(/Collect Rs\s?4,800/);

    // Undo brings the bank row back and the question goes.
    fireEvent.click(screen.getByRole('button', { name: c.undo }));
    expect(screen.queryByText(/Has Meezan 1 received/)).toBeNull();
    expect(untranslated()).toEqual([]);
  });

  it('a transfer without a reference, in and given back: nothing is asked for it, and both boxes say so (W2-78)', async () => {
    const transfer = (bankAccountId: string, bankName: string, amount: number) => ({
      method: 'bank_transfer' as const,
      methodName: 'Bank transfer',
      bankAccountId,
      bankName,
      amount,
      reference: null,
    });
    const view = viewOf({}, { payments: [transfer(MEEZAN, 'Meezan 1', 570000)], cashDue: 0 });
    const { api, sent } = fakeApi(view, {
      status: 201,
      body: { id: 'bill-2', number: 'C02-S000412-1', cashDue: 0 },
    });
    show(api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    expect(screen.getByRole('columnheader', { name: 'Reference (optional)' })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Reference of payment 1' }).value).toBe('');
    type('Quantity of line 2', '1');
    type('Amount of payment 1', '5100');
    await chooseOption(c.reason, c.reasons.wrong_item);
    const question = screen.getByRole('group', { name: /Has Meezan 1 received Rs\s?600 for this bill\?/ });
    fireEvent.click(within(question).getByRole('button', { name: c.yesArrived }));
    fireEvent.click(screen.getByRole('button', { name: 'By transfer from Meezan 1' }));
    expect(screen.getByRole('textbox', { name: 'Reference you sent (optional)' })).toBeTruthy();
    expect(screen.queryAllByRole('alert')).toEqual([]);
    fireEvent.click(save());
    await waitFor(() => expect(sent.some((x) => x.method === 'POST')).toBe(true));
    expect(sent.find((x) => x.method === 'POST')!.body).toMatchObject({
      payments: [{ method: 'bank_transfer', bankAccountId: MEEZAN, amount: 510000, reference: null }],
      answers: [
        {
          method: 'bank_transfer',
          bankAccountId: MEEZAN,
          received: true,
          giveBack: { via: 'transfer', reference: '' },
        },
      ],
    });
    expect(untranslated()).toEqual([]);
  });

  it('a bill that can’t be corrected says why and shows no form', async () => {
    show(fakeApi(viewOf({ problems: ['has_return', 'too_old'] })).api);
    expect(await screen.findByText(c.cannot)).toBeTruthy();
    expect(screen.getByText(c.problems.has_return)).toBeTruthy();
    expect(screen.getByText('It is more than 90 days old.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: c.save })).toBeNull();
  });

  it('a refusal from the server is shown in words', async () => {
    const { api } = fakeApi(viewOf(), { status: 409, body: { error: 'replaced' } });
    show(api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    type('Quantity of line 2', '1');
    type('Amount of payment 1', '5100');
    await chooseOption(c.reason, c.reasons.wrong_item);
    fireEvent.click(save());
    expect(await screen.findByText(c.refusals.replaced)).toBeTruthy();
    expect(window.location.hash).toBe('');
  });
});

// W2-53 (D-163, mockup R3 A2, owner 2026-12-19): one sheet, no cards; the bill as sold in one line under the heading;
// a Disc column and the bill discount; Add a line is a button; the add buttons are goods receipt's small ones.
describe('the correction page as one sheet (W2-53)', () => {
  it('has no cards: the fields in one row first, then the lines and the payment; no Customer or Why heading', async () => {
    show(fakeApi(viewOf()).api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    expect(screen.queryByRole('heading', { name: c.customer })).toBeNull();
    expect(screen.queryByRole('heading', { name: c.why })).toBeNull();
    const sheet = screen.getByRole('region', { name: c.sheet });
    const customer = within(sheet).getByRole('button', { name: c.customer });
    const reason = within(sheet).getByRole('combobox', { name: c.reason });
    const lines = within(sheet).getByRole('region', { name: c.lines });
    within(sheet).getByRole('region', { name: c.payment });
    expect(customer.compareDocumentPosition(lines) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(reason.compareDocumentPosition(lines) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(untranslated()).toEqual([]);
  });

  it('says how the bill was sold in one line under the heading, and no old total at the top', async () => {
    show(fakeApi(viewOf()).api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    const facts = plain(screen.getByRole('list', { name: c.asSold }).textContent);
    expect(facts).toMatch(/16-Dec-2026, 5:12\spm/);
    expect(facts).toContain('Counter C02');
    expect(facts).toContain('Retail price');
    expect(facts).toContain('Asif Khan');
    // The old total is only in the bar.
    expect(screen.getAllByText(c.oldTotal)).toHaveLength(1);
    expect(within(screen.getByRole('region', { name: c.bar })).getByText(c.oldTotal)).toBeTruthy();
  });

  it('Add a line is a small button that adds an empty line with the cursor in its item; an empty line isn’t counted', async () => {
    show(fakeApi(viewOf()).api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    const lines = screen.getByRole('region', { name: c.lines });
    const add = within(lines).getByRole('button', { name: c.addLine });
    expect(add.className).toContain('h-8');
    expect(
      within(screen.getByRole('region', { name: c.payment })).getByRole('button', { name: c.addPayment })
        .className,
    ).toContain('h-8');
    fireEvent.click(add);
    const item = await within(lines).findByRole('button', { name: 'Item of line 3' });
    await waitFor(() => expect(document.activeElement).toBe(item));
    expect(plain(item.textContent)).toContain(c.itemPick);
    expect(plain(lines.textContent)).toContain('2 lines · 0 changed');
  });

  it('a Disc typed on a line leaves its rate; the dot says what the discount was (W2-79)', async () => {
    show(fakeApi(viewOf()).api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    expect(screen.getByRole('columnheader', { name: c.col.disc })).toBeTruthy();
    // Two filters at Rs 600 from before the update, listed at Rs 650: Rs 100 off; the brake pads at list have none.
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Discount of line 2' }).value).toBe('100');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Discount of line 1' }).value).toBe('');
    type('Discount of line 2', '200');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Rate of line 2' }).value).toBe('650');
    expect(bar()).toMatch(/New total\s*Rs\s?5,600/);
    expect(await markOf('Line 2 changed')).toMatch(/Discount was Rs\s?100/);
    // And a rate typed leaves the discount.
    type('Rate of line 2', '600');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Discount of line 2' }).value).toBe('200');
    expect(bar()).toMatch(/New total\s*Rs\s?5,500/);
  });

  it('the bill discount is a box in the totals: it changes the new total; more than the lines shows under it', async () => {
    const { api, sent } = fakeApi(viewOf());
    show(api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    const totals = plain(screen.getByRole('group', { name: c.totals }).textContent);
    expect(totals).toMatch(/Items\s*Rs\s?5,700/);
    type(c.billDiscount, '50');
    expect(bar()).toMatch(/New total\s*Rs\s?5,650/);
    type('Amount of payment 1', '5650');
    expect(plain(screen.getByRole('group', { name: c.totals }).textContent)).toContain(c.matched);
    type(c.billDiscount, '9000');
    fireEvent.click(save());
    expect(await screen.findByText(c.blockers.bill_discount_over)).toBeTruthy();
    expect(sent.some((x) => x.method === 'POST')).toBe(false);
  });
});

// Two texts, two names (W2-75, D-184): Details says what was wrong; Note is the bill's own and prints on it.
describe('the note on the bill', () => {
  it('is its own box under the lines, called Note, with what it is for; the correction’s is Details', async () => {
    show(fakeApi(viewOf({}, { note: 'Call before coming' })).api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Details (optional)' }).value).toBe('');
    const note = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' });
    expect(note.value).toBe('Call before coming');
    expect(note.maxLength).toBe(200);
    expect(note.getAttribute('dir')).toBe('auto');
    expect(document.getElementById(note.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Printed on the bill',
    );
    expect(screen.queryByRole('button', { name: c.addNote })).toBeNull();
    // Under the lines, over the payment.
    const lines = screen.getByRole('region', { name: c.lines });
    const payment = screen.getByRole('region', { name: c.payment });
    expect(lines.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.compareDocumentPosition(payment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(untranslated()).toEqual([]);
  });

  it('a bill without one has a button for it; only the note changed is a correction, and both texts are sent', async () => {
    const { api, sent } = fakeApi(viewOf(), {
      status: 201,
      body: { id: 'bill-2', number: 'C02-S000412-1', version: 1, total: 570000, cashDue: 0 },
    });
    show(api);
    await screen.findByRole('heading', { name: /Correct C02-S000412/ });
    expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: c.addNote }));
    const note = await screen.findByRole('textbox', { name: 'Note' });
    await waitFor(() => expect(document.activeElement).toBe(note));
    expect(screen.queryByRole('button', { name: c.addNote })).toBeNull();
    fireEvent.change(note, { target: { value: 'Deliver to House 14-B' } });
    await chooseOption(c.reason, c.reasons.other);
    fireEvent.click(save());
    expect(await screen.findByText(c.blockers.note)).toBeTruthy();
    expect(c.blockers.note).not.toMatch(/note/i);
    type('Details', 'The address was missing');
    fireEvent.click(save());
    await waitFor(() => expect(window.location.hash).toBe(href.bill('C02-S000412-1')));
    expect(sent.find((x) => x.method === 'POST')?.body).toMatchObject({
      billNote: 'Deliver to House 14-B',
      reason: 'other',
      note: 'The address was missing',
    });
  });
});
