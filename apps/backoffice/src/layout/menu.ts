import {
  ChartColumn,
  LayoutDashboard,
  Landmark,
  Package,
  SlidersHorizontal,
  Tag,
  Truck,
  Users,
  type LucideIcon,
} from 'lucide-react';

import { ANY_REPORT, REPORT_SCREENS, reportOf } from '../reports/catalog';
import { href, type Route } from '../router';

// The back office's menu (W1-04, regrouped by W1-28): seven groups, the setup screens together under Settings at the
// foot. It lists only screens that exist and that this person may open (W1-04 owner answer 4); each later task adds
// its entry here. Addresses and permissions are the screens' own and don't change with the grouping.

export interface MenuItem {
  key:
    | 'dashboard'
    | 'staff'
    | 'counters'
    | 'shopSettings'
    | 'aiConnections'
    | 'reports'
    | 'items'
    | 'categories'
    | 'labels'
    | 'customers'
    | 'fitters'
    | 'bills'
    | 'heldBills'
    | 'returns'
    | 'suppliers'
    | 'receipts'
    | 'purchaseReturns'
    | 'transfers'
    | 'adjustments'
    | 'stockCard'
    | 'transferNeeded'
    | 'salesSettings'
    | 'stockSettings'
    | 'customerPayments'
    | 'supplierPayments'
    | 'expenses'
    | 'fundTransfers'
    | 'vouchers'
    | 'periods'
    | 'accounts'
    | 'expenseCategories'
    | 'bankAccounts'
    | 'paymentMethods';
  href: string;
  /** Any of these permissions opens the screen. */
  needs: readonly string[];
  /** Routes that light this entry up. */
  screens: readonly Route['screen'][];
  /** A money document's details light up the entry of the list it belongs to (W2-21). */
  list?: string;
}

/** Whoever opened Money opens each money page (W2-21, D-129). */
const MONEY_NEEDS = [
  'acc.receipt.create',
  'acc.payment.create',
  'acc.expense.create',
  'acc.journal.post',
  'acc.period.close',
  'reports.financial',
] as const;

export type GroupKey =
  'dashboard' | 'sales' | 'catalog' | 'purchasing' | 'stock' | 'accounting' | 'reports' | 'settings';

export interface MenuGroup {
  group: GroupKey;
  icon: LucideIcon;
  items: readonly MenuItem[];
}

