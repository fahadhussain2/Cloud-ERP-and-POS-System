import { z } from 'zod';

import type { ReportMoney } from './reports';

// The W1-20 reports and support views (RPT-01, RPT-03, RPT-04, RPT-05, RPT-06, RPT-10, PLT-12, D-110). Read only,
// computed on request from the ledgers. Money in whole minor units, quantities in thousandths (rule 1). A value or a
// cost is null for someone without cost.view: the API leaves it out, not only the screen (owner answer 1).

/** The filters every dated report takes: a range of up to 92 days (owner answer 2), one branch or all. */
export interface ReportRange {
  from: string;
  to: string;
}

// ---- Sales register (RPT-01) ----

export interface RegisterRow {
  id: string;
  number: string;
  kind: 'sale' | 'return' | 'exchange';
  /** `replaced`: corrected in the back office since (W2-50); it still counts on its own day. */
  status: 'finalized' | 'voided' | 'replaced';
  businessDate: string;
  /** The counter's time of the bill. */
  createdAt: string;
  deviceCode: string;
  salespersonName: string;
  customerName: string | null;
  total: number;
  /** The bill's Labour Charges, in its total: the fitters' money, not the shop's sales (W2-39, D-149). */
  labour: number;
  payments: { methodCode: string; methodName: string; amount: number }[];
  /** For a voided bill: its void's number and reason (owner answer 3). */
  voidNumber: string | null;
  voidReason: string | null;
  /**
   * A version made in the back office (W2-50, D-159): the one it replaces, and what it changed in the total. It
   * counts in the totals as that difference, on its own day, and is no new bill.
   */
  correction: { replacesNumber: string; difference: number } | null;
}

export interface SalesRegisterView extends ReportRange {
  money: ReportMoney;
  bills: RegisterRow[];
  totals: {
    bills: number;
    voided: number;
    total: number;
    /** The finalized bills' Labour Charges, in `total` (W2-39). */
    labour: number;
    bySalesperson: { id: string; name: string; bills: number; total: number }[];
    byCounter: { code: string; bills: number; total: number }[];
    byTender: { code: string; name: string; amount: number }[];
  };
}

// ---- Overrides (RPT-03) ----

export interface OverrideRow {
  id: string;
  kind: string;
  billNumber: string;
  businessDate: string;
  at: string;
  itemCode: string | null;
  itemName: string | null;
  requestedByName: string;
  approvedByName: string;
  reasonCode: string;
  note: string | null;
  listPrice: number | null;
  unitPrice: number | null;
  /** The floor comes from cost: null without cost.view. */
  floorPrice: number | null;
}

export interface OverridesView extends ReportRange {
  money: ReportMoney;
  overrides: OverrideRow[];
  byRequester: { name: string; count: number }[];
  byApprover: { name: string; count: number }[];
  byKind: { kind: string; count: number }[];
}

// ---- Voids and returns (RPT-04) ----

export interface VoidRow {
  number: string;
  saleNumber: string;
  businessDate: string;
  at: string;
  reasonCode: string;
  note: string | null;
  voidedByName: string;
  approvedByName: string;
  saleTotal: number | null;
  /** The bill issued in its place, if any. */
  reissueNumber: string | null;
}

export interface ReturnLineRow {
  billNumber: string;
  businessDate: string;
  salespersonName: string;
  itemCode: string;
  itemName: string;
  /** Thousandths, positive: what came back. */
  qty: number;
  /** Positive: what the line gave back. */
  amount: number;
  reasonCode: string;
  condition: 'resellable' | 'defective';
  originalBillNumber: string | null;
}

