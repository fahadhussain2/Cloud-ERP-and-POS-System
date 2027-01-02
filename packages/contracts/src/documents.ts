import { z } from 'zod';

// Documents a device writes to its outbox and pushes (sync spec §6). The device signs canonicalJson(document).

/** Whole minor units, as a safe integer (CLAUDE.md rule 1). */
const Money = z.int();
const NonNegativeMoney = z.int().nonnegative();
/** Thousandths, above 0. */
const Qty = z.int().positive();
const Instant = z.iso.datetime();

const PaymentMethod = z.enum([
  'cash',
  'bank_transfer',
  'raast',
  'jazzcash',
  'easypaisa',
  'card',
  'on_account',
]);
const PriceReason = z.enum(['customer_bargain', 'old_stock', 'market_price', 'regular_customer', 'other']);
/** Going over a credit limit or the offline cap (W1-09, owner answer 2). */
const CreditReason = z.enum(['pay_soon', 'regular_customer', 'owner_instruction', 'other']);

const SaleLine = z.strictObject({
  lineNo: z.int().positive(),
  itemId: z.uuid(),
  qty: Qty,
  listPrice: NonNegativeMoney.nullable(),
  floorPrice: NonNegativeMoney.nullable(),
  unitPrice: NonNegativeMoney,
  /**
   * The price before the typed discount (W2-79, D-188), on a line where it says more than the list price does. Additive,
   * so every bill written before still parses (D-096).
   */
  rate: NonNegativeMoney.optional(),
  lineDiscount: Money,
  billShare: NonNegativeMoney,
  lineTotal: NonNegativeMoney,
});

/**
 * Labour Charges (W2-39, D-149): a fitter's charge on the bill, his money and not the shop's sales; numbered after the
 * item lines. Optional and additive, so every bill written before still parses (D-096).
 */
const LabourLine = z.strictObject({
  lineNo: z.int().positive(),
  fitterId: z.uuid(),
  amount: z.int().positive(),
});
/** Why a manager let one line of Labour Charges go above the shop's limit (W2-39, answer 5). */
const LabourReason = z.enum(['big_job', 'regular_customer', 'owner_instruction', 'other']);

const Payment = z.strictObject({
  method: PaymentMethod,
  amount: z.int().positive(),
  cashReceived: NonNegativeMoney.nullable(),
  changeDue: NonNegativeMoney.nullable(),
  reference: z.string().min(1).max(40).nullable(),
  /** The bank it went into, or a refund came from (W2-23, D-131); absent from a counter from before W2-23. */
  bankAccountId: z.uuid().optional(),
});

const approvalFields = {
  requestedBy: z.uuid(),
  approvedBy: z.uuid(),
  note: z.string().nullable(),
  at: Instant,
};

const PriceOverride = z
  .strictObject({
    kind: z.enum(['below_list', 'below_floor']),
    lineNo: z.int().positive().nullable(),
    reason: PriceReason,
    ...approvalFields,
    values: z.union([
      z.strictObject({
        list: NonNegativeMoney.nullable(),
        floor: NonNegativeMoney.nullable(),
        price: NonNegativeMoney,
      }),
      z.strictObject({
        billDiscount: NonNegativeMoney,
        lines: z.array(z.strictObject({ lineNo: z.int().positive(), qty: Qty, unitPrice: NonNegativeMoney })),
      }),
    ]),
  })
  // A line's approval keeps its price; the bill discount's keeps the discount and the lines (W1-07 relies on it).
  .refine((o) => (o.lineNo === null) === 'billDiscount' in o.values, {
    message: 'the values must match the override: a line price, or the bill discount',
  });

// Credit approvals (W1-09, POS spec §15): for the bill, never a line, with the figures they approved.
const CreditLimitOverride = z.strictObject({
  kind: z.literal('credit_limit'),
  lineNo: z.null(),
  reason: CreditReason,
  ...approvalFields,
  values: z.strictObject({
    limit: NonNegativeMoney.nullable(),
    balance: Money,
    unsynced: NonNegativeMoney,
    amount: NonNegativeMoney,
  }),
});
const OfflineCapOverride = z.strictObject({
  kind: z.literal('offline_cap'),
  lineNo: z.null(),
  reason: CreditReason,
  ...approvalFields,
  values: z.strictObject({ cap: NonNegativeMoney, offlineToday: NonNegativeMoney, amount: NonNegativeMoney }),
});

