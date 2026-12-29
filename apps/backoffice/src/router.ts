import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Screen addresses in the hash (W1-04 plan): a reload or the back button keeps your place, and the back-office host
// needs no server change. A dozen screens don't need a router library.

export type Route =
  | { screen: 'home' }
  | { screen: 'dashboard' }
  | { screen: 'reportsHome' }
  | { screen: 'trialBalance' }
  | { screen: 'profitLoss' }
  | { screen: 'balanceSheet' }
  | { screen: 'cashBook' }
  | { screen: 'dayBook' }
  | { screen: 'expensesReport' }
  | { screen: 'staff' }
  | { screen: 'person'; id: string }
  | { screen: 'counters' }
  | { screen: 'shopSettings' }
  /** AI connections (AIC-1): the address, the owner's switch, the connections. */
  | { screen: 'aiConnections' }
  /** The AI connector's sign-in and consent (D-133): outside the signed-in back office. */
  | { screen: 'connect' }
  | { screen: 'dayReconciliation' }
  | { screen: 'cashVariance' }
  | { screen: 'salesRegister' }
  | { screen: 'overridesReport' }
  | { screen: 'voidsReturns' }
  | { screen: 'stockReport' }
  | { screen: 'stockAt' }
  | { screen: 'stockMovement' }
  | { screen: 'stockLedger' }
  | { screen: 'reorder' }
  | { screen: 'deadStock' }
  | { screen: 'inventoryAnalysis' }
  | { screen: 'salesProfit' }
  | { screen: 'purchaseRegister' }
  | { screen: 'rates' }
  | { screen: 'salesOverTime' }
  | { screen: 'partnerLedger' }
  | { screen: 'statements' }
  | { screen: 'balanceTrend' }
  | { screen: 'overdue' }
  | { screen: 'overLimit' }
  | { screen: 'collections' }
  | { screen: 'userActivity' }
  | { screen: 'cashFlow' }
  | { screen: 'ageing' }
  | { screen: 'exceptions' }
  | { screen: 'trace'; number: string | null }
  | { screen: 'bills' }
  /** Held bills (W2-71, D-180): what waits on the counters, what was billed and what was deleted; and one of them. */
  | { screen: 'heldBills' }
  | { screen: 'heldBill'; id: string }
  | { screen: 'returns' }
  | { screen: 'bill'; number: string }
  /** Correct a bill (W2-50, D-159): a new version of a settled bill, by the owner or a manager. */
  | { screen: 'correctBill'; number: string }
  | { screen: 'items' }
  | { screen: 'item'; id: string }
  /** The item's edit page (W2-24): every field, one Save. */
  | { screen: 'itemEdit'; id: string }
  | { screen: 'newItem' }
  | { screen: 'categories' }
  | { screen: 'labels'; source: { receipt: string } | { items: string[] } | null }
  | { screen: 'customers' }
  | { screen: 'customer'; id: string }
  /** Sales › Fitters and a fitter's page (W2-39, D-149). */
  | { screen: 'fitters' }
  | { screen: 'fitter'; id: string }
  | { screen: 'suppliers' }
  | { screen: 'supplier'; id: string }
  | { screen: 'receipts' }
  | { screen: 'receipt'; id: string }
  | { screen: 'purchaseReturns' }
  | { screen: 'purchaseReturn'; id: string }
  | { screen: 'transfers' }
  | { screen: 'transfer'; id: string }
  | { screen: 'adjustments' }
  | { screen: 'adjustment'; id: string }
  | { screen: 'stockCard'; itemId: string | null }
  | { screen: 'transferNeeded' }
  | { screen: 'stockSettings' }
  /** Settings › Sales settings (W2-39, answer 5). */
  | { screen: 'salesSettings' }
  | { screen: 'customerPayments' }
  | { screen: 'supplierPayments' }
  | { screen: 'expenses' }
  | { screen: 'fundTransfers' }
  | { screen: 'vouchers' }
  /** `list`: the money list it belongs to (W2-21), so the menu lights it up. */
  | { screen: 'accountingDocument'; type: string; id: string; list: string }
  | { screen: 'voucher'; id: string }
  | { screen: 'periods' }
  | { screen: 'accounts' }
  | { screen: 'ledger'; id: string }
  | { screen: 'expenseCategories' }
  | { screen: 'bankAccounts' }
  | { screen: 'paymentMethods' };

