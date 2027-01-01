// @vitest-environment node
import {
  CashHandoverV1,
  CashMovementV1,
  CashMovementV2,
  CashSessionV2,
  CustomerCollectionV1,
} from '@erp/contracts';
import { DomainError, money } from '@erp/domain';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { OpenBill } from '../bill/open-bill';
import { NEWEST } from '../search/bill-query';
import { finalizeSale, type FinalizeRequest } from './checkout';
import { findBillList } from './find-bill';
import {
  deskBill,
  closeSession,
  confirmHandover,
  deskCustomer,
  deskLookups,
  deskState,
  giveBackVoidCash,
  openSession,
  receiveCollection,
  recordCashMovement,
  type HandoverRequest,
} from './desk';
import { migrate } from './migrate';
import { ackPush } from './outbox';
import { applyPull, saveOpenBill, setDevice, setSync } from './repo';
import { wrapOo1, type SqlDb } from './sql';

// The cash desk's local side (W1-10, cash desk spec, rule 6), on real SQLite: sessions and handovers are documents
// written with their outbox rows in one transaction, and a refused one writes nothing.

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>;
let db: SqlDb;

const ID = (n: string) => `019a0000-0000-7000-8000-0000000000${n}`;
const ALI = ID('a5');
const BILAL = ID('a6');
const SARA = ID('a1');
const T0 = Date.parse('2026-11-02T10:15:30.000Z');
let n = 0;
const made = () => {
  n += 1;
  return {
    id: `019a3f6e-7b10-7c3a-9d2e-${String(n).padStart(12, '0')}`,
    createdAtMs: T0 + n * 1000,
    clientVersion: '0.8.0',
  };
};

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
const queued = (number: string, cashDue: number, over: Record<string, unknown> = {}) =>
  row({
    id: `019a5000-0000-7000-8000-${number.slice(-12).replace(/\D/g, '0').padStart(12, '0')}`,
    number,
    device_id: ID('d3'),
    salesperson_user_id: SARA,
    created_at_device: '2026-11-02T10:10:00.000Z',
    business_date: '2026-11-02',
    cash_due: String(cashDue),
    cash_received: '500000',
    change_due: String(500000 - cashDue),
    handover_status: 'pending',
    status: 'finalized',
    ...over,
  });

/** Desk D01 with Ali and Bilal (cashiers), Sara (a salesman), Delux's cash method and two bills in the queue. */
function ready(kind: 'cash_desk' | 'counter' = 'cash_desk') {
  setDevice(db, { deviceId: ID('d9'), tenantId: ID('f1'), branchId: ID('e1'), code: 'D01', kind });
  applyPull(
    db,
    {
      tenant: [
        row({
          id: ID('f1'),
          name: 'Delux Autos',
          timezone: 'Asia/Karachi',
          cash_rounding_increment: '100',
          day_cutoff_hour: 4,
        }),
      ],
      users: [user(ALI, 'ali'), user(BILAL, 'bilal'), user(SARA, 'sara')],
      roles: [
        role(ID('r5'), ['pos.sale.create', 'cash.handover.receive', 'cash.refund.pay', 'cash.session.close']),
        role(ID('r1'), ['pos.sale.create']),
      ],
      user_roles: [
        row({ id: ID('u5'), user_id: ALI, role_id: ID('r5'), branch_id: null }),
        row({ id: ID('u6'), user_id: BILAL, role_id: ID('r5'), branch_id: null }),
        row({ id: ID('u1'), user_id: SARA, role_id: ID('r1'), branch_id: null }),
      ],
      payment_methods: [
        row({
          id: ID('91'),
          code: 'cash',
          name: 'Cash',
          is_cash: true,
          requires_reference: false,
          is_active: true,
          sort: 1,
        }),
      ],
      device: [row({ id: ID('d9'), code: 'D01', print_profile_id: null, status: 'active' })],
      cash_queue: [
        queued('C03-S000412', 432000),
        queued('C03-S000415', -45000, { cash_received: null, change_due: null }),
      ],
    },
    'cursor',
  );
}

const count = (sql: string) => Number(db.selectValue(sql));
const open = (userId = ALI, float = 500000) =>
  openSession(db, { userId, openingFloat: money(float), ...made() });
const hand = (over: Partial<HandoverRequest> = {}) =>
  confirmHandover(db, {
    userId: ALI,
    billNumber: 'C03-S000412',
    cashReceived: null,
    method: 'queue',
    code: null,
    ...made(),
    ...over,
  });
const refused = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(DomainError);
    return (err as DomainError).code;
  }
  throw new Error('expected a refusal');
};

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});
beforeEach(() => {
  db = wrapOo1(new sqlite3.oo1.DB(':memory:'));
  migrate(db);
  ready();
});