// A line of Labour Charges above the shop's limit (W2-39, answer 5): the limit the counter knew and the amount approved.
const LabourOverLimitOverride = z.strictObject({
  kind: z.literal('labour_over_limit'),
  lineNo: z.int().positive(),
  reason: LabourReason,
  ...approvalFields,
  values: z.strictObject({ limit: NonNegativeMoney, amount: z.int().positive() }),
});

const Override = z.union([PriceOverride, CreditLimitOverride, OfflineCapOverride, LabourOverLimitOverride]);

/** The note printed on the bill (W2-75, D-184), as `billNote` in `@erp/domain` tidies it; absent when there is none. */
const BillNote = z.string().min(1).max(200);

/** What the counter saw when it sold on account (W1-09); only on a bill with an on-account payment. */
const Credit = z.strictObject({
  offline: z.boolean(),
  balance: Money,
  balanceAsOf: Instant.nullable(),
  unsynced: NonNegativeMoney,
  offlineToday: NonNegativeMoney,
});

/**
 * A finalized sale, version 1 (sync spec §6.1, W1-06): what `buildSaleDocument` in `@erp/domain` makes and what the
 * server accepts in W1-07. Money is whole minor units, quantities thousandths. Unknown fields are refused. W1-09's
 * fields are additive and optional, so every bill written before still parses (D-096); so are W2-39's Labour Charges
 * (`labour`, `amounts.labourTotal`), and a bill may then be Labour Charges only; and so is W2-75's `note`.
 */
export const SaleDocumentV1 = z
  .strictObject({
    version: z.literal(1),
    id: z.uuid(),
    family: z.literal('S'),
    seq: z.int().positive(),
    number: z.string().regex(/^[A-Z]\d{2,}-S\d{6,}$/),
    kind: z.literal('sale'),
    deviceId: z.uuid(),
    branchId: z.uuid(),
    createdAt: Instant,
    businessDate: z.iso.date(),
    sellerId: z.uuid(),
    tierId: z.uuid(),
    customerId: z.uuid().nullable(),
    walkinPhone: z.string().nullable(),
    lines: z.array(SaleLine),
    labour: z.array(LabourLine).optional(),
    amounts: z.strictObject({
      subtotal: NonNegativeMoney,
      lineDiscountTotal: Money,
      billDiscount: NonNegativeMoney,
      rounding: Money,
      taxTotal: NonNegativeMoney,
      labourTotal: NonNegativeMoney.optional(),
      total: NonNegativeMoney,
    }),
    payments: z.array(Payment).min(1),
    cashDue: NonNegativeMoney,
    handoverStatus: z.enum(['pending', 'not_applicable']),
    overrides: z.array(Override),
    credit: Credit.optional(),
    /** W1-12: the voided bill this one reissues; absent on every other bill. */
    reissueOf: z.strictObject({ id: z.uuid(), number: z.string().regex(/^[A-Z]\d{2,}-S\d{6,}$/) }).optional(),
    note: BillNote.optional(),
    clientVersion: z.string().min(1),
  })
  .refine((d) => d.customerId === null || d.walkinPhone === null, {
    message: 'a walk-in phone only goes on a walk-in bill',
  })
  .refine((d) => d.lines.length > 0 || (d.labour?.length ?? 0) > 0, {
    message: 'a bill sells items or Labour Charges',
  });
export type SaleDocumentV1 = z.infer<typeof SaleDocumentV1>;

const BillNumber = z.string().regex(/^[A-Z]\d{2,}-S\d{6,}$/);
/**
 * A bill another document names: a counter's number, or a version the back office made of it (W2-50, D-159), with
 * -1, -2… The desk settles that version's difference and a return may be made of it; a counter numbers its own
 * documents without the suffix.
 */
const BillRef = z.string().regex(/^[A-Z]\d{2,}-S\d{6,}(?:-[1-9]\d{0,3})?$/);
const ReturnReason = z.enum(['wrong_part', 'unused_option', 'defective', 'changed_mind', 'other']);
/** Why an approver allowed a return or a refund by transfer (owner answer 3 to W1-13). */
const ReturnApprovalReason = z.enum([
  'regular_customer',
  'manufacturer_defect',
  'lost_bill',
  'before_go_live',
  'owner_instruction',
  'other',
]);

