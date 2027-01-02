import type { DomainError } from '@erp/domain';
import { addLine, emptyBill, money, qty, setLineDiscount, setLinePrice, type Bill } from '@erp/domain';
import { describe, expect, it } from 'vitest';

import { applyBox, lineTexts, type BoxField } from './line-box';

// What a line's boxes show and what is typed in them comes to (W2-59 part B, D-169; W2-79, D-188: the price and the
// discount stand apart). The rules are golden-tested in packages/domain; here, only what the counter adds to them.

const PKR = { locale: 'en-PK', minorUnits: 2 };
const pads = { itemId: 'i1', list: money(450000), floor: money(400000), allowsFraction: false };
const hose = { itemId: 'i2', list: money(20000), floor: money(18000), allowsFraction: true };
const bulb = { itemId: 'i3', list: null, floor: null, allowsFraction: false };
const bill = (item: typeof pads | typeof bulb, n: number, price?: number): Bill =>
  addLine(emptyBill('s1', 't1'), item, qty(n), 'l1', price === undefined ? undefined : money(price));
const typed = (b: Bill, field: BoxField, text: string) =>
  applyBox(b, { lineId: 'l1', field, text }, 2).lines[0]!;
const texts = (b: Bill) => lineTexts(b.lines[0]!, PKR);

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

  it('a lower price: the normal one crossed out, and no discount', () => {
    expect(texts(setLinePrice(bill(pads, 2000), 'l1', money(400000)))).toEqual({
      qty: '2',
      price: '4,000',
      discount: '',
      normal: '4,500',
      percent: null,
    });
  });

  it('a discount: what comes off the whole line and its percent, under the price it comes off', () => {
    expect(texts(setLineDiscount(bill(pads, 2000), 'l1', '1000', 2))).toEqual({
      qty: '2',
      price: '4,500',
      discount: '1,000',
      normal: null,
      percent: '11.1%',
    });
  });

  it('a discount off a lower price: the percent is of the price in the box', () => {
    const lower = setLinePrice(bill(pads, 2000), 'l1', money(400000));
    expect(texts(setLineDiscount(lower, 'l1', '800', 2))).toEqual({
      qty: '2',
      price: '4,000',
      discount: '800',
      normal: '4,500',
      percent: '10%',
    });
  });

  it('a price above the normal one: the normal price, and no discount', () => {
    expect(texts(setLinePrice(bill(pads, 1000), 'l1', money(460000)))).toMatchObject({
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
  it('sets the quantity, the price, or what the discount leaves to pay', () => {
    expect(typed(bill(pads, 1000), 'qty', '3').qty).toBe(3000);
    expect(typed(bill(pads, 1000), 'price', '4,200').unitPrice).toBe(420000);
    expect(typed(bill(pads, 2000), 'discount', '400').unitPrice).toBe(430000);
    expect(typed(bill(pads, 2000), 'discount', '10%').unitPrice).toBe(405000);
    // An item without a normal price has its typed one to discount.
    expect(typed(bill(bulb, 1000, 65000), 'discount', '50').unitPrice).toBe(60000);
  });

  it('a comma left where it was while the number changed is no mistake', () => {
    expect(typed(bill(pads, 1000), 'price', '4,2000').unitPrice).toBe(4200000);
  });

  it('nothing typed: the quantity and the price stay, and only the discount goes', () => {
    const b = setLineDiscount(setLinePrice(bill(pads, 2000), 'l1', money(400000)), 'l1', '200', 2);
    expect(typed(b, 'qty', ' ').qty).toBe(2000);
    expect(typed(b, 'price', '').unitPrice).toBe(390000);
    expect(typed(b, 'discount', '').unitPrice).toBe(400000);
  });

  it('the same again leaves the bill, and its approvals, untouched', () => {
    const b = setLineDiscount(setLinePrice(bill(pads, 2000), 'l1', money(400000)), 'l1', '200', 2);
    for (const [field, text] of [
      ['qty', '2'],
      ['price', '4,000'],
      ['discount', '200'],
      ['discount', '2.5%'],
    ] as const)
      expect(applyBox(b, { lineId: 'l1', field, text }, 2)).toBe(b);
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
    // A price below the discount on it.
    const off = setLineDiscount(bill(pads, 1000), 'l1', '500', 2);
    expect(() => typed(off, 'price', '400')).toThrow(expect.objectContaining({ code: 'discount_too_large' }));
  });
});
