import {
  money,
  normalizePhone,
  qty,
  replacedNumber,
  type AnySaleDocument,
  type Money,
  type Qty,
  type SaleVoidDocument,
} from '@erp/domain';

import {
  daysOf,
  FIND_BILL_PAGE,
  isExact,
  periodFor,
  readQuery,
  type BillColumn,
  type BillSort,
  type FindPeriod,
} from '../search/bill-query';
import { sortRows } from '../search/sort';
import { returnedByLine } from './returns';
import type { SqlDb } from './sql';
import { corrections } from './versions';
import { voidOf } from './void';

// Find bill (W2-49 plan part B, D-158, POS spec §21): any counter's bill of the branch, read from what the counter
// has: the branch's pulled 90-day bills (SYN-01, W1-13) and its own documents, the unsynced ones too, one row per bill.
// The search is `F3`'s (`readQuery`), keeping voided bills, plus a customer's name or code; with nothing typed, the bills
// of a period: today's unless another is chosen (W2-76, D-185). Runs in the database worker. Phones are never written to
// the diagnostic log.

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
  /** The number of the version this one replaces, for a bill corrected in the back office (W2-50, D-159); else null. */
  replaces: string | null;
}

/** What Find bill asks for: what is typed, the period chosen (null: none yet) and the order. */
export interface FindBillAsk {
  text: string;
  period: FindPeriod | null;
  sort: BillSort;
}