/** A bill corrected in the back office (W2-50, D-159), on the correction's day. */
export interface CorrectionRow {
  number: string;
  replacesNumber: string;
  businessDate: string;
  at: string;
  reasonCode: string;
  note: string | null;
  byName: string;
  /** The totals before and after. */
  before: number;
  after: number;
  /** What the desk collects (> 0) or gives back (< 0). */
  cashDue: number;
  /** Each bank or wallet amount taken off, and whether the bank had received it. */
  answers: {
    methodName: string;
    bankName: string | null;
    amount: number;
    received: boolean;
    /** A refund lowered after the bank sent it (W2-54): the extra comes back in cash or on the customer's account. */
    giveBack: 'cash' | 'transfer' | 'on_account' | null;
    /** Money in taken off (was it received?), or a refund lowered (was it sent? W2-54). */
    direction: 'received' | 'sent';
    reference: string | null;
    answeredByName: string;
  }[];
}

export interface VoidsReturnsView extends ReportRange {
  money: ReportMoney;
  voids: VoidRow[];
  returns: ReturnLineRow[];
  /** Bills corrected in the back office (W2-50). */
  corrections: CorrectionRow[];
  voidsByReason: { reason: string; count: number }[];
  returnsByReason: { reason: string; count: number; amount: number }[];
  returnsByCondition: { condition: string; count: number; amount: number }[];
}

// ---- Stock and valuation (RPT-05) ----

export interface StockRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  categoryName: string | null;
  locationCode: string;
  /** Thousandths. */
  qty: number;
  /** Null without cost.view, or when the item has no cost yet. */
  avgCost: number | null;
  value: number | null;
}

export interface StockView {
  money: ReportMoney;
  /** Whether values are shown (cost.view). */
  values: boolean;
  rows: StockRow[];
  /** More rows matched than were sent (the screen narrows the filter); the totals still count them all. */
  truncated: boolean;
  byLocation: { code: string; name: string; qty: number; value: number | null }[];
  byCategory: { name: string; qty: number; value: number | null }[];
  total: { qty: number; value: number | null };
  /** Items on hand with no cost yet: counted at 0 in the value, as posting does. */
  noCost: number;
}

// ---- Outstanding and ageing (RPT-06) ----

export interface AgeingPartyRow {
  partyId: string;
  code: string;
  name: string;
  termsDays: number | null;
  balance: number;
  notDue: number;
  days1to30: number;
  days31to60: number;
  days61to90: number;
  over90: number;
}

export interface AgeingView {
  money: ReportMoney;
  side: 'customers' | 'suppliers';
  asOf: string;
  rows: AgeingPartyRow[];
  totals: Omit<AgeingPartyRow, 'partyId' | 'code' | 'name' | 'termsDays'>;
  /** The control account's balance at the date (Accounts receivable or payable), which the total equals. */
  controlBalance: number;
}

// ---- Exceptions (RPT-10) ----

export type ExceptionStatus = 'open' | 'reviewed' | 'dismissed';

export interface ExceptionRow {
  id: string;
  kind: string;
  severity: 'low' | 'medium' | 'high';
  businessDate: string;
  createdAt: string;
  deviceCode: string | null;
  userName: string | null;
  documentType: string | null;
  documentNumber: string | null;
  details: Record<string, unknown>;
  status: ExceptionStatus;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}

export interface ExceptionsView extends ReportRange {
  exceptions: ExceptionRow[];
  byKind: { kind: string; open: number; total: number }[];
}

export const ReviewExceptionRequest = z.strictObject({
  status: z.enum(['open', 'reviewed', 'dismissed']),
  note: z.string().trim().max(500).nullable(),
});
export type ReviewExceptionRequest = z.infer<typeof ReviewExceptionRequest>;

// ---- Trace a bill (PLT-12) ----

export type TraceSource = 'counter' | 'sync' | 'server' | 'desk' | 'books' | 'diagnostics';

export interface TraceStep {
  at: string;
  /** What happened, as an i18n key under `support.trace.steps` (e.g. `created`, `pushed`, `handed_over`). */
  step: string;
  source: TraceSource;
  /** The facts for the step's words: a number, a person, a device, an amount. */
  detail: Record<string, string | number | boolean | null>;
}

