import { z } from 'zod';

// Purchasing in the back office (W1-16 plan; PUR-01, PUR-02, PUR-03, PUR-09). Money in paisa and quantities in
// thousandths, as integers (CLAUDE.md rule 1); dates as YYYY-MM-DD.

const Id = z.uuid();
const Day = z.iso.date();
const RowVersion = z.string().regex(/^\d+$/);
/** A bank account, or the shop's safe (W2-51, D-160); never the cash drawer, which is the desk's. */
const Place = z.union([Id, z.literal('safe')]);
/** Pay out of the safe although its balance in the books would go below zero (D-160: asked once, never refused). */
const AllowSafeBelowZero = z.boolean().default(false);
const Text = (max: number) =>
  z
    .string()
    .max(max)
    .transform((s) => (s.trim() === '' ? null : s.trim()))
    .nullable();

export const CreateSupplierRequest = z.strictObject({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(120),
  contactPerson: Text(120).optional(),
  phones: z.array(z.string().trim().min(1).max(30)).max(5).optional(),
  address: Text(240).optional(),
  city: Text(60).optional(),
  termsDays: z.number().int().min(0).max(365).nullable().optional(),
  labelAbbr: Text(10).optional(),
  notes: Text(500).optional(),
});
export type CreateSupplierRequest = z.infer<typeof CreateSupplierRequest>;

export const UpdateSupplierRequest = CreateSupplierRequest.omit({ code: true })
  .partial()
  .extend({ rowVersion: RowVersion, status: z.enum(['active', 'inactive']).optional() });
export type UpdateSupplierRequest = z.infer<typeof UpdateSupplierRequest>;

const ReceiptLine = z.strictObject({
  itemId: Id.nullable(),
  qty: z.number().int(),
  unitCost: z.number(),
  lineDiscount: z.number().int(),
});

/** A goods receipt draft as the purchaser types it; everything may be half-done until Post. */
export const ReceiptDraft = z.strictObject({
  supplierId: Id.nullable(),
  billNo: Text(40),
  billDate: Day.nullable(),
  receivedOn: Day,
  locationId: Id,
  /** Paid with the receipt from a bank or the safe (D-160); null = on the supplier's account (owner answer 1). */
  paidFrom: Place.nullable(),
  billDiscount: z.number().int(),
  billTotal: z.number().int().nullable(),
  notes: Text(500),
  lines: z.array(ReceiptLine).max(200),
  /** An amendment's reason (W2-31, owner answer 3: required to post it); ignored on any other receipt. */
  amendReason: Text(500).optional(),
});
export type ReceiptDraft = z.infer<typeof ReceiptDraft>;
export const SaveReceiptRequest = ReceiptDraft.extend({ rowVersion: RowVersion });

/** Who else has this supplier's bill (W2-18): asked when the bill number is left or the supplier changes. */
export const BillNoQuery = z.strictObject({
  supplier: Id,
  billNo: z.string().max(40),
  /** The receipt being typed, left out of the answer. */
  except: Id.optional(),
});
export interface BillNoLookup {
  /** The posted receipt with this supplier's bill (compared by `billNoKey`), if any. */
  posted: { id: string; number: string } | null;
  /** How many other drafts have it. */
  drafts: number;
}

const ReturnLine = z.strictObject({
  itemId: Id.nullable(),
  receiptLineId: Id.nullable().optional(),
  qty: z.number().int(),
  unitCost: z.number(),
});

export const ReturnDraft = z.strictObject({
  supplierId: Id.nullable(),
  goodsReceiptId: Id.nullable().optional(),
  locationId: Id,
  returnedOn: Day,
  reason: z.string().max(40).nullable(),
  note: Text(500),
  lines: z.array(ReturnLine).max(200),
  /** An amendment's reason (W2-34, owner answer 3: required to post it); ignored on any other return. */
  amendReason: Text(500).optional(),
});
export type ReturnDraft = z.infer<typeof ReturnDraft>;
export const SaveReturnRequest = ReturnDraft.extend({ rowVersion: RowVersion });

export const PostRequest = z.strictObject({ rowVersion: RowVersion, allowSafeBelowZero: AllowSafeBelowZero });

/** Cancel a posted goods receipt (W2-31, D-143): the reason is required (owner answer 3). */
export const CancelReceiptRequest = z.strictObject({ reason: z.string().max(500) });

/** Cancel a posted purchase return (W2-34, D-144): the reason is required (owner answer 3). */
export const CancelReturnRequest = z.strictObject({ reason: z.string().max(500) });

