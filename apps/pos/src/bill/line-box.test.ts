import type { DomainError } from '@erp/domain';
import { addLine, billAmounts, emptyBill, money, qty, setUnitPrice, type Bill } from '@erp/domain';
import { describe, expect, it } from 'vitest';

import { applyBox, lineTexts, type BoxField } from './line-box';

// What a line's boxes show and what is typed in them comes to (W2-59 part B, D-169). The rules are golden-tested in
// packages/domain; here, only what the counter adds to them.

const PKR = { locale: 'en-PK', minorUnits: 2 };
const pads = { itemId: 'i1', list: money(450000), floor: money(400000), allowsFraction: false };
const hose = { itemId: 'i2', list: money(20000), floor: money(18000), allowsFraction: true };
const bulb = { itemId: 'i3', list: null, floor: null, allowsFraction: false };
const bill = (item: typeof pads | typeof bulb, n: number, price?: number): Bill =>
  addLine(emptyBill('s1', 't1'), item, qty(n), 'l1', price === undefined ? undefined : money(price));
const typed = (b: Bill, field: BoxField, text: string) =>
  applyBox(b, { lineId: 'l1', field, text }, 2).lines[0]!;
const texts = (b: Bill) => lineTexts(b.lines[0]!, billAmounts(b).lines[0]!, PKR);

describe('what a line’s boxes show', () => {
  it('at the list price: no discount, nothing crossed out', () => {
    expect(texts(bill(pads, 2000))).toEqual({
      qty: '2',
      price: '4,500',
      discount: '',
      normal: null,
      percent: null,
    });
  });

  it('below it: the discount of the whole line, its percent, and the normal price', () => {
    expect(texts(setUnitPrice(bill(pads, 2000), 'l1', money(400000)))).toEqual({
      qty: '2',
      price: '4,000',
      discount: '1,000',
      normal: '4,500',
      percent: '11.1%',
    });
  });

  it('above it: the normal price, and no discount', () => {
    expect(texts(setUnitPrice(bill(pads, 1000), 'l1', money(460000)))).toMatchObject({
      price: '4,600',
      discount: '',
      normal: '4,500',
      percent: null,
    });
  });

  it('a fraction and a price with paisa as they are; no normal price where the item has none', () => {
    expect(texts(bill(hose, 1500)).qty).toBe('1.5');
    expect(texts(bill({ ...pads, list: money(125050) }, 1000)).price).toBe('1,250.50');
    expect(texts(bill(bulb, 1000, 65000))).toMatchObject({ price: '650', discount: '', normal: null });
  });
});

describe('what is typed in a box', () => {
  it('sets the quantity, the price, or the price the discount comes to', () => {
    expect(typed(bill(pads, 1000), 'qty', '3').qty).toBe(3000);
    expect(typed(bill(pads, 1000), 'price', '4,200').unitPrice).toBe(420000);
    expect(typed(bill(pads, 2000), 'discount', '400').unitPrice).toBe(430000);
    expect(typed(bill(pads, 2000), 'discount', '10%').unitPrice).toBe(405000);
  });

  it('a comma left where it was while the number changed is no mistake', () => {
    expect(typed(bill(pads, 1000), 'price', '4,2000').unitPrice).toBe(4200000);
  });

  it('nothing typed: the quantity and the price stay, and the discount goes', () => {
    const b = setUnitPrice(bill(pads, 2000), 'l1', money(400000));
    expect(typed(b, 'qty', ' ').qty).toBe(2000);
    expect(typed(b, 'price', '').unitPrice).toBe(400000);
    expect(typed(b, 'discount', '').unitPrice).toBe(450000);
  });

  it('breaks the same rules as before', () => {
    const code = (field: BoxField, text: string) => {
      try {
        typed(bill(pads, 1000), field, text);
        return null;
      } catch (err) {
        return (err as DomainError).code;
      }
    };
    expect(code('qty', '1.5')).toBe('invalid_quantity');
    expect(code('qty', '0')).toBe('invalid_quantity');
    expect(code('price', '4200.50')).toBe('too_many_decimals');
    expect(code('discount', '4501')).toBe('discount_too_large');
  });
});
