import { money, type QueueEntry } from '@erp/domain';
import { describe, expect, it } from 'vitest';

import type { VoidCashRow } from '../db/desk';
import { queueList, typedDigits, waited } from './queue-list';

// The list at the cash desk (W2-66 part B, D-174): one list, a box per salesman; what the domain says is waiting, with
// the voided bills whose cash goes back.

const entry = (
  number: string,
  sellerId: string,
  cashDue: number,
  over: Partial<QueueEntry> = {},
): QueueEntry => ({
  id: `id-${number}`,
  number,
  sellerId,
  createdAt: '2026-12-26T12:00:00.000Z',
  cashDue: money(cashDue),
  cashReceived: null,
  changeDue: null,
  handoverStatus: 'pending',
  status: 'finalized',
  ...over,
});
const voided = (number: string, sellerId: string, over: Partial<VoidCashRow> = {}): VoidCashRow => ({
  id: `id-${number}`,
  number,
  sellerId,
  voidNumber: 'C01-V000004',
  amount: money(165000),
  createdAt: '2026-12-26T11:12:00.000Z',
  ...over,
});
const list = (over: Partial<Parameters<typeof queueList>[0]> = {}) =>
  queueList({
    queue: [],
    local: [],
    voidCash: [],
    sellers: { asif: 'Asif', bilal: 'Bilal' },
    digits: null,
    ...over,
  });
const shape = (boxes: ReturnType<typeof queueList>) =>
  boxes.map((b) => [b.sellerName, b.toReceive, b.bills.map((x) => `${x.kind} ${x.number}`)]);

describe('the list of waiting bills', () => {
  it('puts the bills to receive first in a box, then refunds, then voided bills, each oldest first', () => {
    const boxes = list({
      queue: [
        entry('C02-S000415', 'asif', -159000, { createdAt: '2026-12-26T09:00:00.000Z' }),
        entry('C02-S000413', 'asif', 1660000, { createdAt: '2026-12-26T12:24:00.000Z' }),
        entry('C02-S000412', 'asif', 920000, { createdAt: '2026-12-26T12:21:00.000Z' }),
      ],
      voidCash: [
        voided('C02-S000401', 'asif', { createdAt: '2026-12-26T11:00:00.000Z' }),
        voided('C02-S000400', 'asif', { createdAt: '2026-12-26T10:00:00.000Z' }),
      ],
    });
    expect(shape(boxes)).toEqual([
      [
        'Asif',
        2580000,
        [
          'in C02-S000412',
          'in C02-S000413',
          'payout C02-S000415',
          'voided C02-S000400',
          'voided C02-S000401',
        ],
      ],
    ]);
  });

  it('gives a salesman with only a voided bill a box, in the order of the names, unknown names last', () => {
    const boxes = list({
      queue: [entry('C03-S000291', 'nobody', 135000), entry('C01-S000388', 'bilal', 520000)],
      voidCash: [voided('C02-S000387', 'asif')],
    });
    expect(boxes.map((b) => b.sellerName)).toEqual(['Asif', 'Bilal', null]);
    expect(boxes[0]!.bills[0]).toMatchObject({
      id: 'id-C02-S000387',
      kind: 'voided',
      amount: 165000,
      voidNumber: 'C01-V000004',
      cashReceived: null,
      replaces: null,
    });
  });

  it('sums a box only when it has more than one bill to receive', () => {
    const one = list({
      queue: [entry('C01-S000388', 'bilal', 520000), entry('C01-S000389', 'bilal', -10000)],
    });
    expect(one[0]!.toReceive).toBeNull();
  });

  it('typed digits leave the bills that end in them, a corrected bill by either ending, and no sums', () => {
    const queue = [
      entry('C02-S000412', 'asif', 920000),
      entry('C02-S000413', 'asif', 1660000),
      entry('C02-S000402', 'asif', 10000),
      entry('C01-S000412-1', 'bilal', 45000),
      entry('C01-S001241', 'bilal', 45000),
    ];
    const numbers = (digits: string | null) =>
      list({ queue, digits }).flatMap((b) => b.bills.map((x) => x.number));
    expect(numbers('412')).toEqual(['C02-S000412', 'C01-S000412-1']);
    expect(numbers('1')).toEqual(['C01-S000412-1', 'C01-S001241']);
    expect(numbers('999')).toEqual([]);
    // The middle of a number isn't its end.
    expect(numbers('124')).toEqual([]);
    const filtered = list({ queue, digits: '02' });
    expect(filtered[0]!.toReceive).toBeNull();
    expect(list({ queue, digits: '2' })[0]).toMatchObject({ bills: { length: 2 }, toReceive: null });
  });

  it('leaves out what this desk has done already', () => {
    const queue = [entry('C02-S000412', 'asif', 920000)];
    const done = {
      billNumber: 'C02-S000412',
      kind: 'in' as const,
      number: 'D01-H000001',
      cashierId: 'a',
      at: '',
    };
    expect(list({ queue, local: [done] })).toEqual([]);
  });
});

describe('what is typed in the scan box', () => {
  it.each([
    ['412', '412'],
    [' 000412 ', '000412'],
    ['', null],
    ['C02-S000412 9200', null],
    ['ABC', null],
    // A maker's barcode isn't the end of a bill's number.
    ['8964000123456', null],
  ])('%j is %j as last digits', (text, digits) => expect(typedDigits(text)).toBe(digits));
});

describe('how long a bill has waited', () => {
  const at = (minutes: number) =>
    waited('2026-12-26T12:00:00.000Z', Date.parse('2026-12-26T12:00:00.000Z') + minutes * 60_000);
  it.each([
    [0, null],
    [15, null],
    [15.9, null],
    [16, { unit: 'minutes', count: 16 }],
    [59, { unit: 'minutes', count: 59 }],
    [60, { unit: 'hours', count: 1 }],
    [23 * 60 + 59, { unit: 'hours', count: 23 }],
    [24 * 60, { unit: 'days', count: 1 }],
    // The counter's clock is ahead of the desk's.
    [-3, null],
  ])('after %d minutes', (minutes, says) => expect(at(minutes)).toEqual(says));
});