/** A returned line (W1-13): negative, with its refund, what it returns and why; no list, floor or discount. */
const ReturnedLine = z.strictObject({
  lineNo: z.int().positive(),
  itemId: z.uuid(),
  qty: z.int().negative(),
  listPrice: z.null(),
  floorPrice: z.null(),
  unitPrice: NonNegativeMoney,
  lineDiscount: z.literal(0),
  billShare: z.literal(0),
  lineTotal: z.int().negative(),
  /** The original bill's line; null without a receipt. */
  returnOf: z.strictObject({ documentId: z.uuid(), number: BillRef, lineNo: z.int().positive() }).nullable(),
  reason: ReturnReason,
  condition: z.enum(['resellable', 'defective']),
  note: z.string().min(1).max(200).nullable(),
});

const returnApprovalFields = {
  lineNo: z.null(),
  reason: ReturnApprovalReason,
  ...approvalFields,
};
/** Labour Charges refunded (W2-39, D-149): the original bill's labour line, negative; only with a `labour_refund`. */
const RefundedLabourLine = z.strictObject({
  lineNo: z.int().positive(),
  fitterId: z.uuid(),
  amount: z.int().negative(),
  returnOf: z.strictObject({ documentId: z.uuid(), number: BillRef, lineNo: z.int().positive() }),
});

const ReturnOverride = z.union([
  z.strictObject({
    // `item_found_return`: the bill was found by an item on it (W2-77, D-186).
    kind: z.enum(['return_permission', 'return_outside_policy', 'item_found_return']),
    ...returnApprovalFields,
    values: z.strictObject({}),
  }),
  z.strictObject({
    kind: z.literal('no_receipt_return'),
    ...returnApprovalFields,
    values: z.strictObject({
      lines: z
        .array(
          z.strictObject({
            lineNo: z.int().positive(),
            suggested: NonNegativeMoney.nullable(),
            price: NonNegativeMoney,
          }),
        )
        .min(1),
    }),
  }),
  z.strictObject({
    kind: z.literal('refund_transfer'),
    ...returnApprovalFields,
    values: z.strictObject({ method: PaymentMethod, amount: z.int().positive() }),
  }),
  // A manager let Labour Charges be refunded (W2-39): the original bill's labour lines and what each refunds.
  z.strictObject({
    kind: z.literal('labour_refund'),
    ...returnApprovalFields,
    values: z.strictObject({
      lines: z.array(z.strictObject({ lineNo: z.int().positive(), amount: z.int().positive() })).min(1),
    }),
  }),
]);

/** A payment on a return or exchange: as on a sale, or one refund row (negative) with no cash received or change. */
const ReturnPayment = z.strictObject({
  method: PaymentMethod,
  amount: z.int().refine((a) => a !== 0, { message: 'a payment is never 0' }),
  cashReceived: NonNegativeMoney.nullable(),
  changeDue: NonNegativeMoney.nullable(),
  reference: z.string().min(1).max(40).nullable(),
  /** The bank it went into, or a refund came from (W2-23, D-131); absent from a counter from before W2-23. */
  bankAccountId: z.uuid().optional(),
});

/**
 * A finalized return or exchange, version 2 (sync spec §6.1, POS spec §19, D-006, W1-13): what `buildReturnDocument`
 * in `@erp/domain` makes. The returned lines come first, then the sold ones (as on a sale). The total and cash due may
 * be negative (a refund, paid out at the desk) or 0 (an even exchange, with no payment). A plain sale stays version 1.
 * W2-39: Labour Charges refunded (negative, naming the original's labour line) or charged on an exchange; a return may
 * then refund Labour Charges only, with a `returnTotal` of 0 (the items' refund).
 */