describe('the session (CSH-01)', () => {
  it('opens with its float: one Z document, its outbox row and the session row', () => {
    const z = open();
    expect(CashSessionV2.safeParse(z).success).toBe(true);
    expect(z).toMatchObject({ number: 'D01-Z000001', event: 'open', openingFloat: 500000, userId: ALI });
    expect(count("SELECT count(*) FROM outbox WHERE family = 'Z'")).toBe(1);
    expect(deskState(db, T0).session).toMatchObject({
      id: z.id,
      cashierId: ALI,
      status: 'open',
      handedIn: 0,
      paidOut: 0,
      expected: 500000,
    });
  });

  it('refuses a second open, and a salesman, and writes nothing', () => {
    open();
    expect(refused(() => open(BILAL))).toBe('session_open');
    db.exec('DELETE FROM cash_sessions');
    expect(refused(() => open(SARA))).toBe('not_permitted');
    expect(count("SELECT count(*) FROM outbox WHERE family = 'Z'")).toBe(1);
    expect(db.selectValue("SELECT next_seq FROM local_series WHERE family = 'Z'")).toBe(2);
  });

  it('closes with the expected cash, by another cashier too (owner answer 1); then nothing more is taken', () => {
    open();
    hand();
    hand({ billNumber: 'C03-S000415' });
    // Counted exactly: Rs 5,000 + 4,320 − 450 (W1-11).
    const z = closeSession(db, {
      userId: BILAL,
      counts: { '500000': 1, '100000': 3, '50000': 1, '10000': 3, '5000': 1, '2000': 1 },
      reason: null,
      note: null,
      acknowledgerId: null,
      leftInDrawer: null,
      ...made(),
    });
    expect(CashSessionV2.safeParse(z).success).toBe(true);
    expect(z).toMatchObject({ event: 'close', expectedCash: 500000 + 432000 - 45000, userId: BILAL });
    expect(deskState(db, T0).session?.status).toBe('closed');
    db.exec("UPDATE cash_queue SET handover_status = 'pending'");
    expect(refused(() => hand({ billNumber: 'C03-S000412', userId: ALI }))).toBe('no_session');
    expect(
      refused(() =>
        closeSession(db, {
          userId: ALI,
          counts: {},
          reason: null,
          note: null,
          acknowledgerId: null,
          leftInDrawer: null,
          ...made(),
        }),
      ),
    ).toBe('no_session');
  });
});

describe('handovers (CSH-02, CSH-03, CSH-04)', () => {
  beforeEach(() => {
    open();
  });

  it('confirms a queued bill as shown: an H document with its outbox row, counted in the session', () => {
    const h = hand();
    expect(CashHandoverV1.safeParse(h).success).toBe(true);
    expect(h).toMatchObject({
      number: 'D01-H000001',
      kind: 'in',
      amount: 432000,
      cashReceived: 500000,
      changeGiven: 68000,
      saleDocumentId: expect.any(String) as string,
      method: 'queue',
    });
    expect(count("SELECT count(*) FROM outbox WHERE family = 'H'")).toBe(1);
    const state = deskState(db, T0 + 60_000);
    expect(state.local).toEqual([
      { billNumber: 'C03-S000412', kind: 'in', number: 'D01-H000001', cashierId: ALI, at: h.createdAt },
    ]);
    expect(state.session).toMatchObject({ handedIn: 432000, expected: 932000 });
  });

  it('keeps a correction on the handover, never on the bill', () => {
    const h = hand({ cashReceived: money(1000000) });
    expect(h).toMatchObject({ cashReceived: 1000000, changeGiven: 568000, correctedFrom: 500000 });
    expect(db.selectValue("SELECT cash_received FROM cash_queue WHERE number = 'C03-S000412'")).toBe(500000);
  });

  // W2-50 (D-159): the difference of a bill corrected in the back office, tagged with the version it replaces.
  it('tags a correction in the queue with the bill it corrects', () => {
    const idOf = (number: string) => (queued(number, 0) as Record<string, unknown>)['id'];
    const bill = (number: string, over: Record<string, unknown> = {}) =>
      row({
        id: idOf(number),
        number,
        device_id: ID('d3'),
        kind: 'sale',
        status: 'finalized',
        business_date: '2026-11-02',
        created_at_device: '2026-11-02T10:10:00.000Z',
        customer_party_id: null,
        walkin_phone: null,
        total: '500000',
        return_of_id: null,
        ...over,
      });
    applyPull(
      db,
      {
        bills: [
          bill('C03-S000412', { status: 'replaced' }),
          bill('C03-S000412-1', { replaces_id: idOf('C03-S000412') }),
        ],
        cash_queue: [
          queued('C03-S000412', 432000, { handover_status: 'received', status: 'replaced' }),
          queued('C03-S000412-1', -40000, { cash_received: null, change_due: null }),
        ],
      },
      'cursor-c',
    );
    const queue = deskState(db).queue;
    expect(queue.find((e) => e.number === 'C03-S000412-1')).toMatchObject({
      cashDue: -40000,
      replaces: 'C03-S000412',
    });
    expect(queue.find((e) => e.number === 'C03-S000415')).toMatchObject({ replaces: null });
  });

  it('pays out a refund', () => {
    const h = hand({ billNumber: 'C03-S000415' });
    expect(h).toMatchObject({ kind: 'payout', amount: 45000, cashReceived: null, changeGiven: null });
    expect(deskState(db, T0).session).toMatchObject({ paidOut: 45000, expected: 455000 });
  });

  it('records an offline scan of a bill not in the queue from its code', () => {
    const h = hand({ billNumber: 'C04-S000077', method: 'scan', code: { cashDue: money(125000) } });
    expect(h).toMatchObject({
      billNumber: 'C04-S000077',
      saleDocumentId: null,
      amount: 125000,
      cashReceived: null,
    });
    expect(CashHandoverV1.safeParse(h).success).toBe(true);
  });

  it('refuses a second handover of a bill, a bill not in the queue without its code, and another cashier; writing nothing', () => {
    hand();
    expect(refused(() => hand({ method: 'scan' }))).toBe('already_handed_over');
    expect(refused(() => hand({ billNumber: 'C04-S000077' }))).toBe('nothing_to_collect');
    expect(refused(() => hand({ billNumber: 'C03-S000415', userId: BILAL }))).toBe('not_session_cashier');
    expect(count("SELECT count(*) FROM outbox WHERE family = 'H'")).toBe(1);
    expect(db.selectValue("SELECT next_seq FROM local_series WHERE family = 'H'")).toBe(2);
  });

  it('refuses a bill the server says is already received', () => {
    db.exec("UPDATE cash_queue SET handover_status = 'received' WHERE number = 'C03-S000412'");
    expect(refused(() => hand())).toBe('already_handed_over');
  });

  it("leaves handovers and sessions out of Find bill (W2-49): they aren't bills", () => {
    hand();
    const ask = { text: '', period: 'last90', sort: NEWEST } as const;
    expect(findBillList(db, ask, { unit: money(100), today: '2026-11-02', split: 'Split' }).ids).toEqual([]);
  });
});

