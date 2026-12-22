import { href, withQuery } from '../../router';

// Drill-down (W2-01 plan): every figure opens the lines behind it, and every line its document.

/** Where a journal line's document opens in the back office: its own screen; a bill, its details (W2-10, D-125). */
export function documentHref(type: string, id: string, number: string | null): string | null {
  if (['customer_receipt', 'expense', 'fund_transfer', 'supplier_payment', 'journal_voucher'].includes(type))
    return href.accountingDocument(type, id);
  if (type === 'goods_receipt' || type === 'receipt_amendment') return href.receipt(id);
  if (type === 'purchase_return' || type === 'return_amendment') return href.purchaseReturn(id);
  if (type === 'stock_transfer' || type === 'stock_transfer_receipt') return href.transfer(id);
  if (type === 'stock_adjustment') return href.adjustment(id);
  // A bill's or a return's correction (W2-50, W2-54) is its new version: it opens as a bill.
  if ((type === 'sale' || type === 'sale_correction' || type === 'return_correction') && number)
    return href.bill(number);
  // A void's number is the void's, not a bill's: it opens the bill's trace (PLT-12).
  if (type === 'sales_void' && number) return href.trace(number);
  return null;
}

/** An account's ledger for a period. */
export const ledgerHref = (accountId: string, from: string, to: string) =>
  withQuery(href.ledger(accountId), { from, to });
