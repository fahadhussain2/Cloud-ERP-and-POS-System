import {
  money,
  normalizePhone,
  qty,
  type AnySaleDocument,
  type Money,
  type Qty,
  type SaleVoidDocument,
} from '@erp/domain';

import { readQuery, returnedByLine } from './returns';
import type { SqlDb } from './sql';
import { currentVersionId, isReplaced } from './versions';
import { voidOf } from './void';

// Find bill (W2-49 plan part B, D-158, POS spec §21): any counter's bill of the branch, read from what the counter
// has: the branch's pulled 90-day bills (SYN-01, W1-13) and its own documents, the unsynced ones too, one row per bill.
// The search is `F3`'s (`readQuery`), keeping voided bills, plus a customer's name or code; with nothing typed, today's
// bills of every counter. Runs in the database worker. Phones are never written to the diagnostic log.

export type FindBillStatus = 'finalized' | 'part_returned' | 'returned' | 'voided';

export interface FindBillCustomer {
  id: string;
  code: string;
  name: string;
  /** Their first phone. */
  phone: string | null;
  /** The pulled balance, as `F4` shows it (positive = owes); null when the pull has none. */
  balance: Money | null;
}

export interface FindBillRow {
  id: string;
  number: string;
  /** The counter that made it: the number's prefix (`C01` of `C01-S004512`), as the print reads it. */
  counter: string;
  kind: 'sale' | 'return' | 'exchange';
  businessDate: string;
  createdAt: string;
  customer: FindBillCustomer | null;
  walkinPhone: string | null;
  /** Its item lines. */
  lines: number;
  /** The method's code, `split` for more than one, null when nothing was paid (an even exchange). */
  paidBy: string | null;
  total: Money;
  status: FindBillStatus;
  /**
   * The number asked for when this is the current version of a bill corrected in the back office (W2-50, D-159): the
   * list says so. Null otherwise.
   */
  replacedNumber: string | null;
}

/** A pulled bill as the counter keeps it: no salesman, list prices, discounts or cash received (sync spec §3). */
export interface PulledBill {
  id: string;
  number: string;
  kind: 'sale' | 'return' | 'exchange';
  status: 'finalized' | 'voided';
  businessDate: string;
  createdAt: string;
  customerId: string | null;
  walkinPhone: string | null;
  total: Money;
  /** A return's original bill, when the counter has it. */
  returnOf: { number: string; date: string } | null;
  lines: { lineNo: number; itemId: string; qty: Qty; unitPrice: Money; lineTotal: Money }[];
  labour: { lineNo: number; fitterId: string; amount: Money }[];
  payments: { method: string; amount: Money }[];
}

/** An item as the invoice names it: the counter's code and name (with its size), unit, part number and rack. */
export interface SheetItem {
  code: string;
  name: string;
  unit: string | null;
  oem: string | null;
  rack: string | null;
}

export interface FindBillDetail {
  row: FindBillRow;
  /** This counter's own document, whole; null for another counter's bill. */
  document: AnySaleDocument | null;
  /** Its void on this counter. */
  voided: SaleVoidDocument | null;
  /** Another counter's bill as pulled; null for this counter's own. */
  summary: PulledBill | null;
  customer: FindBillCustomer | null;
  /** What came back since, by the original's line: pulled returns and this counter's own, voided ones left out. */
  since: { lineNo: number; qty: Qty; number: string; date: string }[];
  /** The returns made against it, in order. */
  returns: { number: string; date: string; total: Money; voided: boolean }[];
  /** Copies printed on this counter. */
  copiesHere: number;
  items: Record<string, SheetItem>;
}

export const FIND_BILL_LIMIT = 200;

const text = (v: unknown): string | null =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
const KINDS = new Set(['sale', 'return', 'exchange']);
const kindOf = (v: unknown): FindBillRow['kind'] => {
  const k = String(v);
  return KINDS.has(k) ? (k as FindBillRow['kind']) : 'sale';
};
const counterOf = (number: string) => number.split('-')[0] ?? number;

/** A bill found: this counter's document, or a pulled row. */
type Found = (
  | { source: 'local'; id: string; createdAt: string; document: AnySaleDocument }
  | { source: 'pulled'; id: string; createdAt: string; bill: Record<string, unknown> }
) & { replacedNumber?: string | null };

/** This counter's bills, voided ones too, newest first. */
const localDocuments = (db: SqlDb, where: string, params: (string | number)[]): AnySaleDocument[] =>
  db
    .selectObjects(
      `SELECT d.payload FROM local_documents d WHERE d.family = 'S' AND (${where})
       ORDER BY d.created_at DESC LIMIT 500`,
      params,
    )
    .map((r) => JSON.parse(String(r['payload'])) as AnySaleDocument);

