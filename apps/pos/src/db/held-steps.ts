import { uuidv7 } from '@erp/contracts';
import {
  buildHeldStep,
  heldContentOf,
  normalizePhone,
  saleTotal,
  type HeldContent,
  type HeldStepBody,
  type HeldStepDocument,
  type Money,
} from '@erp/domain';

import type { OpenBill } from '../bill/open-bill';
import type { SqlDb } from './sql';

// What happens to a held bill on this counter (W2-71, D-180, POS spec §17): each step is a document of family P, written
// with its outbox row, in the same transaction as the change itself (rule 6), and signed after the commit.
//
// `held_bills` is this counter's copy of the branch's held bills. A step changes it as the server will once it has the
// step (`heldState` in `@erp/domain`), and is applied again over a pulled row until the server has it.

/** When, and by which version of the app: what every step carries. */
export interface Made {
  atMs: number;
  clientVersion: string;
}

/** This counter, and the shop's settings a step needs. */
export interface StepContext {
  device: { deviceId: string; code: string; branchId: string };
  settings: { timeZone: string; cutoffHour: number };
}

/** What is on the bill now, as a step tells it; a phone that isn't one stays only in the bill itself. */
export const contentNow = (open: OpenBill, increment: Money): HeldContent =>
  heldContentOf(open.bill, {
    customerId: open.customer?.id ?? null,
    walkinPhone: normalizePhone(open.walkinPhone ?? ''),
    total: saleTotal(open.bill, increment).total,
  });

/** Writes a step in the caller's transaction, and what it changes here. */
export function writeStep(
  db: SqlDb,
  { device, settings }: StepContext,
  step: { heldBillId: string; userId: string; body: HeldStepBody },
  made: Made,
): HeldStepDocument {
  const seq = Number(db.selectValue("SELECT next_seq FROM local_series WHERE family = 'P'") ?? 1);
  db.exec(
    `INSERT INTO local_series (family, next_seq) VALUES ('P', ?)
     ON CONFLICT (family) DO UPDATE SET next_seq = excluded.next_seq`,
    [seq + 1],
  );
  const doc = buildHeldStep({
    ...step,
    context: {
      id: uuidv7(made.atMs),
      seq,
      deviceId: device.deviceId,
      deviceCode: device.code,
      branchId: device.branchId,
      createdAtMs: made.atMs,
      timeZone: settings.timeZone,
      cutoffHour: settings.cutoffHour,
      clientVersion: made.clientVersion,
    },
  });
  const payload = JSON.stringify(doc);
  db.exec(
    `INSERT INTO local_documents (id, family, seq, number, kind, business_date, payload, created_at)
     VALUES (?, 'P', ?, ?, ?, ?, ?, ?)`,
    [doc.id, seq, doc.number, doc.kind, doc.businessDate, payload, doc.createdAt],
  );
  db.exec(
    `INSERT INTO outbox (id, family, seq, payload, status, attempts, created_at)
     VALUES (?, 'P', ?, ?, 'pending', 0, ?)`,
    [doc.id, seq, payload, doc.createdAt],
  );
  applyStep(db, doc);
  return doc;
}

const NOBODY =
  'opening_id = NULL, open_device_id = NULL, open_device_code = NULL, open_by_user_id = NULL, opened_at = NULL';

/** An opening ends: the bill is held again, unless somebody else has it open since. */
const endOpening = (db: SqlDb, heldBillId: string, openingId: string | null) =>
  db.exec(
    `UPDATE held_bills SET status = 'held', ${NOBODY} WHERE id = ? AND opening_id = ? AND status = 'open'`,
    [heldBillId, openingId],
  );

function applyStep(db: SqlDb, s: HeldStepDocument): void {
  // The counter's code, from the number it gave (C03-P000012).
  const code = s.number.split('-')[0]!;
  switch (s.kind) {
    case 'held': {
      const content = [
        s.label,
        s.id,
        s.deviceId,
        code,
        s.content.customerId,
        s.content.lines.length + s.content.labour.length,
        s.content.total,
        JSON.stringify(s.bill),
      ];
      if (s.baseId === null)
        db.exec(
          `INSERT INTO held_bills (label, content_step_id, content_device_id, content_device_code, customer_party_id,
             line_count, total, bill, id, status, held_at, held_by_user_id, held_device_code, row_version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'held', ?, ?, ?, '0') ON CONFLICT (id) DO NOTHING`,
          [...content, s.heldBillId, s.createdAt, s.userId, code],
        );
      else {
        // Only from the hold the bill still has: of two counters that changed it, the first counts.
        db.exec(
          `UPDATE held_bills SET label = ?, content_step_id = ?, content_device_id = ?, content_device_code = ?,
             customer_party_id = ?, line_count = ?, total = ?, bill = ?
           WHERE id = ? AND content_step_id = ? AND status IN ('held', 'open')`,
          [...content, s.heldBillId, s.baseId],
        );
        endOpening(db, s.heldBillId, s.openingId);
      }
      return s.pickList ? printed(db, s) : undefined;
    }
    case 'recalled':
      db.exec(
        `UPDATE held_bills SET status = 'open', opening_id = ?, open_device_id = ?, open_device_code = ?,
           open_by_user_id = ?, opened_at = ?
         WHERE id = ? AND status IN ('held', 'open') AND (opening_id IS NULL OR opening_id = ?)`,
        [s.openingId, s.deviceId, code, s.userId, s.createdAt, s.heldBillId, s.takesOver],
      );
      return;
    case 'put_back':
      return endOpening(db, s.heldBillId, s.openingId);
    case 'pick_list':
      return printed(db, s);
    case 'billed':
      db.exec(`UPDATE held_bills SET status = 'billed', bill = NULL, ${NOBODY} WHERE id = ?`, [s.heldBillId]);
      return;
    case 'deleted':
      db.exec(
        `UPDATE held_bills SET status = 'deleted', bill = NULL, ${NOBODY} WHERE id = ? AND status <> 'billed'`,
        [s.heldBillId],
      );
  }
}

const printed = (db: SqlDb, s: HeldStepDocument) =>
  db.exec('UPDATE held_bills SET pick_list_at = max(coalesce(pick_list_at, ?), ?) WHERE id = ?', [
    s.createdAt,
    s.createdAt,
    s.heldBillId,
  ]);

/**
 * After a pull: the server's rows don't know this counter's steps still in the outbox, so they are applied again, in
 * order. One the server refused counts no more, except a sale: the bill has been paid, whatever became of its step.
 */
export function reapplyOwnSteps(db: SqlDb, heldBillIds: readonly string[]): void {
  if (heldBillIds.length === 0) return;
  const pulled = new Set(heldBillIds);
  const steps = db
    .selectObjects(
      `SELECT payload FROM outbox WHERE family = 'P'
         AND (status = 'pending' OR json_extract(payload, '$.kind') = 'billed') ORDER BY seq`,
    )
    .map((r) => JSON.parse(String(r['payload'])) as HeldStepDocument);
  for (const s of steps) if (pulled.has(s.heldBillId)) applyStep(db, s);
}
