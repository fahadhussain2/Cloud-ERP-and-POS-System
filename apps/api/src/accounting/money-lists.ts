import {
  MONEY_DOCUMENT_KINDS,
  MONEY_LISTS,
  type AccountingDocumentRow,
  type AccountingDocumentType,
  type AccountingDocumentView,
  type MoneyDocumentKind,
  type MoneyListRow,
  type MoneySource,
} from '@erp/contracts';
import { periodOf } from '@erp/domain';
import type pg from 'pg';

import { BadRequest, LIST_DAYS, rangeOf, shop } from '../reports/financial';
import type { Cell } from '../reports/routes';
import { STOCK_ROWS } from '../reports/stock';

// The money lists (W2-21 plan, D-129): one list per kind of money document, each with the cash desk's records of that
// kind, read only. The back office's documents as before (W1-19, D-108); the desk's customer collections
// (`erp.payments`) under customer payments; its cash movements by kind: a shop expense under expenses, a supplier paid
// in cash under supplier payments, a bank deposit and cash to or from the safe under transfers. Cash given back for a
// voided bill (`void_cash`) is no money document: it belongs to its bill. Places are named as their accounts are: a
// bank, the safe (CASH_SAFE), the cash drawer (CASH_DRAWER). Nothing here writes.

type Client = pg.ClientBase;
type Row = Record<string, unknown>;
type Query = Record<string, string | undefined>;

