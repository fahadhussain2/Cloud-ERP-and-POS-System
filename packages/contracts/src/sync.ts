import { z } from 'zod';

// Counter sync contracts (sync spec v1, W1-02, W1-03, D-089). Shared by the API and the POS.

/**
 * How a pulled column is stored on the counter: money is whole minor units, a quantity whole thousandths (CLAUDE.md
 * rule 1).
 */
export type ColumnType = 'text' | 'int' | 'bool' | 'json' | 'money' | 'qty';

/**
 * The catalog datasets and the only columns each may send (sync spec §3, W1-03). A column not listed never leaves
 * the server: `legacy`, suppliers, reorder settings and audit columns stay there.
 */
export const CATALOG_COLUMNS = {
  price_tiers: { id: 'text', code: 'text', name: 'text', sort: 'int', is_default: 'bool' },
  units: { id: 'text', code: 'text', name: 'text', allows_fraction: 'bool' },
  categories: {
    id: 'text',
    code: 'text',
    name: 'text',
    parent_id: 'text',
    pricing_rule: 'json',
    return_policy: 'json',
  },
  brands: { id: 'text', name: 'text' },
  origins: { id: 'text', name: 'text' },
  vehicle_makes: { id: 'text', name: 'text' },
  items: {
    id: 'text',
    code: 'text',
    name: 'text',
    category_id: 'text',
    brand_id: 'text',
    origin_id: 'text',
    unit_id: 'text',
    variant: 'text',
    spec: 'text',
    bin_location: 'text',
    floor_price: 'money',
    tax_code_id: 'text',
    status: 'text',
  },
  item_identifiers: {
    id: 'text',
    item_id: 'text',
    kind: 'text',
    value: 'text',
    normalized_value: 'text',
    is_primary: 'bool',
  },
  item_compatibility: {
    id: 'text',
    item_id: 'text',
    make_id: 'text',
    model: 'text',
    year_from: 'int',
    year_to: 'int',
    note: 'text',
  },
  item_prices: { id: 'text', item_id: 'text', tier_id: 'text', price: 'money' },
  /**
   * The floor from cost (W1-14, D-092): one row per item with a known cost, keyed by `item_id`. The counter's floor is
   * the item's `floor_price`, else this, else the list price. Never shown on the counter.
   */
  item_floors: { item_id: 'text', floor: 'money' },
} as const satisfies Record<string, Record<string, ColumnType>>;

export type CatalogDataset = keyof typeof CATALOG_COLUMNS;
/** In pull order: lookups before the items that point at them. */
export const CATALOG_DATASETS = Object.keys(CATALOG_COLUMNS) as CatalogDataset[];

/**
 * What paying and printing need, and the only columns each may send (sync spec §3, W1-06). Never a payment method's
 * `bank_account_id` (posting only) or a device's `public_key`; `device` is only the calling device's own row.
 */
export const CHECKOUT_COLUMNS = {
  payment_methods: {
    id: 'text',
    code: 'text',
    name: 'text',
    is_cash: 'bool',
    requires_reference: 'bool',
    is_active: 'bool',
    sort: 'int',
  },
  /**
   * The banks each method takes money into, in order (W2-23, D-131), with the bank's name: the cashier chooses one
   * when there are several. Never the bank's ledger account.
   */
  payment_method_banks: {
    id: 'text',
    payment_method_id: 'text',
    bank_account_id: 'text',
    bank_name: 'text',
    sort: 'int',
    is_active: 'bool',
  },
  print_profiles: {
    id: 'text',
    name: 'text',
    paper_format: 'text',
    code_type: 'text',
    copies: 'int',
    template_options: 'json',
    is_tenant_default: 'bool',
  },
  device: { id: 'text', code: 'text', print_profile_id: 'text', status: 'text' },
} as const satisfies Record<string, Record<string, ColumnType>>;

export type CheckoutDataset = keyof typeof CHECKOUT_COLUMNS;
export const CHECKOUT_DATASETS = Object.keys(CHECKOUT_COLUMNS) as CheckoutDataset[];

/**
 * Customers on the counter and the only columns each may send (sync spec §3, W1-09, D-096). Names and phones are
 * personal data: addresses, emails, tax numbers, notes, payment terms and `legacy` stay on the server.
 * `customer_balances` has one row per customer, keyed by `party_id`.
 */