/** Every bill found, in order, by its id; the first `FIND_BILL_PAGE` in full, the rest from `findBillRows`. */
export interface FoundBills {
  /** The business date the periods were counted from; empty until the counter is set up. */
  today: string;
  ids: string[];
  rows: FindBillRow[];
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

const text = (v: unknown): string | null =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
const KINDS = new Set(['sale', 'return', 'exchange']);
const kindOf = (v: unknown): FindBillRow['kind'] => {
  const k = String(v);
  return KINDS.has(k) ? (k as FindBillRow['kind']) : 'sale';
};
const counterOf = (number: string) => number.split('-')[0] ?? number;

/** A bill found: this counter's document, or a pulled row. */
type Found =
  { source: 'local'; document: AnySaleDocument } | { source: 'pulled'; bill: Record<string, unknown> };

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

/** Of these bills, the ones anything came back from: on the pulled returns, and on this counter's own. */
function returnedFrom(db: SqlDb, ids: readonly string[]): Set<string> {
  const all = JSON.stringify(ids);
  return new Set(
    db
      .selectObjects(
        `SELECT o.document_id AS id FROM bill_lines o JOIN bill_lines r ON r.original_line_id = o.id
         WHERE o.document_id IN (SELECT value FROM json_each(?))
         UNION
         SELECT json_extract(d.payload, '$.returnOf.id') FROM local_documents d WHERE d.family = 'S'
           AND json_extract(d.payload, '$.returnOf.id') IN (SELECT value FROM json_each(?))`,
        [all, all],
      )
      .map((r) => String(r['id'])),
  );
}

/** Every sold line given back: Returned; some: Part returned; a voided bill: Voided. */
function statusOf(
  db: SqlDb,
  id: string,
  voided: boolean,
  lines: { lineNo: number; qty: number }[],
  returned: ReadonlySet<string>,
): FindBillStatus {
  if (voided) return 'voided';
  if (!returned.has(id)) return 'finalized';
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

/** `returned`: the bills anything came back from (`returnedFrom`), asked for once for all the rows. */
function rowOf(db: SqlDb, f: Found, returned: ReadonlySet<string>): FindBillRow {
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
      status: statusOf(db, d.id, localVoided(db, d.id), d.lines, returned),
      replaces: null,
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
    status: statusOf(db, id, String(b['status']) === 'voided' || localVoided(db, id), lines, returned),
    replaces: replacedNumber(number),
  };
}

/** What a column is sorted by: of a pulled bill `b`, and of this counter's own document `d`. */
const SORTED_BY: Record<BillColumn, { pulled: string; local: string; params?: 'split' }> = {
  number: { pulled: 'b.number', local: 'd.number' },
  // The time of the sale, which a corrected bill has from its first version.
  when: { pulled: 'NULL', local: 'NULL' },
  customer: {
    pulled: '(SELECT c.name FROM customers c WHERE c.id = b.customer_party_id)',
    local: "(SELECT c.name FROM customers c WHERE c.id = json_extract(d.payload, '$.customerId'))",
  },
  lines: {
    pulled: '(SELECT count(*) FROM bill_lines l WHERE l.document_id = b.id AND l.deleted_at IS NULL)',
    local: "json_array_length(d.payload, '$.lines')",
  },
  // As the row says it (`paidByOf`): the method's name, *Split* for more than one, nothing when nothing was paid.
  paidBy: {
    pulled: `(SELECT CASE count(*) WHEN 0 THEN NULL WHEN 1 THEN max(m.name) ELSE ? END
      FROM bill_payments p JOIN payment_methods m ON m.id = p.method_id
      WHERE p.document_id = b.id AND p.deleted_at IS NULL AND p.amount <> 0)`,
    local: `(SELECT CASE count(*) WHEN 0 THEN NULL
        WHEN 1 THEN max(coalesce(m.name, json_extract(p.value, '$.method'))) ELSE ? END
      FROM json_each(d.payload, '$.payments') p
      LEFT JOIN payment_methods m ON m.code = json_extract(p.value, '$.method')
      WHERE json_extract(p.value, '$.amount') <> 0)`,
    params: 'split',
  },
  total: { pulled: 'b.total', local: "json_extract(d.payload, '$.amounts.total')" },
};

/** One thing to look for: in this counter's documents `d` and in the pulled bills `b`, with the same values. */
interface Where {
  local: string;
  pulled: string;
  params: (string | number)[];
}

/** What a search looks for (POS spec §21); any of them finds a bill. */
function wheres(db: SqlDb, text: string, unit: Money): Where[] {
  const q = text.trim().toUpperCase();
  const r = readQuery(q, unit);
  if ('number' in r && r.number !== undefined)
    return [{ local: 'd.number = ?', pulled: 'b.number = ?', params: [r.number] }];
  if ('date' in r && r.date !== undefined)
    return [{ local: 'd.business_date = ?', pulled: 'b.business_date = ?', params: [r.date] }];
  const out: Where[] = [];
  if ('numberEnd' in r && r.numberEnd) {
    const like = `${r.numberEnd.device ?? '%'}-S${r.numberEnd.seq.padStart(6, '0')}`;
    out.push({ local: 'd.number LIKE ?', pulled: 'b.number LIKE ?', params: [like] });
  }
  const phone = 'phone' in r ? (r.phone ?? null) : null;
  const customers = customersMatching(db, q, phone);
  if (customers.length > 0)
    out.push({
      local: "json_extract(d.payload, '$.customerId') IN (SELECT value FROM json_each(?))",
      pulled: 'b.customer_party_id IN (SELECT value FROM json_each(?))',
      params: [JSON.stringify(customers)],
    });
  if (phone !== null)
    out.push({
      local: "instr(json_extract(d.payload, '$.walkinPhone'), ?) > 0",
      pulled: 'instr(b.walkin_phone, ?) > 0',
      params: [phone],
    });
  return out;
}

/** A bill of the list, before its row is read: when it was sold, and what it is sorted by. */
interface Listed {
  id: string;
  day: string;
  at: string;
  value: string | number | null;
}

/**
 * The bills a search or a period finds (POS spec §21, D-185), one entry a bill, all of them counted. Each source is asked
 * once for the whole period, not a few times for each bill: a month of 4,400 bills takes 0.06 s in place of 0.6 s.
 * A bill corrected in the back office (W2-50) is listed as its current version, on the day and at the time it was sold
 * (owner, 1 Jan 2027); any of its numbers finds it.
 */
export function findBillList(
  db: SqlDb,
  { text, period, sort }: FindBillAsk,
  { unit, today, split }: { unit: Money; today: string; split: string },
): FoundBills {
  if (today === '') return { today, ids: [], rows: [] };
  const days = daysOf(periodFor(text, period, unit), today);
  const nothingTyped = text.trim() === '';
  const between = { local: 'd.business_date BETWEEN ? AND ?', pulled: 'b.business_date BETWEEN ? AND ?' };
  const looked = nothingTyped ? [{ ...between, params: [days.from, days.to] }] : wheres(db, text, unit);

  const key = SORTED_BY[sort.by];
  const keyParams = key.params === 'split' ? [split] : [];
  const corrected = corrections(db);
  const found = new Map<string, Listed>();
  /** Bills found as an older version: their current one is looked up after. */
  const current = new Set<string>();
  const take = (r: Record<string, unknown>) => {
    const id = String(r['id']);
    const now = corrected.get(id);
    if (now !== undefined && now.current !== id) return void current.add(now.current);
    // Corrected, and its newest version isn't here yet.
    if (r['status'] === 'replaced' || found.has(id)) return;
    const value = r['value'];
    found.set(id, {
      id,
      day: now?.day ?? String(r['day']),
      at: now?.at ?? String(r['at']),
      value: typeof value === 'number' || typeof value === 'string' ? value : null,
    });
  };
  const pulled = (where: string, params: (string | number)[]) => {
    for (const r of db.selectObjects(
      `SELECT b.id, b.status, b.business_date AS day, b.created_at_device AS at, ${key.pulled} AS value
       FROM bills b WHERE b.deleted_at IS NULL AND (${where})`,
      [...keyParams, ...params],
    ))
      take(r);
  };
  if (looked.length > 0) {
    const params = looked.flatMap((w) => w.params);
    // This counter's own document wins: it is whole, and the server may not have it yet.
    for (const r of db.selectObjects(
      `SELECT d.id, d.business_date AS day, d.created_at AS at, ${key.local} AS value,
         (SELECT b.status FROM bills b WHERE b.id = d.id AND b.deleted_at IS NULL) AS status
       FROM local_documents d WHERE d.family = 'S' AND (${looked.map((w) => w.local).join(' OR ')})`,
      [...keyParams, ...params],
    ))
      take(r);
    pulled(looked.map((w) => w.pulled).join(' OR '), params);
    if (current.size > 0) pulled('b.id IN (SELECT value FROM json_each(?))', [JSON.stringify([...current])]);
  }

  // A number or a date was looked for everywhere; the rest is of the period, by the day it was sold.
  const within = nothingTyped || !isExact(text, unit) ? days : dateOf(text, unit);
  const inPeriod = [...found.values()].filter(
    (b) => within === null || (b.day >= within.from && b.day <= within.to),
  );
  const newest = inPeriod.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const listed =
    sort.by === 'when' ? (sort.up ? newest.reverse() : newest) : sortRows(newest, (b) => b.value, sort.up);
  const ids = listed.map((b) => b.id);
  return { today, ids, rows: findBillRows(db, ids.slice(0, FIND_BILL_PAGE)) };
}

/** A typed date as its day; null for a number. A corrected bill is found on the day it was sold, not the other one. */
function dateOf(text: string, unit: Money): { from: string; to: string } | null {
  const r = readQuery(text, unit);
  return 'date' in r && r.date !== undefined ? { from: r.date, to: r.date } : null;
}

/** Bills of the list in full, in the order asked for; one that is gone meanwhile is left out. */
export function findBillRows(db: SqlDb, ids: readonly string[]): FindBillRow[] {
  const corrected = corrections(db);
  const returned = returnedFrom(db, ids);
  return ids.flatMap((id) => {
    const found = foundById(db, id);
    if (found === null) return [];
    const row = rowOf(db, found, returned);
    const sold = corrected.get(id);
    return [sold === undefined ? row : { ...row, businessDate: sold.day, createdAt: sold.at }];
  });
}

/** This counter's whole document, else the pulled bill. */
function foundById(db: SqlDb, id: string): Found | null {
  const [document] = localDocuments(db, 'd.id = ?', [id]);
  if (document !== undefined) return { source: 'local', document };
  const [bill] = pulledBills(db, 'id = ?', [id]);
  return bill === undefined ? null : { source: 'pulled', bill };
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
  const found = foundById(db, id);
  if (found === null) return null;
  const document = found.source === 'local' ? found.document : undefined;
  const summary = found.source === 'pulled' ? summaryOf(db, found.bill) : null;
  const row = rowOf(db, found, returnedFrom(db, [id]));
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
