import { describe, expect, it } from 'vitest';

import type { HeldBill } from '../db/held';
import { heldMatches } from './held-list';

// The recall list's filter (W2-71, POS spec §17): a salesman types what they know of the bill.

const names = {
  person: (id: string) => ({ u1: 'Bilal Ahmed', u2: 'Usman Tariq' })[id] ?? id,
  phones: (id: string) => (id === 'k' ? ['0300-1234567'] : []),
  walkIn: 'Walk-in',
};
const held = (over: Record<string, unknown> = {}, bill: Record<string, unknown> = {}): HeldBill =>
  ({
    label: 'White Corolla',
    heldBy: 'u1',
    heldOn: 'C03',
    open: null,
    bill: { customer: { id: 'k', code: 'C0042', name: 'Khan Motors' }, walkinPhone: null, ...bill },
    ...over,
  }) as unknown as HeldBill;
const finds = (typed: string, h = held()) => heldMatches(h, typed, names);

describe('what the recall list finds', () => {
  it('everything while nothing is typed', () => {
    expect([finds(''), finds('   ')]).toEqual([true, true]);
  });

  it('the name, the customer and their code, the holder, the counter; every word, in any order', () => {
    for (const typed of ['corolla', 'KHAN', 'c0042', 'bilal', 'c03', 'corolla bilal', 'motors white'])
      expect(finds(typed), typed).toBe(true);
    expect(finds('corolla usman')).toBe(false);
    expect(finds('honda')).toBe(false);
  });

  it('who has it open, and where', () => {
    const open = held({ open: { by: 'u2', on: 'C01', at: '', here: false } });
    expect([finds('usman', open), finds('c01', open), finds('usman')]).toEqual([true, true, false]);
  });

  it('a phone, the walk-in’s or the customer’s, however it is typed, from three digits', () => {
    for (const typed of ['03001234567', '0300 123', '1234567', '300-1234'])
      expect(finds(typed), typed).toBe(true);
    const walkIn = held({ label: null }, { customer: null, walkinPhone: '0321 7654321' });
    expect([finds('0321765', walkIn), finds('0300', walkIn)]).toEqual([true, false]);
    // Two digits are in half the numbers, and a word with digits is no phone.
    expect([finds('45'), finds('x123')]).toEqual([false, false]);
  });

  it('a bill with no name and no customer by its holder, or as the list calls it', () => {
    const walkIn = held({ label: null }, { customer: null });
    expect([finds('bilal', walkIn), finds('walk-in', walkIn), finds('walk-in')]).toEqual([true, true, false]);
  });
});
