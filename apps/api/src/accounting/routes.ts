import {
  CreateAccountRequest,
  CreateBankAccountRequest,
  CreateExpenseCategoryRequest,
  CustomerReceiptRequest,
  ExpenseRequest,
  FundTransferRequest,
  LockRequest,
  PostVoucherRequest,
  ReverseRequest,
  SaveVoucherRequest,
  UpdateAccountRequest,
  UpdateBankAccountRequest,
  UpdateExpenseCategoryRequest,
  UpdatePaymentMethodBanksRequest,
  UpdatePaymentMethodRequest,
  VoucherDraft,
  type AccountBalanceRow,
  type AccountingDocumentType,
  type AccountingDocumentView,
  type AccountingLookups,
  type AccountRow,
  type BankAccountRow,
  type LedgerView,
  type LockChecklist,
  type MoneyDocumentKind,
  type MoneyListView,
  type PartyHit,
  type PaymentMethodRow,
  type PeriodsView,
  type VoucherView,
} from '@erp/contracts';
import { withTenant } from '@erp/db';
import {
  can,
  checkDocumentDate,
  checkJournalVoucher,
  checkLockMove,
  checkMoneyDocument,
  fiscalYearOf,
  monthEnd,
  PERIOD_PRESETS,
  periodOf,
  validateChartOfAccounts,
  type MoneyDocumentInput,
  type PeriodPreset,
  type Permission,
  type SystemRole,
  type VoucherAccount,
  isEmptyDraft,
} from '@erp/domain';
import { postDocument } from '@erp/posting';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type pg from 'pg';

import { requireAnyPermission, requirePermission } from '../auth/routes';
import { lockedOn, shopDay } from '../lock';
import { BadRequest } from '../reports/financial';
import { csv, moneyOf, sendCsv, type Cell } from '../reports/routes';
import { documentOf, isMoneyKind, moneyCsv, moneyList } from './money-lists';
import { safeShortBy } from './safe';

// Back-office accounting (W1-19 plan; ACC-04, ACC-05, ACC-06, part of ACC-07; owner answers 1–6; D-108).
// - Customer receipts by bank or into the safe (acc.receipt.create, D-160), expenses (acc.expense.create) and
//   transfers between banks, wallets, card settlement and the safe (acc.payment.create) are checked, numbered and
//   posted in one transaction. Paying out of the safe below its balance in the books is asked once (D-160).
// - Journal vouchers (acc.journal.post) are drafts until posted; Reverse writes a posted voucher that swaps a posted
//   document's journal (rule 3), once.
// - The lock date moves forward by acc.period.close and back only by acc.period.reopen (the owner) with a reason.
// - Account balances and ledgers need reports.financial; new accounts and categories acc.chart.edit.
// - Banks, wallets and card clearing are added, renamed and stopped with acc.chart.edit, each with its own ledger
//   account (W2-23 part A, D-131); the page also reads with reports.financial.
// Nothing back-office posts on or before the lock date (D-108).

interface Deps {
  pool: pg.Pool;
  now: () => Date;
  requireAuth: preHandlerAsyncHookHandler;
}

class Created {
  constructor(readonly body: unknown) {}
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body['error']));
  }
}

type Client = pg.PoolClient;
/** A receipt, expense or transfer as typed, before the shop's day and the same-day documents are added. */
type MoneyDraft = MoneyDocumentInput extends infer T
  ? T extends unknown
    ? Omit<T, 'today' | 'lockDate' | 'sameDay'>
    : never
  : never;
type Row = Record<string, unknown>;

const TABLES: Record<AccountingDocumentType, string> = {
  customer_receipt: 'customer_receipts',
  expense: 'expenses',
  fund_transfer: 'fund_transfers',
  supplier_payment: 'supplier_payments',
  journal_voucher: 'journal_vouchers',
};

type Posted = 'customer_receipt' | 'expense' | 'fund_transfer' | 'journal_voucher';

/** The next number of a family, in the transaction that posts the document. */
async function nextNumber(c: Client, tenantId: string, family: 'CR' | 'EX' | 'FT' | 'JV'): Promise<string> {
  const { rows } = await c.query<{ last_no: string }>(
    `INSERT INTO erp.document_counters (tenant_id, family, last_no) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, family) DO UPDATE SET last_no = erp.document_counters.last_no + 1
     RETURNING last_no::text`,
    [tenantId, family],
  );
  return `${family}${rows[0]!.last_no.padStart(6, '0')}`;
}

/** The shop's branch: back-office money belongs to the branch of its Shop (one branch in the MVP). */
async function shopBranch(c: Client): Promise<string> {
  const r = await c.query<{ id: string }>(
    "SELECT branch_id AS id FROM erp.locations WHERE code = 'SHOP' AND deleted_at IS NULL ORDER BY code LIMIT 1",
  );
  if (!r.rows[0]) throw new Refusal(400, { error: 'invalid_request' });
  return r.rows[0].id;
}

