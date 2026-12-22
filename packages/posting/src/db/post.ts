import { withTenant } from '@erp/db';
import type pg from 'pg';

import {
  postCustomerReceipt,
  postExpense,
  postFundTransfer,
  postJournalVoucher,
  postReversal,
} from '../accounting';
import { postCashMovement, postCollection, postSession } from '../cash';
import { postHandover } from '../handover';
import { postOpening } from '../opening';
import {
  postGoodsReceipt,
  postPurchaseReturn,
  postReceiptAmendment,
  postReturnAmendment,
  postSupplierPayment,
} from '../purchasing';
import { postSale } from '../sale';
import { postReturnCorrection } from '../return-correction';
import { correctedLineCost, postSaleCorrection } from '../sale-correction';
import { postStockAdjustment, postStockTransfer } from '../stock';
import { postVoid } from '../void';
import type { PostingContext, PostingException, PostingResult } from '../types';
import {
  loadCashMovement,
  loadCollection,
  loadContext,
  loadCorrectedLines,
  loadCustomerReceipt,
  loadReturnCorrection,
  loadExpense,
  loadFundTransfer,
  loadJournalVoucher,
  loadMoneyPosting,
  loadGoodsReceipt,
  loadHandover,
  loadLineCosts,
  loadOpening,
  loadPurchaseReturn,
  loadReceiptAmendment,
  loadReturnAmendment,
  loadSale,
  loadSaleCorrection,
  loadSalePosting,
  loadSessionEvent,
  loadState,
  loadStateOf,
  loadStockAdjustment,
  loadStockTransfer,
  loadStockTransferReceipt,
  loadSupplierPayment,
  loadVersionMovements,
  loadVoid,
  withReturnCosts,
} from './load';
import { writePosting } from './write';

// Posting against the database (architecture §5.2 step 4, §7; W1-08; handovers W1-10; collections, cash-outs and
// sessions W1-11). The only writer of the ledger
// tables (rule 4). `postDocument` runs inside the caller's tenant transaction (`withTenant`), under its own savepoint:
// a posting that fails is rolled back alone, the document stays accepted (SYN-03) and gets a `posting_failed`
// exception.

export type SourceType =
  | 'sale'
  | 'cash_handover'
  | 'payment'
  | 'cash_movement'
  | 'cash_session'
  | 'sales_void'
  | 'opening'
  | 'goods_receipt'
  | 'receipt_amendment'
  | 'purchase_return'
  | 'return_amendment'
  | 'supplier_payment'
  | 'stock_transfer'
  | 'stock_transfer_receipt'
  | 'stock_adjustment'
  | 'customer_receipt'
  | 'expense'
  | 'fund_transfer'
  | 'journal_voucher'
  | 'sale_correction'
  | 'return_correction';

/**
 * Where each kind of document lives, which row holds it, and whom an exception on it belongs to. Constants, never
 * input. A session's open posts under the session's id and its close under the close document's id; a sent transfer's
 * receiving under its `receipt_id` (W1-18). `immutable`: the row can never be updated (migration 0012), so a
 * posting's exceptions are only recorded, never counted on it (`exception_count` keeps what push found).
 */
const SOURCES: Record<
  SourceType,
  {
    table: string;
    documentType: string;
    userColumn: string;
    alsoBy?: 'close_document_id' | 'receipt_id';
    immutable?: true;
  }
