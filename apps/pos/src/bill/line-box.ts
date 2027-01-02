import {
  hasListPrice,
  linePrice,
  mulQty,
  parseQty,
  parseWholeAmount,
  setLineDiscount,
  setLinePrice,
  setQty,
  shownLine,
  type Bill,
  type BillLine,
} from '@erp/domain';

import { amountText } from '../popup/amount-text';
import { formatQty } from './bill-state';

// A bill line's three boxes (W2-59 part B, D-169, POS spec §10): what they show, and what is typed in them comes to.
// The price and the discount stand apart (W2-79, D-188): a lower price is no discount, and a discount leaves the price.

export type BoxField = 'qty' | 'price' | 'discount';

/** What is being typed in a box, before it is kept. */
export interface BoxEdit {
  lineId: string;
  field: BoxField;
  text: string;
}

export interface LineTexts {
  qty: string;
  price: string;
  /** The discount typed on the whole line; empty when there is none. */
  discount: string;
  /** The normal (list) price when this one is another; null otherwise, and for an item without one. */
  normal: string | null;
  /** The discount's part of the line at its price, at most one decimal; null without one. */
  percent: string | null;
}

export function lineTexts(line: BillLine, money: { locale: string; minorUnits: number }): LineTexts {
  const list = hasListPrice(line.list) ? line.list : null;
  const price = linePrice(line);
  const { discount } = shownLine({ ...line, listPrice: line.list });
  return {
    qty: formatQty(line.qty, money.locale),
    price: amountText(price, money),
    discount: discount === null ? '' : amountText(discount, money),
    normal: list !== null && price !== list ? amountText(list, money) : null,
    percent:
      discount === null
        ? null
        : new Intl.NumberFormat(money.locale, { style: 'percent', maximumFractionDigits: 1 }).format(
            discount / mulQty(line.qty, price),
          ),
  };
}

/**
 * The bill with what is typed in a box. An emptied quantity or price leaves the line as it is; an emptied discount
 * takes the discount off and leaves the price. A value that changes nothing leaves the bill, and its approvals,
 * untouched.
 */
export function applyBox(bill: Bill, { lineId, field, text }: BoxEdit, minorUnits: number): Bill {
  // The boxes take digits only, so a comma is a group separator, wherever editing left it.
  const typed = text.replaceAll(',', '').trim();
  const line = bill.lines.find((l) => l.id === lineId);
  if (field === 'qty') {
    if (typed === '') return bill;
    const qty = parseQty(typed);
    return qty === line?.qty ? bill : setQty(bill, lineId, qty);
  }
  if (field === 'price' && typed === '') return bill;
  const next =
    field === 'price'
      ? setLinePrice(bill, lineId, parseWholeAmount(typed, minorUnits))
      : setLineDiscount(bill, lineId, typed, minorUnits);
  const to = next.lines.find((l) => l.id === lineId);
  return line && to && to.unitPrice === line.unitPrice && linePrice(to) === linePrice(line) ? bill : next;
}
