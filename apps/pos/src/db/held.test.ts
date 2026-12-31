// @vitest-environment node
import { HeldStepV1, type OpenHeldResponse } from '@erp/contracts';
import { DomainError, type HeldStepDocument } from '@erp/domain';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { OpenBill } from '../bill/open-bill';
import {
  adoptHeld,
  clearOpenBill,
  deleteHeld,
  giveBackLost,
  heldAtNumber,
  heldBills,
  holdBill,
  markPickListPrinted,
  openHeld,
  openOver,
  type HoldRequest,
  type OpenHeldRequest,
} from './held';
import { finalizeSale } from './checkout';
import { MIGRATIONS, migrate } from './migrate';
import { ackPush } from './outbox';
import { applyPull, loadOpenBill, saveOpenBill, setDevice } from './repo';
import { wrapOo1, type SqlDb } from './sql';

// Held bills on the counter (POS-08, POS spec §17, W2-71, D-180), on real SQLite: every change writes its step in the
// same transaction, or nothing at all; the branch's held bills are on every counter; nothing expires.

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>;
let db: SqlDb;

const ID = (n: string) => `019a0000-0000-7000-8000-0000000000${n}`;
const SARA = ID('a1');
const ALI = ID('a2');
const NOHOLD = ID('a6');
const OWNER = ID('a7');
const C03 = ID('d1');
const C02 = ID('d2');
/** 14:00 in Karachi on 2026-11-03. */
const T0 = Date.parse('2026-11-03T09:00:00.000Z');

const row = (r: Record<string, unknown>) => ({ row_version: '1', deleted_at: null, ...r });
const user = (id: string, name: string) =>
  row({
    id,
    username: name,
    full_name: name,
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

/** Counter C03: Sara and Ali (salesmen), someone who sells but can't hold, and the owner. */
function ready(to = db) {
  setDevice(to, { deviceId: C03, tenantId: ID('f1'), branchId: ID('e1'), code: 'C03', kind: 'counter' });
  applyPull(
    to,
    {
      tenant: [
        row({
          id: ID('f1'),
          name: 'Delux Autos',
          base_currency: 'PKR',
          currency_minor_units: 2,
          timezone: 'Asia/Karachi',
          locale: 'en-PK',
          cash_rounding_increment: '100',
          day_cutoff_hour: 4,
          closing_time: '20:00:00',
        }),
      ],
      users: [user(SARA, 'sara'), user(ALI, 'ali'), user(NOHOLD, 'nohold'), user(OWNER, 'owner')],
      roles: [
        role(ID('r1'), ['pos.sale.create', 'pos.sale.hold']),
        role(ID('r2'), ['pos.sale.create']),
        role(ID('r3'), ['*']),
      ],
      user_roles: [
        row({ id: ID('u1'), user_id: SARA, role_id: ID('r1'), branch_id: null }),
        row({ id: ID('u2'), user_id: ALI, role_id: ID('r1'), branch_id: null }),
        row({ id: ID('u6'), user_id: NOHOLD, role_id: ID('r2'), branch_id: null }),
        row({ id: ID('u7'), user_id: OWNER, role_id: ID('r3'), branch_id: null }),
      ],
      payment_methods: [
        row({
          id: ID('m1'),
          code: 'cash',
          name: 'Cash',
          is_cash: true,
          requires_reference: false,
          is_active: true,
          sort: 1,
        }),
      ],
    },
    'cursor',
  );
}

const bill = (sellerId: string, unitPrice: number, lines = 1): OpenBill =>
  ({
    version: 1,
    bill: {
      version: 1,
      sellerId,
      tierId: ID('b1'),
      lines: Array.from({ length: lines }, (_, i) => ({
        id: `l${i + 1}`,
        itemId: ID(`c${i + 1}`),
        qty: 1000,
        allowsFraction: false,
        list: unitPrice,
        floor: 90000,
        unitPrice,
        approval: null,
      })),
      billDiscount: 0,
      billApproval: null,
    },
    items: { [ID('c1')]: { code: 'BRPD001', name: 'BRAKE PADS', variant: null, spec: null } },
    customer: { id: ID('b7'), code: 'C0042', name: 'Khan Motors' },
  }) as unknown as OpenBill;

/** A bill with Labour Charges and no item (W2-39). */
const labourOnly = (amount: number): OpenBill => {
  const b = bill(SARA, 0, 0);
  return {
    ...b,
    bill: { ...b.bill, labour: [{ id: 'w1', fitterId: ID('f7'), amount, approval: null }] },
  } as unknown as OpenBill;
};

/** A return marked on the bill, with nothing sold (POS spec §19). */
const returnOnly = (refund: number): OpenBill => {
  const b = bill(SARA, 0, 0);
  return {
    ...b,
    bill: {
      ...b.bill,
      returns: {
        source: { kind: 'none', ref: null },
        lines: [
          {
            id: 'r1',
            itemId: ID('c1'),
            qty: 1000,
            allowsFraction: false,
            reason: 'wrong_part',
            note: null,
            condition: 'resellable',
            originalLineNo: null,
            unitPrice: refund,
            suggested: null,
            refund,
          },
        ],
        approval: null,
      },
    },
  } as unknown as OpenBill;
};

const made = (minutes: number) => ({ atMs: T0 + minutes * 60_000, clientVersion: 'test' });
/** Sara's (or somebody's) bill on screen, held `minutes` after 14:00. */
const holding = (minutes: number, over: Partial<HoldRequest> = {}, open?: OpenBill) => {
  const userId = over.userId ?? SARA;
  saveOpenBill(db, userId, open ?? bill(userId, 140000));
  return holdBill(db, { userId, label: null, ...made(minutes), ...over }).held;
};
let openings = 0;
const recall = (id: string, over: Partial<OpenHeldRequest> = {}) =>
  openHeld(db, {
    id,
    userId: SARA,
    openingId: `019a5000-0000-7000-8000-${String(++openings).padStart(12, '0')}`,
    approvedBy: null,
    swap: false,
    answer: null,
    ...made(30),
    ...over,
  });

const count = (table: string) => Number(db.selectValue(`SELECT count(*) FROM ${table}`));
const steps = () =>
  db
    .selectObjects("SELECT payload FROM outbox WHERE family = 'P' ORDER BY seq")
    .map((r) => JSON.parse(String(r['payload'])) as HeldStepDocument);
const kinds = () => steps().map((s) => s.kind);
const statusOf = (id: string) => db.selectValue('SELECT status FROM held_bills WHERE id = ?', [id]);
const prices = () => heldBills(db).map((h) => h.bill.bill.lines.map((l) => l.unitPrice));
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    if (err instanceof DomainError) return err.code;
    throw err;
  }
  return null;
};
/** The server took everything: the outbox is empty. */
const pushed = () =>
  ackPush(
    db,
    db.selectObjects('SELECT id FROM outbox').map((r) => ({
      id: String(r['id']),
      status: 'accepted' as const,
      exceptions: [],
      error: null,
    })),
    new Date(T0).toISOString(),
  );
