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

/**
 * The new version as the owner or manager made it: the customer, the lines at their rates, the bill discount, the
 * Labour Charges, how the customer really paid (tenders, above 0), the answer for each bank or wallet amount taken
 * off, and why. The server works out the rest (list prices, totals, the difference) and checks it as the counter does.
 */
export const SaleCorrectionRequest = z
  .strictObject({
    customerId: z.uuid().nullable(),
    lines: z
      .array(
        z.strictObject({
          itemId: z.uuid(),
          qty: z.int().positive().max(9_999_000),
          unitPrice: z.int().nonnegative(),
        }),
      )
      .max(200),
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
    answers: z
      .array(
        z.strictObject({
          method: PaymentMethod,
          bankAccountId: z.uuid().nullable(),
          received: z.boolean(),
          giveBack: z
            .union([
              z.strictObject({ via: z.literal('cash') }),
              z.strictObject({ via: z.literal('transfer'), reference: z.string().max(40) }),
            ])
            .nullable(),
        }),
      )
      .max(10),
    reason: z.string().max(40),
    note: z.string().max(400).nullable(),
  })
  .refine((r) => r.lines.length + r.labour.length > 0, {
    message: 'a bill sells items or Labour Charges',
  });
export type SaleCorrectionRequest = z.infer<typeof SaleCorrectionRequest>;

/** What `POST /sales/bills/:id/correct` answers: the new version, and what the desk does with the difference. */
export interface SaleCorrectionResult {
  id: string;
  number: string;
  /** Above 0 the desk collects it, below 0 it gives it back, 0 nothing. */
  cashDue: number;
}

export type CorrectionProblemCode =
  'not_permitted' | 'not_current' | 'voided' | 'has_return' | 'cash_waiting' | 'too_old' | 'kind';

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