export const CUSTOMER_COLUMNS = {
  customers: { id: 'text', code: 'text', name: 'text', phones: 'json', city: 'text', status: 'text' },
  customer_accounts: {
    id: 'text',
    party_id: 'text',
    price_tier_id: 'text',
    credit_allowed: 'bool',
    credit_limit: 'money',
    offline_daily_cap: 'money',
  },
  customer_balances: { party_id: 'text', balance: 'money', updated_at: 'text' },
} as const satisfies Record<string, Record<string, ColumnType>>;

export type CustomerDataset = keyof typeof CUSTOMER_COLUMNS;
export const CUSTOMER_DATASETS = Object.keys(CUSTOMER_COLUMNS) as CustomerDataset[];

/**
 * Pulled only by cash desks (sync spec §3): the live queue (CSH-02, W1-10), the branch's bills with cash to take in or
 * pay out, with no lines, customer or payload; and what cash-out names (CSH-06, W1-11): suppliers and their balances,
 * expense categories and bank accounts, never their GL accounts or a supplier's contact details.
 */
export const CASH_DESK_COLUMNS = {
  cash_queue: {
    id: 'text',
    number: 'text',
    device_id: 'text',
    salesperson_user_id: 'text',
    created_at_device: 'text',
    business_date: 'text',
    cash_due: 'money',
    cash_received: 'money',
    change_due: 'money',
    handover_status: 'text',
    status: 'text',
    // W1-23 (D-111): a return's original (guard 2), the bill's void, and the movement that gave its cash back.
    return_of_number: 'text',
    void_number: 'text',
    cash_given_back_number: 'text',
  },
  suppliers: { id: 'text', code: 'text', name: 'text', phones: 'json', city: 'text', status: 'text' },
  supplier_balances: { party_id: 'text', balance: 'money', updated_at: 'text' },
  expense_categories: { id: 'text', code: 'text', name: 'text', is_active: 'bool' },
  bank_accounts: { id: 'text', code: 'text', name: 'text', kind: 'text', is_active: 'bool' },
} as const satisfies Record<string, Record<string, ColumnType>>;

export type CashDeskDataset = keyof typeof CASH_DESK_COLUMNS;
export const CASH_DESK_DATASETS = Object.keys(CASH_DESK_COLUMNS) as CashDeskDataset[];

/**
 * The branch's bills of the last 90 days, for returns on every counter (SYN-01, sync spec §3, W1-13): headers, lines
 * and payments. Never the payload, signature, cost, cash figures or a payment's reference. The walk-in phone is
 * personal data: pulled for the lookup by phone, never logged or printed.
 */
export const RETURN_COLUMNS = {
  bills: {
    id: 'text',
    number: 'text',
    device_id: 'text',
    kind: 'text',
    status: 'text',
    business_date: 'text',
    created_at_device: 'text',
    customer_party_id: 'text',
    walkin_phone: 'text',
    total: 'money',
    return_of_id: 'text',
    // W2-50 (D-159): a bill corrected in the back office is a new version (status `replaced` on the old one) naming the
    // version it replaces. A counter from before ignores the column.
    replaces_id: 'text',
  },
  bill_lines: {
    id: 'text',
    document_id: 'text',
    line_no: 'int',
    item_id: 'text',
    qty: 'qty',
    unit_price: 'money',
    line_total: 'money',
    original_line_id: 'text',
  },
  bill_payments: { id: 'text', document_id: 'text', method_id: 'text', amount: 'money' },
} as const satisfies Record<string, Record<string, ColumnType>>;

export type ReturnDataset = keyof typeof RETURN_COLUMNS;
export const RETURN_DATASETS = Object.keys(RETURN_COLUMNS) as ReturnDataset[];
/** How far back the bills go (SYN-01). */
export const RETURN_BILL_DAYS = 90;

/**
 * Stock on the counter (W1-27, POS-02): the device's branch's shop- and storage-kind locations (Shop, Godown; never
 * Damaged or In transit) and their balances, keyed on the counter by item and location. Never cost or value.
 */