export const href = {
  // The owner's dashboard (W2-06, D-118).
  dashboard: '#/dashboard',
  staff: '#/staff',
  person: (id: string) => `#/staff/${encodeURIComponent(id)}`,
  counters: '#/counters',
  shopSettings: '#/shop',
  aiConnections: '#/ai',
  dayReconciliation: '#/reports/day',
  cashVariance: '#/reports/variance',
  // The Reports home and the financial statements (W2-01, D-116); their filters follow a `?` (reportHref).
  reports: '#/reports',
  trialBalance: '#/reports/trial-balance',
  profitLoss: '#/reports/profit-loss',
  balanceSheet: '#/reports/balance-sheet',
  cashBook: '#/reports/cash-book',
  dayBook: '#/reports/day-book',
  expensesReport: '#/reports/expenses',
  // The W1-20 reports and support (D-110).
  salesRegister: '#/reports/sales',
  overridesReport: '#/reports/overrides',
  voidsReturns: '#/reports/voids',
  stockReport: '#/reports/stock',
  // The stock reports (W2-02).
  stockAt: '#/reports/stock-at',
  stockMovement: '#/reports/stock-movement',
  stockLedger: '#/reports/stock-ledger',
  reorder: '#/reports/reorder',
  deadStock: '#/reports/dead-stock',
  inventoryAnalysis: '#/reports/inventory-analysis',
  // The sales and purchase reports (W2-03).
  salesProfit: '#/reports/sales-profit',
  purchaseRegister: '#/reports/purchase-register',
  rates: '#/reports/rates',
  salesOverTime: '#/reports/sales-over-time',
  // The customer, supplier and control reports and the cash flow (W2-04).
  partnerLedger: '#/reports/partner-ledger',
  statements: '#/reports/statements',
  balanceTrend: '#/reports/balance-trend',
  overdue: '#/reports/overdue',
  overLimit: '#/reports/over-limit',
  collections: '#/reports/collections',
  userActivity: '#/reports/user-activity',
  cashFlow: '#/reports/cash-flow',
  ageing: '#/reports/ageing',
  exceptions: '#/reports/exceptions',
  trace: (number?: string) => (number ? `#/support/trace/${encodeURIComponent(number)}` : '#/support/trace'),
  items: '#/catalog',
  item: (id: string) => `#/catalog/items/${encodeURIComponent(id)}`,
  itemEdit: (id: string) => `#/catalog/items/${encodeURIComponent(id)}/edit`,
  newItem: '#/catalog/new',
  categories: '#/catalog/categories',
  labels: '#/catalog/labels',
  /** A posted goods receipt's labels, by its id or number. */
  receiptLabels: (ref: string) => `#/catalog/labels/receipt/${encodeURIComponent(ref)}`,
  /** A relabel of the items picked on the items screen. */
  itemLabels: (ids: readonly string[]) => `#/catalog/labels/items/${ids.map(encodeURIComponent).join(',')}`,
  customers: '#/sales/customers',
  /** The sales documents as lists (W2-11, D-126). */
  bills: '#/sales/bills',
  heldBills: '#/sales/held-bills',
  heldBill: (id: string) => `#/sales/held-bills/${encodeURIComponent(id)}`,
  returns: '#/sales/returns',
  /** A bill's or a return's details (W2-10, D-125), by its number. */
  bill: (number: string) => `#/sales/bills/${encodeURIComponent(number)}`,
  correctBill: (number: string) => `#/sales/bills/${encodeURIComponent(number)}/correct`,
  customer: (id: string) => `#/sales/customers/${encodeURIComponent(id)}`,
  fitters: '#/sales/fitters',
  fitter: (id: string) => `#/sales/fitters/${encodeURIComponent(id)}`,
  salesSettings: '#/sales/settings',
  suppliers: '#/purchasing/suppliers',
  supplier: (id: string) => `#/purchasing/suppliers/${encodeURIComponent(id)}`,
  receipts: '#/purchasing/receipts',
  /** `new` for a new receipt. */
  receipt: (id: string) => `#/purchasing/receipts/${encodeURIComponent(id)}`,
  purchaseReturns: '#/purchasing/returns',
  /** `new`, or `new-<receipt id>` for a return from that receipt. */
  purchaseReturn: (id: string) => `#/purchasing/returns/${encodeURIComponent(id)}`,
  transfers: '#/stock/transfers',
  /** `new`, or `needed` for a Godown → Shop transfer of what Transfer needed lists. */
  transfer: (id: string) => `#/stock/transfers/${encodeURIComponent(id)}`,
  adjustments: '#/stock/adjustments',
  /** `new` for a new adjustment. */
  adjustment: (id: string) => `#/stock/adjustments/${encodeURIComponent(id)}`,
  stockCards: '#/stock/card',
  stockCard: (itemId: string) => `#/stock/card/${encodeURIComponent(itemId)}`,
  transferNeeded: '#/stock/needed',
  stockSettings: '#/stock/settings',
  /** The money documents' own pages (W2-21, D-129); the old `#/accounting/money` opens Customer payments. */
  customerPayments: '#/sales/payments',
  supplierPayments: '#/purchasing/payments',
  expenses: '#/accounting/expenses',
  fundTransfers: '#/accounting/transfers',
  vouchers: '#/accounting/vouchers',
  /**
   * A money document's details. A desk's cash movement may be in three lists (an expense, a supplier payment, a
   * transfer), so its link says which (`list`).
   */
  accountingDocument: (type: string, id: string, list?: string) =>
    `#/accounting/documents/${encodeURIComponent(type)}/${encodeURIComponent(id)}${
      type === 'cash_movement' && list ? `?in=${encodeURIComponent(list)}` : ''
    }`,
  /** `new` for a new voucher. */
  voucher: (id: string) => `#/accounting/vouchers/${encodeURIComponent(id)}`,
  periods: '#/accounting/periods',
  accounts: '#/accounting/accounts',
  ledger: (id: string) => `#/accounting/accounts/${encodeURIComponent(id)}`,
  expenseCategories: '#/accounting/categories',
  bankAccounts: '#/accounting/banks',
  paymentMethods: '#/accounting/payment-methods',
} as const;

