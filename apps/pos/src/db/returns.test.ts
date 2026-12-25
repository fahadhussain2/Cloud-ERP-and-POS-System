// @vitest-environment node
import { SaleDocumentV2 } from '@erp/contracts';
import {
  addReturn,
  DomainError,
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

import type { OpenBill } from '../bill/open-bill';
import { checkoutSettings, finalizeSale } from './checkout';
import { creditFigures } from './customers';
import { deskState, openSession } from './desk';
import { listFitters } from './labour';
import { migrate } from './migrate';
import { applyPull, saveOpenBill, setDevice } from './repo';
import { findBills, noReceiptPrice, pruneBills, returnableBill, returnPolicy } from './returns';
import { wrapOo1, type SqlDb } from './sql';

// Returns on the counter (POS-12, POS spec §19, W1-13, rule 6), on real SQLite: finding the bill among the branch's
// pulled 90-day bills and this counter's own, what each line can still give back, the no-receipt suggestion, and the
// return finalized with its outbox row together or not at all.

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>;
let db: SqlDb;

const ID = (n: string) => `019a0000-0000-7000-8000-0000000000${n}`;
const SARA = ID('a1');
const ALI = ID('a5');
const KHAN = ID('f7');
const PADS = ID('c1');
const OTHER = ID('d2');
/** 14:15 in Karachi on 2026-11-12. */
const T0 = Date.parse('2026-11-12T09:15:00.000Z');
const RS = money(100);
let n = 0;
const made = (atMs = T0 + ++n * 1000) => ({
  id: `019a3f6e-7b10-7c3a-9d2e-${String(++n).padStart(12, '0')}`,
  createdAtMs: atMs,
  clientVersion: '0.10.0',
});

const row = (r: Record<string, unknown>) => ({ row_version: '1', deleted_at: null, ...r });
const user = (id: string, username: string) =>
  row({
    id,
    username,
    full_name: username,
    short_code: null,
    pin_verifier: 'v',
    pin_must_change: false,
    status: 'active',
  });
const role = (id: string, permissions: string[]) =>
  row({
    id,
    name: id,
    template_key: null,
    permissions,
    limits: { maxDiscountBp: 10000, voidWindow: 'none' },
  });
const method = (id: string, code: string, sort: number, isCash = false) =>
  row({ id, code, name: code, is_cash: isCash, requires_reference: false, is_active: true, sort });

/** C02-S000412, another counter's bill of 2026-11-02, pulled: two pads (Rs 4,350 each, a Rs 100 bill discount). */
const PULLED = {
  id: ID('b9'),
  number: 'C02-S000412',
  lines: [
    row({
      id: ID('91'),
      document_id: ID('b9'),
      line_no: 1,
      item_id: PADS,
      qty: '2.000',
      unit_price: '435000',
      line_total: '860000',
      original_line_id: null,
    }),
  ],
};

/** Counter C03 (or desk D01), with Sara (a salesman), Ali (a cashier) and Khan Motors (phone 0300-1234567). */
function ready(kind: 'counter' | 'cash_desk' = 'counter') {
  const code = kind === 'counter' ? 'C03' : 'D01';
  setDevice(db, { deviceId: ID('d1'), tenantId: ID('f1'), branchId: ID('e1'), code, kind });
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
      users: [user(SARA, 'sara'), user(ALI, 'ali')],
      roles: [
        role(ID('r1'), ['pos.sale.create', 'pos.credit.sell', 'pos.return.create']),
        role(ID('r5'), ['pos.sale.create', 'cash.handover.receive', 'cash.refund.pay', 'cash.session.close']),
      ],
      user_roles: [
        row({ id: ID('u1'), user_id: SARA, role_id: ID('r1'), branch_id: null }),
        row({ id: ID('u5'), user_id: ALI, role_id: ID('r5'), branch_id: null }),
      ],
      payment_methods: [method(ID('m1'), 'cash', 1, true), method(ID('m7'), 'on_account', 7)],
      device: [row({ id: ID('d1'), code, print_profile_id: null, status: 'active' })],
      price_tiers: [row({ id: ID('b1'), code: 'RETAIL', name: 'Retail', sort: 1, is_default: true })],
      units: [row({ id: ID('81'), code: 'PCS', name: 'Pieces', allows_fraction: false })],
      categories: [
        row({
          id: ID('71'),
          code: 'BRK',
          name: 'Brakes',
          parent_id: null,
          pricing_rule: {},
          return_policy: { window_days: 7 },
        }),
      ],
      items: [
        row({
          id: PADS,
          code: 'BRPD001',
          name: 'BRAKE PADS',
          category_id: ID('71'),
          brand_id: null,
          origin_id: null,
          unit_id: ID('81'),
          variant: null,
          spec: null,
          bin_location: null,
          floor_price: null,
          tax_code_id: null,
          status: 'active',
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
          id: ID('c1'),
          party_id: KHAN,
          price_tier_id: ID('b1'),
          credit_allowed: true,
          credit_limit: '1000000',
          offline_daily_cap: '200000',
        }),
      ],
      bills: [
        row({
          id: PULLED.id,
          number: PULLED.number,
          device_id: OTHER,
          kind: 'sale',
          status: 'finalized',
          business_date: '2026-11-02',
          created_at_device: '2026-11-02T08:00:00.000Z',
          customer_party_id: null,
          walkin_phone: '03219876543',
          total: '860000',
          return_of_id: null,
        }),
      ],
      bill_lines: PULLED.lines,
      bill_payments: [row({ id: ID('41'), document_id: PULLED.id, method_id: ID('m1'), amount: '860000' })],
    },
    'cursor',
  );
}