describe('a cash sale on the desk itself (PRD W4.5, owner answer 4)', () => {
  const bill = {
    version: 1,
    bill: {
      version: 1,
      sellerId: SARA,
      tierId: ID('b1'),
      lines: [
        {
          id: 'l1',
          itemId: ID('c1'),
          qty: 1000,
          allowsFraction: false,
          list: 80000,
          floor: null,
          unitPrice: 80000,
          approval: null,
        },
      ],
      billDiscount: 0,
      billApproval: null,
    },
    items: { [ID('c1')]: { code: 'OIL001', name: 'OIL', variant: null, spec: null } },
  } as unknown as OpenBill;
  const sell = (): ReturnType<typeof finalizeSale> => {
    saveOpenBill(db, SARA, bill);
    const req: FinalizeRequest = {
      userId: SARA,
      ...made(),
      tender: {
        payments: [{ method: 'cash', amount: money(80000), reference: null }],
        cashReceived: money(100000),
      },
      offline: false,
      creditApproval: null,
    };
    return finalizeSale(db, req);
  };

  it("is handed over to the open session in the same transaction, by the session's cashier", () => {
    open();
    const r = sell();
    expect(r.handover).toMatchObject({
      billNumber: r.document.number,
      saleDocumentId: r.document.id,
      method: 'auto',
      cashierId: ALI,
      amount: 80000,
      cashReceived: 100000,
      changeGiven: 20000,
    });
    expect(db.selectObjects('SELECT family FROM outbox ORDER BY family').map((x) => x['family'])).toEqual([
      'H',
      'S',
      'Z',
    ]);
  });

  it('waits in the queue when no session is open', () => {
    expect(sell().handover).toBeNull();
    expect(count("SELECT count(*) FROM outbox WHERE family = 'H'")).toBe(0);
  });

  it('is never made on a counter', () => {
    open();
    ready('counter');
    expect(sell().handover).toBeNull();
  });
});

