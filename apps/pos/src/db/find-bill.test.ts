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

import { FIND_BILL_PAGE, NEWEST } from '../search/bill-query';
import { finalizeSale, recordReprint } from './checkout';
import { findBillDetail, findBillList, findBillRows, type FindBillAsk } from './find-bill';
import { migrate } from './migrate';
import { applyPull, saveOpenBill, setDevice } from './repo';
import { returnableBill } from './returns';
import { wrapOo1, type SqlDb } from './sql';
import { voidBill } from './void';

// Find bill's list and bill (W2-49 plan part B, D-158, POS spec §21), on real SQLite: the branch's pulled 90-day bills
// and this counter's own documents, unsynced ones too, one row per bill; the search `F3` has, plus a customer's name
// or code; today's bills of every counter with nothing typed; each bill's counter, payment and status; and what the
// invoice needs of a bill: this counter's whole document, or the pulled summary, with the returns since.
// W2-76 part B (D-185): a period's bills, all of them counted, in the order asked for, 100 read at a time.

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

const find = (ask: Partial<FindBillAsk> = {}, today = TODAY) =>
  findBillList(db, { text: '', period: null, sort: NEWEST, ...ask }, { unit: RS, today, split: 'Split' });
const list = (text: string, over: Partial<FindBillAsk> = {}) => find({ text, ...over }).rows;
const numbers = (text: string, over: Partial<FindBillAsk> = {}) => list(text, over).map((b) => b.number);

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

  it('a day of 300 bills is counted whole; the first 100 come in full, and the rest by their ids', () => {
    applyPull(
      db,
      {
        bills: Array.from({ length: 300 }, (_, i) =>
          bill({
            id: `019a0000-0000-7000-8000-1${String(i).padStart(11, '0')}`,
            number: `C02-S1${String(i).padStart(5, '0')}`,
            day: TODAY,
            at: new Date(Date.parse('2026-11-12T06:30:00.000Z') + i * 1000).toISOString(),
            total: 1000,
          }),
        ),
      },
      'cursor-many',
    );
    const found = find();
    // With the three of `ready()`.
    expect(found.ids).toHaveLength(303);
    expect(new Set(found.ids).size).toBe(303);
    expect(found.rows).toHaveLength(FIND_BILL_PAGE);
    expect(found.rows.map((r) => r.id)).toEqual(found.ids.slice(0, FIND_BILL_PAGE));
    const more = findBillRows(db, found.ids.slice(FIND_BILL_PAGE, 2 * FIND_BILL_PAGE));
    expect(more.map((r) => r.id)).toEqual(found.ids.slice(FIND_BILL_PAGE, 2 * FIND_BILL_PAGE));
    expect(findBillRows(db, found.ids.slice(-1))[0]!.number).toBe('C01-S000100');
    // A bill that went meanwhile is left out, and nothing else moves.
    expect(findBillRows(db, [ID('77'), ID('b1')]).map((r) => r.number)).toEqual(['C01-S000100']);
  });
});

