import type { ReturnCorrectionView } from '@erp/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { href } from '../router';
import { notify, Toaster } from '../ui';
import { chooseOption } from '../ui/testing/choose';
import { CorrectBillScreen } from './CorrectBillScreen';

// Correct a return (W2-54 part B, D-164): the same address and sheet as a bill's. It opens as the return is, one row
// per line of the bill with what was sold and returned before; the refund is worked out, never typed; a refund by a
// bank lowered asks whether it was sent; Cancel this return turns everything around; nothing changes until Correct
// the return.

const c = en.correctBill;
const r = en.correctReturn;
const MEEZAN = 'bank-meezan';
const plain = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');

function viewOf(
  over: Partial<ReturnCorrectionView['document']> = {},
  top: Partial<ReturnCorrectionView> = {},
) {
  const view: ReturnCorrectionView = {
    kind: 'return',
    document: {
      id: 'ret-1',
      number: 'C05-S000031',
      nextNumber: 'C05-S000031-1',
      kind: 'return',
      madeOn: '2026-12-18',
      businessDate: '2026-12-18',
      version: 0,
      customer: null,
      tierId: 'retail',
      counter: 'C05',
      salesman: 'Asif Khan',
      original: { id: 'bill-1', number: 'C04-S000021', soldOn: '2026-12-16' },
      returned: [
        {
          originalLineNo: 1,
          itemId: 'oil',
          code: 'OIL001',
          name: 'ENGINE OIL 4L',
          allowsFraction: false,
          qty: 2000,
          unitPrice: 120000,
          refund: 240000,
          condition: 'resellable',
          reason: 'wrong_part',
          note: null,
        },
      ],
      originalLines: [
        {
          lineNo: 1,
          itemId: 'oil',
          code: 'OIL001',
          name: 'ENGINE OIL 4L',
          qty: 3000,
          unitPrice: 120000,
          lineTotal: 360000,
          allowsFraction: false,
          returnedBefore: { qty: 0, refund: 0 },
        },
        {
          lineNo: 2,
          itemId: 'pads',
          code: 'PAD001',
          name: 'BRAKE PADS',
          qty: 1000,
          unitPrice: 450000,
          lineTotal: 450000,
          allowsFraction: false,
          returnedBefore: { qty: 0, refund: 0 },
        },
      ],
      labour: [],
      lines: [],
      charged: [],
      billDiscount: 0,
      payments: [
        {
          method: 'cash',
          methodName: 'Cash',
          bankAccountId: null,
          bankName: null,
          amount: -240000,
          reference: null,
        },
      ],
      total: -240000,
      cashDue: -240000,
      handoverStatus: 'paid_out',
      replacedBy: null,
      note: null,
      ...over,
    },
    problems: [],
    lookups: {
      defaultTierId: 'retail',
      methods: [
        { code: 'cash', name: 'Cash', requiresReference: false, banks: [] },
        { code: 'raast', name: 'Raast', requiresReference: false, banks: [{ id: MEEZAN, name: 'Meezan 1' }] },
      ],
      fitters: [],
    },
    can: { correct: true, giveBackByTransfer: true },
    windowDays: 30,
    today: '2026-12-21',
    money: { locale: 'en-PK', currency: 'PKR', minorUnits: 2 },
    ...top,
  };
  return view;
}

function fakeApi(
  view: ReturnCorrectionView,
  answer: { status: number; body: unknown } = { status: 201, body: {} },
) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    sent.push({ method, path, body });
    if (method === 'GET' && path === `/api/sales/bills/${view.document.number}/correction`)
      return Promise.resolve({ status: 200, body: view });
    if (method === 'POST') return Promise.resolve(answer);
    return Promise.resolve({ status: 404, body: { error: 'not_found' } });
  };
  return { api, sent };
}
const show = (api: Api, number = 'C05-S000031') =>
  render(
    <I18nextProvider i18n={i18n}>
      <CorrectBillScreen api={api} number={number} />
      <Toaster />
    </I18nextProvider>,
  );
const untranslated = () =>
  document.body.textContent?.match(/\b(correctBill|correctReturn)\.[a-zA-Z][\w.-]*/g) ?? [];
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } });
const bar = () => plain(screen.getByRole('region', { name: c.bar }).textContent);
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: r.save });

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  notify.clear();
});

