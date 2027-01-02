import type { SaleCorrectionView } from '@erp/contracts';
import { describe, expect, it } from 'vitest';

import {
  blankLine,
  discountText,
  draftOf,
  lineDiscount,
  lineOf,
  withDiscount,
  work,
  withCustomer,
  type Draft,
  type DraftLine,
} from './correction';

// The correction page's working (W2-50 part B): the owner's cases from the mockups, B2 to B4, B8.

const RETAIL = 'tier-retail';
const TRADE = 'tier-trade';
const MEEZAN = 'bank-meezan';

function viewOf(over: Partial<SaleCorrectionView['bill']> = {}): SaleCorrectionView {
  return {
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
      tierId: RETAIL,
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
          prices: [
            { tierId: RETAIL, price: 450000 },
            { tierId: TRADE, price: 410000 },
          ],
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
          prices: [
            { tierId: RETAIL, price: 65000 },
            { tierId: TRADE, price: 62000 },
          ],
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
      ...over,
    },
    problems: [],
    lookups: {
      defaultTierId: RETAIL,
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
  };
}

const owner = { giveBackByTransfer: true };
const ready = (d: Draft): Draft => ({ ...d, reason: 'wrong_item' });

describe('the correction page’s working', () => {
  it('opens as the bill is: unchanged, nothing to save', () => {
    const v = viewOf();
    const w = work(v, ready(draftOf(v)), owner);
    expect(w.total).toBe(570000);
    expect(w.blocker).toBe('unchanged');
    expect(w.request).toBeNull();
  });

  it('B2: a line changed and paid again in cash: the desk collects the difference', () => {
    const v = viewOf();
    const d = ready(draftOf(v));
    d.lines[1] = { ...d.lines[1]!, qty: '3' };
    d.payments[0] = { ...d.payments[0]!, amount: '6300' };
    const w = work(v, d, owner);
    expect(w.total).toBe(630000);
    expect(w.asked).toEqual([]);
    expect(w.cashDue).toBe(60000);
    expect(w.blocker).toBeNull();
    expect(w.request).toMatchObject({
      lines: [
        { itemId: 'brake', qty: 1000, rate: 450000, unitPrice: 450000 },
        { itemId: 'filter', qty: 3000, rate: 65000, unitPrice: 60000 },
      ],
      payments: [{ method: 'cash', amount: 630000, bankAccountId: null, reference: null }],
      answers: [],
      reason: 'wrong_item',
    });
  });

  it('a payment that doesn’t cover the new total stops it', () => {
    const v = viewOf();
    const d = ready(draftOf(v));
    d.lines[1] = { ...d.lines[1]!, qty: '3' };
    expect(work(v, d, owner).blocker).toBe('payments_mismatch');
  });

  it('B3: a bank part removed asks whether the bank received it; yes opens the give-back', () => {
    const v = viewOf({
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
    });
    const d = { ...ready(draftOf(v)), reason: 'wrong_payment' as const };
    d.payments[0] = { ...d.payments[0]!, amount: '5700' };
    d.payments[1] = { ...d.payments[1]!, removed: true };
    let w = work(v, d, owner);
    expect(w.asked).toEqual([{ method: 'bank_transfer', bankAccountId: MEEZAN, amount: 480000 }]);
    expect(w.blocker).toBe('answer');
    expect(w.cashDue).toBeNull();

    // No: it drops out, and the desk collects it in cash.
    d.answers[`bank_transfer ${MEEZAN}`] = { received: false, via: null, reference: '' };
    w = work(v, d, owner);
    expect(w.cashDue).toBe(480000);
    expect(w.request?.answers).toEqual([
      { method: 'bank_transfer', bankAccountId: MEEZAN, received: false, giveBack: null },
    ]);

    // Yes, given back in cash at the desk: the shop keeps the bank's and the cash, then hands it back.
    d.answers[`bank_transfer ${MEEZAN}`] = { received: true, via: null, reference: '' };
    expect(work(v, d, owner).blocker).toBe('give_back');
    d.answers[`bank_transfer ${MEEZAN}`] = { received: true, via: 'cash', reference: '' };
    expect(work(v, d, owner).cashDue).toBe(0);

    // By transfer: the owner only, with the reference sent or without one (W2-78, D-187).
    d.answers[`bank_transfer ${MEEZAN}`] = { received: true, via: 'transfer', reference: ' ' };
    w = work(v, d, owner);
    expect([w.blocker, w.cashDue]).toEqual([null, 480000]);
    expect(w.request?.answers[0]?.giveBack).toEqual({ via: 'transfer', reference: '' });
    expect(work(v, d, { giveBackByTransfer: false }).blocker).toBe('transfer_owner');
    d.answers[`bank_transfer ${MEEZAN}`] = { received: true, via: 'transfer', reference: 'TR-9' };
    w = work(v, d, owner);
    expect(w.cashDue).toBe(480000);
    expect(w.request?.answers[0]?.giveBack).toEqual({ via: 'transfer', reference: 'TR-9' });
  });

  // Paid by bank transfer, corrected to another method, and Meezan 1 had received the transfer after all: it was given
  // back in cash at the desk. Opening that bill again must not offer the transfer as a second payment.
  describe('a second correction, after a transfer was given back in cash', () => {
    const paid = (method: 'cash' | 'jazzcash' | 'bank_transfer', amount: number, reference?: string) => ({
      method,
      methodName: method,
      bankAccountId: method === 'bank_transfer' ? MEEZAN : null,
      bankName: method === 'bank_transfer' ? 'Meezan 1' : null,
      amount,
      reference: reference ?? null,
    });
    const again = (payments: SaleCorrectionView['bill']['payments'], cashDue: number) => {
      const v = viewOf({ version: 1, payments, cashDue, handoverStatus: 'paid_out' });
      v.lookups.methods.push({ code: 'jazzcash', name: 'JazzCash', requiresReference: false, banks: [] });
      return v;
    };
    const jazz = () =>
      again(
        [paid('jazzcash', 570000, 'JZ-1'), paid('bank_transfer', 570000), paid('cash', -570000)],
        -570000,
      );
    const shown = (d: Draft) => d.payments.map((p) => [p.method, p.amount, p.reference]);

    it('opens with JazzCash alone, and a change of the note is saved with nothing asked', () => {
      const v = jazz();
      const d = { ...ready(draftOf(v)), reason: 'wrong_payment' as const };
      expect(shown(d)).toEqual([['jazzcash', '5700', 'JZ-1']]);
      expect(work(v, d, owner).blocker).toBe('unchanged');
      const w = work(v, { ...d, billNote: 'Call before coming' }, owner);
      expect(w.blocker).toBeNull();
      expect(w.asked).toEqual([]);
      expect(w.cashDue).toBe(0);
      expect(w.request?.payments).toEqual([
        { method: 'jazzcash', bankAccountId: null, amount: 570000, reference: 'JZ-1' },
      ]);
      expect(w.request?.answers).toEqual([]);
    });

    it('corrected to cash: opens with the cash, not the transfer', () => {
      const v = again([paid('cash', 570000), paid('bank_transfer', 570000), paid('cash', -570000)], 0);
      expect(shown(draftOf(v))).toEqual([['cash', '5700', '']]);
    });

    it('part of a transfer given back: opens with what is left of it', () => {
      const v = again(
        [
          paid('bank_transfer', 400000, 'TR-1'),
          paid('cash', 170000),
          paid('bank_transfer', 170000),
          paid('cash', -170000),
        ],
        0,
      );
      expect(shown(draftOf(v))).toEqual([
        ['bank_transfer', '4000', 'TR-1'],
        ['cash', '1700', ''],
      ]);
    });

    it('back to the bank transfer: JazzCash is asked about, and No collects the cash given back', () => {
      const v = jazz();
      const d = { ...ready(draftOf(v)), reason: 'wrong_payment' as const };
      d.payments[0] = {
        ...d.payments[0]!,
        method: 'bank_transfer',
        bankAccountId: MEEZAN,
        reference: 'TR-1',
      };
      expect(work(v, d, owner).asked).toEqual([{ method: 'jazzcash', bankAccountId: null, amount: 570000 }]);
      d.answers['jazzcash -'] = { received: false, via: null, reference: '' };
      expect(work(v, d, owner).cashDue).toBe(570000);
    });
  });

  it('B8: a new customer moves list-price lines to his tier and keeps a bargained price', () => {
    const v = viewOf();
    const d = withCustomer(v, ready(draftOf(v)), {
      id: 'khan',
      code: 'C0042',
      name: 'Khan Motors',
      tierId: TRADE,
    });
    expect(d.lines.map((l) => [l.price, l.bargained])).toEqual([
      ['4100', false],
      // Rs 50 a piece off Rs 650: the price it came off stays too.
      ['650', true],
    ]);
    d.payments[0] = { ...d.payments[0]!, amount: '5300' };
    const w = work(v, { ...d, reason: 'wrong_customer' }, owner);
    expect(w.total).toBe(530000);
    expect(w.cashDue).toBe(-40000);
    expect(w.request?.customerId).toBe('khan');
  });

  it('an added line takes the tier’s price; a broken quantity is shown at its field', () => {
    const v = viewOf();
    const d = ready(draftOf(v));
    d.lines.push(
      lineOf(v, d, {
        id: 'plug',
        code: 'SPRK010',
        name: 'SPARK PLUG',
        allowsFraction: false,
        prices: [{ tierId: RETAIL, price: 10000 }],
      }),
    );
    expect(d.lines[2]).toMatchObject({ qty: '1', price: '100', was: null });
    d.lines[2] = { ...d.lines[2]!, qty: '1.5' };
    const w = work(v, d, owner);
    expect(w.fields[`${d.lines[2].key}:qty`]).toBe('qty_whole');
    expect(w.blocker).toBe('qty_whole');
  });

  it('W2-52: sorts its problems: the reason at its box, the whole bill’s apart', () => {
    const v = viewOf();
    const d = draftOf(v);
    let w = work(v, d, owner);
    expect(w.why).toBe('reason');
    expect(w.whole).toBe('unchanged');
    d.lines[1] = { ...d.lines[1]!, qty: '3' };
    w = work(v, d, owner);
    expect(w.whole).toBe('payments_mismatch');
    expect(work(v, { ...d, lines: [], labour: [] }, owner).whole).toBe('empty');
    expect(work(v, { ...d, reason: 'other' }, owner).why).toBe('note');
    d.payments[0] = { ...d.payments[0]!, amount: '6300' };
    w = work(v, ready(d), owner);
    expect([w.why, w.whole, w.request === null]).toEqual([null, null, false]);
  });

  it('W2-52: each bank question’s problem is kept by its payment', () => {
    const v = viewOf({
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
    });
    const key = `bank_transfer ${MEEZAN}`;
    const d = { ...ready(draftOf(v)), reason: 'wrong_payment' as const };
    d.payments[0] = { ...d.payments[0]!, amount: '5700' };
    d.payments[1] = { ...d.payments[1]!, removed: true };
    expect(work(v, d, owner).asks).toEqual({ [key]: 'answer' });
    d.answers[key] = { received: true, via: null, reference: '' };
    expect(work(v, d, owner).asks).toEqual({ [key]: 'give_back' });
    d.answers[key] = { received: true, via: 'transfer', reference: '' };
    expect(work(v, d, owner).asks).toEqual({});
    // Only the owner gives back by transfer: a problem of the whole bill, with no box of its own.
    const w = work(v, d, { giveBackByTransfer: false });
    expect([w.asks, w.whole]).toEqual([{}, 'transfer_owner']);
    d.answers[key] = { received: false, via: null, reference: '' };
    expect(work(v, d, owner).asks).toEqual({});
  });

  it('a payment asks for its reference only where its method does (W2-78, D-187)', () => {
    const v = viewOf();
    const d = { ...ready(draftOf(v)), reason: 'wrong_payment' as const };
    d.payments[0] = { ...d.payments[0]!, method: 'bank_transfer', bankAccountId: MEEZAN, reference: ' ' };
    const w = work(v, d, owner);
    expect(w.blocker).toBeNull();
    expect(w.request?.payments).toEqual([
      { method: 'bank_transfer', bankAccountId: MEEZAN, amount: 570000, reference: null },
    ]);
    v.lookups.methods[1]!.requiresReference = true;
    expect(work(v, d, owner).blocker).toBe('reference');
  });

  it('Other needs a note', () => {
    const v = viewOf();
    const d = { ...draftOf(v), reason: 'other' as const };
    d.lines[1] = { ...d.lines[1]!, qty: '1' };
    d.payments[0] = { ...d.payments[0]!, amount: '5100' };
    expect(work(v, d, owner).blocker).toBe('note');
    expect(work(v, { ...d, note: 'Customer asked' }, owner).blocker).toBeNull();
  });
});