> = {
  sale: { table: 'sales_documents', documentType: 'sales_document', userColumn: 'salesperson_user_id' },
  cash_handover: { table: 'cash_handovers', documentType: 'cash_handover', userColumn: 'cashier_user_id' },
  // A desk's collections and cash movements are never changed once stored: an exception is never counted on them.
  // Counting one made the push fail and the desk retry it for ever (found by W2-21).
  payment: { table: 'payments', documentType: 'payment', userColumn: 'cashier_user_id', immutable: true },
  cash_movement: {
    table: 'cash_movements',
    documentType: 'cash_movement',
    userColumn: 'cashier_user_id',
    immutable: true,
  },
  cash_session: {
    table: 'cash_sessions',
    documentType: 'cash_session',
    userColumn: 'cashier_user_id',
    alsoBy: 'close_document_id',
  },
  sales_void: { table: 'sales_voids', documentType: 'sales_void', userColumn: 'voided_by_user_id' },
  // Posted by the importer, never by the catch-up (W1-14).
  opening: { table: 'opening_balances', documentType: 'opening_balance', userColumn: 'created_by_user_id' },
  goods_receipt: { table: 'goods_receipts', documentType: 'goods_receipt', userColumn: 'created_by_user_id' },
  // A version that replaces a posted receipt (W2-31): the version's own row.
  receipt_amendment: {
    table: 'goods_receipts',
    documentType: 'goods_receipt',
    userColumn: 'created_by_user_id',
  },
  purchase_return: {
    table: 'purchase_returns',
    documentType: 'purchase_return',
    userColumn: 'created_by_user_id',
  },
  // A version that replaces a posted return (W2-34): the version's own row.
  return_amendment: {
    table: 'purchase_returns',
    documentType: 'purchase_return',
    userColumn: 'created_by_user_id',
  },
  supplier_payment: {
    table: 'supplier_payments',
    documentType: 'supplier_payment',
    userColumn: 'created_by_user_id',
  },
  stock_transfer: {
    table: 'stock_transfers',
    documentType: 'stock_transfer',
    userColumn: 'posted_by_user_id',
  },
  stock_transfer_receipt: {
    table: 'stock_transfers',
    documentType: 'stock_transfer',
    userColumn: 'received_by_user_id',
    alsoBy: 'receipt_id',
  },
  stock_adjustment: {
    table: 'stock_adjustments',
    documentType: 'stock_adjustment',
    userColumn: 'posted_by_user_id',
  },
  // Back-office accounting (W1-19): posted in the transaction that saves (or posts) them.
  customer_receipt: {
    table: 'customer_receipts',
    documentType: 'customer_receipt',
    userColumn: 'created_by_user_id',
  },
  expense: { table: 'expenses', documentType: 'expense', userColumn: 'created_by_user_id' },
  fund_transfer: { table: 'fund_transfers', documentType: 'fund_transfer', userColumn: 'created_by_user_id' },
  journal_voucher: {
    table: 'journal_vouchers',
    documentType: 'journal_voucher',
    userColumn: 'posted_by_user_id',
  },
  // A version of a bill made in the back office (W2-50, D-159): posted in the transaction that makes it.
  sale_correction: {
    table: 'sales_documents',
    documentType: 'sales_document',
    userColumn: 'corrected_by_user_id',
  },
  // A version of a return or exchange made in the back office (W2-54, D-164): the same.
  return_correction: {
    table: 'sales_documents',
    documentType: 'sales_document',
    userColumn: 'corrected_by_user_id',
  },
};

/** The SQL that finds a source's row by the document id in `$n`. */
const rowOf = (src: (typeof SOURCES)[SourceType], n: number, alias = '') =>
  src.alsoBy ? `(${alias}id = $${n} OR ${alias}${src.alsoBy} = $${n})` : `${alias}id = $${n}`;

export type PostOutcome =
  | { status: 'posted'; seq: number; journalNumber: string | null; exceptions: PostingException['kind'][] }
  | { status: 'already_posted' }
  | { status: 'failed'; code: string; message?: string };

const SEVERITY: Record<PostingException['kind'] | 'posting_failed', 'low' | 'medium' | 'high'> = {
  no_cost: 'low',
  negative_stock: 'low',
  posted_after_lock: 'medium',
  posting_failed: 'high',
};

const journalNumber = (n: number) => `J${String(n).padStart(6, '0')}`;