const pulledBills = (db: SqlDb, where: string, params: (string | number)[]) =>
  db.selectObjects(
    `SELECT id, number, kind, status, business_date, created_at_device, customer_party_id, walkin_phone, total,
       return_of_id FROM bills WHERE deleted_at IS NULL AND (${where}) ORDER BY created_at_device DESC LIMIT 500`,
    params,
  );

function customerOf(db: SqlDb, id: string | null): FindBillCustomer | null {
  if (id === null) return null;
  const [c] = db.selectObjects(
    `SELECT c.id, c.code, c.name, c.phones, b.balance FROM customers c
     LEFT JOIN customer_balances b ON b.party_id = c.id AND b.deleted_at IS NULL WHERE c.id = ?`,
    [id],
  );
  if (c === undefined) return null;
  const phones = JSON.parse(String(c['phones'])) as unknown[];
  return {
    id,
    code: String(c['code']),
    name: String(c['name']),
    phone: phones.length > 0 ? String(phones[0]) : null,
    balance: c['balance'] === null || c['balance'] === undefined ? null : money(Number(c['balance'])),
  };
}

/** The customers a name, code or phone digits find. */
function customersMatching(db: SqlDb, q: string, phone: string | null): string[] {
  const word = /[A-Z]/.test(q) && q.length >= 2 ? q : null;
  if (word === null && phone === null) return [];
  return db
    .selectObjects('SELECT id, code, name, phones FROM customers WHERE deleted_at IS NULL')
    .filter((c) => {
      if (
        word !== null &&
        (String(c['code']).toUpperCase() === word || String(c['name']).toUpperCase().includes(word))
      )
        return true;
      return (
        phone !== null &&
        (JSON.parse(String(c['phones'])) as unknown[]).some((p) =>
          (normalizePhone(String(p)) ?? String(p).replace(/\D/g, '')).includes(phone),
        )
      );
    })
    .map((c) => String(c['id']));
}

const localVoided = (db: SqlDb, id: string) =>
  Number(
    db.selectValue(
      "SELECT count(*) FROM local_documents WHERE family = 'V' AND json_extract(payload, '$.saleId') = ?",
      [id],
    ),
  ) > 0;

/** Every sold line given back: Returned; some: Part returned; a voided bill: Voided. */
function statusOf(
  db: SqlDb,
  id: string,
  voided: boolean,
  lines: { lineNo: number; qty: number }[],
): FindBillStatus {
  if (voided) return 'voided';
  const sold = lines.filter((l) => l.qty > 0);
  if (sold.length === 0) return 'finalized';
  const back = returnedByLine(db, id);
  const taken = sold.map((l) => back.get(l.lineNo)?.qty ?? 0);
  if (sold.every((l, i) => taken[i]! >= l.qty)) return 'returned';
  return taken.some((x) => x > 0) ? 'part_returned' : 'finalized';
}

const paidByOf = (methods: string[]): string | null =>
  methods.length === 0 ? null : methods.length === 1 ? methods[0]! : 'split';

function pulledLines(db: SqlDb, id: string): PulledBill['lines'] {
  return db
    .selectObjects(
      `SELECT line_no, item_id, qty, unit_price, line_total FROM bill_lines
       WHERE document_id = ? AND deleted_at IS NULL ORDER BY line_no`,
      [id],
    )
    .map((l) => ({
      lineNo: Number(l['line_no']),
      itemId: String(l['item_id']),
      qty: qty(Number(l['qty'])),
      unitPrice: money(Number(l['unit_price'])),
      lineTotal: money(Number(l['line_total'])),
    }));
}

function pulledPayments(db: SqlDb, id: string): PulledBill['payments'] {
  return db
    .selectObjects(
      `SELECT m.code, p.amount FROM bill_payments p JOIN payment_methods m ON m.id = p.method_id
       WHERE p.document_id = ? AND p.deleted_at IS NULL AND p.amount <> 0 ORDER BY m.sort, p.id`,
      [id],
    )
    .map((p) => ({ method: String(p['code']), amount: money(Number(p['amount'])) }));
}