export const SupplierPaymentRequest = z.strictObject({
  supplierId: Id,
  /** A bank, or the safe (W2-51, D-160). */
  paidFrom: Place,
  amount: z.number().int().positive(),
  paidOn: Day,
  reference: Text(60),
  allowSafeBelowZero: AllowSafeBelowZero,
});
export type SupplierPaymentRequest = z.input<typeof SupplierPaymentRequest>;

export interface SupplierRow {
  id: string;
  code: string;
  name: string;
  phones: string[];
  termsDays: number | null;
  labelAbbr: string | null;
  status: 'active' | 'inactive';
  /** What the shop owes them (paisa); below 0 = they owe the shop. */
  balance: number;
  /** Never used anywhere (no documents, ledger entries, items or customer account): it may be deleted. */
  deletable: boolean;
}

export interface SupplierDetail {
  supplier: SupplierRow & {
    contactPerson: string | null;
    address: string | null;
    city: string | null;
    notes: string | null;
    rowVersion: string;
  };
  balance: number;
  /** Oldest first, with the running balance. */
  ledger: {
    entryDate: string;
    dueDate: string;
    kind: string;
    sourceId: string;
    number: string;
    /** Where a back-office payment went or came from, by name: a bank, a wallet or the safe; null for any other line (W2-58). */
    place: string | null;
    amount: number;
    balance: number;
  }[];
}

export interface ReceiptLineView {
  id: string;
  lineNo: number;
  itemId: string | null;
  code: string | null;
  name: string | null;
  qty: number;
  unitCost: number;
  lineDiscount: number;
  /** After posting: the exact net value; before, as the check computes it. */
  value: number | null;
  netUnitCost: number | null;
  allowsFraction: boolean;
  lastCost: number | null;
  retail: number | null;
  /** A posted receipt's line: what is still left to send back (received less posted returns), in thousandths, so a
   * return from it is checked as it is typed (W2-16). Null on a draft. */
  returnable: number | null;
  /** The item's unit code (PCS, MTR), for the posted document (W2-41); null on a line with no item yet. */
  unit: string | null;
  /** What the Shop and the Godown have of the item now, in thousandths (W2-74); null on a posted receipt or no item. */
  onHand: number | null;
}

/**
 * A goods receipt's or purchase return's facts for its document page (W2-41, D-151). The posted ones (`postedBy`,
 * `journal`, `account`) are null on a draft.
 */
export interface PurchaseDocumentFacts {
  supplierCode: string | null;
  /** The shop's name and the receiving branch's header lines (`billHeaderLines`, without a counter's profile). */
  sheet: { shopName: string; headerLines: string[] };
  /** When this version's draft was first saved (`createdBy` says who). */
  createdAt: string;
  /** Who posted this version. */
  postedBy: string | null;
  /** The journal entry it posted. */
  journal: string | null;
  /** What the shop owed the supplier just before this version's ledger entries, and just after (by posting order). */
  account: { before: number; after: number } | null;
}

export interface ReceiptView {
  receipt: {
    id: string;
    number: string | null;
    status: 'draft' | 'posted';
    supplierId: string | null;
    supplierName: string | null;
    billNo: string | null;
    billDate: string | null;
    receivedOn: string;
    locationId: string;
    paidFrom: string | null;
    billDiscount: number;
    billTotal: number | null;
    total: number | null;
    dueDate: string | null;
    notes: string | null;
    rowVersion: string;
    postedAt: string | null;
    /** W2-31 (D-143): 0 for an original, then 1, 2…; a cancellation; why it was amended or cancelled. */
    version: number;
    cancelled: boolean;
    amendReason: string | null;
    /** The version this one replaces. */
    replaces: { id: string; number: string } | null;
    /** The posted version that replaced this one: it is no longer current. */
    replacedBy: {
      id: string;
      number: string;
      cancelled: boolean;
      reason: string | null;
      by: string | null;
      at: string;
    } | null;
    /** A draft amendment of this one, open now. */
    openAmendment: { id: string } | null;
    /** Who made this version: for a cancellation, who cancelled it (W2-32). */
    createdBy: string | null;
  };
  lines: ReceiptLineView[];
  /**
   * An amendment's changes from the version it replaces, item by item (`receiptVersionChanges`); null on an original
   * or while the draft's lines can't be valued.
   */
  changes:
    | {
        itemId: string;
        code: string | null;
        name: string | null;
        before: { qty: number; value: number };
        after: { qty: number; value: number };
        kept: number;
        removed: { qty: number; value: number };
        added: { qty: number; value: number };
        costChange: number;
      }[]
    | null;
  check: {
    problems: { problem: string; row: number | null }[];
    warnings: { warning: string; row: number }[];
    total: number | null;
    difference: number | null;
  };
  /** W2-41: the document's facts, and the posted returns made from any version of this receipt (each current one). */
  document: PurchaseDocumentFacts & {
    returns: { id: string; number: string; date: string; total: number; cancelled: boolean }[];
  };
}

