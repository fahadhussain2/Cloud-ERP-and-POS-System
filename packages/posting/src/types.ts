import type { CashMovementKind, Money, PaymentMethodCode, Qty, SystemRole } from '@erp/domain';

// What the posting engine reads and writes (posting rules §1–§4, data model §3, §7, §9, W1-08). Pure data: the
// database layer loads it, the engine computes the ledger rows, the database layer writes them.

/** The roles a posting can need (posting rules §2); `SUSPENSE` takes the difference of a bill that doesn't add up. */
export type PostingRole = SystemRole;

/** A party's ledger: a customer's, a supplier's, or a fitter's (W2-39, D-149). */
export type PartyRole = 'customer' | 'supplier' | 'fitter';

/** A finalized sale as posting needs it: the stored document, with each line's id, location and tax. */
export interface PostingSale {
  id: string;
  number: string;
  branchId: string;
  businessDate: string;
  customerId: string | null;
  lines: PostingSaleLine[];
  amounts: { billDiscount: Money; rounding: Money; taxTotal: Money };
  /**
   * In the order on the bill. Cash is already net of change. `bankAccountId`: the bank it went into (W2-23, D-131),
   * whose account is in `PostingContext.accounts.targets`; null or absent for a payment stored before W2-23.
   */
  payments: { method: PaymentMethodCode; amount: Money; bankAccountId?: string | null }[];
  /**
   * Labour Charges (W2-39, D-149): the fitter's money, + charged, − refunded; absent or empty on a bill without them.
   * `fitterId` null: a fitter the server doesn't know (flagged by the review), posted to 2150 with no party.
   */
  labour?: { id: string; fitterId: string | null; amount: Money }[];
}

/**
 * A version of a bill made in the back office that replaces the one before it (posting rules §4.6, W2-50, D-159). It
 * posts only the difference between the two: both are finalized sales as stored (a give-back is a negative payment).
 */
export interface PostingSaleCorrection {
  /** The version posted now. */
  current: PostingSale;
  /** The version it replaces, as it was stored. */
  previous: PostingSale;
  /**
   * What the versions before it took out of stock, by item: the pieces and their value, summed over their stock
   * movements (cost corrections left out). Pieces taken off the bill come back at this cost.
   */
  out: Record<string, { qty: Qty; value: Money }>;
}

/**
 * A version of a return or exchange made in the back office (posting rules §4.7, W2-54, D-164): posted as a corrected
 * bill's difference, with its returned pieces too. `out` covers the versions' sold lines only (an exchange's).
 */
export interface PostingReturnCorrection extends PostingSaleCorrection {
  /**
   * What the versions before it brought back, by `<original line id> <location id>` (`item:<item id>` for a line with
   * no receipt): the pieces and their value, summed over their returned lines' stock movements (cost corrections left
   * out). Pieces taken off the return leave at this cost.
   */
  back: Record<string, { qty: Qty; value: Money }>;
}

/** A stored cash handover or refund payout as posting needs it (posting rules §4.5, W1-10). */
export interface PostingHandover {
  id: string;
  /** The handover's own number, e.g. `D01-H000031`. */
  number: string;
  billNumber: string;
  branchId: string;
  businessDate: string;
  kind: 'in' | 'payout';
  /** Positive: the cash due, or the refund. Never the cash received or the change. */
  amount: Money;
}

/** A stored void as posting needs it (posting rules §4.4, W1-12): it reverses its sale's own posting. */
export interface PostingVoid {
  id: string;
  /** The void's own number, e.g. `C03-V000001`. */
  number: string;
  saleNumber: string;
  branchId: string;
  businessDate: string;
}

/** A stored customer collection as posting needs it (posting rules §4.5, W1-11). */
export interface PostingCollection {
  id: string;
  /** e.g. `D01-R000001`. */
  number: string;
  branchId: string;
  businessDate: string;
  partyId: string;
  method: PaymentMethodCode;
  amount: Money;
  /** The bank it went into (W2-23), as on a sale's payment. */
  bankAccountId?: string | null;
}

