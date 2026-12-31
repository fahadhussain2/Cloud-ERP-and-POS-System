import type { Bill } from '@erp/domain';

// The bill a person is building on this counter (POS spec §10): the domain bill, plus what the screen shows for each
// item as it was when added. Saved after every change (local `open_bills`, one per person), never pushed.

/** What a line shows: the item as it was when added, so a later pull doesn't change an open bill. */
export interface LineItem {
  code: string;
  name: string;
  variant: string | null;
  spec: string | null;
  /** The unit's code (PCS, SET, METER) for the printed bill (W2-27, D-139); absent on a bill held from before. */
  unit?: string | null;
}

/** Who the bill is for, as the customer dialog picked them (POS spec §15). */
export interface BillCustomer {
  id: string;
  code: string;
  name: string;
}

export interface OpenBill {
  version: 1;
  bill: Bill;
  /** By item id. */
  items: Record<string, LineItem>;
  /** A customer's bill (W1-09); absent or null = a walk-in. Bills saved before W1-09 have neither field. */
  customer?: BillCustomer | null;
  /** A walk-in's phone as typed, only without a customer. */
  walkinPhone?: string | null;
  /** The note printed on it, as typed (W2-75, D-184); absent or null = none. Tidied when it is held or finalized. */
  note?: string | null;
  /** The voided bill this one reissues (POS spec §18, W1-12); absent or null on every other bill. */
  reissueOf?: { id: string; number: string } | null;
  /** The fitters the bill's Labour Charges name, as they were when added (W2-39), by id; absent on bills before. */
  fitters?: Record<string, BillFitter>;
  /**
   * Whether its pick list shows prices, as chosen when one last printed with a hold (W2-73, D-182): it goes to the other
   * counters with the bill, so Alt+K prints the list the same way on each. Absent = with prices.
   */
  pickListPrices?: boolean;
  /** The held bill this one was recalled from (W2-71); absent or null on every other bill, and never sent with it. */
  held?: HeldLink | null;
}

/** One recall of a held bill: what the step that ends it names. */
export interface HeldLink {
  id: string;
  openingId: string;
  /** The hold it was opened from. */
  baseId: string;
  label: string | null;
}

/** What a line of Labour Charges shows: its fitter (W2-39). */
export interface BillFitter {
  code: string;
  name: string;
}

/** A stored open bill, or null for one this version doesn't know (another version, or not JSON at all). */
export function parseOpenBill(stored: string): OpenBill | null {
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return null;
  }
  const b = value as Partial<OpenBill> | null;
  return b?.version === 1 && b.bill?.version === 1 && typeof b.items === 'object' ? (b as OpenBill) : null;
}