// W2-76 (D-185): the owner asked for yesterday's, this week's and last month's bills.
describe('the periods', () => {
  /** One bill at noon in Karachi, or at `at`, on another counter. */
  const sold = (idn: string, number: string, day: string, over: Partial<Parameters<typeof bill>[0]> = {}) =>
    bill({ id: ID(idn), number, day, at: `${day}T07:00:00.000Z`, total: 1000, ...over });
  const days = () =>
    applyPull(
      db,
      {
        bills: [
          sold('11', 'C02-S000011', '2026-11-11'),
          // Monday, and the Sunday before it.
          sold('12', 'C02-S000012', '2026-11-09'),
          sold('13', 'C02-S000013', '2026-11-08'),
          sold('14', 'C02-S000014', '2026-11-01'),
          sold('15', 'C02-S000015', '2026-10-31'),
          sold('16', 'C02-S000016', '2026-10-01'),
          sold('17', 'C02-S000017', '2026-09-30', { customer: KHAN }),
          // The first of the 90 days, and the day before it.
          sold('18', 'C02-S000018', '2026-08-15'),
          sold('19', 'C02-S000019', '2026-08-14'),
        ],
      },
      'cursor-days',
    );

  it('each from its first day to its last', () => {
    days();
    const ends = (period: FindBillAsk['period']) => {
      const all = numbers('', { period });
      return [all.length, all[0], all.at(-1)];
    };
    expect(ends('today')).toEqual([3, 'C02-S000412', 'C01-S000100']);
    expect(ends('yesterday')).toEqual([1, 'C02-S000011', 'C02-S000011']);
    expect(ends('thisWeek')).toEqual([5, 'C02-S000412', 'C02-S000012']);
    // With C02-S000200 of 2 Nov.
    expect(ends('thisMonth')).toEqual([8, 'C02-S000412', 'C02-S000014']);
    expect(ends('lastMonth')).toEqual([2, 'C02-S000015', 'C02-S000016']);
    expect(ends('last90')).toEqual([12, 'C02-S000412', 'C02-S000018']);
  });

  it('a bill made after midnight, before the cut-off hour, is of the day before', () => {
    applyPull(
      db,
      { bills: [sold('21', 'C02-S000021', '2026-11-11', { at: '2026-11-11T20:30:00.000Z' })] },
      'cursor-night',
    );
    // 1:30 am on 12 Nov in Karachi.
    expect(numbers('', { period: 'yesterday' })).toEqual(['C02-S000021']);
    expect(numbers('')).not.toContain('C02-S000021');
  });

  it("has this counter's bills the server doesn't have yet, in every period they are in", () => {
    days();
    const own = sell();
    for (const period of ['today', 'thisWeek', 'thisMonth', 'last90'] as const)
      expect(numbers('', { period })[0]).toBe(own.number);
    for (const period of ['yesterday', 'lastMonth'] as const)
      expect(numbers('', { period })).not.toContain(own.number);
  });

  it('a number, a scan and a date are found whatever is chosen; a name only in the chosen period', () => {
    days();
    for (const q of ['C02-S000200', 'C02-S000200 4500', '200', '2/11/2026'])
      expect(numbers(q, { period: 'yesterday' })).toEqual(['C02-S000200']);
    expect(numbers('khan', { period: 'today' })).toEqual(['C01-S000100']);
    expect(numbers('khan', { period: 'yesterday' })).toEqual([]);
    expect(numbers('khan', { period: 'lastMonth' })).toEqual([]);
    expect(numbers('khan')).toEqual(['C01-S000100', 'C02-S000017']);
    expect(numbers('9876543', { period: 'yesterday' })).toEqual([]);
  });

  it('says which day is today, for the dates of the buttons; a counter not set up yet has nothing', () => {
    expect(find().today).toBe(TODAY);
    expect(find({ period: 'lastMonth' }, '')).toEqual({ today: '', ids: [], rows: [] });
  });
});