export const STOCK_COLUMNS = {
  locations: { id: 'text', code: 'text', name: 'text', kind: 'text' },
  stock_balances: { item_id: 'text', location_id: 'text', qty: 'qty' },
} as const satisfies Record<string, Record<string, ColumnType>>;

export type StockDataset = keyof typeof STOCK_COLUMNS;
export const STOCK_DATASETS = Object.keys(STOCK_COLUMNS) as StockDataset[];

/**
 * Labour Charges (W2-39, D-149): the shop's fitters (for the counter's Labour Charges and the desk's fitter payments),
 * what the shop owes each, and the labour lines of the branch's bills of the last 90 days (a return's refund, and the
 * desk's figures: a line whose bill's cash is still in the queue is waiting). Never a fitter's phones or notes.
 * Their own group: a device pulls them once it knows them (parts B and C).
 */
export const LABOUR_COLUMNS = {
  fitters: { id: 'text', code: 'text', name: 'text', status: 'text' },
  fitter_balances: { party_id: 'text', balance: 'money', updated_at: 'text' },
  bill_labour: {
    id: 'text',
    document_id: 'text',
    line_no: 'int',
    fitter_party_id: 'text',
    amount: 'money',
    original_labour_line_id: 'text',
  },
} as const satisfies Record<string, Record<string, ColumnType>>;

export type LabourDataset = keyof typeof LABOUR_COLUMNS;
export const LABOUR_DATASETS = Object.keys(LABOUR_COLUMNS) as LabourDataset[];

/**
 * The labour datasets every device pulls from W2-39 part B: the fitters (the `Alt+B` dropdown) and the bills' labour
 * lines (a return's refund). Each starts from the beginning on a device's first pull that names it. The balances are
 * the desk's, from part C.
 */
export const COUNTER_LABOUR_DATASETS = ['fitters', 'bill_labour'] as const satisfies readonly LabourDataset[];
export type CounterLabourDataset = (typeof COUNTER_LABOUR_DATASETS)[number];

/**
 * The cost price on the counter (W2-48, D-157): each item's last purchase price and when it was bought, one row per
 * item, keyed by `item_id`. Every role sees it on the Stock position behind C (owner answer 6). Never the average,
 * the supplier or a stock value (`item_costs` stays on the server). Its own group, pulled by every counter and desk
 * from local schema 19 (part B).
 */
export const COST_COLUMNS = {
  item_cost_prices: { item_id: 'text', cost_price: 'money', bought_at: 'text' },
} as const satisfies Record<string, Record<string, ColumnType>>;

export type CostDataset = keyof typeof COST_COLUMNS;
export const COST_DATASETS = Object.keys(COST_COLUMNS) as CostDataset[];

/**
 * The branch's held bills on every counter (W2-71, D-180), one row per held bill: who held it, where, who has it open
 * now, and `bill`, the open bill as its counter saved it. One that is billed or deleted keeps its row, with no `bill`,
 * so a counter that was away learns it is gone. `held_*` is the first hold; `content_*` the hold it has now.
 */
export const HELD_COLUMNS = {
  held_bills: {
    id: 'text',
    status: 'text',
    label: 'text',
    held_at: 'text',
    held_by_user_id: 'text',
    held_device_code: 'text',
    content_step_id: 'text',
    content_device_id: 'text',
    content_device_code: 'text',
    customer_party_id: 'text',
    line_count: 'int',
    total: 'money',
    pick_list_at: 'text',
    opening_id: 'text',
    open_device_id: 'text',
    open_device_code: 'text',
    open_by_user_id: 'text',
    opened_at: 'text',
    bill: 'json',
  },
} as const satisfies Record<string, Record<string, ColumnType>>;

export type HeldDataset = keyof typeof HELD_COLUMNS;
export const HELD_DATASETS = Object.keys(HELD_COLUMNS) as HeldDataset[];
/** How long a held bill that is over is still sent (days since it changed). */
export const HELD_OVER_DAYS = 90;

/**
 * A counter asks to open a held bill (W2-71): `POST /api/sync/held/:id/open` (device token). The server lets one counter
 * have it at a time. `openingId` is made on the counter; asking again with it gets the same answer.
 */