export const SaleDocumentV2 = z
  .strictObject({
    version: z.literal(2),
    id: z.uuid(),
    family: z.literal('S'),
    seq: z.int().positive(),
    number: BillNumber,
    kind: z.enum(['return', 'exchange']),
    deviceId: z.uuid(),
    branchId: z.uuid(),
    createdAt: Instant,
    businessDate: z.iso.date(),
    sellerId: z.uuid(),
    tierId: z.uuid(),
    customerId: z.uuid().nullable(),
    walkinPhone: z.string().nullable(),
    lines: z.array(z.union([SaleLine, ReturnedLine])),
    labour: z.array(z.union([LabourLine, RefundedLabourLine])).optional(),
    amounts: z.strictObject({
      subtotal: NonNegativeMoney,
      lineDiscountTotal: Money,
      billDiscount: NonNegativeMoney,
      returnTotal: NonNegativeMoney,
      rounding: Money,
      taxTotal: NonNegativeMoney,
      labourTotal: Money.optional(),
      total: Money,
    }),
    payments: z.array(ReturnPayment),
    cashDue: Money,
    handoverStatus: z.enum(['pending', 'not_applicable']),
    overrides: z.array(z.union([Override, ReturnOverride])),
    credit: Credit.optional(),
    returnOf: z.strictObject({ id: z.uuid(), number: BillRef, businessDate: z.iso.date() }).optional(),
    noReceipt: z.strictObject({ ref: z.string().min(1).max(40).nullable() }).optional(),
    /** Its own (W2-75), never the original bill's. */
    note: BillNote.optional(),
    clientVersion: z.string().min(1),
  })
  .refine((d) => d.customerId === null || d.walkinPhone === null, {
    message: 'a walk-in phone only goes on a walk-in bill',
  })
  .refine((d) => (d.returnOf === undefined) !== (d.noReceipt === undefined), {
    message: 'a return names its original bill or says it has no receipt, never both',
  })
  .refine(
    (d) => {
      const returned = d.lines.filter((l) => 'returnOf' in l);
      const sold = d.lines.filter((l) => !('returnOf' in l));
      const refunded = (d.labour ?? []).filter((l) => l.amount < 0);
      const charged = (d.labour ?? []).filter((l) => l.amount > 0);
      // Returned lines first; a return has only them, an exchange both. Labour Charges count as lines (W2-39).
      return (
        returned.length + refunded.length > 0 &&
        d.lines.slice(0, returned.length).every((l) => 'returnOf' in l) &&
        (d.kind === 'return') === (sold.length + charged.length === 0)
      );
    },
    { message: 'the returned lines come first, and the kind follows from the lines' },
  )
  .refine((d) => d.amounts.returnTotal > 0 === d.lines.some((l) => 'returnOf' in l), {
    message: "the refund total is the returned items' refund",
  })
  .refine(
    (d) =>
      d.lines
        .filter((l) => 'returnOf' in l)
        .every((l) => ((l as { returnOf: unknown }).returnOf === null) === (d.noReceipt !== undefined)),
    { message: 'every returned line names its original line, unless there is no receipt' },
  );
export type SaleDocumentV2 = z.infer<typeof SaleDocumentV2>;

/**
 * A void of a finalized bill, version 1 (family V, sync spec §6.2, POS spec §18, W1-12): what `buildVoidDocument` in
 * `@erp/domain` makes. The bill is never changed (rule 3); the void names it by id and number.
 */
const SALE_VOID_FIELDS = z.strictObject({
  version: z.literal(1),
  id: z.uuid(),
  family: z.literal('V'),
  seq: z.int().positive(),
  number: z.string().regex(/^[A-Z]\d{2,}-V\d{6,}$/),
  deviceId: z.uuid(),
  branchId: z.uuid(),
  saleId: z.uuid(),
  saleNumber: z.string().regex(/^[A-Z]\d{2,}-S\d{6,}$/),
  saleBusinessDate: z.iso.date(),
  // Below 0 for a return or exchange that refunds (W2-54): its void is taken too.
  saleTotal: Money,
  saleCashDue: Money,
  userId: z.uuid(),
  approvedBy: z.uuid(),
  reason: z.enum([
    'wrong_item',
    'wrong_quantity',
    'wrong_price',
    'wrong_customer_or_payment',
    'duplicate_bill',
    'customer_cancelled',
    'other',
  ]),
  note: z.string().min(1).max(200).nullable(),
  handoverSeen: z.enum(['pending', 'not_applicable', 'unknown']),
  createdAt: Instant,
  businessDate: z.iso.date(),
  clientVersion: z.string().min(1),
});
export const SaleVoidV1 = SALE_VOID_FIELDS.refine((d) => d.reason !== 'other' || d.note !== null, {
  message: '"other" needs a note',
}).refine((d) => (d.saleCashDue === 0) === (d.handoverSeen === 'not_applicable'), {
  message: 'a bill without cash has nothing at the desk, and one with cash has',
});
export type SaleVoidV1 = z.infer<typeof SaleVoidV1>;