const DOCS = `
  WITH safe AS (SELECT name FROM erp.accounts WHERE system_role = 'CASH_SAFE' ORDER BY code LIMIT 1),
  drawer AS (SELECT name FROM erp.accounts WHERE system_role = 'CASH_DRAWER' ORDER BY code LIMIT 1),
  docs AS (
    SELECT 'customer_receipt' AS list, 'customer_receipt' AS kind, r.id, r.number, r.business_date,
      r.created_at AS at, 'posted' AS status, r.amount, p.name AS party, p.code AS party_code,
      p.id AS party_id,
      NULL::uuid AS category_id, NULL::text AS category, NULL::text AS from_place,
      coalesce(b.name, (SELECT name FROM safe)) AS to_place, r.reference,
      r.note, 'office' AS source, r.created_by_user_id AS by_id, NULL::uuid AS branch_id, NULL::uuid AS device_id,
      NULL::text AS desk_kind, r.created_at, NULL::text AS rtype, NULL::uuid AS rid
    FROM erp.customer_receipts r JOIN erp.parties p ON p.id = r.customer_party_id
    LEFT JOIN erp.bank_accounts b ON b.id = r.bank_account_id
    UNION ALL
    SELECT 'expense', 'expense', e.id, e.number, e.business_date, e.created_at, 'posted', e.amount, NULL, NULL,
      NULL, e.expense_category_id, k.name, coalesce(b.name, (SELECT name FROM safe)), NULL, e.reference, e.note, 'office',
      e.created_by_user_id, NULL, NULL, NULL, e.created_at, NULL, NULL
    FROM erp.expenses e JOIN erp.expense_categories k ON k.id = e.expense_category_id
    LEFT JOIN erp.bank_accounts b ON b.id = e.paid_from_bank_account_id
    UNION ALL
    SELECT 'fund_transfer', 'fund_transfer', f.id, f.number, f.business_date, f.created_at, 'posted', f.amount, NULL,
      NULL, NULL, NULL, NULL, coalesce(fb.name, (SELECT name FROM safe)), coalesce(tb.name, (SELECT name FROM safe)),
      f.reference, f.note, 'office', f.created_by_user_id, NULL, NULL, NULL, f.created_at, NULL, NULL
    FROM erp.fund_transfers f LEFT JOIN erp.bank_accounts fb ON fb.id = f.from_bank_account_id
    LEFT JOIN erp.bank_accounts tb ON tb.id = f.to_bank_account_id
    UNION ALL
    SELECT 'supplier_payment', 'supplier_payment', s.id, s.number, s.business_date, s.created_at, 'posted', s.amount,
      p.name, p.code, p.id, NULL, NULL, coalesce(b.name, (SELECT name FROM safe)), NULL, s.reference, NULL, 'office',
      s.created_by_user_id, NULL, NULL, NULL,
      s.created_at, NULL, NULL
    FROM erp.supplier_payments s JOIN erp.parties p ON p.id = s.supplier_party_id
    LEFT JOIN erp.bank_accounts b ON b.id = s.bank_account_id
    UNION ALL
    SELECT 'journal_voucher', 'journal_voucher', v.id, v.number, v.business_date, v.created_at, v.status,
      CASE WHEN v.status = 'posted' THEN coalesce((
        SELECT sum(l.debit) FROM erp.postings x JOIN erp.journal_entries j ON j.posting_seq = x.seq
        JOIN erp.journal_lines l ON l.entry_id = j.id
        WHERE x.source_type = 'journal_voucher' AND x.source_id = v.id), 0)
      ELSE coalesce((SELECT sum(l.debit) FROM erp.journal_voucher_lines l WHERE l.voucher_id = v.id), 0) END,
      NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, v.narration, 'office', v.created_by_user_id, NULL, NULL, NULL,
      v.created_at, v.reverses_type, v.reverses_id
    FROM erp.journal_vouchers v
    UNION ALL
    SELECT 'customer_receipt', 'payment', x.id, x.number, x.business_date, x.at_device, 'posted', x.amount, p.name,
      p.code, p.id, NULL, NULL, NULL, pm.name, x.reference, x.note, 'desk', x.cashier_user_id, x.branch_id, x.device_id,
      'collection', x.created_at, NULL, NULL
    FROM erp.payments x LEFT JOIN erp.parties p ON p.id = x.party_id
    LEFT JOIN erp.payment_methods pm ON pm.id = x.method_id
    WHERE x.direction = 'in' AND x.deleted_at IS NULL
    UNION ALL
    SELECT CASE m.kind WHEN 'expense' THEN 'expense' WHEN 'supplier_payment' THEN 'supplier_payment'
        ELSE 'fund_transfer' END,
      'cash_movement', m.id, m.number, m.business_date, m.at_device, 'posted', m.amount, p.name, p.code, p.id,
      m.expense_category_id, k.name,
      CASE WHEN m.kind = 'from_safe' THEN (SELECT name FROM safe) ELSE (SELECT name FROM drawer) END,
      CASE m.kind WHEN 'bank_deposit' THEN b.name WHEN 'to_safe' THEN (SELECT name FROM safe)
        WHEN 'from_safe' THEN (SELECT name FROM drawer) END,
      m.reference, m.note, 'desk', m.cashier_user_id, m.branch_id, m.device_id, m.kind, m.created_at, NULL, NULL
    FROM erp.cash_movements m LEFT JOIN erp.parties p ON p.id = m.party_id
    LEFT JOIN erp.expense_categories k ON k.id = m.expense_category_id
    LEFT JOIN erp.bank_accounts b ON b.id = m.bank_account_id
    -- Cash given back for a void, a fitter's Labour Charges paid (W2-39) and cash a fitter paid back (W2-50), both on
    -- the fitter's page, are in no list.
    WHERE m.kind NOT IN ('void_cash', 'fitter_payment', 'fitter_payback') AND m.duplicate_of_id IS NULL AND m.deleted_at IS NULL
  )
  SELECT d.list, d.kind, d.id, d.number, d.business_date::text AS date, d.at, d.amount::text AS amount, d.party,
    d.party_code, d.party_id, d.category_id, d.category, d.from_place, d.to_place, d.reference, d.note, d.source, d.desk_kind, d.created_at,
    -- A desk record is posted once its posting exists; until then (or for good, with an exception) it isn't.
    CASE WHEN d.source = 'desk' AND NOT EXISTS (
      SELECT 1 FROM erp.postings x WHERE x.source_type = d.kind AND x.source_id = d.id) THEN 'not_posted'
      ELSE d.status END AS status,
    u.full_name AS by_name, br.name AS branch, dv.code AS desk, rv.id AS reversed_by_id,
    rv.number AS reversed_by_number, d.rtype, d.rid,
    (SELECT number FROM erp.customer_receipts WHERE id = d.rid UNION ALL SELECT number FROM erp.expenses WHERE id = d.rid
     UNION ALL SELECT number FROM erp.fund_transfers WHERE id = d.rid
     UNION ALL SELECT number FROM erp.supplier_payments WHERE id = d.rid
     UNION ALL SELECT number FROM erp.journal_vouchers WHERE id = d.rid LIMIT 1) AS rnumber
  FROM docs d
  LEFT JOIN erp.users u ON u.id = d.by_id
  LEFT JOIN erp.branches br ON br.id = d.branch_id
  LEFT JOIN erp.devices dv ON dv.id = d.device_id
  LEFT JOIN erp.journal_vouchers rv ON rv.reverses_type = d.kind AND rv.reverses_id = d.id`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A LIKE pattern's own %, _ and \ taken literally (as the sales lists' search). */
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (x) => `\\${x}`);
const text = (v: unknown) => (v as string | null) ?? null;