/**
 * Takes the tenant's posting order lock (D-017) for the rest of the caller's transaction and returns the last posting
 * and journal numbers. Push takes it before judging a sale on account (W1-09), so the balance it reads can't move
 * until that sale is posted, and it is the same lock, in the same order, as every posting.
 */
export async function holdPostingOrder(
  c: pg.ClientBase,
  tenantId: string,
): Promise<{ lastSeq: number; lastJournalNo: number }> {
  await c.query('INSERT INTO erp.posting_state (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING', [tenantId]);
  const { rows } = await c.query<{ last_seq: string; last_journal_no: string }>(
    'SELECT last_seq, last_journal_no FROM erp.posting_state WHERE tenant_id = $1 FOR UPDATE',
    [tenantId],
  );
  return { lastSeq: Number(rows[0]!.last_seq), lastJournalNo: Number(rows[0]!.last_journal_no) };
}

export async function postDocument(
  c: pg.ClientBase,
  source: { tenantId: string; type: SourceType; id: string; now: Date },
): Promise<PostOutcome> {
  const { tenantId, id } = source;
  const src = SOURCES[source.type];
  // The document's own row gives an exception its device, person and day, so one can be written even when the
  // posting failed before the document was read.
  const exception = async (kind: PostingException['kind'] | 'posting_failed', details: object) => {
    const r = await c.query(
      `INSERT INTO erp.exceptions (tenant_id, kind, severity, document_type, document_id, device_id, user_id,
         business_date, details)
       SELECT $1, $2, $3, $6, $4, d.device_id, d.${src.userColumn}, d.business_date, $5
       FROM erp.${src.table} d WHERE ${rowOf(src, 4, 'd.')}
       ON CONFLICT (tenant_id, document_id) WHERE kind = 'posting_failed' DO NOTHING`,
      [tenantId, kind, SEVERITY[kind], id, details, src.documentType],
    );
    if (r.rowCount && !src.immutable)
      await c.query(
        `UPDATE erp.${src.table} SET exception_count = exception_count + 1 WHERE ${rowOf(src, 1)}`,
        [id],
      );
  };

  // Everything from the lock on is under the savepoint: whatever fails, the sale stays accepted (SYN-03).
  await c.query('SAVEPOINT posting');
  try {
    // Postings of a tenant run one at a time, in a recorded order (D-017). Checked again once the lock is held, so
    // two catch-ups can't post the same document.
    const numbers = await holdPostingOrder(c, tenantId);
    const posted = await c.query('SELECT 1 FROM erp.postings WHERE source_type = $1 AND source_id = $2', [
      source.type,
      id,
    ]);
    if (posted.rowCount) {
      await c.query('RELEASE SAVEPOINT posting');
      return { status: 'already_posted' };
    }
    const { context, result } = await compute(c, source.type, id);
    if (!result.ok) {
      await c.query('ROLLBACK TO SAVEPOINT posting');
      await exception('posting_failed', { code: result.error.code });
      return { status: 'failed', code: result.error.code };
    }
    const p = result.posting;
    const seq = numbers.lastSeq + 1;
    const journal = p.journal.lines.length > 0 ? numbers.lastJournalNo + 1 : null;
    await c.query(
      'UPDATE erp.posting_state SET last_seq = $2, last_journal_no = coalesce($3, last_journal_no) WHERE tenant_id = $1',
      [tenantId, seq, journal],
    );
    await writePosting(
      c,
      tenantId,
      { type: source.type, id },
      p,
      context,
      { seq, journalNumber: journal === null ? null : journalNumber(journal) },
      source.now,
    );
    for (const e of p.exceptions) await exception(e.kind, e.details);
    // A bill held by an earlier failure is posted now: say so on its exception, which stays for review.
    await c.query(
      `UPDATE erp.exceptions SET details = details || jsonb_build_object('postedAt', $2::timestamptz)
       WHERE document_id = $1 AND kind = 'posting_failed'`,
      [id, source.now],
    );
    await c.query('RELEASE SAVEPOINT posting');
    return {
      status: 'posted',
      seq,
      journalNumber: journal === null ? null : journalNumber(journal),
      exceptions: [...new Set(p.exceptions.map((e) => e.kind))].sort(),
    };
  } catch (err) {
    // A bug, a lock timeout or a database error must not lose the sale: it stays accepted, unposted and flagged.
    await c.query('ROLLBACK TO SAVEPOINT posting');
    const message = (err as Error).message;
    await exception('posting_failed', { code: 'internal_error', message });
    return { status: 'failed', code: 'internal_error', message };
  }
}