// W1-11 (cash desk spec, rule 6): a collection, a cash-out and the counted close are documents written with their
// outbox rows in one transaction; the expected cash counts all of them; the next open knows what stayed.
describe('collections, cash-out and the counted close (CSH-05…CSH-07)', () => {
  const CUSTOMER = ID('c1');
  const SUPPLIER = ID('c2');
  beforeEach(() => {
    applyPull(
      db,
      {
        roles: [
          role(ID('r5'), [
            'pos.sale.create',
            'cash.handover.receive',
            'cash.refund.pay',
            'cash.collection.receive',
            'cash.movement.create',
            'cash.session.close',
          ]),
          role(ID('r2'), ['cash.session.close', 'cash.variance.approve']),
        ],
        users: [user(ID('a2'), 'imran')],
        user_roles: [row({ id: ID('u2'), user_id: ID('a2'), role_id: ID('r2'), branch_id: null })],
        payment_methods: [
          row({
            id: ID('92'),
            code: 'raast',
            name: 'Raast',
            is_cash: false,
            requires_reference: true,
            is_active: true,
            sort: 2,
          }),
        ],
        customers: [
          row({ id: CUSTOMER, code: 'C0042', name: 'Ali Autos', phones: [], city: null, status: 'active' }),
        ],
        customer_accounts: [
          row({
            id: ID('ca'),
            party_id: CUSTOMER,
            price_tier_id: ID('t1'),
            credit_allowed: true,
            credit_limit: null,
            offline_daily_cap: '0',
          }),
        ],
        customer_balances: [
          row({ party_id: CUSTOMER, balance: '1250000', updated_at: '2026-11-02T00:00:00Z' }),
        ],
        suppliers: [
          row({
            id: SUPPLIER,
            code: 'S0007',
            name: 'Addi Traders',
            phones: [],
            city: null,
            status: 'active',
          }),
        ],
        supplier_balances: [
          row({ party_id: SUPPLIER, balance: '900000', updated_at: '2026-11-02T00:00:00Z' }),
        ],
        expense_categories: [
          row({ id: ID('e7'), code: 'GENERAL', name: 'General expenses', is_active: true }),
        ],
        bank_accounts: [
          row({ id: ID('b1'), code: 'soneri', name: 'Soneri', kind: 'bank', is_active: true }),
          row({ id: ID('b2'), code: 'jazzcash', name: 'JazzCash', kind: 'wallet', is_active: true }),
        ],
      },
      'cursor-2',
    );
    open();
  });

  const collect = (over: Partial<Parameters<typeof receiveCollection>[1]> = {}) =>
    receiveCollection(db, {
      userId: ALI,
      partyId: CUSTOMER,
      methodId: ID('91'),
      amount: money(500000),
      reference: null,
      note: null,
      ...made(),
      ...over,
    });
  const out = (over: Partial<Parameters<typeof recordCashMovement>[1]> = {}) =>
    recordCashMovement(db, {
      userId: ALI,
      kind: 'expense',
      amount: money(20000),
      expenseCategoryId: ID('e7'),
      supplierId: null,
      bankAccountId: null,
      note: 'tea',
      reference: null,
      overDrawerConfirmed: false,
      ...made(),
      ...over,
    });
  const close = (over: Partial<Parameters<typeof closeSession>[1]> = {}) =>
    closeSession(db, {
      userId: ALI,
      counts: {},
      reason: null,
      note: null,
      acknowledgerId: null,
      leftInDrawer: null,
      ...made(),
      ...over,
    });

  it("offers the desk's methods (not on account), categories, suppliers with balances and banks only", () => {
    const l = deskLookups(db);
    expect(l.methods.map((m) => m.code)).toEqual(['cash', 'raast']);
    expect(l.suppliers).toEqual([
      { partyId: SUPPLIER, code: 'S0007', name: 'Addi Traders', balance: 900000 },
    ]);
    expect(l.banks.map((b) => b.name)).toEqual(['Soneri']);
  });

  it('records a cash collection as an R document with its outbox row; the balance here goes down until synced', () => {
    const r = collect();
    expect(CustomerCollectionV1.safeParse(r).success).toBe(true);
    expect(r).toMatchObject({
      number: 'D01-R000001',
      amount: 500000,
      balanceBefore: 1250000,
      methodCode: 'cash',
    });
    expect(count("SELECT count(*) FROM outbox WHERE family = 'R'")).toBe(1);
    expect(deskCustomer(db, CUSTOMER, T0)?.balance).toBe(750000);
    expect(deskCustomer(db, CUSTOMER, T0)?.lastCollection).toMatchObject({
      number: 'D01-R000001',
      amount: 500000,
    });
    expect(deskState(db, T0).session).toMatchObject({ collected: 500000, expected: 1000000 });
  });

  it('keeps a Raast collection out of the drawer, and refuses one without its reference, writing nothing', () => {
    expect(refused(() => collect({ methodId: ID('92') }))).toBe('reference_required');
    expect(count("SELECT count(*) FROM outbox WHERE family = 'R'")).toBe(0);
    collect({ methodId: ID('92'), reference: 'TX-1', amount: money(250050) });
    expect(deskState(db, T0).session).toMatchObject({ collected: 0, expected: 500000 });
  });

  it('records cash-outs as M documents and asks before paying out more than the drawer should hold', () => {
    const m = out();
    expect(CashMovementV1.safeParse(m).success).toBe(true);
    expect(m).toMatchObject({ number: 'D01-M000001', targetName: 'General expenses' });
    out({
      kind: 'supplier_payment',
      expenseCategoryId: null,
      supplierId: SUPPLIER,
      amount: money(100000),
      note: 'runner',
    });
    expect(
      refused(() => out({ kind: 'bank_deposit', expenseCategoryId: null, bankAccountId: ID('b2') })),
    ).toBe('missing_target');
    expect(refused(() => out({ amount: money(9_000_000) }))).toBe('over_drawer');
    out({
      kind: 'to_safe',
      expenseCategoryId: null,
      note: null,
      amount: money(9_000_000),
      overDrawerConfirmed: true,
    });
    out({ kind: 'from_safe', expenseCategoryId: null, note: null, amount: money(50000) });
    expect(deskState(db, T0).session).toMatchObject({
      cashOut: 20000 + 100000 + 9_000_000,
      fromSafe: 50000,
      expected: 500000 - 20000 - 100000 - 9_000_000 + 50000,
    });
  });

  it("closes with a count Rs 300 short, the manager's acknowledgement and Rs 5,000 left; the next open knows it", () => {
    collect();
    // Expected: 5,000 float + 5,000 collected = 10,000; counted 9,700.
    const z = close({
      counts: { '500000': 1, '100000': 4, '50000': 1, '10000': 2 },
      reason: 'change_error',
      acknowledgerId: ID('a2'),
      leftInDrawer: money(500000),
    });
    expect(CashSessionV2.safeParse(z).success).toBe(true);
    expect(z).toMatchObject({
      expectedCash: 1000000,
      countedCash: 970000,
      variance: -30000,
      acknowledgedByUserId: ID('a2'),
      leftInDrawer: 500000,
    });
    expect(deskState(db, T0).session).toMatchObject({
      status: 'closed',
      variance: -30000,
      leftInDrawer: 500000,
    });
    const next = open(ALI, 480000);
    expect(next).toMatchObject({ openingFloat: 480000, floatExpected: 500000 });
  });

  it('refuses a short close without a reason, or acknowledged by its own cashier, writing nothing', () => {
    expect(refused(() => close({ counts: { '100000': 4 } }))).toBe('reason_required');
    expect(refused(() => close({ counts: { '100000': 4 }, reason: 'unknown', acknowledgerId: ALI }))).toBe(
      'own_variance',
    );
    expect(count("SELECT count(*) FROM outbox WHERE family = 'Z'")).toBe(1);
    expect(deskState(db, T0).session?.status).toBe('open');
  });
});

