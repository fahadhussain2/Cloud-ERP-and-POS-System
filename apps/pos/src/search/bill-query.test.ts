import { money } from '@erp/domain';
import { describe, expect, it } from 'vitest';

import { asksForItems, daysOf, FIND_PERIODS, isExact, periodFor, readQuery } from './bill-query';

// What is typed or scanned in Find bill, and the days it looks in (W2-76 part B, D-185, POS spec §21). The days are the
// back office's own (`periodOf` in @erp/domain), from the business date, so a bill made after midnight is yesterday's
// until the shop's cut-off hour.

const RS = money(100);
/** A Thursday. */
const TODAY = '2026-11-12';

describe('the days of a period', () => {
  it('today, yesterday, this week from Monday, this month, last month, and the 90 days a counter keeps', () => {
    expect(Object.fromEntries(FIND_PERIODS.map((p) => [p, daysOf(p, TODAY)]))).toEqual({
      today: { from: '2026-11-12', to: '2026-11-12' },
      yesterday: { from: '2026-11-11', to: '2026-11-11' },
      // They end today: no bill is later.
      thisWeek: { from: '2026-11-09', to: '2026-11-12' },
      thisMonth: { from: '2026-11-01', to: '2026-11-12' },
      lastMonth: { from: '2026-10-01', to: '2026-10-31' },
      last90: { from: '2026-08-15', to: '2026-11-12' },
    });
  });

  it('a week over the end of a month, a Monday, a Sunday, and last month in January and March', () => {
    expect(daysOf('thisWeek', '2026-12-02')).toEqual({ from: '2026-11-30', to: '2026-12-02' });
    expect(daysOf('thisWeek', '2026-11-09')).toEqual({ from: '2026-11-09', to: '2026-11-09' });
    expect(daysOf('thisWeek', '2026-11-15')).toEqual({ from: '2026-11-09', to: '2026-11-15' });
    expect(daysOf('lastMonth', '2027-01-15')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(daysOf('lastMonth', '2027-03-31')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(daysOf('yesterday', '2027-01-01')).toEqual({ from: '2026-12-31', to: '2026-12-31' });
  });
});

describe('where a search looks', () => {
  const EXACT = ['412', 'C02-S000412', 'c02-s000412-1', 'C02-S000412 9100', '2/11/2026', '2026-11-02'];
  const LOOSE = ['khan', 'C0042', '0300 1234567', '9876543'];

  it('a number, a scanned bill and a date are one bill or one day; a name, a code and a phone are not', () => {
    expect(EXACT.map((q) => [q, isExact(q, RS)])).toEqual(EXACT.map((q) => [q, true]));
    expect(LOOSE.map((q) => [q, isExact(q, RS)])).toEqual(LOOSE.map((q) => [q, false]));
    expect(isExact('  ', RS)).toBe(false);
  });

  it('a scan never misses a bill because of a button: it looks in all 90 days, whatever is chosen', () => {
    for (const q of EXACT)
      for (const p of [null, ...FIND_PERIODS]) expect(periodFor(q, p, RS)).toBe('last90');
  });

  it('a name looks in the chosen period, in all 90 days with none chosen; nothing typed shows today', () => {
    expect(periodFor('khan', 'yesterday', RS)).toBe('yesterday');
    expect(periodFor('khan', null, RS)).toBe('last90');
    expect(periodFor('', null, RS)).toBe('today');
    expect(periodFor(' ', 'lastMonth', RS)).toBe('lastMonth');
  });

  it('the bills of an item: all 90 days with none chosen, also with nothing typed (W2-77, D-186)', () => {
    expect(periodFor('', null, RS, true)).toBe('last90');
    expect(periodFor('', 'yesterday', RS, true)).toBe('yesterday');
    expect(periodFor('khan', 'yesterday', RS, true)).toBe('yesterday');
    expect(periodFor('412', 'yesterday', RS, true)).toBe('last90');
  });
});

describe('when items are looked for too (W2-77, D-186)', () => {
  it('by a name, a code, a size, a part number or a barcode', () => {
    for (const q of ['oil', 'oi', 'BRPD001', '4pk-855', '04465-02220', '8964000123456', ' city ', '4465'])
      expect([q, asksForItems(q, RS)]).toEqual([q, true]);
  });

  it('never by a whole bill number, a scanned bill or a date, one letter, or fewer than 4 digits', () => {
    for (const q of [
      ...['C02-S000412', 'c02-s000412-1', 'C02-S000412 9100', '2/11/2026', '2026-11-02'],
      ...['', '  ', 'b', ' b ', '4', '412', '1.1', '03-2'],
    ])
      expect([q, asksForItems(q, RS)]).toEqual([q, false]);
  });
});

describe('what a search is', () => {
  it('reads a number, its end, a date and a phone', () => {
    expect(readQuery('c02-s000412', RS)).toEqual({ number: 'C02-S000412' });
    expect(readQuery('C02-S000412 9100', RS)).toEqual({ number: 'C02-S000412' });
    expect(readQuery('2/11/2026', RS)).toEqual({ date: '2026-11-02' });
    expect(readQuery('412', RS)).toEqual({ numberEnd: { device: null, seq: '412' }, phone: null });
    expect(readQuery('0300 1234567', RS)).toEqual({ numberEnd: null, phone: '03001234567' });
  });
});
