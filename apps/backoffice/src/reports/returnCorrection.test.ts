import type { ReturnCorrectionView } from '@erp/contracts';
import { describe, expect, it } from 'vitest';

import { withDiscount } from './correction';
import { cancelled, returnDraftOf, workReturn, type ReturnDraft } from './returnCorrection';

// The return correction page's working (W2-54 part B, D-164): a return as it opens, the owner's changes and what they
// come to, with the rules the server checks with (refundFor, returnVersionChanges, correctedPayments).

const MEEZAN = 'bank-meezan';
const can = { giveBackByTransfer: true };

function viewOf(
  over: Partial<ReturnCorrectionView['document']> = {},
  top: Partial<ReturnCorrectionView> = {},
): ReturnCorrectionView {
  return {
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
        { code: 'on_account', name: 'On account', requiresReference: false, banks: [] },
      ],
      fitters: [],
    },
    can: { correct: true, giveBackByTransfer: true },
    windowDays: 30,
    today: '2026-12-21',
    money: { locale: 'en-PK', currency: 'PKR', minorUnits: 2 },
    ...top,
  };
}

const row = (d: ReturnDraft, lineNo: number) => d.returned.find((r) => r.originalLineNo === lineNo)!;
const withQty = (d: ReturnDraft, lineNo: number, qty: string): ReturnDraft => ({
  ...d,
  returned: d.returned.map((r) => (r.originalLineNo === lineNo ? { ...r, qty } : r)),
});
const paying = (d: ReturnDraft, amount: string): ReturnDraft => ({
  ...d,
  payments: d.payments.map((p, i) => (i === 0 ? { ...p, amount } : p)),
});

describe('a return as the page opens it', () => {
  it("has a row for each of the bill's lines, the ones not returned at 0, and the refund as it was given", () => {
    const d = returnDraftOf(viewOf());
    expect(d.returned.map((r) => [r.originalLineNo, r.code, r.qty, r.condition])).toEqual([
      [1, 'OIL001', '2', 'resellable'],
      [2, 'PAD001', '0', 'resellable'],
    ]);
    expect(d.payments).toMatchObject([
      { method: 'cash', amount: '2400', sign: -1, was: -240000, removed: false },
    ]);
    const w = workReturn(viewOf(), d, can);
    expect(w.refunds).toBe(240000);
    expect(w.total).toBe(-240000);
    expect(w.whole).toBe('unchanged');
    expect(w.request).toBeNull();
  });

  it('keeps a line the counter returned in two conditions as two rows', () => {
    const v = viewOf({
      returned: [
        { ...viewOf().document.returned[0]!, qty: 1000, refund: 120000 },
        {
          ...viewOf().document.returned[0]!,
          qty: 1000,
          refund: 120000,
          condition: 'defective',
          reason: 'defective',
        },
      ],
    });
    const d = returnDraftOf(v);
    expect(d.returned.map((r) => [r.originalLineNo, r.qty, r.condition])).toEqual([
      [1, '1', 'resellable'],
      [1, '1', 'defective'],
      [2, '0', 'resellable'],
    ]);
    expect(workReturn(v, d, can).refunds).toBe(240000);
  });
});