function rowOf(db: SqlDb, f: Found): FindBillRow {
  if (f.source === 'local') {
    const d = f.document;
    return {
      id: d.id,
      number: d.number,
      counter: counterOf(d.number),
      kind: d.kind,
      businessDate: d.businessDate,
      createdAt: d.createdAt,
      customer: customerOf(db, d.customerId),
      walkinPhone: d.walkinPhone,
      lines: d.lines.length,
      paidBy: paidByOf(d.payments.filter((p) => p.amount !== 0).map((p) => p.method)),
      total: d.amounts.total,
      status: statusOf(db, d.id, localVoided(db, d.id), d.lines),
      replacedNumber: f.replacedNumber ?? null,
    };
  }
  const b = f.bill;
  const id = String(b['id']);
  const number = String(b['number']);
  const lines = pulledLines(db, id);
  return {
    id,
    number,
    counter: counterOf(number),
    kind: kindOf(b['kind']),
    businessDate: String(b['business_date']),
    createdAt: String(b['created_at_device']),
    customer: customerOf(db, text(b['customer_party_id'])),
    walkinPhone: text(b['walkin_phone']),
    lines: lines.length,
    paidBy: paidByOf(pulledPayments(db, id).map((p) => p.method)),
    total: money(Number(b['total'])),
    status: statusOf(db, id, String(b['status']) === 'voided' || localVoided(db, id), lines),
    replacedNumber: f.replacedNumber ?? null,
  };
}

/** The bills a search finds (POS spec §21), newest first, at most 200; empty text: today's bills. */
export function findBillList(db: SqlDb, query: string, unit: Money, today: string): FindBillRow[] {
  const found = new Map<string, Found>();
  /** A bill corrected in the back office (W2-50) is listed as its current version, naming the number asked for. */
  const replaced = (id: string, number: string): boolean => {
    if (!isReplaced(db, id)) return false;
    const [b] = pulledBills(db, 'id = ?', [currentVersionId(db, id)]);
    if (b === undefined || String(b['status']) !== 'finalized') return true;
    const current = String(b['id']);
    const had = found.get(current);
    if (had === undefined || (had.replacedNumber ?? null) === null)
      found.set(current, {
        source: 'pulled',
        id: current,
        createdAt: String(b['created_at_device']),
        bill: b,
        replacedNumber: number,
      });
    return true;
  };
  const local = (where: string, params: (string | number)[]) => {
    for (const d of localDocuments(db, where, params))
      if (!replaced(d.id, d.number))
        found.set(d.id, { source: 'local', id: d.id, createdAt: d.createdAt, document: d });
  };
  const pulled = (where: string, params: (string | number)[]) => {
    for (const b of pulledBills(db, where, params)) {
      const id = String(b['id']);
      if (replaced(id, String(b['number']))) continue;
      // This counter's own document wins: it is whole, and has what isn't synced yet.
      if (!found.has(id))
        found.set(id, { source: 'pulled', id, createdAt: String(b['created_at_device']), bill: b });
    }
  };
  const both = (localWhere: string, pulledWhere: string, params: (string | number)[]) => {
    local(localWhere, params);
    pulled(pulledWhere, params);
  };

  const q = query.trim().toUpperCase();
  if (q === '') both('d.business_date = ?', 'business_date = ?', [today]);
  else {
    const r = readQuery(q, unit);
    if ('number' in r && r.number !== undefined) both('d.number = ?', 'number = ?', [r.number]);
    else if ('date' in r && r.date !== undefined) both('d.business_date = ?', 'business_date = ?', [r.date]);
    else {
      if ('numberEnd' in r && r.numberEnd) {
        const like = `${r.numberEnd.device ?? '%'}-S${r.numberEnd.seq.padStart(6, '0')}`;
        both('d.number LIKE ?', 'number LIKE ?', [like]);
      }
      const phone = 'phone' in r ? (r.phone ?? null) : null;
      for (const id of customersMatching(db, q, phone))
        both("json_extract(d.payload, '$.customerId') = ?", 'customer_party_id = ?', [id]);
      if (phone !== null)
        both("instr(json_extract(d.payload, '$.walkinPhone'), ?) > 0", 'instr(walkin_phone, ?) > 0', [phone]);
    }
  }
  return [...found.values()]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    .slice(0, FIND_BILL_LIMIT)
    .map((f) => rowOf(db, f));
}

function summaryOf(db: SqlDb, b: Record<string, unknown>): PulledBill {
  const id = String(b['id']);
  const returnOfId = text(b['return_of_id']);
  const [o] =
    returnOfId === null
      ? []
      : db.selectObjects('SELECT number, business_date FROM bills WHERE id = ? AND deleted_at IS NULL', [
          returnOfId,
        ]);
  return {
    id,
    number: String(b['number']),
    kind: kindOf(b['kind']),
    status: String(b['status']) === 'voided' ? 'voided' : 'finalized',
    businessDate: String(b['business_date']),
    createdAt: String(b['created_at_device']),
    customerId: text(b['customer_party_id']),
    walkinPhone: text(b['walkin_phone']),
    total: money(Number(b['total'])),
    returnOf: o === undefined ? null : { number: String(o['number']), date: String(o['business_date']) },
    lines: pulledLines(db, id),
    labour: db
      .selectObjects(
        `SELECT line_no, fitter_party_id, amount FROM bill_labour
         WHERE document_id = ? AND deleted_at IS NULL ORDER BY line_no`,
        [id],
      )
      .map((l) => ({
        lineNo: Number(l['line_no']),
        fitterId: String(l['fitter_party_id']),
        amount: money(Number(l['amount'])),
      })),
    payments: pulledPayments(db, id),
  };
}