export const MENU: readonly MenuGroup[] = [
  {
    // The owner's dashboard (W2-06, D-118): the first row, and so the owner's first screen after sign-in (D-114's
    // rule). Only the owner holds dashboard.view; everyone else's menu is unchanged.
    group: 'dashboard',
    icon: LayoutDashboard,
    items: [{ key: 'dashboard', href: href.dashboard, needs: ['dashboard.view'], screens: ['dashboard'] }],
  },
  {
    // Customers (W1-22, D-109): who buys on account, at which tier, and what they owe. One entry, so a direct link.
    group: 'sales',
    icon: Users,
    items: [
      {
        key: 'customers',
        href: href.customers,
        needs: ['cust.edit', 'cust.terms.edit'],
        screens: ['customers', 'customer'],
      },
      // The fitters whose Labour Charges go on bills (W2-39, D-149): the owner and the manager (answer 3).
      { key: 'fitters', href: href.fitters, needs: ['fitters.edit'], screens: ['fitters', 'fitter'] },
      // The sales documents as lists (W2-11, D-126), each row opening its details (W2-10): anyone who reads the reports.
      { key: 'bills', href: href.bills, needs: ['reports.view'], screens: ['bills', 'bill', 'correctBill'] },
      // Bills set aside on the counters (W2-71, D-180): whoever reads Bills reads them; only an owner deletes one.
      {
        key: 'heldBills',
        href: href.heldBills,
        needs: ['reports.view'],
        screens: ['heldBills', 'heldBill'],
      },
      { key: 'returns', href: href.returns, needs: ['reports.view'], screens: ['returns'] },
      // Money in from customers, the bank's and the desk's (W2-21, D-129).
      {
        key: 'customerPayments',
        href: href.customerPayments,
        needs: MONEY_NEEDS,
        screens: ['customerPayments'],
        list: 'customer_receipt',
      },
    ],
  },
  {
    // Catalog maintenance (W1-15): items with their codes, vehicles and prices; the categories' floor margin; labels
    // from a posted receipt or a relabel (W1-17).
    group: 'catalog',
    icon: Tag,
    items: [
      {
        key: 'items',
        href: href.items,
        needs: ['cat.item.edit', 'cat.price.edit'],
        screens: ['items', 'item', 'itemEdit', 'newItem'],
      },
      {
        key: 'categories',
        href: href.categories,
        needs: ['cat.item.edit', 'cat.price.edit'],
        screens: ['categories'],
      },
      { key: 'labels', href: href.labels, needs: ['cat.label.print'], screens: ['labels'] },
    ],
  },
  {
    // Purchasing (W1-16): suppliers and their ledgers, goods receipts, purchase returns.
    group: 'purchasing',
    icon: Truck,
    items: [
      {
        key: 'suppliers',
        href: href.suppliers,
        needs: ['pur.receive', 'acc.payment.create'],
        screens: ['suppliers', 'supplier'],
      },
      { key: 'receipts', href: href.receipts, needs: ['pur.receive'], screens: ['receipts', 'receipt'] },
      {
        key: 'purchaseReturns',
        href: href.purchaseReturns,
        needs: ['pur.receive'],
        screens: ['purchaseReturns', 'purchaseReturn'],
      },
      // Money out to suppliers, by bank and from the drawer (W2-21, D-129).
      {
        key: 'supplierPayments',
        href: href.supplierPayments,
        needs: MONEY_NEEDS,
        screens: ['supplierPayments'],
        list: 'supplier_payment',
      },
    ],
  },
  {
    // Stock operations (W1-18): transfers, adjustments, an item's stock card, Transfer needed.
    group: 'stock',
    icon: Package,
    items: [
      {
        key: 'transfers',
        href: href.transfers,
        needs: ['inv.transfer', 'inv.transfer.post'],
        screens: ['transfers', 'transfer'],
      },
      {
        key: 'adjustments',
        href: href.adjustments,
        needs: ['inv.adjust', 'inv.adjust.approve'],
        screens: ['adjustments', 'adjustment'],
      },
      {
        key: 'stockCard',
        href: href.stockCards,
        needs: ['inv.transfer', 'inv.adjust', 'cost.view'],
        screens: ['stockCard'],
      },
      {
        key: 'transferNeeded',
        href: href.transferNeeded,
        needs: ['inv.transfer', 'inv.transfer.post'],
        screens: ['transferNeeded'],
      },
    ],
  },
  {
    // Back-office accounting (W1-19, D-108): each money document on its own page with the cash desk's of its kind
    // (W2-21, D-129), the chart, the categories, the lock date.
    group: 'accounting',
    icon: Landmark,
    items: [
      {
        key: 'expenses',
        href: href.expenses,
        needs: MONEY_NEEDS,
        // The details of any money document: the list it belongs to is lit up (`list`), else this one.
        screens: ['expenses', 'accountingDocument'],
        list: 'expense',
      },
      {
        key: 'fundTransfers',
        href: href.fundTransfers,
        needs: MONEY_NEEDS,
        screens: ['fundTransfers'],
        list: 'fund_transfer',
      },
      {
        key: 'vouchers',
        href: href.vouchers,
        needs: MONEY_NEEDS,
        screens: ['vouchers', 'voucher'],
        list: 'journal_voucher',
      },
      { key: 'accounts', href: href.accounts, needs: ['reports.financial'], screens: ['accounts', 'ledger'] },
      {
        key: 'expenseCategories',
        href: href.expenseCategories,
        needs: ['acc.chart.edit'],
        screens: ['expenseCategories'],
      },
      {
        // The shop's banks, each with its ledger account (W2-23, D-131): added by whoever may edit the chart.
        key: 'bankAccounts',
        href: href.bankAccounts,
        needs: ['acc.chart.edit', 'reports.financial'],
        screens: ['bankAccounts'],
      },
      {
        // The banks each method takes money into, in the cashier's order (W2-23 part B, D-131).
        key: 'paymentMethods',
        href: href.paymentMethods,
        needs: ['acc.chart.edit', 'reports.financial'],
        screens: ['paymentMethods'],
      },
      {
        key: 'periods',
        href: href.periods,
        needs: ['acc.period.close', 'acc.period.reopen', 'acc.journal.post'],
        screens: ['periods'],
      },
    ],
  },
  {
    // Every report on one page, the Reports home (W2-01, owner answer 1; D-116): the cash reports (W1-11), the W1-20
    // reports and support (D-110) and the financial statements. Each report keeps its own permission (catalog.ts).
    group: 'reports',
    icon: ChartColumn,
    items: [{ key: 'reports', href: href.reports, needs: ANY_REPORT, screens: REPORT_SCREENS }],
  },
  {
    // Set once and rarely changed: the people (W1-04), the counters, the shop's name and bill header (W1-25, D-112)
    // and the stock settings (W1-18).
    group: 'settings',
    icon: SlidersHorizontal,
    items: [
      {
        key: 'staff',
        href: href.staff,
        needs: ['admin.users', 'admin.devices'],
        screens: ['staff', 'person'],
      },
      { key: 'counters', href: href.counters, needs: ['admin.devices'], screens: ['counters'] },
      { key: 'shopSettings', href: href.shopSettings, needs: ['admin.settings'], screens: ['shopSettings'] },
      // The AI connector (AIC-1, D-134): whoever may connect, and the owner who turns it on.
      {
        key: 'aiConnections',
        href: href.aiConnections,
        needs: ['ai.connect', 'admin.settings'],
        screens: ['aiConnections'],
      },
      // The counter's sales rules (W2-39, answer 5): the Labour Charges approval limit, the owner's.
      {
        key: 'salesSettings',
        href: href.salesSettings,
        needs: ['admin.settings'],
        screens: ['salesSettings'],
      },
      {
        key: 'stockSettings',
        href: href.stockSettings,
        needs: ['admin.settings'],
        screens: ['stockSettings'],
      },
    ],
  },
];

