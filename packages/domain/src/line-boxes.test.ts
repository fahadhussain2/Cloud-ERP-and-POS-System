import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import boxCases from '../golden/line-boxes.json';
import {
  addLine,
  approve,
  billAmounts,
  changeTier,
  emptyBill,
  linePrice,
  pendingApprovals,
  setBillDiscount,
  setLineDiscount,
  setLinePrice,
  setQty,
  type Bill,
  type NewLine,
} from './bill';
import { runGolden, type GoldenFile } from './testing/golden';
import { money, type Money } from './money';
import { qty } from './quantity';
import { shownLine, shownTotals } from './shown-line';

// A line's price and its discount stand apart (W2-79, D-188): a lower price is only a price, a discount comes off the
// price in the box, and the approval still looks at what is paid.

type Op = { price: number } | { discount: string } | { qty: number } | { tier: number | null };

const ITEM = 'i1';
const LINE = 'l1';
const m = (v: number | null) => (v === null ? null : money(v));

const typed = (bill: Bill, op: Op): Bill => {
  if ('price' in op) return setLinePrice(bill, LINE, money(op.price));
  if ('discount' in op) return setLineDiscount(bill, LINE, op.discount, 2);
  if ('qty' in op) return setQty(bill, LINE, qty(op.qty));
  return changeTier(bill, 'another', { [ITEM]: m(op.tier) });
};
const start = (item: Omit<NewLine, 'itemId'>, pieces: number, price?: number): Bill =>
  addLine(
    emptyBill('s1', 'retail'),
    { ...item, itemId: ITEM },
    qty(pieces),
    LINE,
    price === undefined ? undefined : money(price),
  );

runGolden(
  boxCases as GoldenFile<{
    list: number | null;
    qty: number;
    allowsFraction: boolean;
    typed?: number;
    ops: Op[];
  }>,
  (i) => {
    const bill = i.ops.reduce(
      typed,
      start({ list: m(i.list), floor: null, allowsFraction: i.allowsFraction }, i.qty, i.typed),
    );
    const line = bill.lines[0]!;
    return {
      price: linePrice(line),
      discount: shownLine({ ...line, listPrice: line.list }).discount,
      unitPrice: line.unitPrice,
      amount: billAmounts(bill).total,
      rate: line.rate ?? null,
    };
  },
);

describe('what a line keeps of its two boxes', () => {
  const pads = { list: money(190000), floor: money(150000), allowsFraction: false };

  it('no rate where it says nothing new: the line stays the same byte for byte', () => {
    const plain = start(pads, 1000);
    expect('rate' in plain.lines[0]!).toBe(false);
    expect('rate' in setLineDiscount(plain, LINE, '100', 2).lines[0]!).toBe(false);
    const lower = setLinePrice(plain, LINE, money(170000));
    expect(lower.lines[0]!.rate).toBe(170000);
    expect(setLinePrice(lower, LINE, money(190000))).toEqual(plain);
    expect('rate' in setLinePrice(lower, LINE, money(190000)).lines[0]!).toBe(false);
  });

  it('the same item again joins only a line with nothing typed on it, not one a discount brought to the list price', () => {
    const above = setLineDiscount(setLinePrice(start(pads, 1000), LINE, money(200000)), LINE, '100', 2);
    expect(above.lines[0]!.unitPrice).toBe(190000);
    expect(addLine(above, { ...pads, itemId: ITEM }, qty(1000), 'l2').lines).toHaveLength(2);
    const back = setLineDiscount(setLineDiscount(start(pads, 1000), LINE, '100', 2), LINE, '', 2);
    expect(addLine(back, { ...pads, itemId: ITEM }, qty(1000), 'l2').lines).toHaveLength(1);
  });

  it('a line held before the update reads as it did: what it was below the list price is its discount', () => {
    const before = start(pads, 1000);
    const held: Bill = { ...before, lines: [{ ...before.lines[0]!, unitPrice: money(170000) }] };
    expect(linePrice(held.lines[0]!)).toBe(190000);
    // A new price keeps the Rs 200 in the discount box; emptied, only the price is left.
    const typedPrice = setLinePrice(held, LINE, money(180000));
    expect(typedPrice.lines[0]).toMatchObject({ rate: 180000, unitPrice: 160000 });
    expect(setLineDiscount(typedPrice, LINE, '', 2).lines[0]).toMatchObject({
      rate: 180000,
      unitPrice: 180000,
    });
  });
});

