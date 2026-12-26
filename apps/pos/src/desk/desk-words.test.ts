import { money } from '@erp/domain';
import { describe, expect, it } from 'vitest';

import type { DeskBill } from '../db/desk';
import { i18n } from '../i18n';
import { deskWords } from './desk-words';

// *At the cash desk* on a bill (W2-66 part C, D-174, cash desk spec §3a): what happened with its cash, in words.

const HERE = {
  number: 'D01-H000012',
  at: '2026-12-25T12:18:00.000Z',
  cashierId: 'ali',
  cashReceived: money(500000),
  changeGiven: money(68000),
  correctedFrom: null,
};
const bill = (over: Partial<DeskBill> = {}): DeskBill => ({
  kind: 'in',
  here: null,
  done: false,
  voided: false,
  back: null,
  cashReceived: null,
  changeDue: null,
  ...over,
});
const say = (b: DeskBill, now = '2026-12-25T14:00:00.000Z') =>
  deskWords(b, {
    t: i18n.t.bind(i18n),
    money: { locale: 'en-PK', currency: 'PKR', minorUnits: 2 },
    timeZone: 'Asia/Karachi',
    nameOf: (id) => (id === 'ali' ? 'Ali' : id),
    now: Date.parse(now),
  }).map((line) => line.replaceAll(/[\u00a0\u202f]/g, ' '));

describe('deskWords', () => {
  it('waiting: not received yet, and what the customer gave', () => {
    expect(say(bill({ cashReceived: money(500000), changeDue: money(68000) }))).toEqual([
      'Cash not received yet',
      'The customer gave Rs 5,000, change Rs 680',
    ]);
    // Exact: the salesman typed nothing.
    expect(say(bill())).toEqual(['Cash not received yet']);
    expect(say(bill({ kind: 'payout' }))).toEqual(['Refund not paid out yet']);
  });

  it('received here: when, by whom, on which number; the cash, the change, and a changed figure', () => {
    expect(say(bill({ done: true, here: HERE }))).toEqual([
      'Received at 5:18 pm by Ali · D01-H000012',
      'Cash given Rs 5,000, change Rs 680',
    ]);
    expect(
      say(
        bill({
          done: true,
          here: {
            ...HERE,
            cashReceived: money(450000),
            changeGiven: money(18000),
            correctedFrom: money(500000),
          },
        }),
      ),
    ).toEqual([
      'Received at 5:18 pm by Ali · D01-H000012',
      'Cash given Rs 4,500, change Rs 180',
      'The bill said Rs 5,000 received; changed to Rs 4,500',
    ]);
    // A bill recorded from its paper has no cash received.
    expect(say(bill({ done: true, here: { ...HERE, cashReceived: null, changeGiven: null } }))).toEqual([
      'Received at 5:18 pm by Ali · D01-H000012',
    ]);
  });

  it('on another day it says which', () => {
    expect(
      say(
        bill({ kind: 'payout', done: true, here: { ...HERE, cashReceived: null, changeGiven: null } }),
        '2026-12-26T06:00:00.000Z',
      ),
    ).toEqual(['Paid out on 25 Dec 2026, 5:18 pm by Ali · D01-H000012']);
  });

  it('by another desk: only that it was', () => {
    expect(say(bill({ done: true }))).toEqual(['Received']);
    expect(say(bill({ kind: 'payout', done: true }))).toEqual(['Paid out']);
  });

  it('voided: the cash to give back, given back here or elsewhere, or never taken', () => {
    const taken = { done: true, voided: true, here: { ...HERE, cashReceived: null, changeGiven: null } };
    expect(say(bill(taken))).toEqual([
      'Received at 5:18 pm by Ali · D01-H000012',
      'Voided: give the cash back',
    ]);
    expect(
      say(
        bill({ ...taken, back: { number: 'D01-M000003', at: '2026-12-25T13:02:00.000Z', cashierId: 'ali' } }),
      ),
    ).toEqual([
      'Received at 5:18 pm by Ali · D01-H000012',
      'Voided: cash given back at 6:02 pm by Ali · D01-M000003',
    ]);
    expect(
      say(bill({ ...taken, here: null, back: { number: 'D02-M000003', at: null, cashierId: null } })),
    ).toEqual(['Received', 'Voided: cash given back · D02-M000003']);
    expect(say(bill({ voided: true, cashReceived: money(500000), changeDue: money(68000) }))).toEqual([
      'Voided before its cash was received',
    ]);
    // A refund paid out for a return that was voided: the owner settles it (D-165), the desk gives nothing back.
    expect(say(bill({ ...taken, kind: 'payout' }))).toEqual([
      'Paid out at 5:18 pm by Ali · D01-H000012',
      'Voided',
    ]);
  });
});
