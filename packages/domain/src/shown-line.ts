import { billAmounts, linePrice, type Bill } from './bill';
import { add, money, mulQty, sub, sum, type Money } from './money';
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
  const [qty, paid] = [line.qty as Qty, line.unitPrice as Money];
  const rate = linePrice({
    list: line.listPrice as Money | null,
    unitPrice: paid,
    rate: line.rate as Money | null | undefined,
  });
  // A returned line shows its refund per piece; it has no discount of its own.
  const discount = qty > 0 ? sub(mulQty(qty, rate), mulQty(qty, paid)) : money(0);
  return discount > 0 ? { rate, discount } : { rate: paid, discount: null };
}

/**
 * The counter's totals over the lines (W2-79, D-188): the lines at their prices, and the discounts typed on them. Less
 * both discounts, the lines' and the bill's, the subtotal is the bill's total. A lower or higher price is a price, so
 * it is in the subtotal.
 */
export function shownTotals(bill: Bill): { subtotal: Money; lineDiscounts: Money } {
  const lineDiscounts = sum(
    bill.lines.map((l) => shownLine({ ...l, listPrice: l.list }).discount ?? money(0)),
  );
  return { subtotal: add(sum(billAmounts(bill).lines.map((a) => a.amount)), lineDiscounts), lineDiscounts };
}