// W2-53 (D-163, mockup R3 A2): a line's discount; the bill discount; an empty line added with Add a line. W2-79 (D-188):
// the rate and the discount stand apart: a discount comes off the rate in the box, and a lower rate is no discount.
describe('discounts and an empty line (W2-53, W2-79)', () => {
  const units = 2;
  const boxes = (l: DraftLine) => [l.price, discountText(l, units)];

  it('opens as the bill prints: a discount under its rate, a lower price alone, a higher one', () => {
    const v = viewOf();
    // Two oil filters at Rs 600, listed at Rs 650, from before the update: Rs 100 off.
    expect(draftOf(v).lines.map(boxes)).toEqual([
      ['4500', ''],
      ['650', '100'],
    ]);
    const filter = (over: Partial<SaleCorrectionView['bill']['lines'][number]>) => {
      const view = viewOf();
      view.bill.lines[1] = { ...view.bill.lines[1]!, ...over };
      return boxes(draftOf(view).lines[1]!);
    };
    expect(filter({ rate: 60000 })).toEqual(['600', '']);
    expect(filter({ rate: 62000 })).toEqual(['620', '40']);
    expect(filter({ unitPrice: 70000 })).toEqual(['700', '']);
    expect(filter({ rate: 72000, unitPrice: 70000 })).toEqual(['720', '40']);
    // An item without a list price has a discount only when one was typed.
    expect(filter({ listPrice: null })).toEqual(['600', '']);
    expect(filter({ listPrice: null, rate: 62000 })).toEqual(['620', '40']);
  });

  it('a typed discount comes off the rate in the box; the request carries both', () => {
    const v = viewOf();
    const d = ready(draftOf(v));
    d.lines[1] = withDiscount(d.lines[1]!, '200', units);
    expect(d.lines[1].price).toBe('650');
    d.payments[0] = { ...d.payments[0]!, amount: '5600' };
    const w = work(v, d, owner);
    expect(w.fields).toEqual({});
    expect(w.total).toBe(560000);
    expect(w.request?.lines[1]).toEqual({ itemId: 'filter', qty: 2000, rate: 65000, unitPrice: 55000 });
  });

  it('another rate keeps the discount; emptied, only the rate is left', () => {
    const v = viewOf();
    const d = ready(draftOf(v));
    d.lines[1] = { ...d.lines[1]!, price: '620' };
    expect(boxes(d.lines[1])).toEqual(['620', '100']);
    d.payments[0] = { ...d.payments[0]!, amount: '5640' };
    expect(work(v, d, owner).request?.lines[1]).toEqual({
      itemId: 'filter',
      qty: 2000,
      rate: 62000,
      unitPrice: 57000,
    });
    d.lines[1] = withDiscount(d.lines[1], '', units);
    expect(boxes(d.lines[1])).toEqual(['620', '']);
    d.payments[0] = { ...d.payments[0], amount: '5740' };
    expect(work(v, d, owner).request?.lines[1]).toMatchObject({ rate: 62000, unitPrice: 62000 });
  });

  it('only how the line reads: a change, with the same total and nothing for the desk', () => {
    const v = viewOf();
    const d = ready(draftOf(v));
    d.lines[1] = { ...withDiscount(d.lines[1]!, '', units), price: '600' };
    const w = work(v, d, owner);
    expect([w.blocker, w.total, w.cashDue]).toEqual([null, 570000, 0]);
    expect(w.request?.lines[1]).toMatchObject({ rate: 60000, unitPrice: 60000 });
  });

  it('a discount that doesn’t split into whole rupees, or is more than the line, is a problem at its box', () => {
    const v = viewOf();
    const d = ready(draftOf(v));
    d.lines[1] = withDiscount({ ...d.lines[1]!, qty: '3' }, '100', units);
    d.lines[0] = withDiscount(d.lines[0]!, '5000', units);
    const w = work(v, d, owner);
    expect(w.fields[`${d.lines[1].key}:disc`]).toBe('disc_split');
    expect(w.fields[`${d.lines[0].key}:disc`]).toBe('disc_over');
    expect(w.request).toBeNull();
    // Refused, not rounded: the rate stays as it was.
    expect(d.lines[1].price).toBe('650');
    // A rate below the discount on it: the discount is more than the line.
    const low = { ...ready(draftOf(v)), lines: [{ ...draftOf(v).lines[1]!, price: '40' }] };
    expect(work(v, low, owner).fields[`${low.lines[0]!.key}:disc`]).toBe('disc_over');
  });

  it('changing the quantity keeps the rate, and the discount follows it', () => {
    const v = viewOf();
    const d = draftOf(v);
    const line = { ...withDiscount(d.lines[1]!, '200', units), qty: '3', disc: null };
    expect(line.price).toBe('650');
    expect(lineDiscount(line, units)).toBe(30000);
  });

  it('an empty line is left out of the problems, the total and the request; one with a rate but no item is a problem', () => {
    const v = viewOf();
    const d = ready(draftOf(v));
    d.lines.push(blankLine());
    d.lines[1] = { ...d.lines[1]!, qty: '3' };
    d.payments[0] = { ...d.payments[0]!, amount: '6300' };
    const w = work(v, d, owner);
    expect(w.fields).toEqual({});
    expect(w.total).toBe(630000);
    expect(w.request?.lines).toHaveLength(2);

    const typed = { ...blankLine(), price: '500' };
    d.lines.push(typed);
    expect(work(v, d, owner).fields[`${typed.key}:item`]).toBe('item');
  });

  it('an item picked into an empty line takes the bill’s price as its rate, with no discount', () => {
    const v = viewOf();
    const d = draftOf(v);
    const line = lineOf(v, d, {
      id: 'belt',
      code: 'FNBL007',
      name: 'FAN BELT',
      allowsFraction: false,
      prices: [{ tierId: RETAIL, price: 245000 }],
    });
    expect(line.price).toBe('2450');
    expect(lineDiscount(line, units)).toBe(0);
  });

  it('the bill discount opens as the bill’s, changes the total and goes in the request; more than the lines is a problem', () => {
    const v = viewOf({ billDiscount: 5000, total: 565000, payments: [] });
    const d = ready(draftOf(v));
    expect(d.billDiscount).toBe('50');
    d.billDiscount = '100';
    d.payments = [
      {
        key: 'pnew',
        method: 'cash',
        bankAccountId: null,
        reference: '',
        amount: '5600',
        was: null,
        removed: false,
      },
    ];
    const w = work(v, d, owner);
    expect(w.items).toBe(570000);
    expect(w.billDiscount).toBe(10000);
    expect(w.total).toBe(560000);
    expect(w.request?.billDiscount).toBe(10000);

    d.billDiscount = '9000';
    expect(work(v, d, owner).fields['bill:discount']).toBe('bill_discount_over');
    d.billDiscount = 'abc';
    expect(work(v, d, owner).fields['bill:discount']).toBe('bill_discount');
  });

  it('a new customer moves the rate of a list-price line, and gives no discount', () => {
    const v = viewOf();
    const d = withCustomer(v, draftOf(v), { id: 'k', code: 'C0042', name: 'Khan Motors', tierId: TRADE });
    expect(d.lines[0]!.price).toBe('4100');
    expect(lineDiscount(d.lines[0]!, units)).toBe(0);
  });
});