describe('correcting a return', () => {
  it("opens as the return is: the bill's lines with Sold, Returned before and Returned, the refund worked out", async () => {
    show(fakeApi(viewOf()).api);
    expect(await screen.findByRole('heading', { name: /Correct C05-S000031/ })).toBeTruthy();
    expect(screen.getByText('Becomes C05-S000031-1')).toBeTruthy();
    const facts = screen.getByRole('list', { name: r.asReturned });
    expect(within(facts).getByRole('link', { name: 'C04-S000021' }).getAttribute('href')).toBe(
      href.bill('C04-S000021'),
    );
    const table = screen.getByRole('table', { name: r.returned });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(plain(rows[0]!.textContent)).toMatch(/OIL001.*ENGINE OIL 4L.*3.*0.*Rs\s?2,400/);
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Returned of line 1' }).value).toBe('2');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Returned of line 2' }).value).toBe('0');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount of payment 1' }).value).toBe('2400');
    expect(screen.getByRole('region', { name: r.refund })).toBeTruthy();
    expect(untranslated()).toEqual([]);
  });

  it('one can back instead of two: the refund and the bar follow; Correct the return sends the new version', async () => {
    const { api, sent } = fakeApi(viewOf(), {
      status: 201,
      body: { id: 'ret-2', number: 'C05-S000031-1', cashDue: 120000 },
    });
    show(api);
    await screen.findByRole('heading', { name: /Correct C05-S000031/ });
    type('Returned of line 1', '1');
    const table = screen.getByRole('table', { name: r.returned });
    expect(plain(within(table).getAllByRole('row')[1]!.textContent)).toMatch(/Rs\s?1,200/);
    type('Amount of payment 1', '1200');
    await chooseOption(c.reason, en.correctBill.reasons.wrong_item);
    expect(bar()).toMatch(/Old refund\s*Rs\s?2,400\s*New refund\s*Rs\s?1,200\s*Collect Rs\s?1,200/);
    fireEvent.click(save());
    await waitFor(() => expect(window.location.hash).toBe(href.bill('C05-S000031-1')));
    const post = sent.find((x) => x.method === 'POST')!;
    expect(post.path).toBe('/api/sales/bills/ret-1/correct');
    expect(post.body).toMatchObject({
      returned: [{ originalLineNo: 1, qty: 1000, condition: 'resellable' }],
      payments: [{ method: 'cash', amount: -120000 }],
      reason: 'wrong_item',
    });
  });

  it('the condition can change, and Wrong condition is one of the reasons', async () => {
    const { api, sent } = fakeApi(viewOf(), {
      status: 201,
      body: { id: 'x', number: 'C05-S000031-1', cashDue: 0 },
    });
    show(api);
    await screen.findByRole('heading', { name: /Correct C05-S000031/ });
    await chooseOption('Condition of line 1', en.billDetails.conditions.defective);
    await chooseOption(c.reason, r.reasons.wrong_condition);
    expect(bar()).toContain(r.nothing);
    fireEvent.click(save());
    await waitFor(() => expect(sent.some((x) => x.method === 'POST')).toBe(true));
    expect(sent.find((x) => x.method === 'POST')!.body).toMatchObject({
      returned: [{ originalLineNo: 1, condition: 'defective' }],
      reason: 'wrong_condition',
    });
  });

  it('more back than is left of the line shows at its box, and nothing is sent', async () => {
    const { api, sent } = fakeApi(viewOf());
    show(api);
    await screen.findByRole('heading', { name: /Correct C05-S000031/ });
    type('Returned of line 1', '4');
    fireEvent.click(save());
    expect(await screen.findByText(r.blockers.over)).toBeTruthy();
    expect(sent.some((x) => x.method === 'POST')).toBe(false);
  });

  it('Cancel this return: nothing back, no refund, the desk collects it all back', async () => {
    show(fakeApi(viewOf()).api);
    await screen.findByRole('heading', { name: /Correct C05-S000031/ });
    fireEvent.click(screen.getByRole('button', { name: r.cancelReturn }));
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Returned of line 1' }).value).toBe('0');
    expect(bar()).toMatch(/New refund\s*Rs\s?0\s*Collect Rs\s?2,400/);
  });

  it('a Raast refund lowered asks whether the bank sent it, and how the extra comes back', async () => {
    show(
      fakeApi(
        viewOf({
          customer: { id: 'cust-1', code: 'C0001', name: 'Bilal Motors' },
          payments: [
            {
              method: 'raast',
              methodName: 'Raast',
              bankAccountId: MEEZAN,
              bankName: 'Meezan 1',
              amount: -240000,
              reference: 'RAAST-8',
            },
          ],
          cashDue: 0,
          handoverStatus: 'not_applicable',
        }),
      ).api,
    );
    await screen.findByRole('heading', { name: /Correct C05-S000031/ });
    type('Returned of line 1', '1');
    type('Amount of payment 1', '1200');
    const question = screen.getByRole('group', { name: /Has Meezan 1 sent Rs\s?1,200 to the customer\?/ });
    fireEvent.click(within(question).getByRole('button', { name: r.yesSent }));
    const back = screen.getByRole('group', { name: /Rs\s?1,200 to collect back/ });
    expect(within(back).getByRole('button', { name: r.viaDesk })).toBeTruthy();
    fireEvent.click(within(back).getByRole('button', { name: r.viaAccount }));
    await chooseOption(c.reason, en.correctBill.reasons.wrong_item);
    expect(bar()).toContain(r.nothing);
  });

  it('a Raast refund without a reference: its box says it is optional, and the return is corrected (W2-78)', async () => {
    const { api, sent } = fakeApi(
      viewOf({
        payments: [
          {
            method: 'raast',
            methodName: 'Raast',
            bankAccountId: MEEZAN,
            bankName: 'Meezan 1',
            amount: -240000,
            reference: null,
          },
        ],
        cashDue: 0,
        handoverStatus: 'not_applicable',
      }),
      { status: 201, body: { id: 'ret-2', number: 'C05-S000031-1', cashDue: 0 } },
    );
    show(api);
    await screen.findByRole('heading', { name: /Correct C05-S000031/ });
    expect(screen.getByRole('columnheader', { name: 'Reference (optional)' })).toBeTruthy();
    type('Returned of line 1', '1');
    type('Amount of payment 1', '1200');
    const question = screen.getByRole('group', { name: /Has Meezan 1 sent Rs\s?1,200 to the customer\?/ });
    fireEvent.click(within(question).getByRole('button', { name: en.correctReturn.notSent }));
    await chooseOption(c.reason, en.correctBill.reasons.wrong_item);
    fireEvent.click(save());
    await waitFor(() => expect(sent.some((x) => x.method === 'POST')).toBe(true));
    expect(sent.find((x) => x.method === 'POST')!.body).toMatchObject({
      payments: [{ method: 'raast', bankAccountId: MEEZAN, amount: -120000, reference: null }],
      answers: [{ method: 'raast', bankAccountId: MEEZAN, received: false, giveBack: null }],
    });
  });

  it("an exchange's sold lines are corrected as a bill's", async () => {
    show(
      fakeApi(
        viewOf({
          kind: 'exchange',
          lines: [
            {
              itemId: 'oil',
              code: 'OIL001',
              name: 'ENGINE OIL 4L',
              qty: 1000,
              unitPrice: 120000,
              listPrice: 120000,
              allowsFraction: false,
              prices: [{ tierId: 'retail', price: 120000 }],
            },
          ],
          payments: [{ ...viewOf().document.payments[0]!, amount: -120000 }],
          total: -120000,
          cashDue: -120000,
        }),
      ).api,
    );
    await screen.findByRole('heading', { name: /Correct C05-S000031/ });
    const sold = screen.getByRole('region', { name: r.sold });
    expect(within(sold).getByText('OIL001')).toBeTruthy();
    type('Quantity of line 1', '2');
    type('Amount of payment 1', '0');
    expect(bar()).toMatch(/New refund\s*Rs\s?0/);
  });

  it("a return that can't be corrected says why, in a return's words, and shows no form", async () => {
    show(fakeApi(viewOf({}, { problems: ['cash_waiting'] })).api);
    expect(await screen.findByText(r.problems.cash_waiting)).toBeTruthy();
    expect(screen.queryByRole('button', { name: r.save })).toBeNull();
  });
});

