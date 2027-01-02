import { z } from 'zod';

import type { ReportMoney } from './reports';

// Correcting a bill in the back office (W2-50, D-159): what the correction page reads and sends. Money is whole minor
// units, quantities thousandths (rule 1).

const PaymentMethod = z.enum([
  'cash',
  'bank_transfer',
  'raast',
  'jazzcash',
  'easypaisa',
  'card',
  'on_account',
]);
type PaymentMethod = z.infer<typeof PaymentMethod>;

export const CorrectionReason = z.enum([
  'wrong_item',
  'wrong_price',
  'wrong_payment',
  'wrong_customer',
  'wrong_labour',
  'other',
]);

/** A bank or wallet amount taken off, answered: given back (money in) or collected back (a refund, W2-54). */
const Answer = z.strictObject({
  method: PaymentMethod,
  bankAccountId: z.uuid().nullable(),
  received: z.boolean(),
  giveBack: z
    .union([
      z.strictObject({ via: z.literal('cash') }),
      z.strictObject({ via: z.literal('transfer'), reference: z.string().max(40) }),
      z.strictObject({ via: z.literal('on_account') }),
    ])
    .nullable(),
});

/**
 * The new version's own note, printed on it (W2-75, D-184): null for none. Left out, it keeps the old version's, so a
 * page opened before the update can't take one off by accident. The server tidies it (`billNote` in `@erp/domain`).
 */
const BillNote = z.string().max(200).nullable().optional();

/**
 * A line sold: `unitPrice` is what is paid for a piece, `rate` its price before the line's own discount (W2-79, D-188).
 * Left out, a line that stays keeps the rate it had, so a page opened before the update changes nothing by accident.
 */
const SoldLine = z
  .strictObject({
    itemId: z.uuid(),
    qty: z.int().positive().max(9_999_000),
    unitPrice: z.int().nonnegative(),
    rate: z.int().nonnegative().optional(),
  })
  .refine((l) => l.rate === undefined || l.rate >= l.unitPrice, {
    message: 'a line is never paid above its rate',
  });

/**
 * The new version as the owner or manager made it: the customer, the lines at their rates, the bill discount, the
 * Labour Charges, how the customer really paid (tenders, above 0), the answer for each bank or wallet amount taken
 * off, and why. The server works out the rest (list prices, totals, the difference) and checks it as the counter does.
 */
export const SaleCorrectionRequest = z
  .strictObject({
    customerId: z.uuid().nullable(),
    lines: z.array(SoldLine).max(200),
    billDiscount: z.int().nonnegative(),
    labour: z.array(z.strictObject({ fitterId: z.uuid(), amount: z.int().positive() })).max(20),
    payments: z
      .array(
        z.strictObject({
          method: PaymentMethod,
          amount: z.int().positive(),
          bankAccountId: z.uuid().nullable(),
          reference: z.string().trim().min(1).max(40).nullable(),
        }),
      )
      .min(1)
      .max(10),
    answers: z.array(Answer).max(10),
    reason: z.string().max(40),
    /** The correction's Details: what was wrong. */
    note: z.string().max(400).nullable(),
    billNote: BillNote,
  })
  .refine((r) => r.lines.length + r.labour.length > 0, {
    message: 'a bill sells items or Labour Charges',
  });
export type SaleCorrectionRequest = z.infer<typeof SaleCorrectionRequest>;

/**
 * A return or exchange's new version (W2-54, D-164; `POST /sales/bills/:id/correct` on a return): the pieces back,
 * each from a line of the original bill (`originalLineNo`), or without a receipt by item at a refund per piece; the
 * original bill's Labour Charges refunded (by their line numbers); an exchange's sold lines and discount; and the
 * payments as the version stores them, signed (a refund below 0, money in above 0), possibly none. Nothing back and
 * nothing sold cancels the return. The server works out the refunds as the counter does.
 */
