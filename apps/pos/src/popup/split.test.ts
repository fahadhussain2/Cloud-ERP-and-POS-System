import type { Money } from '@erp/domain';
import { describe, expect, it } from 'vitest';

import { splitParts } from './split';

// Split payment (W2-59 part C, D-169, POS spec §12): the first part nobody typed in takes the rest; a typed amount is
// never changed by the counter.

const rs = (n: number) => (n * 100) as Money;

describe('splitParts', () => {
  it('one part takes the whole bill', () => {
    expect(splitParts(rs(4500), [{ code: 'cash' }])).toEqual({ amounts: { cash: 450000 }, left: 0 });
  });

  it('the first part nobody typed in takes the rest, wherever it stands', () => {
    expect(splitParts(rs(4500), [{ code: 'cash' }, { code: 'jazzcash', typed: rs(2500) }])).toEqual({
      amounts: { cash: 200000, jazzcash: 250000 },
      left: 0,
    });
    expect(splitParts(rs(4500), [{ code: 'cash', typed: rs(2000) }, { code: 'jazzcash' }])).toEqual({
      amounts: { cash: 200000, jazzcash: 250000 },
      left: 0,
    });
  });

  it('a second part nobody typed in stays at 0', () => {
    expect(
      splitParts(rs(4500), [{ code: 'cash', typed: rs(1000) }, { code: 'raast' }, { code: 'card' }]),
    ).toEqual({ amounts: { cash: 100000, raast: 350000, card: 0 }, left: 0 });
  });

  it('typed amounts are never changed: what they leave, or go over by, is said', () => {
    const typed = (cash: number, card: number) =>
      splitParts(rs(4500), [
        { code: 'cash', typed: rs(cash) },
        { code: 'card', typed: rs(card) },
      ]);
    expect(typed(2000, 1000)).toEqual({ amounts: { cash: 200000, card: 100000 }, left: 150000 });
    expect(typed(4000, 1000)).toEqual({ amounts: { cash: 400000, card: 100000 }, left: -50000 });
    expect(typed(0, 4500)).toEqual({ amounts: { cash: 0, card: 450000 }, left: 0 });
  });

  it('typed over the bill, the rest is 0, never below', () => {
    expect(splitParts(rs(4500), [{ code: 'cash', typed: rs(5000) }, { code: 'card' }])).toEqual({
      amounts: { cash: 500000, card: 0 },
      left: -50000,
    });
  });
});
