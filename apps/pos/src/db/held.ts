import { billLineCount, businessDate, checkHold, DomainError, heldExpired } from '@erp/domain';

import { parseOpenBill, type OpenBill } from '../bill/open-bill';
import { checkoutSettings } from './checkout';
import { getDevice, grantsFor, log, saveOpenBill } from './repo';
import type { SqlDb } from './sql';

// Held bills on the counter (POS-08, POS spec §17, W1-12): a person's open bill set aside in `held_bills`, recalled
// later by the same person exactly as it was, gone once its business day is over (owner answer 4). Never pushed.
// Runs in the database worker; each write is one transaction. A held bill can print a pick list for a fitting (W2-28,
// D-140): it keeps when the list was last printed, for the recall list.

export interface HeldBill {
  id: string;
  userId: string;
  heldAt: string;
  businessDate: string;
  label: string | null;
  bill: OpenBill;
  /** When its pick list was last printed (W2-28); null when none was, or for a bill held before. */
  pickListPrintedAt: string | null;
}

/** Holding the person's open bill: the held bill's id (UUIDv7) and time come from the counter. */
export interface HoldRequest {
  id: string;
  userId: string;
  label: string | null;
  atMs: number;
  /** Its pick list prints right after the hold (W2-28): the hold's time is kept as when it was printed. */
  pickList?: boolean;
}

export interface RecallRequest {
  /** The held bill to recall. */
  id: string;
  userId: string;
  /** Hold the open bill first (the swap), when it has lines (items or Labour Charges); without it such a recall is
   * refused. A return with nothing sold can't be held, so a recall over one is always refused. */
  holdCurrent: Omit<HoldRequest, 'userId'> | null;
}

/** Opening a bill the counter made itself (a reissue, W2-59 part D) as the person's open bill. */
export interface OpenOverRequest {
  userId: string;
  bill: OpenBill;
  /** Hold the open bill first, as a recall does. */
  holdCurrent: RecallRequest['holdCurrent'];
}

const settingsOf = (db: SqlDb) => {
  const s = checkoutSettings(db);
  if (s === null) throw new Error('this counter is not set up yet');
  return s;
};

const heldCount = (db: SqlDb): number => Number(db.selectValue('SELECT count(*) FROM held_bills'));

/** The person's open bill, read inside the caller's transaction (one this version can't read counts as none). */
const openBillOf = (db: SqlDb, userId: string): OpenBill | null => {
  const stored = db.selectValue('SELECT bill FROM open_bills WHERE user_id = ?', [userId]);
  return typeof stored === 'string' ? parseOpenBill(stored) : null;
};