function rowOf(r: Row): MoneyListRow {
  return {
    kind: r['kind'] as MoneyDocumentKind,
    id: r['id'] as string,
    number: text(r['number']),
    date: r['date'] as string,
    status: r['status'] as MoneyListRow['status'],
    amount: Number(r['amount']),
    party: text(r['party']),
    partyId: text(r['party_id']),
    category: text(r['category']),
    from: text(r['from_place']),
    to: text(r['to_place']),
    reference: text(r['reference']),
    note: text(r['note']),
    source: r['source'] as MoneySource,
    by: text(r['by_name']),
    branch: text(r['branch']),
    desk: text(r['desk']),
    reversedBy:
      r['reversed_by_id'] === null
        ? null
        : { id: r['reversed_by_id'] as string, number: r['reversed_by_number'] as string },
    reverses:
      r['rid'] === null
        ? null
        : {
            type: r['rtype'] as AccountingDocumentType,
            id: r['rid'] as string,
            number: r['rnumber'] as string,
          },
  };
}

/** Drafts and reversed documents are listed and left out; a desk record not posted still happened. */
function totalOf(rows: MoneyListRow[]) {
  const counted = rows.filter((r) => r.status !== 'draft' && r.reversedBy === null);
  return { count: counted.length, amount: counted.reduce((t, r) => t + r.amount, 0) };
}

export const isMoneyList = (v: string | undefined): v is AccountingDocumentType =>
  v !== undefined && (MONEY_LISTS as readonly string[]).includes(v);
export const isMoneyKind = (v: string): v is MoneyDocumentKind =>
  (MONEY_DOCUMENT_KINDS as readonly string[]).includes(v);

/**
 * One list for a period of up to 92 days (this month unless asked), searched and filtered on the server. Voucher drafts
 * are always in it, whatever the period. Throws BadRequest on a filter it can't read.
 */