/** A stored cash-out or safe movement as posting needs it (posting rules §4.5, W1-11). */
/** A posted goods receipt as posting needs it (posting rules §5.1, W1-16). */
export interface PostingGoodsReceipt {
  id: string;
  number: string;
  branchId: string;
  /** The day the goods were received. */
  businessDate: string;
  supplierId: string;
  /** The bill date + the supplier's terms. */
  dueDate: string;
  /** The bill total; Σ line values must equal it. */
  total: Money;
  /** When it was received, as an instant, for the last purchase. */
  receivedAt: string;
  /**
   * The bank account it was paid from (`PostingContext.accounts.targets`), or 'safe' (CASH_SAFE, D-160); null = on
   * the supplier's account.
   */
  paidFrom: string | null;
  lines: { id: string; itemId: string; locationId: string; qty: Qty; value: Money }[];
}

/**
 * A posted version of a goods receipt that replaces the one before it (posting rules §5.1a, W2-31, D-143): an
 * amendment, or a cancellation (no lines, total 0). It posts only the difference between the two.
 */
export interface PostingReceiptAmendment {
  /** The version posted now. Its `paidFrom` is ignored: a payment made with the receipt is never touched. */
  current: PostingGoodsReceipt;
  /** The version it replaces, as it was posted. */
  previous: PostingGoodsReceipt;
  /** When the receipt's first version was received: the items' last purchase keeps that time. */
  firstReceivedAt: string;
  /** For an item taken away: its last purchase before this receipt, from another receipt, when one had it. */
  earlier: LastPurchase[];
}

/** A posted purchase return (debit note, posting rules §5.2, W1-16); quantities positive = going back. */
export interface PostingPurchaseReturn {
  id: string;
  number: string;
  branchId: string;
  businessDate: string;
  supplierId: string;
  lines: { id: string; itemId: string; locationId: string; qty: Qty; unitCost: Money }[];
}

/** An amended or cancelled purchase return (posting rules §5.2a, W2-34, D-144). */
export interface PostingReturnAmendment {
  /** The version posted now; a cancellation has no lines. */
  current: PostingPurchaseReturn;
  /** The version it replaces, as it was posted. */
  previous: PostingPurchaseReturn;
  /** The ids of every version up to the original, the one replaced first, the original last. */
  chain: string[];
  /**
   * What the replaced version had taken out of stock, by item: the pieces and their value, summed over its versions'
   * stock movements (cost corrections left out). Pieces no longer returned come back at this cost.
   */
  out: Record<string, { qty: Qty; value: Money }>;
}

/** A supplier payment by bank from the back office (posting rules §6, W1-16). */
export interface PostingSupplierPayment {
  id: string;
  number: string;
  branchId: string;
  businessDate: string;
  supplierId: string;
  amount: Money;
  /** Its account is in `PostingContext.accounts.targets`; null = paid from the safe (CASH_SAFE, D-160). */
  bankAccountId: string | null;
}

/**
 * One step of a stock transfer as posting needs it (posting rules §5.4, W1-18): moving at once (from → to), sending
 * (from → In transit) or receiving (In transit → to, what arrived). The receiving step posts under its own id.
 */
export interface PostingStockTransfer {
  id: string;
  number: string;
  branchId: string;
  businessDate: string;
  lines: { id: string; itemId: string; fromLocationId: string; toLocationId: string; qty: Qty }[];
}

/** A posted stock adjustment (posting rules §5.3, W1-18): qty above 0 found, below 0 gone. */
export interface PostingStockAdjustment {
  id: string;
  number: string;
  branchId: string;
  businessDate: string;
  lines: { id: string; itemId: string; locationId: string; qty: Qty }[];
}

/** A customer's payment by bank from the back office (posting rules §6, W1-19). */
export interface PostingCustomerReceipt {
  id: string;
  number: string;
  branchId: string;
  businessDate: string;
  customerId: string;
  amount: Money;
  /** Its account is in `PostingContext.accounts.targets`; null = into the safe (CASH_SAFE, D-160). */
  bankAccountId: string | null;
}

/** An expense from the back office (posting rules §6, W1-19). */
export interface PostingExpense {
  id: string;
  number: string;
  branchId: string;
  businessDate: string;
  /** Its account is in `PostingContext.accounts.targets`. */
  categoryId: string;
  /** The bank account it was paid from; null = the safe (CASH_SAFE). */
  paidFrom: string | null;
  amount: Money;
}

