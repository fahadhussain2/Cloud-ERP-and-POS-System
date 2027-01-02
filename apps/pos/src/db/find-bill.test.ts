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
import { SearchIndex } from '../search/search-index';
import { finalizeSale, recordReprint } from './checkout';
import { findBillDetail, findBillList, findBillRows, type FindBillAsk } from './find-bill';
import { migrate } from './migrate';
import { applyPull, loadCatalog, saveOpenBill, setDevice } from './repo';
import { returnableBill } from './returns';
import { wrapOo1, type SqlDb } from './sql';
import { voidBill } from './void';

// Find bill's list and bill (W2-49 plan part B, D-158, POS spec §21), on real SQLite: the branch's pulled 90-day bills
// and this counter's own documents, unsynced ones too, one row per bill; the search `F3` has, plus a customer's name
// or code; today's bills of every counter with nothing typed; each bill's counter, payment and status; and what the
// invoice needs of a bill: this counter's whole document, or the pulled summary, with the returns since.
// W2-76 part B (D-185): a period's bills, all of them counted, in the order asked for, 100 read at a time.
// W2-77 (D-186): the items a text finds that were sold in the period, and every bill with one of them on it.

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

  // W2-77 (D-186): the shop's own number of items, and three lines a bill.
  it('finds the items of a text and the bills of one in the same time', () => {
    db.exec(
      `INSERT INTO bills (id, number, device_id, kind, status, business_date, created_at_device, customer_party_id,
         walkin_phone, total, return_of_id, row_version, deleted_at)
       WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 12699)
       SELECT printf('019a1111-0000-7000-8000-%012d', i), printf('C02-S%06d', 10000 + i), ?, 'sale', 'finalized',
         date(?, printf('-%d days', i / 142)), strftime('%Y-%m-%dT%H:%M:%fZ', ?, printf('-%d seconds', i * 600)),
         NULL, NULL, 1000 + i, NULL, '1', NULL FROM n`,
      [OTHER, TODAY, `${TODAY}T09:00:00Z`],
    );
    db.exec(
      `INSERT INTO bill_lines (id, document_id, line_no, item_id, qty, unit_price, line_total, original_line_id,
         row_version, deleted_at)
       SELECT b.id || '-' || n.i, b.id, n.i, 'part-' || ((b.rowid * 7 + n.i * 6571) % 19552), 1000, 1000, 1000, NULL, '1', NULL
       FROM bills b, (SELECT 1 AS i UNION ALL SELECT 2 UNION ALL SELECT 3) n WHERE b.id LIKE '019a1111%'`,
    );
    const index = new SearchIndex();
    index.apply({
      items: Array.from({ length: 19552 }, (_, i) => ({
        ...item(
          `part-${i}`,
          `PART${String(i).padStart(5, '0')}`,
          i % 10 === 0 ? 'OIL FILTER' : 'PART',
          `NO ${i % 50}`,
          null,
        ),
      })),
    });
    index.warm();
    const timed = (over: Partial<FindBillAsk>) => {
      const from = performance.now();
      const found = findBillList(
        db,
        { text: '', period: 'last90', sort: NEWEST, ...over },
        { unit: RS, today: TODAY, split: 'Split', index },
      );
      return { found, ms: performance.now() - from };
    };
    const filter = timed({ text: 'oil filter' });
    expect(filter.found.items!.length).toBeGreaterThan(300);
    const everything = timed({ text: 'no' });
    expect(everything.found.items!.length).toBeGreaterThan(5000);
    const [first] = filter.found.items!;
    const one = timed({ item: first!.id });
    expect(one.found.ids).toHaveLength(first!.bills);
    for (const { ms } of [filter, everything, one]) expect(ms).toBeLessThan(3000);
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

// W2-77 (D-186): somebody comes back with a part and no bill.
describe('bills by an item on them', () => {
  const CULTUS = ID('c3');
  const BRAKE = ID('c4');
  const UNSOLD = ID('c5');
  const LONGER = ID('c6');
  const WIPER = ID('c7');
  const HORN = ID('c8');
  const at = (time: string, day = TODAY) => `${day}T${time}:00.000Z`;
  /** More items, each on bills of other counters. */
  const more = () =>
    applyPull(
      db,
      {
        items: [
          item(CULTUS, 'BRPD003', 'BRAKE PADS', 'CULTUS', null),
          // A code that is a word of other items.
          item(BRAKE, 'BRAKE', 'BRAKE OIL', '250 ML', null),
          // Nobody bought it; its code starts another one's.
          item(UNSOLD, 'WPBL022', 'WIPER BLADE', '22 INCH', null),
          item(LONGER, 'WPBL0221', 'WIPER RUBBER', '22 INCH', null),
          { ...item(WIPER, 'WPBL020', 'WIPER BLADE', '20 INCH', null), status: 'inactive' },
          item(HORN, 'HORN001', 'HORN', '12V', null),
        ],
        item_identifiers: [
          row({
            id: ID('72'),
            item_id: CULTUS,
            kind: 'barcode',
            value: '8964000123456',
            normalized_value: '8964000123456',
            is_primary: false,
          }),
        ],
        bills: [
          bill({
            id: ID('61'),
            number: 'C02-S000061',
            day: '2026-11-11',
            at: at('07:00', '2026-11-11'),
            total: 1,
          }),
          bill({
            id: ID('62'),
            number: 'C02-S000062',
            day: '2026-11-11',
            at: at('07:10', '2026-11-11'),
            total: 1,
          }),
          // The wiper came back; it was sold more than 90 days ago.
          bill({
            id: ID('63'),
            number: 'C02-S000063',
            kind: 'return',
            day: TODAY,
            at: at('07:20'),
            total: -1,
          }),
          bill({
            id: ID('64'),
            number: 'C02-S000064',
            status: 'voided',
            day: TODAY,
            at: at('07:30'),
            total: 1,
          }),
        ],
        bill_lines: [
          line(ID('65'), ID('61'), 1, CULTUS, '1.000', 260000, 260000),
          line(ID('66'), ID('62'), 1, BRAKE, '3.000', 55000, 165000),
          line(ID('67'), ID('62'), 2, LONGER, '1.000', 20000, 20000),
          line(ID('68'), ID('63'), 1, WIPER, '-1.000', 65000, -65000),
          line(ID('69'), ID('64'), 1, HORN, '2.000', 90000, 180000),
        ],
      },
      'cursor-items',
    );
  const ask = (text: string, over: Partial<FindBillAsk> = {}) => {
    const index = new SearchIndex();
    index.apply(loadCatalog(db));
    return findBillList(
      db,
      { text, period: null, sort: NEWEST, ...over },
      { unit: RS, today: TODAY, split: 'Split', index },
    );
  };
  const items = (text: string, over: Partial<FindBillAsk> = {}) =>
    ask(text, over).items?.map((i) => [i.code, i.bills, i.sold, i.last]);
  const codes = (text: string, over: Partial<FindBillAsk> = {}) => ask(text, over).items?.map((i) => i.code);
  const of = (itemId: string, text = '', over: Partial<FindBillAsk> = {}) =>
    ask(text, { item: itemId, ...over });
  const billsOf = (itemId: string, text = '', over: Partial<FindBillAsk> = {}) =>
    of(itemId, text, over).rows.map((r) => r.number);
  /** What the list of items says of the pads, and that as many bills open. */
  const pads = (over: Partial<FindBillAsk> = {}) => {
    const [found] = ask('BRPD001', over).items!;
    expect(of(PADS, '', over).ids).toHaveLength(found!.bills);
    return [found!.bills, found!.sold, found!.last];
  };

  describe('the items a text finds', () => {
    it('by name, code, the letters of a code, size, part number and barcode, as the counter finds them', () => {
      more();
      for (const q of ['brake pads civic', 'BRPD001', 'brpd001', 'civic', '45022-S5A', '45022 s5a', '45022S'])
        expect([q, codes(q)]).toEqual([q, ['BRPD001']]);
      expect(codes('8964000123456')).toEqual(['BRPD003']);
      expect(codes('brpd')).toEqual(['BRPD001', 'BRPD003']);
      // No longer sold, but its bills are there.
      expect(codes('WPBL020')).toEqual(['WPBL020']);
      expect(ask('BRPD001').items![0]).toEqual({
        id: PADS,
        code: 'BRPD001',
        name: 'BRAKE PADS',
        variant: 'CIVIC',
        bills: 3,
        sold: 3000,
        last: '2026-11-12T08:00:00.000Z',
      });
      // None fits, and nothing else either.
      expect(ask('radiator')).toMatchObject({ ids: [], items: [] });
    });

    it('F/R finds the front right only, as at the counter', () => {
      more();
      const [right, left] = [ID('c9'), ID('ca')];
      applyPull(
        db,
        {
          items: [
            item(right, 'RDFN001', 'RADIATOR FAN F/R', null, null),
            item(left, 'RDFN002', 'RADIATOR FAN F/L', null, null),
          ],
          bill_lines: [
            line(ID('6a'), ID('62'), 3, right, '1.000', 90000, 90000),
            line(ID('6b'), ID('62'), 4, left, '1.000', 90000, 90000),
          ],
        },
        'cursor-sides',
      );
      expect(codes('radiator fan')).toEqual(['RDFN001', 'RDFN002']);
      expect(codes('radiator fan f/r')).toEqual(['RDFN001']);
      expect(codes('radiator fan f/l')).toEqual(['RDFN002']);
    });

    it('none are looked for by a bill number, a scan, a date or fewer than 4 digits, nor with nothing typed', () => {
      for (const q of ['C02-S000412', 'C02-S000412 9100', '2/11/2026', '412', 'b', ''])
        expect([q, ask(q).items]).toEqual([q, undefined]);
      expect(ask('C02-S000412').rows).toHaveLength(1);
    });

    it('come with the bills when a text finds both', () => {
      applyPull(
        db,
        {
          customers: [
            row({
              id: ID('f8'),
              code: 'C0050',
              name: 'Brake House',
              phones: [],
              city: null,
              status: 'active',
            }),
          ],
          bills: [
            bill({
              id: ID('b1'),
              number: 'C01-S000100',
              day: TODAY,
              at: at('05:00'),
              customer: ID('f8'),
              total: 200000,
            }),
          ],
        },
        'cursor-both',
      );
      const both = ask('brake');
      expect(both.rows.map((r) => r.number)).toEqual(['C01-S000100']);
      expect(both.items!.map((i) => i.code)).toEqual(['BRPD001']);
      // The bills are of the whole bill, as before.
      expect(both.rows[0]!.item).toBeUndefined();
    });

    it('only the ones sold in the period; 4 digits look in all 90 days, as they do for a bill', () => {
      more();
      expect(items('brpd', { period: 'today' })).toEqual([['BRPD001', 2, 2000, at('08:00')]]);
      expect(items('brpd', { period: 'yesterday' })).toEqual([
        ['BRPD003', 1, 1000, at('07:00', '2026-11-11')],
      ]);
      expect(items('brpd', { period: 'lastMonth' })).toEqual([]);
      expect(codes('45022', { period: 'yesterday' })).toEqual(['BRPD001']);
    });

    it('the most bills first, then the one sold last; a code typed whole before them', () => {
      more();
      expect(codes('pads')).toEqual(['BRPD001', 'BRPD003']);
      // One bill each: the wiper's came back today.
      expect(codes('inch')).toEqual(['WPBL020', 'WPBL0221']);
      expect(codes('brake')).toEqual(['BRAKE', 'BRPD001', 'BRPD003']);
    });

    it('a label that is scanned finds its own item or none, never one whose code is longer', () => {
      more();
      expect(codes('WPBL022')).toEqual([]);
      expect(codes('WPBL0221')).toEqual(['WPBL0221']);
      // Not the whole code yet: everything that starts so.
      expect(codes('WPBL02')).toEqual(['WPBL020', 'WPBL0221']);
    });
  });

  describe('how many bills, how many sold, and when last', () => {
    it('a voided bill is one of the bills, and nothing sold; what came back is taken off', () => {
      expect(pads()).toEqual([3, 3000, at('08:00')]);
      pulledReturn(1);
      expect(pads()).toEqual([4, 2000, at('08:00')]);
      more();
      // Only a return, and only a voided bill: then that is the last there was.
      expect(items('WPBL020')).toEqual([['WPBL020', 1, -1000, at('07:20')]]);
      expect(items('horn')).toEqual([['HORN001', 1, 0, at('07:30')]]);
    });

    it("this counter's bills the server doesn't have yet are in, and once when they are back from it", () => {
      const own = sell();
      expect(pads()).toEqual([4, 4000, own.createdAt]);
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
      expect(pads()).toEqual([4, 4000, own.createdAt]);
      // Voided here, before the server knows.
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
      expect(pads()).toEqual([4, 3000, at('08:00')]);
    });

    it('its own void and return before the server has any of it', () => {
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
      expect(pads()).toEqual([4, 3000, at('08:00')]);
      returnAll(ID('b9'));
      expect(pads()).toEqual([5, 1000, at('08:00')]);
    });

    it('an exchange of the item for another of the same is one bill and nothing sold', () => {
      applyPull(
        db,
        {
          bills: [
            bill({
              id: ID('52'),
              number: 'C01-S000101',
              kind: 'exchange',
              day: TODAY,
              at: at('08:20'),
              total: 0,
            }),
          ],
          bill_lines: [
            line(ID('55'), ID('52'), 1, PADS, '-1.000', 450000, -450000),
            line(ID('56'), ID('52'), 2, PADS, '1.000', 450000, 450000),
          ],
        },
        'cursor-exchange',
      );
      expect(pads()).toEqual([4, 3000, at('08:20')]);
      expect(of(PADS).rows[0]).toMatchObject({ number: 'C01-S000101', item: { qty: 0, prices: [450000] } });
    });

    it('a corrected bill counts once, by its current version, on the day it was sold', () => {
      const corrected = (itemId: string) =>
        applyPull(
          db,
          {
            bills: [
              bill({
                id: ID('b2'),
                number: 'C02-S000200',
                status: 'replaced',
                day: '2026-11-02',
                at: at('08:00', '2026-11-02'),
                total: 450000,
              }),
              {
                ...bill({
                  id: ID('d5'),
                  number: 'C02-S000200-1',
                  day: TODAY,
                  at: at('09:00'),
                  total: 1350000,
                }),
                replaces_id: ID('b2'),
              },
            ],
            bill_lines: [line(ID('d6'), ID('d5'), 1, itemId, '3.000', 450000, 1350000)],
          },
          'cursor-later',
        );
      corrected(PADS);
      expect(pads()).toEqual([3, 5000, at('08:00')]);
      expect(pads({ period: 'today' })).toEqual([2, 2000, at('08:00')]);
      expect(billsOf(PADS)).toEqual(['C02-S000412', 'C02-S000300', 'C02-S000200-1']);
      // The correction took the pads off: its first version had them, and no bill has them now.
      corrected(OIL);
      expect(pads()).toEqual([2, 2000, at('08:00')]);
      expect(items('OIL001')).toEqual([['OIL001', 2, 4000, at('05:00')]]);
      expect(billsOf(OIL)).toEqual(['C01-S000100', 'C02-S000200-1']);
    });
  });

  describe('the bills of one', () => {
    it('newest first, in all 90 days or the period chosen, with how many it has and at what price', () => {
      const own = sell();
      pulledReturn(1);
      expect(of(PADS).rows.map((r) => [r.number, r.item])).toEqual([
        [own.number, { qty: 1000, prices: [450000] }],
        ['C02-S000420', { qty: -1000, prices: [430000] }],
        ['C02-S000412', { qty: 2000, prices: [435000] }],
        ['C02-S000300', { qty: 1000, prices: [450000] }],
        ['C02-S000200', { qty: 1000, prices: [450000] }],
      ]);
      expect(billsOf(PADS, '', { period: 'yesterday' })).toEqual([]);
      expect(billsOf(PADS, '', { period: 'thisMonth' })).toHaveLength(5);
      expect(billsOf(OIL)).toEqual(['C01-S000100']);
      expect(of(PADS).items).toBeUndefined();
      // The pages after the first say it too.
      expect(findBillRows(db, [ID('b9')], PADS)[0]!.item).toEqual({ qty: 2000, prices: [435000] });
      expect(findBillRows(db, [ID('b9')])[0]!.item).toBeUndefined();
    });

    it('on two lines: both counted, and each price once', () => {
      const two = (price: number) =>
        applyPull(
          db,
          { bill_lines: [line(ID('95'), ID('b9'), 3, PADS, '0.500', price, price / 2)] },
          `cursor-two-${price}`,
        );
      two(435000);
      expect(of(PADS, '412').rows[0]!.item).toEqual({ qty: 2500, prices: [435000] });
      two(400000);
      expect(of(PADS, '412').rows[0]!.item).toEqual({ qty: 2500, prices: [435000, 400000] });
    });

    it('typing looks inside them: a customer, a phone, the end of a number, a date', () => {
      const own = sell(true);
      expect(billsOf(PADS, 'khan')).toEqual([own.number]);
      expect(billsOf(PADS, '9876543')).toEqual(['C02-S000412']);
      expect(billsOf(PADS, '200', { period: 'today' })).toEqual(['C02-S000200']);
      expect(billsOf(PADS, '2/11/2026')).toEqual(['C02-S000200']);
      // A bill without it, and a customer who never bought it.
      expect(billsOf(PADS, '100')).toEqual([]);
      expect(billsOf(OIL, '9876543')).toEqual([]);
    });

    it('a label scanned meanwhile is looked for everywhere, with its item first, or none when it was not sold', () => {
      more();
      for (const q of ['BRPD003', '8964000123456'])
        expect(of(PADS, q)).toMatchObject({ ids: [], items: [{ code: 'BRPD003', bills: 1 }] });
      expect(of(PADS, 'BRPD001').items).toMatchObject([{ code: 'BRPD001', bills: 3 }]);
      expect(of(PADS, 'WPBL022')).toMatchObject({ ids: [], items: [] });
      // A word is somebody's name here, also when it is a code.
      expect(of(PADS, 'brake').items).toBeUndefined();
    });

    it('sorts by how many and by the price, both ways', () => {
      const own = sell();
      pulledReturn(1);
      applyPull(
        db,
        { bill_lines: [line(ID('95'), ID('b3'), 2, PADS, '3.000', 500000, 1500000)] },
        'cursor-sort',
      );
      const by = (column: 'qty' | 'price', up: boolean) =>
        billsOf(PADS, '', { sort: { by: column, up } }).map((x) => x.replace('-S000', ' '));
      const mine = own.number.replace('-S000', ' ');
      // 4 (voided), 2, 1, 1, -1: equal ones stay newest first.
      expect(by('qty', false)).toEqual(['C02 300', 'C02 412', mine, 'C02 200', 'C02 420']);
      expect(by('qty', true)).toEqual(['C02 420', mine, 'C02 200', 'C02 412', 'C02 300']);
      // At two prices, by the higher one.
      expect(by('price', false)).toEqual(['C02 300', mine, 'C02 200', 'C02 412', 'C02 420']);
      expect(by('price', true)).toEqual(['C02 420', 'C02 412', mine, 'C02 200', 'C02 300']);
    });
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