export const OpenHeldRequest = z.strictObject({
  openingId: z.uuid(),
  userId: z.uuid(),
  /** Whose PIN takes it over from a counter with no contact. */
  approvedBy: z.uuid().nullable(),
  /** The person has seen that the counter it is held on is offline. */
  warned: z.boolean(),
});
export type OpenHeldRequest = z.infer<typeof OpenHeldRequest>;

export const OpenHeldResponseSchema = z.union([
  z.strictObject({
    ok: z.literal(true),
    /** The opening this one took over, or null. */
    takesOver: z.uuid().nullable(),
    /** The held bill as it is now, in the dataset's columns. */
    held: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    ok: z.literal(false),
    problem: z.enum([
      'not_permitted',
      'billed',
      'deleted',
      'open_elsewhere',
      'needs_owner',
      'approver_not_permitted',
      'holder_offline',
    ]),
    /** The held bill as it is now: who has it open, or that it is over. */
    held: z.record(z.string(), z.unknown()),
  }),
]);
export type OpenHeldResponse = z.infer<typeof OpenHeldResponseSchema>;

/**
 * The held bill a printed pick list is of (W2-72, D-181): `GET /api/sync/held/by-number/:number` (device token), with the
 * number in the paper's barcode. It opens nothing; the counter asks to open the bill as from its list.
 */
export interface HeldByNumber {
  /** The held bill as it is now, in the dataset's columns. */
  held: Record<string, unknown>;
  /** The bill it was billed on; null unless it is billed. */
  saleNumber: string | null;
}

/**
 * What devices pull. A device ignores a dataset it has no table for while its cursor moves on, so it would never get
 * those rows once it learns them: a dataset joins here only with the device code that stores it.
 */
export const PULL_DATASETS = [
  'tenant',
  'branch',
  'users',
  'roles',
  'user_roles',
  ...(Object.keys(CATALOG_COLUMNS) as CatalogDataset[]),
  ...(Object.keys(CHECKOUT_COLUMNS) as CheckoutDataset[]),
  ...(Object.keys(CUSTOMER_COLUMNS) as CustomerDataset[]),
  ...(Object.keys(CASH_DESK_COLUMNS) as CashDeskDataset[]),
  ...(Object.keys(RETURN_COLUMNS) as ReturnDataset[]),
  ...(Object.keys(STOCK_COLUMNS) as StockDataset[]),
  ...COUNTER_LABOUR_DATASETS,
  ...(Object.keys(COST_COLUMNS) as CostDataset[]),
  ...HELD_DATASETS,
] as const;

/**
 * What only a cash desk asks for from W2-39 part C: the fitters' balances, for its Fitters to pay panel and the fitter
 * payment's check. A counter has no use for them.
 */
export const DESK_LABOUR_DATASETS = ['fitter_balances'] as const satisfies readonly LabourDataset[];
export type DeskLabourDataset = (typeof DESK_LABOUR_DATASETS)[number];

/**
 * What the server serves: every device dataset, and the fitters' balances (W2-39) for whoever asks for them.
 */
export const SERVED_DATASETS = [...PULL_DATASETS, ...DESK_LABOUR_DATASETS] as const;
export type PullDataset =
  | 'tenant'
  | 'branch'
  | 'users'
  | 'roles'
  | 'user_roles'
  | CatalogDataset
  | CheckoutDataset
  | CustomerDataset
  | CashDeskDataset
  | ReturnDataset
  | StockDataset
  | LabourDataset
  | CostDataset
  | HeldDataset;

export const PULL_LIMIT_DEFAULT = 500;
export const PULL_LIMIT_MAX = 1000;

export interface PullResponse {
  /** Changed rows per dataset, with only that dataset's listed columns. */
  changes: Partial<Record<PullDataset, Record<string, unknown>[]>>;
  /** Opaque: store it and send it back unchanged. */
  cursor: string;
  hasMore: boolean;
}

/** A manager gives someone a temporary PIN in the back office. */
export const TemporaryPinRequest = z.object({ pin: z.string().min(1).max(12) });

/** A counter replaces a temporary PIN with the person's own (sync spec §5). */
export const CounterPinChangeRequest = z.object({
  userId: z.uuid(),
  currentPin: z.string().min(1).max(12),
  newPin: z.string().min(1).max(12),
});
export type CounterPinChangeRequest = z.infer<typeof CounterPinChangeRequest>;