/**
 * What the counter knew of one payment part that brings money in (W1-23, D-111): the method, the amount, how it knew
 * (`checked`: the desk's status; `asked`: a person) and whether the money had arrived.
 */
export const PaymentCheck = z.strictObject({
  method: PaymentMethod.exclude(['on_account']),
  amount: z.int().positive(),
  known: z.enum(['checked', 'asked']),
  answer: z.enum(['arrived', 'not_arrived']),
});

/**
 * A void, version 2 (W1-23, D-111): V1 with `paymentChecks`, what the counter knew of each part of the bill's payment
 * that brings money in. Every void the counter makes from W1-23 on; push still takes V1.
 */
export const SaleVoidV2 = SALE_VOID_FIELDS.extend({
  version: z.literal(2),
  paymentChecks: z
    .array(PaymentCheck)
    .refine((checks) => new Set(checks.map((c) => c.method)).size === checks.length, {
      message: 'each method once',
    }),
})
  .refine((d) => d.reason !== 'other' || d.note !== null, { message: '"other" needs a note' })
  .refine((d) => (d.saleCashDue === 0) === (d.handoverSeen === 'not_applicable'), {
    message: 'a bill without cash has nothing at the desk, and one with cash has',
  });
export type SaleVoidV2 = z.infer<typeof SaleVoidV2>;

/** Items and Labour Charges on a held bill when it was held or billed (W2-71): what the back office shows. */
const HeldContent = z.strictObject({
  customerId: z.uuid().nullable(),
  walkinPhone: z.string().min(1).max(40).nullable(),
  lines: z.array(z.strictObject({ itemId: z.uuid(), qty: Qty, unitPrice: NonNegativeMoney })),
  labour: z.array(z.strictObject({ fitterId: z.uuid(), amount: z.int().positive() })),
  /** Below 0 when more comes back on the bill than is sold. */
  total: Money,
});

const HELD_STEP_FIELDS = {
  version: z.literal(1),
  id: z.uuid(),
  family: z.literal('P'),
  seq: z.int().positive(),
  number: z.string().regex(/^[A-Z]\d{2,}-P\d{6,}$/),
  heldBillId: z.uuid(),
  deviceId: z.uuid(),
  branchId: z.uuid(),
  userId: z.uuid(),
  createdAt: Instant,
  businessDate: z.iso.date(),
  clientVersion: z.string().min(1),
};

/**
 * One step of a held bill (family P, W2-71, D-180, POS spec §17), what `buildHeldStep` in `@erp/domain` makes. It
 * never touches the sale, the stock or the money. `openingId` names one recall and is repeated by the step that ends
 * it; `baseId` is the `held` step the bill was opened from. `bill` is the counter's own open bill, passed on as it is
 * to the counter that opens it next: the server never reads it.
 */
export const HeldStepV1 = z
  .discriminatedUnion('kind', [
    z.strictObject({
      ...HELD_STEP_FIELDS,
      kind: z.literal('held'),
      openingId: z.uuid().nullable(),
      baseId: z.uuid().nullable(),
      label: z.string().min(1).max(40).nullable(),
      pickList: z.boolean(),
      content: HeldContent,
      bill: z.record(z.string(), z.unknown()),
    }),
    z.strictObject({
      ...HELD_STEP_FIELDS,
      kind: z.literal('recalled'),
      openingId: z.uuid(),
      baseId: z.uuid(),
      takesOver: z.uuid().nullable(),
      approvedBy: z.uuid().nullable(),
    }),
    z.strictObject({ ...HELD_STEP_FIELDS, kind: z.literal('put_back'), openingId: z.uuid() }),
    z.strictObject({ ...HELD_STEP_FIELDS, kind: z.literal('pick_list') }),
    z.strictObject({
      ...HELD_STEP_FIELDS,
      kind: z.literal('billed'),
      openingId: z.uuid(),
      baseId: z.uuid(),
      saleId: z.uuid(),
      saleNumber: z.string().regex(/^[A-Z]\d{2,}-S\d{6,}$/),
      content: HeldContent,
    }),
    z.strictObject({
      ...HELD_STEP_FIELDS,
      kind: z.literal('deleted'),
      approvedBy: z.uuid(),
      reason: z.enum(['customer_did_not_return', 'parts_did_not_fit', 'held_by_mistake', 'other']),
      note: z.string().min(1).max(200).nullable(),
    }),
  ])
  .refine((d) => d.kind !== 'held' || (d.openingId === null) === (d.baseId === null), {
    message: 'a bill held again names the opening it ends and the hold it came from',
  })
  .refine((d) => d.kind !== 'deleted' || d.reason !== 'other' || d.note !== null, {
    message: '"other" needs a note',
  });
