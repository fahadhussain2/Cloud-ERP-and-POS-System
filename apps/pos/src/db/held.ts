import { uuidv7, type HeldByNumber, type OpenHeldResponse } from '@erp/contracts';
import {
  billLineCount,
  billNote,
  checkHeldDelete,
  checkHold,
  DomainError,
  heldOfflineProblem,
  type HeldDeleteReason,
  type HeldOpenProblem,
  type HeldStepDocument,
  type Money,
} from '@erp/domain';

import { parseOpenBill, type OpenBill } from '../bill/open-bill';
import { checkoutSettings } from './checkout';
import { contentNow, writeStep, type Made } from './held-steps';
import { getDevice, grantsFor, log, saveOpenBill, storeHeld } from './repo';
import type { SqlDb } from './sql';

// Held bills on the counter (POS-08, POS spec §17, W1-12, W2-71, D-180): a bill set aside here is on every counter of the
// branch, until it is billed or an owner deletes it. One counter has it open at a time, which the server agrees to;
// without the internet a counter opens only what it held itself. Every change writes its step in the same transaction.
// Runs in the database worker.

export interface HeldBill {
  id: string;
  label: string | null;
  /** The first hold: when, by whom and on which counter. */
  heldAt: string;
  heldBy: string;
  heldOn: string;
  /** The counter whose hold the bill has now: the one that may open it without the internet. */
  contentOn: string;
  lineCount: number;
  total: Money;
  /** When its pick list was last printed (W2-28); null when none was. */
  pickListAt: string | null;
  /** Who has it open now; null while it is held. */
  open: { by: string; on: string; at: string; here: boolean } | null;
  bill: OpenBill;
}

export interface HoldRequest extends Made {
  userId: string;
  label: string | null;
  /** Its pick list prints right after the hold (W2-28): the hold's time is kept as when it was printed. */
  pickList?: boolean;
  /** That list shows prices (W2-73): kept with the bill for the next one. Without a list the choice before stays. */
  prices?: boolean;
}

/** A bill just held: what its message and its pick list say, and the step to sign. */
export interface JustHeld {
  held: Pick<HeldBill, 'id' | 'label' | 'heldAt' | 'heldBy' | 'heldOn' | 'bill'> & {
    /** The hold's own number: the barcode of the pick list that prints with it (W2-72). */
    number: string;
  };
  step: HeldStepDocument;
}

/** The bill a pick list's number is of, as this counter knows it (W2-72, D-181). */
export type HeldAtNumber =
  /** Held, or open somewhere. */
  | { status: 'held'; held: HeldBill }
  /** `saleNumber`: null when it was billed on another counter and only the server knows. */
  | { status: 'billed'; saleNumber: string | null }
  | { status: 'deleted' };
/** What came of a scanned pick list. */
export type ScannedHeld =
  | HeldAtNumber
  /** No held bill of this branch has the number, or its hold hasn't reached the server. */
  | { status: 'unknown' }
  /** Another counter printed it, and the server gave no answer. */
  | { status: 'no_answer'; printedOn: string };

export interface OpenHeldRequest extends Made {
  id: string;
  userId: string;
  /** This recall's own id, the one the server was asked with. */
  openingId: string;
  /** Whose PIN took it over from a counter with no contact. */
  approvedBy: string | null;
  /** Hold the person's open bill first (the swap), when it has lines; without it such a recall is refused. */
  swap: boolean;
  /** The server's word; null when it gave none in time, or doesn't have this bill yet. */
  answer: OpenHeldResponse | null;
}

export type OpenedHeld =
  | { ok: true; bill: OpenBill; steps: HeldStepDocument[] }
  /** `held` is the bill as it is now; null once it is over. */
  | { ok: false; problem: HeldOpenProblem | 'needs_internet'; held: HeldBill | null };

/** Opening a bill the counter made itself (a reissue, W2-59 part D) as the person's open bill. */
export interface OpenOverRequest extends Made {
  userId: string;
  bill: OpenBill;
  /** Hold the open bill first, as a recall does. */
  swap: boolean;
}