/** Loads a document and posts it in memory against the settings and state as they are now. */
async function compute(
  c: pg.ClientBase,
  type: SourceType,
  id: string,
): Promise<{ context: PostingContext; result: PostingResult }> {
  const missing = () => new Error(`no ${type} ${id} to post`);
  if (type === 'cash_handover') {
    // A duplicate loads as null like a missing row: it is never posted (W1-10).
    const handover = await loadHandover(c, id);
    if (!handover) throw missing();
    const context = await loadContext(c, null);
    return { context, result: postHandover(handover, context) };
  }
  if (type === 'payment') {
    const doc = await loadCollection(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null, doc.bankAccountId ?? null);
    return { context, result: postCollection(doc, context) };
  }
  if (type === 'cash_movement') {
    const doc = await loadCashMovement(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null, doc.targetId);
    return { context, result: postCashMovement(doc, context) };
  }
  if (type === 'cash_session') {
    const doc = await loadSessionEvent(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null);
    return { context, result: postSession(doc, context) };
  }
  if (type === 'opening') {
    const opening = await loadOpening(c, id);
    if (!opening) throw missing();
    const context = await loadContext(c, null);
    const state = await loadStateOf(
      c,
      [...opening.stock.map((l) => l.itemId), ...(opening.costs ?? []).map((l) => l.itemId)],
      opening.stock.map((l) => l.locationId),
    );
    return { context, result: postOpening(opening, context, state) };
  }
  if (type === 'goods_receipt') {
    const doc = await loadGoodsReceipt(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null, doc.paidFrom === 'safe' ? null : doc.paidFrom);
    const state = await loadStateOf(
      c,
      doc.lines.map((l) => l.itemId),
      doc.lines.map((l) => l.locationId),
    );
    return { context, result: postGoodsReceipt(doc, context, state) };
  }
  if (type === 'receipt_amendment') {
    const doc = await loadReceiptAmendment(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null);
    const lines = [...doc.previous.lines, ...doc.current.lines];
    const state = await loadStateOf(
      c,
      lines.map((l) => l.itemId),
      lines.map((l) => l.locationId),
    );
    return { context, result: postReceiptAmendment(doc, context, state) };
  }
  if (type === 'purchase_return') {
    const doc = await loadPurchaseReturn(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null);
    const state = await loadStateOf(
      c,
      doc.lines.map((l) => l.itemId),
      doc.lines.map((l) => l.locationId),
    );
    return { context, result: postPurchaseReturn(doc, context, state) };
  }
  if (type === 'return_amendment') {
    const doc = await loadReturnAmendment(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null);
    const lines = [...doc.previous.lines, ...doc.current.lines];
    const state = await loadStateOf(
      c,
      lines.map((l) => l.itemId),
      lines.map((l) => l.locationId),
    );
    return { context, result: postReturnAmendment(doc, context, state) };
  }
  if (type === 'supplier_payment') {
    const doc = await loadSupplierPayment(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null, doc.bankAccountId);
    return { context, result: postSupplierPayment(doc, context) };
  }
  if (type === 'stock_transfer' || type === 'stock_transfer_receipt') {
    const doc =
      type === 'stock_transfer' ? await loadStockTransfer(c, id) : await loadStockTransferReceipt(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null);
    const state = await loadStateOf(
      c,
      doc.lines.map((l) => l.itemId),
      doc.lines.flatMap((l) => [l.fromLocationId, l.toLocationId]),
    );
    return { context, result: postStockTransfer(doc, context, state) };
  }
  if (type === 'stock_adjustment') {
    const doc = await loadStockAdjustment(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null);
    const state = await loadStateOf(
      c,
      doc.lines.map((l) => l.itemId),
      doc.lines.map((l) => l.locationId),
    );
    return { context, result: postStockAdjustment(doc, context, state) };
  }
  if (type === 'customer_receipt') {
    const doc = await loadCustomerReceipt(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null, doc.bankAccountId);
    return { context, result: postCustomerReceipt(doc, context) };
  }
  if (type === 'expense') {
    const doc = await loadExpense(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null, [doc.categoryId, doc.paidFrom]);
    return { context, result: postExpense(doc, context) };
  }
  if (type === 'fund_transfer') {
    const doc = await loadFundTransfer(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null, [doc.from, doc.to, doc.chargesCategoryId]);
    return { context, result: postFundTransfer(doc, context) };
  }
  if (type === 'journal_voucher') {
    const doc = await loadJournalVoucher(c, id);
    if (!doc) throw missing();
    const context = await loadContext(c, null);
    if ('voucher' in doc) return { context, result: postJournalVoucher(doc.voucher, context) };
    // A reversal swaps its original's stored posting (D-108); the original is always posted first.
    const original = await loadMoneyPosting(c, doc.reverses.type, doc.reverses.id);
    if (original === null)
      throw new Error(`no posting of ${doc.reverses.type} ${doc.reverses.id} to reverse`);
    return { context, result: postReversal(doc.reversal, original, context) };
  }
  if (type === 'sale_correction') {
    const loaded = await loadSaleCorrection(c, id);
    if (!loaded) throw missing();
    const { current, previous } = loaded.correction;
    const context = await loadContext(
      c,
      current.customerId,
      [...previous.payments, ...current.payments].map((p) => p.bankAccountId ?? null),
    );
    const lines = [...previous.lines, ...current.lines];
    const state = await loadStateOf(
      c,
      lines.map((l) => l.itemId),
      lines.map((l) => l.locationId),
    );
    return { context, result: postSaleCorrection(loaded.correction, context, state) };
  }
  if (type === 'return_correction') {
    const loaded = await loadReturnCorrection(c, id);
    if (!loaded) throw missing();
    const { current, previous } = loaded.correction;
    const context = await loadContext(
      c,
      current.customerId,
      [...previous.payments, ...current.payments].map((p) => p.bankAccountId ?? null),
    );
    // Pieces added come back at their original lines' costs, as a return's do (D-044).
    const costs = await returnCosts(c, [...loaded.originals.values()]);
    const priced = withReturnCosts(current, loaded.originals, (line) => costs.get(line));
    if (priced === null) return { context, result: { ok: false, error: { code: 'original_not_posted' } } };
    const lines = [...previous.lines, ...current.lines];
    const state = await loadStateOf(
      c,
      lines.map((l) => l.itemId),
      lines.map((l) => l.locationId),
    );
    return {
      context,
      result: postReturnCorrection({ ...loaded.correction, current: priced }, context, state),
    };
  }
  if (type === 'sales_void') {
    // A duplicate, or a void whose bill hasn't arrived, loads as null: it never posts (W1-12).
    const v = await loadVoid(c, id);
    if (!v) throw missing();
    const context = await loadContext(c, null);
    const original = await loadSalePosting(c, v.saleId);
    if (original === null) return { context, result: { ok: false, error: { code: 'sale_not_posted' } } };
    const state = await loadStateOf(
      c,
      original.movements.map((m) => m.itemId),
      original.movements.map((m) => m.locationId),
    );
    return { context, result: postVoid(v.void, original, context, state) };
  }
  const loaded = await loadSale(c, id);
  if (!loaded) throw new Error(`no ${type} ${id} to post`);
  const context = await loadContext(
    c,
    loaded.sale.customerId,
    loaded.sale.payments.map((p) => p.bankAccountId ?? null),
  );
  // A return comes back at its original lines' costs, so it posts only after them (W1-13).
  const costs = await returnCosts(c, [...loaded.originals.values()]);
  const sale = withReturnCosts(loaded.sale, loaded.originals, (line) => costs.get(line));
  if (sale === null) return { context, result: { ok: false, error: { code: 'original_not_posted' } } };
  return { context, result: postSale(sale, context, await loadState(c, sale)) };
}