export interface BillTraceView {
  money: ReportMoney;
  bill: {
    id: string;
    number: string;
    kind: 'sale' | 'return' | 'exchange';
    status: 'finalized' | 'voided';
    businessDate: string;
    total: number;
    deviceCode: string;
    salespersonName: string;
    handoverStatus: string;
  };
  steps: TraceStep[];
}

// ---- Bill details (W2-10, D-125): one bill, read only, for anyone with reports.view ----

/** An approval on a bill or one of its lines (PLT-07). */
export interface BillApprovalView {
  kind: string;
  reason: string;
  approvedBy: string;
  at: string;
}

export interface BillLineView {
  lineNo: number;
  itemId: string;
  code: string;
  name: string;
  /** The item's size, printed after its name (W2-74); null when it has none. */
  variant: string | null;
  /** The location's code, e.g. SHOP. */
  location: string | null;
  /** The item's unit's code, e.g. PCS, METER: printed after Qty (W2-40, D-150). */
  unit: string;
  /** Thousandths: below 0 for a returned line. */
  qty: number;
  allowsFraction: boolean;
  listPrice: number | null;
  /** What was paid for a piece. */
  unitPrice: number;
  /**
   * The price before the typed discount (W2-79, D-188); null where the list price says it, left out by a server from
   * before it. What the line shows is `shownLine`'s to say.
   */
  rate?: number | null;
  /** List amount − amount: what the line price took off the list price. */
  lineDiscount: number;
  /** qty × unit price, signed: what the line came to before the bill discount. */
  amount: number;
  /** The line's share of the bill discount. */
  billShare: number;
  /** amount − bill share: the line's sales figure, as Sales and gross profit counts it. */
  lineTotal: number;
  approvals: BillApprovalView[];
  /** A returned line: why, in what condition, and the bill it came from (null: no receipt). */
  returned: { reason: string; condition: string; note: string | null; billNumber: string | null } | null;
  /** Only with cost.view: −its stock movements' value (cost corrections left out, D-124), and lineTotal − cost. */
  cost: number | null;
  profit: number | null;
  /** It left (or came back) with no cost known (no_cost). */
  noCost: boolean;
}

export interface BillPaymentView {
  method: string;
  name: string;
  amount: number;
  cashReceived: number | null;
  change: number | null;
  reference: string | null;
  /** The bank it went into, named only when its method takes money into more than one (W2-23), as the bill prints. */
  bank: string | null;
}