/** Money between banks, wallets, card settlement and the safe (posting rules §6, owner answer 6 to W1-19). */
export interface PostingFundTransfer {
  id: string;
  number: string;
  branchId: string;
  businessDate: string;
  /** Bank accounts; null = the safe. */
  from: string | null;
  to: string | null;
  /** Out of `from`; `to` gets amount − charges. */
  amount: Money;
  /** 0 or more, below the amount, to the category's account. */
  charges: Money;
  chargesCategoryId: string | null;
}

/** A journal voucher as entered (ACC-05, W1-19); checked by `checkJournalVoucher` before it is posted. */
export interface PostingJournalVoucher {
  id: string;
  number: string;
  branchId: string;
  businessDate: string;
  narration: string;
  lines: { accountId: string; partyId: string | null; debit: Money; credit: Money }[];
}

/** A journal voucher that reverses a posted back-office document (rule 3, D-108, W1-19). */
export interface PostingReversal {
  id: string;
  number: string;
  branchId: string;
  businessDate: string;
  /** The reversed document's number, for the memo. */
  originalNumber: string;
}

export interface PostingCashMovement {
  id: string;
  number: string;
  branchId: string;
  businessDate: string;
  kind: CashMovementKind;
  amount: Money;
  /** The supplier, for a supplier payment. */
  partyId: string | null;
  /** The expense category or bank account whose account it goes to (`PostingContext.accounts.targets`). */
  targetId: string | null;
}

/** A stored session open or close as posting needs it (posting rules §4.5, owner answer 3 to W1-11). */
export interface PostingSessionEvent {
  id: string;
  number: string;
  branchId: string;
  businessDate: string;
  event: 'open' | 'close';
  /** An open's float, and what stayed at the desk's last close (null for its first session). */
  openingFloat: Money | null;
  floatExpected: Money | null;
  /** A close's counted − expected; null without a count (W1-10). */
  variance: Money | null;
  /** What the close sent to the safe; 0 on an open. */
  toSafe: Money;
}

/**
 * The opening balances at cutover as posting needs them (posting rules §7, migration doc §4, W1-14). Lines are the
 * stored document's, each with its own id.
 */
export interface PostingOpening {
  id: string;
  /** The dump's label, e.g. `final`; the memo is `Opening <label>`. */
  label: string;
  branchId: string;
  businessDate: string;
  /** Into the line's location at its cost; `unitCost` null = none known (the current average, else 0). */
  stock: {
    id: string;
    itemId: string;
    locationId: string;
    qty: Qty;
    unitCost: Money | null;
    lastPurchase: OpeningLastPurchase | null;
  }[];
  /** A customer's amount > 0 is owed to us; a supplier's > 0 is owed by us. */
  parties: { id: string; partyId: string; role: 'customer' | 'supplier'; amount: Money }[];
  /** The counted drawer and the bank statements: > 0 debits the account. */
  accounts: { id: string; accountId: string; amount: Money }[];
  /**
   * Cost lines (W2-38, D-148): the legacy cost of an item with no stock line, and its last purchase. Applied after the
   * stock lines; the average only to an item with none and nothing on hand, the last cost only to an item with none
   * (W2-56, D-167); no movement, no journal line.
   */
  costs?: {
    id: string;
    itemId: string;
    unitCost: Money;
    lastPurchase: OpeningLastPurchase | null;
  }[];
}

/**
 * A last purchase as the opening knows it. `at` null (W2-56, D-167): the legacy cost price of an item with no purchase
 * in the dump, so no supplier and no date.
 */
export interface OpeningLastPurchase {
  cost: Money;
  supplierId: string | null;
  at: string | null;
}

/** An item's last purchase, kept on `item_costs` (migration doc §5). */
export interface LastPurchase {
  itemId: string;
  lastCost: Money;
  lastSupplierId: string | null;
  /** Null: a legacy cost price, bought nobody knows when (W2-56, D-167). */
  lastReceiptAt: string | null;
  /**
   * An amendment's (W2-31): `not_later` writes it only when no later receipt has the item; `{ was }` only when the
   * item's last purchase is still the one at that time. A cost line's (W2-56): `if_none` only when the item has no last
   * cost. Absent: always written.
   */
  when?: 'not_later' | 'if_none' | { was: string };
}