const padsLine = {
  id: 'l1',
  itemId: PADS,
  qty: qty(1000),
  allowsFraction: false,
  list: money(450000),
  floor: null,
  unitPrice: money(450000),
  approval: null,
};
const items = { [PADS]: { code: 'BRPD001', name: 'BRAKE PADS', variant: null, spec: null } };

const cash = (amount: number): Tender => ({
  payments: [{ method: 'cash', amount: money(amount), reference: null }],
  cashReceived: null,
});

/** Sells one pad on this counter, to Khan Motors on account or to a walk-in in cash. */
function sell(onAccount = false): SaleDocument {
  saveOpenBill(db, SARA, {
    version: 1,
    bill: { ...emptyBill(SARA, ID('b1')), lines: [padsLine] },
    items,
    customer: onAccount ? { id: KHAN, code: 'C0042', name: 'Khan Motors' } : null,
  });
  return finalizeSale(db, {
    userId: SARA,
    ...made(),
    tender: onAccount
      ? { payments: [{ method: 'on_account', amount: money(450000), reference: null }], cashReceived: null }
      : cash(450000),
    offline: false,
    creditApproval: null,
  }).document as SaleDocument;
}

/** Puts `units` pads of `billId`'s line 1 on Sara's open bill, as the return dialog does. */
function returning(billId: string, units: number, customer: OpenBill['customer'] = null): void {
  const original = returnableBill(db, billId)!;
  const l = original.lines[0]!;
  const bill: Bill = addReturn(emptyBill(SARA, ID('b1')), {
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
        qty: qty(units * 1000),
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
  saveOpenBill(db, SARA, { version: 1, bill, items, customer });
}

const finalizeReturn = (tender: Tender) =>
  finalizeSale(db, { userId: SARA, ...made(), tender, offline: false, creditApproval: null })
    .document as ReturnDocument;

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});

beforeEach(() => {
  db = wrapOo1(new sqlite3.oo1.DB(':memory:'));
  migrate(db);
});