export interface BillView {
  money: ReportMoney;
  /** cost.view: cost, profit and margin are in the answer. */
  values: boolean;
  /** support.trace: the page links to Trace a bill. */
  canTrace: boolean;
  bill: {
    id: string;
    number: string;
    kind: 'sale' | 'return' | 'exchange';
    /** `replaced`: corrected in the back office since (W2-50); `correction` links the version that replaces it. */
    status: 'finalized' | 'voided' | 'replaced';
    businessDate: string;
    /** On the counter's clock. */
    createdAt: string;
    device: string;
    priceTier: string;
    /** Who made it. The sales reports count it for `held.by`, when it was held before (W2-71, D-180). */
    salesman: string;
    held: { id: string; by: string } | null;
    customer: { id: string; code: string; name: string } | null;
    walkinPhone: string | null;
    /** The bill code's text (D-146): the number and the cash due in whole rupees; null when the cash due has paisa. */
    code: string | null;
    /** A return's original bill's business date, as the bill prints it beside the number. */
    returnOfDate: string | null;
    /** A return without a receipt: the old bill's number typed at the counter, if any. */
    noReceiptRef: string | null;
    /** The note printed on it (W2-75, D-184); null for none, left out by a server from before it. */
    note?: string | null;
  };
  /**
   * The printed sheet's head (W2-40, D-150), as set now: the shop's name; the bill's branch's address, phone and lines,
   * then its counter's print profile's lines (else the shop's default profile's); the profile's policy line, null when
   * none is set (the counter prints its default words); and its paper, A5 when the shop has no profile (W2-74).
   */
  sheet: {
    shopName: string;
    headerLines: string[];
    policy: string | null;
    paperFormat: 'a4' | 'a5' | 'thermal_80' | 'thermal_58';
  };
  /** The cash handover at the desk, or null when none (paid without cash, or not yet). */
  handover: {
    status: 'not_applicable' | 'pending' | 'received' | 'paid_out';
    number: string | null;
    desk: string | null;
    cashier: string | null;
    at: string | null;
  };
  /** Only for a voided bill. */
  void: {
    number: string | null;
    at: string | null;
    reason: string | null;
    /** The void's note, if any (W2-49): a copy's VOID band prints it in place of the reason. */
    note: string | null;
    /** Who asked for the void (W2-49), for a copy's VOID band. */
    by: string | null;
    approvedBy: string | null;
    reissue: string | null;
  } | null;
  lines: BillLineView[];
  /** The bill's Labour Charges (W2-39, D-149): each fitter's charge, − a refund; none on most bills. */
  labour: { lineNo: number; fitterCode: string | null; fitterName: string | null; amount: number }[];
  /** `labour`: the Labour Charges in the total, the fitters' money (W2-39). */
  totals: {
    lines: number;
    billDiscount: number;
    rounding: number;
    tax: number;
    labour: number;
    total: number;
  };
  /** The bill discount's approval, if it needed one. */
  billApprovals: BillApprovalView[];
  payments: BillPaymentView[];
  /** Only with cost.view. */
  cost: { cost: number; profit: number; marginBp: number | null; noCostLines: number } | null;
  related: {
    /** Returns made against this bill, in order. */
    returns: { number: string; date: string; status: 'finalized' | 'voided'; total: number }[];
    returnOf: string | null;
    reissueOf: string | null;
    /** Other approvals on the bill: a credit limit, a no-receipt return, a void, a reprint… */
    approvals: BillApprovalView[];
    journal: string | null;
  };
  /**
   * A bill corrected in the back office, or a version that corrects one (W2-50, D-159); null for any other bill.
   * Optional: a counter's Find bill (W2-49) reads this answer too.
   */
  correction?: BillCorrectionView | null;
  /** Every cash handover of the bill's versions, in order (W2-50): the bill's own and each correction's difference. */
  handovers?: BillHandoverView[];
  /** Whether the person may correct it, and why not (`correctionProblems`); null without `sales.bill.correct`. */
  canCorrect?: { problems: string[] } | null;
}

export interface BillCorrectionView {
  /** The version this one replaces; null on a counter's bill. */
  replaces: { id: string; number: string } | null;
  /** The version that replaces this one; null while it is current. */
  replacedBy: { id: string; number: string } | null;
  /** This version's correction: why, by whom and when (null on a counter's bill). */
  reason: string | null;
  note: string | null;
  by: string | null;
  at: string | null;
  /** What the version it replaces totalled and how it was paid, for *Paid on C02-S000412*. */
  paidBefore: { number: string; total: number; payments: { name: string; amount: number }[] } | null;
  /** What the desk collects (> 0) or gives back (< 0) for this version. */
  cashDue: number;
}

export interface BillHandoverView {
  number: string;
  /** The version it settled. */
  billNumber: string;
  kind: 'in' | 'payout';
  amount: number;
  desk: string;
  cashier: string;
  at: string;
}

/**
 * A bill read by a counter's Find bill (W2-49, D-158): Bill details' answer for a bill of the counter's own branch,
 * never with cost (`values` false, `cost` and each line's cost and profit null) nor the trace link, and how many
 * copies have been printed of it on any counter (its `bill.reprinted` events).
 */
export interface CounterBillView extends BillView {
  copies: number;
}

// ---- Bills and Returns: the sales documents as lists (W2-11, D-126) ----

/** A bill's or return's customer: a customer on file, else none (the walk-in's phone, if given, is beside it). */
export interface SalesDocumentCustomer {
  id: string;
  code: string;
  name: string;
}