export const ReturnCorrectionRequest = z
  .strictObject({
    returned: z
      .array(
        z.strictObject({
          originalLineNo: z.int().positive().nullable(),
          itemId: z.uuid().nullable(),
          qty: z.int().positive().max(9_999_000),
          unitPrice: z.int().nonnegative().nullable(),
          condition: z.enum(['resellable', 'defective']),
          reason: z.enum(['wrong_part', 'unused_option', 'defective', 'changed_mind', 'other']),
          note: z.string().max(200).nullable(),
        }),
      )
      .max(200),
    labour: z.array(z.int().positive()).max(20),
    lines: z.array(SoldLine).max(200),
    billDiscount: z.int().nonnegative(),
    payments: z
      .array(
        z.strictObject({
          method: PaymentMethod,
          amount: z.int().refine((a) => a !== 0, { message: 'a payment is above or below 0' }),
          bankAccountId: z.uuid().nullable(),
          reference: z.string().trim().min(1).max(40).nullable(),
        }),
      )
      .max(10),
    answers: z.array(Answer).max(10),
    reason: z.string().max(40),
    /** The correction's Details: what was wrong. */
    note: z.string().max(400).nullable(),
    billNote: BillNote,
  })
  .refine((r) => r.returned.every((l) => (l.originalLineNo === null) === (l.itemId !== null)), {
    message: 'a returned line names its original line, or (without a receipt) its item',
  })
  .refine((r) => r.returned.every((l) => (l.originalLineNo === null) === (l.unitPrice !== null)), {
    message: 'a returned line without a receipt has its refund per piece',
  });
export type ReturnCorrectionRequest = z.infer<typeof ReturnCorrectionRequest>;

/** What `POST /sales/bills/:id/correct` answers: the new version, and what the desk does with the difference. */
export interface SaleCorrectionResult {
  id: string;
  number: string;
  /** Above 0 the desk collects it, below 0 it gives it back, 0 nothing. */
  cashDue: number;
}

/** Why a bill or return can't be corrected. `kind`: a return on Bill details, corrected from its own page (W2-54). */
export type CorrectionProblemCode =
  | 'not_permitted'
  | 'not_current'
  | 'voided'
  | 'has_return'
  | 'cash_waiting'
  | 'too_old'
  | 'original_replaced'
  | 'kind';

/** A bill as the correction page opens it (`GET /sales/bills/:id/correction`). */
export interface SaleCorrectionView {
  bill: {
    id: string;
    number: string;
    /** The number the new version takes, e.g. C02-S000412-1. */
    nextNumber: string;
    /** The day the bill was first sold, and the day of this version. */
    soldOn: string;
    /** When the bill was first sold, on the counter's clock (W2-53: the line under the heading). */
    soldAt: string;
    businessDate: string;
    /** The counter that sold it (its code, e.g. C02), the price list and the salesman (W2-53). */
    counter: string | null;
    tierName: string;
    salesman: string;
    version: number;
    customer: { id: string; code: string; name: string } | null;
    tierId: string;
    lines: {
      lineNo: number;
      itemId: string;
      code: string;
      name: string;
      qty: number;
      unitPrice: number;
      listPrice: number | null;
      /** Its price before its own discount, where the stored line says one (W2-79); `linePrice` reads it. */
      rate?: number | null;
      allowsFraction: boolean;
      /** The item's price in each tier now, for a customer change (the counter's rule: list-price lines follow). */
      prices: TierPrice[];
    }[];
    billDiscount: number;
    labour: { fitterId: string; name: string; amount: number }[];
    payments: {
      method: PaymentMethod;
      methodName: string;
      bankAccountId: string | null;
      bankName: string | null;
      amount: number;
      reference: string | null;
    }[];
    total: number;
    cashDue: number;
    handoverStatus: 'not_applicable' | 'pending' | 'received' | 'paid_out';
    /** When the desk took its cash (W2-50 part B), for "at the desk since 11:44"; null when it took none. */
    handoverAt: string | null;
    /** The version that replaces it, when one does. */
    replacedBy: { id: string; number: string } | null;
    /** The note printed on it (W2-75). */
    note: string | null;
  };
  /** Why it can't be corrected, in order; empty = it can. */
  problems: CorrectionProblemCode[];
  /** The page's choices (W2-50 part B). */
  lookups: CorrectionLookups;
  /** What the signed-in person may do on the page. */
  can: { correct: boolean; giveBackByTransfer: boolean };
  /** The shop's window, today, and its money format. */
  windowDays: number;
  today: string;
  money: ReportMoney;
}