describe('voids and returns by payment at the desk (W1-23, D-111)', () => {
  const TARIQ = ID('a2');
  const pullQueue = (rows: Record<string, unknown>[]) => applyPull(db, { cash_queue: rows }, 'cursor');
  const giveBack = (over: { userId?: string; approverId?: string; billNumber?: string } = {}) =>
    giveBackVoidCash(db, { userId: ALI, approverId: TARIQ, billNumber: 'C03-S000412', ...made(), ...over });
  beforeEach(() => {
    applyPull(
      db,
      {
        users: [user(TARIQ, 'tariq')],
        roles: [role(ID('r2'), ['pos.sale.create', 'pos.void'])],
        user_roles: [row({ id: ID('u2'), user_id: TARIQ, role_id: ID('r2'), branch_id: null })],
      },
      'cursor',
    );
    open();
  });

  it("keeps a refund until its bill's cash comes in (guard 2): collect the bill first, then pay out", () => {
    pullQueue([
      queued('C03-S000415', -45000, {
        cash_received: null,
        change_due: null,
        return_of_number: 'C03-S000412',
      }),
    ]);
    expect(refused(() => hand({ billNumber: 'C03-S000415' }))).toBe('original_unpaid');
    expect(count("SELECT count(*) FROM outbox WHERE family = 'H'")).toBe(0);
    hand();
    expect(hand({ billNumber: 'C03-S000415' }).kind).toBe('payout');
  });

  it("pays out a refund whose bill was paid at another desk, or that it can't link (a scanned code)", () => {
    pullQueue([
      queued('C03-S000412', 432000, { handover_status: 'received' }),
      queued('C03-S000415', -45000, {
        cash_received: null,
        change_due: null,
        return_of_number: 'C03-S000412',
      }),
    ]);
    expect(hand({ billNumber: 'C03-S000415' }).kind).toBe('payout');
    const scanned = hand({ billNumber: 'C04-S000009', method: 'scan', code: { cashDue: money(-30000) } });
    expect(scanned).toMatchObject({ kind: 'payout', amount: 30000 });
  });

  it("lists the cash it took for a voided bill and gives it back with a manager's PIN, out of the expected cash", () => {
    hand();
    pullQueue([
      queued('C03-S000412', 432000, {
        status: 'voided',
        handover_status: 'received',
        void_number: 'C03-V000004',
      }),
    ]);
    expect(deskState(db, T0).voidCash).toEqual([
      {
        // Whose box it waits in (W2-66).
        id: '019a5000-0000-7000-8000-000300000412',
        sellerId: SARA,
        number: 'C03-S000412',
        voidNumber: 'C03-V000004',
        amount: 432000,
        createdAt: '2026-11-02T10:10:00.000Z',
      },
    ]);
    const before = deskState(db, T0).session!.expected;
    // Never the session's cashier, and only someone who may void (owner answer 1).
    expect(refused(() => giveBack({ approverId: ALI }))).toBe('approver_is_cashier');
    expect(refused(() => giveBack({ approverId: SARA }))).toBe('approver_not_permitted');
    expect(refused(() => giveBack({ userId: BILAL }))).toBe('not_session_cashier');
    expect(count("SELECT count(*) FROM outbox WHERE family = 'M'")).toBe(0);

    const m = giveBack();
    expect(m).toMatchObject({
      version: 2,
      kind: 'void_cash',
      amount: 432000,
      billNumber: 'C03-S000412',
      approvedByUserId: TARIQ,
    });
    expect(CashMovementV2.safeParse(m).success).toBe(true);
    expect(count("SELECT count(*) FROM outbox WHERE family = 'M'")).toBe(1);
    const after = deskState(db, T0);
    expect(after.voidCash).toEqual([]);
    expect(after.session!.expected).toBe(before - 432000);
    expect(refused(() => giveBack())).toBe('already_given_back');
  });

  it('lists a voided bill another desk took cash for, and not one given back elsewhere', () => {
    pullQueue([
      queued('C03-S000412', 432000, {
        status: 'voided',
        handover_status: 'received',
        void_number: 'C03-V000004',
      }),
      queued('C03-S000420', 100000, {
        status: 'voided',
        handover_status: 'received',
        void_number: 'C03-V000005',
        cash_given_back_number: 'D02-M000003',
      }),
      queued('C03-S000421', 100000, { status: 'voided', void_number: 'C03-V000006' }),
    ]);
    expect(deskState(db, T0).voidCash.map((v) => [v.number, v.amount])).toEqual([['C03-S000412', 432000]]);
    expect(refused(() => giveBack({ billNumber: 'C03-S000420' }))).toBe('already_given_back');
    expect(refused(() => giveBack({ billNumber: 'C03-S000421' }))).toBe('no_cash_taken');
  });
});