describe('finding the bill (POS spec §19)', () => {
  beforeEach(() => ready());

  it('by its scanned code, its number, the end of its number and its date', () => {
    expect(findBills(db, 'C02-S000412 8600', RS).map((b) => b.number)).toEqual(['C02-S000412']);
    expect(findBills(db, 'c02-s000412', RS).map((b) => b.number)).toEqual(['C02-S000412']);
    expect(findBills(db, 'S412', RS).map((b) => b.number)).toEqual(['C02-S000412']);
    expect(findBills(db, '2026-11-02', RS).map((b) => b.number)).toEqual(['C02-S000412']);
    expect(findBills(db, '2/11/2026', RS).map((b) => b.number)).toEqual(['C02-S000412']);
    expect(findBills(db, '2026-11-03', RS)).toEqual([]);
    // Its lines, as the list shows them.
    expect(findBills(db, 'S412', RS)[0]!.lineCount).toBe(1);
  });

  it("by a walk-in's phone, and by a customer's phone; this counter's own bills too", () => {
    expect(findBills(db, '9876', RS).map((b) => b.number)).toEqual(['C02-S000412']);
    const own = sell(true);
    expect(findBills(db, '0300 1234567', RS).map((b) => b.number)).toEqual([own.number]);
    expect(findBills(db, own.number, RS).map((b) => b.id)).toEqual([own.id]);
    expect(findBills(db, own.number, RS)[0]!.lineCount).toBe(own.lines.length);
  });
});

// W2-50 (D-159): a bill corrected in the back office comes as a new version (-1) replacing the old one, which a
// customer may still bring; the return is made of the current version.
describe('a corrected bill', () => {
  const CORRECTED = '019a5000-0000-7000-8000-000000000412';
  beforeEach(() => {
    ready();
    applyPull(
      db,
      {
        bills: [
          row({
            id: PULLED.id,
            number: PULLED.number,
            device_id: OTHER,
            kind: 'sale',
            status: 'replaced',
            business_date: '2026-11-02',
            created_at_device: '2026-11-02T08:00:00.000Z',
            customer_party_id: null,
            walkin_phone: '03219876543',
            total: '860000',
            return_of_id: null,
          }),
          row({
            id: CORRECTED,
            number: `${PULLED.number}-1`,
            device_id: OTHER,
            kind: 'sale',
            status: 'finalized',
            business_date: '2026-11-02',
            created_at_device: '2026-11-02T11:00:00.000Z',
            customer_party_id: null,
            walkin_phone: '03219876543',
            total: '920000',
            return_of_id: null,
            replaces_id: PULLED.id,
          }),
        ],
      },
      'cursor-c',
    );
  });

  it('is found by its old number, scanned code or phone as its current version, saying so', () => {
    for (const q of ['C02-S000412 8600', 'C02-S000412', 'S412', '9876']) {
      expect(findBills(db, q, RS).map((b) => [b.number, b.replacedNumber])).toEqual([
        ['C02-S000412-1', 'C02-S000412'],
      ]);
    }
  });

  it('is found by its own number and code, the old version left out', () => {
    expect(findBills(db, 'C02-S000412-1', RS).map((b) => [b.number, b.replacedNumber])).toEqual([
      ['C02-S000412-1', null],
    ]);
    expect(findBills(db, 'C02-S000412-1 600', RS).map((b) => b.number)).toEqual(['C02-S000412-1']);
    expect(findBills(db, '2026-11-02', RS).map((b) => b.number)).toEqual(['C02-S000412-1']);
  });
});

