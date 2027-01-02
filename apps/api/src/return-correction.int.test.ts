import {
  exportPublicKey,
  generateDeviceKey,
  signCanonical,
  TenantSpec,
  uuidv7,
  type DocumentFamily,
  type PushDocument,
  type PushRequest,
  type PushResponse,
  type ReturnCorrectionRequest,
  type BillView,
  type ReturnCorrectionView,
  type ReturnListView,
  type SaleCorrectionResult,
  type SalesProfitView,
  type SalesRegisterView,
  type VoidsReturnsView,
} from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import {
  addReturn,
  buildHandoverDocument,
  buildReturnDocument,
  buildSaleDocument,
  buildSessionDocument,
  buildVoidDocument,
  emptyBill,
  money,
  qty,
  ROLE_TEMPLATES,
  type Bill,
  type CashHandoverDocument,
  type CashSessionDocument,
  type DeskSession,
  type PaymentMethodInfo,
  type ReturnApprovalBy,
  type ReturnApprovalKind,
  type ReturnCondition,
  type ReturnDocument,
  type RoleGrant,
  type SaleDocument,
  type SaleVoidDocument,
  type Tender,
} from '@erp/domain';
import { checkRebuild } from '@erp/posting';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// Correcting a return or exchange in the back office (W2-54, D-164; posting rules §4.7): the owner or a manager
// (sales.return.correct) makes a new version of a return whose refund the desk has paid out; the old one is marked
// replaced, the books take only the difference, and the desk settles it from its queue. A bill's later returns count
// the current version only. Refused while the refund waits, past the return window, for someone without the
// permission, and for the loser of two saves at once. A counter's late void of the replaced return is kept, not
// posted, and flagged. The rebuild replays it all.

type DeviceKeys = Awaited<ReturnType<typeof generateDeviceKey>>;
interface Shop {
  code: string;
  tenantId: string;
  branchId: string;
  owner: string;
  seller: string;
  manager: string;
  cashier: string;
  retail: string;
  items: Record<string, string>;
}
interface Device {
  token: string;
  deviceId: string;
  code: string;
  keys: DeviceKeys;
  seq: Partial<Record<DocumentFamily, number>>;
}

const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';
// As a counter pulls them: no method asks for a reference since W2-78 (D-187).
const METHODS: PaymentMethodInfo[] = [
  { code: 'cash', isCash: true, requiresReference: false },
  { code: 'raast', isCash: false, requiresReference: false },
  { code: 'card', isCash: false, requiresReference: false },
];
const ITEMS = [
  { code: 'OIL001', name: 'ENGINE OIL 4L', category: 'OIL', floor: 100000, prices: { RETAIL: 120000 } },
  { code: 'PAD001', name: 'BRAKE PADS', category: 'OIL', floor: 300000, prices: { RETAIL: 450000 } },
];
const CASHIER_GRANTS: RoleGrant[] = [{ ...ROLE_TEMPLATES.cashier, branchId: null }];
const MANAGER_GRANTS: RoleGrant[] = [{ ...ROLE_TEMPLATES.manager, branchId: null }];

let db: TestDatabase;
let pool: pg.Pool;
let shop: Shop;
let counter: Device;
let other: Device;
let desk: Device;
let session: DeskSession;
const app = () => buildApp({ pool, now: () => new Date() });

const q = <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
  withTenant(pool, { tenantId: shop.tenantId }, async (_db, c) => (await c.query<T>(sql, params)).rows);

async function makeShop(code: string): Promise<Shop> {
  const { tenantId } = await setupTenant(
    db.ownerUrl,
    TenantSpec.parse({ ...deluxSpec, code, name: `${code} shop` }),
    { ownerPasswordHash: await hashPassword(PASSWORD), mustChangePassword: false },
  );
  return withTenant(pool, { tenantId }, async (_db, c) => {
    const one = async (sql: string) => (await c.query<{ id: string }>(sql)).rows[0]!.id;
    const person = async (username: string, template: string) => {
      const id = (
        await c.query<{ id: string }>(
          `INSERT INTO erp.users (tenant_id, username, full_name, email, password_hash)
           VALUES ($1, $2, $2, $3, $4) RETURNING id`,
          [tenantId, username, `${username}@example.test`, await hashPassword(PASSWORD)],
        )
      ).rows[0]!.id;
      await c.query(
        `INSERT INTO erp.user_roles (tenant_id, user_id, role_id, branch_id)
         SELECT $1, $2, id, NULL FROM erp.roles WHERE template_key = $3`,
        [tenantId, id, template],
      );
      return id;
    };
    return {
      code,
      tenantId,
      branchId: await one('SELECT id FROM erp.branches'),
      owner: await one("SELECT id FROM erp.users WHERE username = 'fahad'"),
      seller: await person('sara', 'salesman'),
      manager: await person('tariq', 'manager'),
      cashier: await person('ali', 'cashier'),
      retail: await one("SELECT id FROM erp.price_tiers WHERE code = 'RETAIL'"),
      items: await seedCatalog(c, tenantId, ITEMS),
    };
  });
}

const httpPost = (url: string, payload: unknown, cookie?: string) =>
  app().inject({
    method: 'POST',
    url,
    headers: { origin: ORIGIN, host: HOST },
    payload: payload as Record<string, unknown>,
    ...(cookie ? { cookies: { erp_session: cookie } } : {}),
  });
const httpGet = (url: string, cookie: string) =>
  app().inject({
    method: 'GET',
    url,
    headers: { origin: ORIGIN, host: HOST },
    cookies: { erp_session: cookie },
  });

async function signIn(tenantCode: string, username: string): Promise<string> {
  const login = await httpPost('/api/auth/login', { tenantCode, username, password: PASSWORD });
  expect(login.statusCode, login.body).toBe(200);
  return login.cookies.find((x) => x.name === 'erp_session')!.value;
}

async function enroll(kind: 'counter' | 'cash_desk'): Promise<Device> {
  const login = await httpPost('/api/auth/login', {
    tenantCode: shop.code,
    username: 'fahad',
    password: PASSWORD,
  });
  const cookie = login.cookies.find((x) => x.name === 'erp_session')!.value;
  const code = (
    await httpPost('/api/devices/enrollment-codes', { branchId: shop.branchId, kind }, cookie)
  ).json<{ code: string }>().code;
  const keys = await generateDeviceKey();
  const publicKey = await exportPublicKey(keys.publicKey);
  const signature = await signCanonical(keys.privateKey, { tenantCode: shop.code, code, publicKey });
  const enrolled = (
    await httpPost('/api/devices/enroll', { tenantCode: shop.code, code, publicKey, signature })
  ).json<{ deviceId: string; code: string }>();
  const { nonce } = (
    await httpPost('/api/devices/challenge', { tenantId: shop.tenantId, deviceId: enrolled.deviceId })
  ).json<{ nonce: string }>();
  const token = (
    await httpPost('/api/devices/token', {
      tenantId: shop.tenantId,
      deviceId: enrolled.deviceId,
      nonce,
      signature: await signCanonical(keys.privateKey, {
        tenantId: shop.tenantId,
        deviceId: enrolled.deviceId,
        nonce,
      }),
    })
  ).json<{ accessToken: string }>().accessToken;
  return { token, deviceId: enrolled.deviceId, code: enrolled.code, keys, seq: {} };
}