export type HeldStepV1 = z.infer<typeof HeldStepV1>;

// The cash desk's documents (W1-10, cash desk spec): a handover or refund payout (family H) and a session's open or
// close (family Z). What `buildHandoverDocument` and `buildSessionDocument` in `@erp/domain` make.
const DESK_NUMBER = {
  H: /^[A-Z]\d{2,}-H\d{6,}$/,
  R: /^[A-Z]\d{2,}-R\d{6,}$/,
  M: /^[A-Z]\d{2,}-M\d{6,}$/,
  Z: /^[A-Z]\d{2,}-Z\d{6,}$/,
} as const;
const DeskNumber = (family: keyof typeof DESK_NUMBER) => z.string().regex(DESK_NUMBER[family]);

/** A cash handover in, or a refund paid out: its own document; the sale is never touched (rule 3). */
export const CashHandoverV1 = z
  .strictObject({
    version: z.literal(1),
    id: z.uuid(),
    family: z.literal('H'),
    seq: z.int().positive(),
    number: DeskNumber('H'),
    kind: z.enum(['in', 'payout']),
    deviceId: z.uuid(),
    branchId: z.uuid(),
    sessionId: z.uuid(),
    cashierId: z.uuid(),
    billNumber: BillRef,
    /** null when the desk knew the bill only from its scanned code. */
    saleDocumentId: z.uuid().nullable(),
    /** The posted figure: the cash due, or the refund, as a positive amount. */
    amount: z.int().positive(),
    cashReceived: NonNegativeMoney.nullable(),
    changeGiven: NonNegativeMoney.nullable(),
    correctedFrom: NonNegativeMoney.nullable(),
    method: z.enum(['queue', 'scan', 'auto']),
    createdAt: Instant,
    businessDate: z.iso.date(),
    clientVersion: z.string().min(1),
  })
  .refine(
    (d) => d.kind === 'in' || (d.cashReceived === null && d.changeGiven === null && d.correctedFrom === null),
    {
      message: 'a payout records no cash received, change or correction',
    },
  );
export type CashHandoverV1 = z.infer<typeof CashHandoverV1>;

/** A cash session's open (with its float) or close (with the expected cash, not a count, until W1-11). */
export const CashSessionV1 = z
  .strictObject({
    version: z.literal(1),
    id: z.uuid(),
    family: z.literal('Z'),
    seq: z.int().positive(),
    number: DeskNumber('Z'),
    event: z.enum(['open', 'close']),
    sessionId: z.uuid(),
    deviceId: z.uuid(),
    branchId: z.uuid(),
    userId: z.uuid(),
    openingFloat: NonNegativeMoney.nullable(),
    expectedCash: Money.nullable(),
    createdAt: Instant,
    businessDate: z.iso.date(),
    clientVersion: z.string().min(1),
  })
  .refine(
    (d) =>
      d.event === 'open'
        ? d.openingFloat !== null && d.expectedCash === null && d.sessionId === d.id
        : d.openingFloat === null && d.expectedCash !== null && d.sessionId !== d.id,
    { message: 'an open carries its float and is its own session; a close carries the expected cash' },
  );
export type CashSessionV1 = z.infer<typeof CashSessionV1>;

// The desk's other documents (W1-11, cash desk spec): a customer collection (family R), a cash-out or safe movement
// (family M), and the counted session close (CashSessionV2). What `buildCollectionDocument`, `buildCashMovementDocument`
// and `buildSessionDocument` in `@erp/domain` make.
const Note = z.string().min(1).max(200).nullable();
const Reference = z.string().min(1).max(40).nullable();