/** Holds the open bill as it is now (inside the caller's transaction). */
function holdOpen(db: SqlDb, req: HoldRequest): HeldBill {
  // An expired bill no longer counts against the cap.
  dropExpired(db, req.atMs);
  const open = openBillOf(db, req.userId);
  const branchId = getDevice(db)?.branchId ?? null;
  if (branchId === null) throw new Error('this counter is not set up yet');
  const check = checkHold({
    grants: grantsFor(db, req.userId),
    branchId,
    // Items and Labour Charges (W2-39): a bill of Labour Charges only can be held.
    lineCount: open === null ? 0 : billLineCount(open.bill),
    heldCount: heldCount(db),
    label: req.label,
  });
  if (!check.ok) throw new DomainError(check.problem, `the bill can't be held: ${check.problem}`);
  const s = settingsOf(db);
  const heldAt = new Date(req.atMs).toISOString();
  const held: HeldBill = {
    id: req.id,
    userId: req.userId,
    heldAt,
    businessDate: businessDate(req.atMs, s.timeZone, s.cutoffHour),
    label: check.label,
    // checkHold has refused a missing or empty bill.
    bill: open!,
    pickListPrintedAt: req.pickList ? heldAt : null,
  };
  db.exec(
    `INSERT INTO held_bills (id, user_id, held_at, business_date, label, bill, pick_list_printed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      held.id,
      held.userId,
      held.heldAt,
      held.businessDate,
      held.label,
      JSON.stringify(held.bill),
      held.pickListPrintedAt,
    ],
  );
  db.exec('DELETE FROM open_bills WHERE user_id = ?', [req.userId]);
  return held;
}

/** Holds the person's open bill (`F8`) and leaves them an empty one; refused with checkHold's problem. */
export const holdBill = (db: SqlDb, req: HoldRequest): HeldBill => db.transaction(() => holdOpen(db, req));

/** Deletes the held bills whose business day is over, everyone's, inside the caller's transaction. */
function dropExpired(db: SqlDb, nowMs: number): number {
  const s = checkoutSettings(db);
  if (s === null) return 0;
  const expired = db
    .selectObjects('SELECT id, business_date FROM held_bills')
    .filter((r) =>
      heldExpired({
        heldBusinessDate: String(r['business_date']),
        nowMs,
        timeZone: s.timeZone,
        cutoffHour: s.cutoffHour,
      }),
    )
    .map((r) => String(r['id']));
  if (expired.length === 0) return 0;
  for (const id of expired) db.exec('DELETE FROM held_bills WHERE id = ?', [id]);
  // Only the count: a held bill's lines and customer stay out of the diagnostic log.
  log(db, 'held.expired', { count: expired.length });
  return expired.length;
}

/** Deletes every held bill whose business day is over (owner answer 4); returns how many. */
export const sweepHeld = (db: SqlDb, nowMs: number): number => db.transaction(() => dropExpired(db, nowMs));

const rowToHeld = (r: Record<string, unknown>): HeldBill | null => {
  const bill = parseOpenBill(String(r['bill']));
  if (bill === null) return null;
  return {
    id: String(r['id']),
    userId: String(r['user_id']),
    heldAt: String(r['held_at']),
    businessDate: String(r['business_date']),
    label: typeof r['label'] === 'string' ? r['label'] : null,
    bill,
    pickListPrintedAt: typeof r['pick_list_printed_at'] === 'string' ? r['pick_list_printed_at'] : null,
  };
};

/** The person's held bills, newest first, after the expired ones are swept (owner answer 4). */
export function heldBills(db: SqlDb, userId: string, nowMs: number): HeldBill[] {
  sweepHeld(db, nowMs);
  return db
    .selectObjects('SELECT * FROM held_bills WHERE user_id = ? ORDER BY held_at DESC, id DESC', [userId])
    .flatMap((r) => rowToHeld(r) ?? []);
}

/**
 * Makes room for another bill, inside the caller's transaction: an open bill with lines is held (`hold`), and one that
 * can't be stops it, with everything as it was. What counts as lines is what `holdOpen` holds: items and Labour Charges
 * (W2-60). A return with nothing sold can't be held, so it stops it too.
 */
function makeRoom(db: SqlDb, userId: string, hold: RecallRequest['holdCurrent']): void {
  const open = openBillOf(db, userId);
  if (open !== null && billLineCount(open.bill) > 0) {
    if (hold === null) throw new DomainError('bill_open', 'hold or finish the open bill first');
    holdOpen(db, { ...hold, userId });
  } else if ((open?.bill.returns ?? null) !== null)
    throw new DomainError('return_open', 'finish or clear the open return first');
}

/**
 * Recalls one of the person's held bills as their open bill (`Shift+F8`), in one transaction: with `holdCurrent`, an
 * open bill with lines is held first (the swap), so neither bill can be lost halfway.
 */
export function recallBill(db: SqlDb, req: RecallRequest): OpenBill {
  return db.transaction(() => {
    const row = db.selectObjects('SELECT * FROM held_bills WHERE id = ? AND user_id = ?', [
      req.id,
      req.userId,
    ])[0];
    const held = row === undefined ? null : rowToHeld(row);
    if (held === null) throw new DomainError('not_found', 'that held bill is not on this counter');
    // The recalled bill leaves first, so a swap never counts against the cap.
    db.exec('DELETE FROM held_bills WHERE id = ?', [req.id]);
    makeRoom(db, req.userId, req.holdCurrent);
    saveOpenBill(db, req.userId, held.bill);
    return held.bill;
  });
}

/** Opens a reissue over whatever is open (W2-59 part D), in one transaction like a recall's swap. */
export const openOver = (db: SqlDb, req: OpenOverRequest): void =>
  db.transaction(() => {
    makeRoom(db, req.userId, req.holdCurrent);
    saveOpenBill(db, req.userId, req.bill);
  });

/** Clears one of the person's held bills (`Del` in the list); false when it isn't there. */
export function clearHeld(db: SqlDb, id: string, userId: string): boolean {
  const found = Number(
    db.selectValue('SELECT count(*) FROM held_bills WHERE id = ? AND user_id = ?', [id, userId]),
  );
  if (found === 0) return false;
  db.exec('DELETE FROM held_bills WHERE id = ? AND user_id = ?', [id, userId]);
  return true;
}

/** Its pick list was printed again from the recall list (`Alt+K`, W2-28): false when it isn't the person's held bill. */
export function markPickListPrinted(db: SqlDb, id: string, userId: string, atMs: number): boolean {
  return db.transaction(() => {
    const found = Number(
      db.selectValue('SELECT count(*) FROM held_bills WHERE id = ? AND user_id = ?', [id, userId]),
    );
    if (found === 0) return false;
    db.exec('UPDATE held_bills SET pick_list_printed_at = ? WHERE id = ? AND user_id = ?', [
      new Date(atMs).toISOString(),
      id,
      userId,
    ]);
    return true;
  });
}