const next = (d: Device, family: DocumentFamily) => (d.seq[family] = (d.seq[family] ?? 0) + 1);
const context = (d: Device, family: DocumentFamily, atMs = Date.now() - 60_000) => ({
  id: uuidv7(),
  seq: next(d, family),
  deviceId: d.deviceId,
  deviceCode: d.code,
  branchId: shop.branchId,
  createdAtMs: atMs,
  timeZone: 'Asia/Karachi',
  cutoffHour: 4,
  clientVersion: '0.10.0',
  increment: money(100),
});

const line = (id: string, item: string, units: number, price: number) => ({
  id,
  itemId: shop.items[item]!,
  qty: qty(units * 1000),
  allowsFraction: false,
  list: money(price),
  floor: null,
  unitPrice: money(price),
  approval: null,
});

/** A sale on `device`: lines of [item, units, price], paid by `method`. */
function sale(
  device: Device,
  lines: [string, number, number][],
  method: 'cash' | 'card' = 'cash',
  atMs = Date.now() - 120_000,
): SaleDocument {
  const bill: Bill = {
    ...emptyBill(shop.seller, shop.retail),
    lines: lines.map(([item, units, price], i) => line(`l${i}`, item, units, price)),
  };
  const total = lines.reduce((s, [, units, price]) => s + units * price, 0);
  return buildSaleDocument({
    bill,
    tender: {
      payments: [{ method, amount: money(total), reference: method === 'cash' ? null : 'SLIP1' }],
      cashReceived: null,
    },
    methods: METHODS,
    sellerMaxDiscountBp: 0,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    context: context(device, 'S', atMs),
  });
}

interface Back {
  lineNo: number;
  units: number;
  condition?: ReturnCondition;
}

/**
 * A return of `original`'s lines on `device` (another counter of the branch), refunded in cash or by `refund`,
 * optionally with sold lines (an exchange), as the counter builds it. `returned` is what earlier returns took.
 */
function returnOf(
  device: Device,
  original: SaleDocument,
  back: Back[],
  opts: {
    sold?: [string, number, number][];
    returned?: Record<number, { qty: number; refund: number }>;
    tender?: Tender;
    refundApproval?: ReturnApprovalBy;
    atMs?: number;
  } = {},
): ReturnDocument {
  let bill = addReturn(emptyBill(shop.seller, shop.retail), {
    source: {
      kind: 'bill',
      id: original.id,
      number: original.number,
      businessDate: original.businessDate,
      customerId: null,
    },
    lines: back.map((b, i) => {
      const l = original.lines.find((x) => x.lineNo === b.lineNo)!;
      const r = opts.returned?.[b.lineNo] ?? { qty: 0, refund: 0 };
      return {
        id: `r${i}`,
        itemId: l.itemId,
        qty: qty(b.units * 1000),
        allowsFraction: false,
        reason: b.condition === 'defective' ? 'defective' : 'wrong_part',
        note: null,
        condition: b.condition ?? 'resellable',
        original: { line: l, returned: { qty: qty(r.qty), refund: money(r.refund) } },
        price: null,
        suggested: null,
      };
    }),
    needs: [],
    approval: null,
  });
  if (opts.sold)
    bill = { ...bill, lines: opts.sold.map(([item, units, price], i) => line(`s${i}`, item, units, price)) };
  const refund = (bill.returns?.lines ?? []).reduce((s, l) => s + l.refund, 0);
  const sold = (opts.sold ?? []).reduce((s, [, units, price]) => s + units * price, 0);
  const net = sold - refund;
  return buildReturnDocument({
    bill,
    tender: opts.tender ?? {
      payments: net === 0 ? [] : [{ method: 'cash', amount: money(net), reference: null }],
      cashReceived: null,
    },
    methods: METHODS,
    sellerMaxDiscountBp: 0,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    refundApproval: opts.refundApproval ?? null,
    context: context(device, 'S', opts.atMs),
  });
}

/** A return without a receipt, at `price`, approved by `approver` (or not approved at all). */
function noReceipt(device: Device, units: number, price: number, approver: string | null): ReturnDocument {
  const needs: ReturnApprovalKind[] = ['no_receipt_return'];
  const bill = addReturn(emptyBill(shop.seller, shop.retail), {
    source: { kind: 'none', ref: '023956' },
    lines: [
      {
        id: 'r0',
        itemId: shop.items['OIL001']!,
        qty: qty(units * 1000),
        allowsFraction: false,
        reason: 'changed_mind',
        note: null,
        condition: 'resellable',
        original: null,
        price: money(price),
        suggested: money(120000),
      },
    ],
    needs: approver === null ? [] : needs,
    approval:
      approver === null
        ? null
        : { approvedBy: approver, reason: 'before_go_live', note: null, at: new Date().toISOString() },
  });
  return buildReturnDocument({
    bill,
    tender: {
      payments: [{ method: 'cash', amount: money(-units * price), reference: null }],
      cashReceived: null,
    },
    methods: METHODS,
    sellerMaxDiscountBp: 0,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    refundApproval: null,
    context: context(device, 'S'),
  });
}

function openSession(): CashSessionDocument {
  const z = buildSessionDocument({
    event: 'open',
    current: null,
    userId: shop.cashier,
    grants: CASHIER_GRANTS,
    openingFloat: money(0),
    handovers: [],
    context: context(desk, 'Z', Date.now() - 600_000),
  });
  session = { id: z.id, cashierId: shop.cashier, openingFloat: money(0), status: 'open' };
  return z;
}

/** The desk pays a refund out from its queue. */
/** The desk's handover of a bill's cash in, or of a return's refund out, as the queue gives it. */
const payout = (r: ReturnDocument | SaleDocument): CashHandoverDocument =>
  buildHandoverDocument({
    session,
    cashierId: shop.cashier,
    grants: CASHIER_GRANTS,
    branchId: shop.branchId,
    increment: money(100),
    target: {
      number: r.number,
      cashDue: money(r.cashDue),
      saleDocumentId: r.id,
      cashReceived: null,
      handoverStatus: 'pending',
    },
    cashReceived: null,
    existing: [],
    method: 'queue',
    context: context(desk, 'H'),
  });

