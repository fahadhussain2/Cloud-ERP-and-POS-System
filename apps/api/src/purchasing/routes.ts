import {
  BillNoQuery,
  CancelReceiptRequest,
  CancelReturnRequest,
  CreateSupplierRequest,
  PostRequest,
  ReceiptDraft,
  ReturnDraft,
  SaveReceiptRequest,
  SaveReturnRequest,
  SupplierPaymentRequest,
  UpdateSupplierRequest,
  type BillNoLookup,
  type PurchaseDocumentFacts,
  type PurchaseReturnListView,
  type PurchasingLookups,
  type ReceiptListView,
  type ReceiptView,
  type ReturnView,
  type SupplierDetail,
  type SupplierRow,
} from '@erp/contracts';
import { withTenant } from '@erp/db';
import {
  amendmentProblems,
  amountLimit,
  billNoKey,
  can,
  checkReceipt,
  checkReturn,
  isEmptyDraft,
  money as moneyOfMinor,
  mulQty,
  normalizeIdentifier,
  qty as qtyOf,
  receiptTotals,
  receiptVersionChanges,
  returnAmendmentProblems,
  type AmendmentRefusal,
  type ItemChange,
  type Permission,
  type VersionLine,
} from '@erp/domain';
import { postDocument } from '@erp/posting';
import { billHeaderLines } from '@erp/print';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type pg from 'pg';

import { SAFE_NAME, safeShortBy } from '../accounting/safe';
import { requireAnyPermission, requirePermission } from '../auth/routes';
import { dateRefusal, lockedOn, shopDay } from '../lock';
import { SUPPLIER_DELETABLE } from '../parties';
import { BadRequest } from '../reports/financial';
import { moneyOf, sendCsv } from '../reports/routes';
import { ON_HAND_KINDS } from '../reports/stock';
import { listCsv, receiptList, returnList } from './lists';

// Purchasing in the back office (W1-16 plan; PUR-01, PUR-02, PUR-03, PUR-09; owner answers 1–4). Suppliers, goods
// receipts and purchase returns need pur.receive; a payment by bank acc.payment.create (owner answer 2). A receipt or
// return is a draft (no number) until Post, which checks it with the same rules as the screen, takes the next number
// and posts it in the same transaction; a posting that fails rolls the whole post back. Posted = never changed.
// A posted receipt is amended or cancelled by a new version that replaces it (W2-31, D-143; pur.receipt.amend, owner
// answer 2): Amend makes a draft copy, posted with a reason; Cancel posts a version with no lines. Its posting is the
// difference from the version before (`receipt_amendment`). A posted return is amended or cancelled the same way
// (W2-34, D-144; pur.return.amend, owner answer 1; `return_amendment`), and a receipt counts only current returns.

interface Deps {
  pool: pg.Pool;
  now: () => Date;
  requireAuth: preHandlerAsyncHookHandler;
}

/** A 201 answer, sent by `run` once the transaction has committed (never from inside it). */
class Created {
  constructor(readonly body: unknown) {}
}

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body['error']));
  }
}

type Client = pg.PoolClient;
type Row = Record<string, unknown>;

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const thousandths = (v: unknown) => Math.round(Number(v) * 1000);
const units = (t: number) => t / 1000;
/** Text for a LIKE pattern, its wildcards taken literally. */
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (x) => `\\${x}`);
/** A date column read as text (`::text`), or null. */
const day = (v: unknown) => (typeof v === 'string' ? v : null);
/** No return's id: every posted return counts against a receipt line. */
const NO_RETURN = '00000000-0000-0000-0000-000000000000';

/**
 * A posted goods receipt's or purchase return's facts for its document page (W2-41, D-151): the supplier's code, the
 * receiving branch's head (as the counter's bill heads it, without a counter's print profile), who saved and posted
 * it, its journal, and the supplier's balance around its own ledger entries, by posting order. `h` is the document's
 * row with `supplier_code` and `posted_by` (a posted row is never updated again, so its last updater posted it).
 */
async function documentFacts(c: Client, h: Row, id: string): Promise<PurchaseDocumentFacts> {
  const head = (
    await c.query<{
      shop_name: string;
      address: string | null;
      phone: string | null;
      receipt_header: { lines?: unknown } | null;
    }>(
      `SELECT t.name AS shop_name, b.address, b.phone, b.receipt_header
       FROM erp.tenants t CROSS JOIN erp.branches b WHERE b.id = $1`,
      [h['branch_id']],
    )
  ).rows[0];
  const lines = head?.receipt_header?.lines;
  const posted = h['status'] === 'posted';
  let journal: string | null = null;
  let account: PurchaseDocumentFacts['account'] = null;
  if (posted) {
    journal =
      (
        await c.query<{ number: string }>(
          'SELECT number FROM erp.journal_entries WHERE source_id = $1 ORDER BY posting_seq, number LIMIT 1',
          [id],
        )
      ).rows[0]?.number ?? null;
    const around = (
      await c.query<{ before: string | null; mine: string | null; seq: string | null }>(
        `WITH mine AS (
           SELECT min(posting_seq) AS seq, sum(amount) AS amount FROM erp.party_ledger_entries
           WHERE source_id = $1 AND party_id = $2 AND role = 'supplier'
         )
         SELECT (SELECT coalesce(sum(e.amount), 0) FROM erp.party_ledger_entries e
                 WHERE e.party_id = $2 AND e.role = 'supplier' AND e.posting_seq < mine.seq)::text AS before,
           mine.amount::text AS mine, mine.seq::text AS seq
         FROM mine`,
        [id, h['supplier_party_id']],
      )
    ).rows[0];
    if (around?.seq != null) {
      const before = Number(around.before);
      account = { before, after: before + Number(around.mine) };
    }
  }
  return {
    supplierCode: (h['supplier_code'] as string | null) ?? null,
    sheet: {
      shopName: head?.shop_name ?? '',
      headerLines: billHeaderLines({
        address: head?.address ?? null,
        phone: head?.phone ?? null,
        lines: Array.isArray(lines) ? lines.filter((x): x is string => typeof x === 'string') : [],
        profileLines: [],
      }),
    },
    createdAt: (h['created_at'] as Date).toISOString(),
    postedBy: posted ? ((h['posted_by'] as string | null) ?? null) : null,
    journal,
    account,
  };
}

/** Adds `days` to an ISO date. */
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The next number of a family (GR, PR, SP), in the transaction that posts the document. */
async function nextNumber(c: Client, tenantId: string, family: 'GR' | 'PR' | 'SP'): Promise<string> {
  const { rows } = await c.query<{ last_no: string }>(
    `INSERT INTO erp.document_counters (tenant_id, family, last_no) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, family) DO UPDATE SET last_no = erp.document_counters.last_no + 1
     RETURNING last_no::text`,
    [tenantId, family],
  );
  return `${family}${rows[0]!.last_no.padStart(6, '0')}`;
}

/** The location's branch: back-office documents belong to the branch whose stock they move. */
async function branchOf(c: Client, locationId: string): Promise<string> {
  const r = (
    await c.query<{ branch_id: string }>('SELECT branch_id FROM erp.locations WHERE id = $1', [locationId])
  ).rows[0];
  if (!r) throw new Refusal(400, { error: 'invalid_request' });
  return r.branch_id;
}

/**
 * Each item's unit rule, last cost and Retail price, for the checks and warnings, and what is on hand now in the Shop
 * and the Godown together (W2-74), in thousandths: never damaged stock or stock on its way, as the reorder list counts.
 */
async function itemFacts(c: Client, itemIds: string[]) {
  const { rows } = await c.query<Row>(
    `SELECT i.id, i.code, i.name, u.code AS unit, u.allows_fraction, k.last_cost,
       (SELECT p.price FROM erp.item_prices p JOIN erp.price_tiers t ON t.id = p.tier_id
        WHERE p.item_id = i.id AND p.deleted_at IS NULL AND t.code = 'RETAIL') AS retail,
       (SELECT coalesce(sum(b.qty), 0) FROM erp.stock_balances b JOIN erp.locations o ON o.id = b.location_id
        WHERE b.item_id = i.id AND o.kind = ANY($2::text[])) AS on_hand
     FROM erp.items i JOIN erp.units u ON u.id = i.unit_id LEFT JOIN erp.item_costs k ON k.item_id = i.id
     WHERE i.id = ANY($1::uuid[])`,
    [itemIds, ON_HAND_KINDS],
  );
  return new Map(
    rows.map((r) => [
      r['id'] as string,
      {
        code: r['code'] as string,
        name: r['name'] as string,
        unit: r['unit'] as string,
        allowsFraction: r['allows_fraction'] as boolean,
        lastCost: num(r['last_cost']),
        retail: num(r['retail']),
        onHand: thousandths(r['on_hand']),
      },
    ]),
  );
}

async function checkVersion(
  c: Client,
  table: 'goods_receipts' | 'purchase_returns',
  id: string,
  rowVersion: string,
) {
  const r = (
    await c.query<{ status: string; row_version: string; by: string | null; at: Date }>(
      `SELECT d.status, d.row_version::text, u.full_name AS by, d.updated_at AS at
       FROM erp.${table} d LEFT JOIN erp.users u ON u.id = d.updated_by_user_id WHERE d.id = $1`,
      [id],
    )
  ).rows[0];
  if (!r) throw new Refusal(404, { error: 'not_found' });
  if (r.status === 'posted') throw new Refusal(409, { error: 'posted' });
  if (r.row_version !== rowVersion)
    throw new Refusal(409, { error: 'stale', by: r.by, at: r.at.toISOString(), rowVersion: r.row_version });
}

/** A versioned document's table: receipts (W2-31) and returns (W2-34). Constants, never input. */
type Versioned = 'goods_receipts' | 'purchase_returns';