export async function moneyList(c: Client, q: Query, now: Date) {
  const list = q['type'];
  if (!isMoneyList(list)) throw new BadRequest('bad_request');
  const s = await shop(c, now);
  const p = rangeOf(q, periodOf('thisMonth', s.today, s.startMonth), LIST_DAYS, s);
  const search = (q['q'] ?? '').trim();
  if (search.length > 80) throw new BadRequest('bad_request');
  const source = q['source'] || null;
  if (source !== null && source !== 'office' && source !== 'desk') throw new BadRequest('bad_request');
  const categoryId = q['categoryId'] || null;
  if (categoryId !== null && !UUID.test(categoryId)) throw new BadRequest('bad_request');
  const { rows } = await c.query<Row>(
    `SELECT * FROM (${DOCS}) d
     WHERE d.list = $1 AND (d.date::date BETWEEN $2 AND $3 OR d.status = 'draft')
       AND ($4::text IS NULL OR d.number ILIKE $4 OR d.party ILIKE $4 OR d.party_code ILIKE $4
         OR d.category ILIKE $4
         OR d.reference ILIKE $4 OR d.note ILIKE $4)
       AND ($5::text IS NULL OR d.source = $5)
       AND ($6::uuid IS NULL OR d.category_id = $6)
     ORDER BY d.status = 'draft' DESC, d.date DESC, d.at DESC, d.number DESC NULLS FIRST`,
    [list, p.from, p.to, search === '' ? null : `%${likeEscape(search)}%`, source, categoryId],
  );
  const all = rows.map(rowOf);
  return {
    period: p,
    all,
    view: {
      ...p,
      rows: all.slice(0, STOCK_ROWS),
      truncated: all.length > STOCK_ROWS,
      total: totalOf(all),
    },
  };
}

/** The CSV of a list: every row, whatever the screen shows. */
export const moneyCsv = {
  header: [
    'number',
    'date',
    'source',
    'party',
    'category',
    'from',
    'to',
    'reference',
    'note',
    'amount',
    'status',
    'by',
    'branch',
    'desk',
  ],
  row: (r: MoneyListRow): Cell[] => [
    r.number,
    r.date,
    r.source,
    r.party,
    r.category,
    r.from,
    r.to,
    r.reference,
    r.note,
    r.amount / 100,
    r.reversedBy ? `reversed by ${r.reversedBy.number}` : r.status,
    r.by,
    r.branch,
    r.desk,
  ],
};

/** What a document is about, in a few words: the customer, supplier, category and place, route or narration. */
function describe(r: MoneyListRow): string {
  if (r.party) return r.party;
  if (r.category !== null) return [r.category, r.from].filter(Boolean).join(' · ');
  if (r.from !== null && r.to !== null) return `${r.from} → ${r.to}`;
  return r.note ?? '';
}

/** One document's header and, for a desk record, its where, who and when; null when it isn't there. */
export async function documentOf(c: Client, kind: MoneyDocumentKind, id: string) {
  const r = (await c.query<Row>(`SELECT * FROM (${DOCS}) d WHERE d.kind = $1 AND d.id = $2`, [kind, id]))
    .rows[0];
  if (!r) return null;
  const row = rowOf(r);
  const head: AccountingDocumentRow = {
    type: row.kind,
    list: r['list'] as AccountingDocumentType,
    id: row.id,
    number: row.number,
    date: row.date,
    status: row.status,
    amount: row.amount,
    description: describe(row),
    reference: row.reference,
    reversedBy: row.reversedBy,
    reverses: row.reverses,
  };
  const desk: AccountingDocumentView['desk'] =
    row.source === 'desk'
      ? {
          branch: row.branch ?? '',
          desk: row.desk ?? '',
          cashier: row.by,
          at: (r['at'] as Date).toISOString(),
          kind: r['desk_kind'] as NonNullable<AccountingDocumentView['desk']>['kind'],
          from: row.from,
          to: row.to,
        }
      : null;
  // Why a desk record isn't posted, when an open exception says (a failed posting first).
  const exception =
    row.status === 'not_posted'
      ? ((
          await c.query<{ kind: string; code: string | null }>(
            `SELECT kind, details->>'code' AS code FROM erp.exceptions
             WHERE document_id = $1 AND status = 'open' ORDER BY kind = 'posting_failed' DESC, created_at DESC
             LIMIT 1`,
            [id],
          )
        ).rows[0] ?? null)
      : null;
  return {
    head,
    note: row.note,
    from: row.from,
    to: row.to,
    createdBy: row.by,
    createdAt: (r['created_at'] as Date).toISOString(),
    source: row.source,
    desk,
    exception,
  };
}