describe('what a bill can still give back', () => {
  beforeEach(() => ready());

  it("counts the server's returns and this counter's own unsynced ones", () => {
    expect(returnableBill(db, PULLED.id)!.lines[0]!.returned).toEqual({ qty: 0, refund: 0 });
    // Another counter returned one pad: the pull brings it.
    applyPull(
      db,
      {
        bills: [
          row({
            id: ID('b8'),
            number: 'C02-S000420',
            device_id: OTHER,
            kind: 'return',
            status: 'finalized',
            business_date: '2026-11-05',
            created_at_device: '2026-11-05T08:00:00.000Z',
            customer_party_id: null,
            walkin_phone: null,
            total: '-430000',
            return_of_id: PULLED.id,
          }),
        ],
        bill_lines: [
          row({
            id: ID('92'),
            document_id: ID('b8'),
            line_no: 1,
            item_id: PADS,
            qty: '-1.000',
            unit_price: '430000',
            line_total: '-430000',
            original_line_id: ID('91'),
          }),
        ],
      },
      'cursor2',
    );
    expect(returnableBill(db, PULLED.id)!.lines[0]!.returned).toEqual({ qty: 1000, refund: 430000 });
    // This counter returns the last one: refunded what is left, so the two add up to Rs 8,600.
    returning(PULLED.id, 1);
    const r = finalizeReturn(cash(-430000));
    expect(r.lines[0]!.lineTotal).toBe(-430000);
    expect(returnableBill(db, PULLED.id)!.lines[0]!.returned).toEqual({ qty: 2000, refund: 860000 });
  });

  it('suggests the lowest price of the last 90 days without a receipt, else the default tier’s', () => {
    // The pulled bill: Rs 8,600 for two pads, Rs 4,300 each.
    expect(noReceiptPrice(db, PADS, '2026-11-12')).toBe(430000);
    // 90 days later the bill no longer counts: today's Retail price.
    expect(noReceiptPrice(db, PADS, '2027-01-31')).toBe(450000);
    expect(noReceiptPrice(db, ID('c9'), '2026-11-12')).toBeNull();
  });

  it("reads the tenant's window and the category's own", () => {
    expect(returnPolicy(db, [PADS, ID('c9')])).toEqual({ windowDays: 30, items: [{ windowDays: 7 }, {}] });
  });

  it('drops the pulled bills older than 90 days', () => {
    expect(pruneBills(db, '2027-01-30')).toBe(0);
    expect(returnableBill(db, PULLED.id)).not.toBeNull();
    pruneBills(db, '2027-01-31');
    expect(returnableBill(db, PULLED.id)).toBeNull();
    expect(Number(db.selectValue('SELECT count(*) FROM bill_lines'))).toBe(0);
  });
});

describe('finalizing a return (rule 6)', () => {
  beforeEach(() => ready());

  it('writes the return and its outbox row, and deletes the open bill, in one transaction', () => {
    returning(PULLED.id, 1);
    const r = finalizeReturn(cash(-430000));
    expect(r.version).toBe(2);
    expect(r.kind).toBe('return');
    expect(r.cashDue).toBe(-430000);
    expect(SaleDocumentV2.safeParse(r).success).toBe(true);
    const local = db.selectObjects('SELECT kind, family FROM local_documents WHERE id = ?', [r.id]);
    expect(local).toEqual([{ kind: 'return', family: 'S' }]);
    expect(Number(db.selectValue('SELECT count(*) FROM outbox WHERE id = ?', [r.id]))).toBe(1);
    expect(db.selectValue('SELECT bill FROM open_bills WHERE user_id = ?', [SARA])).toBeUndefined();
  });

  it('refuses a return of what came back since, and writes nothing', () => {
    returning(PULLED.id, 2);
    // Meanwhile this counter returned both pads on another bill of Sara's (a second open bill, as by another login).
    const saved = String(db.selectValue('SELECT bill FROM open_bills WHERE user_id = ?', [SARA]));
    finalizeReturn(cash(-860000));
    db.exec('INSERT INTO open_bills (user_id, bill, updated_at) VALUES (?, ?, ?)', [
      SARA,
      saved,
      '2026-11-12',
    ]);
    const before = Number(db.selectValue('SELECT count(*) FROM outbox'));
    expect(() => finalizeReturn(cash(-860000))).toThrow(DomainError);
    expect(Number(db.selectValue('SELECT count(*) FROM outbox'))).toBe(before);
    expect(db.selectValue('SELECT bill FROM open_bills WHERE user_id = ?', [SARA])).toBe(saved);
  });

  it('keeps a refund to account out of the unsynced credit (POS spec §15)', () => {
    const sale = sell(true);
    expect(creditFigures(db, KHAN, false, '2026-11-12').unsynced).toBe(450000);
    returning(sale.id, 1, { id: KHAN, code: 'C0042', name: 'Khan Motors' });
    finalizeReturn({
      payments: [{ method: 'on_account', amount: money(-450000), reference: null }],
      cashReceived: null,
    });
    expect(creditFigures(db, KHAN, false, '2026-11-12').unsynced).toBe(450000);
  });
});

