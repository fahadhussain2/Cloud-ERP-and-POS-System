import {
  billAmounts,
  labourOf,
  labourRefundTotal,
  labourTotal,
  pendingApprovals,
  pendingLabour,
  returnTotal,
  type Bill,
} from './bill';
import { money, sub, sum, type Money } from './money';
import { saleTotal } from './sale-document';

// What a bill's paper says in figures before it is paid (W2-73, D-182): the pick list with prices and the back office's
// held bill. A finished bill prints the same ones off its document (D-139, D-149); a golden test holds the two together.

/** A sold line, as the bill prints it: its rate, what came off it, its amount. */
export interface LineFigures {
  id: string;
  /** The list price when the part was sold below it, else the price it was sold at. */
  rate: Money;
  /** Off the whole line; null when nothing came off. */
  discount: Money | null;
  /** Before any share of the bill's discount, which stands on a row of its own. */
  amount: Money;
}

export interface BillFigures {
  /** In bill order. */
  lines: LineFigures[];
  labour: { id: string; fitterId: string; amount: Money }[];
  /** The lines and the Labour Charges together. */
  subtotal: Money;
  /** What an exchange gives back, parts and Labour Charges: 0 or below. */
  returned: Money;
  /** The bill's own discount: 0 or below. */
  discount: Money;
  rounding: Money;
  total: Money;
}

/** Taken from the total: 0 or below, and never −0. */
const off = (amount: Money) => sub(money(0), amount);

export function billFigures(bill: Bill, increment: Money): BillFigures {
  const lines = billAmounts(bill).lines.map((a, i): LineFigures => {
    const line = bill.lines[i]!;
    const discount = sub(a.listAmount, a.amount);
    // Something came off a list price, so it has one.
    return discount > 0
      ? { id: a.id, rate: line.list!, discount, amount: a.amount }
      : { id: a.id, rate: line.unitPrice, discount: null, amount: a.amount };
  });
  const { rounding, total } = saleTotal(bill, increment);
  return {
    lines,
    labour: labourOf(bill).map(({ id, fitterId, amount }) => ({ id, fitterId, amount })),
    subtotal: sum([...lines.map((l) => l.amount), labourTotal(bill)]),
    returned: off(sum([returnTotal(bill), labourRefundTotal(bill)])),
    discount: off(bill.billDiscount),
    rounding,
    total,
  };
}

/** May its prices be printed? Not while a price, a discount or a Labour Charge still waits for an approval. */
export const pricesApproved = (bill: Bill, limits: { maxDiscountBp: number; labourLimit: Money }): boolean =>
  pendingApprovals(bill, limits.maxDiscountBp).length === 0 &&
  pendingLabour(bill, limits.labourLimit).length === 0;
