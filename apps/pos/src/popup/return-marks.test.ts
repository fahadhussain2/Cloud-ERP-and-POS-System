import { describe, expect, it } from 'vitest';

import { qty } from '@erp/domain';

import { readBack, stepBack, typedQty } from './return-marks';

describe('what a box of the return says while it is typed', () => {
  it.each([
    ['', 'none'],
    ['0', 'none'],
    ['0.', 'none'],
    ['.', 'none'],
    ['2', 'ok'],
    ['2.', 'ok'],
    ['3', 'over'],
    ['1.5', 'part'],
    // Too many is said first: a whole number would be too many as well.
    ['2.5', 'over'],
    ['1.2.3', 'bad'],
    ['1.23456', 'bad'],
  ])('"%s" of two whole pieces: %s', (text, kind) => {
    expect(readBack(text, qty(2000), false).kind).toBe(kind);
  });

  it('takes parts of a metre, and any number without a receipt', () => {
    expect(readBack('0.5', qty(2000), true)).toEqual({ kind: 'ok', qty: 500 });
    expect(readBack('40', null, false)).toEqual({ kind: 'ok', qty: 40000 });
    expect(readBack('10000', null, false).kind).toBe('over');
  });
});

describe('one more, one less', () => {
  const two = qty(2000);
  it.each([
    ['', 1, '1'],
    ['1', 1, '2'],
    ['2', 1, '2'],
    ['5', 1, '2'],
    ['5', -1, '2'],
    ['1', -1, ''],
    ['', -1, ''],
    ['0.5', 1, '1.5'],
    ['1.5', 1, '2'],
    ['0.5', -1, ''],
  ] as const)('from "%s" by %i: "%s"', (text, by, next) => {
    expect(stepBack(readBack(text, two, true), by, two)).toBe(next);
  });

  it('writes a quantity as it is typed', () => {
    expect([typedQty(qty(1000)), typedQty(qty(1500)), typedQty(qty(1234005))]).toEqual([
      '1',
      '1.5',
      '1234.005',
    ]);
  });
});