describe('the order', () => {
  /** Five bills: C01-S000100 (Khan Motors, half on account) and four more, with a second customer. */
  const five = () => {
    const ALI = ID('f8');
    applyPull(
      db,
      {
        customers: [
          row({ id: ALI, code: 'C0007', name: 'ali autos', phones: [], city: null, status: 'active' }),
        ],
        bills: [
          bill({
            id: ID('51'),
            number: 'C02-S000099',
            day: TODAY,
            at: '2026-11-12T08:10:00.000Z',
            customer: ALI,
            total: 200000,
          }),
          // An even exchange: nothing was paid.
          bill({
            id: ID('52'),
            number: 'C01-S000101',
            kind: 'exchange',
            day: TODAY,
            at: '2026-11-12T08:20:00.000Z',
            total: 0,
          }),
        ],
        bill_lines: [
          line(ID('53'), ID('51'), 1, PADS, '1.000', 100000, 100000),
          line(ID('54'), ID('51'), 2, OIL, '1.000', 100000, 100000),
          line(ID('55'), ID('52'), 1, PADS, '1.000', 450000, 450000),
          line(ID('56'), ID('52'), 2, PADS, '-1.000', 450000, -450000),
        ],
        bill_payments: [pay(ID('57'), ID('51'), ID('m7'), 200000)],
      },
      'cursor-five',
    );
  };
  const by = (column: FindBillAsk['sort']['by'], up: boolean) =>
    numbers('', { sort: { by: column, up } }).map((x) => x.replace('-S000', ' '));

  it('by each column both ways; equal bills stay newest first, and what has no value is last', () => {
    five();
    expect(by('when', false)).toEqual(['C01 101', 'C02 099', 'C02 412', 'C02 300', 'C01 100']);
    expect(by('when', true)).toEqual(['C01 100', 'C02 300', 'C02 412', 'C02 099', 'C01 101']);
    expect(by('number', true)).toEqual(['C01 100', 'C01 101', 'C02 099', 'C02 300', 'C02 412']);
    expect(by('number', false)).toEqual(['C02 412', 'C02 300', 'C02 099', 'C01 101', 'C01 100']);
    // Walk-ins after the names, both ways; small letters as capital ones.
    expect(by('customer', true)).toEqual(['C02 099', 'C01 100', 'C01 101', 'C02 412', 'C02 300']);
    expect(by('customer', false)).toEqual(['C01 100', 'C02 099', 'C01 101', 'C02 412', 'C02 300']);
    expect(by('lines', false)).toEqual(['C01 101', 'C02 099', 'C02 412', 'C02 300', 'C01 100']);
    expect(by('lines', true)).toEqual(['C02 412', 'C02 300', 'C01 100', 'C01 101', 'C02 099']);
    // cash, cash, on_account, Split; then the one that paid nothing.
    expect(by('paidBy', true)).toEqual(['C02 412', 'C02 300', 'C02 099', 'C01 100', 'C01 101']);
    expect(by('paidBy', false)).toEqual(['C01 100', 'C02 099', 'C02 412', 'C02 300', 'C01 101']);
    expect(by('total', false)).toEqual(['C02 412', 'C02 300', 'C02 099', 'C01 100', 'C01 101']);
    expect(by('total', true)).toEqual(['C01 101', 'C02 099', 'C01 100', 'C02 300', 'C02 412']);
  });

  it("this counter's own unsynced bills take their place in it", () => {
    five();
    // Rs 4,500 from Khan Motors in cash, one line.
    const own = sell(true).number.replace('-S000', ' ');
    expect(by('total', false).slice(0, 3)).toEqual(['C02 412', own, 'C02 300']);
    expect(by('customer', true).slice(0, 3)).toEqual(['C02 099', own, 'C01 100']);
    expect(by('paidBy', true).slice(0, 3)).toEqual([own, 'C02 412', 'C02 300']);
    expect(by('lines', true)[0]).toBe(own);
    expect(by('number', false)[0]).toBe(own);
  });

  it('orders what a search found too', () => {
    five();
    expect(numbers('11/12/2026', { sort: { by: 'total', up: true } })).toEqual([]);
    expect(numbers('12/11/2026', { sort: { by: 'total', up: true } })[0]).toBe('C01-S000101');
  });
});