export interface ReturnView {
  purchaseReturn: {
    id: string;
    number: string | null;
    status: 'draft' | 'posted';
    supplierId: string | null;
    supplierName: string | null;
    goodsReceiptId: string | null;
    goodsReceiptNumber: string | null;
    locationId: string;
    returnedOn: string;
    reason: string | null;
    note: string | null;
    total: number | null;
    rowVersion: string;
    postedAt: string | null;
    /** W2-34 (D-144), as a receipt's (W2-31): 0 for an original, then 1, 2…; a cancellation; why. */
    version: number;
    cancelled: boolean;
    amendReason: string | null;
    /** The version this one replaces. */
    replaces: { id: string; number: string } | null;
    /** The posted version that replaced this one: it is no longer current. */
    replacedBy: {
      id: string;
      number: string;
      cancelled: boolean;
      reason: string | null;
      by: string | null;
      at: string;
    } | null;
    /** A draft amendment of this one, open now. */
    openAmendment: { id: string } | null;
    /** Who made this version: for a cancellation, who cancelled it. */
    createdBy: string | null;
  };
  lines: {
    id: string;
    lineNo: number;
    itemId: string | null;
    code: string | null;
    name: string | null;
    receiptLineId: string | null;
    qty: number;
    unitCost: number;
    allowsFraction: boolean;
    /** What the linked receipt line still has; null = not linked. */
    returnable: number | null;
    /** The item's unit code (W2-41); null on a line with no item yet. */
    unit: string | null;
  }[];
  check: { problems: { problem: string; row: number | null }[]; total: number | null };
  /**
   * A draft's: what its location can give to it of each item on its lines, in thousandths (D-145): what it holds now,
   * plus what the version an amendment replaces sent back. More than that is not_on_hand. Null once posted.
   */
  onHand: Record<string, number> | null;
  /**
   * An amendment's changes from the version it replaces, item by item (`receiptVersionChanges`, each line valued at
   * qty × its cost back); null on an original or while the draft's lines can't be valued.
   */
  changes: ReceiptView['changes'];
  /** W2-41: the document's facts, and the supplier's bill number on the receipt it returns from. */
  document: PurchaseDocumentFacts & { supplierBillNo: string | null };
}

export interface DocumentRow {
  id: string;
  number: string | null;
  status: 'draft' | 'posted';
  supplierName: string | null;
  date: string;
  billNo: string | null;
  amount: number | null;
  /**
   * It was cancelled (receipts W2-33, returns W2-34). The list shows each document once, as it stands now: an amended
   * one's latest version, a cancelled one marked; never a replaced version or a cancellation.
   */
  cancelled?: boolean;
}

/**
 * The goods receipts or purchase returns list (W2-44 part D, D-154): the drafts first, whatever their dates (unfinished
 * work), then the period's documents, newest first; the period is This month unless asked, at most 92 days.
 */
export interface PurchaseListView {
  money: { locale: string; currency: string; minorUnits: number };
  from: string;
  to: string;
  /** The posted ones that stand: a draft isn't final, and a cancelled one is undone. */
  total: { count: number; amount: number };
}
export interface ReceiptListView extends PurchaseListView {
  receipts: DocumentRow[];
}
export interface PurchaseReturnListView extends PurchaseListView {
  returns: DocumentRow[];
}

export interface PurchasingLookups {
  locations: { id: string; code: string; name: string }[];
  bankAccounts: { id: string; code: string; name: string }[];
  suppliers: { id: string; code: string; name: string }[];
  live: boolean;
  money: { locale: string; currency: string; minorUnits: number };
  /**
   * `amend`: amend or cancel a posted receipt (pur.receipt.amend, W2-31); `amendReturn`: a posted return
   * (pur.return.amend, W2-34).
   */
  can: { receive: boolean; payByBank: boolean; amend: boolean; amendReturn: boolean };
  /** The shop's lock date (D-108): a document dated on or before it can't post; null = none. */
  lockDate: string | null;
  /** The shop's business date now (04:00 cut-off): the forms' default and latest date (W2-05). */
  today: string;
}