export interface PostingSaleLine {
  id: string;
  lineNo: number;
  itemId: string;
  locationId: string;
  /** Thousandths: above 0 for a sold line, below 0 for a returned one (W1-13). */
  qty: Qty;
  /** After the line discount, before the bill discount; for a returned line −its refund. */
  lineTotal: Money;
  taxAmount: Money;
  /**
   * Returned lines only: the original line's unit cost from its stock movement (D-044), or null for the current
   * average (no receipt, or an original that left with no cost). Absent on a sold line.
   */
  returnUnitCost?: Money | null;
  /** Returned lines only: the original bill's line, or null without a receipt (W2-54 keys its pieces by it). */
  originalLineId?: string | null;
}

/**
 * The settings a posting uses, kept on its `postings` row so a rebuild uses the same ones (D-095).
 * Accounts are account ids. A method mapped to null (cash, on account) is routed by role.
 */
export interface PostingContext {
  accounts: {
    roles: Partial<Record<PostingRole, string>>;
    methods: Partial<Record<PaymentMethodCode, string | null>>;
    /**
     * Expense categories and bank accounts by id, to their account (desk cash-outs, W1-11; a payment's bank, W2-23).
     * A context recorded before W2-23 has no payment banks: those payments post to the method's account, as they did.
     */
    targets?: Partial<Record<string, string>>;
  };
  /** Nothing posts on or before it (posting rules §1.6). */
  lockDate: string | null;
  /** The sale's customer, when it has one. */
  customer: { paymentTermsDays: number | null } | null;
}

/** One item's tenant-wide average and quantity on hand (D-017). `avgCost` null = no cost known yet. */
export interface CostState {
  avgCost: Money | null;
  onHand: Qty;
}

/**
 * The derived figures postings depend on: costs by item, balances by location then item.
 * An item or location that isn't there counts as no cost and 0 on hand.
 */
export interface LedgerState {
  costs: Record<string, CostState>;
  balances: Record<string, Record<string, Qty>>;
}

/** One side only: `debit` or `credit` is 0, never both. */
export interface JournalLine {
  accountId: string;
  /** The customer or supplier, on AR and AP lines. */
  partyId: string | null;
  debit: Money;
  credit: Money;
}

export interface StockMovement {
  sourceLineId: string;
  itemId: string;
  locationId: string;
  qtyDelta: Qty;
  unitCost: Money;
  valueDelta: Money;
  avgCostAfter: Money | null;
}

export interface PartyEntry {
  partyId: string;
  role: PartyRole;
  /** Positive = they owe more (a customer) or we owe more (a supplier, a fitter). */
  amount: Money;
  dueDate: string;
}

export type PostingException =
  | { kind: 'no_cost'; details: { itemId: string } }
  | { kind: 'negative_stock'; details: { itemId: string; locationId: string; balance: Qty } }
  | { kind: 'posted_after_lock'; details: { businessDate: string; lockDate: string } };

export interface Posting {
  /** The business date, or the day after the lock date when that is later. */
  entryDate: string;
  /**
   * Lines in a fixed order: the tenders (in payment order, one line per account), then SALES, SALES_DISCOUNT,
   * ROUNDING, TAX_PAYABLE, SUSPENSE, COGS, INVENTORY. Zero lines are left out.
   */
  journal: { branchId: string; memo: string; lines: JournalLine[] };
  movements: StockMovement[];
  partyEntries: PartyEntry[];
  /** Document-level first, then in line order. */
  exceptions: PostingException[];
  /** The costs and balances this posting changed, as they are after it. */
  state: LedgerState;
  /** The last purchases per item an opening, a receipt or an amendment sets (W1-14, W1-16, W2-31). */
  lastPurchases?: LastPurchase[];
}

export type PostingError =
  | { code: 'method_unmapped'; method: PaymentMethodCode }
  | { code: 'role_unmapped'; role: PostingRole }
  | { code: 'on_account_without_customer' }
  | { code: 'target_unmapped'; targetId: string | null }
  | { code: 'party_missing' }
  /** A goods receipt whose lines don't add up to its total (W1-16). */
  | { code: 'total_mismatch' }
  /** A void whose sale has no posting yet: it waits for it (W1-12). */
  | { code: 'sale_not_posted' }
  /** A return whose original bill has no posting yet: it waits for it (W1-13). */
  | { code: 'original_not_posted' };

export type PostingResult = { ok: true; posting: Posting } | { ok: false; error: PostingError };
