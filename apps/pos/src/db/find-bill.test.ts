// @vitest-environment node
import {
  addReturn,
  emptyBill,
  money,
  qty,
  type Bill,
  type ReturnDocument,
  type SaleDocument,
  type Tender,
} from '@erp/domain';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { finalizeSale, recordReprint } from './checkout';
import { findBillDetail, findBillList, FIND_BILL_LIMIT } from './find-bill';
import { migrate } from './migrate';
import { applyPull, saveOpenBill, setDevice } from './repo';
import { returnableBill } from './returns';
import { wrapOo1, type SqlDb } from './sql';
import { voidBill } from './void';

// Find bill's list and bill (W2-49 plan part B, D-158, POS spec §21), on real SQLite: the branch's pulled 90-day bills
// and this counter's own documents, unsynced ones too, one row per bill; the search `F3` has, plus a customer's name
// or code; today's bills of every counter with nothing typed; each bill's counter, payment and status; and what the
// invoice needs of a bill: this counter's whole document, or the pulled summary, with the returns since.

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>;
let db: SqlDb;

const ID = (n: string) => `019a0000-0000-7000-8000-0000000000${n}`;
const SARA = ID('a1');
const KHAN = ID('f7');
const PADS = ID('c1');
const OIL = ID('c2');
const OTHER = ID('d2');
/** 14:15 in Karachi on 2026-11-12: today. */
const T0 = Date.parse('2026-11-12T09:15:00.000Z');
const TODAY = '2026-11-12';
const RS = money(100);
let n = 0;
const made = () => ({
  id: `019a3f6e-7b10-7c3a-9d2e-${String(++n).padStart(12, '0')}`,
  createdAtMs: T0 + n * 60_000,
  clientVersion: '0.10.0',
});

const row = (r: Record<string, unknown>) => ({ row_version: '1', deleted_at: null, ...r });
const method = (id: string, code: string, sort: number, isCash = false) =>
  row({ id, code, name: code, is_cash: isCash, requires_reference: false, is_active: true, sort });
const item = (id: string, code: string, name: string, variant: string | null, bin: string | null) =>
  row({
    id,
    code,
    name,
    category_id: null,
    brand_id: null,
    origin_id: null,
    unit_id: ID('81'),
    variant,
    spec: null,
    bin_location: bin,
    floor_price: null,
    tax_code_id: null,
    status: 'active',
  });
const bill = (r: {
  id: string;
  number: string;
  kind?: string;
  status?: string;
  day: string;
  at: string;
  customer?: string | null;
  phone?: string | null;
  total: number;
  returnOf?: string | null;
}) =>
  row({
    id: r.id,
    number: r.number,
    device_id: OTHER,
    kind: r.kind ?? 'sale',
    status: r.status ?? 'finalized',
    business_date: r.day,
    created_at_device: r.at,
    customer_party_id: r.customer ?? null,
    walkin_phone: r.phone ?? null,
    total: String(r.total),
    return_of_id: r.returnOf ?? null,
  });
const line = (
  id: string,
  doc: string,
  lineNo: number,
  itemId: string,
  q: string,
  price: number,
  total: number,
) =>
  row({
    id,
    document_id: doc,
    line_no: lineNo,
    item_id: itemId,
    qty: q,
    unit_price: String(price),
    line_total: String(total),
    original_line_id: null,
  });
const pay = (id: string, doc: string, methodId: string, amount: number) =>
  row({ id, document_id: doc, method_id: methodId, amount: String(amount) });

/**
 * Counter C03 with Sara. Pulled, all made on other counters: C02-S000412 today at 1 pm, two pads to a walk-in (phone
 * 0321-9876543) in cash, with Labour Charges by Rafiq; C01-S000100 today at 10 am, oil to Khan Motors, half cash, half
 * on account; C02-S000300 today, voided; C02-S000200 on 2 Nov.
 */
