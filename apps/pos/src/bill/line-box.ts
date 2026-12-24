import {
  discountedPrice,
  hasListPrice,
  parseQty,
  parseWholeAmount,
  setQty,
  setUnitPrice,
  sub,
  type Bill,
  type BillLine,
  type LineAmounts,
} from '@erp/domain';
import { plainAmount } from '@erp/ui';

import { formatQty } from './bill-state';

// A bill line's three boxes (W2-59 part B, D-169, POS spec §10): what they show, and what is typed in them comes to.
// The line keeps one unit price as before; the discount is another way to type it.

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
  /** What came off the whole line; empty when nothing did. */
  discount: string;
  /** The normal (list) price when this one is another; null otherwise, and for an item without one. */
  normal: string | null;
  /** How far below the normal price, at most one decimal; null when it isn't. */
  percent: string | null;
}

/** An amount in a box: grouped, without the currency. */
const grouped = (minor: number, { locale, minorUnits }: { locale: string; minorUnits: number }) =>
  new Intl.NumberFormat(locale, {
    minimumFractionDigits: minor % 10 ** minorUnits === 0 ? 0 : minorUnits,
    maximumFractionDigits: minorUnits,
  }).format(plainAmount(minor, minorUnits) as Intl.StringNumericLiteral);

export function lineTexts(
  line: BillLine,
  amounts: LineAmounts,
  money: { locale: string; minorUnits: number },
): LineTexts {
  const list = hasListPrice(line.list) ? line.list : null;
  const off = list === null ? 0 : sub(amounts.listAmount, amounts.amount);
  return {
    qty: formatQty(line.qty, money.locale),
    price: grouped(line.unitPrice, money),
    discount: off > 0 ? grouped(off, money) : '',
    normal: list !== null && line.unitPrice !== list ? grouped(list, money) : null,
    percent:
      off > 0
        ? new Intl.NumberFormat(money.locale, { style: 'percent', maximumFractionDigits: 1 }).format(
            off / amounts.listAmount,
          )
        : null,
  };
}

/**
 * The bill with what is typed in a box. An emptied quantity or price leaves the line as it is; an emptied discount
 * brings the normal price back. A value that changes nothing leaves the bill, and its approvals, untouched.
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
  const price =
    field === 'price'
      ? parseWholeAmount(typed, minorUnits)
      : line
        ? discountedPrice(line.list, line.qty, typed, minorUnits)
        : null;
  return price === null || price === line?.unitPrice ? bill : setUnitPrice(bill, lineId, price);
}