describe('the totals under the lines', () => {
  const pads = { itemId: ITEM, list: money(190000), floor: null, allowsFraction: false };

  it('take off only what was typed as a discount: a lower price and a higher one are in the subtotal', () => {
    let bill = addLine(emptyBill('s1', 'retail'), pads, qty(2000), 'lower', money(170000));
    bill = addLine(bill, { ...pads, itemId: 'i2' }, qty(1000), 'higher', money(200000));
    bill = setLineDiscount(addLine(bill, { ...pads, itemId: 'i3' }, qty(3000), LINE), LINE, '90', 2);
    expect(shownTotals(bill)).toEqual({ subtotal: 340000 + 200000 + 570000, lineDiscounts: 9000 });
    expect(shownTotals(emptyBill('s1', 'retail'))).toEqual({ subtotal: 0, lineDiscounts: 0 });
  });

  it('the subtotal less both discounts is the total', () => {
    const line = fc.record({
      list: fc.option(fc.integer({ min: 1, max: 5_000 })),
      price: fc.integer({ min: 1, max: 6_000 }),
      percent: fc.integer({ min: 0, max: 100 }),
      qty: fc.integer({ min: 1, max: 20_000 }),
    });
    fc.assert(
      fc.property(fc.array(line, { maxLength: 12 }), fc.integer({ min: 0, max: 100 }), (ls, share) => {
        let bill = emptyBill('s1', 'retail');
        ls.forEach((l, n) => {
          const item = { ...pads, itemId: `i${n}`, list: m(l.list === null ? null : l.list * 100) };
          bill = addLine(bill, { ...item, allowsFraction: true }, qty(l.qty), `l${n}`, money(l.price * 100));
          bill = setLineDiscount(bill, `l${n}`, `${l.percent}%`, 2);
        });
        bill = setBillDiscount(bill, money(Math.floor((billAmounts(bill).total * share) / 100)));
        const shown = shownTotals(bill);
        expect(shown.subtotal - shown.lineDiscounts - bill.billDiscount).toBe(billAmounts(bill).total);
        expect(shown.lineDiscounts).toBeGreaterThanOrEqual(0);
      }),
    );
  });
});

describe('the approval looks at what is paid, however it was typed', () => {
  const rupees = (min: number, max: number) => fc.integer({ min, max }).map((r) => money(r * 100));
  const item = fc.record({
    list: fc.option(rupees(1, 5_000)),
    floor: fc.option(rupees(0, 5_000)),
    pieces: fc.integer({ min: 1, max: 50 }),
  });

  it('needs what the same price typed alone needs', () => {
    fc.assert(
      fc.property(
        item,
        rupees(1, 6_000),
        fc.integer({ min: 0, max: 100 }),
        fc.boolean(),
        fc.integer({ min: 0, max: 10_000 }),
        ({ list, floor, pieces }, price, percent, discountFirst, limit) => {
          const plain = start({ list, floor, allowsFraction: false }, pieces * 1000, list ?? price);
          const off = `${percent}%`;
          const both = discountFirst
            ? // The discount keeps its rupees, so the price typed after it may be too low for it.
              (() => {
                const discounted = setLineDiscount(plain, LINE, off, 2);
                const d = (linePrice(discounted.lines[0]!) - discounted.lines[0]!.unitPrice) as Money;
                return setLinePrice(discounted, LINE, money(Math.max(price, d)));
              })()
            : setLineDiscount(setLinePrice(plain, LINE, price), LINE, off, 2);
          const paid = both.lines[0]!.unitPrice;
          const alone = setLinePrice(plain, LINE, paid);
          expect(alone.lines[0]!.unitPrice).toBe(paid);
          expect(pendingApprovals(both, limit)).toEqual(pendingApprovals(alone, limit));
          // Quantity × price − discount is the amount, in every mix.
          const shown = shownLine({ ...both.lines[0]!, listPrice: both.lines[0]!.list });
          expect(Math.round((both.lines[0]!.qty * shown.rate) / 1000) - (shown.discount ?? 0)).toBe(
            billAmounts(both).total,
          );
        },
      ),
    );
  });

  it('an approval holds while what is paid doesn’t go below it, whichever box changes', () => {
    const pads = { list: money(190000), floor: money(180000), allowsFraction: false };
    const by = { approvedBy: 'm1', reason: 'old_stock', note: null, at: '2027-01-02T10:00:00.000Z' } as const;
    const lower = setLinePrice(start(pads, 1000), LINE, money(170000));
    const approved = approve(lower, { lineId: LINE }, 10_000, by);
    expect(pendingApprovals(approved, 10_000)).toEqual([]);
    const further = setLineDiscount(approved, LINE, '50', 2);
    expect(further.lines[0]!.approval).toBeNull();
    expect(pendingApprovals(further, 10_000)).toHaveLength(1);
    const again = approve(further, { lineId: LINE }, 10_000, by);
    expect(setLineDiscount(again, LINE, '', 2).lines[0]!.approval).not.toBeNull();
    expect(setLinePrice(again, LINE, money(160000)).lines[0]!.approval).toBeNull();
  });
});