function ready() {
  setDevice(db, { deviceId: ID('d1'), tenantId: ID('f1'), branchId: ID('e1'), code: 'C03', kind: 'counter' });
  applyPull(
    db,
    {
      tenant: [
        row({
          id: ID('f1'),
          name: 'Delux Autos',
          timezone: 'Asia/Karachi',
          cash_rounding_increment: '100',
          currency_minor_units: 2,
          day_cutoff_hour: 4,
          return_window_days: 30,
        }),
      ],
      users: [
        row({
          id: SARA,
          username: 'sara',
          full_name: 'Sara',
          short_code: null,
          pin_verifier: 'v',
          pin_must_change: false,
          status: 'active',
        }),
      ],
      roles: [
        row({
          id: ID('r1'),
          name: 'r1',
          template_key: null,
          permissions: ['pos.sale.create', 'pos.return.create', 'pos.void'],
          limits: { maxDiscountBp: 10000, voidWindow: 'same_day_before_handover' },
        }),
      ],
      user_roles: [row({ id: ID('u1'), user_id: SARA, role_id: ID('r1'), branch_id: null })],
      payment_methods: [method(ID('m1'), 'cash', 1, true), method(ID('m7'), 'on_account', 7)],
      device: [row({ id: ID('d1'), code: 'C03', print_profile_id: null, status: 'active' })],
      price_tiers: [row({ id: ID('b1'), code: 'RETAIL', name: 'Retail', sort: 1, is_default: true })],
      units: [row({ id: ID('81'), code: 'PCS', name: 'Pieces', allows_fraction: false })],
      items: [
        item(PADS, 'BRPD001', 'BRAKE PADS', 'CIVIC', 'A-12'),
        item(OIL, 'OIL001', 'ENGINE OIL', null, null),
      ],
      item_identifiers: [
        row({
          id: ID('71'),
          item_id: PADS,
          kind: 'oem',
          value: '45022-S5A',
          normalized_value: '45022S5A',
          is_primary: true,
        }),
      ],
      item_prices: [row({ id: ID('61'), item_id: PADS, tier_id: ID('b1'), price: '450000' })],
      customers: [
        row({
          id: KHAN,
          code: 'C0042',
          name: 'Khan Motors',
          phones: ['0300-1234567'],
          city: 'Karachi',
          status: 'active',
        }),
      ],
      customer_accounts: [
        row({
          id: ID('c9'),
          party_id: KHAN,
          price_tier_id: ID('b1'),
          credit_allowed: true,
          credit_limit: '1000000',
          offline_daily_cap: '200000',
        }),
      ],
      customer_balances: [
        row({ party_id: KHAN, balance: '1250000', updated_at: '2026-11-12T08:00:00.000Z' }),
      ],
      fitters: [row({ id: ID('e7'), code: 'F01', name: 'Rafiq', status: 'active' })],
      bills: [
        bill({
          id: ID('b9'),
          number: 'C02-S000412',
          day: TODAY,
          at: '2026-11-12T08:00:00.000Z',
          phone: '03219876543',
          total: 910000,
        }),
        bill({
          id: ID('b1'),
          number: 'C01-S000100',
          day: TODAY,
          at: '2026-11-12T05:00:00.000Z',
          customer: KHAN,
          total: 200000,
        }),
        bill({
          id: ID('b3'),
          number: 'C02-S000300',
          status: 'voided',
          day: TODAY,
          at: '2026-11-12T06:00:00.000Z',
          total: 450000,
        }),
        bill({
          id: ID('b2'),
          number: 'C02-S000200',
          day: '2026-11-02',
          at: '2026-11-02T08:00:00.000Z',
          total: 450000,
        }),
      ],
      bill_lines: [
        line(ID('91'), ID('b9'), 1, PADS, '2.000', 435000, 860000),
        line(ID('92'), ID('b1'), 1, OIL, '1.000', 200000, 200000),
        line(ID('93'), ID('b3'), 1, PADS, '1.000', 450000, 450000),
        line(ID('94'), ID('b2'), 1, PADS, '1.000', 450000, 450000),
      ],
      bill_labour: [
        row({
          id: ID('31'),
          document_id: ID('b9'),
          line_no: 2,
          fitter_party_id: ID('e7'),
          amount: '50000',
          original_labour_line_id: null,
        }),
      ],
      bill_payments: [
        pay(ID('41'), ID('b9'), ID('m1'), 910000),
        pay(ID('42'), ID('b1'), ID('m1'), 100000),
        pay(ID('43'), ID('b1'), ID('m7'), 100000),
        pay(ID('44'), ID('b3'), ID('m1'), 450000),
        pay(ID('45'), ID('b2'), ID('m1'), 450000),
      ],
    },
    'cursor',
  );
}

