import type { DocumentRow, PurchaseListView } from '@erp/contracts';
import { periodOf } from '@erp/domain';
import type pg from 'pg';

import { BadRequest, LIST_DAYS, rangeOf, shop } from '../reports/financial';
import { csv, moneyOf, type Cell } from '../reports/routes';

// The goods receipts and purchase returns lists (W2-44 part D, D-154), as the other lists on the report frame: one
// period (This month unless asked, at most 92 days), the drafts first whatever their dates (unfinished work, which a
// period would otherwise hide), one search on the number, the supplier's bill number (receipts) and the supplier's
// name, the supplier and the status, and the count and total of the posted ones that stand. No cap: the period bounds
// the list. Each document once, as it stands now (W2-33, W2-34): never a replaced version or a cancellation, and a
// cancelled document marked.

type Query = Record<string, string | undefined>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = ['draft', 'posted', 'cancelled'];
/** A LIKE pattern's own %, _ and \ taken literally (as the sales lists' search). */
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (x) => `\\${x}`);

/** The period, the search, the supplier and the status, as SQL parameters $1 to $5; a bad one is refused. */
async function filtersOf(c: pg.ClientBase, q: Query, now: Date) {
  const s = await shop(c, now);
  const p = rangeOf(q, periodOf('thisMonth', s.today, s.startMonth), LIST_DAYS, s);
  const text = (q['q'] ?? '').trim();
  if (text.length > 80) throw new BadRequest('bad_request');
  const supplier = q['supplier'] || null;
  if (supplier !== null && !UUID.test(supplier)) throw new BadRequest('bad_request');
  const status = q['status'] || null;
  if (status !== null && !STATUSES.includes(status)) throw new BadRequest('bad_request');
  return { p, params: [p.from, p.to, text === '' ? null : `%${likeEscape(text)}%`, supplier, status] };
}

/**
 * On documents `d`, the latest posted version replacing each `n`, and the supplier `p`: the drafts whatever the
 * period, the search, the supplier, and the status (posted = posted and standing; cancelled = a cancellation replaced
 * it).
 */
const WHERE = (search: string) => `NOT d.cancelled AND (n.id IS NULL OR n.cancelled)
  AND (d.status = 'draft' OR d.business_date BETWEEN $1 AND $2)
  AND ($3::text IS NULL OR ${search})
  AND ($4::uuid IS NULL OR d.supplier_party_id = $4)
  AND ($5::text IS NULL OR ($5 = 'draft' AND d.status = 'draft')
    OR ($5 = 'posted' AND d.status = 'posted' AND n.id IS NULL)
    OR ($5 = 'cancelled' AND d.status = 'posted' AND n.id IS NOT NULL))`;
const ORDER = `ORDER BY d.status = 'draft' DESC, d.business_date DESC, d.number DESC NULLS FIRST`;

const rowOf = (r: Record<string, unknown>): DocumentRow => ({
  id: r['id'] as string,
  number: (r['number'] as string | null) ?? null,
  status: r['status'] as 'draft' | 'posted',
  supplierName: (r['supplier_name'] as string | null) ?? null,
  date: r['date'] as string,
  billNo: (r['supplier_bill_no'] as string | null) ?? null,
  amount: r['amount'] === null ? null : Number(r['amount']),
  cancelled: r['cancelled'] === true,
});

async function listOf(c: pg.ClientBase, q: Query, now: Date, kind: 'receipts' | 'returns') {
  const { p, params } = await filtersOf(c, q, now);
  const receipts = kind === 'receipts';
  const { rows } = await c.query<Record<string, unknown>>(
    receipts
      ? `SELECT d.id, d.number, d.status, p.name AS supplier_name, d.business_date::text AS date,
           d.supplier_bill_no, coalesce(d.total, d.bill_total) AS amount, coalesce(n.cancelled, false) AS cancelled
         FROM erp.goods_receipts d LEFT JOIN erp.parties p ON p.id = d.supplier_party_id
         LEFT JOIN erp.goods_receipts n ON n.replaces_id = d.id AND n.status = 'posted'
         WHERE ${WHERE('d.number ILIKE $3 OR d.supplier_bill_no ILIKE $3 OR p.name ILIKE $3')} ${ORDER}`
      : `SELECT d.id, d.number, d.status, p.name AS supplier_name, d.business_date::text AS date,
           NULL AS supplier_bill_no, d.total AS amount, coalesce(n.cancelled, false) AS cancelled
         FROM erp.purchase_returns d LEFT JOIN erp.parties p ON p.id = d.supplier_party_id
         LEFT JOIN erp.purchase_returns n ON n.replaces_id = d.id AND n.status = 'posted'
         WHERE ${WHERE('d.number ILIKE $3 OR p.name ILIKE $3')} ${ORDER}`,
    params,
  );
  const list = rows.map(rowOf);
  const standing = list.filter((r) => r.status === 'posted' && !r.cancelled);
  const view: PurchaseListView = {
    money: await moneyOf(c),
    from: p.from,
    to: p.to,
    total: { count: standing.length, amount: standing.reduce((t, r) => t + (r.amount ?? 0), 0) },
  };
  return { view, list };
}

export const receiptList = (c: pg.ClientBase, q: Query, now: Date) => listOf(c, q, now, 'receipts');
export const returnList = (c: pg.ClientBase, q: Query, now: Date) => listOf(c, q, now, 'returns');

/** Minor units as a decimal in the currency's units (134010 → "1340.10"), from the integers: never a float (rule 1). */
function decimal(minor: number, units: number): string {
  if (units === 0) return String(minor);
  const digits = String(Math.abs(minor)).padStart(units + 1, '0');
  return `${minor < 0 ? '-' : ''}${digits.slice(0, -units)}.${digits.slice(-units)}`;
}

/** The list as CSV, every row the screen lists; amounts in the shop's currency units. */
export function listCsv(kind: 'receipts' | 'returns', view: PurchaseListView, list: DocumentRow[]) {
  const units = view.money.minorUnits;
  const receipts = kind === 'receipts';
  return {
    name: `${kind}-${view.from}-${view.to}.csv`,
    body: csv(
      receipts
        ? ['number', 'status', 'supplier', 'date', 'bill_no', 'amount', 'cancelled']
        : ['number', 'status', 'supplier', 'date', 'amount', 'cancelled'],
      list.map((r): Cell[] => [
        r.number,
        r.status,
        r.supplierName,
        r.date,
        ...(receipts ? [r.billNo] : []),
        r.amount === null ? null : decimal(r.amount, units),
        r.cancelled ? 'yes' : '',
      ]),
    ),
  };
}
