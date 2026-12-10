import type { BillLineView, BillPaymentView, BillView } from '@erp/contracts';

// W2-40 (D-150): the sheet's rules, to be built after the tests.

function notBuilt(what: unknown): never {
  throw new Error(`W2-40: not built yet (${typeof what})`);
}

export const discountOf = (l: BillLineView): number | null => notBuilt(l);
export const rateOf = (l: BillLineView): number => notBuilt(l);
export const hasDisc = (v: BillView): boolean => notBuilt(v);
export interface SheetTotals {
  subtotal: number;
  returned: number | null;
  discount: number | null;
  rounding: number | null;
  tax: number | null;
  total: number;
}
export const sheetTotals = (v: BillView): SheetTotals => notBuilt(v);
export const methodLabel = (p: BillPaymentView): string => notBuilt(p);
export const cashOf = (v: BillView): { received: number; change: number } | null => notBuilt(v);
export interface Refund {
  kind: 'desk' | 'account' | 'method';
  amount: number;
  method: string;
}
export const refundOf = (v: BillView): Refund | null => notBuilt(v);