/** Another counter's return of `units` pads of C02-S000412, pulled. */
function pulledReturn(units: number, idn = '88', numberEnd = '420') {
  applyPull(
    db,
    {
      bills: [
        bill({
          id: ID(idn),
          number: `C02-S000${numberEnd}`,
          kind: 'return',
          day: TODAY,
          at: '2026-11-12T08:30:00.000Z',
          phone: '03219876543',
          total: -units * 430000,
          returnOf: ID('b9'),
        }),
      ],
      bill_lines: [
        row({
          id: ID(`${idn.slice(0, 1)}9`),
          document_id: ID(idn),
          line_no: 1,
          item_id: PADS,
          qty: `-${units}.000`,
          unit_price: '430000',
          line_total: String(-units * 430000),
          original_line_id: ID('91'),
        }),
      ],
      bill_payments: [pay(ID(`${idn.slice(0, 1)}6`), ID(idn), ID('m1'), -units * 430000)],
    },
    `cursor-${idn}`,
  );
}

const cash = (amount: number): Tender => ({
  payments: [{ method: 'cash', amount: money(amount), reference: null }],
  cashReceived: null,
});

/** One pad sold on this counter, to Khan Motors or a walk-in, in cash. */
function sell(customer = false): SaleDocument {
  saveOpenBill(db, SARA, {
    version: 1,
    bill: {
      ...emptyBill(SARA, ID('b1')),
      lines: [
        {
          id: 'l1',
          itemId: PADS,
          qty: qty(1000),
          allowsFraction: false,
          list: money(450000),
          floor: null,
          unitPrice: money(450000),
          approval: null,
        },
      ],
    },
    items: { [PADS]: { code: 'BRPD001', name: 'BRAKE PADS', variant: 'CIVIC', spec: null } },
    customer: customer ? { id: KHAN, code: 'C0042', name: 'Khan Motors' } : null,
  });
  return finalizeSale(db, {
    userId: SARA,
    ...made(),
    tender: cash(450000),
    offline: false,
    creditApproval: null,
  }).document as SaleDocument;
}

/** This counter returns the whole of `billId`'s line 1. */
function returnAll(billId: string): ReturnDocument {
  const original = returnableBill(db, billId)!;
  const l = original.lines[0]!;
  const b: Bill = addReturn(emptyBill(SARA, ID('b1')), {
    source: {
      kind: 'bill',
      id: original.id,
      number: original.number,
      businessDate: original.businessDate,
      customerId: original.customerId,
    },
    lines: [
      {
        id: 'r1',
        itemId: l.itemId,
        qty: qty(l.qty - l.returned.qty),
        allowsFraction: false,
        reason: 'wrong_part',
        note: null,
        condition: 'resellable',
        original: { line: l, returned: l.returned },
        price: null,
        suggested: null,
      },
    ],
    needs: [],
    approval: null,
  });
  saveOpenBill(db, SARA, { version: 1, bill: b, items: {}, customer: null });
  const refund = -(b.returns?.lines ?? []).reduce((s, x) => s + x.refund, 0);
  return finalizeSale(db, {
    userId: SARA,
    ...made(),
    tender: cash(refund),
    offline: false,
    creditApproval: null,
  }).document as ReturnDocument;
}

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});

beforeEach(() => {
  db = wrapOo1(new sqlite3.oo1.DB(':memory:'));
  migrate(db);
  ready();
});

const list = (query: string) => findBillList(db, query, RS, TODAY);
const numbers = (query: string) => list(query).map((b) => b.number);

