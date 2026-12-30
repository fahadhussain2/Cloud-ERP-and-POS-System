import type { AnySaleDocument, Money } from '@erp/domain';
import type { MoneyFormat } from '@erp/ui';

// What a printed bill needs besides the document itself (POS spec §13): the document carries ids, the paper shows
// names. Made by the counter at finalize and at reprint, and by the back office for a copy (W2-74).

/** What the print reads of a print profile (POS spec §13). */
export interface BillProfile {
  paperFormat: 'a4' | 'a5' | 'thermal_80' | 'thermal_58';
  copies: 1 | 2;
  policyText: string | null;
}

export interface PrintJob {
  document: AnySaleDocument;
  /** null before the first pull: the A5 layout, one copy. */
  profile: BillProfile | null;
  shopName: string;
  /** The branch's header lines, then the profile's. */
  headerLines: string[];
  /**
   * Code, name and unit of each item on the bill, by item id. The unit (W2-27, D-139) is absent or null on a bill held
   * from before it was kept, and for an item this counter no longer has: its Unit cell prints empty.
   */
  items: Record<string, { code: string; name: string; unit?: string | null }>;
  /** Fitters' names by id, for the Labour Charges lines (W2-39); one this counter doesn't know prints without a name. */
  fitters?: Record<string, string>;
  sellerName: string;
  /** The customer's code and name (POS spec §15); null for a walk-in. Never their balance or phone. */
  customer: { code: string; name: string } | null;
  /** Payment methods as the tenant names them, by code. */
  methodNames: Record<string, string>;
  /**
   * The banks the cashier chooses from, by id (W2-23, D-131): a payment into one prints its name after the method. A
   * method with one bank, or a bank this counter doesn't know, prints the method alone, as before.
   */
  bankNames?: Record<string, string>;
  money: MoneyFormat;
  timeZone: string;
  /**
   * A reprint carries a band with when and who (owner answer 3 to W1-06), and the counter it was printed on: every
   * copy, of this counter's bill or another's (W2-49, D-158, question 3). Its counter is null for a copy printed in the
   * back office (W2-74, D-183).
   */
  reprint: { at: string; by: string; counter: string | null } | null;
  /**
   * A voided bill prints with a VOID band (PRD W5, POS spec §18, W1-12): its void's number, when, who asked, who
   * approved, the reason (already in words). Absent or null on a bill that isn't voided.
   */
  voided?: { number: string; at: string; by: string; approvedBy: string; reason: string } | null;
  /**
   * A bill corrected in the back office (W2-50, D-159), printed by the desk once it settles the difference: the
   * version it replaces, what was paid on it, and the cash the desk collects (> 0) or gives back (< 0). Absent or null
   * on any other bill. A corrected return or exchange (W2-54, D-164) prints in a return's words: what was refunded on
   * the old version, and what the desk collected back or paid out.
   */
  corrected?: { replaces: string; paidBefore: Money; cashDue: Money; isReturn?: boolean } | null;
  /**
   * The number of the version that replaced this one, on a copy of a bill corrected since (W2-74, D-183): it says so, and
   * has no barcode the cash desk could scan. Only the back office opens such a version.
   */
  replacedBy?: string | null;
}