describe('what the desk did with a bill (W2-66 part C, D-174)', () => {
  const TARIQ = ID('a2');
  const pullQueue = (rows: Record<string, unknown>[]) => applyPull(db, { cash_queue: rows }, 'cursor');
  const NOTHING = { here: null, done: false, voided: false, back: null };

  it("a bill that waits: the salesman's figures; one the desk knows nothing of: null", () => {
    expect(deskBill(db, 'C03-S000412')).toEqual({
      ...NOTHING,
      kind: 'in',
      cashReceived: 500000,
      changeDue: 68000,
    });
    expect(deskBill(db, 'C03-S000415')).toMatchObject({ ...NOTHING, kind: 'payout' });
    // Paid without cash, or older than what the desk keeps.
    expect(deskBill(db, 'C03-S999999')).toBeNull();
  });

  it('a bill it took: when, who, on which number, the cash and the change, and the figure it replaced', () => {
    open();
    const h = hand({ cashReceived: money(450000) });
    expect(deskBill(db, 'C03-S000412')).toMatchObject({
      kind: 'in',
      done: true,
      here: {
        number: h.number,
        at: h.createdAt,
        cashierId: ALI,
        cashReceived: 450000,
        changeGiven: 18000,
        correctedFrom: 500000,
      },
    });
    const out = hand({ billNumber: 'C03-S000415' });
    expect(deskBill(db, 'C03-S000415')).toMatchObject({
      kind: 'payout',
      done: true,
      here: { number: out.number, cashReceived: null, changeGiven: null, correctedFrom: null },
    });
  });

  it('a bill known only from its paper, and one another desk took: only that it was', () => {
    open();
    const h = hand({ billNumber: 'C04-S000077', method: 'scan', code: { cashDue: money(125000) } });
    expect(deskBill(db, 'C04-S000077')).toMatchObject({ kind: 'in', done: true, here: { number: h.number } });
    pullQueue([queued('C03-S000412', 432000, { handover_status: 'received' })]);
    expect(deskBill(db, 'C03-S000412')).toMatchObject({ here: null, done: true, voided: false });
  });

  it('a voided bill: its cash still here, then given back by this desk; or by another', () => {
    applyPull(
      db,
      {
        users: [user(TARIQ, 'tariq')],
        roles: [role(ID('r2'), ['pos.sale.create', 'pos.void'])],
        user_roles: [row({ id: ID('u2'), user_id: TARIQ, role_id: ID('r2'), branch_id: null })],
      },
      'cursor',
    );
    open();
    hand();
    const voided = { status: 'voided', handover_status: 'received', void_number: 'C03-V000004' };
    pullQueue([queued('C03-S000412', 432000, voided)]);
    expect(deskBill(db, 'C03-S000412')).toMatchObject({ done: true, voided: true, back: null });
    const m = giveBackVoidCash(db, {
      userId: ALI,
      approverId: TARIQ,
      billNumber: 'C03-S000412',
      ...made(),
    });
    expect(deskBill(db, 'C03-S000412')?.back).toEqual({ number: m.number, at: m.createdAt, cashierId: ALI });
    pullQueue([queued('C03-S000420', 100000, { ...voided, cash_given_back_number: 'D02-M000003' })]);
    expect(deskBill(db, 'C03-S000420')?.back).toEqual({ number: 'D02-M000003', at: null, cashierId: null });
    // Voided before anybody took its cash.
    pullQueue([queued('C03-S000421', 100000, { status: 'voided', void_number: 'C03-V000006' })]);
    expect(deskBill(db, 'C03-S000421')).toMatchObject({ done: false, voided: true, back: null });
  });
});