const GROUPS = new Set<string>(MENU.map((g) => g.group));

export const allowed = (item: MenuItem, permissions: readonly string[]) =>
  item.needs.some((p) => permissions.includes(p));

/** The permissions a screen needs: a report's own (the Reports home lists them all), else its menu entry's. */
export function needsOf(screen: Route['screen']): readonly string[] | null {
  const report = reportOf(screen);
  if (report) return report.needs;
  for (const g of MENU) {
    const item = g.items.find((i) => i.screens.includes(screen));
    if (item) return item.needs;
  }
  return null;
}

/** The groups with the entries this person may open; a group with none left out. */
export const menuFor = (permissions: readonly string[]): MenuGroup[] =>
  MENU.map((g) => ({ ...g, items: g.items.filter((i) => allowed(i, permissions)) })).filter(
    (g) => g.items.length > 0,
  );

/** Whether someone may open a screen: a link to it is plain text for anyone else (W2-58). */
export const mayOpen = (screen: Route['screen'], permissions: readonly string[]) =>
  (needsOf(screen) ?? []).some((p) => permissions.includes(p));

/**
 * Where a screen sits in the menu: a detail screen sits with its list (an item under Catalog → Items), a money
 * document's details with the list it belongs to (W2-21).
 */
export function placeOf(route: Route): { group: GroupKey; item: MenuItem } | null {
  const screen = route.screen;
  if (route.screen === 'accountingDocument')
    for (const g of MENU) {
      const item = g.items.find((i) => i.list === route.list);
      if (item) return { group: g.group, item };
    }
  for (const g of MENU) {
    const item = g.items.find((i) => i.screens.includes(screen));
    if (item) return { group: g.group, item };
  }
  return null;
}

/** The entry the current screen sits under, which the menu marks (a money document's: its list's, W2-21). */
export const isCurrent = (item: MenuItem, route: Route) => placeOf(route)?.item.key === item.key;

// Which groups are open and whether the menu is folded into the rail, remembered in this browser only (W1-28). A
// convenience: anything unreadable, or a group that no longer exists, is ignored.

const STATE_KEY = 'erp.backoffice.menu';

export interface MenuState {
  open: GroupKey[];
  collapsed: boolean;
}

export function readMenuState(): MenuState {
  try {
    const v = JSON.parse(localStorage.getItem(STATE_KEY) ?? 'null') as Partial<
      Record<keyof MenuState, unknown>
    > | null;
    const open = Array.isArray(v?.open) ? v.open : [];
    return {
      // One group open at a time (W2-26, D-138): a menu remembered from before, with several open, keeps the first.
      open: open.filter((g): g is GroupKey => typeof g === 'string' && GROUPS.has(g)).slice(0, 1),
      collapsed: v?.collapsed === true,
    };
  } catch {
    return { open: [], collapsed: false };
  }
}

export function writeMenuState(state: MenuState): void {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // Storage off or full: the menu still works, it just isn't remembered.
  }
}