/** A return or exchange as its correction page opens it (`GET /sales/bills/:id/correction`, W2-54). */
export interface ReturnCorrectionView {
  kind: 'return';
  document: {
    id: string;
    number: string;
    /** The number the new version takes, e.g. C02-R000031-1. */
    nextNumber: string;
    kind: 'return' | 'exchange';
    /** The day it was first made, and the day of this version. */
    madeOn: string;
    businessDate: string;
    version: number;
    customer: { id: string; code: string; name: string } | null;
    /** The price list an exchange's sold lines come from (W2-54 part B). */
    tierId: string;
    /** The counter that made it (its code) and the salesman, for the line under the heading. */
    counter: string | null;
    salesman: string;
    /** The bill it returns; null without a receipt. */
    original: { id: string; number: string; soldOn: string } | null;
    /** Its pieces back, as `returned` in the request, with the item and the refund. */
    returned: {
      originalLineNo: number | null;
      itemId: string;
      code: string;
      name: string;
      allowsFraction: boolean;
      qty: number;
      unitPrice: number;
      refund: number;
      condition: 'resellable' | 'defective';
      reason: 'wrong_part' | 'unused_option' | 'defective' | 'changed_mind' | 'other';
      note: string | null;
    }[];
    /** The original bill's lines, with what its other current returns took back (not this one). */
    originalLines: {
      lineNo: number;
      itemId: string;
      code: string;
      name: string;
      qty: number;
      unitPrice: number;
      lineTotal: number;
      allowsFraction: boolean;
      returnedBefore: { qty: number; refund: number };
    }[];
    /** The original bill's Labour Charges: refunded by this version, or by another current return. */
    labour: {
      lineNo: number;
      fitterId: string;
      name: string;
      amount: number;
      refunded: boolean;
      elsewhere: boolean;
    }[];
    /** An exchange's sold lines, as a bill's. */
    lines: {
      itemId: string;
      code: string;
      name: string;
      qty: number;
      unitPrice: number;
      listPrice: number | null;
      /** Its price before its own discount, where the stored line says one (W2-79); `linePrice` reads it. */
      rate?: number | null;
      allowsFraction: boolean;
      prices: TierPrice[];
    }[];
    /** An exchange's own Labour Charges: kept as they are by a correction. */
    charged: { fitterId: string; name: string; amount: number }[];
    billDiscount: number;
    payments: {
      method: PaymentMethod;
      methodName: string;
      bankAccountId: string | null;
      bankName: string | null;
      amount: number;
      reference: string | null;
    }[];
    total: number;
    cashDue: number;
    handoverStatus: 'not_applicable' | 'pending' | 'received' | 'paid_out';
    replacedBy: { id: string; number: string } | null;
    /** The note printed on it (W2-75). */
    note: string | null;
  };
  problems: CorrectionProblemCode[];
  lookups: CorrectionLookups;
  can: { correct: boolean; giveBackByTransfer: boolean };
  /** The return window, today, and the money format. */
  windowDays: number;
  today: string;
  money: ReportMoney;
}

/** An item's price in one price tier. */
export interface TierPrice {
  tierId: string;
  price: number;
}

/** What the correction page offers: the default tier, the payment methods with their banks, the fitters. */
export interface CorrectionLookups {
  /** A walk-in's tier, and a customer's with none of his own. */
  defaultTierId: string | null;
  /** The shop's methods in the counter's order; `banks` in the cashier's order, the first taken when none is named. */
  methods: {
    code: PaymentMethod;
    name: string;
    requiresReference: boolean;
    banks: { id: string; name: string }[];
  }[];
  /** Active fitters, and any on the bill. */
  fitters: { id: string; code: string; name: string }[];
}

/** An item found for a new line (`GET /sales/correction/items?q=`). */
export interface CorrectionItem {
  id: string;
  code: string;
  name: string;
  allowsFraction: boolean;
  prices: TierPrice[];
}

/** A customer found for the bill (`GET /sales/correction/customers?q=`), with the tier his prices come from. */
export interface CorrectionCustomer {
  id: string;
  code: string;
  name: string;
  tierId: string | null;
}