// The legacy shop's busiest 90 days had about 12,700 bills. One question for the period, not a few for each bill.
describe('a full counter', () => {
  it('lists a month, every bill of 90 days and a name without asking for each bill', () => {
    db.exec(
      `INSERT INTO bills (id, number, device_id, kind, status, business_date, created_at_device, customer_party_id,
         walkin_phone, total, return_of_id, row_version, deleted_at)
       WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 12699)
       SELECT printf('019a1111-0000-7000-8000-%012d', i), printf('C02-S%06d', 10000 + i), ?, 'sale', 'finalized',
         date(?, printf('-%d days', i / 142)), strftime('%Y-%m-%dT%H:%M:%fZ', ?, printf('-%d seconds', i * 600)),
         CASE WHEN i % 3 = 0 THEN ? END, NULL, 1000 + i, NULL, '1', NULL FROM n`,
      [OTHER, TODAY, `${TODAY}T09:00:00Z`, KHAN],
    );
    db.exec(
      `INSERT INTO bill_lines (id, document_id, line_no, item_id, qty, unit_price, line_total, original_line_id,
         row_version, deleted_at)
       SELECT 'l' || id, id, 1, ?, 1000, total, total, NULL, '1', NULL FROM bills WHERE id LIKE '019a1111%'`,
      [PADS],
    );
    db.exec(
      `INSERT INTO bill_payments (id, document_id, method_id, amount, row_version, deleted_at)
       SELECT 'p' || id, id, ?, total, '1', NULL FROM bills WHERE id LIKE '019a1111%'`,
      [ID('m1')],
    );
    const timed = (ask: Partial<FindBillAsk>) => {
      const from = performance.now();
      const { ids } = find(ask);
      return { count: ids.length, ms: performance.now() - from };
    };
    const month = timed({ period: 'lastMonth' });
    expect(month.count).toBe(31 * 142);
    const all = timed({ period: 'last90', sort: { by: 'paidBy', up: true } });
    // The made-up ones, and the four of `ready()`.
    expect(all.count).toBe(12704);
    const name = timed({ text: 'khan' });
    expect(name.count).toBe(4234 + 1);
    // About 0.1 s each on a PC of 2026; a few questions for each bill took 15 s. The rest is room for a busy CI machine.
    for (const { ms } of [month, all, name]) expect(ms).toBeLessThan(3000);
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

  it('is listed once, as its current version, which says the one it replaces', () => {
    correct();
    expect(numbers('').filter((n) => n.startsWith('C02-S000412'))).toEqual(['C02-S000412-2']);
    expect(list('C02-S000412-2')[0]).toMatchObject({
      total: 970000,
      status: 'finalized',
      replaces: 'C02-S000412-1',
    });
    // A bill nobody corrected replaces nothing.
    expect(list('C01-S000100')[0]!.replaces).toBeNull();
  });

  it('is found by an old number or its scanned code as the current version', () => {
    correct();
    for (const q of ['C02-S000412', 'C02-S000412 9100', 'C02-S000412-1', '412'])
      expect(numbers(q)).toEqual(['C02-S000412-2']);
  });

  // The owner, 1 Jan (D-185): only on the day it was sold, with the time of the sale.
  describe('sold on 2 Nov and corrected today', () => {
    const later = (status = 'finalized', first = true) =>
      applyPull(
        db,
        {
          bills: [
            ...(first
              ? [
                  bill({
                    id: ID('b2'),
                    number: 'C02-S000200',
                    status: 'replaced',
                    day: '2026-11-02',
                    at: '2026-11-02T08:00:00.000Z',
                    total: 450000,
                  }),
                ]
              : []),
            {
              ...bill({
                id: ID('d5'),
                number: 'C02-S000200-1',
                status,
                day: TODAY,
                at: '2026-11-12T09:00:00.000Z',
                customer: KHAN,
                total: 500000,
              }),
              replaces_id: first ? ID('b2') : ID('e9'),
            },
          ],
        },
        'cursor-later',
      );

    it('is on 2 Nov and not today, at the time it was sold', () => {
      later();
      expect(numbers('')).not.toContain('C02-S000200-1');
      expect(numbers('12/11/2026')).not.toContain('C02-S000200-1');
      expect(numbers('', { period: 'thisWeek' })).not.toContain('C02-S000200-1');
      expect(numbers('', { period: 'thisMonth' }).at(-1)).toBe('C02-S000200-1');
      expect(list('2/11/2026')).toMatchObject([
        {
          number: 'C02-S000200-1',
          businessDate: '2026-11-02',
          createdAt: '2026-11-02T08:00:00.000Z',
          total: 500000,
          customer: { name: 'Khan Motors' },
          replaces: 'C02-S000200',
        },
      ]);
      // The customer the correction gave it finds it too, on the day it was sold.
      expect(numbers('khan', { period: 'today' })).toEqual(['C01-S000100']);
      expect(numbers('khan', { period: 'thisMonth' })).toEqual(['C01-S000100', 'C02-S000200-1']);
    });

    it('voided after that, it is still listed there, as voided; its old number finds it', () => {
      later('voided');
      expect(list('C02-S000200').map((r) => [r.number, r.status])).toEqual([['C02-S000200-1', 'voided']]);
      expect(numbers('', { period: 'thisMonth' })).toContain('C02-S000200-1');
    });

    it('keeps its own day when the version sold is no longer on the counter', () => {
      later('finalized', false);
      expect(numbers('')).toContain('C02-S000200-1');
      // `ready()`'s own C02-S000200 is another bill here.
      expect(numbers('2/11/2026')).toEqual(['C02-S000200']);
    });
  });

  it('is left out while its newest version is still on its way', () => {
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
            total: 910000,
          }),
        ],
      },
      'cursor-half',
    );
    expect(numbers('')).toEqual(['C02-S000300', 'C01-S000100']);
    expect(numbers('C02-S000412')).toEqual([]);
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