function itemsOf(db: SqlDb, ids: string[]): Record<string, SheetItem> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return {};
  return Object.fromEntries(
    db
      .selectObjects(
        `SELECT i.id, i.code, i.name, i.variant, i.bin_location, u.code AS unit,
           (SELECT x.value FROM item_identifiers x WHERE x.item_id = i.id AND x.kind = 'oem' AND x.deleted_at IS NULL
            ORDER BY x.is_primary DESC, x.id LIMIT 1) AS oem
         FROM items i LEFT JOIN units u ON u.id = i.unit_id
         WHERE i.id IN (${unique.map(() => '?').join(', ')})`,
        unique,
      )
      .map((i) => [
        String(i['id']),
        {
          code: String(i['code']),
          // As the counter names it on the bill (the item's name, then its size).
          name: [text(i['name']), text(i['variant'])].filter(Boolean).join(' '),
          unit: text(i['unit']),
          oem: text(i['oem']),
          rack: text(i['bin_location']),
        },
      ]),
  );
}

/** The returns against a bill, pulled and this counter's own, oldest first, and what each took of its lines. */
function returnsOf(db: SqlDb, id: string): Pick<FindBillDetail, 'since' | 'returns'> {
  const returns: (FindBillDetail['returns'][number] & { at: string })[] = [];
  const since: (FindBillDetail['since'][number] & { at: string })[] = [];
  const seen = new Set<string>();
  for (const r of pulledBills(db, 'return_of_id = ?', [id])) {
    const rid = String(r['id']);
    seen.add(rid);
    const voided = String(r['status']) === 'voided' || localVoided(db, rid);
    const at = String(r['created_at_device']);
    const number = String(r['number']);
    const date = String(r['business_date']);
    returns.push({ number, date, total: money(Number(r['total'])), voided, at });
    if (voided) continue;
    for (const l of db.selectObjects(
      `SELECT o.line_no, r.qty FROM bill_lines r JOIN bill_lines o ON o.id = r.original_line_id
       WHERE r.document_id = ? AND r.deleted_at IS NULL ORDER BY r.line_no`,
      [rid],
    ))
      since.push({ lineNo: Number(l['line_no']), qty: qty(-Number(l['qty'])), number, date, at });
  }
  for (const d of localDocuments(db, "json_extract(d.payload, '$.returnOf.id') = ?", [id])) {
    if (seen.has(d.id) || d.version !== 2) continue;
    const voided = localVoided(db, d.id);
    returns.push({ number: d.number, date: d.businessDate, total: d.amounts.total, voided, at: d.createdAt });
    if (voided) continue;
    for (const l of d.lines)
      if ('returnOf' in l && l.returnOf !== null)
        since.push({
          lineNo: l.returnOf.lineNo,
          qty: qty(-Number(l.qty)),
          number: d.number,
          date: d.businessDate,
          at: d.createdAt,
        });
  }
  const order = <T extends { at: string; number: string }>(xs: T[]) =>
    xs.sort((a, b) => (a.at === b.at ? (a.number < b.number ? -1 : 1) : a.at < b.at ? -1 : 1));
  return {
    returns: order(returns).map((r) => ({
      number: r.number,
      date: r.date,
      total: r.total,
      voided: r.voided,
    })),
    since: order(since).map((x) => ({ lineNo: x.lineNo, qty: x.qty, number: x.number, date: x.date })),
  };
}

/** One bill for the invoice (POS spec §21): this counter's whole document, else the pulled summary; null if neither. */
export function findBillDetail(db: SqlDb, id: string): FindBillDetail | null {
  const [document] = localDocuments(db, 'd.id = ?', [id]);
  const [pulled] = document === undefined ? pulledBills(db, 'id = ?', [id]) : [];
  if (document === undefined && pulled === undefined) return null;
  const found: Found =
    document !== undefined
      ? { source: 'local', id, createdAt: document.createdAt, document }
      : { source: 'pulled', id, createdAt: String(pulled!['created_at_device']), bill: pulled! };
  const summary = pulled === undefined ? null : summaryOf(db, pulled);
  const row = rowOf(db, found);
  const lines = document?.lines ?? summary!.lines;
  return {
    row,
    document: document ?? null,
    voided: document === undefined ? null : voidOf(db, id),
    summary,
    customer: row.customer,
    ...returnsOf(db, id),
    copiesHere: Number(db.selectValue('SELECT count(*) FROM reprints WHERE document_id = ?', [id])),
    items: itemsOf(
      db,
      lines.map((l) => l.itemId),
    ),
  };
}