type AnyDocument =
  SaleDocument | ReturnDocument | SaleVoidDocument | CashHandoverDocument | CashSessionDocument;

/** The manager voids `doc` on the counter that made it, before its cash moved (D-099, D-111). */
const voidOf = (device: Device, doc: SaleDocument | ReturnDocument): SaleVoidDocument =>
  buildVoidDocument({
    bill: {
      id: doc.id,
      number: doc.number,
      deviceId: doc.deviceId,
      businessDate: doc.businessDate,
      total: doc.amounts.total,
      cashDue: doc.cashDue,
      status: 'finalized',
      payments: doc.payments,
    },
    answers: Object.fromEntries(doc.payments.map((p) => [p.method, 'not_arrived' as const])),
    deviceId: device.deviceId,
    branchId: shop.branchId,
    deskStatus: doc.cashDue === 0 ? 'not_applicable' : 'pending',
    approverId: shop.manager,
    approverGrants: MANAGER_GRANTS,
    reason: 'wrong_price',
    note: null,
    userId: shop.seller,
    context: context(device, 'V'),
  });

async function push(device: Device, docs: AnyDocument[]): Promise<PushResponse> {
  const documents: PushDocument[] = await Promise.all(
    docs.map(async (d) => ({
      id: d.id,
      family: d.family,
      seq: d.seq,
      payload: d,
      signature: await signCanonical(device.keys.privateKey, d),
    })),
  );
  const body: PushRequest = {
    clientVersion: '0.10.0',
    schemaVersion: 11,
    deviceClock: new Date().toISOString(),
    health: {
      outboxCount: documents.length,
      oldestUnsyncedAt: null,
      quarantinedCount: 0,
      storagePersisted: true,
      storageUsage: 1,
      storageQuota: 2,
      lastPullAt: null,
    },
    documents,
    events: [],
  };
  const res = await app().inject({
    method: 'POST',
    url: '/api/sync/push',
    headers: { authorization: `Device ${device.token}` },
    payload: body as unknown as Record<string, unknown>,
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<PushResponse>();
}
const results = (r: PushResponse) => r.results.map((x) => [x.status, x.error, x.exceptions]);

const exceptionsOf = (id: string) =>
  q<{ kind: string; details: Record<string, unknown> }>(
    'SELECT kind, details FROM erp.exceptions WHERE document_id = $1 ORDER BY kind',
    [id],
  );
const journalOf = (id: string, source = 'sale') =>
  q<{ code: string; debit: number; credit: number }>(
    `SELECT a.code, l.debit::int AS debit, l.credit::int AS credit
     FROM erp.journal_entries e JOIN erp.journal_lines l ON l.entry_id = e.id JOIN erp.accounts a ON a.id = l.account_id
     WHERE e.source_type = $2 AND e.source_id = $1 ORDER BY l.line_no`,
    [id, source],
  );
const posted = async (id: string, source = 'sale') =>
  (await q('SELECT 1 FROM erp.postings WHERE source_type = $2 AND source_id = $1', [id, source])).length ===
  1;
const shelf = async (item: string, kind: 'shop' | 'damaged') =>
  Number(
    (
      await q<{ qty: string }>(
        `SELECT coalesce(sum(b.qty * 1000), 0)::bigint AS qty FROM erp.stock_balances b
         JOIN erp.locations l ON l.id = b.location_id WHERE b.item_id = $1 AND l.kind = $2`,
        [shop.items[item], kind],
      )
    )[0]!.qty,
  );
/** An item's average cost, set by hand. */
const setCost = (item: string, avg: number) =>
  q(
    `INSERT INTO erp.item_costs (tenant_id, item_id, avg_cost, on_hand) VALUES ($1, $2, $3, 100)
     ON CONFLICT (tenant_id, item_id) DO UPDATE SET avg_cost = $3`,
    [shop.tenantId, shop.items[item], avg],
  );
const pull = async (device: Device, datasets: string) =>
  (
    await app().inject({
      method: 'GET',
      url: `/api/sync/pull?datasets=${datasets}&limit=1000`,
      headers: { authorization: `Device ${device.token}` },
    })
  ).json<{ changes: Record<string, Record<string, unknown>[]> }>().changes;

/** A shop with two counters and a desk with its session open. */
async function openShop(code: string) {
  shop = await makeShop(code);
  counter = await enroll('counter');
  other = await enroll('counter');
  desk = await enroll('cash_desk');
  expect(results(await push(desk, [openSession()]))).toEqual([['accepted', null, []]]);
}

const cookies: Record<string, string> = {};

/**
 * A cash sale of `units` cans of oil whose cash the desk took, and a return of `back` cans of it on the other counter,
 * its refund paid out at the desk (unless `waiting`).
 */
async function returned(
  units: number,
  back: number,
  opts: { tender?: Tender; refundApproval?: ReturnApprovalBy; waiting?: boolean; note?: string } = {},
) {
  const s = sale(counter, [['OIL001', units, 120000]]);
  expect(results(await push(counter, [s]))).toEqual([['accepted', null, []]]);
  expect(results(await push(desk, [payout(s)]))).toEqual([['accepted', null, []]]);
  const made = returnOf(other, s, [{ lineNo: 1, units: back }], opts);
  const r = opts.note === undefined ? made : { ...made, note: opts.note };
  expect(results(await push(other, [r]))).toEqual([['accepted', null, []]]);
  if (r.cashDue !== 0 && opts.waiting !== true)
    expect(results(await push(desk, [payout(r)]))).toEqual([['accepted', null, []]]);
  return { s, r };
}

/** The new version as the page sends it: nothing returned, sold or paid unless said. */
const request = (over: Partial<ReturnCorrectionRequest> = {}): ReturnCorrectionRequest => ({
  returned: [],
  labour: [],
  lines: [],
  billDiscount: 0,
  payments: [],
  answers: [],
  reason: 'wrong_item',
  note: null,
  ...over,
});
/** `units` of the original bill's line `lineNo`, back in this condition. */
const back = (lineNo: number, units: number, condition: ReturnCondition = 'resellable') => ({
  originalLineNo: lineNo,
  itemId: null,
  qty: units * 1000,
  unitPrice: null,
  condition,
  reason: condition === 'defective' ? ('defective' as const) : ('wrong_part' as const),
  note: null,
});
const cash = (amount: number) => ({ method: 'cash' as const, amount, bankAccountId: null, reference: null });
const correct = (id: string, body: ReturnCorrectionRequest, who = 'tariq') =>
  httpPost(`/api/sales/bills/${id}/correct`, body, cookies[who]);

const documentOf = async (id: string) =>
  (
    await q<{
      number: string;
      kind: string;
      status: string;
      version: number;
      return_of_id: string | null;
      total: number;
      cash_due: number;
      handover_status: string;
      correct_reason: string | null;
    }>(
      `SELECT number, kind, status, version, return_of_id, total::int, cash_due::int, handover_status, correct_reason
       FROM erp.sales_documents WHERE id = $1`,
      [id],
    )
  )[0]!;

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 8 });
  await openShop('corrects');
  await setCost('OIL001', 80000);
  await setCost('PAD001', 310000);
  for (const who of ['fahad', 'tariq', 'ali']) cookies[who] = await signIn(shop.code, who);
});

