import { RETURN_BILL_DAYS } from '@erp/contracts';
import { parseBillCode, periodOf, type Money, type Period } from '@erp/domain';

// What is typed or scanned to find a bill, and the days it is looked for in (POS spec §19, §21). Pure: the database
// worker finds the bills by it, and Find bill's buttons show the same days (W2-76, D-185).

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DMY = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/;
const NUMBER = /^(?:([A-Z]\d{2,})-)?S?0*(\d{1,6})$/;
/** A whole bill number: a counter's, or a version the back office made of it (W2-50: -1, -2…). */
const WHOLE_NUMBER = /^[A-Z]\d{2,}-S\d{6,}(?:-[1-9]\d{0,3})?$/;

/** A typed or scanned search as what it means: a bill number, a date, phone digits, or part of a number. */
export function readQuery(query: string, unit: Money) {
  const q = query.trim().toUpperCase();
  try {
    return { number: parseBillCode(q, unit).number };
  } catch {
    // Not a scanned code.
  }
  if (DAY.test(q)) return { date: q };
  const dmy = DMY.exec(q);
  if (dmy) return { date: `${dmy[3]}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}` };
  if (WHOLE_NUMBER.test(q)) return { number: q };
  const n = NUMBER.exec(q);
  const digits = q.replace(/\D/g, '');
  return {
    numberEnd: n ? { device: n[1] ?? null, seq: n[2]! } : null,
    phone: digits.length >= 4 && /^[\d\s+()-]+$/.test(q) ? digits : null,
  };
}

/** Find bill's periods, in the order of their buttons. `last90`: everything a counter keeps (SYN-01). */
export const FIND_PERIODS = ['today', 'yesterday', 'thisWeek', 'thisMonth', 'lastMonth', 'last90'] as const;
export type FindPeriod = (typeof FIND_PERIODS)[number];

/** A bill number, whole, scanned or its end, or a date: that bill or day, wherever it is. */
export function isExact(text: string, unit: Money): boolean {
  if (text.trim() === '') return false;
  const r = readQuery(text, unit);
  return 'number' in r || 'date' in r || r.numberEnd !== null;
}

/** One bill and no other: its whole number, typed or scanned. */
export const isBillNumber = (text: string, unit: Money): boolean => 'number' in readQuery(text, unit);

/**
 * May the text be an item (W2-77, D-186)? Not a whole bill number, a scanned bill or a date; nor one letter, or fewer
 * than 4 digits, which fit too many.
 */
export function asksForItems(text: string, unit: Money): boolean {
  const q = text.trim();
  const r = readQuery(q, unit);
  if ('number' in r || 'date' in r || [...q].length < 2) return false;
  return /\p{L}/u.test(q) || q.replace(/\D/g, '').length >= 4;
}

/**
 * The days a search looks in (D-185): the picked ones; a number, a scanned bill or a date in all of them, so that a scan
 * never misses a bill because of a button. None picked: today's bills, or every bill of a name, a phone or an item
 * (`ofItem`, W2-77).
 */
export const periodFor = (
  text: string,
  picked: FindPeriod | null,
  unit: Money,
  ofItem = false,
): FindPeriod =>
  isExact(text, unit) ? 'last90' : (picked ?? (text.trim() === '' && !ofItem ? 'today' : 'last90'));

/**
 * A period's first and last day: the back office's own (`periodOf`), from the business date `today`. One that isn't over
 * ends today. `last90` is what `pruneBills` keeps.
 */
export function daysOf(period: FindPeriod, today: string): Period {
  if (period === 'last90') {
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - (RETURN_BILL_DAYS - 1) * 86_400_000);
    return { from: from.toISOString().slice(0, 10), to: today };
  }
  // No preset here is of a fiscal year, so its first month changes nothing.
  const { from, to } = periodOf(period, today, 1);
  return { from, to: to < today ? to : today };
}

/** Find bill's columns that sort, in their order (D-185, as Stock position's since D-179). */
export const BILL_COLUMNS = ['number', 'when', 'customer', 'lines', 'paidBy', 'total'] as const;
/** The same for the bills of one item (W2-77, D-186): how many of it and at what price, in place of how many items. */
export const ITEM_BILL_COLUMNS = ['number', 'when', 'customer', 'qty', 'price', 'paidBy', 'total'] as const;
export type BillColumn = (typeof BILL_COLUMNS)[number] | (typeof ITEM_BILL_COLUMNS)[number];
export interface BillSort {
  by: BillColumn;
  /** The oldest, the lowest or A first. */
  up: boolean;
}
/** How the list opens, and what the third press on a heading goes back to. */
export const NEWEST: BillSort = { by: 'when', up: false };

/** How many bills of the list are read in full at a time, and how many items are drawn. */
export const FIND_BILL_PAGE = 100;
