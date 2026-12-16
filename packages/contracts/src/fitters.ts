import { z } from 'zod';

import type { ReportMoney } from './reports';

// Fitters and the Labour Charges limit in the back office (W2-39, D-149; answers 3 and 5). A fitter fits a part
// outside the shop; his charge goes on the customer's bill and the desk pays him from the drawer. Money in paisa.

const RowVersion = z.string().regex(/^\d+$/);
const Text = (max: number) =>
  z
    .string()
    .max(max)
    .transform((s) => (s.trim() === '' ? null : s.trim()))
    .nullable();

/** A new fitter: the code is unique among all parties (the screen suggests the next F number). */
export const CreateFitterRequest = z.strictObject({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(120),
  phones: z.array(z.string().trim().min(1).max(30)).max(5).optional(),
  notes: Text(500).optional(),
});
export type CreateFitterRequest = z.infer<typeof CreateFitterRequest>;

export const UpdateFitterRequest = CreateFitterRequest.omit({ code: true })
  .partial()
  .extend({ rowVersion: RowVersion, status: z.enum(['active', 'inactive']).optional() });
export type UpdateFitterRequest = z.infer<typeof UpdateFitterRequest>;

/** A fitter in the list, with what the shop owes him and what the desk can pay him now (`fittersToPay`). */
export interface FitterRow {
  id: string;
  code: string;
  name: string;
  phones: string[];
  status: 'active' | 'inactive';
  /** What the shop owes him (paisa). */
  owed: number;
  /** Labour Charges on bills whose cash hasn't reached the desk yet. */
  waiting: number;
  /** What the desk may pay him now: owed − waiting, never below 0. */
  payableNow: number;
  /** Today's bills he was charged on. */
  jobs: number;
  paidToday: number;
  lastPaidAt: string | null;
}

export interface FitterDetail {
  fitter: FitterRow & { notes: string | null; rowVersion: string };
  balance: number;
  /** Oldest first, with the running balance: + a bill's Labour Charges, − a refund or a payment. */
  ledger: {
    entryDate: string;
    kind: string;
    sourceId: string;
    number: string;
    amount: number;
    balance: number;
  }[];
}

/** What the fitter screens and Sales settings need: the shop's money format and business date. */
export interface FitterLookups {
  money: ReportMoney;
  today: string;
}

/**
 * Settings › Sales settings (answer 5): the most Labour Charges on one line without a manager's PIN, 0 = never; and
 * how many days old a bill may be corrected (W2-50, D-159), 90 unless changed. A back office from before sends only
 * the first, and the window stays as it is.
 */
export const SalesSettings = z.strictObject({
  labourApprovalLimit: z.int().min(0).max(100_000_000_00),
  correctionWindowDays: z.int().min(0).max(3650).optional(),
});
export type SalesSettings = z.infer<typeof SalesSettings>;