describe('the list (POS spec §21)', () => {
  it("with nothing typed: today's bills of every counter and this counter's own, newest first", () => {
    const own = sell();
    expect(numbers('')).toEqual([own.number, 'C02-S000412', 'C02-S000300', 'C01-S000100']);
    expect(numbers('  ')).toEqual(numbers(''));
  });

  it('one row per bill: this counter’s bill once, pulled back or not', () => {
    const own = sell();
    applyPull(
      db,
      {
        bills: [
          {
            ...bill({ id: own.id, number: own.number, day: TODAY, at: own.createdAt, total: 450000 }),
            device_id: ID('d1'),
          },
        ],
        bill_lines: [line(ID('99'), own.id, 1, PADS, '1.000', 450000, 450000)],
      },
      'cursor-own',
    );
    expect(numbers('').filter((x) => x === own.number)).toHaveLength(1);
  });

  it('finds by number, its end, a scanned code, a date, a phone, and a customer’s name or code', () => {
    expect(numbers('C02-S000412')).toEqual(['C02-S000412']);
    expect(numbers('c02-s000412')).toEqual(['C02-S000412']);
    expect(numbers('412')).toEqual(['C02-S000412']);
    expect(numbers('C02-S000412 9100')).toEqual(['C02-S000412']);
    expect(numbers('2026-11-02')).toEqual(['C02-S000200']);
    expect(numbers('2/11/2026')).toEqual(['C02-S000200']);
    expect(numbers('9876543')).toEqual(['C02-S000412']);
    expect(numbers('0300 1234567')).toEqual(['C01-S000100']);
    expect(numbers('khan')).toEqual(['C01-S000100']);
    expect(numbers('C0042')).toEqual(['C01-S000100']);
    expect(numbers('nobody')).toEqual([]);
  });

  it('keeps voided bills, and gives each its counter, customer, lines, payment and total', () => {
    const own = sell(true);
    const rows = list('');
    expect(rows.find((r) => r.number === 'C02-S000300')!.status).toBe('voided');
    expect(rows.find((r) => r.number === 'C02-S000412')).toMatchObject({
      counter: 'C02',
      kind: 'sale',
      customer: null,
      walkinPhone: '03219876543',
      lines: 1,
      paidBy: 'cash',
      total: 910000,
      status: 'finalized',
    });
    expect(rows.find((r) => r.number === 'C01-S000100')).toMatchObject({
      counter: 'C01',
      customer: { code: 'C0042', name: 'Khan Motors', phone: '0300-1234567' },
      paidBy: 'split',
    });
    expect(rows.find((r) => r.number === own.number)).toMatchObject({
      counter: 'C03',
      customer: { code: 'C0042', name: 'Khan Motors' },
      paidBy: 'cash',
      total: 450000,
    });
  });

  it("is Part returned, then Returned, from the pulled returns and this counter's own unsynced ones", () => {
    const status = () => list('C02-S000412')[0]!.status;
    pulledReturn(1);
    expect(status()).toBe('part_returned');
    returnAll(ID('b9'));
    expect(status()).toBe('returned');
  });

  it('is Voided for a bill this counter voided, before the void reaches the server', () => {
    const own = sell();
    voidBill(db, {
      ...made(),
      userId: SARA,
      approverId: SARA,
      saleId: own.id,
      reason: 'duplicate_bill',
      note: null,
      deskStatus: 'pending',
      answers: {},
    });
    expect(list(own.number)[0]!.status).toBe('voided');
  });

  it(`stops at ${FIND_BILL_LIMIT} bills`, () => {
    const many = Array.from({ length: FIND_BILL_LIMIT + 5 }, (_, i) =>
      bill({
        id: `019a0000-0000-7000-8000-1${String(i).padStart(11, '0')}`,
        number: `C02-S1${String(i).padStart(5, '0')}`,
        day: TODAY,
        at: `2026-11-12T0${Math.floor(i / 60) % 10}:${String(i % 60).padStart(2, '0')}:00.000Z`,
        total: 1000,
      }),
    );
    applyPull(db, { bills: many }, 'cursor-many');
    expect(list('')).toHaveLength(FIND_BILL_LIMIT);
  });
});

