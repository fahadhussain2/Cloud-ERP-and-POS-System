import type { BillLineView, BillPaymentView, BillView } from '@erp/contracts';

// The bill sheet's rules (W2-40, D-150): Bill details draws the bill as the counter printed it, so these copy the
// counter's printed bill (apps/pos/src/print/BillPrint.tsx; W2-27 D-139, W2-39 D-149, W2-23 D-131), on the API's
// BillView instead of the counter's document. The counter's code isn't changed (D-127); joining the two copies is for
// the task that prints the counter's bill from the back office. Money is integer minor units (rule 1).

/**
 * What came off a line's list price (D-139): only a sold line below its list. A line above its list, with no list
 * price, or returned shows the price charged and no discount: never a negative one.
 */
export function discountOf(l: BillLineView): number | null {
  return l.returned !== null || l.listPrice === null || l.lineDiscount <= 0 ? null : l.lineDiscount;
}

/** The Rate printed: the list price on a line with a discount, so Qty × Rate − Disc = Amount; else the price charged. */
export function rateOf(l: BillLineView): number {
  return discountOf(l) === null ? l.unitPrice : l.listPrice!;
}

/** The Disc column shows only on a bill with a line sold below its list. */
export function hasDisc(v: BillView): boolean {
  return v.lines.some((l) => discountOf(l) !== null);
}

export interface SheetTotals {
  /** The sold lines' Amounts and the Labour Charges charged. */
  subtotal: number;
  /** The returned lines and Labour Charges refunded (below 0), or null when there are none. */
  returned: number | null;
  /** The bill discount taken off (below 0), or null when there is none. */
  discount: number | null;
  rounding: number | null;
  tax: number | null;
  total: number;
}

export function sheetTotals(v: BillView): SheetTotals {
  const sold = v.lines.filter((l) => l.amount > 0).reduce((t, l) => t + l.amount, 0);
  const back = v.lines.filter((l) => l.returned !== null);
  const backAmount = back.reduce((t, l) => t + l.amount, 0);
  const charged = v.labour.filter((l) => l.amount > 0).reduce((t, l) => t + l.amount, 0);
  const refunded = v.labour.filter((l) => l.amount < 0).reduce((t, l) => t + l.amount, 0);
  const nonZero = (x: number) => (x === 0 ? null : x);
  return {
    subtotal: sold + charged,
    returned: back.length > 0 || refunded < 0 ? backAmount + refunded : null,
    discount: nonZero(-v.totals.billDiscount),
    rounding: nonZero(v.totals.rounding),
    tax: nonZero(v.totals.tax),
    total: v.totals.total,
  };
}

/** A payment's method, then its bank when the cashier chose one (W2-23): "Bank transfer · Bank: Meezan 3". */
export function methodLabel(p: BillPaymentView): string {
  return p.bank === null ? p.name : `${p.name} · ${p.bank}`;
}

/** The cash row's money: what was handed over (the amount itself when none was typed) and the change. */
export function cashOf(v: BillView): { received: number; change: number } | null {
  const cash = v.payments.find((p) => p.change !== null);
  return cash ? { received: cash.cashReceived ?? cash.amount, change: cash.change ?? 0 } : null;
}

export interface Refund {
  /** Due at the cash desk, credited to the customer's account, or refunded by its method. */
  kind: 'desk' | 'account' | 'method';
  /** The refund, above 0. */
  amount: number;
  method: string;
}

/** What happens to a refund, as the counter prints it under the payments. */
export function refundOf(v: BillView): Refund | null {
  const p = v.payments.find((x) => x.amount < 0);
  if (!p) return null;
  const kind = p.method === 'cash' ? 'desk' : p.method === 'on_account' ? 'account' : 'method';
  return { kind, amount: -p.amount, method: methodLabel(p) };
}