/** A held bill as the server sends it: held on C02 by Ali. */
const HELD = '019a6000-0000-7000-8000-000000000001';
const server = (over: Record<string, unknown> = {}) =>
  row({
    id: HELD,
    status: 'held',
    label: 'White Corolla',
    held_at: '2026-11-02T06:00:00.000Z',
    held_by_user_id: ALI,
    held_device_code: 'C02',
    content_step_id: '019a6000-0000-7000-8000-0000000000c1',
    content_device_id: C02,
    content_device_code: 'C02',
    customer_party_id: null,
    line_count: 2,
    total: 300000,
    pick_list_at: null,
    opening_id: null,
    open_device_id: null,
    open_device_code: null,
    open_by_user_id: null,
    opened_at: null,
    bill: bill(ALI, 150000, 2),
    ...over,
  });
const pull = (over: Record<string, unknown> = {}) => applyPull(db, { held_bills: [server(over)] }, 'cursor');
const openAt = (device: string, code: string, opening: string, by = ALI) => ({
  status: 'open',
  opening_id: opening,
  open_device_id: device,
  open_device_code: code,
  open_by_user_id: by,
  opened_at: '2026-11-03T08:00:00.000Z',
});
const agreed = (opening: string, over: Record<string, unknown> = {}, takesOver: string | null = null) =>
  ({
    ok: true,
    takesOver,
    held: server({ ...openAt(C03, 'C03', opening, SARA), ...over }),
  }) as OpenHeldResponse;

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});
beforeEach(() => {
  db = wrapOo1(new sqlite3.oo1.DB(':memory:'));
  migrate(db);
  ready();
  openings = 0;
});