export interface DeleteHeldRequest extends Made {
  id: string;
  userId: string;
  /** The owner who entered their PIN (checked by the screen, offline). */
  approvedBy: string;
  reason: HeldDeleteReason | null;
  note: string | null;
}

const contextOf = (db: SqlDb) => {
  const device = getDevice(db);
  const settings = checkoutSettings(db);
  if (device === null || settings === null) throw new Error('this counter is not set up yet');
  return { device, settings };
};

/** The person's open bill, read inside the caller's transaction (one this version can't read counts as none). */
const openBillOf = (db: SqlDb, userId: string): OpenBill | null => {
  const stored = db.selectValue('SELECT bill FROM open_bills WHERE user_id = ?', [userId]);
  return typeof stored === 'string' ? parseOpenBill(stored) : null;
};
const dropOpenBill = (db: SqlDb, userId: string) =>
  db.exec('DELETE FROM open_bills WHERE user_id = ?', [userId]);

/** The bill as it is sent and kept: without its link to the recall it came from. */
const plainBill = (open: OpenBill): OpenBill => {
  const bill = { ...open };
  delete bill.held;
  // Its note goes with it, tidied as on a paid bill: a character the server can't store would stop the step (W2-75).
  const note = billNote(bill.note);
  if (note === null) delete bill.note;
  else bill.note = note;
  return bill;
};

/** Holds the open bill as it is now (inside the caller's transaction): a recalled one again, any other for the first time. */
function holdOpen(db: SqlDb, req: HoldRequest): JustHeld {
  const ctx = contextOf(db);
  const open = openBillOf(db, req.userId);
  const check = checkHold({
    grants: grantsFor(db, req.userId),
    branchId: ctx.device.branchId,
    // Items and Labour Charges (W2-39): a bill of Labour Charges only can be held.
    lineCount: open === null ? 0 : billLineCount(open.bill),
    label: req.label,
  });
  if (!check.ok) throw new DomainError(check.problem, `the bill can't be held: ${check.problem}`);
  // checkHold has refused a missing or empty bill.
  const plain = plainBill(open!);
  const bill = req.pickList ? { ...plain, pickListPrices: req.prices ?? true } : plain;
  const from = open!.held ?? null;
  const step = writeStep(
    db,
    ctx,
    {
      heldBillId: from?.id ?? uuidv7(req.atMs),
      userId: req.userId,
      body: {
        kind: 'held',
        openingId: from?.openingId ?? null,
        baseId: from?.baseId ?? null,
        label: check.label,
        pickList: req.pickList ?? false,
        content: contentNow(bill, ctx.settings.increment),
        bill: { ...bill },
      },
    },
    req,
  );
  dropOpenBill(db, req.userId);
  const row = readHeld(db, step.heldBillId);
  return {
    held: {
      number: step.number,
      id: step.heldBillId,
      label: check.label,
      heldAt: row?.heldAt ?? step.createdAt,
      heldBy: row?.heldBy ?? req.userId,
      heldOn: row?.heldOn ?? ctx.device.code,
      bill,
    },
    step,
  };
}

/** Holds the person's open bill (`F8`) and leaves them an empty one; refused with checkHold's problem. */
export const holdBill = (db: SqlDb, req: HoldRequest): JustHeld => db.transaction(() => holdOpen(db, req));

const LIVE = `SELECT h.*, h.open_device_id = (SELECT device_id FROM meta WHERE id = 1) AS here FROM held_bills h
  WHERE h.status IN ('held', 'open')`;