// W2-50 (D-159): a bill corrected in the back office (-1, then -2) is one bill: its current version.
describe('a corrected bill', () => {
  const correct = () =>
    applyPull(
      db,
      {
        bills: [
          bill({
            id: ID('b9'),
            number: 'C02-S000412',
            status: 'replaced',
            day: TODAY,
            at: '2026-11-12T08:00:00.000Z',
            phone: '03219876543',
            total: 910000,
          }),
          {
            ...bill({
              id: ID('c1'),
              number: 'C02-S000412-1',
              status: 'replaced',
              day: TODAY,
              at: '2026-11-12T09:00:00.000Z',
              phone: '03219876543',
              total: 950000,
            }),
            replaces_id: ID('b9'),
          },
          {
            ...bill({
              id: ID('c2'),
              number: 'C02-S000412-2',
              day: TODAY,
              at: '2026-11-12T09:30:00.000Z',
              phone: '03219876543',
              total: 970000,
            }),
            replaces_id: ID('c1'),
          },
        ],
      },
      'cursor-c',
    );

  it('is listed once, as its current version', () => {
    correct();
    expect(numbers('').filter((n) => n.startsWith('C02-S000412'))).toEqual(['C02-S000412-2']);
    expect(list('C02-S000412-2')[0]).toMatchObject({
      total: 970000,
      status: 'finalized',
      replacedNumber: null,
    });
  });

  it('is found by an old number or its scanned code as the current version, saying which was asked for', () => {
    correct();
    for (const [q, asked] of [
      ['C02-S000412', 'C02-S000412'],
      ['C02-S000412 9100', 'C02-S000412'],
      ['C02-S000412-1', 'C02-S000412-1'],
    ])
      expect(list(q!).map((r) => [r.number, r.replacedNumber])).toEqual([['C02-S000412-2', asked]]);
    expect(list('412').map((r) => r.number)).toEqual(['C02-S000412-2']);
  });
});

describe('one bill, for the invoice', () => {
  it("is this counter's whole document, with its void", () => {
    const own = sell(true);
    const d = findBillDetail(db, own.id)!;
    expect(d.document).toEqual(own);
    expect(d.summary).toBeNull();
    expect(d.voided).toBeNull();
    expect(d.row.counter).toBe('C03');
    expect(d.customer).toEqual({
      id: KHAN,
      code: 'C0042',
      name: 'Khan Motors',
      phone: '0300-1234567',
      balance: 1250000,
    });
  });

  it("is the pulled summary of another counter's bill, with its Labour Charges and payments", () => {
    const d = findBillDetail(db, ID('b9'))!;
    expect(d.document).toBeNull();
    expect(d.summary).toMatchObject({
      number: 'C02-S000412',
      kind: 'sale',
      status: 'finalized',
      createdAt: '2026-11-12T08:00:00.000Z',
      walkinPhone: '03219876543',
      total: 910000,
      returnOf: null,
      lines: [{ lineNo: 1, itemId: PADS, qty: 2000, unitPrice: 435000, lineTotal: 860000 }],
      labour: [{ lineNo: 2, fitterId: ID('e7'), amount: 50000 }],
      payments: [{ method: 'cash', amount: 910000 }],
    });
    expect(d.customer).toBeNull();
  });

  it('names each item as the counter does, with its unit, part number and rack', () => {
    expect(findBillDetail(db, ID('b9'))!.items).toEqual({
      [PADS]: { code: 'BRPD001', name: 'BRAKE PADS CIVIC', unit: 'PCS', oem: '45022-S5A', rack: 'A-12' },
    });
  });

  it('has the returns since, by line, pulled and this counter’s own, and the copies printed here', () => {
    pulledReturn(1);
    const mine = returnAll(ID('b9'));
    recordReprint(db, {
      documentId: ID('b9'),
      number: 'C02-S000412',
      userId: SARA,
      at: '2026-11-12T10:00:00.000Z',
    });
    const d = findBillDetail(db, ID('b9'))!;
    expect(d.row.status).toBe('returned');
    expect(d.returns.map((r) => [r.number, r.total, r.voided])).toEqual([
      ['C02-S000420', -430000, false],
      [mine.number, mine.amounts.total, false],
    ]);
    expect(d.since).toEqual([
      { lineNo: 1, qty: 1000, number: 'C02-S000420', date: TODAY },
      { lineNo: 1, qty: 1000, number: mine.number, date: TODAY },
    ]);
    expect(d.copiesHere).toBe(1);
  });

  it("is a return's bill it came from, and null for a bill the counter doesn't have", () => {
    pulledReturn(1);
    expect(findBillDetail(db, ID('88'))!.summary!.returnOf).toEqual({ number: 'C02-S000412', date: TODAY });
    expect(findBillDetail(db, ID('77'))).toBeNull();
  });
});