// The bill's own note, printed on it, apart from the correction's Details (W2-75, D-184).
describe('the note on the bill', () => {
  const noted = () => viewOf({ note: 'Call before coming' });

  it('opens with the bill’s note, or without a box; it is always sent, tidied', () => {
    expect(draftOf(viewOf()).billNote).toBeNull();
    const v = noted();
    const d = ready(draftOf(v));
    expect(d.billNote).toBe('Call before coming');
    expect(work(v, d, owner).blocker).toBe('unchanged');
    const w = work(v, { ...d, reason: 'other', note: 'Wrong house', billNote: '  Call   first ' }, owner);
    expect(w.blocker).toBeNull();
    expect(w.request).toMatchObject({ billNote: 'Call first', reason: 'other', note: 'Wrong house' });
    expect(w.cashDue).toBe(0);
  });

  it('added, or emptied, it is a change; spaces around the same words are none', () => {
    const plainBill = viewOf();
    const added = work(plainBill, { ...ready(draftOf(plainBill)), billNote: 'Gate 2' }, owner);
    expect(added.request).toMatchObject({ billNote: 'Gate 2' });
    const v = noted();
    expect(work(v, { ...ready(draftOf(v)), billNote: '  ' }, owner).request).toMatchObject({
      billNote: null,
    });
    expect(work(v, { ...ready(draftOf(v)), billNote: ' Call before coming ' }, owner).blocker).toBe(
      'unchanged',
    );
    // A box opened and left empty on a bill without a note changes nothing.
    expect(work(plainBill, { ...ready(draftOf(plainBill)), billNote: '' }, owner).blocker).toBe('unchanged');
  });
});
