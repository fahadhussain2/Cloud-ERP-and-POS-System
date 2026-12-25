import type { AnySaleDocument } from '@erp/domain';
import { describe, expect, it } from 'vitest';

import { printedBill } from './printed-bill';

// What the empty cart says about the bill just printed (W2-59 part A): the cash to bring and the change, or how it was
// paid or refunded.

type Payment = { method: string; amount: number; changeDue?: number | null };
const doc = (payments: Payment[], over: Record<string, unknown> = {}) =>
  ({
    version: 1,
    kind: 'sale',
    number: 'C01-S000007',
    cashDue: payments.find((p) => p.method === 'cash')?.amount ?? 0,
    payments: payments.map((p) => ({ changeDue: null, cashReceived: null, reference: null, ...p })),
    ...over,
  }) as unknown as AnySaleDocument;
const names: Record<string, string> = {
  cash: 'Cash',
  raast: 'Raast',
  jazzcash: 'JazzCash',
  on_account: 'On account',
};
const of = (d: AnySaleDocument, customer: string | null = null) => {
  const r = printedBill(d, { methodName: (c) => names[c] ?? c, customerName: customer });
  return [r.title, ...r.figures];
};

describe('the printed bill', () => {
  it('cash: what to bring to the desk, and the change only when there is some', () => {
    expect(of(doc([{ method: 'cash', amount: 450000, changeDue: 0 }]))).toEqual([
      { key: 'printed.bill', values: { number: 'C01-S000007' } },
      { label: { key: 'printed.bring' }, amount: 450000 },
    ]);
    expect(of(doc([{ method: 'cash', amount: 450000, changeDue: 50000 }])).slice(1)).toEqual([
      { label: { key: 'printed.bring' }, amount: 450000 },
      { label: { key: 'printed.change' }, amount: 50000 },
    ]);
  });

  it('other methods are added up in one box; on account names the customer', () => {
    const split = [
      { method: 'cash', amount: 100000, changeDue: 0 },
      { method: 'raast', amount: 200000 },
      { method: 'on_account', amount: 50000 },
    ];
    expect(of(doc(split), 'Khan Motors').slice(1)).toEqual([
      { label: { key: 'printed.bring' }, amount: 100000 },
      { label: { key: 'printed.paidBy', values: { methods: 'Raast + On account' } }, amount: 250000 },
    ]);
    expect(of(doc([{ method: 'on_account', amount: 50000 }]), 'Khan Motors').slice(1)).toEqual([
      { label: { key: 'printed.addedTo', values: { name: 'Khan Motors' } }, amount: 50000 },
    ]);
  });

  it.each([
    ['cash', { key: 'printed.refundDesk' }],
    ['on_account', { key: 'printed.refundAccount' }],
    ['raast', { key: 'printed.refundBy', values: { method: 'Raast' } }],
  ])('a return refunded by %s says so, as money going back', (method, label) => {
    const d = doc([{ method, amount: -450000 }], { version: 2, kind: 'return', cashDue: -450000 });
    expect(of(d)).toEqual([
      { key: 'printed.return', values: { number: 'C01-S000007' } },
      { label, amount: 450000, back: true },
    ]);
  });

  it('an exchange: nothing to pay when it is even, else what the customer pays', () => {
    const over = { version: 2, kind: 'exchange' };
    expect(of(doc([], over))).toEqual([
      { key: 'printed.exchange', values: { number: 'C01-S000007' } },
      { label: { key: 'printed.even' }, amount: null },
    ]);
    expect(of(doc([{ method: 'cash', amount: 20000, changeDue: 0 }], over))).toEqual([
      { key: 'printed.exchange', values: { number: 'C01-S000007' } },
      { label: { key: 'printed.bring' }, amount: 20000 },
    ]);
  });
});