/** A query-string value as text ('' when absent or repeated). */
const param = (req: FastifyRequest, key: string) => {
  const v = (req.query as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : '';
};

const safeOf = (end: string) => (end === 'safe' ? null : end);

/** A document's journal as it was posted, with account and party names. */
async function journalOf(c: Client, type: MoneyDocumentKind, id: string) {
  const { rows } = await c.query<Row>(
    `SELECT j.number AS journal, x.entry_date::text AS entry_date, l.account_id, a.code, a.name, p.name AS party,
       l.debit::text AS debit, l.credit::text AS credit
     FROM erp.postings x JOIN erp.journal_entries j ON j.posting_seq = x.seq
     JOIN erp.journal_lines l ON l.entry_id = j.id JOIN erp.accounts a ON a.id = l.account_id
     LEFT JOIN erp.parties p ON p.id = l.party_id
     WHERE x.source_type = $1 AND x.source_id = $2 ORDER BY l.line_no`,
    [type, id],
  );
  return {
    number: (rows[0]?.['journal'] as string | undefined) ?? null,
    entryDate: (rows[0]?.['entry_date'] as string | undefined) ?? null,
    lines: rows.map((r) => ({
      accountId: r['account_id'] as string,
      accountCode: r['code'] as string,
      accountName: r['name'] as string,
      partyName: (r['party'] as string | null) ?? null,
      debit: Number(r['debit']),
      credit: Number(r['credit']),
    })),
  };
}

/** What a voucher's check needs to know about the accounts and parties its lines name. */
async function voucherFacts(c: Client, lines: { accountId: string | null; partyId: string | null }[]) {
  const accountIds = [...new Set(lines.map((l) => l.accountId).filter((v): v is string => v !== null))];
  const partyIds = [...new Set(lines.map((l) => l.partyId).filter((v): v is string => v !== null))];
  const accounts: Record<string, VoucherAccount> = {};
  for (const r of (
    await c.query<{ id: string; is_postable: boolean; active: boolean; system_role: SystemRole | null }>(
      `SELECT id, is_postable, is_active AND deleted_at IS NULL AS active, system_role FROM erp.accounts
       WHERE id = ANY($1::uuid[])`,
      [accountIds],
    )
  ).rows)
    accounts[r.id] = { postable: r.is_postable, active: r.active, role: r.system_role };
  const parties: Record<string, { customer: boolean; supplier: boolean }> = {};
  for (const r of (
    await c.query<{ id: string; customer: boolean; supplier: boolean }>(
      `SELECT p.id,
         EXISTS (SELECT 1 FROM erp.customer_accounts ca WHERE ca.party_id = p.id AND ca.deleted_at IS NULL) AS customer,
         EXISTS (SELECT 1 FROM erp.supplier_accounts sa WHERE sa.party_id = p.id AND sa.deleted_at IS NULL) AS supplier
       FROM erp.parties p WHERE p.id = ANY($1::uuid[]) AND p.deleted_at IS NULL`,
      [partyIds],
    )
  ).rows)
    parties[r.id] = { customer: r.customer, supplier: r.supplier };
  return { accounts, parties };
}

async function voucherView(c: Client, id: string, now: Date): Promise<VoucherView | null> {
  const h = (
    await c.query<Row>(
      `SELECT v.*, v.business_date::text AS day, v.row_version::text AS rv, u.full_name AS by
       FROM erp.journal_vouchers v LEFT JOIN erp.users u ON u.id = v.updated_by_user_id
       WHERE v.id = $1 AND v.reverses_id IS NULL`,
      [id],
    )
  ).rows[0];
  if (!h) return null;
  const lines = (
    await c.query<Row>(
      `SELECT l.account_id, l.party_id, p.name AS party, l.debit::text AS debit, l.credit::text AS credit, l.memo
       FROM erp.journal_voucher_lines l LEFT JOIN erp.parties p ON p.id = l.party_id
       WHERE l.voucher_id = $1 ORDER BY l.line_no`,
      [id],
    )
  ).rows.map((r) => ({
    accountId: (r['account_id'] as string | null) ?? null,
    partyId: (r['party_id'] as string | null) ?? null,
    partyName: (r['party'] as string | null) ?? null,
    debit: Number(r['debit']),
    credit: Number(r['credit']),
    memo: (r['memo'] as string | null) ?? null,
  }));
  const { today, lockDate } = await shopDay(c, now);
  const facts = await voucherFacts(c, lines);
  const posted = h['status'] === 'posted';
  const check = checkJournalVoucher({
    date: h['day'] as string,
    today,
    // A posted voucher was checked when it posted; only its totals matter now.
    lockDate: posted ? null : lockDate,
    narration: (h['narration'] as string | null) ?? null,
    lines,
    ...facts,
  });
  return {
    id,
    number: (h['number'] as string | null) ?? null,
    status: h['status'] as 'draft' | 'posted',
    date: h['day'] as string,
    narration: (h['narration'] as string | null) ?? null,
    rowVersion: h['rv'] as string,
    lines,
    check: posted ? { problems: [], debit: check.debit, credit: check.credit } : check,
    updatedBy: (h['by'] as string | null) ?? null,
    updatedAt: (h['updated_at'] as Date).toISOString(),
  };
}

/** Debits − credits per account up to a date (null = everything). */
async function balances(c: Client, at: string | null): Promise<Map<string, number>> {
  const { rows } = await c.query<{ account_id: string; balance: string }>(
    `SELECT l.account_id, sum(l.debit - l.credit)::text AS balance FROM erp.journal_lines l
     JOIN erp.journal_entries e ON e.id = l.entry_id
     WHERE $1::date IS NULL OR e.entry_date <= $1 GROUP BY l.account_id`,
    [at],
  );
  return new Map(rows.map((r) => [r.account_id, Number(r.balance)]));
}

async function accountRows(c: Client): Promise<(AccountRow & { inUse: boolean })[]> {
  const { rows } = await c.query<Row>(
    `SELECT a.id, a.code, a.name, a.type, a.parent_id, a.is_postable, a.is_active, a.system_role,
       (a.system_role IS NOT NULL
        OR EXISTS (SELECT 1 FROM erp.bank_accounts b WHERE b.gl_account_id = a.id AND b.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM erp.expense_categories k WHERE k.gl_account_id = a.id AND k.deleted_at IS NULL
                   AND k.is_active)
        OR EXISTS (SELECT 1 FROM erp.accounts ch WHERE ch.parent_id = a.id AND ch.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM erp.journal_lines l WHERE l.account_id = a.id)) AS in_use
     FROM erp.accounts a WHERE a.deleted_at IS NULL ORDER BY a.code`,
  );
  return rows.map((r) => ({
    id: r['id'] as string,
    code: r['code'] as string,
    name: r['name'] as string,
    type: r['type'] as AccountRow['type'],
    parentId: (r['parent_id'] as string | null) ?? null,
    postable: r['is_postable'] as boolean,
    active: r['is_active'] as boolean,
    role: (r['system_role'] as string | null) ?? null,
    inUse: r['in_use'] as boolean,
  }));
}

/** An account row without its in-use flag. */
function plainAccount(a: AccountRow & { inUse: boolean }): AccountRow {
  return {
    id: a.id,
    code: a.code,
    name: a.name,
    type: a.type,
    parentId: a.parentId,
    postable: a.postable,
    active: a.active,
    role: a.role,
  };
}

/** "Cash and bank": every bank, wallet and card clearing has its ledger account under it (posting rules §2). */
const CASH_AND_BANK = '1100';

/**
 * A new bank's ledger account code: one after the last account under Cash and bank, else the first free code in
 * 1101–1199; null when the range is full. Codes are unique across the chart, so a code taken elsewhere is skipped.
 */
async function nextBankAccountCode(c: Client, parentId: string): Promise<string | null> {
  const taken = new Set(
    (await c.query<{ code: string }>('SELECT code FROM erp.accounts')).rows.map((r) => r.code),
  );
  const under = (
    await c.query<{ code: string }>(
      "SELECT code FROM erp.accounts WHERE parent_id = $1 AND code ~ '^11[0-9]{2}$'",
      [parentId],
    )
  ).rows.map((r) => Number(r.code));
  const start = Math.max(Number(CASH_AND_BANK), ...under) + 1;
  for (let n = start; n <= 1199; n++) if (!taken.has(String(n))) return String(n);
  for (let n = Number(CASH_AND_BANK) + 1; n < start; n++) if (!taken.has(String(n))) return String(n);
  return null;
}

/** A bank's code from its name ("Meezan · One" → meezan_one), made unique with _2, _3… */
async function freeBankCode(c: Client, name: string): Promise<string> {
  const base =
    name
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 30) || 'bank';
  const taken = new Set(
    (await c.query<{ code: string }>('SELECT code FROM erp.bank_accounts')).rows.map((r) => r.code),
  );
  let code = base;
  for (let n = 2; taken.has(code); n++) code = `${base}_${n}`;
  return code;
}

/** No two banks share a name (ignoring case and outer spaces): the cashier tells them apart by it. */
async function bankNameFree(c: Client, name: string, except: string | null): Promise<void> {
  const r = await c.query(
    `SELECT 1 FROM erp.bank_accounts WHERE deleted_at IS NULL AND lower(btrim(name)) = lower(btrim($1))
       AND ($2::uuid IS NULL OR id <> $2)`,
    [name, except],
  );
  if (r.rowCount) throw new Refusal(409, { error: 'name_taken' });
}