const text = (v: unknown) => (typeof v === 'string' ? v : null);
function rowToHeld(r: Record<string, unknown>): HeldBill | null {
  const bill = parseOpenBill(String(r['bill']));
  if (bill === null) return null;
  return {
    id: String(r['id']),
    label: text(r['label']),
    heldAt: String(r['held_at']),
    heldBy: String(r['held_by_user_id']),
    heldOn: String(r['held_device_code']),
    contentOn: String(r['content_device_code']),
    lineCount: Number(r['line_count']),
    total: Number(r['total']) as Money,
    pickListAt: text(r['pick_list_at']),
    open:
      r['status'] === 'open'
        ? {
            by: String(r['open_by_user_id']),
            on: String(r['open_device_code']),
            at: String(r['opened_at']),
            here: Number(r['here']) === 1,
          }
        : null,
    bill,
  };
}

/** The branch's held bills, everyone's, newest first; one that is open somewhere stays in the list. */
export const heldBills = (db: SqlDb): HeldBill[] =>
  db.selectObjects(`${LIVE} ORDER BY h.held_at DESC, h.id DESC`).flatMap((r) => rowToHeld(r) ?? []);

/** One of them; null when it is over, or not on this counter. */
function readHeld(db: SqlDb, id: string): HeldBill | null {
  const [row] = db.selectObjects(`${LIVE} AND h.id = ?`, [id]);
  return row === undefined ? null : rowToHeld(row);
}

/**
 * The bill of a scanned pick list (W2-72, D-181): the number is that of the step that printed it. This counter's own
 * numbers are in its documents; any other comes with the server's `answer`, whose bill is kept here if this counter
 * hasn't pulled it yet. Null: this counter doesn't know the number.
 */
export function heldAtNumber(db: SqlDb, number: string, answer: HeldByNumber | null): HeldAtNumber | null {
  return db.transaction((): HeldAtNumber | null => {
    let id: string | null;
    if (answer === null)
      id = text(
        db.selectValue(
          `SELECT json_extract(payload, '$.heldBillId') FROM local_documents
           WHERE family = 'P' AND seq = ? AND number = ?`,
          [Number(number.split('-P')[1]), number],
        ),
      );
    else {
      const { status } = answer.held;
      if (status === 'billed') return { status, saleNumber: answer.saleNumber };
      if (status === 'deleted') return { status };
      id = String(answer.held['id']);
      // Never over a row it has: a pull may have brought a newer one while the answer was on its way.
      if (db.selectValue('SELECT 1 FROM held_bills WHERE id = ?', [id]) === undefined)
        storeHeld(db, answer.held);
    }
    const status = db.selectValue('SELECT status FROM held_bills WHERE id = ?', [id]);
    if (status === 'deleted') return { status };
    if (status === 'billed') {
      const sale = db.selectValue(
        `SELECT json_extract(payload, '$.saleNumber') FROM local_documents
         WHERE family = 'P' AND kind = 'billed' AND json_extract(payload, '$.heldBillId') = ?`,
        [id],
      );
      return { status, saleNumber: text(sale) };
    }
    const held = id === null ? null : readHeld(db, id);
    return held === null ? null : { status: 'held', held };
  });
}

/**
 * Makes room for another bill, inside the caller's transaction: an open bill with lines is held (`swap`), and one that
 * can't be stops it, with everything as it was. What counts as lines is what `holdOpen` holds: items and Labour Charges
 * (W2-60). A return with nothing sold can't be held, so it stops it too. A recalled bill keeps its name.
 */
function makeRoom(db: SqlDb, userId: string, swap: boolean, made: Made): HeldStepDocument[] {
  const open = openBillOf(db, userId);
  if (open !== null && billLineCount(open.bill) > 0) {
    if (!swap) throw new DomainError('bill_open', 'hold or finish the open bill first');
    return [holdOpen(db, { ...made, userId, label: open.held?.label ?? null }).step];
  }
  if ((open?.bill.returns ?? null) !== null)
    throw new DomainError('return_open', 'finish or clear the open return first');
  return [];
}

/**
 * Opens a held bill as the person's open bill (`Shift+F8`), in one transaction with the server's answer, the swap and
 * the step. The bill is the seller's from now on; its lines and prices are as they were held. One that somebody else on
 * this counter has open comes with what they changed.
 */
