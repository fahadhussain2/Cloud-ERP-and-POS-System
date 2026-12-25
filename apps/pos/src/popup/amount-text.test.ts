import type { Money } from '@erp/domain';
import { describe, expect, it } from 'vitest';

import { amountText, currencySign, groupTyped, readAmount } from './amount-text';

// The amounts in the pop-ups' boxes (W2-59 part C, D-169): grouped as they are typed, never while the cursor is inside
// the number, where a new comma would move it; anything that isn't plain digits stays as typed and is refused on Enter.

const PKR = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };

describe('groupTyped', () => {
  it('groups digits typed at the end', () => {
    expect(groupTyped('5000', 4, 'en-PK')).toBe('5,000');
    expect(groupTyped('5,0000', 6, 'en-PK')).toBe('50,000');
    expect(groupTyped('1,50', 4, 'en-PK')).toBe('150');
    expect(groupTyped('0', 1, 'en-PK')).toBe('0');
    expect(groupTyped('', 0, 'en-PK')).toBe('');
  });

  it('leaves the text alone while the cursor is inside it', () => {
    expect(groupTyped('15000', 2, 'en-PK')).toBe('15000');
  });

  it('leaves what isn’t plain digits as typed', () => {
    for (const text of ['4000.50', '-500', '12a', ',', '4 000'])
      expect(groupTyped(text, text.length, 'en-PK')).toBe(text);
  });

  it('leaves a locale that groups with another sign alone: the parser reads commas', () => {
    expect(groupTyped('5000', 4, 'de-DE')).toBe('5000');
  });
});

describe('readAmount', () => {
  it('an empty box, a whole amount, or neither', () => {
    expect(readAmount('  ', 2)).toEqual({ kind: 'empty' });
    expect(readAmount('4,500', 2)).toEqual({ kind: 'ok', value: 450000 });
    for (const text of ['4000.50', 'abc', '-500', '99999999999999999999'])
      expect(readAmount(text, 2)).toEqual({ kind: 'bad' });
  });
});

it('amountText and currencySign: an amount without its currency, and the currency alone', () => {
  expect(amountText(450000 as Money, PKR)).toBe('4,500');
  expect(currencySign(PKR)).toBe('Rs');
});