describe('the return’s own note (W2-75, D-184)', () => {
  it('has the same two names: Details for the correction, Note for what prints', async () => {
    const { api, sent } = fakeApi(viewOf({ note: 'Pads did not fit' }), {
      status: 201,
      body: { id: 'ret-2', number: 'C05-S000031-1', cashDue: 0 },
    });
    show(api);
    await screen.findByRole('heading', { name: /Correct C05-S000031/ });
    expect(screen.getByRole('textbox', { name: 'Details (optional)' })).toBeTruthy();
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' }).value).toBe('Pads did not fit');
    type('Note', 'Pads did not fit the 2016 model');
    await chooseOption(c.reason, en.correctBill.reasons.other);
    type('Details', 'The model was missing');
    fireEvent.click(save());
    await waitFor(() => expect(window.location.hash).toBe(href.bill('C05-S000031-1')));
    expect(sent.find((x) => x.method === 'POST')!.body).toMatchObject({
      billNote: 'Pads did not fit the 2016 model',
      note: 'The model was missing',
    });
    expect(untranslated()).toEqual([]);
  });

  it('one without a note has the button for it', async () => {
    show(fakeApi(viewOf()).api);
    await screen.findByRole('heading', { name: /Correct C05-S000031/ });
    fireEvent.click(screen.getByRole('button', { name: c.addNote }));
    expect(await screen.findByRole('textbox', { name: 'Note' })).toBeTruthy();
  });
});