afterAll(async () => {
  await pool?.end();
  await db?.drop();
});

describe('correcting a return (W2-54, D-164, posting rules §4.7)', () => {
  it('two cans recorded, one came back: a new version, the old one replaced, the difference posted and collected at the desk', async () => {
    const { s, r } = await returned(2, 2);
    const shopBefore = await shelf('OIL001', 'shop');

    const view = await httpGet(`/api/sales/bills/${r.number}/correction`, cookies['tariq']!);
    expect(view.statusCode, view.body).toBe(200);
    const v = view.json<ReturnCorrectionView>();
    expect(v.kind).toBe('return');
    expect(v.problems).toEqual([]);
    expect(v.windowDays).toBe(30);
    expect(v.document).toMatchObject({
      id: r.id,
      number: r.number,
      nextNumber: `${r.number}-1`,
      kind: 'return',
      original: { id: s.id, number: s.number },
      returned: [
        { originalLineNo: 1, qty: 2000, refund: 240000, condition: 'resellable', reason: 'wrong_part' },
      ],
      originalLines: [{ lineNo: 1, qty: 2000, lineTotal: 240000, returnedBefore: { qty: 0, refund: 0 } }],
      payments: [{ method: 'cash', amount: -240000 }],
      cashDue: -240000,
      handoverStatus: 'paid_out',
    });

    const res = await correct(r.id, request({ returned: [back(1, 1)], payments: [cash(-120000)] }));
    expect(res.statusCode, res.body).toBe(201);
    const out = res.json<SaleCorrectionResult>();
    expect(out).toMatchObject({ number: `${r.number}-1`, cashDue: 120000 });

    expect((await documentOf(r.id)).status).toBe('replaced');
    expect(await documentOf(out.id)).toEqual({
      number: `${r.number}-1`,
      kind: 'return',
      status: 'finalized',
      version: 1,
      return_of_id: s.id,
      total: -120000,
      cash_due: 120000,
      handover_status: 'pending',
      correct_reason: 'wrong_item',
    });
    // Its line is linked to the bill's, as the counter's was.
    expect(
      await q(
        `SELECT l.qty::float AS qty, l.line_total::int AS line_total, l.return_condition, ol.line_no AS original
         FROM erp.sales_lines l JOIN erp.sales_lines ol ON ol.id = l.original_line_id WHERE l.document_id = $1`,
        [out.id],
      ),
    ).toEqual([{ qty: -1, line_total: -120000, return_condition: 'resellable', original: 1 }]);
    // The can that never came back leaves at the cost it came in at (D-044); the refund is collected back.
    expect(await journalOf(out.id, 'return_correction')).toEqual([
      { code: '1120', debit: 120000, credit: 0 },
      { code: '4110', debit: 0, credit: 120000 },
      { code: '5100', debit: 80000, credit: 0 },
      { code: '1300', debit: 0, credit: 80000 },
    ]);
    expect(await shelf('OIL001', 'shop')).toBe(shopBefore - 1000);
    const audit = await q<{ action: string }>('SELECT action FROM erp.audit_log WHERE entity_id = $1', [
      out.id,
    ]);
    expect(audit.map((a) => a.action)).toContain('return.corrected');

    // The desk collects the Rs 1,200 from its queue, as for any bill.
    const queued = (await pull(desk, 'cash_queue'))['cash_queue']!.find((x) => x['number'] === out.number);
    expect(queued).toMatchObject({ cash_due: '120000', handover_status: 'pending' });
    const collect = payout({ id: out.id, number: out.number, cashDue: 120000 } as unknown as ReturnDocument);
    expect(results(await push(desk, [collect]))).toEqual([['accepted', null, []]]);
    expect((await documentOf(out.id)).handover_status).toBe('received');
  });

  it("a bill's later return counts the corrected version: the freed can comes back unflagged, one more is flagged", async () => {
    const { s, r } = await returned(2, 2);
    expect(
      (await correct(r.id, request({ returned: [back(1, 1)], payments: [cash(-120000)] }))).statusCode,
    ).toBe(201);
    const again = returnOf(counter, s, [{ lineNo: 1, units: 1 }], {
      returned: { 1: { qty: 1000, refund: 120000 } },
    });
    expect(results(await push(counter, [again]))).toEqual([['accepted', null, []]]);
    // An offline counter that knew only the corrected version returns it once more: over what was sold.
    const over = returnOf(counter, s, [{ lineNo: 1, units: 1 }], {
      returned: { 1: { qty: 1000, refund: 120000 } },
    });
    expect(results(await push(counter, [over]))).toEqual([['accepted', null, ['return_over_quantity']]]);
  });

  it('only one of two saves at once wins', async () => {
    const { r } = await returned(2, 2);
    const body = request({ returned: [back(1, 1)], payments: [cash(-120000)] });
    const both = await Promise.all([correct(r.id, body), correct(r.id, body, 'fahad')]);
    expect(both.map((x) => x.statusCode).sort()).toEqual([201, 409]);
  });

  it('is refused while the refund waits at the desk, past the return window, without the permission, and unchanged', async () => {
    const waiting = await returned(1, 1, { waiting: true });
    const res = await correct(waiting.r.id, request({ payments: [] }));
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'cannot_correct', problems: ['cash_waiting'] });

    const day = 86_400_000;
    const s = sale(counter, [['OIL001', 1, 120000]], 'cash', Date.now() - 3 * day);
    await push(counter, [s]);
    await push(desk, [payout(s)]);
    const old = returnOf(other, s, [{ lineNo: 1, units: 1 }], { atMs: Date.now() - 2 * day });
    await push(other, [old]);
    await push(desk, [payout(old)]);
    await q('UPDATE erp.tenants SET return_window_days = 1');
    try {
      const late = await correct(old.id, request());
      expect(late.json()).toEqual({ error: 'cannot_correct', problems: ['too_old'] });
    } finally {
      await q('UPDATE erp.tenants SET return_window_days = 30');
    }

    const { r } = await returned(1, 1);
    expect((await correct(r.id, request(), 'ali')).statusCode).toBe(403);
    expect((await httpGet(`/api/sales/bills/${r.number}/correction`, cookies['ali']!)).statusCode).toBe(403);
    const same = await correct(r.id, request({ returned: [back(1, 1)], payments: [cash(-120000)] }));
    expect(same.json()).toEqual({ error: 'unchanged' });
    // Part B: offered on Bill details, under the return's own permission.
    const details = await httpGet(`/api/sales/bills/${r.number}`, cookies['fahad']!);
    expect(details.json<{ canCorrect: { problems: string[] } }>().canCorrect).toEqual({ problems: [] });
    // A manager without sales.return.correct isn't offered it (a bill's permission doesn't do).
    await q(
      "UPDATE erp.roles SET permissions = array_remove(permissions, 'sales.return.correct') WHERE template_key = 'manager'",
    );
    try {
      const manager = await httpGet(`/api/sales/bills/${r.number}`, cookies['tariq']!);
      expect(manager.json<{ canCorrect: unknown }>().canCorrect).toBeNull();
    } finally {
      await q(
        "UPDATE erp.roles SET permissions = array_append(permissions, 'sales.return.correct') WHERE template_key = 'manager'",
      );
    }
  });

  it('a Raast refund that never went out: the whole return cancelled, the bank credited back', async () => {
    const tender: Tender = {
      payments: [{ method: 'raast', amount: money(-120000), reference: 'RAAST-9' }],
      cashReceived: null,
    };
    const approval = {
      approvedBy: shop.manager,
      reason: 'regular_customer' as const,
      note: null,
      at: new Date().toISOString(),
    };
    const { r } = await returned(1, 1, { tender, refundApproval: approval });
    // Raast hidden since (W2-69, D-177): the page still offers the method this refund used, and not the others hidden.
    await q("UPDATE erp.payment_methods SET is_active = false WHERE code IN ('raast', 'card')");
    try {
      const view = await httpGet(`/api/sales/bills/${r.number}/correction`, cookies['fahad']!);
      const codes = view
        .json<{ lookups: { methods: { code: string }[] } }>()
        .lookups.methods.map((m) => m.code);
      expect(codes).toContain('raast');
      expect(codes).not.toContain('card');
    } finally {
      await q("UPDATE erp.payment_methods SET is_active = true WHERE code IN ('raast', 'card')");
    }
    const missing = await correct(r.id, request());
    expect(missing.json()).toEqual({ error: 'answer_missing' });
    const res = await correct(
      r.id,
      request({ answers: [{ method: 'raast', bankAccountId: null, received: false, giveBack: null }] }),
    );
    expect(res.statusCode, res.body).toBe(201);
    const out = res.json<SaleCorrectionResult>();
    expect(out.cashDue).toBe(0);
    expect(await journalOf(out.id, 'return_correction')).toEqual([
      { code: '1160', debit: 120000, credit: 0 },
      { code: '4110', debit: 0, credit: 120000 },
      { code: '5100', debit: 80000, credit: 0 },
      { code: '1300', debit: 0, credit: 80000 },
    ]);
    expect(
      await q(
        'SELECT amount::int, received, give_back FROM erp.sales_correction_payments WHERE document_id = $1',
        [out.id],
      ),
    ).toEqual([{ amount: 120000, received: false, give_back: null }]);
  });

  it('a Raast refund that did go out, for one can too many: kept, and the desk collects it back in cash', async () => {
    const tender: Tender = {
      payments: [{ method: 'raast', amount: money(-240000), reference: 'RAAST-8' }],
      cashReceived: null,
    };
    const approval = {
      approvedBy: shop.manager,
      reason: 'regular_customer' as const,
      note: null,
      at: new Date().toISOString(),
    };
    const { r } = await returned(2, 2, { tender, refundApproval: approval });
    const res = await correct(
      r.id,
      request({
        returned: [back(1, 1)],
        payments: [{ method: 'raast', amount: -120000, bankAccountId: null, reference: 'RAAST-8' }],
        answers: [{ method: 'raast', bankAccountId: null, received: true, giveBack: { via: 'cash' } }],
      }),
    );
    expect(res.statusCode, res.body).toBe(201);
    const out = res.json<SaleCorrectionResult>();
    expect(out.cashDue).toBe(120000);
    expect(await journalOf(out.id, 'return_correction')).toEqual([
      { code: '1120', debit: 120000, credit: 0 },
      { code: '4110', debit: 0, credit: 120000 },
      { code: '5100', debit: 80000, credit: 0 },
      { code: '1300', debit: 0, credit: 80000 },
    ]);

    // Corrected again once the desk has that cash: it is settled, so only the note changes and nothing is asked.
    await push(desk, [
      payout({ id: out.id, number: out.number, cashDue: out.cashDue } as unknown as ReturnDocument),
    ]);
    const again = await correct(
      out.id,
      request({
        returned: [back(1, 1)],
        payments: [{ method: 'raast', amount: -120000, bankAccountId: null, reference: 'RAAST-8' }],
        billNote: 'One can did not fit',
        reason: 'other',
        note: 'The note was missing',
      }),
    );
    expect(again.statusCode, again.body).toBe(201);
    const v2 = again.json<SaleCorrectionResult>();
    expect(v2.cashDue).toBe(0);
    expect(await journalOf(v2.id, 'return_correction')).toEqual([]);
    const view = await httpGet(`/api/sales/bills/${v2.number}/correction`, cookies['tariq']!);
    expect(view.json<ReturnCorrectionView>().document.payments.map((p) => [p.method, p.amount])).toEqual([
      ['raast', -120000],
      ['raast', -120000],
      ['cash', 120000],
    ]);
  });

  it('a Raast refund lowered, without a reference before or after (W2-78, D-187): the same entries as with one', async () => {
    const refundApproval = {
      approvedBy: shop.manager,
      reason: 'regular_customer' as const,
      note: null,
      at: new Date().toISOString(),
    };
    const entries = [];
    for (const reference of ['RAAST-6', null]) {
      const { r } = await returned(2, 2, {
        tender: {
          payments: [{ method: 'raast', amount: money(-240000), reference }],
          cashReceived: null,
        },
        refundApproval,
      });
      const res = await correct(
        r.id,
        request({
          returned: [back(1, 1)],
          payments: [{ method: 'raast', amount: -120000, bankAccountId: null, reference }],
          answers: [{ method: 'raast', bankAccountId: null, received: false, giveBack: null }],
        }),
      );
      expect(res.statusCode, res.body).toBe(201);
      const out = res.json<SaleCorrectionResult>();
      expect(
        await q('SELECT amount::int, reference FROM erp.sales_payments WHERE document_id = $1', [out.id]),
      ).toEqual([{ amount: -120000, reference }]);
      entries.push([await journalOf(r.id), await journalOf(out.id, 'return_correction')]);
    }
    expect(entries[0]![1]!.length).toBeGreaterThan(0);
    expect(entries[1]).toEqual(entries[0]);
  });

  it('a defective part recorded as resellable: moved to Damaged at its cost, with no entry', async () => {
    const { r } = await returned(1, 1);
    const shopBefore = await shelf('OIL001', 'shop');
    const damagedBefore = await shelf('OIL001', 'damaged');
    const res = await correct(
      r.id,
      request({ returned: [back(1, 1, 'defective')], payments: [cash(-120000)], reason: 'wrong_condition' }),
    );
    expect(res.statusCode, res.body).toBe(201);
    const out = res.json<SaleCorrectionResult>();
    expect(out.cashDue).toBe(0);
    expect(await journalOf(out.id, 'return_correction')).toEqual([]);
    expect(await posted(out.id, 'return_correction')).toBe(true);
    expect(await shelf('OIL001', 'shop')).toBe(shopBefore - 1000);
    expect(await shelf('OIL001', 'damaged')).toBe(damagedBefore + 1000);
  });

  it("an exchange's replacement corrected: one more can sold, the customer pays the difference at the desk", async () => {
    const s = sale(counter, [['PAD001', 1, 450000]]);
    await push(counter, [s]);
    await push(desk, [payout(s)]);
    const x = returnOf(other, s, [{ lineNo: 1, units: 1 }], { sold: [['OIL001', 3, 120000]] });
    expect(x.kind).toBe('exchange');
    expect(results(await push(other, [x]))).toEqual([['accepted', null, []]]);
    await push(desk, [payout(x)]);
    const res = await correct(
      x.id,
      request({
        returned: [back(1, 1)],
        // Its rate Rs 50 above what is paid: a discount (W2-79, D-188), which the books don't see.
        lines: [{ itemId: shop.items['OIL001']!, qty: 4000, rate: 125000, unitPrice: 120000 }],
        payments: [cash(30000)],
      }),
    );
    expect(res.statusCode, res.body).toBe(201);
    const out = res.json<SaleCorrectionResult>();
    expect(out.cashDue).toBe(120000);
    const view = await httpGet(`/api/sales/bills/${out.id}/correction`, cookies['tariq']!);
    expect(view.json<ReturnCorrectionView>().document.lines[0]).toMatchObject({
      rate: 125000,
      unitPrice: 120000,
    });
    expect((await documentOf(out.id)).kind).toBe('exchange');
    expect(await journalOf(out.id, 'return_correction')).toEqual([
      { code: '1120', debit: 120000, credit: 0 },
      { code: '4100', debit: 0, credit: 120000 },
      { code: '5100', debit: 80000, credit: 0 },
      { code: '1300', debit: 0, credit: 80000 },
    ]);
  });

  it("a counter's late void of the replaced return is kept, not posted, and flagged", async () => {
    const s = sale(counter, [['OIL001', 1, 120000]]);
    await push(counter, [s]);
    await push(desk, [payout(s)]);
    const r = returnOf(other, s, [{ lineNo: 1, units: 1 }]);
    // Voided offline on its counter before the refund was paid out; the void reaches the server last.
    const v = voidOf(other, r);
    await push(other, [r]);
    await push(desk, [payout(r)]);
    expect((await correct(r.id, request())).statusCode).toBe(201);
    expect((await push(other, [v])).results[0]!.status).toBe('accepted');
    expect(await posted(v.id, 'sales_void')).toBe(false);
    expect((await exceptionsOf(v.id)).map((e) => e.kind)).toContain('void_of_corrected_bill');
  });

  it('a return without a receipt at too high a refund: lowered, the desk collects the difference', async () => {
    const r = noReceipt(other, 1, 100000, shop.manager);
    expect(results(await push(other, [r]))).toEqual([['accepted', null, []]]);
    expect(results(await push(desk, [payout(r)]))).toEqual([['accepted', null, []]]);
    const res = await correct(
      r.id,
      request({
        returned: [
          {
            originalLineNo: null,
            itemId: shop.items['OIL001']!,
            qty: 1000,
            unitPrice: 80000,
            condition: 'resellable',
            reason: 'changed_mind',
            note: null,
          },
        ],
        payments: [cash(-80000)],
        reason: 'wrong_price',
      }),
    );
    expect(res.statusCode, res.body).toBe(201);
    const out = res.json<SaleCorrectionResult>();
    expect(out.cashDue).toBe(20000);
    expect(await journalOf(out.id, 'return_correction')).toEqual([
      { code: '1120', debit: 20000, credit: 0 },
      { code: '4110', debit: 0, credit: 20000 },
    ]);
  });

  it("another shop's people can't see or correct it", async () => {
    const { r } = await returned(1, 1);
    const elsewhere = await makeShop('elsewhere');
    const cookie = await signIn(elsewhere.code, 'fahad');
    expect((await httpGet(`/api/sales/bills/${r.number}/correction`, cookie)).statusCode).toBe(404);
    expect((await httpPost(`/api/sales/bills/${r.id}/correct`, request(), cookie)).statusCode).toBe(404);
  });
});