export function registerAccounting(scope: FastifyInstance, { pool, now, requireAuth }: Deps) {
  const read = requireAnyPermission(requireAuth, [
    'acc.receipt.create',
    'acc.payment.create',
    'acc.expense.create',
    'acc.journal.post',
    'acc.period.close',
    'reports.financial',
  ]);
  const receipt = requirePermission(requireAuth, 'acc.receipt.create');
  const expense = requirePermission(requireAuth, 'acc.expense.create');
  const transfer = requirePermission(requireAuth, 'acc.payment.create');
  const journal = requirePermission(requireAuth, 'acc.journal.post');
  const lock = requireAnyPermission(requireAuth, ['acc.period.close', 'acc.period.reopen']);
  const financial = requirePermission(requireAuth, 'reports.financial');
  const chart = requirePermission(requireAuth, 'acc.chart.edit');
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
      const e = err as { code?: string; constraint?: string };
      if (e.code === '23505' && e.constraint === 'journal_vouchers_reverses_uq')
        return reply.code(409).send({ error: 'already_reversed' });
      if (e.code === '23505' && e.constraint === 'accounts_tenant_id_code_key')
        return reply.code(409).send({ error: 'code_taken' });
      if (e.code === '23505' && e.constraint === 'expense_categories_tenant_id_code_key')
        return reply.code(409).send({ error: 'code_taken' });
      if (e.code === '23503' || e.code === '22P02' || e.code === '23514')
        return reply.code(400).send({ error: 'invalid_request' });
      throw err;
    }
  };

  /** Posts in this transaction; a document dated in a locked month, or a posting that fails, refuses it all. */
  const post = async (req: FastifyRequest, c: Client, type: Posted, id: string) => {
    const locked = await lockedOn(c, type, id);
    if (locked !== null) throw new Refusal(409, { error: 'date_locked', lockDate: locked });
    const outcome = await postDocument(c, { tenantId: req.auth!.tenantId, type, id, now: now() });
    if (outcome.status === 'failed') throw new Refusal(400, { error: 'posting_failed', code: outcome.code });
  };

  /** Checks a receipt, expense or transfer as the screen does; a duplicate needs `allowDuplicate`. */
  const checkMoney = async (c: Client, doc: MoneyDraft, allowDuplicate: boolean) => {
    const { today, lockDate } = await shopDay(c, now());
    const sameDaySql = {
      receipt:
        'SELECT customer_party_id::text AS key, amount FROM erp.customer_receipts WHERE business_date = $1',
      expense: 'SELECT expense_category_id::text AS key, amount FROM erp.expenses WHERE business_date = $1',
      transfer: `SELECT coalesce(from_bank_account_id::text, 'safe') || '>' || coalesce(to_bank_account_id::text, 'safe')
                   AS key, amount FROM erp.fund_transfers WHERE business_date = $1`,
    }[doc.kind];
    const sameDay = doc.date
      ? (await c.query<{ key: string; amount: string }>(sameDaySql, [doc.date])).rows.map((r) => ({
          key: r.key,
          amount: Number(r.amount),
        }))
      : [];
    const result = checkMoneyDocument({ ...doc, today, lockDate, sameDay });
    if (result.problems.length > 0) throw new Refusal(400, { error: 'invalid', problems: result.problems });
    if (result.warnings.length > 0 && !allowDuplicate)
      throw new Refusal(409, { error: 'possible_duplicate', warnings: result.warnings });
  };

  /** Out of the safe below its balance in the books: asked once, saved with `allowSafeBelowZero` (D-160). */
  const checkSafe = async (c: Client, from: string, amount: number, date: string, allow: boolean) => {
    if (from !== 'safe' || allow) return;
    const balance = await safeShortBy(c, amount, date);
    if (balance !== null) throw new Refusal(409, { error: 'safe_below_zero', balance });
  };

  /** A bank account that is still in use, or 400. */
  const activeBank = async (c: Client, id: string | null) => {
    if (id === null) return;
    const r = await c.query(
      'SELECT 1 FROM erp.bank_accounts WHERE id = $1 AND is_active AND deleted_at IS NULL',
      [id],
    );
    if (!r.rowCount) throw new Refusal(400, { error: 'invalid_request' });
  };
  const activeCategory = async (c: Client, id: string | null) => {
    if (id === null) return;
    const r = await c.query(
      'SELECT 1 FROM erp.expense_categories WHERE id = $1 AND is_active AND deleted_at IS NULL',
      [id],
    );
    if (!r.rowCount) throw new Refusal(400, { error: 'invalid_request' });
  };

  scope.get('/accounting/lookups', { preHandler: read }, async (req, reply) =>
    run(req, reply, async (c) => {
      const t = (
        await c.query<{ live: boolean; start: number }>(
          'SELECT go_live_at IS NOT NULL AS live, fiscal_year_start_month AS start FROM erp.tenants',
        )
      ).rows[0]!;
      const { today, lockDate } = await shopDay(c, now());
      const out: AccountingLookups = {
        live: t.live,
        today,
        lockDate,
        fiscalYearStartMonth: t.start,
        money: await moneyOf(c),
        banks: (
          await c.query<AccountingLookups['banks'][number]>(
            `SELECT id, code, name, kind, gl_account_id AS "accountId" FROM erp.bank_accounts
             WHERE is_active AND deleted_at IS NULL ORDER BY name`,
          )
        ).rows,
        categories: (
          await c.query<AccountingLookups['categories'][number]>(
            `SELECT id, code, name, gl_account_id AS "accountId", is_active AS active FROM erp.expense_categories
             WHERE deleted_at IS NULL ORDER BY lower(name)`,
          )
        ).rows,
        accounts: (await accountRows(c)).map(plainAccount),
        can: {
          receipt: allowed(req, 'acc.receipt.create'),
          expense: allowed(req, 'acc.expense.create'),
          transfer: allowed(req, 'acc.payment.create'),
          journal: allowed(req, 'acc.journal.post'),
          close: allowed(req, 'acc.period.close'),
          reopen: allowed(req, 'acc.period.reopen'),
          chart: allowed(req, 'acc.chart.edit'),
          financial: allowed(req, 'reports.financial'),
        },
      };
      return out;
    }),
  );

  // Customers and suppliers for a receipt or a voucher line: code, name or phone.
  scope.get('/accounting/parties', { preHandler: read }, async (req, reply) => {
    const q = (param(req, 'q') || '').trim();
    const role = param(req, 'role') || 'any';
    if (q.length === 0) return [];
    return run(req, reply, async (c) => {
      const like = `%${q.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
      const { rows } = await c.query<Row>(
        `SELECT * FROM (
           SELECT p.id, p.code, p.name,
             EXISTS (SELECT 1 FROM erp.customer_accounts ca WHERE ca.party_id = p.id AND ca.deleted_at IS NULL) AS customer,
             EXISTS (SELECT 1 FROM erp.supplier_accounts sa WHERE sa.party_id = p.id AND sa.deleted_at IS NULL) AS supplier,
             coalesce((SELECT balance FROM erp.party_balances b WHERE b.party_id = p.id AND b.role = 'customer'), 0)::text AS cb,
             coalesce((SELECT balance FROM erp.party_balances b WHERE b.party_id = p.id AND b.role = 'supplier'), 0)::text AS sb
           FROM erp.parties p
           WHERE p.deleted_at IS NULL AND p.status = 'active'
             AND (p.code ILIKE $1 OR p.name ILIKE $1 OR EXISTS (SELECT 1 FROM unnest(p.phones) ph WHERE ph LIKE $1))
         ) x
         WHERE ($2 = 'customer' AND customer) OR ($2 = 'supplier' AND supplier) OR ($2 = 'any' AND (customer OR supplier))
         ORDER BY lower(name) LIMIT 20`,
        [like, role],
      );
      return rows.map((r): PartyHit => ({
        id: r['id'] as string,
        code: r['code'] as string,
        name: r['name'] as string,
        customer: r['customer'] as boolean,
        supplier: r['supplier'] as boolean,
        customerBalance: Number(r['cb']),
        supplierBalance: Number(r['sb']),
      }));
    });
  });

  // ---- The money list and a document ----

  // The money lists (W2-21, D-129): one kind per list, with the cash desk's records of that kind; CSV on request.
  scope.get('/accounting/documents', { preHandler: read }, async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    return run(req, reply, async (c) => {
      try {
        const { period, all, view } = await moneyList(c, q, now());
        if (q['format'] === 'csv')
          return sendCsv(
            reply,
            `${q['type']}-${period.from}-${period.to}.csv`,
            csv(moneyCsv.header, all.map(moneyCsv.row)),
          );
        const out: MoneyListView = { money: await moneyOf(c), ...view };
        return out;
      } catch (err) {
        if (err instanceof BadRequest) throw new Refusal(400, { error: err.error });
        throw err;
      }
    });
  });

  // A document, back office's or desk's: its header, its journal as posted and, for a desk record, where and who.
  scope.get('/accounting/documents/:type/:id', { preHandler: read }, async (req, reply) => {
    const { type, id } = req.params as { type: string; id: string };
    if (!isMoneyKind(type)) return reply.code(404).send({ error: 'not_found' });
    return run(req, reply, async (c) => {
      const d = await documentOf(c, type, id);
      if (!d) throw new Refusal(404, { error: 'not_found' });
      const view: AccountingDocumentView = {
        ...d.head,
        note: d.note,
        from: d.from,
        to: d.to,
        createdBy: d.createdBy,
        createdAt: d.createdAt,
        journal: await journalOf(c, type, id),
        // A desk record is final and corrected at the desk; reversal is the back office's own (D-108).
        canReverse:
          d.source === 'office' &&
          allowed(req, 'acc.journal.post') &&
          d.head.status === 'posted' &&
          d.head.reversedBy === null &&
          d.head.reverses === null,
        source: d.source,
        desk: d.desk,
        exception: d.exception,
      };
      return view;
    });
  });

  // ---- Receipts, expenses, transfers: posted when saved ----

  scope.post('/accounting/receipts', { preHandler: receipt }, async (req, reply) => {
    const parsed = CustomerReceiptRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      const customer = await c.query(
        'SELECT 1 FROM erp.customer_accounts WHERE party_id = $1 AND deleted_at IS NULL',
        [b.customerId],
      );
      if (!customer.rowCount) throw new Refusal(400, { error: 'invalid_request' });
      await activeBank(c, safeOf(b.receivedInto));
      await checkMoney(
        c,
        {
          kind: 'receipt',
          date: b.receivedOn,
          amount: b.amount,
          customerId: b.customerId,
          bankAccountId: b.receivedInto,
        },
        b.allowDuplicate,
      );
      const number = await nextNumber(c, req.auth!.tenantId, 'CR');
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO erp.customer_receipts (tenant_id, number, branch_id, customer_party_id, bank_account_id, amount,
           business_date, reference, note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          req.auth!.tenantId,
          number,
          await shopBranch(c),
          b.customerId,
          safeOf(b.receivedInto),
          b.amount,
          b.receivedOn,
          b.reference,
          b.note,
        ],
      );
      await post(req, c, 'customer_receipt', rows[0]!.id);
      return new Created({ id: rows[0]!.id, number });
    });
  });

  scope.post('/accounting/expenses', { preHandler: expense }, async (req, reply) => {
    const parsed = ExpenseRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      await activeCategory(c, b.categoryId);
      await activeBank(c, safeOf(b.paidFrom));
      await checkMoney(
        c,
        { kind: 'expense', date: b.paidOn, amount: b.amount, categoryId: b.categoryId, paidFrom: b.paidFrom },
        b.allowDuplicate,
      );
      await checkSafe(c, b.paidFrom, b.amount, b.paidOn, b.allowSafeBelowZero);
      const number = await nextNumber(c, req.auth!.tenantId, 'EX');
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO erp.expenses (tenant_id, number, branch_id, expense_category_id, paid_from_bank_account_id,
           amount, business_date, reference, note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          req.auth!.tenantId,
          number,
          await shopBranch(c),
          b.categoryId,
          safeOf(b.paidFrom),
          b.amount,
          b.paidOn,
          b.reference,
          b.note,
        ],
      );
      await post(req, c, 'expense', rows[0]!.id);
      return new Created({ id: rows[0]!.id, number });
    });
  });

  scope.post('/accounting/transfers', { preHandler: transfer }, async (req, reply) => {
    const parsed = FundTransferRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      await activeBank(c, safeOf(b.from));
      await activeBank(c, safeOf(b.to));
      await activeCategory(c, b.charges > 0 ? b.chargesCategoryId : null);
      await checkMoney(
        c,
        {
          kind: 'transfer',
          date: b.movedOn,
          amount: b.amount,
          from: b.from,
          to: b.to,
          charges: b.charges,
          chargesCategoryId: b.chargesCategoryId,
        },
        b.allowDuplicate,
      );
      await checkSafe(c, b.from, b.amount, b.movedOn, b.allowSafeBelowZero);
      const number = await nextNumber(c, req.auth!.tenantId, 'FT');
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO erp.fund_transfers (tenant_id, number, branch_id, from_bank_account_id, to_bank_account_id,
           amount, charges, charges_category_id, business_date, reference, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [
          req.auth!.tenantId,
          number,
          await shopBranch(c),
          safeOf(b.from),
          safeOf(b.to),
          b.amount,
          b.charges,
          b.charges > 0 ? b.chargesCategoryId : null,
          b.movedOn,
          b.reference,
          b.note,
        ],
      );
      await post(req, c, 'fund_transfer', rows[0]!.id);
      return new Created({ id: rows[0]!.id, number });
    });
  });

  // ---- Journal vouchers: drafts, then posted once ----

  const writeLines = async (c: Client, tenantId: string, id: string, lines: VoucherDraft['lines']) => {
    await c.query('DELETE FROM erp.journal_voucher_lines WHERE voucher_id = $1', [id]);
    for (const [i, l] of lines.entries())
      await c.query(
        `INSERT INTO erp.journal_voucher_lines (tenant_id, voucher_id, line_no, account_id, party_id, debit, credit, memo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [tenantId, id, i + 1, l.accountId, l.partyId, l.debit, l.credit, l.memo ?? null],
      );
  };

  /** The draft, locked, at the version the screen saw; 409 when it moved on or was posted. */
  const draftAt = async (c: Client, id: string, rowVersion: string) => {
    const r = (
      await c.query<{ status: string; rv: string; by: string | null; at: Date }>(
        `SELECT v.status, v.row_version::text AS rv, u.full_name AS by, v.updated_at AS at
         FROM erp.journal_vouchers v LEFT JOIN erp.users u ON u.id = v.updated_by_user_id
         WHERE v.id = $1 AND v.reverses_id IS NULL FOR UPDATE OF v`,
        [id],
      )
    ).rows[0];
    if (!r) throw new Refusal(404, { error: 'not_found' });
    if (r.status === 'posted') throw new Refusal(409, { error: 'posted' });
    if (r.rv !== rowVersion)
      throw new Refusal(409, { error: 'stale', by: r.by, at: r.at.toISOString(), rowVersion: r.rv });
  };

  scope.post('/accounting/vouchers', { preHandler: journal }, async (req, reply) => {
    const parsed = VoucherDraft.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    // Nothing typed on any line is nothing to keep (owner's review of W1-19).
    if (isEmptyDraft(parsed.data.lines)) return reply.code(400).send({ error: 'empty_draft' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO erp.journal_vouchers (tenant_id, branch_id, business_date, narration) VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [req.auth!.tenantId, await shopBranch(c), b.date, b.narration],
      );
      await writeLines(c, req.auth!.tenantId, rows[0]!.id, b.lines);
      return new Created({ id: rows[0]!.id });
    });
  });

  scope.get('/accounting/vouchers/:id', { preHandler: read }, async (req, reply) =>
    run(req, reply, async (c) => {
      const v = await voucherView(c, (req.params as { id: string }).id, now());
      if (!v) throw new Refusal(404, { error: 'not_found' });
      return v;
    }),
  );

  scope.put('/accounting/vouchers/:id', { preHandler: journal }, async (req, reply) => {
    const parsed = SaveVoucherRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    const id = (req.params as { id: string }).id;
    return run(req, reply, async (c) => {
      await draftAt(c, id, b.rowVersion);
      // Nothing typed on any line is nothing to keep (owner's review of W1-19); posted or stale is said first.
      if (isEmptyDraft(b.lines)) throw new Refusal(400, { error: 'empty_draft' });
      await c.query(
        `UPDATE erp.journal_vouchers SET business_date = $2, narration = $3, row_version = row_version + 1
         WHERE id = $1`,
        [id, b.date, b.narration],
      );
      await writeLines(c, req.auth!.tenantId, id, b.lines);
      return voucherView(c, id, now());
    });
  });

  scope.delete('/accounting/vouchers/:id', { preHandler: journal }, async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const rowVersion = param(req, 'rowVersion') || '';
    return run(req, reply, async (c) => {
      await draftAt(c, id, rowVersion);
      await c.query('DELETE FROM erp.journal_voucher_lines WHERE voucher_id = $1', [id]);
      await c.query('DELETE FROM erp.journal_vouchers WHERE id = $1', [id]);
      return { deleted: true };
    });
  });

  scope.post('/accounting/vouchers/:id/post', { preHandler: journal }, async (req, reply) => {
    const parsed = PostVoucherRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const id = (req.params as { id: string }).id;
    return run(req, reply, async (c) => {
      await draftAt(c, id, parsed.data.rowVersion);
      const v = (await voucherView(c, id, now()))!;
      if (v.check.problems.length > 0)
        throw new Refusal(400, { error: 'invalid', problems: v.check.problems });
      const number = await nextNumber(c, req.auth!.tenantId, 'JV');
      await c.query(
        `UPDATE erp.journal_vouchers SET status = 'posted', number = $2, posted_at = $3, posted_by_user_id = $4,
           row_version = row_version + 1 WHERE id = $1`,
        [id, number, now(), req.auth!.userId],
      );
      await post(req, c, 'journal_voucher', id);
      return { number };
    });
  });

  // A posted document reversed by a voucher that swaps its journal (rule 3, D-108); once, never a reversal itself.
  scope.post('/accounting/reverse', { preHandler: journal }, async (req, reply) => {
    const parsed = ReverseRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      const original = (
        await c.query<{ branch_id: string; day: string; reverses: string | null; status: string | null }>(
          b.type === 'journal_voucher'
            ? 'SELECT branch_id, business_date::text AS day, reverses_id AS reverses, status FROM erp.journal_vouchers WHERE id = $1'
            : `SELECT branch_id, business_date::text AS day, NULL AS reverses, 'posted' AS status
               FROM erp.${TABLES[b.type]} WHERE id = $1`,
          [b.id],
        )
      ).rows[0];
      if (!original) throw new Refusal(404, { error: 'not_found' });
      if (original.reverses !== null || original.status !== 'posted')
        throw new Refusal(409, { error: 'not_reversible' });
      const posted = await c.query('SELECT 1 FROM erp.postings WHERE source_type = $1 AND source_id = $2', [
        b.type,
        b.id,
      ]);
      if (!posted.rowCount) throw new Refusal(409, { error: 'not_reversible' });
      const { today, lockDate } = await shopDay(c, now());
      const problem = checkDocumentDate(b.date, today, lockDate);
      if (problem) throw new Refusal(400, { error: 'invalid', problems: [problem] });
      if (b.date < original.day) throw new Refusal(400, { error: 'invalid', problems: ['before_original'] });
      const number = await nextNumber(c, req.auth!.tenantId, 'JV');
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO erp.journal_vouchers (tenant_id, number, branch_id, business_date, status, reverses_type,
           reverses_id, posted_at, posted_by_user_id) VALUES ($1, $2, $3, $4, 'posted', $5, $6, $7, $8) RETURNING id`,
        [req.auth!.tenantId, number, original.branch_id, b.date, b.type, b.id, now(), req.auth!.userId],
      );
      await post(req, c, 'journal_voucher', rows[0]!.id);
      return new Created({ id: rows[0]!.id, number });
    });
  });

  // ---- Periods and the lock date ----

  scope.get('/accounting/periods', { preHandler: read }, async (req, reply) =>
    run(req, reply, async (c) => {
      const t = (
        await c.query<{ start: number; fixed: boolean; first: string | null }>(
          `SELECT fiscal_year_start_month AS start, fiscal_year_locked AS fixed,
             (SELECT min(entry_date)::text FROM erp.postings) AS first FROM erp.tenants`,
        )
      ).rows[0]!;
      const { today, lockDate } = await shopDay(c, now());
      const earliest = [today, lockDate, t.first].filter((d): d is string => d !== null).sort()[0]!;
      const years: PeriodsView['years'] = [];
      for (let y = fiscalYearOf(earliest, t.start); y.start <= today;) {
        years.push({
          label: y.label,
          start: y.start,
          end: y.end,
          months: y.months.map((m) => ({ ...m, locked: lockDate !== null && m.end <= lockDate })),
        });
        const after = new Date(`${y.end}T00:00:00Z`);
        after.setUTCDate(after.getUTCDate() + 1);
        y = fiscalYearOf(after.toISOString().slice(0, 10), t.start);
      }
      let next: string | null;
      if (lockDate === null) {
        const lastMonth = new Date(`${today.slice(0, 8)}01T00:00:00Z`);
        lastMonth.setUTCDate(0);
        next = lastMonth.toISOString().slice(0, 10);
      } else {
        const after = new Date(`${lockDate}T00:00:00Z`);
        after.setUTCDate(after.getUTCDate() + 1);
        const end = monthEnd(after.toISOString().slice(0, 10));
        next = end < today ? end : null;
      }
      const history = (
        await c.query<Row>(
          `SELECT a.at, u.full_name AS by, a.before, a.after FROM erp.audit_log a
           LEFT JOIN erp.users u ON u.id = a.user_id
           WHERE a.action IN ('period.lock', 'period.reopen', 'tenant.go_live') ORDER BY a.at DESC LIMIT 20`,
        )
      ).rows.map((r) => {
        const after = (r['after'] ?? {}) as { lockDate?: string; reason?: string | null };
        const before = (r['before'] ?? {}) as { lockDate?: string | null };
        return {
          at: (r['at'] as Date).toISOString(),
          by: (r['by'] as string | null) ?? null,
          from: before.lockDate ?? null,
          to: after.lockDate ?? '',
          reason: after.reason ?? null,
        };
      });
      const out: PeriodsView = {
        startMonth: t.start,
        startMonthFixed: t.fixed,
        lockDate,
        today,
        years,
        next,
        history,
      };
      return out;
    }),
  );

  // What still looks open on or before a date (owner answer 5): shown before locking, never blocking.
  scope.get('/accounting/periods/checklist', { preHandler: lock }, async (req, reply) => {
    const to = param(req, 'to') || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) return reply.code(400).send({ error: 'invalid_request' });
    return run(req, reply, async (c) => {
      const count = async (sql: string) => Number((await c.query<{ n: string }>(sql, [to])).rows[0]!.n);
      const balance = async (role: string) =>
        Number(
          (
            await c.query<{ b: string }>(
              `SELECT coalesce(sum(l.debit - l.credit), 0)::text AS b FROM erp.journal_lines l
               JOIN erp.journal_entries e ON e.id = l.entry_id JOIN erp.accounts a ON a.id = l.account_id
               WHERE a.system_role = $2 AND e.entry_date <= $1`,
              [to, role],
            )
          ).rows[0]!.b,
        );
      const items: LockChecklist['items'] = [
        {
          kind: 'draft_vouchers',
          count: await count(
            "SELECT count(*) AS n FROM erp.journal_vouchers WHERE status = 'draft' AND business_date <= $1",
          ),
          amount: null,
        },
        {
          kind: 'draft_receipts',
          count: await count(
            "SELECT count(*) AS n FROM erp.goods_receipts WHERE status = 'draft' AND business_date <= $1",
          ),
          amount: null,
        },
        {
          kind: 'draft_returns',
          count: await count(
            "SELECT count(*) AS n FROM erp.purchase_returns WHERE status = 'draft' AND business_date <= $1",
          ),
          amount: null,
        },
        {
          kind: 'draft_transfers',
          count: await count(
            "SELECT count(*) AS n FROM erp.stock_transfers WHERE status IN ('draft', 'in_transit') AND business_date <= $1",
          ),
          amount: null,
        },
        {
          kind: 'draft_adjustments',
          count: await count(
            "SELECT count(*) AS n FROM erp.stock_adjustments WHERE status IN ('draft', 'awaiting_approval') AND business_date <= $1",
          ),
          amount: null,
        },
        {
          kind: 'open_exceptions',
          count: await count(
            "SELECT count(*) AS n FROM erp.exceptions WHERE status = 'open' AND business_date <= $1",
          ),
          amount: null,
        },
        { kind: 'suspense', count: 0, amount: await balance('SUSPENSE') },
        { kind: 'cash_in_transit', count: 0, amount: await balance('CASH_IN_TRANSIT') },
        {
          kind: 'open_sessions',
          count: await count(
            "SELECT count(*) AS n FROM erp.cash_sessions WHERE status = 'open' AND business_date <= $1",
          ),
          amount: null,
        },
      ];
      const out: LockChecklist = {
        lockDate: to,
        items: items.filter((i) => i.count > 0 || (i.amount !== null && i.amount !== 0)),
      };
      return out;
    });
  });

  scope.post('/accounting/lock', { preHandler: lock }, async (req, reply) => {
    const parsed = LockRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      const current = (
        await c.query<{ lock_date: string | null }>('SELECT lock_date::text FROM erp.tenants FOR UPDATE')
      ).rows[0]!.lock_date;
      const { today } = await shopDay(c, now());
      const move = checkLockMove({
        current,
        proposed: b.lockDate,
        today,
        canReopen: allowed(req, 'acc.period.reopen'),
        reason: b.reason,
      });
      if (move.direction === 'forward' && !allowed(req, 'acc.period.close'))
        throw new Refusal(403, { error: 'forbidden' });
      if (move.problems.length > 0) throw new Refusal(400, { error: 'invalid', problems: move.problems });
      await c.query('UPDATE erp.tenants SET lock_date = $2, fiscal_year_locked = true WHERE id = $1', [
        req.auth!.tenantId,
        b.lockDate,
      ]);
      await c.query(
        `INSERT INTO erp.audit_log (tenant_id, user_id, request_id, action, entity, entity_id, before, after)
         VALUES ($1, $2, $3, $4, 'tenants', $1, $5, $6)`,
        [
          req.auth!.tenantId,
          req.auth!.userId,
          req.id,
          move.direction === 'back' ? 'period.reopen' : 'period.lock',
          JSON.stringify({ lockDate: current }),
          JSON.stringify({ lockDate: b.lockDate, reason: b.reason }),
        ],
      );
      return { lockDate: b.lockDate };
    });
  });

  // ---- Accounts: balances, ledgers, new accounts and expense categories ----

  scope.get('/accounting/accounts', { preHandler: financial }, async (req, reply) => {
    const at = param(req, 'at') || '';
    return run(req, reply, async (c) => {
      const rows = await accountRows(c);
      const own = await balances(c, /^\d{4}-\d{2}-\d{2}$/.test(at) ? at : null);
      const children = new Map<string | null, string[]>();
      for (const a of rows) children.set(a.parentId, [...(children.get(a.parentId) ?? []), a.id]);
      const total = (id: string): number =>
        (own.get(id) ?? 0) + (children.get(id) ?? []).reduce((s, ch) => s + total(ch), 0);
      return rows.map((a): AccountBalanceRow => ({ ...a, balance: total(a.id) }));
    });
  });

  scope.get('/accounting/accounts/:id/ledger', { preHandler: financial }, async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const q = req.query as { from?: string; to?: string; preset?: string };
    const valid = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
    return run(req, reply, async (c) => {
      const account = (await accountRows(c)).find((a) => a.id === id);
      if (!account) throw new Refusal(404, { error: 'not_found' });
      const { today } = await shopDay(c, now());
      // A preset (this month, last quarter…) on the shop's fiscal year, as on every report frame (W2-01).
      const preset = (PERIOD_PRESETS as readonly string[]).includes(q.preset ?? '')
        ? (q.preset as PeriodPreset)
        : null;
      const startMonth = preset
        ? (await c.query<{ m: number }>('SELECT fiscal_year_start_month AS m FROM erp.tenants')).rows[0]!.m
        : 1;
      const p = preset ? periodOf(preset, today, startMonth) : null;
      const to = p?.to ?? valid(q.to) ?? today;
      const from = p?.from ?? valid(q.from) ?? `${to.slice(0, 8)}01`;
      const opening = Number(
        (
          await c.query<{ b: string }>(
            `SELECT coalesce(sum(l.debit - l.credit), 0)::text AS b FROM erp.journal_lines l
             JOIN erp.journal_entries e ON e.id = l.entry_id WHERE l.account_id = $1 AND e.entry_date < $2`,
            [id, from],
          )
        ).rows[0]!.b,
      );
      const LIMIT = 1000;
      const { rows } = await c.query<Row>(
        `SELECT e.entry_date::text AS date, e.number AS journal, x.source_type, x.source_id, e.memo, p.name AS party,
           l.debit::text AS debit, l.credit::text AS credit
         FROM erp.journal_lines l JOIN erp.journal_entries e ON e.id = l.entry_id
         JOIN erp.postings x ON x.seq = e.posting_seq LEFT JOIN erp.parties p ON p.id = l.party_id
         WHERE l.account_id = $1 AND e.entry_date BETWEEN $2 AND $3
         ORDER BY e.entry_date, e.posting_seq, l.line_no LIMIT ${LIMIT + 1}`,
        [id, from, to],
      );
      let balance = opening;
      const lines = rows.slice(0, LIMIT).map((r) => {
        const debit = Number(r['debit']);
        const credit = Number(r['credit']);
        balance += debit - credit;
        const memo = (r['memo'] as string | null) ?? null;
        return {
          date: r['date'] as string,
          journalNumber: r['journal'] as string,
          sourceType: r['source_type'] as string,
          sourceId: r['source_id'] as string,
          number: memo?.split(' ')[0] ?? null,
          memo,
          partyName: (r['party'] as string | null) ?? null,
          debit,
          credit,
          balance,
        };
      });
      const plain = plainAccount(account);
      const out: LedgerView = {
        account: plain,
        from,
        to,
        opening,
        lines,
        closing: balance,
        truncated: rows.length > LIMIT,
      };
      if ((req.query as { format?: string }).format !== 'csv') return out;
      // The ledger on the report frame downloads as CSV too (W2-01, D-116 answer 5).
      return sendCsv(
        reply,
        `ledger-${plain.code}-${from}-${to}.csv`,
        csv(
          ['date', 'journal', 'document', 'source', 'memo', 'party', 'debit', 'credit', 'balance'],
          [
            [from, '', '', 'opening', '', '', '', '', opening],
            ...lines.map((l): Cell[] => [
              l.date,
              l.journalNumber,
              l.number,
              l.sourceType,
              l.memo,
              l.partyName,
              l.debit,
              l.credit,
              l.balance,
            ]),
            [to, '', '', 'closing', '', '', '', '', balance],
          ],
        ),
      );
    });
  });

  scope.post('/accounting/accounts', { preHandler: chart }, async (req, reply) => {
    const parsed = CreateAccountRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      const rows = await accountRows(c);
      const parent = rows.find((a) => a.id === b.parentId);
      // A new account sits under a heading and is postable; roles stay a setup job (owner answer 4).
      if (!parent || parent.postable)
        throw new Refusal(400, { error: 'invalid', problems: ['parent_not_heading'] });
      const problems = validateChartOfAccounts([
        ...rows.map((a) => ({
          code: a.code,
          type: a.type,
          parentCode: rows.find((p) => p.id === a.parentId)?.code ?? null,
          isPostable: a.postable,
          systemRole: a.role,
        })),
        { code: b.code, type: parent.type, parentCode: parent.code, isPostable: true, systemRole: null },
      ]).filter((p) => 'account' in p && p.account === b.code);
      if (problems.length > 0)
        throw new Refusal(
          problems.some((p) => p.problem === 'duplicate_code') ? 409 : 400,
          problems.some((p) => p.problem === 'duplicate_code')
            ? { error: 'code_taken' }
            : { error: 'invalid', problems: problems.map((p) => p.problem) },
        );
      const { rows: made } = await c.query<{ id: string }>(
        `INSERT INTO erp.accounts (tenant_id, code, name, type, parent_id, is_postable) VALUES ($1, $2, $3, $4, $5, true)
         RETURNING id`,
        [req.auth!.tenantId, b.code, b.name, parent.type, parent.id],
      );
      return new Created({ id: made[0]!.id });
    });
  });

  scope.patch('/accounting/accounts/:id', { preHandler: chart }, async (req, reply) => {
    const parsed = UpdateAccountRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    const id = (req.params as { id: string }).id;
    return run(req, reply, async (c) => {
      const account = (await accountRows(c)).find((a) => a.id === id);
      if (!account) throw new Refusal(404, { error: 'not_found' });
      if (b.active === false && account.active) {
        // Only when nothing uses it but its own past lines, and those come to 0 (owner answer 4).
        const used = await c.query(
          `SELECT 1 FROM erp.accounts a WHERE a.id = $1 AND (a.system_role IS NOT NULL
             OR EXISTS (SELECT 1 FROM erp.bank_accounts b WHERE b.gl_account_id = a.id AND b.deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM erp.expense_categories k WHERE k.gl_account_id = a.id AND k.deleted_at IS NULL AND k.is_active)
             OR EXISTS (SELECT 1 FROM erp.accounts ch WHERE ch.parent_id = a.id AND ch.deleted_at IS NULL AND ch.is_active))`,
          [id],
        );
        if (used.rowCount) throw new Refusal(409, { error: 'in_use' });
        if (((await balances(c, null)).get(id) ?? 0) !== 0) throw new Refusal(409, { error: 'has_balance' });
      }
      await c.query(
        'UPDATE erp.accounts SET name = coalesce($2, name), is_active = coalesce($3, is_active) WHERE id = $1',
        [id, b.name ?? null, b.active ?? null],
      );
      return { updated: true };
    });
  });

  /** A postable, active expense account, or 400. */
  const expenseAccount = async (c: Client, id: string) => {
    const r = await c.query(
      `SELECT 1 FROM erp.accounts WHERE id = $1 AND type = 'expense' AND is_postable AND is_active
         AND deleted_at IS NULL`,
      [id],
    );
    if (!r.rowCount) throw new Refusal(400, { error: 'invalid', problems: ['account_not_expense'] });
  };

  scope.post('/accounting/categories', { preHandler: chart }, async (req, reply) => {
    const parsed = CreateExpenseCategoryRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      await expenseAccount(c, b.accountId);
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO erp.expense_categories (tenant_id, code, name, gl_account_id) VALUES ($1, $2, $3, $4) RETURNING id`,
        [req.auth!.tenantId, b.code, b.name, b.accountId],
      );
      return new Created({ id: rows[0]!.id });
    });
  });

  scope.patch('/accounting/categories/:id', { preHandler: chart }, async (req, reply) => {
    const parsed = UpdateExpenseCategoryRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    const id = (req.params as { id: string }).id;
    return run(req, reply, async (c) => {
      if (b.accountId) await expenseAccount(c, b.accountId);
      const r = await c.query(
        `UPDATE erp.expense_categories SET name = coalesce($2, name), gl_account_id = coalesce($3, gl_account_id),
           is_active = coalesce($4, is_active) WHERE id = $1 AND deleted_at IS NULL`,
        [id, b.name ?? null, b.accountId ?? null, b.active ?? null],
      );
      if (!r.rowCount) throw new Refusal(404, { error: 'not_found' });
      return { updated: true };
    });
  });

  // ---- Bank accounts (W2-23 part A, D-131): added, renamed and stopped here, each with its ledger account ----

  const banksRead = requireAnyPermission(requireAuth, ['acc.chart.edit', 'reports.financial']);

  scope.get('/accounting/bank-accounts', { preHandler: banksRead }, async (req, reply) =>
    run(req, reply, async (c) => {
      const { rows } = await c.query<Row>(
        `SELECT b.id, b.code, b.name, b.kind, b.gl_account_id, a.code AS account_code, b.is_active,
           (SELECT coalesce(sum(l.debit - l.credit), 0) FROM erp.journal_lines l
            WHERE l.account_id = b.gl_account_id)::text AS balance,
           coalesce((SELECT array_agg(m.name ORDER BY m.sort, m.code) FROM erp.payment_methods m
                     WHERE m.deleted_at IS NULL AND (m.bank_account_id = b.id OR EXISTS (SELECT 1 FROM erp.payment_method_banks l
                       WHERE l.payment_method_id = m.id AND l.bank_account_id = b.id AND l.is_active))), '{}') AS methods
         FROM erp.bank_accounts b JOIN erp.accounts a ON a.id = b.gl_account_id
         WHERE b.deleted_at IS NULL ORDER BY b.is_active DESC, a.code`,
      );
      return rows.map((r): BankAccountRow => ({
        id: r['id'] as string,
        code: r['code'] as string,
        name: r['name'] as string,
        kind: r['kind'] as BankAccountRow['kind'],
        accountId: r['gl_account_id'] as string,
        accountCode: r['account_code'] as string,
        balance: Number(r['balance']),
        active: r['is_active'] as boolean,
        methods: r['methods'] as string[],
      }));
    }),
  );

  scope.post('/accounting/bank-accounts', { preHandler: chart }, async (req, reply) => {
    const parsed = CreateBankAccountRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      await bankNameFree(c, b.name, null);
      const parent = (
        await c.query<{ id: string }>('SELECT id FROM erp.accounts WHERE code = $1 AND deleted_at IS NULL', [
          CASH_AND_BANK,
        ])
      ).rows[0];
      if (!parent) throw new Refusal(400, { error: 'invalid_request' });
      const code = await nextBankAccountCode(c, parent.id);
      if (code === null) throw new Refusal(409, { error: 'no_free_code' });
      // The ledger account and the bank in this one transaction: a bank never exists without its account.
      const account = await c.query<{ id: string }>(
        `INSERT INTO erp.accounts (tenant_id, code, name, type, parent_id, is_postable)
         VALUES ($1, $2, $3, 'asset', $4, true) RETURNING id`,
        [req.auth!.tenantId, code, b.name, parent.id],
      );
      const made = await c.query<{ id: string }>(
        `INSERT INTO erp.bank_accounts (tenant_id, code, name, kind, gl_account_id) VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [req.auth!.tenantId, await freeBankCode(c, b.name), b.name, b.kind, account.rows[0]!.id],
      );
      return new Created({ id: made.rows[0]!.id });
    });
  });

  scope.patch('/accounting/bank-accounts/:id', { preHandler: chart }, async (req, reply) => {
    const parsed = UpdateBankAccountRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    const id = (req.params as { id: string }).id;
    return run(req, reply, async (c) => {
      const bank = (
        await c.query<{ gl_account_id: string; is_active: boolean }>(
          'SELECT gl_account_id, is_active FROM erp.bank_accounts WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
          [id],
        )
      ).rows[0];
      if (!bank) throw new Refusal(404, { error: 'not_found' });
      if (b.name !== undefined) await bankNameFree(c, b.name, id);
      if (b.active === false && bank.is_active) {
        // Stopped only when no method takes money into it and nothing is left in it (W2-23 plan).
        const methods = (
          await c.query<{ name: string }>(
            `SELECT m.name FROM erp.payment_methods m WHERE m.deleted_at IS NULL AND (m.bank_account_id = $1 OR EXISTS (SELECT 1 FROM erp.payment_method_banks l
                       WHERE l.payment_method_id = m.id AND l.bank_account_id = $1 AND l.is_active))
             ORDER BY m.sort, m.code`,
            [id],
          )
        ).rows.map((r) => r.name);
        if (methods.length > 0) throw new Refusal(409, { error: 'bank_in_use', methods });
        const balance = (await balances(c, null)).get(bank.gl_account_id) ?? 0;
        if (balance !== 0) throw new Refusal(409, { error: 'bank_has_balance', balance });
      }
      // The bank and its ledger account keep one name, and stop and start together.
      await c.query(
        'UPDATE erp.bank_accounts SET name = coalesce($2, name), is_active = coalesce($3, is_active) WHERE id = $1',
        [id, b.name ?? null, b.active ?? null],
      );
      await c.query(
        'UPDATE erp.accounts SET name = coalesce($2, name), is_active = coalesce($3, is_active) WHERE id = $1',
        [bank.gl_account_id, b.name ?? null, b.active ?? null],
      );
      return { updated: true };
    });
  });

  // ---- Payment methods (W2-23 part B, D-131): the banks each method takes money into, in the cashier's order ----

  scope.get('/accounting/payment-methods', { preHandler: banksRead }, async (req, reply) =>
    run(req, reply, async (c) => {
      const methods = await c.query<{ id: string; code: string; name: string; is_active: boolean }>(
        'SELECT id, code, name, is_active FROM erp.payment_methods WHERE deleted_at IS NULL ORDER BY sort, code',
      );
      const links = await c.query<{ method: string } & PaymentMethodRow['banks'][number]>(
        `SELECT l.payment_method_id AS method, b.id, b.code, b.name, b.kind FROM erp.payment_method_banks l
         JOIN erp.bank_accounts b ON b.id = l.bank_account_id
         WHERE l.is_active AND l.deleted_at IS NULL ORDER BY l.sort, b.code`,
      );
      return methods.rows.map((m): PaymentMethodRow => ({
        id: m.id,
        code: m.code,
        name: m.name,
        active: m.is_active,
        takesBanks: m.code !== 'cash' && m.code !== 'on_account',
        banks: links.rows
          .filter((l) => l.method === m.id)
          .map((l) => ({ id: l.id, code: l.code, name: l.name, kind: l.kind })),
      }));
    }),
  );

  // Shown or hidden at the counters (W2-69, D-177). Only new payments: a late bill paid by a hidden method is still
  // accepted (rule 7), and what was paid keeps its method.
  scope.put('/accounting/payment-methods/:id', { preHandler: chart }, async (req, reply) => {
    const parsed = UpdatePaymentMethodRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const { active } = parsed.data;
    const id = (req.params as { id: string }).id;
    if (!UUID.test(id)) return reply.code(404).send({ error: 'not_found' });
    return run(req, reply, async (c) => {
      const method = (
        await c.query<{ code: string; bank_account_id: string | null }>(
          'SELECT code, bank_account_id FROM erp.payment_methods WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
          [id],
        )
      ).rows[0];
      if (!method) throw new Refusal(404, { error: 'not_found' });
      if (method.code === 'cash' || method.code === 'on_account')
        throw new Refusal(409, { error: 'always_on' });
      // Without a bank its payments couldn't be posted.
      if (active && method.bank_account_id === null) throw new Refusal(409, { error: 'method_needs_bank' });
      await c.query(
        'UPDATE erp.payment_methods SET is_active = $2 WHERE id = $1 AND is_active IS DISTINCT FROM $2',
        [id, active],
      );
      return { updated: true };
    });
  });

  scope.put('/accounting/payment-methods/:id/banks', { preHandler: chart }, async (req, reply) => {
    const parsed = UpdatePaymentMethodBanksRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const banks = parsed.data.banks;
    const id = (req.params as { id: string }).id;
    if (!UUID.test(id)) return reply.code(404).send({ error: 'not_found' });
    return run(req, reply, async (c) => {
      const method = (
        await c.query<{ code: string }>(
          'SELECT code FROM erp.payment_methods WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
          [id],
        )
      ).rows[0];
      if (!method) throw new Refusal(404, { error: 'not_found' });
      if (method.code === 'cash' || method.code === 'on_account')
        throw new Refusal(409, { error: 'no_banks' });
      if (banks.length === 0) throw new Refusal(409, { error: 'bank_required' });
      const known = await c.query<{ id: string; is_active: boolean }>(
        'SELECT id, is_active FROM erp.bank_accounts WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL',
        [banks],
      );
      if (known.rowCount !== banks.length) throw new Refusal(400, { error: 'invalid_request' });
      if (known.rows.some((b) => !b.is_active)) throw new Refusal(409, { error: 'bank_inactive' });
      // A bank taken off stays as an inactive link (which banks the method took is kept); one put back is the same
      // row again. Each row's audit trigger records the change.
      await c.query(
        `UPDATE erp.payment_method_banks SET is_active = false
         WHERE payment_method_id = $1 AND is_active AND NOT bank_account_id = ANY($2::uuid[])`,
        [id, banks],
      );
      for (const [i, bank] of banks.entries())
        await c.query(
          `INSERT INTO erp.payment_method_banks (tenant_id, payment_method_id, bank_account_id, sort)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, payment_method_id, bank_account_id) DO UPDATE SET sort = EXCLUDED.sort,
             is_active = true, deleted_at = NULL
           WHERE (erp.payment_method_banks.sort, erp.payment_method_banks.is_active) IS DISTINCT FROM (EXCLUDED.sort, true)`,
          [req.auth!.tenantId, id, bank, i + 1],
        );
      // The first bank is the one a document that names none goes into (owner answer 6).
      await c.query(
        'UPDATE erp.payment_methods SET bank_account_id = $2 WHERE id = $1 AND bank_account_id IS DISTINCT FROM $2',
        [id, banks[0]],
      );
      return { updated: true };
    });
  });
}