/** Every version of the receipt (or return) `id` belongs to, from the original on (W2-31, W2-34). */
async function chainOf(c: Client, id: string, table: Versioned = 'goods_receipts'): Promise<string[]> {
  const { rows } = await c.query<{ id: string }>(
    `WITH RECURSIVE up AS (
       SELECT id, replaces_id FROM erp.${table} WHERE id = $1
       UNION ALL
       SELECT g.id, g.replaces_id FROM erp.${table} g JOIN up ON g.id = up.replaces_id
     ), down AS (
       SELECT id FROM up WHERE replaces_id IS NULL
       UNION ALL
       SELECT g.id FROM erp.${table} g JOIN down ON g.replaces_id = down.id
     )
     SELECT id FROM down`,
    [id],
  );
  return rows.map((r) => r.id);
}

/** The version that replaces `id`, posted or a draft (at most one, W2-31). */
async function successorOf(c: Client, id: string, table: Versioned = 'goods_receipts') {
  return (
    await c.query<{
      id: string;
      number: string | null;
      status: 'draft' | 'posted';
      cancelled: boolean;
      reason: string | null;
      by: string | null;
      at: Date | null;
      rv: string;
    }>(
      `SELECT n.id, n.number, n.status, n.cancelled, n.amend_reason AS reason, u.full_name AS by, n.posted_at AS at,
         n.row_version::text AS rv
       FROM erp.${table} n LEFT JOIN erp.users u ON u.id = n.created_by_user_id WHERE n.replaces_id = $1`,
      [id],
    )
  ).rows[0];
}

/**
 * Returns that count against a receipt (W2-34): posted and current, not a version a posted amendment replaced (a
 * cancellation has no lines). `r` is the return.
 */
const CURRENT_RETURN = `r.status = 'posted'
  AND NOT EXISTS (SELECT 1 FROM erp.purchase_returns n WHERE n.replaces_id = r.id AND n.status = 'posted')`;

/**
 * The posted returns made from any version of a receipt, each once as it stands now (W2-41): a cancelled one by the
 * version it cancelled, marked cancelled.
 */
async function returnsFrom(c: Client, receiptId: string) {
  const { rows } = await c.query<{
    id: string;
    number: string;
    date: string;
    total: string;
    cancelled: boolean;
  }>(
    `SELECT CASE WHEN r.cancelled THEN o.id ELSE r.id END AS id,
       CASE WHEN r.cancelled THEN o.number ELSE r.number END AS number,
       (CASE WHEN r.cancelled THEN o.business_date ELSE r.business_date END)::text AS date,
       (CASE WHEN r.cancelled THEN o.total ELSE r.total END)::text AS total, r.cancelled
     FROM erp.purchase_returns r LEFT JOIN erp.purchase_returns o ON o.id = r.replaces_id
     WHERE r.goods_receipt_id = ANY($1::uuid[]) AND ${CURRENT_RETURN}
     ORDER BY 3, 2`,
    [await chainOf(c, receiptId)],
  );
  return rows.map((r) => ({ ...r, total: Number(r.total) }));
}

/**
 * Pieces sent back from every version of a receipt (current returns, except the versions of one return being changed,
 * `exceptReturns`), by item (W2-31, W2-34).
 */
async function returnedOf(
  c: Client,
  chain: string[],
  exceptReturns: string[],
): Promise<Record<string, number>> {
  const { rows } = await c.query<{ item_id: string; qty: string }>(
    `SELECT l.item_id, (sum(x.qty) * 1000)::bigint::text AS qty FROM erp.purchase_return_lines x
     JOIN erp.purchase_returns r ON r.id = x.return_id JOIN erp.goods_receipt_lines l ON l.id = x.receipt_line_id
     WHERE l.receipt_id = ANY($1::uuid[]) AND ${CURRENT_RETURN} AND NOT (r.id = ANY($2::uuid[]))
       AND l.item_id IS NOT NULL
     GROUP BY l.item_id`,
    [chain, exceptReturns],
  );
  return Object.fromEntries(rows.map((r) => [r.item_id, Number(r.qty)]));
}

/** A posted version's lines as it was posted: per line its item, quantity and value. */
async function postedLines(c: Client, id: string): Promise<(VersionLine & { lineNo: number })[]> {
  const { rows } = await c.query<{ item_id: string; qty: string; value: string; line_no: number }>(
    `SELECT item_id, (qty * 1000)::bigint::text AS qty, value::text, line_no FROM erp.goods_receipt_lines
     WHERE receipt_id = $1 ORDER BY line_no`,
    [id],
  );
  return rows.map((r) => ({
    itemId: r.item_id,
    qty: Number(r.qty),
    value: Number(r.value),
    lineNo: r.line_no,
  }));
}

/** What the receipt's location holds now of each item, in thousandths. */
async function onHandAt(c: Client, locationId: string, itemIds: string[]): Promise<Record<string, number>> {
  const { rows } = await c.query<{ item_id: string; qty: string }>(
    `SELECT item_id, (qty * 1000)::bigint::text AS qty FROM erp.stock_balances
     WHERE location_id = $1 AND item_id = ANY($2::uuid[])`,
    [locationId, itemIds],
  );
  return Object.fromEntries(rows.map((r) => [r.item_id, Number(r.qty)]));
}

/** The original's number with the version: GR000014 → GR000014-2. */
const versionNumber = (previous: string, version: number) => `${previous.replace(/-\d+$/, '')}-${version}`;

