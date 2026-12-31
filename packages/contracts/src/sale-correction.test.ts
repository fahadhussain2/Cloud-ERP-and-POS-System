import { describe, expect, it } from 'vitest';

import { ReturnCorrectionRequest, SaleCorrectionRequest } from './sale-correction';

// The bill's own note on a correction (W2-75, D-184): apart from `note`, the correction's Details. Left out, the bill
// keeps its note: a page opened before the update can't wipe one by accident.

const ID = (n: string) => `019a0000-0000-7000-8000-0000000000${n}`;
const payment = { method: 'cash', amount: 100000, bankAccountId: null, reference: null };
const line = { itemId: ID('c1'), qty: 1000, unitPrice: 100000 };

describe.each([
  [
    'a bill',
    SaleCorrectionRequest,
    {
      customerId: null,
      lines: [line],
      billDiscount: 0,
      labour: [],
      payments: [payment],
      answers: [],
      reason: 'other',
      note: 'The phone number was wrong',
    },
  ],
  [
    'a return',
    ReturnCorrectionRequest,
    {
      returned: [],
      labour: [],
      lines: [line],
      billDiscount: 0,
      payments: [payment],
      answers: [],
      reason: 'other',
      note: 'The phone number was wrong',
    },
  ],
] as const)('correcting %s', (_, schema, request) => {
  const parse = (billNote?: unknown) =>
    schema.safeParse(billNote === undefined ? request : { ...request, billNote });

  it('may leave the bill’s note out, change it, or take it away', () => {
    expect(parse().data).not.toHaveProperty('billNote');
    expect(parse('Call before coming').data).toMatchObject({
      billNote: 'Call before coming',
      note: 'The phone number was wrong',
    });
    expect(parse(null).data).toMatchObject({ billNote: null });
  });

  it('refuses one of more than 200 characters', () => {
    expect(parse('x'.repeat(200)).success).toBe(true);
    expect(parse('x'.repeat(201)).success).toBe(false);
  });
});