/** A copy printed in the back office, logged (POST /api/sales/bills/:number/copies, W2-74): when, as it prints. */
export interface BillCopyView {
  at: string;
}

export interface BillListRow {
  id: string;
  number: string;
  /** On the counter's clock. */
  at: string;
  customer: SalesDocumentCustomer | null;
  walkinPhone: string | null;
  /** The number of lines. */
  items: number;
  total: number;
  /** Each method's name, in bill order. */
  paidBy: string[];
  /** `replaced`: listed only when its number is searched (W2-50). */
  status: 'finalized' | 'voided' | 'replaced';
  voidNumber: string | null;
  /** A version made in the back office: the number it replaces (W2-50). */
  replacesNumber?: string | null;
}

export interface BillListView {
  money: ReportMoney;
  from: string;
  to: string;
  /** The shop's payment methods, for the filter. */
  methods: { code: string; name: string }[];
  /** The first 2,000; the total and the CSV count them all. */
  rows: BillListRow[];
  truncated: boolean;
  /** Finalized bills only: a voided bill is listed and left out. */
  total: { count: number; amount: number };
}

export interface ReturnListRow {
  id: string;
  number: string;
  at: string;
  kind: 'return' | 'exchange';
  /** The bill it returns; null: no receipt. */
  originalBill: string | null;
  customer: SalesDocumentCustomer | null;
  walkinPhone: string | null;
  /** Thousandths, above 0. */
  itemsBack: number;
  /** The returned lines' reason, or `several` when they differ. */
  reason: string;
  /** The document's total: below 0 a refund; an exchange's net. */
  total: number;
  /** A cash refund paid at the desk, not yet, or nothing to pay in cash. */
  refund: 'paid' | 'pending' | 'none';
  refundDesk: string | null;
  /** `replaced`: corrected since (W2-54), listed only when its number is searched. */
  status: 'finalized' | 'voided' | 'replaced';
  /** A version made in the back office: the number it replaces. */
  replacesNumber: string | null;
}

export interface ReturnListView {
  money: ReportMoney;
  from: string;
  to: string;
  rows: ReturnListRow[];
  truncated: boolean;
  /** Finalized only. */
  total: { count: number; amount: number };
}

// ---- Send diagnostics (PLT-12) ----

export const DiagnosticEvent = z.strictObject({
  at: z.string().max(40),
  kind: z.string().max(80),
  detail: z.unknown(),
});

/** What a counter sends: who sent it (a manager, after their PIN), its health and its last 5,000 events. */
export const DiagnosticsUpload = z.strictObject({
  sentByUserId: z.uuid(),
  atDevice: z.iso.datetime(),
  health: z.record(z.string(), z.unknown()),
  events: z.array(DiagnosticEvent).max(5000),
});
export type DiagnosticsUpload = z.infer<typeof DiagnosticsUpload>;

export interface DiagnosticsRow {
  id: string;
  receivedAt: string;
  atDevice: string;
  sentByName: string;
  eventCount: number;
}

// ---- Held bills (W2-71, D-180): what waits on the counters, what became of the rest ----

/** The list's three views: still held (open on a counter too), billed, deleted by an owner. */
export const HELD_BILL_VIEWS = ['held', 'billed', 'deleted'] as const;
export type HeldBillListStatus = (typeof HELD_BILL_VIEWS)[number];

export interface HeldBillListRow {
  id: string;
  /** Its name; without one it goes by its customer. */
  label: string | null;
  customer: SalesDocumentCustomer | null;
  walkinPhone: string | null;
  heldAt: string;
  heldBy: string;
  heldOn: string;
  /** Items and Labour Charges on it now. */
  items: number;
  /** What it comes to now; for a billed one, what it came to when it was first held. */
  total: number;
  pickListAt: string | null;
  /** The counter that has it open. */
  open: { on: string; by: string; at: string } | null;
  billed: {
    number: string;
    at: string;
    on: string;
    by: string;
    total: number;
    /** What came off before: how many items or fitters' charges, and their value as held. */
    takenOff: number;
    takenOffValue: number;
  } | null;
  /** `on` is null for one deleted in the back office. */
  deleted: { at: string; on: string | null; by: string; reason: string; note: string | null } | null;
}