/**
 * How each of these original lines left the stock, for a return of it (W1-13): its stored movement, or for a line of a
 * version made in the back office (W2-50) what its bill's versions took out of the item.
 */
async function returnCosts(c: pg.ClientBase, originals: readonly string[]) {
  const costs = await loadLineCosts(c, originals);
  const corrected = await loadCorrectedLines(c, originals);
  for (const [line, { itemId, chain }] of corrected) {
    const cost = correctedLineCost(itemId, await loadVersionMovements(c, chain));
    if (cost === undefined) costs.delete(line);
    else costs.set(line, cost);
  }
  return costs;
}

/** Returns of this bill that are waiting for it to post (W1-13): accepted, not posted yet, oldest first. */
export async function waitingReturns(c: pg.ClientBase, billId: string): Promise<string[]> {
  const { rows } = await c.query<{ id: string }>(
    `SELECT d.id FROM erp.sales_documents d
     WHERE EXISTS (SELECT 1 FROM erp.sales_lines r JOIN erp.sales_lines o ON o.id = r.original_line_id
                   WHERE r.document_id = d.id AND o.document_id = $1)
       AND NOT EXISTS (SELECT 1 FROM erp.postings p WHERE p.source_type = 'sale' AND p.source_id = d.id)
     ORDER BY d.received_at, d.id`,
    [billId],
  );
  return rows.map((r) => r.id);
}