export function registerPurchasing(scope: FastifyInstance, { pool, now, requireAuth }: Deps) {
  const read = requireAnyPermission(requireAuth, ['pur.receive', 'acc.payment.create']);
  const receive = requirePermission(requireAuth, 'pur.receive');
  const payByBank = requirePermission(requireAuth, 'acc.payment.create');
  const amend = requirePermission(requireAuth, 'pur.receipt.amend');
  const amendReturn = requirePermission(requireAuth, 'pur.return.amend');
  const allowed = (req: FastifyRequest, p: Permission) => can(req.auth!.grants, p, null);

  const run = async <T>(req: FastifyRequest, reply: FastifyReply, fn: (c: Client) => Promise<T>) => {
    try {
      const out = await withTenant(
        pool,
        { tenantId: req.auth!.tenantId, userId: req.auth!.userId, requestId: req.id },
        (_db, c) => fn(c),
      );
      return out instanceof Created ? reply.code(201).send(out.body) : out;
    } catch (err) {
      if (err instanceof Refusal) return reply.code(err.status).send(err.body);
      if (err instanceof BadRequest) return reply.code(400).send({ error: err.error });
      const e = err as { code?: string; constraint?: string };
      if (e.code === '23505' && e.constraint === 'parties_tenant_id_code_key')
        return reply.code(409).send({ error: 'code_taken' });
      // Two people amending or cancelling one version at once (W2-31): the second is refused.
      if (
        e.code === '23505' &&
        (e.constraint === 'goods_receipts_replaces_key' || e.constraint === 'purchase_returns_replaces_key')
      )
        return reply.code(409).send({ error: 'replaced' });
      if (e.code === '23503' || e.code === '22P02') return reply.code(400).send({ error: 'invalid_request' });
      throw err;
    }
  };

  /** Posts a document in this transaction; a posting that fails refuses the whole post. */
  const post = async (
    req: FastifyRequest,
    c: Client,
    type: 'goods_receipt' | 'receipt_amendment' | 'purchase_return' | 'return_amendment' | 'supplier_payment',
    id: string,
  ) => {
    // Nothing posts after the shop's business date (W2-05) or into a locked month (D-108); pick another date.
    const refused = await dateRefusal(c, type, id, now());
    if (refused) throw new Refusal(refused.error === 'date_locked' ? 409 : 400, refused);
    const outcome = await postDocument(c, { tenantId: req.auth!.tenantId, type, id, now: now() });
    if (outcome.status === 'failed') throw new Refusal(400, { error: 'posting_failed', code: outcome.code });
  };

  scope.get('/purchasing/lookups', { preHandler: read }, async (req, reply) =>
    run(req, reply, async (c) => {
      const shop = (
        await c.query<{ live: boolean; lock_date: string | null }>(
          'SELECT go_live_at IS NOT NULL AS live, lock_date::text AS lock_date FROM erp.tenants WHERE id = $1',
          [req.auth!.tenantId],
        )
      ).rows[0];
      const live = shop?.live;
      const out: PurchasingLookups = {
        locations: (
          await c.query<{ id: string; code: string; name: string }>(
            "SELECT id, code, name FROM erp.locations WHERE deleted_at IS NULL AND kind <> 'transit' ORDER BY code",
          )
        ).rows,
        bankAccounts: (
          await c.query<{ id: string; code: string; name: string }>(
            `SELECT id, code, name FROM erp.bank_accounts WHERE is_active AND deleted_at IS NULL ORDER BY name`,
          )
        ).rows,
        suppliers: (
          await c.query<{ id: string; code: string; name: string }>(
            `SELECT p.id, p.code, p.name FROM erp.parties p
             JOIN erp.supplier_accounts s ON s.party_id = p.id AND s.deleted_at IS NULL
             WHERE p.deleted_at IS NULL AND p.status = 'active' ORDER BY lower(p.name)`,
          )
        ).rows,
        live: live === true,
        money: await moneyOf(c),
        can: {
          receive: allowed(req, 'pur.receive'),
          payByBank: allowed(req, 'acc.payment.create'),
          amend: allowed(req, 'pur.receipt.amend'),
          amendReturn: allowed(req, 'pur.return.amend'),
        },
        lockDate: shop?.lock_date ?? null,
        today: (await shopDay(c, now())).today,
      };
      return out;
    }),
  );

  // Items for a receipt or return line: code, name, barcode or OEM number, with what the checks need. The catalog's
  // own search needs a catalog permission a purchaser doesn't have.
  scope.get('/purchasing/items', { preHandler: receive }, async (req, reply) => {
    const text = ((req.query as Record<string, string | undefined>)['q'] ?? '').trim();
    if (text === '') return { items: [] };
    const words = text.split(/\s+/).map((w) => `%${likeEscape(w)}%`);
    const normalized = likeEscape(normalizeIdentifier(text));
    return run(req, reply, async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `SELECT i.id FROM erp.items i
         WHERE i.deleted_at IS NULL AND i.status <> 'discontinued'
           AND (NOT EXISTS (SELECT 1 FROM unnest($1::text[]) w WHERE NOT (i.code ILIKE w OR i.name ILIKE w))
             OR EXISTS (SELECT 1 FROM erp.item_identifiers x WHERE x.item_id = i.id AND x.deleted_at IS NULL
                        AND x.normalized_value LIKE $2 || '%'))
         ORDER BY i.code LIMIT 20`,
        [words, normalized],
      );
      const facts = await itemFacts(
        c,
        rows.map((r) => r.id),
      );
      return { items: rows.map((r) => ({ id: r.id, ...facts.get(r.id)! })) };
    });
  });

  // ---- Suppliers (PUR-01) ----

  const supplierRow = (r: Row): SupplierRow => ({
    id: r['id'] as string,
    code: r['code'] as string,
    name: r['name'] as string,
    phones: (r['phones'] as string[] | null) ?? [],
    termsDays: num(r['payment_terms_days']),
    labelAbbr: (r['label_abbr'] as string | null) ?? null,
    status: r['status'] as SupplierRow['status'],
    balance: Number(r['balance'] ?? 0),
    deletable: r['deletable'] === true,
  });
  // Deletable = used nowhere and not a customer too (the shared check, W1-22).
  const UNUSED = SUPPLIER_DELETABLE;
  const SUPPLIERS = `SELECT p.*, s.payment_terms_days, p.row_version::text AS rv, (${UNUSED}) AS deletable,
      coalesce((SELECT sum(e.amount) FROM erp.party_ledger_entries e
                WHERE e.party_id = p.id AND e.role = 'supplier'), 0) AS balance
    FROM erp.parties p JOIN erp.supplier_accounts s ON s.party_id = p.id AND s.deleted_at IS NULL
    WHERE p.deleted_at IS NULL`;

  scope.get('/purchasing/suppliers', { preHandler: read }, async (req, reply) => {
    const text = ((req.query as Record<string, string | undefined>)['q'] ?? '').trim();
    return run(req, reply, async (c) => {
      const { rows } = await c.query<Row>(
        `${SUPPLIERS} AND ($1 = '' OR p.code ILIKE '%' || $1 || '%' OR p.name ILIKE '%' || $1 || '%')
         ORDER BY lower(p.name) LIMIT 500`,
        [likeEscape(text)],
      );
      return { suppliers: rows.map(supplierRow) };
    });
  });

  // A new supplier's code is suggested (W2-20, as a customer's C code, owner answer 4 to W1-22): one past the highest
  // S number of any party, deleted and typed ones too, so a code is never handed out twice.
  scope.get('/purchasing/suppliers/next-code', { preHandler: receive }, async (req, reply) =>
    run(req, reply, async (c) => {
      const top = (
        await c.query<{ n: string | null }>(
          `SELECT max(substring(code FROM 2)::bigint)::text AS n FROM erp.parties WHERE code ~* '^S[0-9]{1,12}$'`,
        )
      ).rows[0]!.n;
      return { code: `S${String(Number(top ?? 0) + 1).padStart(4, '0')}` };
    }),
  );

  scope.get('/purchasing/suppliers/:id', { preHandler: read }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return run(req, reply, async (c) => {
      const r = (await c.query<Row>(`${SUPPLIERS} AND p.id = $1`, [id])).rows[0];
      if (!r) throw new Refusal(404, { error: 'not_found' });
      const entries = await c.query<Row>(
        `SELECT e.entry_date::text, e.due_date::text, e.source_type, e.source_id, e.amount,
           coalesce(CASE WHEN e.source_type = 'receipt_amendment' AND e.amount < 0 THEN gp.number ELSE g.number END,
             CASE WHEN e.source_type = 'return_amendment' AND e.amount > 0 THEN prp.number ELSE pr.number END,
             sp.number, jv.number, m.number, o.label, e.source_type) AS number,
           -- Where a back-office payment came from (W2-58); no bank = the safe (D-160).
           CASE WHEN sp.id IS NOT NULL THEN coalesce(sb.name, ${SAFE_NAME}) END AS place
         FROM erp.party_ledger_entries e
         LEFT JOIN erp.goods_receipts g
           ON e.source_type IN ('goods_receipt', 'receipt_amendment') AND g.id = e.source_id
         -- An amendment reverses the version before it and posts its own (W2-31): the reversal is named after it.
         LEFT JOIN erp.goods_receipts gp ON gp.id = g.replaces_id
         -- And a return's (W2-34): the old debit note reversed, named after the version before.
         LEFT JOIN erp.purchase_returns pr
           ON e.source_type IN ('purchase_return', 'return_amendment') AND pr.id = e.source_id
         LEFT JOIN erp.purchase_returns prp ON prp.id = pr.replaces_id
         LEFT JOIN erp.supplier_payments sp ON e.source_type = 'supplier_payment' AND sp.id = e.source_id
         LEFT JOIN erp.bank_accounts sb ON sb.id = sp.bank_account_id
         -- A reversal, or a voucher on the supplier's account.
         LEFT JOIN erp.journal_vouchers jv ON e.source_type = 'journal_voucher' AND jv.id = e.source_id
         LEFT JOIN erp.cash_movements m ON e.source_type = 'cash_movement' AND m.id = e.source_id
         LEFT JOIN erp.opening_balances o ON e.source_type = 'opening' AND o.id = e.source_id
         WHERE e.party_id = $1 AND e.role = 'supplier'
         -- An amendment's two rows (W2-31, W2-34): the old document reversed, then the new one.
         ORDER BY e.entry_date, e.posting_seq, (e.source_type = 'receipt_amendment' AND e.amount < 0) DESC,
           (e.source_type = 'return_amendment' AND e.amount > 0) DESC, e.id`,
        [id],
      );
      let running = 0;
      const ledger = entries.rows.map((e) => {
        running += Number(e['amount']);
        return {
          entryDate: e['entry_date'] as string,
          dueDate: e['due_date'] as string,
          kind: e['source_type'] as string,
          sourceId: e['source_id'] as string,
          number: e['number'] as string,
          place: (e['place'] as string | null) ?? null,
          amount: Number(e['amount']),
          balance: running,
        };
      });
      const out: SupplierDetail = {
        supplier: {
          ...supplierRow(r),
          contactPerson: (r['contact_person'] as string | null) ?? null,
          address: (r['address'] as string | null) ?? null,
          city: (r['city'] as string | null) ?? null,
          notes: (r['notes'] as string | null) ?? null,
          rowVersion: r['rv'] as string,
        },
        balance: running,
        ledger,
      };
      return out;
    });
  });

  scope.post('/purchasing/suppliers', { preHandler: receive }, async (req, reply) => {
    const parsed = CreateSupplierRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      if ((await c.query('SELECT 1 FROM erp.parties WHERE lower(code) = lower($1)', [b.code])).rowCount)
        throw new Refusal(409, { error: 'code_taken' });
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO erp.parties (tenant_id, code, name, contact_person, phones, address, city, label_abbr, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          req.auth!.tenantId,
          b.code,
          b.name,
          b.contactPerson ?? null,
          b.phones ?? [],
          b.address ?? null,
          b.city ?? null,
          b.labelAbbr ?? null,
          b.notes ?? null,
        ],
      );
      const id = rows[0]!.id;
      await c.query(
        'INSERT INTO erp.supplier_accounts (tenant_id, party_id, payment_terms_days) VALUES ($1, $2, $3)',
        [req.auth!.tenantId, id, b.termsDays ?? null],
      );
      return new Created({ id });
    });
  });

  scope.patch('/purchasing/suppliers/:id', { preHandler: receive }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = UpdateSupplierRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      const cur = (
        await c.query<Row>(
          `SELECT p.*, p.row_version::text AS rv, u.full_name AS by FROM erp.parties p
           LEFT JOIN erp.users u ON u.id = p.updated_by_user_id WHERE p.id = $1 AND p.deleted_at IS NULL`,
          [id],
        )
      ).rows[0];
      if (!cur) throw new Refusal(404, { error: 'not_found' });
      if (cur['rv'] !== b.rowVersion) throw new Refusal(409, { error: 'stale', by: cur['by'] ?? null });
      // A supplier the shop still owes (or who owes it) stays active, or the balance would drop out of sight.
      if (b.status === 'inactive' && cur['status'] !== 'inactive') {
        const balance = Number(
          (
            await c.query<{ b: string }>(
              `SELECT coalesce(sum(amount), 0)::text AS b FROM erp.party_ledger_entries
               WHERE party_id = $1 AND role = 'supplier'`,
              [id],
            )
          ).rows[0]!.b,
        );
        if (balance !== 0) throw new Refusal(409, { error: 'balance_open', balance });
      }
      const pick = (k: keyof typeof b, col: string) => (b[k] !== undefined ? b[k] : cur[col]);
      const { rows } = await c.query<{ rv: string }>(
        `UPDATE erp.parties SET name = $2, contact_person = $3, phones = $4, address = $5, city = $6, label_abbr = $7,
           notes = $8, status = $9 WHERE id = $1 RETURNING row_version::text AS rv`,
        [
          id,
          pick('name', 'name'),
          pick('contactPerson', 'contact_person'),
          pick('phones', 'phones'),
          pick('address', 'address'),
          pick('city', 'city'),
          pick('labelAbbr', 'label_abbr'),
          pick('notes', 'notes'),
          pick('status', 'status'),
        ],
      );
      if (b.termsDays !== undefined)
        await c.query('UPDATE erp.supplier_accounts SET payment_terms_days = $2 WHERE party_id = $1', [
          id,
          b.termsDays,
        ]);
      return { rowVersion: rows[0]!.rv };
    });
  });

  // A supplier added by mistake: only one never used anywhere, marked deleted (parties are synced, rule 8).
  scope.delete('/purchasing/suppliers/:id', { preHandler: receive }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return run(req, reply, async (c) => {
      const r = (
        await c.query<{ deletable: boolean }>(
          `SELECT (${UNUSED}) AS deletable FROM erp.parties p WHERE p.id = $1 AND p.deleted_at IS NULL`,
          [id],
        )
      ).rows[0];
      if (!r) throw new Refusal(404, { error: 'not_found' });
      if (!r.deletable) throw new Refusal(409, { error: 'in_use' });
      await c.query('UPDATE erp.supplier_accounts SET deleted_at = now() WHERE party_id = $1', [id]);
      await c.query('UPDATE erp.parties SET deleted_at = now() WHERE id = $1', [id]);
      return { deleted: true };
    });
  });

  // ---- Goods receipts (PUR-02) ----

  /**
   * What each receipt line still has: received less posted returns of it (except `exceptReturn`, or none). A receipt
   * with versions (W2-31): a replaced version's lines have nothing left; the current one's, per item, its pieces less
   * what was returned from every version, taken from its lines in order.
   */
  const returnable = async (c: Client, lineIds: string[], exceptReturns: string[] = []) => {
    const { rows } = await c.query<{
      id: string;
      receipt_id: string;
      item_id: string | null;
      qty: string;
      left: string;
      versioned: boolean;
      replaced: boolean;
    }>(
      `SELECT l.id, l.receipt_id, l.item_id, (l.qty * 1000)::bigint AS qty,
         ((l.qty - coalesce((SELECT sum(x.qty) FROM erp.purchase_return_lines x
           JOIN erp.purchase_returns r ON r.id = x.return_id
           WHERE x.receipt_line_id = l.id AND ${CURRENT_RETURN} AND NOT (r.id = ANY($2::uuid[]))), 0)) * 1000)::bigint
           AS left,
         (g.replaces_id IS NOT NULL
           OR EXISTS (SELECT 1 FROM erp.goods_receipts n WHERE n.replaces_id = g.id AND n.status = 'posted'))
           AS versioned,
         EXISTS (SELECT 1 FROM erp.goods_receipts n WHERE n.replaces_id = g.id AND n.status = 'posted') AS replaced
       FROM erp.goods_receipt_lines l JOIN erp.goods_receipts g ON g.id = l.receipt_id
       WHERE l.id = ANY($1::uuid[])`,
      [lineIds, exceptReturns],
    );
    const out = new Map(rows.map((r) => [r.id, Number(r.left)]));
    for (const receipt of new Set(rows.filter((r) => r.versioned).map((r) => r.receipt_id))) {
      const mine = rows.filter((r) => r.receipt_id === receipt);
      if (mine[0]!.replaced) {
        for (const r of mine) out.set(r.id, 0);
        continue;
      }
      const returned = await returnedOf(c, await chainOf(c, receipt), exceptReturns);
      const all = (
        await c.query<{ id: string; item_id: string | null; qty: string }>(
          `SELECT id, item_id, (qty * 1000)::bigint::text AS qty FROM erp.goods_receipt_lines
           WHERE receipt_id = $1 ORDER BY line_no`,
          [receipt],
        )
      ).rows;
      const owed = { ...returned };
      for (const l of all) {
        const q = Number(l.qty);
        const taken = l.item_id === null ? 0 : Math.min(q, owed[l.item_id] ?? 0);
        if (l.item_id !== null) owed[l.item_id] = (owed[l.item_id] ?? 0) - taken;
        if (out.has(l.id)) out.set(l.id, q - taken);
      }
    }
    return out;
  };

  /**
   * The posted receipt and the other drafts with this supplier's bill (W2-18), compared by `billNoKey` here rather than
   * in SQL, so the screen, this lookup and the check at Post agree exactly. One supplier's receipts are few.
   */
  const sameBill = async (
    c: Client,
    supplierId: string | null,
    billNo: string | null,
    except: string,
  ): Promise<BillNoLookup> => {
    const key = billNoKey(billNo ?? '');
    if (!supplierId || key === '') return { posted: null, drafts: 0 };
    // Only current versions hold a bill (W2-31): not a replaced or cancelled one, and never one of `except`'s own
    // versions, so an amendment keeps its bill number and a cancellation frees it.
    const own = except === NO_RETURN ? [] : await chainOf(c, except);
    const { rows } = await c.query<{ id: string; number: string | null; status: string; bill: string }>(
      `SELECT g.id, g.number, g.status, g.supplier_bill_no AS bill FROM erp.goods_receipts g
       WHERE g.supplier_party_id = $1 AND g.supplier_bill_no IS NOT NULL AND g.id <> $2
         AND NOT (g.id = ANY($3::uuid[])) AND NOT g.cancelled
         AND NOT EXISTS (SELECT 1 FROM erp.goods_receipts n WHERE n.replaces_id = g.id AND n.status = 'posted')
       ORDER BY g.posted_at NULLS LAST`,
      [supplierId, except, own],
    );
    const same = rows.filter((r) => billNoKey(r.bill) === key);
    const posted = same.find((r) => r.status === 'posted');
    return {
      posted: posted ? { id: posted.id, number: posted.number ?? '' } : null,
      drafts: same.filter((r) => r.status === 'draft').length,
    };
  };

  /**
   * A draft that amends a posted receipt (W2-31), or null for any other receipt. Refuses one without
   * pur.receipt.amend (owner answer 2).
   */
  const amendmentDraft = async (req: FastifyRequest, c: Client, id: string) => {
    const r = (
      await c.query<{
        replaces_id: string | null;
        replaces_number: string | null;
        received_on: string;
        location_id: string;
      }>(
        `SELECT g.replaces_id, o.number AS replaces_number, g.business_date::text AS received_on, g.location_id
         FROM erp.goods_receipts g LEFT JOIN erp.goods_receipts o ON o.id = g.replaces_id WHERE g.id = $1`,
        [id],
      )
    ).rows[0];
    if (!r || r.replaces_id === null) return null;
    if (!allowed(req, 'pur.receipt.amend')) throw new Refusal(403, { error: 'forbidden' });
    return {
      replacesId: r.replaces_id,
      replacesNumber: r.replaces_number ?? '',
      receivedOn: r.received_on,
      locationId: r.location_id,
    };
  };

  /**
   * The posted, current version `id`, locked for this transaction so an amendment and a cancellation of it go one at a
   * time; refuses one that is missing, a draft, a cancellation or replaced (W2-31).
   */
  const currentVersion = async (c: Client, id: string, table: Versioned = 'goods_receipts') => {
    const h = (
      await c.query<{
        id: string;
        number: string | null;
        status: string;
        version: number;
        cancelled: boolean;
      }>(`SELECT id, number, status, version, cancelled FROM erp.${table} WHERE id = $1 FOR UPDATE`, [id])
    ).rows[0];
    if (!h) throw new Refusal(404, { error: 'not_found' });
    if (h.status !== 'posted') throw new Refusal(409, { error: 'not_posted' });
    if (h.cancelled) throw new Refusal(409, { error: 'cancelled' });
    const next = await successorOf(c, id, table);
    if (next?.status === 'posted') throw new Refusal(409, { error: 'replaced', number: next.number });
    return { id: h.id, number: h.number ?? '', version: h.version };
  };

  /** Why the posted version `previousId` can't be amended or cancelled as asked (`amendmentProblems`). */
  const amendmentRefusals = async (
    c: Client,
    previousId: string,
    ask: {
      kind: 'amend' | 'cancel';
      reason: string | null;
      linesEmpty: boolean;
      changes: readonly ItemChange[];
    },
  ): Promise<AmendmentRefusal[]> => {
    const prev = (
      await c.query<{ location_id: string; cancelled: boolean }>(
        'SELECT location_id, cancelled FROM erp.goods_receipts WHERE id = $1',
        [previousId],
      )
    ).rows[0]!;
    const next = await successorOf(c, previousId);
    const items = ask.changes.map((x) => x.itemId);
    return amendmentProblems({
      ...ask,
      replacedBy: next?.status === 'posted' ? next.number : null,
      cancelled: prev.cancelled,
      locked: (await lockedOn(c, 'goods_receipt', previousId)) !== null,
      returned: await returnedOf(c, await chainOf(c, previousId), []),
      onHand: items.length === 0 ? {} : await onHandAt(c, prev.location_id, items),
    });
  };

  /** The answer for an amendment's refusals: replaced is a conflict, the rest say what to fix. */
  const refusalOf = (problems: AmendmentRefusal[]) =>
    problems[0]!.problem === 'replaced'
      ? new Refusal(409, { error: 'replaced' })
      : new Refusal(400, { error: 'amendment', problems });

  const receiptView = async (c: Client, id: string): Promise<ReceiptView | null> => {
    const h = (
      await c.query<Row>(
        `SELECT g.*, g.row_version::text AS rv, p.name AS supplier_name, g.supplier_bill_date::text AS bill_date,
           g.business_date::text AS received_on, g.due_date::text AS due, o.number AS replaces_number,
           u.full_name AS created_by, p.code AS supplier_code, pu.full_name AS posted_by
         FROM erp.goods_receipts g
         LEFT JOIN erp.parties p ON p.id = g.supplier_party_id
         LEFT JOIN erp.goods_receipts o ON o.id = g.replaces_id
         LEFT JOIN erp.users u ON u.id = g.created_by_user_id
         LEFT JOIN erp.users pu ON pu.id = g.updated_by_user_id WHERE g.id = $1`,
        [id],
      )
    ).rows[0];
    if (!h) return null;
    const rows = (
      await c.query<Row>('SELECT * FROM erp.goods_receipt_lines WHERE receipt_id = $1 ORDER BY line_no', [id])
    ).rows;
    const facts = await itemFacts(
      c,
      rows.map((r) => r['item_id'] as string | null).filter((x): x is string => x !== null),
    );
    const posted = h['status'] === 'posted';
    const left = posted
      ? await returnable(
          c,
          rows.map((r) => r['id'] as string),
        )
      : null;
    const lines = rows.map((r) => {
      const f = r['item_id'] ? facts.get(r['item_id'] as string) : undefined;
      return {
        id: r['id'] as string,
        lineNo: Number(r['line_no']),
        itemId: (r['item_id'] as string | null) ?? null,
        code: f?.code ?? null,
        name: f?.name ?? null,
        qty: thousandths(r['qty']),
        unitCost: Number(r['unit_cost']),
        lineDiscount: Number(r['line_discount']),
        value: num(r['value']),
        netUnitCost: null as number | null,
        allowsFraction: f?.allowsFraction ?? false,
        lastCost: f?.lastCost ?? null,
        retail: f?.retail ?? null,
        returnable: left === null ? null : (left.get(r['id'] as string) ?? 0),
        unit: f?.unit ?? null,
        // For a receipt still being typed: a posted one is a document, and the stock has moved on since (W2-74).
        onHand: posted ? null : (f?.onHand ?? null),
      };
    });
    const check = checkReceipt({
      supplierId: (h['supplier_party_id'] as string | null) ?? null,
      billNo: (h['supplier_bill_no'] as string | null) ?? null,
      billDate: day(h['bill_date']),
      locationId: h['location_id'] as string,
      billDiscount: Number(h['bill_discount']),
      billTotal: num(h['bill_total']),
      // A posted receipt's warnings would compare it with itself (its cost is now the last cost).
      lines: lines.map((l) => ({ ...l, lastCost: posted ? null : l.lastCost })),
      maxAmount: await limitOf(c),
      // A draft whose bill this supplier's posted receipt already has can't post (W2-18).
      billNoPostedAs: posted
        ? null
        : ((
            await sameBill(
              c,
              (h['supplier_party_id'] as string | null) ?? null,
              (h['supplier_bill_no'] as string | null) ?? null,
              id,
            )
          ).posted?.number ?? null),
    });
    if (check.total !== null) {
      const t = receiptTotals({ lines, billDiscount: Number(h['bill_discount']) });
      t.lines.forEach((x, n) => {
        lines[n]!.netUnitCost = x.netUnitCost;
        lines[n]!.value ??= x.value;
      });
    }
    // W2-31: the version it replaces, the one that replaced it, and an amendment's changes item by item.
    const replacesId = (h['replaces_id'] as string | null) ?? null;
    const next = await successorOf(c, id);
    let changes: ReceiptView['changes'] = null;
    const valued = lines.every((l) => l.value !== null && l.itemId !== null);
    if (replacesId !== null && (valued || lines.length === 0)) {
      const found = receiptVersionChanges(
        await postedLines(c, replacesId),
        lines.map((l) => ({ itemId: l.itemId!, qty: l.qty, value: l.value! })),
      );
      const named = await itemFacts(
        c,
        found.map((x) => x.itemId),
      );
      changes = found.map((x: ItemChange) => ({
        ...x,
        code: named.get(x.itemId)?.code ?? null,
        name: named.get(x.itemId)?.name ?? null,
      }));
    }
    return {
      receipt: {
        id,
        number: (h['number'] as string | null) ?? null,
        status: h['status'] as 'draft' | 'posted',
        supplierId: (h['supplier_party_id'] as string | null) ?? null,
        supplierName: (h['supplier_name'] as string | null) ?? null,
        billNo: (h['supplier_bill_no'] as string | null) ?? null,
        billDate: day(h['bill_date']),
        receivedOn: h['received_on'] as string,
        locationId: h['location_id'] as string,
        paidFrom:
          h['paid_from_safe'] === true ? 'safe' : ((h['paid_from_bank_account_id'] as string | null) ?? null),
        billDiscount: Number(h['bill_discount']),
        billTotal: num(h['bill_total']),
        total: num(h['total']),
        dueDate: day(h['due']),
        notes: (h['notes'] as string | null) ?? null,
        rowVersion: h['rv'] as string,
        postedAt: h['posted_at'] ? (h['posted_at'] as Date).toISOString() : null,
        version: Number(h['version']),
        cancelled: h['cancelled'] === true,
        amendReason: (h['amend_reason'] as string | null) ?? null,
        replaces:
          replacesId === null
            ? null
            : { id: replacesId, number: (h['replaces_number'] as string | null) ?? '' },
        replacedBy:
          next?.status === 'posted'
            ? {
                id: next.id,
                number: next.number ?? '',
                cancelled: next.cancelled,
                reason: next.reason,
                by: next.by,
                at: next.at!.toISOString(),
              }
            : null,
        openAmendment: next?.status === 'draft' ? { id: next.id } : null,
        createdBy: (h['created_by'] as string | null) ?? null,
      },
      lines,
      check,
      changes,
      document: { ...(await documentFacts(c, h, id)), returns: posted ? await returnsFrom(c, id) : [] },
    };
  };

  /** Rs 1 crore in the shop's minor units (W2-17, owner answer 1; D-128). */
  const limitOf = async (c: Client) => amountLimit((await moneyOf(c)).minorUnits);
  /** The problems of a draft that can't be kept: an amount over the limit, a quantity the books can't hold. */
  const tooLarge = (problems: readonly { problem: string; row: number | null }[], limit: number) => {
    const big = problems.filter((p) => p.problem.endsWith('_too_large'));
    if (big.length > 0) throw new Refusal(400, { error: 'too_large', problems: big, limit });
  };
  /** Refuses a receipt draft over the limit (W2-17), so no draft is saved that can't be opened again. */
  const receiptFits = async (c: Client, b: ReceiptDraft) => {
    const limit = await limitOf(c);
    const check = checkReceipt({
      supplierId: b.supplierId,
      billNo: b.billNo,
      billDate: b.billDate,
      locationId: b.locationId,
      billDiscount: b.billDiscount,
      billTotal: b.billTotal,
      lines: b.lines.map((l) => ({ ...l, allowsFraction: true, lastCost: null, retail: null })),
      maxAmount: limit,
    });
    tooLarge(check.problems, limit);
  };

  const writeReceiptLines = async (c: Client, tenantId: string, id: string, b: ReceiptDraft) => {
    await c.query('DELETE FROM erp.goods_receipt_lines WHERE receipt_id = $1', [id]);
    for (const [n, l] of b.lines.entries()) {
      if (!Number.isSafeInteger(l.unitCost))
        throw new Refusal(400, { error: 'invalid', problems: [{ problem: 'cost_invalid', row: n }] });
      await c.query(
        `INSERT INTO erp.goods_receipt_lines (tenant_id, receipt_id, line_no, item_id, qty, unit_cost, line_discount)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenantId, id, n + 1, l.itemId, units(l.qty), Math.max(0, l.unitCost), Math.max(0, l.lineDiscount)],
      );
    }
  };

  const receiptHeader = (b: ReceiptDraft) => [
    b.supplierId,
    b.billNo,
    b.billDate,
    b.receivedOn,
    b.locationId,
    b.paidFrom === 'safe' ? null : b.paidFrom,
    Math.max(0, b.billDiscount),
    b.billTotal,
    b.notes,
    // Paid from the safe (W2-51, D-160).
    b.paidFrom === 'safe',
  ];

  // The list (W2-44 part D, D-154): a period, a search, the supplier and the status; drafts first; CSV (lists.ts).
  scope.get('/purchasing/receipts', { preHandler: read }, async (req, reply) => {
    const qs = req.query as Record<string, string | undefined>;
    return run(req, reply, async (c) => {
      const { view, list } = await receiptList(c, qs, now());
      if (qs['format'] === 'csv') {
        const file = listCsv('receipts', view, list);
        return sendCsv(reply, file.name, file.body);
      }
      const out: ReceiptListView = { ...view, receipts: list };
      return out;
    });
  });

  // Who else has this supplier's bill (W2-18): the screen asks when the bill number is left or the supplier changes.
  scope.get('/purchasing/receipts/bill-no', { preHandler: receive }, async (req, reply) => {
    const parsed = BillNoQuery.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const q = parsed.data;
    return run(req, reply, (c) => sameBill(c, q.supplier, q.billNo, q.except ?? NO_RETURN));
  });

  scope.get('/purchasing/receipts/:id', { preHandler: read }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return run(req, reply, async (c) => {
      const v = await receiptView(c, id);
      if (!v) throw new Refusal(404, { error: 'not_found' });
      return v;
    });
  });

  scope.post('/purchasing/receipts', { preHandler: receive }, async (req, reply) => {
    const parsed = ReceiptDraft.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    // Nothing typed on any line is nothing to keep (owner's review of W1-19).
    if (isEmptyDraft(parsed.data.lines)) return reply.code(400).send({ error: 'empty_draft' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      await receiptFits(c, b);
      const branch = await branchOf(c, b.locationId);
      const { rows } = await c.query<{ id: string; rv: string }>(
        `INSERT INTO erp.goods_receipts (tenant_id, branch_id, supplier_party_id, supplier_bill_no, supplier_bill_date,
           business_date, location_id, paid_from_bank_account_id, bill_discount, bill_total, notes, paid_from_safe)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id, row_version::text AS rv`,
        [req.auth!.tenantId, branch, ...receiptHeader(b)],
      );
      await writeReceiptLines(c, req.auth!.tenantId, rows[0]!.id, b);
      return new Created({ id: rows[0]!.id, rowVersion: rows[0]!.rv });
    });
  });

  scope.put('/purchasing/receipts/:id', { preHandler: receive }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = SaveReceiptRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      await checkVersion(c, 'goods_receipts', id, b.rowVersion);
      // A draft amendment (W2-31): only with pur.receipt.amend, and the date, location and payment stay the receipt's.
      const amending = await amendmentDraft(req, c, id);
      if (
        amending &&
        (b.receivedOn !== amending.receivedOn || b.locationId !== amending.locationId || b.paidFrom !== null)
      )
        throw new Refusal(400, { error: 'amend_keeps_date_and_location' });
      // Nothing typed on any line is nothing to keep (owner's review of W1-19); posted or stale is said first. An
      // amendment's lines may all go: that is a cancellation, said at Post.
      if (!amending && isEmptyDraft(b.lines)) throw new Refusal(400, { error: 'empty_draft' });
      await receiptFits(c, b);
      const branch = await branchOf(c, b.locationId);
      const { rows } = await c.query<{ rv: string }>(
        `UPDATE erp.goods_receipts SET branch_id = $2, supplier_party_id = $3, supplier_bill_no = $4,
           supplier_bill_date = $5, business_date = $6, location_id = $7, paid_from_bank_account_id = $8,
           bill_discount = $9, bill_total = $10, notes = $11, paid_from_safe = $12, row_version = row_version + 1,
           amend_reason = CASE WHEN replaces_id IS NULL THEN NULL ELSE $13 END
         WHERE id = $1 RETURNING row_version::text AS rv`,
        [id, branch, ...receiptHeader(b), b.amendReason ?? null],
      );
      await writeReceiptLines(c, req.auth!.tenantId, id, b);
      return { rowVersion: rows[0]!.rv };
    });
  });

  scope.delete('/purchasing/receipts/:id', { preHandler: receive }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return run(req, reply, async (c) => {
      const r = (
        await c.query<{ status: string }>('SELECT status FROM erp.goods_receipts WHERE id = $1', [id])
      ).rows[0];
      if (!r) throw new Refusal(404, { error: 'not_found' });
      if (r.status === 'posted') throw new Refusal(409, { error: 'posted' });
      await amendmentDraft(req, c, id);
      if ((await c.query('SELECT 1 FROM erp.purchase_returns WHERE goods_receipt_id = $1', [id])).rowCount)
        throw new Refusal(409, { error: 'in_use' });
      await c.query('DELETE FROM erp.goods_receipt_lines WHERE receipt_id = $1', [id]);
      await c.query('DELETE FROM erp.goods_receipts WHERE id = $1', [id]);
      return { deleted: true };
    });
  });

  scope.post('/purchasing/receipts/:id/post', { preHandler: receive }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = PostRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    return run(req, reply, async (c) => {
      await checkVersion(c, 'goods_receipts', id, parsed.data.rowVersion);
      const amending = await amendmentDraft(req, c, id);
      // One supplier's bill is posted once (W2-18): receipts of one supplier post one at a time, so two posting the
      // same bill at the same moment can't both see it free.
      const head = (
        await c.query<{ supplier: string | null; bill: string | null }>(
          'SELECT supplier_party_id AS supplier, supplier_bill_no AS bill FROM erp.goods_receipts WHERE id = $1',
          [id],
        )
      ).rows[0]!;
      if (head.supplier !== null) {
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          `goods_receipt_bill:${req.auth!.tenantId}:${head.supplier}`,
        ]);
        const taken = (await sameBill(c, head.supplier, head.bill, id)).posted;
        if (taken) throw new Refusal(409, { error: 'bill_no_taken', number: taken.number });
      }
      const v = (await receiptView(c, id))!;
      // An amendment's own refusals come first (W2-31): replaced, locked, the reason, a cancellation in disguise;
      // then, once its lines are valid, below what was returned and pieces the location no longer holds.
      if (amending) {
        const problems = await amendmentRefusals(c, amending.replacesId, {
          kind: 'amend',
          reason: v.receipt.amendReason,
          linesEmpty: v.lines.length === 0,
          changes: v.check.problems.length === 0 ? (v.changes ?? []) : [],
        });
        if (problems.length > 0) throw refusalOf(problems);
      }
      if (v.check.problems.length > 0)
        throw new Refusal(400, {
          error: 'invalid',
          problems: v.check.problems,
          warnings: v.check.warnings,
          difference: v.check.difference,
        });
      const totals = receiptTotals({ lines: v.lines, billDiscount: v.receipt.billDiscount });
      // Paid from the safe below its balance in the books: asked once (D-160). An amendment never pays again.
      if (!amending && v.receipt.paidFrom === 'safe' && !parsed.data.allowSafeBelowZero) {
        const balance = await safeShortBy(c, totals.total, v.receipt.receivedOn);
        if (balance !== null) throw new Refusal(409, { error: 'safe_below_zero', balance });
      }
      const terms = (
        await c.query<{ d: number | null }>(
          'SELECT payment_terms_days AS d FROM erp.supplier_accounts WHERE party_id = $1',
          [v.receipt.supplierId],
        )
      ).rows[0]?.d;
      for (const [n, l] of v.lines.entries())
        await c.query('UPDATE erp.goods_receipt_lines SET value = $2 WHERE id = $1', [
          l.id,
          totals.lines[n]!.value,
        ]);
      const number = amending
        ? versionNumber(amending.replacesNumber, v.receipt.version)
        : await nextNumber(c, req.auth!.tenantId, 'GR');
      await c.query(
        `UPDATE erp.goods_receipts SET status = 'posted', posted_at = $2, number = $3, total = $4, due_date = $5,
           row_version = row_version + 1 WHERE id = $1`,
        [id, now(), number, totals.total, addDays(v.receipt.billDate!, terms ?? 0)],
      );
      await post(req, c, amending ? 'receipt_amendment' : 'goods_receipt', id);
      return { number };
    });
  });

  // ---- Amend and cancel a posted receipt (W2-31, D-143; owner answers 1–4) ----

  /** Amend: a draft copy of the current version, or the one already open. */
  scope.post('/purchasing/receipts/:id/amend', { preHandler: amend }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return run(req, reply, async (c) => {
      const h = await currentVersion(c, id);
      const open = await successorOf(c, id);
      if (open) return { id: open.id, rowVersion: open.rv };
      const { rows } = await c.query<{ id: string; rv: string }>(
        `INSERT INTO erp.goods_receipts (tenant_id, branch_id, supplier_party_id, supplier_bill_no, supplier_bill_date,
           business_date, location_id, paid_from_bank_account_id, bill_discount, bill_total, notes, replaces_id,
           version)
         SELECT tenant_id, branch_id, supplier_party_id, supplier_bill_no, supplier_bill_date, business_date,
           location_id, NULL, bill_discount, total, notes, id, version + 1
         FROM erp.goods_receipts WHERE id = $1 RETURNING id, row_version::text AS rv`,
        [h.id],
      );
      const copy = rows[0]!;
      await c.query(
        `INSERT INTO erp.goods_receipt_lines (tenant_id, receipt_id, line_no, item_id, qty, unit_cost, line_discount)
         SELECT tenant_id, $2, line_no, item_id, qty, unit_cost, line_discount FROM erp.goods_receipt_lines
         WHERE receipt_id = $1 ORDER BY line_no`,
        [h.id, copy.id],
      );
      return new Created({ id: copy.id, rowVersion: copy.rv });
    });
  });

  /** Cancel: a version with no lines, posted at once with a reason; the stock goes out and the bill is reversed. */
  scope.post('/purchasing/receipts/:id/cancel', { preHandler: amend }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = CancelReceiptRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    return run(req, reply, async (c) => {
      const h = await currentVersion(c, id);
      const open = await successorOf(c, id);
      if (open) throw new Refusal(409, { error: 'draft_open', id: open.id });
      const problems = await amendmentRefusals(c, id, {
        kind: 'cancel',
        reason: parsed.data.reason,
        linesEmpty: true,
        changes: receiptVersionChanges(await postedLines(c, id), []),
      });
      if (problems.length > 0) throw refusalOf(problems);
      const number = versionNumber(h.number, h.version + 1);
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO erp.goods_receipts (tenant_id, branch_id, supplier_party_id, supplier_bill_no, supplier_bill_date,
           business_date, location_id, bill_discount, bill_total, total, due_date, notes, status, posted_at, number,
           replaces_id, version, cancelled, amend_reason)
         SELECT tenant_id, branch_id, supplier_party_id, supplier_bill_no, supplier_bill_date, business_date,
           location_id, 0, 0, 0, due_date, notes, 'posted', $2, $3, id, version + 1, true, $4
         FROM erp.goods_receipts WHERE id = $1 RETURNING id`,
        [id, now(), number, parsed.data.reason.trim()],
      );
      await post(req, c, 'receipt_amendment', rows[0]!.id);
      return { number };
    });
  });

  // ---- Purchase returns (PUR-03) ----

  const returnView = async (c: Client, id: string): Promise<ReturnView | null> => {
    const h = (
      await c.query<Row>(
        `SELECT r.*, r.row_version::text AS rv, p.name AS supplier_name, g.number AS receipt_number,
           r.business_date::text AS returned_on, o.number AS replaces_number, u.full_name AS created_by,
           p.code AS supplier_code, pu.full_name AS posted_by, g.supplier_bill_no AS receipt_bill_no
         FROM erp.purchase_returns r LEFT JOIN erp.parties p ON p.id = r.supplier_party_id
         LEFT JOIN erp.goods_receipts g ON g.id = r.goods_receipt_id
         LEFT JOIN erp.purchase_returns o ON o.id = r.replaces_id
         LEFT JOIN erp.users u ON u.id = r.created_by_user_id
         LEFT JOIN erp.users pu ON pu.id = r.updated_by_user_id WHERE r.id = $1`,
        [id],
      )
    ).rows[0];
    if (!h) return null;
    const rows = (
      await c.query<Row>('SELECT * FROM erp.purchase_return_lines WHERE return_id = $1 ORDER BY line_no', [
        id,
      ])
    ).rows;
    const facts = await itemFacts(
      c,
      rows.map((r) => r['item_id'] as string | null).filter((x): x is string => x !== null),
    );
    // What a receipt line has left, without this return's own versions (W2-34): an amendment replaces them.
    const left = await returnable(
      c,
      rows.map((r) => r['receipt_line_id'] as string | null).filter((x): x is string => x !== null),
      await chainOf(c, id, 'purchase_returns'),
    );
    const lines = rows.map((r) => {
      const f = r['item_id'] ? facts.get(r['item_id'] as string) : undefined;
      const receiptLine = (r['receipt_line_id'] as string | null) ?? null;
      return {
        id: r['id'] as string,
        lineNo: Number(r['line_no']),
        itemId: (r['item_id'] as string | null) ?? null,
        code: f?.code ?? null,
        name: f?.name ?? null,
        receiptLineId: receiptLine,
        qty: thousandths(r['qty']),
        unitCost: Number(r['unit_cost']),
        allowsFraction: f?.allowsFraction ?? false,
        returnable: receiptLine === null ? null : (left.get(receiptLine) ?? 0),
        unit: f?.unit ?? null,
      };
    });
    // A draft never sends back more than its location holds (D-145): what it holds now, plus what the version an
    // amendment replaces sent back (it comes back in first). A posted return checks nothing more.
    let onHand: Record<string, number> | null = null;
    if (h['status'] === 'draft') {
      const ids = [...new Set(lines.map((l) => l.itemId).filter((x): x is string => x !== null))];
      const held = ids.length === 0 ? {} : await onHandAt(c, h['location_id'] as string, ids);
      const back =
        h['replaces_id'] === null
          ? []
          : (
              await c.query<{ item_id: string; qty: string }>(
                `SELECT item_id, (sum(qty) * 1000)::bigint::text AS qty FROM erp.purchase_return_lines
                 WHERE return_id = $1 AND item_id IS NOT NULL GROUP BY item_id`,
                [h['replaces_id']],
              )
            ).rows;
      onHand = Object.fromEntries(
        ids.map((i) => [i, (held[i] ?? 0) + Number(back.find((b) => b.item_id === i)?.qty ?? 0)]),
      );
    }
    const check = checkReturn({
      supplierId: (h['supplier_party_id'] as string | null) ?? null,
      locationId: h['location_id'] as string,
      reason: (h['reason_code'] as string | null) ?? null,
      note: (h['note'] as string | null) ?? null,
      lines: lines.map((l) => ({
        ...l,
        onHand: onHand === null || l.itemId === null ? null : onHand[l.itemId]!,
      })),
      maxAmount: await limitOf(c),
    });
    // W2-34: the version it replaces, the one that replaced it, and an amendment's changes item by item.
    const replacesId = (h['replaces_id'] as string | null) ?? null;
    const next = await successorOf(c, id, 'purchase_returns');
    let changes: ReturnView['changes'] = null;
    if (replacesId !== null && lines.every((l) => l.itemId !== null && Number.isSafeInteger(l.unitCost))) {
      const valued = (ls: { itemId: string | null; qty: number; unitCost: number }[]) =>
        ls.map((l) => ({
          itemId: l.itemId!,
          qty: l.qty,
          value: mulQty(qtyOf(l.qty), moneyOfMinor(l.unitCost)),
        }));
      const before = (
        await c.query<{ item_id: string; qty: string; unit_cost: string }>(
          `SELECT item_id, (qty * 1000)::bigint::text AS qty, unit_cost::text FROM erp.purchase_return_lines
           WHERE return_id = $1 ORDER BY line_no`,
          [replacesId],
        )
      ).rows.map((r) => ({ itemId: r.item_id, qty: Number(r.qty), unitCost: Number(r.unit_cost) }));
      const found = receiptVersionChanges(valued(before), valued(lines));
      const named = await itemFacts(
        c,
        found.map((x) => x.itemId),
      );
      changes = found.map((x: ItemChange) => ({
        ...x,
        code: named.get(x.itemId)?.code ?? null,
        name: named.get(x.itemId)?.name ?? null,
      }));
    }
    return {
      purchaseReturn: {
        id,
        number: (h['number'] as string | null) ?? null,
        status: h['status'] as 'draft' | 'posted',
        supplierId: (h['supplier_party_id'] as string | null) ?? null,
        supplierName: (h['supplier_name'] as string | null) ?? null,
        goodsReceiptId: (h['goods_receipt_id'] as string | null) ?? null,
        goodsReceiptNumber: (h['receipt_number'] as string | null) ?? null,
        locationId: h['location_id'] as string,
        returnedOn: h['returned_on'] as string,
        reason: (h['reason_code'] as string | null) ?? null,
        note: (h['note'] as string | null) ?? null,
        total: num(h['total']),
        rowVersion: h['rv'] as string,
        postedAt: h['posted_at'] ? (h['posted_at'] as Date).toISOString() : null,
        version: Number(h['version']),
        cancelled: h['cancelled'] === true,
        amendReason: (h['amend_reason'] as string | null) ?? null,
        replaces:
          replacesId === null
            ? null
            : { id: replacesId, number: (h['replaces_number'] as string | null) ?? '' },
        replacedBy:
          next?.status === 'posted'
            ? {
                id: next.id,
                number: next.number ?? '',
                cancelled: next.cancelled,
                reason: next.reason,
                by: next.by,
                at: next.at!.toISOString(),
              }
            : null,
        openAmendment: next?.status === 'draft' ? { id: next.id } : null,
        createdBy: (h['created_by'] as string | null) ?? null,
      },
      lines,
      check,
      onHand,
      changes,
      document: {
        ...(await documentFacts(c, h, id)),
        supplierBillNo: (h['receipt_bill_no'] as string | null) ?? null,
      },
    };
  };

  /**
   * A draft that amends a posted return (W2-34), or null for any other return. Refuses one without pur.return.amend
   * (owner answer 1).
   */
  const returnAmendmentDraft = async (req: FastifyRequest, c: Client, id: string) => {
    const r = (
      await c.query<{
        replaces_id: string | null;
        replaces_number: string | null;
        returned_on: string;
        location_id: string;
        goods_receipt_id: string | null;
        supplier_party_id: string | null;
      }>(
        `SELECT r.replaces_id, o.number AS replaces_number, r.business_date::text AS returned_on, r.location_id,
           r.goods_receipt_id, r.supplier_party_id
         FROM erp.purchase_returns r LEFT JOIN erp.purchase_returns o ON o.id = r.replaces_id WHERE r.id = $1`,
        [id],
      )
    ).rows[0];
    if (!r || r.replaces_id === null) return null;
    if (!allowed(req, 'pur.return.amend')) throw new Refusal(403, { error: 'forbidden' });
    return {
      replacesId: r.replaces_id,
      replacesNumber: r.replaces_number ?? '',
      returnedOn: r.returned_on,
      locationId: r.location_id,
      goodsReceiptId: r.goods_receipt_id,
      supplierId: r.supplier_party_id,
    };
  };

  /** Why the posted return `previousId` can't be amended or cancelled as asked (`returnAmendmentProblems`). */
  const returnAmendmentRefusals = async (
    c: Client,
    previousId: string,
    ask: { kind: 'amend' | 'cancel'; reason: string | null; linesEmpty: boolean },
  ): Promise<AmendmentRefusal[]> => {
    const prev = (
      await c.query<{ cancelled: boolean }>('SELECT cancelled FROM erp.purchase_returns WHERE id = $1', [
        previousId,
      ])
    ).rows[0]!;
    const next = await successorOf(c, previousId, 'purchase_returns');
    return returnAmendmentProblems({
      ...ask,
      replacedBy: next?.status === 'posted' ? next.number : null,
      cancelled: prev.cancelled,
      locked: (await lockedOn(c, 'purchase_return', previousId)) !== null,
    });
  };

  const writeReturn = async (c: Client, tenantId: string, id: string | null, b: ReturnDraft) => {
    // Over the limit (W2-17): refused before anything is written.
    const limit = await limitOf(c);
    tooLarge(
      checkReturn({
        supplierId: b.supplierId,
        locationId: b.locationId,
        reason: null,
        note: null,
        lines: b.lines.map((l) => ({ ...l, allowsFraction: true, returnable: null })),
        maxAmount: limit,
      }).problems,
      limit,
    );
    const branch = await branchOf(c, b.locationId);
    const reason = b.reason !== null && b.reason.trim() !== '' ? b.reason.trim() : null;
    const known = ['damaged', 'wrong_item', 'excess', 'poor_quality', 'price_dispute', 'other'];
    if (reason !== null && !known.includes(reason))
      throw new Refusal(400, { error: 'invalid', problems: [{ problem: 'reason_unknown', row: null }] });
    const values = [
      branch,
      b.supplierId,
      b.goodsReceiptId ?? null,
      b.locationId,
      b.returnedOn,
      reason,
      b.note,
    ];
    let returnId: string;
    let rv: string;
    if (id === null) {
      const r = (
        await c.query<{ id: string; rv: string }>(
          `INSERT INTO erp.purchase_returns (tenant_id, branch_id, supplier_party_id, goods_receipt_id, location_id,
             business_date, reason_code, note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id, row_version::text AS rv`,
          [tenantId, ...values],
        )
      ).rows[0]!;
      returnId = r.id;
      rv = r.rv;
    } else {
      rv = (
        await c.query<{ rv: string }>(
          `UPDATE erp.purchase_returns SET branch_id = $2, supplier_party_id = $3, goods_receipt_id = $4,
             location_id = $5, business_date = $6, reason_code = $7, note = $8, row_version = row_version + 1,
             amend_reason = CASE WHEN replaces_id IS NULL THEN NULL ELSE $9 END
           WHERE id = $1 RETURNING row_version::text AS rv`,
          [id, ...values, b.amendReason ?? null],
        )
      ).rows[0]!.rv;
      returnId = id;
      await c.query('DELETE FROM erp.purchase_return_lines WHERE return_id = $1', [id]);
    }
    for (const [n, l] of b.lines.entries()) {
      if (!Number.isSafeInteger(l.unitCost) || l.unitCost < 0)
        throw new Refusal(400, { error: 'invalid', problems: [{ problem: 'cost_invalid', row: n }] });
      await c.query(
        `INSERT INTO erp.purchase_return_lines (tenant_id, return_id, line_no, item_id, receipt_line_id, qty, unit_cost)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenantId, returnId, n + 1, l.itemId, l.receiptLineId ?? null, units(l.qty), l.unitCost],
      );
    }
    return { id: returnId, rowVersion: rv };
  };

  scope.get('/purchasing/returns', { preHandler: read }, async (req, reply) => {
    const qs = req.query as Record<string, string | undefined>;
    return run(req, reply, async (c) => {
      const { view, list } = await returnList(c, qs, now());
      if (qs['format'] === 'csv') {
        const file = listCsv('returns', view, list);
        return sendCsv(reply, file.name, file.body);
      }
      const out: PurchaseReturnListView = { ...view, returns: list };
      return out;
    });
  });

  scope.get('/purchasing/returns/:id', { preHandler: read }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return run(req, reply, async (c) => {
      const v = await returnView(c, id);
      if (!v) throw new Refusal(404, { error: 'not_found' });
      return v;
    });
  });

  scope.post('/purchasing/returns', { preHandler: receive }, async (req, reply) => {
    const parsed = ReturnDraft.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    // Nothing typed on any line is nothing to keep (owner's review of W1-19).
    if (isEmptyDraft(parsed.data.lines)) return reply.code(400).send({ error: 'empty_draft' });
    return run(
      req,
      reply,
      async (c) => new Created(await writeReturn(c, req.auth!.tenantId, null, parsed.data)),
    );
  });

  scope.put('/purchasing/returns/:id', { preHandler: receive }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = SaveReturnRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    return run(req, reply, async (c) => {
      await checkVersion(c, 'purchase_returns', id, parsed.data.rowVersion);
      const b = parsed.data;
      // A draft amendment (W2-34): only with pur.return.amend; the date, location and receipt stay the return's, and
      // so does the supplier of a return from a receipt.
      const amending = await returnAmendmentDraft(req, c, id);
      if (
        amending &&
        (b.returnedOn !== amending.returnedOn ||
          b.locationId !== amending.locationId ||
          (b.goodsReceiptId ?? null) !== amending.goodsReceiptId ||
          (amending.goodsReceiptId !== null && b.supplierId !== amending.supplierId))
      )
        throw new Refusal(400, { error: 'amend_keeps_date_and_location' });
      // Nothing typed on any line is nothing to keep (owner's review of W1-19); posted or stale is said first. An
      // amendment's lines may all go: that is a cancellation, said at Post.
      if (!amending && isEmptyDraft(b.lines)) throw new Refusal(400, { error: 'empty_draft' });
      const { rowVersion } = await writeReturn(c, req.auth!.tenantId, id, b);
      return { rowVersion };
    });
  });

  scope.delete('/purchasing/returns/:id', { preHandler: receive }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return run(req, reply, async (c) => {
      const r = (
        await c.query<{ status: string }>('SELECT status FROM erp.purchase_returns WHERE id = $1', [id])
      ).rows[0];
      if (!r) throw new Refusal(404, { error: 'not_found' });
      if (r.status === 'posted') throw new Refusal(409, { error: 'posted' });
      await returnAmendmentDraft(req, c, id);
      await c.query('DELETE FROM erp.purchase_return_lines WHERE return_id = $1', [id]);
      await c.query('DELETE FROM erp.purchase_returns WHERE id = $1', [id]);
      return { deleted: true };
    });
  });

  scope.post('/purchasing/returns/:id/post', { preHandler: receive }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = PostRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    return run(req, reply, async (c) => {
      await checkVersion(c, 'purchase_returns', id, parsed.data.rowVersion);
      // Returns of the same receipt line post one at a time, so two can't both take what is left.
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`purchase_return:${req.auth!.tenantId}`]);
      const amending = await returnAmendmentDraft(req, c, id);
      const v = (await returnView(c, id))!;
      // An amendment's own refusals come first (W2-34): replaced, locked, the reason, a cancellation in disguise.
      if (amending) {
        const problems = await returnAmendmentRefusals(c, amending.replacesId, {
          kind: 'amend',
          reason: v.purchaseReturn.amendReason,
          linesEmpty: v.lines.length === 0,
        });
        if (problems.length > 0) throw refusalOf(problems);
      }
      if (v.check.problems.length > 0)
        throw new Refusal(400, { error: 'invalid', problems: v.check.problems });
      const number = amending
        ? versionNumber(amending.replacesNumber, v.purchaseReturn.version)
        : await nextNumber(c, req.auth!.tenantId, 'PR');
      await c.query(
        `UPDATE erp.purchase_returns SET status = 'posted', posted_at = $2, number = $3, total = $4,
           row_version = row_version + 1 WHERE id = $1`,
        [id, now(), number, v.check.total],
      );
      await post(req, c, amending ? 'return_amendment' : 'purchase_return', id);
      return { number };
    });
  });

  // ---- Amend and cancel a posted return (W2-34, D-144; owner answers 1–4) ----

  /**
   * Amend: a draft copy of the current version, or the one already open. A return from a receipt amended since links
   * to the receipt's current version: each line to that version's first line of the same item (W2-31's limits).
   */
  scope.post('/purchasing/returns/:id/amend', { preHandler: amendReturn }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return run(req, reply, async (c) => {
      const h = await currentVersion(c, id, 'purchase_returns');
      const open = await successorOf(c, id, 'purchase_returns');
      if (open) return { id: open.id, rowVersion: open.rv };
      const from = (
        await c.query<{ goods_receipt_id: string | null }>(
          'SELECT goods_receipt_id FROM erp.purchase_returns WHERE id = $1',
          [h.id],
        )
      ).rows[0]!.goods_receipt_id;
      let receipt = from;
      if (from !== null) {
        const versions = await chainOf(c, from);
        receipt =
          (
            await c.query<{ id: string }>(
              `SELECT g.id FROM erp.goods_receipts g WHERE g.id = ANY($1::uuid[]) AND g.status = 'posted'
                 AND NOT EXISTS (SELECT 1 FROM erp.goods_receipts n WHERE n.replaces_id = g.id AND n.status = 'posted')`,
              [versions],
            )
          ).rows[0]?.id ?? from;
      }
      const { rows } = await c.query<{ id: string; rv: string }>(
        `INSERT INTO erp.purchase_returns (tenant_id, branch_id, supplier_party_id, goods_receipt_id, location_id,
           business_date, reason_code, note, replaces_id, version)
         SELECT tenant_id, branch_id, supplier_party_id, $2, location_id, business_date, reason_code, note, id,
           version + 1
         FROM erp.purchase_returns WHERE id = $1 RETURNING id, row_version::text AS rv`,
        [h.id, receipt],
      );
      const copy = rows[0]!;
      await c.query(
        `INSERT INTO erp.purchase_return_lines (tenant_id, return_id, line_no, item_id, receipt_line_id, qty, unit_cost)
         SELECT x.tenant_id, $2, x.line_no, x.item_id,
           CASE WHEN $3::uuid IS NULL OR l.receipt_id = $3 THEN x.receipt_line_id
             ELSE (SELECT k.id FROM erp.goods_receipt_lines k WHERE k.receipt_id = $3 AND k.item_id = x.item_id
                   ORDER BY k.line_no LIMIT 1) END,
           x.qty, x.unit_cost
         FROM erp.purchase_return_lines x LEFT JOIN erp.goods_receipt_lines l ON l.id = x.receipt_line_id
         WHERE x.return_id = $1 ORDER BY x.line_no`,
        [h.id, copy.id, receipt],
      );
      return new Created({ id: copy.id, rowVersion: copy.rv });
    });
  });

  /** Cancel: a version with no lines, posted at once with a reason; the pieces come back and the debit note is reversed. */
  scope.post('/purchasing/returns/:id/cancel', { preHandler: amendReturn }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = CancelReturnRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    return run(req, reply, async (c) => {
      const h = await currentVersion(c, id, 'purchase_returns');
      const open = await successorOf(c, id, 'purchase_returns');
      if (open) throw new Refusal(409, { error: 'draft_open', id: open.id });
      const problems = await returnAmendmentRefusals(c, id, {
        kind: 'cancel',
        reason: parsed.data.reason,
        linesEmpty: true,
      });
      if (problems.length > 0) throw refusalOf(problems);
      const number = versionNumber(h.number, h.version + 1);
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO erp.purchase_returns (tenant_id, branch_id, supplier_party_id, goods_receipt_id, location_id,
           business_date, reason_code, note, total, status, posted_at, number, replaces_id, version, cancelled,
           amend_reason)
         SELECT tenant_id, branch_id, supplier_party_id, goods_receipt_id, location_id, business_date, reason_code,
           note, 0, 'posted', $2, $3, id, version + 1, true, $4
         FROM erp.purchase_returns WHERE id = $1 RETURNING id`,
        [id, now(), number, parsed.data.reason.trim()],
      );
      await post(req, c, 'return_amendment', rows[0]!.id);
      return { number };
    });
  });

  // ---- Supplier payments by bank or from the safe (PUR-09, D-160); the drawer's are the desk's (W1-11) ----

  scope.post('/purchasing/payments', { preHandler: payByBank }, async (req, reply) => {
    const parsed = SupplierPaymentRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      const supplier = await c.query('SELECT 1 FROM erp.supplier_accounts WHERE party_id = $1', [
        b.supplierId,
      ]);
      if (!supplier.rowCount) throw new Refusal(400, { error: 'invalid_request' });
      const branch = (
        await c.query<{ id: string }>(
          "SELECT branch_id AS id FROM erp.locations WHERE code = 'SHOP' AND deleted_at IS NULL ORDER BY code LIMIT 1",
        )
      ).rows[0]?.id;
      if (!branch) throw new Refusal(400, { error: 'invalid_request' });
      if (b.paidFrom === 'safe' && !b.allowSafeBelowZero) {
        const balance = await safeShortBy(c, b.amount, b.paidOn);
        if (balance !== null) throw new Refusal(409, { error: 'safe_below_zero', balance });
      }
      const number = await nextNumber(c, req.auth!.tenantId, 'SP');
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO erp.supplier_payments (tenant_id, number, branch_id, supplier_party_id, bank_account_id, amount,
           business_date, reference) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          req.auth!.tenantId,
          number,
          branch,
          b.supplierId,
          b.paidFrom === 'safe' ? null : b.paidFrom,
          b.amount,
          b.paidOn,
          b.reference,
        ],
      );
      await post(req, c, 'supplier_payment', rows[0]!.id);
      return new Created({ id: rows[0]!.id, number });
    });
  });
}