describe('what the changes come to', () => {
  it('one can back instead of two: the refund halves and the desk collects the other half', () => {
    const v = viewOf();
    const d = { ...paying(withQty(returnDraftOf(v), 1, '1'), '1200'), reason: 'wrong_item' as const };
    const w = workReturn(v, d, can);
    expect(w.refundOf[row(d, 1).key]).toBe(120000);
    expect(w.total).toBe(-120000);
    expect(w.cashDue).toBe(120000);
    expect(w.blocker).toBeNull();
    expect(w.request).toEqual({
      returned: [
        {
          originalLineNo: 1,
          itemId: null,
          qty: 1000,
          unitPrice: null,
          condition: 'resellable',
          reason: 'wrong_part',
          note: null,
        },
      ],
      labour: [],
      lines: [],
      billDiscount: 0,
      payments: [{ method: 'cash', amount: -120000, bankAccountId: null, reference: null }],
      answers: [],
      reason: 'wrong_item',
      note: null,
      billNote: null,
    });
  });

  it('only the return’s own note changed: a correction with nothing for the desk (W2-75, D-184)', () => {
    const v = viewOf({ note: 'Did not fit' });
    expect(returnDraftOf(v).billNote).toBe('Did not fit');
    expect(returnDraftOf(viewOf()).billNote).toBeNull();
    const d = { ...returnDraftOf(v), reason: 'other' as const, note: 'The model was missing' };
    expect(workReturn(v, d, can).blocker).toBe('unchanged');
    const w = workReturn(v, { ...d, billNote: ' Did not fit  the 2016 model ' }, can);
    expect(w.blocker).toBeNull();
    expect(w.cashDue).toBe(0);
    expect(w.request).toMatchObject({
      billNote: 'Did not fit the 2016 model',
      note: 'The model was missing',
    });
  });

  it('more back than is left of a line (less what other returns took) is a problem at its box', () => {
    const v = viewOf({
      originalLines: viewOf().document.originalLines.map((l) =>
        l.lineNo === 1 ? { ...l, returnedBefore: { qty: 1000, refund: 120000 } } : l,
      ),
    });
    const d = withQty(returnDraftOf(v), 1, '3');
    const w = workReturn(v, d, can);
    expect(w.fields[`${row(d, 1).key}:qty`]).toBe('over');
    expect(w.blocker).toBe('over');
    expect(w.request).toBeNull();
  });

  it('a part piece of an item sold whole is a problem', () => {
    const v = viewOf();
    const w = workReturn(v, withQty(returnDraftOf(v), 1, '1.5'), can);
    expect(Object.values(w.fields)).toContain('qty_whole');
  });

  it('a can found defective: the same refund, nothing for the desk', () => {
    const v = viewOf();
    const base = returnDraftOf(v);
    const d: ReturnDraft = {
      ...base,
      returned: base.returned.map((r) => (r.originalLineNo === 1 ? { ...r, condition: 'defective' } : r)),
      reason: 'wrong_condition',
    };
    const w = workReturn(v, d, can);
    expect(w.whole).toBeNull();
    expect(w.cashDue).toBe(0);
    expect(w.request?.returned).toEqual([
      expect.objectContaining({ originalLineNo: 1, condition: 'defective' }),
    ]);
  });

  it('the refund must add up to the new total, and a reason is asked for', () => {
    const v = viewOf();
    const d = withQty(returnDraftOf(v), 1, '1');
    const w = workReturn(v, d, can);
    expect(w.whole).toBe('payments_mismatch');
    const fixed = workReturn(v, paying(d, '1200'), can);
    expect(fixed.why).toBe('reason');
    expect(fixed.request).toBeNull();
  });

  it('Cancel this return: nothing back, no refund, the whole refund collected back at the desk', () => {
    const v = viewOf();
    const d = { ...cancelled(returnDraftOf(v)), reason: 'other' as const, note: 'Customer kept the oil' };
    expect(d.returned.every((r) => r.qty === '0')).toBe(true);
    expect(d.payments.every((p) => p.removed)).toBe(true);
    const w = workReturn(v, d, can);
    expect(w.total).toBe(0);
    expect(w.cashDue).toBe(240000);
    expect(w.request).toMatchObject({ returned: [], payments: [], note: 'Customer kept the oil' });
  });

  it('a no-receipt line: its price per piece sets the refund', () => {
    const v = viewOf({
      original: null,
      originalLines: [],
      returned: [
        {
          ...viewOf().document.returned[0]!,
          originalLineNo: null,
          qty: 1000,
          unitPrice: 100000,
          refund: 100000,
        },
      ],
      payments: [{ ...viewOf().document.payments[0]!, amount: -100000 }],
      total: -100000,
      cashDue: -100000,
    });
    const base = returnDraftOf(v);
    expect(base.returned).toHaveLength(1);
    expect(base.returned[0]).toMatchObject({ originalLineNo: null, qty: '1', price: '1000' });
    const d: ReturnDraft = {
      ...paying({ ...base, returned: [{ ...base.returned[0]!, price: '800' }] }, '800'),
      reason: 'wrong_price',
    };
    const w = workReturn(v, d, can);
    expect(w.refunds).toBe(80000);
    expect(w.cashDue).toBe(20000);
    expect(w.request?.returned).toEqual([
      expect.objectContaining({ itemId: 'oil', unitPrice: 80000, qty: 1000 }),
    ]);
  });
});