/** Sales less returns and discounts in the books (4100, 4110, 4120) for these dates. */
const bookSales = async (from: string, to: string) =>
  Number(
    (
      await q<{ sales: string }>(
        `SELECT coalesce(sum(l.credit - l.debit), 0) AS sales
         FROM erp.journal_lines l JOIN erp.journal_entries e ON e.id = l.entry_id
         JOIN erp.accounts a ON a.id = l.account_id
         WHERE a.code IN ('4100', '4110', '4120') AND e.entry_date BETWEEN $1 AND $2`,
        [from, to],
      )
    )[0]!.sales,
  );
/** Sales returns in the books (4110) of returns (not exchanges) and their corrections and voids: above 0. */
const bookReturns = async (from: string, to: string) =>
  Number(
    (
      await q<{ returns: string }>(
        `SELECT coalesce(sum(l.debit - l.credit), 0) AS returns
         FROM erp.journal_lines l JOIN erp.journal_entries e ON e.id = l.entry_id
         JOIN erp.accounts a ON a.id = l.account_id JOIN erp.postings x ON x.seq = e.posting_seq
         LEFT JOIN erp.sales_voids v ON x.source_type = 'sales_void' AND v.id = x.source_id
         JOIN erp.sales_documents d ON d.id = coalesce(v.sale_document_id, x.source_id)
         WHERE a.code = '4110' AND d.kind = 'return' AND e.entry_date BETWEEN $1 AND $2`,
        [from, to],
      )
    )[0]!.returns,
  );