/** A customer paying what they owe at the desk (CSH-05). */
export const CustomerCollectionV1 = z.strictObject({
  version: z.literal(1),
  id: z.uuid(),
  family: z.literal('R'),
  seq: z.int().positive(),
  number: DeskNumber('R'),
  deviceId: z.uuid(),
  branchId: z.uuid(),
  sessionId: z.uuid(),
  cashierId: z.uuid(),
  partyId: z.uuid(),
  customerCode: z.string().min(1),
  customerName: z.string().min(1),
  methodId: z.uuid(),
  methodCode: PaymentMethod.exclude(['on_account']),
  /** The bank it went into, or a refund came from (W2-23, D-131); absent from a counter from before W2-23. */
  bankAccountId: z.uuid().optional(),
  amount: z.int().positive(),
  reference: Reference,
  note: Note,
  /** The desk's figure, printed on the receipt; never posted. */
  balanceBefore: Money,
  createdAt: Instant,
  businessDate: z.iso.date(),
  clientVersion: z.string().min(1),
});
export type CustomerCollectionV1 = z.infer<typeof CustomerCollectionV1>;

const MOVEMENT_TARGET = {
  expense: 'expenseCategoryId',
  supplier_payment: 'partyId',
  bank_deposit: 'bankAccountId',
  to_safe: null,
  from_safe: null,
  void_cash: null,
  fitter_payment: 'partyId',
  fitter_payback: 'partyId',
} as const;

/** Cash out of the drawer (CSH-06), or between the drawer and the safe (owner answer 3 to W1-11). */
export const CashMovementV1 = z
  .strictObject({
    version: z.literal(1),
    id: z.uuid(),
    family: z.literal('M'),
    seq: z.int().positive(),
    number: DeskNumber('M'),
    kind: z.enum(['expense', 'supplier_payment', 'bank_deposit', 'to_safe', 'from_safe']),
    deviceId: z.uuid(),
    branchId: z.uuid(),
    sessionId: z.uuid(),
    cashierId: z.uuid(),
    amount: z.int().positive(),
    expenseCategoryId: z.uuid().nullable(),
    partyId: z.uuid().nullable(),
    bankAccountId: z.uuid().nullable(),
    targetName: z.string().min(1).nullable(),
    note: Note,
    reference: Reference,
    createdAt: Instant,
    businessDate: z.iso.date(),
    clientVersion: z.string().min(1),
  })
  .refine(
    (d) =>
      (['expenseCategoryId', 'partyId', 'bankAccountId'] as const).every(
        (field) => (d[field] !== null) === (MOVEMENT_TARGET[d.kind] === field),
      ),
    { message: 'each kind names exactly its own category, supplier or bank account' },
  )
  .refine((d) => d.note !== null || MOVEMENT_TARGET[d.kind] === null, {
    message: 'a cash-out needs a note',
  });
export type CashMovementV1 = z.infer<typeof CashMovementV1>;

/**
 * A cash movement, version 2 (W1-23, D-111): V1's kinds, plus `void_cash`: the full cash a desk took for a voided bill,
 * given back with the PIN of a `pos.void` holder (`approvedByUserId`) who isn't the session's cashier. A `void_cash`
 * names its bill and nothing else; the other kinds are as in V1, without a bill or an approver. W2-39 adds
 * `fitter_payment` (V2 only): it names the fitter, with or without a note. W2-50 (D-159) adds `fitter_payback` (V2
 * only): cash in from a fitter who owes the shop, named the same way.
 */