/** A screen's address with its filters (W2-01 plan, owner answer 6), e.g. a report's period. */
export function withQuery(base: string, query: Record<string, string | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) q.set(k, v);
  const text = q.toString();
  return text ? `${base}?${text}` : base;
}

/** The filters after the `?` of an address (the hash), if any. */
export function queryOf(hash: string): URLSearchParams {
  const at = hash.indexOf('?');
  return new URLSearchParams(at < 0 ? '' : hash.slice(at + 1));
}

/** The money list a document belongs to (W2-21): its own kind's; a desk collection's is customer payments. */
function listOf(type: string, hash: string): string {
  if (type === 'payment') return 'customer_receipt';
  if (type === 'cash_movement') return queryOf(hash).get('in') ?? 'expense';
  return type;
}

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('?')[0]!.split('/').filter(Boolean);
  if (parts[0] === 'dashboard' && parts.length === 1) return { screen: 'dashboard' };
  if (parts[0] === 'staff' && parts[1]) return { screen: 'person', id: decodeURIComponent(parts[1]) };
  if (parts[0] === 'staff') return { screen: 'staff' };
  if (parts[0] === 'counters') return { screen: 'counters' };
  if (parts[0] === 'shop' && parts.length === 1) return { screen: 'shopSettings' };
  if (parts[0] === 'ai' && parts.length === 1) return { screen: 'aiConnections' };
  if (parts[0] === 'connect' && parts.length === 1) return { screen: 'connect' };
  if (parts[0] === 'reports' && parts.length === 1) return { screen: 'reportsHome' };
  if (parts[0] === 'reports' && parts[1] === 'trial-balance') return { screen: 'trialBalance' };
  if (parts[0] === 'reports' && parts[1] === 'profit-loss') return { screen: 'profitLoss' };
  if (parts[0] === 'reports' && parts[1] === 'balance-sheet') return { screen: 'balanceSheet' };
  if (parts[0] === 'reports' && parts[1] === 'cash-book') return { screen: 'cashBook' };
  if (parts[0] === 'reports' && parts[1] === 'day-book') return { screen: 'dayBook' };
  if (parts[0] === 'reports' && parts[1] === 'expenses') return { screen: 'expensesReport' };
  if (parts[0] === 'reports' && parts[1] === 'day') return { screen: 'dayReconciliation' };
  if (parts[0] === 'reports' && parts[1] === 'variance') return { screen: 'cashVariance' };
  if (parts[0] === 'reports' && parts[1] === 'sales') return { screen: 'salesRegister' };
  if (parts[0] === 'reports' && parts[1] === 'overrides') return { screen: 'overridesReport' };
  if (parts[0] === 'reports' && parts[1] === 'voids') return { screen: 'voidsReturns' };
  if (parts[0] === 'reports' && parts[1] === 'stock') return { screen: 'stockReport' };
  if (parts[0] === 'reports' && parts[1] === 'stock-at') return { screen: 'stockAt' };
  if (parts[0] === 'reports' && parts[1] === 'stock-movement') return { screen: 'stockMovement' };
  if (parts[0] === 'reports' && parts[1] === 'stock-ledger') return { screen: 'stockLedger' };
  if (parts[0] === 'reports' && parts[1] === 'reorder') return { screen: 'reorder' };
  if (parts[0] === 'reports' && parts[1] === 'dead-stock') return { screen: 'deadStock' };
  if (parts[0] === 'reports' && parts[1] === 'inventory-analysis') return { screen: 'inventoryAnalysis' };
  if (parts[0] === 'reports' && parts[1] === 'sales-profit') return { screen: 'salesProfit' };
  if (parts[0] === 'reports' && parts[1] === 'purchase-register') return { screen: 'purchaseRegister' };
  if (parts[0] === 'reports' && parts[1] === 'rates') return { screen: 'rates' };
  if (parts[0] === 'reports' && parts[1] === 'sales-over-time') return { screen: 'salesOverTime' };
  if (parts[0] === 'reports' && parts[1] === 'partner-ledger') return { screen: 'partnerLedger' };
  if (parts[0] === 'reports' && parts[1] === 'statements') return { screen: 'statements' };
  if (parts[0] === 'reports' && parts[1] === 'balance-trend') return { screen: 'balanceTrend' };
  if (parts[0] === 'reports' && parts[1] === 'overdue') return { screen: 'overdue' };
  if (parts[0] === 'reports' && parts[1] === 'over-limit') return { screen: 'overLimit' };
  if (parts[0] === 'reports' && parts[1] === 'collections') return { screen: 'collections' };
  if (parts[0] === 'reports' && parts[1] === 'user-activity') return { screen: 'userActivity' };
  if (parts[0] === 'reports' && parts[1] === 'cash-flow') return { screen: 'cashFlow' };
  if (parts[0] === 'reports' && parts[1] === 'ageing') return { screen: 'ageing' };
  if (parts[0] === 'reports' && parts[1] === 'exceptions') return { screen: 'exceptions' };
  if (parts[0] === 'support' && parts[1] === 'trace')
    return { screen: 'trace', number: parts[2] ? decodeURIComponent(parts[2]) : null };
  if (parts[0] === 'catalog' && parts[1] === 'items' && parts[2])
    return parts[3] === 'edit'
      ? { screen: 'itemEdit', id: decodeURIComponent(parts[2]) }
      : { screen: 'item', id: decodeURIComponent(parts[2]) };
  if (parts[0] === 'catalog' && parts[1] === 'new') return { screen: 'newItem' };
  if (parts[0] === 'catalog' && parts[1] === 'categories') return { screen: 'categories' };
  if (parts[0] === 'catalog' && parts[1] === 'labels') {
    if (parts[2] === 'receipt' && parts[3])
      return { screen: 'labels', source: { receipt: decodeURIComponent(parts[3]) } };
    if (parts[2] === 'items' && parts[3])
      return {
        screen: 'labels',
        source: { items: parts[3].split(',').filter(Boolean).map(decodeURIComponent) },
      };
    return { screen: 'labels', source: null };
  }
  if (parts[0] === 'catalog') return { screen: 'items' };
  if (parts[0] === 'sales' && parts[1] === 'bills' && parts[2] && parts[3] === 'correct')
    return { screen: 'correctBill', number: decodeURIComponent(parts[2]) };
  if (parts[0] === 'sales' && parts[1] === 'bills' && parts[2])
    return { screen: 'bill', number: decodeURIComponent(parts[2]) };
  if (parts[0] === 'sales' && parts[1] === 'bills') return { screen: 'bills' };
  if (parts[0] === 'sales' && parts[1] === 'held-bills')
    return parts[2] ? { screen: 'heldBill', id: decodeURIComponent(parts[2]) } : { screen: 'heldBills' };
  if (parts[0] === 'sales' && parts[1] === 'returns') return { screen: 'returns' };
  if (parts[0] === 'sales' && parts[1] === 'payments') return { screen: 'customerPayments' };
  if (parts[0] === 'purchasing' && parts[1] === 'payments') return { screen: 'supplierPayments' };
  if (parts[0] === 'sales' && parts[1] === 'customers' && parts[2])
    return { screen: 'customer', id: decodeURIComponent(parts[2]) };
  if (parts[0] === 'sales' && parts[1] === 'customers') return { screen: 'customers' };
  if (parts[0] === 'sales' && parts[1] === 'fitters' && parts[2])
    return { screen: 'fitter', id: decodeURIComponent(parts[2]) };
  if (parts[0] === 'sales' && parts[1] === 'fitters') return { screen: 'fitters' };
  if (parts[0] === 'sales' && parts[1] === 'settings') return { screen: 'salesSettings' };
  if (parts[0] === 'purchasing' && parts[1] === 'suppliers' && parts[2])
    return { screen: 'supplier', id: decodeURIComponent(parts[2]) };
  if (parts[0] === 'purchasing' && parts[1] === 'suppliers') return { screen: 'suppliers' };
  if (parts[0] === 'purchasing' && parts[1] === 'receipts' && parts[2])
    return { screen: 'receipt', id: decodeURIComponent(parts[2]) };
  if (parts[0] === 'purchasing' && parts[1] === 'receipts') return { screen: 'receipts' };
  if (parts[0] === 'purchasing' && parts[1] === 'returns' && parts[2])
    return { screen: 'purchaseReturn', id: decodeURIComponent(parts[2]) };
  if (parts[0] === 'purchasing' && parts[1] === 'returns') return { screen: 'purchaseReturns' };
  if (parts[0] === 'stock' && parts[1] === 'transfers' && parts[2])
    return { screen: 'transfer', id: decodeURIComponent(parts[2]) };
  if (parts[0] === 'stock' && parts[1] === 'transfers') return { screen: 'transfers' };
  if (parts[0] === 'stock' && parts[1] === 'adjustments' && parts[2])
    return { screen: 'adjustment', id: decodeURIComponent(parts[2]) };
  if (parts[0] === 'stock' && parts[1] === 'adjustments') return { screen: 'adjustments' };
  if (parts[0] === 'stock' && parts[1] === 'card')
    return { screen: 'stockCard', itemId: parts[2] ? decodeURIComponent(parts[2]) : null };
  if (parts[0] === 'stock' && parts[1] === 'needed') return { screen: 'transferNeeded' };
  if (parts[0] === 'stock' && parts[1] === 'settings') return { screen: 'stockSettings' };
  if (parts[0] === 'accounting') {
    if (parts[1] === 'documents' && parts[2] && parts[3]) {
      const type = decodeURIComponent(parts[2]);
      return {
        screen: 'accountingDocument',
        type,
        id: decodeURIComponent(parts[3]),
        list: listOf(type, hash),
      };
    }
    if (parts[1] === 'vouchers' && parts[2]) return { screen: 'voucher', id: decodeURIComponent(parts[2]) };
    if (parts[1] === 'vouchers') return { screen: 'vouchers' };
    if (parts[1] === 'expenses') return { screen: 'expenses' };
    if (parts[1] === 'transfers') return { screen: 'fundTransfers' };
    if (parts[1] === 'periods') return { screen: 'periods' };
    if (parts[1] === 'accounts' && parts[2]) return { screen: 'ledger', id: decodeURIComponent(parts[2]) };
    if (parts[1] === 'accounts') return { screen: 'accounts' };
    if (parts[1] === 'categories') return { screen: 'expenseCategories' };
    if (parts[1] === 'banks') return { screen: 'bankAccounts' };
    if (parts[1] === 'payment-methods') return { screen: 'paymentMethods' };
    // Money (W1-19) gave way to the five pages (W2-21): its address, and any other, opens Customer payments.
    return { screen: 'customerPayments' };
  }
  return { screen: 'home' };
}