describe('a return on the cash desk', () => {
  it('is paid out to the open session in the same transaction (cash desk spec §7)', () => {
    ready('cash_desk');
    openSession(db, { userId: ALI, openingFloat: money(0), ...made() });
    returning(PULLED.id, 1);
    const saved = finalizeSale(db, {
      userId: SARA,
      ...made(),
      tender: cash(-430000),
      offline: false,
      creditApproval: null,
    });
    expect(saved.handover?.kind).toBe('payout');
    expect(saved.handover?.amount).toBe(430000);
    // The desk lists the last 7 days of its handovers: read on the test's own day, not the real clock (the test
    // stopped passing 7 days after T0).
    expect(deskState(db, T0 + 60_000).local.map((h) => h.billNumber)).toContain(saved.document.number);
  });
});

describe('Labour Charges on the counter (W2-39 part B)', () => {
  const AKRAM = ID('e7');
  const SAJID = ID('e8');
  beforeEach(() => {
    ready();
    applyPull(
      db,
      {
        fitters: [
          row({ id: SAJID, code: 'F02', name: 'Sajid', status: 'inactive' }),
          row({ id: AKRAM, code: 'F01', name: 'Akram', status: 'active' }),
        ],
        bill_labour: [
          row({
            id: ID('93'),
            document_id: PULLED.id,
            line_no: 2,
            fitter_party_id: AKRAM,
            amount: '200000',
            original_labour_line_id: null,
          }),
        ],
      },
      'cursor-labour',
    );
  });

  /** Puts the Labour Charges of `billId` on Sara's open bill to come back, approved by Ali. */
  function refunding(billId: string): void {
    const original = returnableBill(db, billId)!;
    const bill = addReturn(emptyBill(SARA, ID('b1')), {
      source: {
        kind: 'bill',
        id: original.id,
        number: original.number,
        businessDate: original.businessDate,
        customerId: null,
      },
      lines: [],
      labour: original.labour,
      needs: ['labour_refund'],
      approval: { approvedBy: ALI, reason: 'regular_customer', note: null, at: '2026-11-12T09:15:00.000Z' },
    });
    saveOpenBill(db, SARA, { version: 1, bill, items });
  }

  it('lists the pulled fitters by code, the inactive ones marked', () => {
    expect(listFitters(db)).toEqual([
      { id: AKRAM, code: 'F01', name: 'Akram', active: true },
      { id: SAJID, code: 'F02', name: 'Sajid', active: false },
    ]);
  });

  // W2-54 part C (D-164): a return corrected in the back office counts as its current version only.
  it("a corrected return counts as its current version, not the one it replaced, nor this counter's copy", () => {
    returning(PULLED.id, 1);
    const r = finalizeReturn(cash(-430000));
    expect(returnableBill(db, PULLED.id)!.lines[0]!.returned).toEqual({ qty: 1000, refund: 430000 });
    // The owner cancels it: the pull brings this counter's return as replaced and its new version with nothing back.
    const returnRow = (id: string, number: string, status: string, total: string, replaces: string | null) =>
      row({
        id,
        number,
        device_id: r.deviceId,
        kind: 'return',
        status,
        business_date: r.businessDate,
        created_at_device: r.createdAt,
        customer_party_id: null,
        walkin_phone: null,
        total,
        return_of_id: PULLED.id,
        replaces_id: replaces,
      });
    applyPull(
      db,
      {
        bills: [
          returnRow(r.id, r.number, 'replaced', '-430000', null),
          returnRow(ID('b9'), `${r.number}-1`, 'finalized', '0', r.id),
        ],
        bill_lines: [
          row({
            id: ID('93'),
            document_id: r.id,
            line_no: 1,
            item_id: PADS,
            qty: '-1.000',
            unit_price: '430000',
            line_total: '-430000',
            original_line_id: ID('91'),
          }),
        ],
      },
      'cursor2',
    );
    expect(returnableBill(db, PULLED.id)!.lines[0]!.returned).toEqual({ qty: 0, refund: 0 });
  });

  it("a pulled bill's Labour Charges can come back once, here or on the server", () => {
    expect(returnableBill(db, PULLED.id)!.labour).toEqual([
      { lineNo: 2, fitterId: AKRAM, amount: 200000, refunded: false },
    ]);
    refunding(PULLED.id);
    const r = finalizeReturn(cash(-200000));
    expect(SaleDocumentV2.safeParse(r).success).toBe(true);
    expect(r.labour).toEqual([
      {
        lineNo: 1,
        fitterId: AKRAM,
        amount: -200000,
        returnOf: { documentId: PULLED.id, number: PULLED.number, lineNo: 2 },
      },
    ]);
    expect(returnableBill(db, PULLED.id)!.labour[0]!.refunded).toBe(true);
  });

  it('Labour Charges a corrected return no longer refunds can be refunded again (W2-54 part C)', () => {
    refunding(PULLED.id);
    const r = finalizeReturn(cash(-200000));
    const returnRow = (id: string, number: string, status: string, total: string, replaces: string | null) =>
      row({
        id,
        number,
        device_id: r.deviceId,
        kind: 'return',
        status,
        business_date: r.businessDate,
        created_at_device: r.createdAt,
        customer_party_id: null,
        walkin_phone: null,
        total,
        return_of_id: PULLED.id,
        replaces_id: replaces,
      });
    applyPull(
      db,
      {
        bills: [
          returnRow(r.id, r.number, 'replaced', '-200000', null),
          returnRow(ID('b9'), `${r.number}-1`, 'finalized', '0', r.id),
        ],
        bill_labour: [
          row({
            id: ID('95'),
            document_id: r.id,
            line_no: 1,
            fitter_party_id: AKRAM,
            amount: '-200000',
            original_labour_line_id: ID('93'),
          }),
        ],
      },
      'cursor2',
    );
    expect(returnableBill(db, PULLED.id)!.labour[0]!.refunded).toBe(false);
  });

  it("this counter's own bill: sold with Labour Charges, refundable, refused while one waits for an approval", () => {
    // The shop row from before W2-39 has no limit: Rs 10,000, as every shop started.
    expect(checkoutSettings(db)!.labourLimit).toBe(1000000);
    const labour = [{ id: 'k1', fitterId: AKRAM, amount: money(150000), approval: null }];
    saveOpenBill(db, SARA, {
      version: 1,
      bill: { ...emptyBill(SARA, ID('b1')), lines: [padsLine], labour },
      items,
    });
    const sold = finalizeSale(db, {
      userId: SARA,
      ...made(),
      tender: cash(600000),
      offline: false,
      creditApproval: null,
    }).document as SaleDocument;
    expect(sold.amounts).toMatchObject({ subtotal: 450000, labourTotal: 150000, total: 600000 });
    expect(returnableBill(db, sold.id)!.labour).toEqual([
      { lineNo: 2, fitterId: AKRAM, amount: 150000, refunded: false },
    ]);
    // The owner lowers the limit to Rs 1,000: a charge of Rs 1,500 without an approval is refused at payment.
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
            labour_approval_limit: '100000',
            row_version: '2',
          }),
        ],
      },
      'cursor-limit',
    );
    expect(checkoutSettings(db)!.labourLimit).toBe(100000);
    saveOpenBill(db, SARA, { version: 1, bill: { ...emptyBill(SARA, ID('b1')), labour }, items: {} });
    expect(() =>
      finalizeSale(db, {
        userId: SARA,
        ...made(),
        tender: cash(150000),
        offline: false,
        creditApproval: null,
      }),
    ).toThrow(expect.objectContaining({ code: 'labour_approval_pending' }) as object);
  });

  it('drops the labour lines with their bills after 90 days', () => {
    pruneBills(db, '2027-01-31');
    expect(Number(db.selectValue('SELECT count(*) FROM bill_labour'))).toBe(0);
  });
});
