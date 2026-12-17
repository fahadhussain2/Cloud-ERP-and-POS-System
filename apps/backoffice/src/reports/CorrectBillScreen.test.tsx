import type { SaleCorrectionView } from '@erp/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
      businessDate: '2026-12-16',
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
          requiresReference: true,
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
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Rate of line 2' }).value).toBe('600');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount of payment 1' }).value).toBe('5700');
    expect(plain(screen.getByRole('region', { name: c.payment }).textContent)).toMatch(/at the desk since/);
    expect(save().disabled).toBe(true);
    expect(screen.getByText(c.blockers.unchanged)).toBeTruthy();
    expect(untranslated()).toEqual([]);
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
    expect(screen.getByText('Was 2')).toBeTruthy();
    expect(screen.getByText(c.blockers.payments_mismatch)).toBeTruthy();
    type('Amount of payment 1', '6300');
    expect(plain(screen.getByRole('region', { name: c.bar }).textContent)).toMatch(/Collect Rs\s?600/);
    expect(screen.getByText(c.blockers.reason)).toBeTruthy();
    await chooseOption(c.reason, c.reasons.wrong_item);
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(window.location.hash).toBe(href.bill('C02-S000412-1')));
    const post = sent.find((x) => x.method === 'POST');
    expect(post?.path).toBe('/api/sales/bills/bill-1/correct');
    expect(post?.body).toMatchObject({
      customerId: null,
      lines: [
        { itemId: 'brake', qty: 1000, unitPrice: 450000 },
        { itemId: 'filter', qty: 3000, unitPrice: 60000 },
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
    expect(screen.getByText(c.blockers.answer)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: c.yesArrived }));
    expect(screen.getByText(c.blockers.give_back)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: c.viaCash }));
    expect(screen.getByText(c.nothingNote)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: c.no }));
    expect(screen.queryByRole('button', { name: c.viaCash })).toBeNull();
    expect(plain(screen.getByRole('region', { name: c.bar }).textContent)).toMatch(/Collect Rs\s?4,800/);

    // Undo brings the bank row back and the question goes.
    fireEvent.click(screen.getByRole('button', { name: c.undo }));
    expect(screen.queryByText(/Has Meezan 1 received/)).toBeNull();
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