describe('holding a bill', () => {
  it('sets the open bill aside with its label, and writes the step that sends it', () => {
    saveOpenBill(db, SARA, bill(SARA, 140000, 3));
    const { held, step } = holdBill(db, { userId: SARA, label: '  Blue Suzuki  ', ...made(1) });
    expect(held).toMatchObject({ label: 'Blue Suzuki', heldBy: SARA, heldOn: 'C03' });
    expect(held.heldAt).toBe('2026-11-03T09:01:00.000Z');
    expect(loadOpenBill(db, SARA)).toBeNull();
    expect(heldBills(db)).toMatchObject([
      { id: held.id, label: 'Blue Suzuki', lineCount: 3, total: 420000, open: null, pickListAt: null },
    ]);
    expect(heldBills(db)[0]!.bill).toEqual(bill(SARA, 140000, 3));
    // What the server gets is the same document, and it is one the server takes.
    expect(steps()).toEqual([step]);
    expect(HeldStepV1.parse(step)).toMatchObject({
      number: 'C03-P000001',
      kind: 'held',
      heldBillId: held.id,
      openingId: null,
      baseId: null,
      content: { customerId: ID('b7'), total: 420000 },
    });
    expect(count("local_documents WHERE family = 'P'")).toBe(1);
  });

  it('is refused on an empty bill and without the permission, changing nothing', () => {
    expect(codeOf(() => holdBill(db, { userId: SARA, label: null, ...made(1) }))).toBe('empty_bill');
    saveOpenBill(db, NOHOLD, bill(NOHOLD, 140000));
    expect(codeOf(() => holdBill(db, { userId: NOHOLD, label: null, ...made(1) }))).toBe('not_permitted');
    expect(loadOpenBill(db, NOHOLD)).not.toBeNull();
    expect([count('outbox'), count('held_bills'), count('local_series')]).toEqual([0, 0, 0]);
  });

  it('has no limit, and yesterday’s bills stay', () => {
    for (let n = 0; n < 25; n++) holding(n);
    holding(24 * 60 * 3);
    expect(heldBills(db)).toHaveLength(26);
  });

  it('a phone that is not one is kept on the bill and never sent as a phone', () => {
    holding(1, {}, { ...bill(SARA, 140000), customer: null, walkinPhone: '12' });
    expect(steps()[0]).toMatchObject({ content: { walkinPhone: null }, bill: { walkinPhone: '12' } });
    expect(HeldStepV1.safeParse(steps()[0]).success).toBe(true);
  });

  it('the note is held with it, tidied, and is there again when it is recalled (W2-75, D-184)', () => {
    const held = holding(1, {}, { ...bill(SARA, 140000), note: ' Call  before coming ' });
    expect(held.bill.note).toBe('Call before coming');
    expect(HeldStepV1.parse(steps()[0])).toMatchObject({ bill: { note: 'Call before coming' } });
    recall(held.id);
    expect(loadOpenBill(db, SARA)!.note).toBe('Call before coming');
    // Only spaces are no note: nothing of them is kept or sent.
    holding(40, {}, { ...bill(SARA, 90000), note: '  ' });
    expect(steps().at(-1)).not.toHaveProperty('bill.note');
  });

  it('a step that can’t be written holds nothing', () => {
    saveOpenBill(db, SARA, bill(SARA, 140000));
    db.exec("CREATE TRIGGER full BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    expect(() => holdBill(db, { userId: SARA, label: null, ...made(1) })).toThrow('disk full');
    expect(loadOpenBill(db, SARA)).toEqual(bill(SARA, 140000));
    expect([count('held_bills'), count('local_documents')]).toEqual([0, 0]);
  });
});

describe('the list', () => {
  it('has everyone’s, of every counter, newest first, and who has one open', () => {
    const mine = holding(1);
    pull(openAt(C02, 'C02', ID('51')));
    expect(heldBills(db).map((h) => [h.id, h.heldBy, h.heldOn, h.open])).toEqual([
      [mine.id, SARA, 'C03', null],
      [HELD, ALI, 'C02', { by: ALI, on: 'C02', at: '2026-11-03T08:00:00.000Z', here: false }],
    ]);
  });

  it('loses one that is billed or deleted elsewhere', () => {
    pull();
    for (const status of ['billed', 'deleted']) {
      pull({ status, bill: null });
      expect(heldBills(db)).toEqual([]);
    }
  });

  it('never puts a name, a phone or a line in the diagnostic log', () => {
    const h = holding(1, { label: 'Blue Suzuki' }, { ...bill(SARA, 140000), walkinPhone: '03001234567' });
    recall(h.id);
    clearOpenBill(db, { userId: SARA, ...made(31) });
    deleteHeld(db, { id: h.id, userId: SARA, approvedBy: OWNER, reason: 'other', note: 'gone', ...made(32) });
    pull(openAt(C03, 'C03', ID('51')));
    giveBackLost(db, made(33));
    const log = JSON.stringify(db.selectObjects('SELECT * FROM diagnostic_log'));
    expect(log).toContain('held.given_back');
    expect(log).not.toMatch(/Suzuki|Khan|0300|BRAKE|Corolla|gone/);
  });
});

describe('opening a held bill', () => {
  it('makes it the person’s open bill as it was, theirs from now on, and says so in a step', () => {
    const h = holding(1, { label: 'Blue Suzuki' }, bill(SARA, 140000, 2));
    const base = steps()[0]!.id;
    const r = recall(h.id, { userId: ALI });
    const open = {
      ...bill(ALI, 140000, 2),
      held: {
        id: h.id,
        openingId: '019a5000-0000-7000-8000-000000000001',
        baseId: base,
        label: 'Blue Suzuki',
      },
    };
    expect(r).toMatchObject({ ok: true, bill: open });
    expect(loadOpenBill(db, ALI)).toEqual(open);
    expect(steps()[1]).toMatchObject({ kind: 'recalled', userId: ALI, baseId: base, takesOver: null });
    expect(HeldStepV1.safeParse(steps()[1]).success).toBe(true);
    // Still in the list: it is open here.
    expect(heldBills(db)[0]!.open).toMatchObject({ by: ALI, on: 'C03', here: true });
  });

  it('without the internet only what this counter held itself', () => {
    pull();
    expect(recall(HELD)).toMatchObject({ ok: false, problem: 'needs_internet', held: { contentOn: 'C02' } });
    pull(openAt(C02, 'C02', ID('51')));
    expect(recall(HELD)).toMatchObject({
      ok: false,
      problem: 'open_elsewhere',
      held: { open: { on: 'C02' } },
    });
    pull({ status: 'billed', bill: null });
    expect(recall(HELD)).toEqual({ ok: false, problem: 'billed', held: null });
    expect(kinds()).toEqual([]);
    expect(loadOpenBill(db, SARA)).toBeNull();
    expect(codeOf(() => recall(ID('99')))).toBe('not_found');
  });

  it('with the server’s word opens the bill as the server has it now', () => {
    // This counter hasn't even heard of it.
    const r = recall(HELD, { openingId: ID('52'), answer: agreed(ID('52')) });
    expect(r).toMatchObject({ ok: true, bill: { held: { id: HELD, openingId: ID('52') } } });
    expect(loadOpenBill(db, SARA)?.bill).toMatchObject({ sellerId: SARA, lines: [{}, {}] });
    expect(steps()).toMatchObject([{ kind: 'recalled', openingId: ID('52'), takesOver: null }]);
  });

  it('the server’s no is final, and shows who has it', () => {
    pull();
    const held = server(openAt(C02, 'C02', ID('51')));
    for (const problem of ['open_elsewhere', 'needs_owner', 'holder_offline', 'not_permitted'] as const)
      expect(recall(HELD, { answer: { ok: false, problem, held } })).toMatchObject({
        ok: false,
        problem,
        held: { open: { on: 'C02', by: ALI } },
      });
    expect(kinds()).toEqual([]);
  });

  it('opens this counter’s own newer hold when the server hasn’t heard of it yet', () => {
    const h = holding(1);
    recall(h.id, { openingId: ID('51') });
    pushed();
    // Held again with another price, not sent yet; the server still knows the first hold, open here.
    const open = loadOpenBill(db, SARA)!;
    saveOpenBill(db, SARA, { ...open, bill: { ...open.bill, lines: bill(SARA, 99000).bill.lines } });
    holdBill(db, { userId: SARA, label: null, ...made(31) });
    const old = steps()[0]!;
    const answer = agreed(
      ID('52'),
      {
        id: h.id,
        content_step_id: old.kind === 'held' ? old.baseId : null,
        content_device_id: C03,
        bill: bill(SARA, 140000),
      },
      ID('51'),
    );
    const r = recall(h.id, { openingId: ID('52'), answer });
    expect(r).toMatchObject({ ok: true, bill: { held: { baseId: old.id } } });
    expect(loadOpenBill(db, SARA)?.bill.lines[0]?.unitPrice).toBe(99000);
  });

  it('takes it over from somebody on this counter, with what they changed', () => {
    const h = holding(1);
    recall(h.id, { userId: ALI, openingId: ID('51') });
    const theirs = loadOpenBill(db, ALI)!;
    saveOpenBill(db, ALI, { ...theirs, bill: { ...theirs.bill, lines: bill(ALI, 99000).bill.lines } });
    const r = recall(h.id, { userId: SARA, openingId: ID('52') });
    expect(r).toMatchObject({ ok: true, bill: { bill: { sellerId: SARA, lines: [{ unitPrice: 99000 }] } } });
    expect(loadOpenBill(db, ALI)).toBeNull();
    expect(steps().at(-1)).toMatchObject({ kind: 'recalled', openingId: ID('52'), takesOver: ID('51') });
    expect(heldBills(db)[0]!.open?.by).toBe(SARA);
  });

  it('is nothing new when it is on the person’s screen already', () => {
    const h = holding(1);
    recall(h.id);
    expect(recall(h.id)).toMatchObject({ ok: true, steps: [] });
    expect(kinds()).toEqual(['held', 'recalled']);
  });

  it('keeps an owner’s approval in the step', () => {
    recall(HELD, {
      openingId: ID('52'),
      approvedBy: OWNER,
      answer: agreed(ID('52'), {}, ID('51')),
    });
    expect(steps()[0]).toMatchObject({ kind: 'recalled', approvedBy: OWNER, takesOver: ID('51') });
  });
});

describe('opening one over the open bill', () => {
  it('needs the swap, and without it changes nothing', () => {
    const h = holding(1, {}, bill(SARA, 100000));
    for (const open of [bill(SARA, 200000), labourOnly(80000)]) {
      saveOpenBill(db, SARA, open);
      expect(codeOf(() => recall(h.id))).toBe('bill_open');
      expect(loadOpenBill(db, SARA)).toEqual(open);
      expect(statusOf(h.id)).toBe('held');
    }
    expect(kinds()).toEqual(['held']);
  });

  it('swaps the two in one transaction: the open bill is held first, Labour Charges only too (W2-60)', () => {
    const h = holding(1, {}, bill(SARA, 100000));
    saveOpenBill(db, SARA, labourOnly(80000));
    const r = recall(h.id, { swap: true });
    expect(r.ok && r.steps.map((s) => s.kind)).toEqual(['held', 'recalled']);
    expect(loadOpenBill(db, SARA)?.bill.lines[0]?.unitPrice).toBe(100000);
    expect(prices()).toEqual([[], [100000]]);
  });

  it('a recalled bill held by the swap keeps its name, its pick list and what changed', () => {
    const a = holding(1, { label: 'White Corolla', pickList: true });
    const b = holding(2, {}, bill(SARA, 120000));
    recall(a.id);
    const open = loadOpenBill(db, SARA)!;
    saveOpenBill(db, SARA, { ...open, bill: { ...open.bill, lines: bill(SARA, 99000).bill.lines } });
    recall(b.id, { swap: true });
    expect(heldBills(db).find((h) => h.id === a.id)).toMatchObject({
      label: 'White Corolla',
      pickListAt: '2026-11-03T09:01:00.000Z',
      open: null,
      bill: { bill: { lines: [{ unitPrice: 99000 }] } },
    });
    // The same held bill, not another one.
    expect(count('held_bills')).toBe(2);
  });

  it('over a marked return with nothing sold is refused, and both stay (W2-60)', () => {
    const h = holding(1);
    saveOpenBill(db, SARA, returnOnly(50000));
    for (const swap of [false, true]) expect(codeOf(() => recall(h.id, { swap }))).toBe('return_open');
    expect(loadOpenBill(db, SARA)).toEqual(returnOnly(50000));
    expect(statusOf(h.id)).toBe('held');
  });

  it('over an empty bill needs no swap', () => {
    const h = holding(1);
    saveOpenBill(db, SARA, bill(SARA, 0, 0));
    expect(recall(h.id).ok).toBe(true);
    expect(kinds()).toEqual(['held', 'recalled']);
  });
});

describe('a recalled bill', () => {
  /** Held, recalled, and its price changed on screen. */
  const changed = () => {
    const h = holding(1, { label: 'Blue Suzuki' });
    recall(h.id, { openingId: ID('51') });
    const open = loadOpenBill(db, SARA)!;
    saveOpenBill(db, SARA, { ...open, bill: { ...open.bill, lines: bill(SARA, 99000).bill.lines } });
    return h;
  };

  it('held again keeps its changes, under the name typed now', () => {
    const h = changed();
    const { held } = holdBill(db, { userId: SARA, label: 'Blue Suzuki, paid tomorrow', ...made(40) });
    expect(held).toMatchObject({ id: h.id, heldAt: h.heldAt });
    expect(heldBills(db)).toMatchObject([{ label: 'Blue Suzuki, paid tomorrow', total: 99000, open: null }]);
    expect(heldBills(db)[0]!.bill).not.toHaveProperty('held');
    expect(steps().at(-1)).toMatchObject({ kind: 'held', openingId: ID('51'), baseId: steps()[0]!.id });
  });

  it('cleared goes back as it was when it was recalled', () => {
    const h = changed();
    const step = clearOpenBill(db, { userId: SARA, ...made(40) });
    expect(step).toMatchObject({ kind: 'put_back', heldBillId: h.id, openingId: ID('51') });
    expect(loadOpenBill(db, SARA)).toBeNull();
    expect(heldBills(db)).toMatchObject([{ open: null, bill: { bill: { lines: [{ unitPrice: 140000 }] } } }]);
    // Any other bill is just cleared, and so is nothing at all.
    saveOpenBill(db, SARA, bill(SARA, 200000));
    expect(clearOpenBill(db, { userId: SARA, ...made(41) })).toBeNull();
    expect(clearOpenBill(db, { userId: SARA, ...made(42) })).toBeNull();
    expect(kinds()).toEqual(['held', 'recalled', 'put_back']);
  });

  it('billed is over: its step is written with the sale, and neither without the other', () => {
    const h = changed();
    const pay = (id: string) =>
      finalizeSale(db, {
        userId: SARA,
        id,
        createdAtMs: T0 + 60 * 60_000,
        clientVersion: 'test',
        tender: {
          payments: [{ method: 'cash', amount: 99000, reference: null }],
          cashReceived: null,
        } as never,
        offline: true,
        creditApproval: null,
      });
    db.exec(
      "CREATE TRIGGER full BEFORE INSERT ON outbox WHEN NEW.family = 'P' BEGIN SELECT RAISE(ABORT, 'disk full'); END",
    );
    expect(() => pay(ID('71'))).toThrow('disk full');
    expect(count("local_documents WHERE family = 'S'")).toBe(0);
    expect(loadOpenBill(db, SARA)).not.toBeNull();
    db.exec('DROP TRIGGER full');
    const { document, heldStep } = pay(ID('72'));
    expect(heldStep).toMatchObject({
      kind: 'billed',
      heldBillId: h.id,
      openingId: ID('51'),
      saleId: document.id,
      saleNumber: document.number,
      content: { total: 99000 },
    });
    expect(HeldStepV1.safeParse(heldStep).success).toBe(true);
    expect(document).not.toHaveProperty('held');
    expect(heldBills(db)).toEqual([]);
  });
});

describe('a pull over this counter’s own steps', () => {
  it('keeps what the server hasn’t heard yet, and takes its word afterwards', () => {
    pull();
    recall(HELD, { openingId: ID('52'), answer: agreed(ID('52')) });
    clearOpenBill(db, { userId: SARA, ...made(31) });
    // Sent before the put-back arrived.
    pull(openAt(C03, 'C03', ID('52'), SARA));
    expect(statusOf(HELD)).toBe('held');
    pushed();
    pull(openAt(C02, 'C02', ID('53')));
    expect(heldBills(db)[0]!.open).toMatchObject({ on: 'C02', here: false });
  });

  it('never opens again a bill whose sale waits here, even one whose step was refused', () => {
    recall(HELD, { openingId: ID('52'), answer: agreed(ID('52')) });
    finalizeSale(db, {
      userId: SARA,
      id: ID('72'),
      createdAtMs: T0 + 60 * 60_000,
      clientVersion: 'test',
      tender: {
        payments: [{ method: 'cash', amount: 300000, reference: null }],
        cashReceived: null,
      } as never,
      offline: true,
      creditApproval: null,
    });
    db.exec("UPDATE outbox SET status = 'quarantined' WHERE family = 'P'");
    pull(openAt(C03, 'C03', ID('52'), SARA));
    expect(statusOf(HELD)).toBe('billed');
    expect(giveBackLost(db, made(61))).toEqual([]);
  });

  it('a delete the server didn’t take leaves the bill held', () => {
    const h = holding(1);
    deleteHeld(db, {
      id: h.id,
      userId: SARA,
      approvedBy: OWNER,
      reason: 'held_by_mistake',
      note: null,
      ...made(2),
    });
    expect(heldBills(db)).toEqual([]);
    pushed();
    pull({ id: h.id });
    expect(heldBills(db)).toHaveLength(1);
  });
});

describe('an opening whose answer never arrived', () => {
  it('is given back, so another counter can open the bill; one on a screen here is not', () => {
    pull(openAt(C03, 'C03', ID('51'), SARA));
    expect(giveBackLost(db, made(1))).toMatchObject([
      { kind: 'put_back', heldBillId: HELD, openingId: ID('51'), userId: SARA },
    ]);
    expect(statusOf(HELD)).toBe('held');
    expect(giveBackLost(db, made(2))).toEqual([]);

    recall(HELD, { openingId: ID('52'), answer: agreed(ID('52')) });
    expect(giveBackLost(db, made(3))).toEqual([]);
    pull(openAt(C02, 'C02', ID('53')));
    expect(giveBackLost(db, made(4))).toEqual([]);
  });
});

describe('deleting one', () => {
  const ask = (id: string, over = {}) =>
    deleteHeld(db, {
      id,
      userId: SARA,
      approvedBy: OWNER,
      reason: 'customer_did_not_return',
      note: null,
      ...made(5),
      ...over,
    });

  it('takes an owner, a reason, and a note for *other*', () => {
    const h = holding(1);
    expect(codeOf(() => ask(h.id, { approvedBy: SARA }))).toBe('not_permitted');
    expect(codeOf(() => ask(h.id, { reason: null }))).toBe('reason_required');
    expect(codeOf(() => ask(h.id, { reason: 'other' }))).toBe('note_required');
    expect(heldBills(db)).toHaveLength(1);
    const step = ask(h.id);
    expect(HeldStepV1.parse(step)).toMatchObject({ kind: 'deleted', approvedBy: OWNER, userId: SARA });
    expect(heldBills(db)).toEqual([]);
    expect(codeOf(() => ask(h.id))).toBe('not_found');
  });

  it('is refused while it is open on a counter', () => {
    pull(openAt(C02, 'C02', ID('51')));
    expect(codeOf(() => ask(HELD))).toBe('held_open');
    expect(kinds()).toEqual([]);
  });
});

describe('the pick list (W2-28, D-140)', () => {
  it('a hold that prints its pick list keeps the time; printing it again, by anyone, sets the new one', () => {
    const h = holding(1, { label: 'White Corolla, bay 2', pickList: true });
    expect(heldBills(db)[0]!.pickListAt).toBe('2026-11-03T09:01:00.000Z');
    const step = markPickListPrinted(db, { id: h.id, userId: ALI, ...made(30) });
    expect(HeldStepV1.parse(step)).toMatchObject({ kind: 'pick_list', userId: ALI });
    expect(heldBills(db)[0]!.pickListAt).toBe('2026-11-03T09:30:00.000Z');
    expect(markPickListPrinted(db, { id: ID('99'), userId: ALI, ...made(31) })).toBeNull();
  });

  // The choice of W2-73 (D-182) is the held bill's own, so Alt+K prints the list the same way on every counter.
  it('keeps whether it shows prices, through a recall, until a list is printed the other way', () => {
    const chosen = () => heldBills(db)[0]!.bill.pickListPrices;
    const h = holding(1, { pickList: true, prices: false });
    expect(chosen()).toBe(false);
    recall(h.id, { userId: ALI });
    holdBill(db, { userId: ALI, label: null, ...made(3) });
    expect(chosen()).toBe(false);
    recall(h.id, { userId: ALI });
    holdBill(db, { userId: ALI, label: null, pickList: true, prices: true, ...made(5) });
    expect(chosen()).toBe(true);
  });

  it('goes to the other counters with the bill; a bill held with no list has no choice yet', () => {
    saveOpenBill(db, SARA, bill(SARA, 140000));
    const { step } = holdBill(db, { userId: SARA, label: null, pickList: true, prices: false, ...made(1) });
    expect(HeldStepV1.parse(step)).toMatchObject({ kind: 'held', bill: { pickListPrices: false } });
    const h = holding(2);
    expect(heldBills(db).find((x) => x.id === h.id)!.bill).not.toHaveProperty('pickListPrices');
  });
});

// The barcode of the pick list holds the number of the step that printed it (W2-72, D-181).
describe('the number on a pick list', () => {
  const LISTED = { label: 'White Corolla, bay 2', pickList: true };
  const own = (number: string) => heldAtNumber(db, number, null);

  it('is the hold’s own, or that of the list printed again; both find the bill, as it is now', () => {
    const h = holding(1, LISTED);
    expect(h.number).toBe('C03-P000001');
    const again = markPickListPrinted(db, { id: h.id, userId: ALI, ...made(5) })!;
    expect(again.number).toBe('C03-P000002');
    const now = heldBills(db)[0]!;
    for (const number of [h.number, again.number]) expect(own(number)).toEqual({ status: 'held', held: now });
    expect(own('C03-P000003')).toBeNull();
    // Another counter's number is not this one's, even with the same digits.
    expect(own('C02-P000001')).toBeNull();
    recall(h.id);
    expect(own(h.number)).toMatchObject({ status: 'held', held: { open: { by: SARA, here: true } } });
  });

  it('is of a list of another counter’s bill, printed here', () => {
    pull();
    const step = markPickListPrinted(db, { id: HELD, userId: SARA, ...made(5) })!;
    expect(own(step.number)).toMatchObject({ status: 'held', held: { id: HELD, contentOn: 'C02' } });
  });

  it('of a bill that is over says so: with the sale’s number when it was billed here', () => {
    const h = holding(1, LISTED);
    recall(h.id);
    const { document } = finalizeSale(db, {
      userId: SARA,
      id: ID('73'),
      createdAtMs: T0 + 60 * 60_000,
      clientVersion: 'test',
      tender: {
        payments: [{ method: 'cash', amount: 140000, reference: null }],
        cashReceived: null,
      } as never,
      offline: true,
      creditApproval: null,
    });
    expect(own(h.number)).toEqual({ status: 'billed', saleNumber: document.number });

    // Billed on another counter: only the server knows the number.
    const second = holding(2, LISTED);
    pushed();
    applyPull(db, { held_bills: [server({ id: second.id, status: 'billed', bill: null })] }, 'cursor');
    expect(own(second.number)).toEqual({ status: 'billed', saleNumber: null });

    const third = holding(3, LISTED);
    deleteHeld(db, {
      id: third.id,
      userId: SARA,
      approvedBy: OWNER,
      reason: 'held_by_mistake',
      note: null,
      ...made(4),
    });
    expect(own(third.number)).toEqual({ status: 'deleted' });
  });

  it('from the server brings a bill this counter has not pulled yet, and never an older one over its own', () => {
    const NUMBER = 'C02-P000007';
    const answer = (over: Record<string, unknown> = {}, saleNumber: string | null = null) => ({
      held: server(over),
      saleNumber,
    });
    expect(heldAtNumber(db, NUMBER, answer())).toMatchObject({
      status: 'held',
      held: { id: HELD, label: 'White Corolla', contentOn: 'C02' },
    });
    expect(heldBills(db).map((h) => h.id)).toEqual([HELD]);
    // Pulled since: the answer was on its way while the bill was changed.
    pull({ label: 'Newer' });
    expect(heldAtNumber(db, NUMBER, answer())).toMatchObject({ held: { label: 'Newer' } });
    expect(heldAtNumber(db, NUMBER, answer({ status: 'billed', bill: null }, 'C02-S000412'))).toEqual({
      status: 'billed',
      saleNumber: 'C02-S000412',
    });
    expect(heldAtNumber(db, NUMBER, answer({ status: 'deleted', bill: null }))).toEqual({
      status: 'deleted',
    });
  });
});

describe('opening a reissue over the open bill (W2-59 part D)', () => {
  const reissue = bill(SARA, 150000, 2);
  const over = (swap: boolean, userId = SARA) => openOver(db, { userId, bill: reissue, swap, ...made(1) });

  it('holds the open bill and opens the other, in one transaction', () => {
    saveOpenBill(db, SARA, bill(SARA, 100000));
    expect(over(true).map((s) => s.kind)).toEqual(['held']);
    expect(loadOpenBill(db, SARA)).toEqual(reissue);
    expect(prices()).toEqual([[100000]]);
  });

  it('with nothing open it holds nothing', () => {
    expect(over(false)).toEqual([]);
    expect(loadOpenBill(db, SARA)).toEqual(reissue);
  });

  it('is refused when the open bill can’t be held, and that one stays', () => {
    saveOpenBill(db, SARA, bill(SARA, 100000));
    expect(codeOf(() => over(false))).toBe('bill_open');
    saveOpenBill(db, NOHOLD, bill(NOHOLD, 120000));
    expect(codeOf(() => over(true, NOHOLD))).toBe('not_permitted');
    expect(loadOpenBill(db, NOHOLD)).toEqual(bill(NOHOLD, 120000));
    saveOpenBill(db, SARA, returnOnly(50000));
    for (const swap of [false, true]) expect(codeOf(() => over(swap))).toBe('return_open');
    expect(count('held_bills')).toBe(0);
  });
});

describe('the update from the version before (local schema 20)', () => {
  it('keeps the open bill, and the held ones become held bills like any other', () => {
    db = wrapOo1(new sqlite3.oo1.DB(':memory:'));
    migrate(db, MIGRATIONS.slice(0, 20));
    ready();
    saveOpenBill(db, ALI, bill(ALI, 110000));
    const old = (id: string, at: string, label: string | null, stored: string, printed: string | null) =>
      db.exec(
        `INSERT INTO held_bills (id, user_id, held_at, business_date, label, bill, pick_list_printed_at)
         VALUES (?, ?, ?, '2026-11-03', ?, ?, ?)`,
        [id, SARA, at, label, stored, printed],
      );
    const [first, second, third] = [ID('81'), ID('82'), ID('83')];
    const at = '2026-11-03T09:00:00.000Z';
    old(first, at, 'Blue Suzuki', JSON.stringify(bill(SARA, 140000)), at);
    old(
      second,
      '2026-11-02T09:00:00.000Z',
      null,
      JSON.stringify(labourOnly(80000)),
      '2026-11-02T10:00:00.000Z',
    );
    old(third, at, null, '{"version":9}', null);

    migrate(db);
    // Not before this counter knows who it is and its shop's settings.
    expect(heldBills(db)).toEqual([]);
    expect(adoptHeld(db, 'test')).toBe(2);
    expect(heldBills(db).map((h) => [h.id, h.label, h.heldAt, h.heldBy, h.heldOn, h.pickListAt])).toEqual([
      [first, 'Blue Suzuki', at, SARA, 'C03', at],
      [second, null, '2026-11-02T09:00:00.000Z', SARA, 'C03', '2026-11-02T10:00:00.000Z'],
    ]);
    expect(kinds()).toEqual(['held', 'pick_list', 'held']);
    for (const s of steps()) expect(HeldStepV1.safeParse(s).success).toBe(true);
    expect(loadOpenBill(db, ALI)).toEqual(bill(ALI, 110000));
    // Once each; the one this version can't read stays where it is.
    expect(adoptHeld(db, 'test')).toBe(0);
    expect(count('held_bills_before')).toBe(1);
  });

  it('waits on a counter that has not been set up', () => {
    db = wrapOo1(new sqlite3.oo1.DB(':memory:'));
    migrate(db);
    expect(adoptHeld(db, 'test')).toBe(0);
  });
});