export const CashMovementV2 = z
  .strictObject({
    version: z.literal(2),
    id: z.uuid(),
    family: z.literal('M'),
    seq: z.int().positive(),
    number: DeskNumber('M'),
    kind: z.enum([
      'expense',
      'supplier_payment',
      'bank_deposit',
      'to_safe',
      'from_safe',
      'void_cash',
      // W2-39 (D-149): the fitter's Labour Charges paid from the drawer; names the fitter in `partyId`.
      'fitter_payment',
      // W2-50 (D-159): cash a fitter pays back when they owe the shop; names the fitter in `partyId`.
      'fitter_payback',
    ]),
    deviceId: z.uuid(),
    branchId: z.uuid(),
    sessionId: z.uuid(),
    cashierId: z.uuid(),
    amount: z.int().positive(),
    expenseCategoryId: z.uuid().nullable(),
    partyId: z.uuid().nullable(),
    bankAccountId: z.uuid().nullable(),
    targetName: z.string().min(1).nullable(),
    note: Note,
    reference: Reference,
    billNumber: z
      .string()
      .regex(/^[A-Z]\d{2,}-S\d{6,}$/)
      .optional(),
    approvedByUserId: z.uuid().optional(),
    createdAt: Instant,
    businessDate: z.iso.date(),
    clientVersion: z.string().min(1),
  })
  .refine(
    (d) =>
      d.kind === 'void_cash'
        ? d.billNumber !== undefined &&
          d.approvedByUserId !== undefined &&
          d.approvedByUserId !== d.cashierId &&
          d.expenseCategoryId === null &&
          d.partyId === null &&
          d.bankAccountId === null &&
          d.targetName === null
        : d.billNumber === undefined &&
          d.approvedByUserId === undefined &&
          (['expenseCategoryId', 'partyId', 'bankAccountId'] as const).every(
            (field) => (d[field] !== null) === (MOVEMENT_TARGET[d.kind] === field),
          ) &&
          // A fitter takes or hands the money themselves: no note needed (W2-39, W2-50).
          (d.note !== null ||
            MOVEMENT_TARGET[d.kind] === null ||
            d.kind === 'fitter_payment' ||
            d.kind === 'fitter_payback'),
    {
      message:
        'cash given back names its bill and an approver other than the cashier, and nothing else; a cash-out is as in V1',
    },
  );
export type CashMovementV2 = z.infer<typeof CashMovementV2>;

/** Counts per denomination, keyed by the denomination in minor units. */
const Denominations = z.record(z.string().regex(/^[1-9]\d*$/), z.int().nonnegative());

/** A session's open (with its float and what stayed at the last close) or its counted close (CSH-07). */
export const CashSessionV2 = z
  .strictObject({
    version: z.literal(2),
    id: z.uuid(),
    family: z.literal('Z'),
    seq: z.int().positive(),
    number: DeskNumber('Z'),
    event: z.enum(['open', 'close']),
    sessionId: z.uuid(),
    deviceId: z.uuid(),
    branchId: z.uuid(),
    userId: z.uuid(),
    openingFloat: NonNegativeMoney.nullable(),
    expectedCash: Money.nullable(),
    floatExpected: NonNegativeMoney.nullable(),
    countedCash: NonNegativeMoney.nullable(),
    denominations: Denominations.nullable(),
    variance: Money.nullable(),
    varianceReason: z
      .enum([
        'change_error',
        'wrong_bill_confirmed',
        'unrecorded_cash_out',
        'counterfeit_note',
        'unknown',
        'other',
      ])
      .nullable(),
    varianceNote: Note,
    acknowledgedByUserId: z.uuid().nullable(),
    leftInDrawer: NonNegativeMoney.nullable(),
    createdAt: Instant,
    businessDate: z.iso.date(),
    clientVersion: z.string().min(1),
  })
  .refine(
    (d) =>
      d.event === 'open'
        ? d.openingFloat !== null &&
          d.sessionId === d.id &&
          [d.expectedCash, d.countedCash, d.denominations, d.variance, d.leftInDrawer].every(
            (v) => v === null,
          ) &&
          d.varianceReason === null &&
          d.acknowledgedByUserId === null
        : d.openingFloat === null &&
          d.floatExpected === null &&
          d.sessionId !== d.id &&
          d.expectedCash !== null &&
          d.countedCash !== null &&
          d.denominations !== null &&
          d.variance === d.countedCash - d.expectedCash &&
          d.leftInDrawer !== null &&
          d.leftInDrawer <= d.countedCash &&
          (d.variance === 0
            ? d.varianceReason === null && d.acknowledgedByUserId === null
            : d.varianceReason !== null),
    {
      message:
        'an open carries its float and is its own session; a close carries its count, its variance (with a reason when not 0) and what stayed',
    },
  );
export type CashSessionV2 = z.infer<typeof CashSessionV2>;