describe('a refund by Raast lowered', () => {
  const raast = viewOf({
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
  });

  it('asks whether the bank sent it; Yes puts the extra on the customer’s account', () => {
    const d0 = { ...paying(withQty(returnDraftOf(raast), 1, '1'), '1200'), reason: 'wrong_item' as const };
    const asked = workReturn(raast, d0, can);
    expect(asked.asked).toEqual([
      { method: 'raast', bankAccountId: MEEZAN, amount: 120000, direction: 'sent' },
    ]);
    expect(asked.blocker).toBe('answer');
    const key = 'raast bank-meezan';
    const d: ReturnDraft = {
      ...d0,
      answers: { [key]: { received: true, via: 'on_account', reference: '' } },
    };
    const w = workReturn(raast, d, can);
    expect(w.cashDue).toBe(0);
    expect(w.request?.answers).toEqual([
      { method: 'raast', bankAccountId: MEEZAN, received: true, giveBack: { via: 'on_account' } },
    ]);
  });

  it('No: the money never went out, nothing to collect', () => {
    const d0 = { ...paying(withQty(returnDraftOf(raast), 1, '1'), '1200'), reason: 'wrong_item' as const };
    const d: ReturnDraft = {
      ...d0,
      answers: { 'raast bank-meezan': { received: false, via: null, reference: '' } },
    };
    const w = workReturn(raast, d, can);
    expect(w.cashDue).toBe(0);
    expect(w.request?.answers).toEqual([
      { method: 'raast', bankAccountId: MEEZAN, received: false, giveBack: null },
    ]);
  });

  it('corrected again after the extra was collected back: the refund alone, and nothing asked', () => {
    const paid = (method: 'raast' | 'cash', amount: number, reference: string | null) => ({
      method,
      methodName: method,
      bankAccountId: method === 'raast' ? MEEZAN : null,
      bankName: method === 'raast' ? 'Meezan 1' : null,
      amount,
      reference,
    });
    const v1 = viewOf({
      version: 1,
      returned: [{ ...viewOf().document.returned[0]!, qty: 1000, refund: 120000 }],
      payments: [paid('raast', -120000, 'RAAST-8'), paid('raast', -120000, null), paid('cash', 120000, null)],
      total: -120000,
      cashDue: 120000,
      handoverStatus: 'received',
    });
    const d = { ...returnDraftOf(v1), reason: 'other' as const, note: 'The note was missing' };
    expect(d.payments.map((p) => [p.method, p.amount, p.reference, p.sign])).toEqual([
      ['raast', '1200', 'RAAST-8', -1],
    ]);
    expect(workReturn(v1, d, can).blocker).toBe('unchanged');
    const w = workReturn(v1, { ...d, billNote: 'Did not fit' }, can);
    expect(w.blocker).toBeNull();
    expect(w.asked).toEqual([]);
    expect(w.cashDue).toBe(0);
  });
});

describe('an exchange', () => {
  const exchange = viewOf({
    kind: 'exchange',
    returned: [
      {
        ...viewOf().document.returned[0]!,
        originalLineNo: 2,
        itemId: 'pads',
        code: 'PAD001',
        name: 'BRAKE PADS',
        qty: 1000,
        unitPrice: 450000,
        refund: 450000,
      },
    ],
    lines: [
      {
        itemId: 'oil',
        code: 'OIL001',
        name: 'ENGINE OIL 4L',
        qty: 3000,
        unitPrice: 120000,
        listPrice: 120000,
        allowsFraction: false,
        prices: [{ tierId: 'retail', price: 120000 }],
      },
    ],
    payments: [{ ...viewOf().document.payments[0]!, amount: -90000 }],
    total: -90000,
    cashDue: -90000,
  });

  it('one more can sold: the customer pays the difference at the desk', () => {
    const base = returnDraftOf(exchange);
    expect(base.sold.map((l) => [l.code, l.qty, l.price])).toEqual([['OIL001', '3', '1200']]);
    const d: ReturnDraft = {
      ...base,
      sold: base.sold.map((l) => ({ ...l, qty: '4' })),
      payments: [{ ...base.payments[0]!, amount: '300', sign: 1 }],
      reason: 'wrong_item',
    };
    const w = workReturn(exchange, d, can);
    expect(w.sold).toBe(480000);
    expect(w.total).toBe(30000);
    expect(w.cashDue).toBe(120000);
    expect(w.request).toMatchObject({
      returned: [expect.objectContaining({ originalLineNo: 2, qty: 1000 })],
      lines: [{ itemId: 'oil', qty: 4000, rate: 120000, unitPrice: 120000 }],
      payments: [{ method: 'cash', amount: 30000 }],
    });
  });

  it('a sold line’s rate and discount stand apart, as on a bill (W2-79, D-188)', () => {
    const base = returnDraftOf(exchange);
    const sold = base.sold.map((l) => withDiscount({ ...l, price: '1100' }, '90', 2));
    const d: ReturnDraft = {
      ...base,
      sold,
      payments: [{ ...base.payments[0]!, amount: '1290', sign: -1 }],
      reason: 'wrong_price',
    };
    const w = workReturn(exchange, d, can);
    expect(w.sold).toBe(321000);
    expect(w.request?.lines).toEqual([{ itemId: 'oil', qty: 3000, rate: 110000, unitPrice: 107000 }]);
    const tooMuch = { ...d, sold: sold.map((l) => withDiscount(l, '3301', 2)) };
    expect(workReturn(exchange, tooMuch, can).fields[`${sold[0]!.key}:disc`]).toBe('disc_over');
  });
});