describe('a corrected return on its pages and in the reports (W2-54 part B)', () => {
  /** Two cans sold three days ago, both returned two days ago; corrected today to one can: Rs 1,200 collected back. */
  let s: SaleDocument;
  let r: ReturnDocument;
  let made: SaleCorrectionResult;
  let today: string;
  const day = 86_400_000;

  beforeAll(async () => {
    s = sale(counter, [['OIL001', 2, 120000]], 'cash', Date.now() - 3 * day);
    expect(results(await push(counter, [s]))).toEqual([['accepted', null, []]]);
    expect(results(await push(desk, [payout(s)]))).toEqual([['accepted', null, []]]);
    r = returnOf(other, s, [{ lineNo: 1, units: 2 }], { atMs: Date.now() - 2 * day });
    expect(results(await push(other, [r]))).toEqual([['accepted', null, []]]);
    expect(results(await push(desk, [payout(r)]))).toEqual([['accepted', null, []]]);
    const res = await correct(
      r.id,
      request({ returned: [back(1, 1)], payments: [cash(-120000)], note: 'One can was opened' }),
    );
    expect(res.statusCode, res.body).toBe(201);
    made = res.json<SaleCorrectionResult>();
    await push(desk, [
      payout({ id: made.id, number: made.number, cashDue: made.cashDue } as unknown as ReturnDocument),
    ]);
    today = (
      await q<{ d: string }>('SELECT business_date::text AS d FROM erp.sales_documents WHERE id = $1', [
        made.id,
      ])
    )[0]!.d;
    expect(r.businessDate < today).toBe(true);
  });

  it('Bill details: the new version says what it corrects and what was refunded before; the old one is Not current', async () => {
    const now = (await httpGet(`/api/sales/bills/${made.number}`, cookies['fahad']!)).json<BillView>();
    expect(now.bill.kind).toBe('return');
    expect(now.correction).toMatchObject({
      replaces: { id: r.id, number: r.number },
      replacedBy: null,
      reason: 'wrong_item',
      note: 'One can was opened',
      paidBefore: { number: r.number, total: -240000 },
      cashDue: 120000,
    });
    expect(now.canCorrect).toEqual({ problems: [] });
    expect(now.related.journal).not.toBeNull();
    const before = (await httpGet(`/api/sales/bills/${r.number}`, cookies['fahad']!)).json<BillView>();
    expect(before.bill.status).toBe('replaced');
    expect(before.correction).toMatchObject({ replacedBy: { id: made.id, number: made.number } });
    expect(before.canCorrect).toEqual({ problems: ['not_current'] });
  });

  it("the bill's page lists only the return's current version", async () => {
    const bill = (await httpGet(`/api/sales/bills/${s.number}`, cookies['fahad']!)).json<BillView>();
    expect(bill.related.returns.map((x) => x.number)).toEqual([made.number]);
  });

  it('Returns lists the current version; the replaced one only when its number is searched', async () => {
    const list = async (extra = '') => {
      const res = await httpGet(
        `/api/sales/returns?from=${r.businessDate}&to=${today}${extra}`,
        cookies['fahad']!,
      );
      expect(res.statusCode, res.body).toBe(200);
      return res.json<ReturnListView>();
    };
    const all = await list();
    expect(all.rows.map((x) => x.number)).toContain(made.number);
    expect(all.rows.map((x) => x.number)).not.toContain(r.number);
    expect(all.rows.find((x) => x.number === made.number)).toMatchObject({ replacesNumber: r.number });
    const found = await list(`&q=${r.number}`);
    expect(found.rows.map((x) => [x.number, x.status])).toEqual([
      [made.number, 'finalized'],
      [r.number, 'replaced'],
    ]);
  });

  it('sales take the difference on the correction’s day and agree with the books for any dates', async () => {
    const salesOn = async (from: string, to: string) => {
      const res = await httpGet(`/api/reports/sales-profit?from=${from}&to=${to}`, cookies['fahad']!);
      expect(res.statusCode, res.body).toBe(200);
      const cells = res.json<SalesProfitView>().total.cells;
      return { sales: cells.sales, cost: cells.cost };
    };
    const cogs = async (from: string, to: string) =>
      Number(
        (
          await q<{ cost: string }>(
            `SELECT coalesce(sum(l.debit - l.credit), 0) AS cost
             FROM erp.journal_lines l JOIN erp.journal_entries e ON e.id = l.entry_id
             JOIN erp.accounts a ON a.id = l.account_id
             WHERE a.code = '5100' AND e.entry_date BETWEEN $1 AND $2`,
            [from, to],
          )
        )[0]!.cost,
      );
    for (const [from, to] of [
      [r.businessDate, r.businessDate],
      [today, today],
      [s.businessDate, today],
    ] as const) {
      const got = await salesOn(from, to);
      expect(got.sales).toBe(await bookSales(from, to));
      expect(got.cost).toBe(await cogs(from, to));
    }
  });

  it('the register lists both versions; its return totals equal Sales returns in the books', async () => {
    const res = await httpGet(
      `/api/reports/sales-register?from=${r.businessDate}&to=${today}`,
      cookies['fahad']!,
    );
    expect(res.statusCode, res.body).toBe(200);
    const v = res.json<SalesRegisterView>();
    const byNumber = new Map(v.bills.map((b) => [b.number, b]));
    expect(byNumber.get(r.number)).toMatchObject({ status: 'replaced', total: -240000, correction: null });
    expect(byNumber.get(made.number)).toMatchObject({
      status: 'finalized',
      total: -120000,
      correction: { replacesNumber: r.number, difference: 120000 },
    });
    // The returns of these days, each correction as its difference: what Sales returns holds in the books.
    const returns = v.bills
      .filter((b) => b.kind === 'return' && b.status !== 'voided')
      .reduce((t, b) => t - (b.correction ? b.correction.difference : b.total), 0);
    expect(returns).toBe(await bookReturns(r.businessDate, today));
  });

  it('Voids and returns: the current version’s lines, and the correction with the refund before and after', async () => {
    const res = await httpGet(
      `/api/reports/voids-returns?from=${r.businessDate}&to=${today}`,
      cookies['fahad']!,
    );
    expect(res.statusCode, res.body).toBe(200);
    const v = res.json<VoidsReturnsView>();
    expect(
      v.returns.filter((x) => x.originalBillNumber === s.number).map((x) => [x.billNumber, x.qty]),
    ).toEqual([[made.number, 1000]]);
    expect(v.corrections).toContainEqual(
      expect.objectContaining({
        number: made.number,
        replacesNumber: r.number,
        before: -240000,
        after: -120000,
        cashDue: 120000,
        note: 'One can was opened',
      }),
    );
  });

  it('the ledgers name the correction’s rows by the new number; the day book takes return_correction', async () => {
    const stock = await httpGet(
      `/api/reports/stock-ledger?itemId=${shop.items['OIL001']}&from=${r.businessDate}&to=${today}`,
      cookies['fahad']!,
    );
    expect(stock.statusCode, stock.body).toBe(200);
    expect(stock.body).toContain(made.number);
    const book = await httpGet(
      `/api/reports/day-book?from=${today}&to=${today}&type=return_correction`,
      cookies['fahad']!,
    );
    expect(book.statusCode, book.body).toBe(200);
    expect(book.body).toContain(made.number);
  });

  it("the new version's own approvals: a no-receipt price, more back past the window, a refund by transfer", async () => {
    const without = (permission: string) =>
      q('UPDATE erp.roles SET permissions = array_remove(permissions, $1) WHERE template_key = $2', [
        permission,
        'manager',
      ]);
    const giveBack = (permission: string) =>
      q('UPDATE erp.roles SET permissions = array_append(permissions, $1) WHERE template_key = $2', [
        permission,
        'manager',
      ]);

    // A no-receipt refund raised: the manager needs pos.return.no_receipt; lowered, nothing is asked.
    const nr = noReceipt(other, 1, 100000, shop.manager);
    expect(results(await push(other, [nr]))).toEqual([['accepted', null, []]]);
    expect(results(await push(desk, [payout(nr)]))).toEqual([['accepted', null, []]]);
    const priced = (price: number) =>
      request({
        returned: [
          {
            originalLineNo: null,
            itemId: shop.items['OIL001']!,
            qty: 1000,
            unitPrice: price,
            condition: 'resellable',
            reason: 'changed_mind',
            note: null,
          },
        ],
        payments: [cash(-price)],
        reason: 'wrong_price',
      });
    await without('pos.return.no_receipt');
    try {
      const raised = await correct(nr.id, priced(110000));
      expect(raised.statusCode).toBe(403);
      expect(raised.json()).toEqual({ error: 'needs_permission', permission: 'pos.return.no_receipt' });
      expect((await correct(nr.id, priced(90000))).statusCode).toBe(201);
    } finally {
      await giveBack('pos.return.no_receipt');
    }

    // One more can back after the bill's window: pos.return.outside_policy; one fewer is no new return.
    const old = sale(counter, [['OIL001', 3, 120000]], 'cash', Date.now() - 3 * day);
    await push(counter, [old]);
    await push(desk, [payout(old)]);
    const rr = returnOf(other, old, [{ lineNo: 1, units: 2 }]);
    expect(results(await push(other, [rr]))).toEqual([['accepted', null, []]]);
    await push(desk, [payout(rr)]);
    await without('pos.return.outside_policy');
    await q('UPDATE erp.tenants SET return_window_days = 1');
    try {
      const more = await correct(rr.id, request({ returned: [back(1, 3)], payments: [cash(-360000)] }));
      expect(more.json()).toEqual({ error: 'needs_permission', permission: 'pos.return.outside_policy' });
    } finally {
      await q('UPDATE erp.tenants SET return_window_days = 30');
      await giveBack('pos.return.outside_policy');
    }

    // A cash refund moved to Raast: pos.override.approve.
    const { r: cashBack } = await returned(1, 1);
    await without('pos.override.approve');
    try {
      const raast = await correct(
        cashBack.id,
        request({
          returned: [back(1, 1)],
          payments: [{ method: 'raast', amount: -120000, bankAccountId: null, reference: 'RAAST-31' }],
          reason: 'wrong_payment',
        }),
      );
      expect(raast.json()).toEqual({ error: 'needs_permission', permission: 'pos.override.approve' });
    } finally {
      await giveBack('pos.override.approve');
    }
  });
});