export function openHeld(db: SqlDb, req: OpenHeldRequest): OpenedHeld {
  return db.transaction((): OpenedHeld => {
    const ctx = contextOf(db);
    // The server's row first: this counter may not have pulled it yet.
    if (req.answer !== null) storeHeld(db, req.answer.held);
    const [row] = db.selectObjects('SELECT * FROM held_bills WHERE id = ?', [req.id]);
    if (row === undefined) throw new DomainError('not_found', 'that held bill is not on this counter');
    const problem =
      req.answer?.ok === false
        ? req.answer.problem
        : heldOfflineProblem(
            {
              status: String(row['status']) as 'held' | 'open' | 'billed' | 'deleted',
              // What the server agreed to needs no other leave: only this counter's own newer steps can say no.
              heldOnDeviceId: req.answer === null ? text(row['content_device_id']) : ctx.device.deviceId,
              openOnDeviceId: text(row['open_device_id']),
            },
            ctx.device.deviceId,
          );
    if (problem !== null) return { ok: false, problem, held: readHeld(db, req.id) };

    const [theirs] = db.selectObjects(
      "SELECT user_id, bill FROM open_bills WHERE json_extract(bill, '$.held.id') = ?",
      [req.id],
    );
    const before = theirs === undefined ? null : parseOpenBill(String(theirs['bill']));
    // It is on the person's own screen already.
    if (before !== null && theirs!['user_id'] === req.userId) return { ok: true, bill: before, steps: [] };
    const content = before ?? parseOpenBill(String(row['bill']));
    if (content === null) throw new DomainError('not_found', 'this version can’t read that held bill');
    if (theirs !== undefined) dropOpenBill(db, String(theirs['user_id']));

    const steps = makeRoom(db, req.userId, req.swap, req);
    const baseId = before?.held?.baseId ?? String(row['content_step_id']);
    const open: OpenBill = {
      ...content,
      bill: { ...content.bill, sellerId: req.userId },
      held: { id: req.id, openingId: req.openingId, baseId, label: text(row['label']) },
    };
    // The opening this one ends: the other person's here, else the one the server or this counter's copy names.
    const known = req.answer?.ok === true ? req.answer.takesOver : text(row['opening_id']);
    steps.push(
      writeStep(
        db,
        ctx,
        {
          heldBillId: req.id,
          userId: req.userId,
          body: {
            kind: 'recalled',
            openingId: req.openingId,
            baseId,
            takesOver: before?.held?.openingId ?? known,
            approvedBy: req.approvedBy,
          },
        },
        req,
      ),
    );
    saveOpenBill(db, req.userId, open);
    return { ok: true, bill: open, steps };
  });
}

/** Opens a reissue over whatever is open (W2-59 part D), in one transaction like a recall's swap. */
export const openOver = (db: SqlDb, req: OpenOverRequest): HeldStepDocument[] =>
  db.transaction(() => {
    const steps = makeRoom(db, req.userId, req.swap, req);
    saveOpenBill(db, req.userId, req.bill);
    return steps;
  });

/**
 * Takes the person's open bill away (`Alt+C`). One that was recalled is put back as it was when it was recalled (owner,
 * 2026-12-29): the step to sign comes back, else null.
 */
export function clearOpenBill(db: SqlDb, req: { userId: string } & Made): HeldStepDocument | null {
  return db.transaction(() => {
    const from = openBillOf(db, req.userId)?.held ?? null;
    dropOpenBill(db, req.userId);
    if (from === null) return null;
    return writeStep(
      db,
      contextOf(db),
      { heldBillId: from.id, userId: req.userId, body: { kind: 'put_back', openingId: from.openingId } },
      req,
    );
  });
}

/**
 * Puts back what the server says is open on this counter while nobody has it here: it agreed, but its answer never
 * arrived, or the bill couldn't be opened after all. Without this no other counter could open it.
 */