export interface HeldBillListView {
  money: ReportMoney;
  status: HeldBillListStatus;
  /** Billed or deleted on these business dates; null for the held ones, which are listed whatever their age. */
  from: string | null;
  to: string | null;
  /** When this was read: the list never refreshes by itself (owner, 2026-12-29). */
  at: string;
  /** Every counter and person with a held bill in this view, for the filters. */
  counters: string[];
  people: { id: string; name: string }[];
  /** The first 2,000; the totals and the CSV count them all. */
  rows: HeldBillListRow[];
  truncated: boolean;
  totals: { count: number; total: number; takenOffValue: number; billed: number };
}

/** What came off between a recall and the next hold or the payment. Quantities in thousandths, charges in paisa. */
export interface HeldTakenOff {
  kind: 'item' | 'labour';
  /** The item's code and name, or the fitter's name. */
  code: string | null;
  name: string;
  unit: string | null;
  before: number;
  after: number;
  value: number;
}

export interface HeldBillEvent {
  id: string;
  kind: 'held' | 'recalled' | 'put_back' | 'pick_list' | 'billed' | 'deleted';
  at: string;
  by: string;
  /** The counter; null in the back office. */
  on: string | null;
  /** A hold after the first, or a second sale of one bill. */
  again: boolean;
  /** An opening that took the bill over from another one. */
  tookOver: boolean;
  /** Whose PIN it was: the owner's, for a delete at a counter or a bill taken over. */
  approvedBy: string | null;
  /** A delete by somebody who may not: kept, and it changed nothing. */
  refused: boolean;
  takenOff: HeldTakenOff[];
  /** A sale's number and total; a hold's total. */
  number: string | null;
  total: number | null;
  reason: string | null;
  note: string | null;
}

/** One held bill, as it is now or as it was last held, with its history. */
export interface HeldBillView {
  money: ReportMoney;
  shopName: string;
  at: string;
  bill: HeldBillListRow;
  tier: string | null;
  lastRecalled: { at: string; by: string; on: string } | null;
  lines: {
    itemId: string;
    code: string;
    name: string;
    bin: string | null;
    unit: string;
    qty: number;
    unitPrice: number;
    /** As the counter's paper has it (W2-73, D-182): its price before the discount, and what came off (`shownLine`). */
    rate: number;
    discount: number | null;
    amount: number;
  }[];
  labour: { fitter: string; amount: number }[];
  /**
   * The counter's figures (W2-73, D-182): lines and charges together, then, 0 or below, what comes back on an exchange
   * and the bill's discount. Null when the server can't read the counter's copy of the bill.
   */
  figures: { subtotal: number; returned: number; discount: number; rounding: number } | null;
  /** All of it in one: total less lines and charges. */
  other: number;
  total: number;
  /** Lines still at their list price, whose list price is another now (none once it is over). */
  prices: { itemId: string; code: string; name: string; was: number; now: number }[];
  /** Oldest first. */
  history: HeldBillEvent[];
}

/** `POST /api/held-bills/:id/delete`, for `pos.held.delete`: an owner. */
export const DeleteHeldBill = z.strictObject({
  reason: z.enum(['customer_did_not_return', 'parts_did_not_fit', 'held_by_mistake', 'other']),
  note: z.string().max(500).nullable(),
});
export type DeleteHeldBill = z.infer<typeof DeleteHeldBill>;

/** Why it wasn't deleted (409): a counter has it open, or it is over. */
export interface DeleteHeldBillRefusal {
  error: 'held_open' | 'held_billed' | 'held_deleted';
  /** Who has it open and where; or the bill's number. */
  on?: string;
  by?: string;
  number?: string;
}