describe('the note on a return (W2-75, D-184)', () => {
  const noteOf = async (id: string) =>
    (await q<{ note: string | null }>('SELECT note FROM erp.sales_documents WHERE id = $1', [id]))[0]!.note;

  it('its own: kept when left out, changed alone with nothing posted, and shown on its pages', async () => {
    const { r } = await returned(2, 2, { note: 'Pads did not fit' });
    const view = await httpGet(`/api/sales/bills/${r.number}/correction`, cookies['tariq']!);
    expect(view.json<ReturnCorrectionView>().document.note).toBe('Pads did not fit');
    const same = request({ returned: [back(1, 2)], payments: [cash(-240000)] });
    expect((await correct(r.id, same)).json()).toEqual({ error: 'unchanged' });

    const res = await correct(r.id, {
      ...same,
      billNote: ' Pads did not fit  the 2016 model',
      reason: 'other',
      note: 'The model was missing',
    });
    expect(res.statusCode, res.body).toBe(201);
    const v1 = res.json<SaleCorrectionResult>();
    expect(v1.cashDue).toBe(0);
    expect(await noteOf(v1.id)).toBe('Pads did not fit the 2016 model');
    expect(await journalOf(v1.id, 'return_correction')).toEqual([]);
    const details = await httpGet(`/api/sales/bills/${v1.number}`, cookies['fahad']!);
    expect(details.json<{ bill: { note: string | null } }>().bill.note).toBe(
      'Pads did not fit the 2016 model',
    );

    const next = await correct(v1.id, request({ returned: [back(1, 1)], payments: [cash(-120000)] }));
    expect(next.statusCode, next.body).toBe(201);
    expect(await noteOf(next.json<SaleCorrectionResult>().id)).toBe('Pads did not fit the 2016 model');
  });
});

describe('the rebuild (W2-54)', () => {
  it('replays returns corrected twice, a condition moved, an exchange corrected, and gets the same ledgers', async () => {
    // A shop whose ledgers come only from postings: no costs set by hand.
    await openShop('rebuilt');
    for (const who of ['tariq']) cookies[who] = await signIn(shop.code, who);
    const { r } = await returned(3, 3);
    const first = await correct(r.id, request({ returned: [back(1, 2)], payments: [cash(-240000)] }));
    expect(first.statusCode, first.body).toBe(201);
    const v1 = first.json<SaleCorrectionResult>();
    await push(desk, [
      payout({ id: v1.id, number: v1.number, cashDue: v1.cashDue } as unknown as ReturnDocument),
    ]);
    const second = await correct(
      v1.id,
      request({
        returned: [back(1, 1), back(1, 2, 'defective')],
        payments: [cash(-360000)],
        reason: 'wrong_condition',
      }),
    );
    expect(second.statusCode, second.body).toBe(201);
    expect(second.json<SaleCorrectionResult>().number).toBe(`${r.number}-2`);
    expect((await checkRebuild(pool, shop.tenantId)).differences).toEqual([]);
  });
});