interface Pending {
  id: string;
  type: SourceType;
  received_at: Date;
  device_id: string;
  seq: number;
}

/**
 * Posts every accepted document of the tenant that has no posting yet (sales, handovers that aren't duplicates,
 * collections, cash movements, session opens and closes),
 * in arrival order: oldest received first, and a device's documents of one push (received together) in their
 * sequence order. It pages through all of them, so documents that never post can't hold back the ones behind them.
 */
export async function postPending(
  pool: pg.Pool,
  tenantId: string,
  opts: { now: () => Date; pageSize?: number },
): Promise<{ posted: number; failed: number }> {
  const pageSize = opts.pageSize ?? 500;
  const counts = { posted: 0, failed: 0 };
  let after: Pending | null = null;
  for (;;) {
    const from: Pending | null = after;
    const page: Pending[] = await withTenant(
      pool,
      { tenantId },
      async (_db, c) =>
        (
          await c.query<Pending>(
            `SELECT * FROM (
               SELECT d.id, 'sale' AS type, d.received_at, d.device_id, d.seq FROM erp.sales_documents d
               WHERE NOT EXISTS (SELECT 1 FROM erp.postings p WHERE p.source_type = 'sale' AND p.source_id = d.id)
                 -- A version made in the back office posts as a correction, when it is made (W2-50).
                 AND d.origin = 'device'
                 -- A return posts once the bill it returns has posted (W1-13), or the correction it returns (W2-50).
                 AND NOT EXISTS (SELECT 1 FROM erp.sales_lines rl JOIN erp.sales_lines ol ON ol.id = rl.original_line_id
                                 WHERE rl.document_id = d.id
                                   AND NOT EXISTS (SELECT 1 FROM erp.postings p
                                                   WHERE p.source_type IN ('sale', 'sale_correction', 'return_correction')
                                                     AND p.source_id = ol.document_id))
               UNION ALL
               SELECT h.id, 'cash_handover', h.received_at, h.device_id, h.seq FROM erp.cash_handovers h
               WHERE h.duplicate_of_id IS NULL
                 AND NOT EXISTS (SELECT 1 FROM erp.postings p
                                 WHERE p.source_type = 'cash_handover' AND p.source_id = h.id)
               UNION ALL
               SELECT r.id, 'payment', r.received_at, r.device_id, r.seq FROM erp.payments r
               WHERE NOT EXISTS (SELECT 1 FROM erp.postings p WHERE p.source_type = 'payment' AND p.source_id = r.id)
               UNION ALL
               SELECT m.id, 'cash_movement', m.received_at, m.device_id, m.seq FROM erp.cash_movements m
               WHERE m.duplicate_of_id IS NULL
                 AND NOT EXISTS (SELECT 1 FROM erp.postings p
                                 WHERE p.source_type = 'cash_movement' AND p.source_id = m.id)
               UNION ALL
               SELECT z.id, 'cash_session', z.created_at, z.device_id, (z.payload->>'seq')::int
               FROM erp.cash_sessions z
               WHERE NOT EXISTS (SELECT 1 FROM erp.postings p
                                 WHERE p.source_type = 'cash_session' AND p.source_id = z.id)
               UNION ALL
               -- A void posts once its bill has posted (it swaps the bill's posting, W1-12).
               SELECT v.id, 'sales_void', v.received_at, v.device_id, v.seq FROM erp.sales_voids v
               WHERE v.duplicate_of_id IS NULL AND v.sale_document_id IS NOT NULL
                 AND EXISTS (SELECT 1 FROM erp.postings p WHERE p.source_type = 'sale' AND p.source_id = v.sale_document_id)
                 -- A void of a bill the back office corrected is kept and flagged, never posted (W2-50).
                 AND NOT EXISTS (SELECT 1 FROM erp.sales_documents r WHERE r.replaces_id = v.sale_document_id)
                 AND NOT EXISTS (SELECT 1 FROM erp.postings p WHERE p.source_type = 'sales_void' AND p.source_id = v.id)
               UNION ALL
               SELECT z.close_document_id, 'cash_session', z.closed_at, z.device_id, (z.close_payload->>'seq')::int
               FROM erp.cash_sessions z
               WHERE z.close_document_id IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM erp.postings p
                                 WHERE p.source_type = 'cash_session' AND p.source_id = z.close_document_id)
             ) pending
             WHERE $1::timestamptz IS NULL
                OR (received_at, device_id, type, seq) > ($1, $2::uuid, $3::text, $4::int)
             ORDER BY received_at, device_id, type, seq LIMIT $5`,
            [
              from?.received_at ?? null,
              from?.device_id ?? null,
              from?.type ?? null,
              from?.seq ?? null,
              pageSize,
            ],
          )
        ).rows,
    );
    for (const { id, type } of page) {
      const outcome = await withTenant(pool, { tenantId }, async (_db, c) => {
        const o = await postDocument(c, { tenantId, type, id, now: opts.now() });
        // A return held back for this bill posts right after it (W1-13), in the same transaction.
        if (o.status === 'posted' && type === 'sale')
          for (const r of await waitingReturns(c, id)) {
            const after = await postDocument(c, { tenantId, type: 'sale', id: r, now: opts.now() });
            if (after.status === 'posted') counts.posted += 1;
            else if (after.status === 'failed') counts.failed += 1;
          }
        return o;
      });
      if (outcome.status === 'posted') counts.posted += 1;
      else if (outcome.status === 'failed') counts.failed += 1;
    }
    if (page.length < pageSize) return counts;
    after = page.at(-1)!;
  }
}