export const giveBackLost = (db: SqlDb, made: Made): HeldStepDocument[] =>
  db.transaction(() =>
    db
      .selectObjects(
        `SELECT id, opening_id, open_by_user_id FROM held_bills
         WHERE status = 'open' AND open_device_id = (SELECT device_id FROM meta WHERE id = 1)
           AND opening_id NOT IN (SELECT json_extract(bill, '$.held.openingId') FROM open_bills
                                  WHERE json_extract(bill, '$.held.openingId') IS NOT NULL)`,
      )
      .map((r) => {
        log(db, 'held.given_back', { heldBillId: String(r['id']) });
        return writeStep(
          db,
          contextOf(db),
          {
            heldBillId: String(r['id']),
            userId: String(r['open_by_user_id']),
            body: { kind: 'put_back', openingId: String(r['opening_id']) },
          },
          made,
        );
      }),
  );

/** Deletes a held bill for every counter (`Del` in the list), with an owner's approval; one that is open stays. */
export function deleteHeld(db: SqlDb, req: DeleteHeldRequest): HeldStepDocument {
  return db.transaction(() => {
    const ctx = contextOf(db);
    const check = checkHeldDelete({
      approverGrants: grantsFor(db, req.approvedBy),
      branchId: ctx.device.branchId,
      reason: req.reason,
      note: req.note,
    });
    if (!check.ok) throw new DomainError(check.problem, `the held bill can't be deleted: ${check.problem}`);
    const status = db.selectValue('SELECT status FROM held_bills WHERE id = ?', [req.id]);
    if (status === 'open') throw new DomainError('held_open', 'that held bill is open on a counter');
    if (status !== 'held') throw new DomainError('not_found', 'that held bill is over');
    return writeStep(
      db,
      ctx,
      {
        heldBillId: req.id,
        userId: req.userId,
        body: { kind: 'deleted', approvedBy: req.approvedBy, reason: check.reason, note: check.note },
      },
      req,
    );
  });
}

/**
 * Its pick list prints again from the recall list (`Alt+K`, W2-28): the step comes first, because its number is the paper's
 * barcode (W2-72). Null when the bill is over.
 */
export const markPickListPrinted = (
  db: SqlDb,
  req: { id: string; userId: string } & Made,
): HeldStepDocument | null =>
  db.transaction(() =>
    readHeld(db, req.id) === null
      ? null
      : writeStep(
          db,
          contextOf(db),
          { heldBillId: req.id, userId: req.userId, body: { kind: 'pick_list' } },
          req,
        ),
  );

/**
 * The bills held by the version before (local schema 20, `held_bills_before`) become held bills like any other: each
 * gets its `held` step, dated when it was held (W2-71). Runs at every start; one that can't be read stays where it is.
 */
export function adoptHeld(db: SqlDb, clientVersion: string): number {
  if (getDevice(db) === null || checkoutSettings(db) === null) return 0;
  return db.transaction(() => {
    const ctx = contextOf(db);
    let adopted = 0;
    for (const r of db.selectObjects('SELECT * FROM held_bills_before ORDER BY held_at, id')) {
      const bill = parseOpenBill(String(r['bill']));
      if (bill === null) continue;
      const of = { heldBillId: String(r['id']), userId: String(r['user_id']) };
      const printedAt = text(r['pick_list_printed_at']);
      const withHold = printedAt === r['held_at'];
      const at = (iso: unknown): Made => ({ atMs: Date.parse(String(iso)), clientVersion });
      writeStep(
        db,
        ctx,
        {
          ...of,
          body: {
            kind: 'held',
            openingId: null,
            baseId: null,
            label: text(r['label']),
            pickList: withHold,
            content: contentNow(bill, ctx.settings.increment),
            bill: { ...bill },
          },
        },
        at(r['held_at']),
      );
      if (printedAt !== null && !withHold)
        writeStep(db, ctx, { ...of, body: { kind: 'pick_list' } }, at(printedAt));
      db.exec('DELETE FROM held_bills_before WHERE id = ?', [of.heldBillId]);
      adopted++;
    }
    if (adopted > 0) log(db, 'held.adopted', { count: adopted });
    return adopted;
  });
}
