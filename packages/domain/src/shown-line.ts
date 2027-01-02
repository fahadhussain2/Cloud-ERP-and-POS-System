import { hasListPrice } from './bill';
import { money, mulQty, sub, type Money } from './money';
import type { Qty } from './quantity';

// What a sold line shows as its rate and its discount (W2-79, D-188). `unitPrice` is what was paid for a piece, after
// every discount typed on the line, and everything that counts money reads only that. How the line reads is this one
// rule's: the counter, the paper, the pick list, Bill details and the reports ask it.

/** A line's prices as a bill, its document or the server's answer has them. */
export interface LinePrices {
  qty: number;
  listPrice: number | null;
  /** What was paid for a piece. */
  unitPrice: number;
  /**
   * The price before the typed discount, on a line where that says more than the rule of before (D-139): a lower price
   * without a discount, or a discount off a changed price. Absent or null on every other line and every bill from
   * before.
   */
  rate?: number | null | undefined;
}

export interface ShownLine {
  rate: Money;
  /** Off the whole line; null when nothing came off. Quantity × rate − discount is the amount. */
  discount: Money | null;
}

export function shownLine(line: LinePrices): ShownLine {
  const [qty, paid, list] = [line.qty as Qty, line.unitPrice as Money, line.listPrice as Money | null];
  const rate = (line.rate as Money | null | undefined) ?? (hasListPrice(list) && list > paid ? list : paid);
  // A returned line shows its refund per piece; it has no discount of its own.
  const discount = qty > 0 ? sub(mulQty(qty, rate), mulQty(qty, paid)) : money(0);
  return discount > 0 ? { rate, discount } : { rate: paid, discount: null };
}