describe('Fitters to pay (W2-39 part C, D-149)', () => {
  const AKRAM = ID('f5');
  const RAFIQ = ID('f6');
  const NADEEM = ID('f7');
  // C03-S000412 is in the queue, its cash still to come; C03-S000420's cash came in; C03-S000421 was on account.
  const billId = (number: string) =>
    `019a5000-0000-7000-8000-${number.slice(-12).replace(/\D/g, '0').padStart(12, '0')}`;
  const bill = (number: string, over: Record<string, unknown> = {}) =>
    row({
      id: billId(number),
      number,
      device_id: ID('d3'),
      kind: 'sale',
      status: 'finalized',
      business_date: '2026-11-02',
      created_at_device: '2026-11-02T10:10:00.000Z',
      customer_party_id: null,
      walkin_phone: null,
      total: '500000',
      return_of_id: null,
      ...over,
    });
  let lineNo = 0;
  const labour = (number: string, fitter: string, amount: number) => {
    lineNo += 1;
    return row({
      id: ID(`l${lineNo}`),
      document_id: billId(number),
      line_no: lineNo,
      fitter_party_id: fitter,
      amount: String(amount),
      original_labour_line_id: null,
    });
  };
  const fitter = (id: string, code: string, name: string, status = 'active') =>
    row({ id, code, name, status });
  const balance = (partyId: string, amount: number) =>
    row({ party_id: partyId, balance: String(amount), updated_at: '2026-11-02T10:12:00Z' });

  beforeEach(() => {
    lineNo = 0;
    applyPull(
      db,
      {
        roles: [
          role(ID('r5'), [
            'pos.sale.create',
            'cash.handover.receive',
            'cash.refund.pay',
            'cash.movement.create',
            'cash.session.close',
          ]),
        ],
        fitters: [
          fitter(AKRAM, 'F01', 'Akram'),
          fitter(RAFIQ, 'F02', 'Rafiq'),
          fitter(NADEEM, 'F03', 'Nadeem', 'inactive'),
          fitter(ID('f8'), 'F04', 'Zubair'),
        ],
        fitter_balances: [balance(AKRAM, 350000), balance(RAFIQ, 80000), balance(NADEEM, 50000)],
        bills: [bill('C03-S000412'), bill('C03-S000420'), bill('C03-S000421')],
        bill_labour: [
          labour('C03-S000412', AKRAM, 200000),
          labour('C03-S000420', AKRAM, 150000),
          labour('C03-S000421', RAFIQ, 80000),
        ],
        cash_queue: [queued('C03-S000420', 432000, { handover_status: 'received' })],
      },
      'cursor-f',
    );
    setSync(db, 'complete_pull_started_at', '2026-11-02T10:13:00.000Z');
    open();
  });

  const pay = (over: Partial<Parameters<typeof recordCashMovement>[1]> = {}) =>
    recordCashMovement(db, {
      userId: ALI,
      kind: 'fitter_payment',
      amount: money(150000),
      expenseCategoryId: null,
      supplierId: null,
      fitterId: AKRAM,
      bankAccountId: null,
      note: null,
      reference: null,
      overDrawerConfirmed: false,
      ...made(),
      ...over,
    });

  it("lists each fitter owed or with jobs today: what is waiting for its bill's cash, and what can be paid now", () => {
    expect(deskState(db, T0).fitters).toEqual([
      {
        partyId: AKRAM,
        code: 'F01',
        name: 'Akram',
        owed: 350000,
        waiting: 200000,
        payableNow: 150000,
        jobs: 2,
        paidToday: 0,
        lastPaidAt: null,
      },
      // On account: no cash to wait for (answer 6).
      expect.objectContaining({ code: 'F02', owed: 80000, waiting: 0, payableNow: 80000, jobs: 1 }),
      // Inactive, still owed.
      expect.objectContaining({ code: 'F03', owed: 50000, payableNow: 50000, jobs: 0 }),
    ]);
    expect(deskLookups(db).fitters).toEqual([
      { partyId: AKRAM, code: 'F01', name: 'Akram', owed: 350000, payableNow: 150000 },
      { partyId: RAFIQ, code: 'F02', name: 'Rafiq', owed: 80000, payableNow: 80000 },
      { partyId: NADEEM, code: 'F03', name: 'Nadeem', owed: 50000, payableNow: 50000 },
    ]);
  });

  it("frees a bill's Labour Charges once its cash is handed in here", () => {
    hand();
    expect(deskState(db, T0).fitters[0]).toMatchObject({ code: 'F01', waiting: 0, payableNow: 350000 });
  });

  it('keeps a voided bill out: its labour is no job and never waits', () => {
    applyPull(db, { bills: [bill('C03-S000412', { status: 'voided' })] }, 'cursor-v');
    expect(deskState(db, T0).fitters[0]).toMatchObject({ code: 'F01', waiting: 0, jobs: 1 });
  });

  it('pays a fitter as an M document with its outbox row; what he can be paid drops until the server knows', () => {
    const m = pay();
    expect(CashMovementV2.safeParse(m).success).toBe(true);
    expect(m).toMatchObject({
      version: 2,
      number: 'D01-M000001',
      kind: 'fitter_payment',
      partyId: AKRAM,
      targetName: 'Akram',
      amount: 150000,
    });
    expect(count("SELECT count(*) FROM outbox WHERE family = 'M'")).toBe(1);
    expect(deskState(db, T0).fitters[0]).toMatchObject({
      owed: 200000,
      waiting: 200000,
      payableNow: 0,
      paidToday: 150000,
      lastPaidAt: m.createdAt,
    });
    expect(deskState(db, T0).session).toMatchObject({ cashOut: 150000, expected: 500000 - 150000 });
    // Synced, and a later complete pull brings the balance with it.
    ackPush(db, [{ id: m.id, status: 'accepted', exceptions: [], error: null }], '2026-11-02T10:20:00.000Z');
    expect(deskState(db, T0).fitters[0]).toMatchObject({ owed: 200000 });
    applyPull(db, { fitter_balances: [balance(AKRAM, 200000)] }, 'cursor-p');
    setSync(db, 'complete_pull_started_at', '2026-11-02T10:21:00.000Z');
    expect(deskState(db, T0).fitters[0]).toMatchObject({ owed: 200000, paidToday: 150000 });
  });

  // W2-50 (D-159): a bill corrected in the back office comes as a new version replacing the old one.
  it("counts a correction's Labour Charges once: what it added waits for its cash, and it is no new job", () => {
    applyPull(
      db,
      {
        bills: [
          bill('C03-S000412', { status: 'replaced' }),
          bill('C03-S000412-1', { replaces_id: billId('C03-S000412') }),
        ],
        // The correction keeps Akram's Rs 2,000 and adds Rs 500; the desk still has its Rs 500 to collect.
        bill_labour: [labour('C03-S000412-1', AKRAM, 250000)],
        cash_queue: [
          queued('C03-S000412', 432000, { handover_status: 'received', status: 'replaced' }),
          queued('C03-S000412-1', 50000, { cash_received: null, change_due: null }),
        ],
      },
      'cursor-c',
    );
    expect(deskState(db, T0).fitters[0]).toMatchObject({ code: 'F01', waiting: 50000, jobs: 2 });
  });

  it('a fitter who owes the shop pays it back: an M document, cash in, and nothing more is owed', () => {
    applyPull(db, { fitter_balances: [balance(RAFIQ, -100000)] }, 'cursor-o');
    expect(deskState(db, T0).fitters.find((f) => f.code === 'F02')).toMatchObject({ owed: -100000 });
    expect(deskLookups(db).fittersOwing).toEqual([
      { partyId: RAFIQ, code: 'F02', name: 'Rafiq', owes: 100000 },
    ]);
    expect(refused(() => pay({ kind: 'fitter_payback', fitterId: RAFIQ, amount: money(150000) }))).toBe(
      'over_owed',
    );
    const m = pay({ kind: 'fitter_payback', fitterId: RAFIQ, amount: money(100000) });
    expect(CashMovementV2.safeParse(m).success).toBe(true);
    expect(m).toMatchObject({ version: 2, kind: 'fitter_payback', partyId: RAFIQ, targetName: 'Rafiq' });
    // Cash in: the drawer should hold more, and the paid-out figure doesn't move.
    expect(deskState(db, T0).session).toMatchObject({
      cashOut: 0,
      fromSafe: 0,
      paidBack: 100000,
      expected: 600000,
    });
    expect(deskState(db, T0).fitters.find((f) => f.code === 'F02')).toMatchObject({ owed: 0, paidToday: 0 });
    expect(deskLookups(db).fittersOwing).toEqual([]);
  });

  // W2-68 (D-176): what makes up each fitter's amount, with each bill's number and time.
  describe('their jobs, by bill', () => {
    const day = (id: string) => deskState(db, T0).fitterDays[id];

    it('number, time and amount, oldest first, and whether the bill is paid; the rest is from before', () => {
      applyPull(
        db,
        { bills: [bill('C03-S000420', { created_at_device: '2026-11-02T09:05:00.000Z' })] },
        'cursor-t',
      );
      expect(day(AKRAM)).toEqual({
        lines: [
          {
            documentId: billId('C03-S000420'),
            kind: 'job',
            amount: 150000,
            waiting: false,
            number: 'C03-S000420',
            at: '2026-11-02T09:05:00.000Z',
          },
          {
            documentId: billId('C03-S000412'),
            kind: 'job',
            amount: 200000,
            waiting: true,
            number: 'C03-S000412',
            at: '2026-11-02T10:10:00.000Z',
          },
        ],
        fromBefore: 0,
        paidToday: 0,
        paidBack: 0,
      });
      // Owed from another day, no job today.
      expect(day(NADEEM)).toEqual({ lines: [], fromBefore: 50000, paidToday: 0, paidBack: 0 });
      // Nothing today and nothing owed: not on the desk.
      expect(day(ID('f8'))).toBeUndefined();
    });

    it("the bill's cash comes in: its job waits no longer, and its amount can be paid", () => {
      expect(day(AKRAM)?.lines.map((l) => l.waiting)).toEqual([true, false]);
      hand();
      expect(day(AKRAM)?.lines.map((l) => l.waiting)).toEqual([false, false]);
      expect(deskState(db, T0).fitters[0]).toMatchObject({ payableNow: 350000 });
    });

    it('a voided bill is no job; a correction shows its difference under its own number', () => {
      applyPull(
        db,
        {
          bills: [
            bill('C03-S000420', { status: 'voided' }),
            bill('C03-S000412', { status: 'replaced' }),
            bill('C03-S000412-1', {
              replaces_id: billId('C03-S000412'),
              created_at_device: '2026-11-02T10:12:00.000Z',
            }),
          ],
          bill_labour: [labour('C03-S000412-1', AKRAM, 170000)],
          fitter_balances: [balance(AKRAM, 170000)],
        },
        'cursor-w',
      );
      expect(day(AKRAM)?.lines).toMatchObject([
        { number: 'C03-S000412', kind: 'job', amount: 200000 },
        { number: 'C03-S000412-1', kind: 'correction', amount: -30000 },
      ]);
      expect(day(AKRAM)?.fromBefore).toBe(0);
    });

    it('what is paid here shows at once, before the server knows', () => {
      pay({ amount: money(100000) });
      expect(day(AKRAM)).toMatchObject({ fromBefore: 0, paidToday: 100000 });
    });
  });

  it('refuses more than he can be paid now, and a payment without its fitter, writing nothing (answer 1)', () => {
    expect(refused(() => pay({ amount: money(160000) }))).toBe('over_payable');
    expect(refused(() => pay({ fitterId: null }))).toBe('missing_target');
    expect(refused(() => pay({ fitterId: ID('f8') }))).toBe('over_payable');
    expect(count("SELECT count(*) FROM outbox WHERE family = 'M'")).toBe(0);
  });
});