// A form with unsaved changes holds the page (W2-24, question 1): going to another address asks first. The address
// is put back at once (the browser has no way to refuse a hash change) and the form asks; Discard goes on.
let holding: ((to: string) => boolean) | null = null;

/** The current screen, following the address; held while a form has unsaved changes. */
export function useRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);
  const shown = useRef(hash);
  useEffect(() => {
    const follow = () => {
      const to = window.location.hash;
      if (to !== shown.current && holding?.(to)) {
        const { pathname, search } = window.location;
        window.history.replaceState(window.history.state, '', `${pathname}${search}${shown.current}`);
        return;
      }
      shown.current = to;
      setHash(to);
    };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  return parseHash(hash);
}

/**
 * For a form (W2-24): while `dirty`, leaving asks first — another address (a link, the menu, Back) opens the
 * question with `asking` = where to; closing the tab gets the browser's own question. `leave(to)` goes without asking
 * (after a save, or Discard); `ask(to)` asks first when there are changes (Cancel).
 */
export function useLeaveGuard(dirty: boolean) {
  const [asking, setAsking] = useState<string | null>(null);
  const state = useRef({ dirty, leaving: false });
  useLayoutEffect(() => {
    state.current.dirty = dirty;
  }, [dirty]);
  useEffect(() => {
    const hold = (to: string) => {
      if (!state.current.dirty || state.current.leaving) return false;
      setAsking(to);
      return true;
    };
    holding = hold;
    return () => {
      if (holding === hold) holding = null;
    };
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const leave = (to: string) => {
    state.current.leaving = true;
    setAsking(null);
    window.location.hash = to;
  };
  return {
    asking,
    stay: () => setAsking(null),
    leave,
    ask: (to: string) => (state.current.dirty ? setAsking(to) : leave(to)),
  };
}

/** Goes to another screen (the address changes, the route follows), with a refusal for it to show when it opens. */
export function navigate(to: string, refusal?: string): void {
  carried = refusal === undefined ? null : { to, text: refusal };
  window.location.hash = to;
}

// A document screen opens afresh after a save: a new draft at its own address, an existing one when it reloads.
// A refusal shown just before would be lost, so it is kept here for the screen at that address, read once.
// Going anywhere else drops it.
let carried: { to: string; text: string } | null = null;

/** Keeps a refusal for the screen at `to`, which shows it when it next opens. */
export function carry(to: string, text: string): void {
  carried = { to, text };
}

/** The refusal kept for the screen at `to`, once; null when there is none. */
export function takeCarried(to: string): string | null {
  if (carried?.to !== to) return null;
  const { text } = carried;
  carried = null;
  return text;
}
