import {
  exportPublicKey,
  generateDeviceKey,
  signCanonical,
  TenantSpec,
  uuidv7,
  type BillView,
  type CounterBillView,
  type DocumentFamily,
  type PushDocument,
  type PushEvent,
  type PushRequest,
} from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import {
  addReturn,
  buildReturnDocument,
  buildSaleDocument,
  buildVoidDocument,
  emptyBill,
  money,
  qty,
  ROLE_TEMPLATES,
  type Bill,
  type BillLine,
  type PaymentMethodInfo,
  type Qty,
  type ReturnDocument,
  type RoleGrant,
  type SaleDocument,
  type SaleVoidDocument,
} from '@erp/domain';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// Find bill's device read (W2-49 plan part A, D-158): a counter reads a whole bill of its own branch by number, made
// on any counter, as the back office's Bill details answers it (D-150) for someone without cost.view, plus the copies
// printed of it on any counter. Never another branch's bill or another shop's (RLS, rule 5), never cost, and only
// with a device token.

type DeviceKeys = Awaited<ReturnType<typeof generateDeviceKey>>;
interface Shop {
  code: string;
  tenantId: string;
  branchId: string;
  retail: string;
  seller: string;
}
interface Device {
  token: string;
  deviceId: string;
  code: string;
  keys: DeviceKeys;
  shop: Shop;
  branchId: string;
  seq: Partial<Record<DocumentFamily, number>>;
}

const SHOP = 'fnd-shop';
const OTHER = 'fnd-other';
const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';
const MANAGER_GRANTS: RoleGrant[] = [{ ...ROLE_TEMPLATES.manager, branchId: null }];
const METHODS: PaymentMethodInfo[] = [{ code: 'cash', isCash: true, requiresReference: false }];

let db: TestDatabase;
let pool: pg.Pool;
let shop: Shop;
let other: Shop;
let manager: string;
let khan: string;
let branch2: string;
let items: Record<string, string> = {};
let otherOil: string;
/** Counters A and B in the shop's branch, C in its second branch, O in the other shop. */
let a: Device;
let b: Device;
let c: Device;
let o: Device;
const bills: Record<string, string> = {};
const cookies: Record<string, string> = {};
const app = () => buildApp({ pool, now: () => new Date() });

const post = (url: string, payload: unknown, cookie?: string) =>
  app().inject({
    method: 'POST',
    url,
    headers: { origin: ORIGIN, host: HOST },
    payload: payload as Record<string, unknown>,
    ...(cookie ? { cookies: { erp_session: cookie } } : {}),
  });

async function login(username: string, code = SHOP): Promise<string> {
  const key = `${code}/${username}`;
  if (cookies[key]) return cookies[key];
  const res = await post('/api/auth/login', { tenantCode: code, username, password: PASSWORD });
  expect(res.statusCode, res.body).toBe(200);
  return (cookies[key] = res.cookies.find((x) => x.name === 'erp_session')!.value);
}

/** What the counter's Find bill asks for: a bill by its number, with the device's token. */
const read = (d: Device | null, number: string, headers: Record<string, string> = {}) =>
  app().inject({
    method: 'GET',
    url: `/api/sync/bills/${encodeURIComponent(number)}`,
    headers: d === null ? headers : { authorization: `Device ${d.token}`, ...headers },
  });

async function person(
  cl: pg.ClientBase,
  tenantId: string,
  username: string,
  permissions: readonly string[] | null,
) {
  const id = (
    await cl.query<{ id: string }>(
      `INSERT INTO erp.users (tenant_id, username, full_name, email, password_hash)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [
        tenantId,
        username,
        username[0]!.toUpperCase() + username.slice(1),
        `${username}@example.test`,
        await hashPassword(PASSWORD),
      ],
    )
  ).rows[0]!.id;
  const role =
    permissions === null
      ? (await cl.query<{ id: string }>("SELECT id FROM erp.roles WHERE template_key = 'manager'")).rows[0]!
          .id
      : (
          await cl.query<{ id: string }>(
            `INSERT INTO erp.roles (tenant_id, name, permissions, limits) VALUES ($1, $2, $3, $4) RETURNING id`,
            [tenantId, `${username} role`, permissions, ROLE_TEMPLATES.manager.limits],
          )
        ).rows[0]!.id;
  await cl.query('INSERT INTO erp.user_roles (tenant_id, user_id, role_id) VALUES ($1, $2, $3)', [
    tenantId,
    id,
    role,
  ]);
  return id;
}

async function enroll(s: Shop, branchId = s.branchId): Promise<Device> {
  const cookie = await login('fahad', s.code);
  const code = (await post('/api/devices/enrollment-codes', { branchId, kind: 'counter' }, cookie)).json<{
    code: string;
  }>().code;
  const keys = await generateDeviceKey();
  const publicKey = await exportPublicKey(keys.publicKey);
  const signature = await signCanonical(keys.privateKey, { tenantCode: s.code, code, publicKey });
  const enrolled = (
    await post('/api/devices/enroll', { tenantCode: s.code, code, publicKey, signature })
  ).json<{ deviceId: string; code: string }>();
  const { tenantId } = s;
  const { nonce } = (await post('/api/devices/challenge', { tenantId, deviceId: enrolled.deviceId })).json<{
    nonce: string;
  }>();
  const token = (
    await post('/api/devices/token', {
      tenantId,
      deviceId: enrolled.deviceId,
      nonce,
      signature: await signCanonical(keys.privateKey, { tenantId, deviceId: enrolled.deviceId, nonce }),
    })
  ).json<{ accessToken: string }>().accessToken;
  return { token, deviceId: enrolled.deviceId, code: enrolled.code, keys, shop: s, branchId, seq: {} };
}

const context = (d: Device, family: DocumentFamily) => ({
  id: uuidv7(),
  seq: (d.seq[family] = (d.seq[family] ?? 0) + 1),
  deviceId: d.deviceId,
  deviceCode: d.code,
  branchId: d.branchId,
  createdAtMs: Date.now() - 60_000,
  timeZone: 'Asia/Karachi',
  cutoffHour: 4,
  clientVersion: '0.9.0',
  increment: money(100),
});

const line = (id: string, item: string, units: number, list: number, price = list): BillLine => ({
  id,
  itemId: items[item]!,
  qty: (units * 1000) as Qty,
  allowsFraction: false,
  list: money(list),
  floor: money(Math.floor(list * 0.8)),
  unitPrice: money(price),
  approval:
    price < list
      ? {
          kind: 'below_list',
          requestedBy: shop.seller,
          approvedBy: manager,
          reason: 'customer_bargain',
          note: null,
          at: new Date().toISOString(),
          values: { list: money(list), floor: money(Math.floor(list * 0.8)), price: money(price) },
        }
      : null,
});

/** A bill on counter `d`, paid in cash: `received` handed over when given (a change is due). */
function sale(
  d: Device,
  lines: BillLine[],
  opts: { customer?: string; billDiscount?: number; received?: number } = {},
): SaleDocument {
  const discount = opts.billDiscount ?? 0;
  const bill: Bill = {
    version: 1,
    sellerId: d.shop.seller,
    tierId: d.shop.retail,
    lines,
    billDiscount: money(discount),
    billApproval:
      discount === 0
        ? null
        : {
            kind: 'below_list',
            requestedBy: d.shop.seller,
            approvedBy: manager,
            reason: 'regular_customer',
            note: null,
            at: new Date().toISOString(),
            values: {
              billDiscount: money(discount),
              lines: lines.map((l) => ({ id: l.id, qty: l.qty, unitPrice: l.unitPrice })),
            },
          },
  };
  const total = lines.reduce((s, l) => s + (l.qty * l.unitPrice) / 1000, 0) - discount;
  return buildSaleDocument({
    bill,
    tender: {
      payments: [{ method: 'cash', amount: money(total), reference: null }],
      cashReceived: opts.received === undefined ? null : money(opts.received),
    },
    methods: METHODS,
    sellerMaxDiscountBp: 0,
    customer: { id: opts.customer ?? null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    reissueOf: null,
    context: context(d, 'S'),
  });
}

/** Line `lineNo` of `original` back on counter `d`: the refund is what was paid for it. */
function returnOf(d: Device, original: SaleDocument, lineNo: number): ReturnDocument {
  const l = original.lines.find((x) => x.lineNo === lineNo)!;
  const bill = addReturn(emptyBill(d.shop.seller, d.shop.retail), {
    source: {
      kind: 'bill',
      id: original.id,
      number: original.number,
      businessDate: original.businessDate,
      customerId: null,
    },
    lines: [
      {
        id: 'r0',
        itemId: l.itemId,
        qty: qty(l.qty),
        allowsFraction: false,
        reason: 'wrong_part',
        note: null,
        condition: 'resellable',
        original: { line: l, returned: { qty: qty(0), refund: money(0) } },
        price: null,
        suggested: null,
      },
    ],
    needs: [],
    approval: null,
  });
  const refund = (bill.returns?.lines ?? []).reduce((s, x) => s + x.refund, 0);
  return buildReturnDocument({
    bill,
    tender: { payments: [{ method: 'cash', amount: money(-refund), reference: null }], cashReceived: null },
    methods: METHODS,
    sellerMaxDiscountBp: 0,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    refundApproval: null,
    context: context(d, 'S'),
  });
}

/** Counter `d` voids its bill: Sara asks, Tariq approves, with a note. */
const voidOf = (d: Device, bill: SaleDocument): SaleVoidDocument =>
  buildVoidDocument({
    bill: {
      id: bill.id,
      number: bill.number,
      deviceId: bill.deviceId,
      businessDate: bill.businessDate,
      total: bill.amounts.total,
      cashDue: bill.cashDue,
      status: 'finalized',
      payments: bill.payments,
    },
    answers: Object.fromEntries(bill.payments.map((p) => [p.method, 'not_arrived' as const])),
    deviceId: d.deviceId,
    branchId: d.branchId,
    deskStatus: 'pending',
    approverId: manager,
    approverGrants: MANAGER_GRANTS,
    reason: 'wrong_price',
    note: 'Rang up the wrong pads',
    userId: d.shop.seller,
    context: context(d, 'V'),
  });

async function push(
  d: Device,
  docs: (SaleDocument | ReturnDocument | SaleVoidDocument)[],
  events: PushEvent[] = [],
) {
  const documents: PushDocument[] = [];
  for (const doc of docs)
    documents.push({
      id: doc.id,
      family: doc.family,
      seq: doc.seq,
      payload: doc,
      signature: await signCanonical(d.keys.privateKey, doc),
    });
  const body: PushRequest = {
    clientVersion: '0.9.0',
    schemaVersion: 10,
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
    events,
  };
  const res = await app().inject({
    method: 'POST',
    url: '/api/sync/push',
    headers: { authorization: `Device ${d.token}` },
    payload: body as unknown as Record<string, unknown>,
  });
  expect(res.statusCode, res.body).toBe(200);
}

const reprinted = (doc: SaleDocument, userId: string): PushEvent => ({
  id: uuidv7(),
  kind: 'bill.reprinted',
  at: new Date().toISOString(),
  userId,
  documentId: doc.id,
  number: doc.number,
});

async function shopOf(code: string): Promise<Shop> {
  const { tenantId } = await setupTenant(
    db.ownerUrl,
    TenantSpec.parse({ ...deluxSpec, code, name: `${code} shop` }),
    { ownerPasswordHash: await hashPassword(PASSWORD), mustChangePassword: false },
  );
  return withTenant(pool, { tenantId }, async (_db, cl) => ({
    code,
    tenantId,
    branchId: (await cl.query<{ id: string }>('SELECT id FROM erp.branches')).rows[0]!.id,
    retail: (await cl.query<{ id: string }>("SELECT id FROM erp.price_tiers WHERE code = 'RETAIL'")).rows[0]!
      .id,
    seller: (await cl.query<{ id: string }>("SELECT id FROM erp.users WHERE username = 'fahad'")).rows[0]!.id,
  }));
}

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  shop = await shopOf(SHOP);
  other = await shopOf(OTHER);
  await withTenant(pool, { tenantId: shop.tenantId }, async (_db, cl) => {
    shop.seller = await person(cl, shop.tenantId, 'sara', ROLE_TEMPLATES.salesman.permissions);
    manager = await person(cl, shop.tenantId, 'tariq', null);
    // Bill details without cost.view or support.trace: the answer a counter must get.
    await person(cl, shop.tenantId, 'noor', ['reports.view']);
    items = await seedCatalog(cl, shop.tenantId, [
      { code: 'OIL001', name: 'ENGINE OIL 4L', category: 'OIL', prices: { RETAIL: 120000 } },
      { code: 'PAD001', name: 'BRAKE PAD CIVIC', category: 'BRAKES', prices: { RETAIL: 95000 } },
    ]);
    khan = (
      await cl.query<{ id: string }>(
        "INSERT INTO erp.parties (tenant_id, code, name) VALUES ($1, 'KHAN', 'Khan Motors') RETURNING id",
        [shop.tenantId],
      )
    ).rows[0]!.id;
    await cl.query(
      `INSERT INTO erp.customer_accounts (tenant_id, party_id, price_tier_id, credit_allowed, credit_limit,
         offline_daily_cap, payment_terms_days) VALUES ($1, $2, $3, true, 10000000, 0, 30)`,
      [shop.tenantId, khan, shop.retail],
    );
    branch2 = (
      await cl.query<{ id: string }>(
        "INSERT INTO erp.branches (tenant_id, code, name) VALUES ($1, 'NORTH', 'North') RETURNING id",
        [shop.tenantId],
      )
    ).rows[0]!.id;
  });

  a = await enroll(shop);
  b = await enroll(shop);
  c = await enroll(shop, branch2);
  o = await enroll(other);

  // On A: oil at list and two pads below it, Rs 50 off the bill, Khan pays with Rs 3,000 in cash.
  const a1 = {
    ...sale(a, [line('l1', 'OIL001', 1, 120000), line('l2', 'PAD001', 2, 95000, 90000)], {
      customer: khan,
      billDiscount: 5000,
      received: 300000,
    }),
    note: 'Call before coming',
  };
  await push(a, [a1], [reprinted(a1, shop.seller)]);
  // On B: the oil comes back, and two copies of A's bill are printed there.
  const r1 = returnOf(b, a1, 1);
  await push(b, [r1], [reprinted(a1, shop.seller), reprinted(a1, manager)]);
  // On C, in the second branch: a bill of its own.
  const c1 = sale(c, [line('l1', 'OIL001', 1, 120000)]);
  await push(c, [c1]);
  // On A again: a bill voided, the copy of which carries the void's band.
  const a2 = sale(a, [line('l1', 'PAD001', 1, 95000)]);
  await push(a, [a2, voidOf(a, a2)]);
  // The other shop's counter: three bills, so its third number is one the shop's own counter never made.
  otherOil = await withTenant(
    pool,
    { tenantId: other.tenantId },
    async (_db, cl) =>
      (
        await seedCatalog(cl, other.tenantId, [
          { code: 'OIL001', name: 'ENGINE OIL 4L', category: 'OIL', prices: { RETAIL: 120000 } },
        ])
      )['OIL001']!,
  );
  const others = [1, 2, 3].map(() => sale(o, [{ ...line('l1', 'OIL001', 1, 120000), itemId: otherOil }]));
  await push(o, others);
  Object.assign(bills, { a2: a2.number, a1: a1.number, r1: r1.number, c1: c1.number, o3: others[2]!.number });
}, 180_000);

afterAll(async () => {
  await pool?.end();
  await db?.drop();
});

describe("a counter reads any counter's bill of its branch (W2-49, D-158)", () => {
  it('answers what Bill details shows someone without cost.view, and the copies printed', async () => {
    const res = await read(b, bills['a1']!);
    expect(res.statusCode, res.body).toBe(200);
    const { copies, ...bill } = res.json<CounterBillView>();
    const office = await app().inject({
      method: 'GET',
      url: `/api/sales/bills/${encodeURIComponent(bills['a1']!)}`,
      headers: { origin: ORIGIN, host: HOST },
      cookies: { erp_session: await login('noor') },
    });
    expect(office.statusCode, office.body).toBe(200);
    expect(bill).toEqual(office.json<BillView>());
    // Once on A and twice on B.
    expect(copies).toBe(3);
  });

  it('has the whole bill: salesman, customer, discounts, cash received and change, the return since', async () => {
    const v = (await read(b, bills['a1']!)).json<CounterBillView>();
    expect(v.bill).toMatchObject({
      number: bills['a1'],
      kind: 'sale',
      status: 'finalized',
      salesman: 'Sara',
      customer: { code: 'KHAN', name: 'Khan Motors' },
      // W2-75 (D-184): so a copy printed on another counter has it too.
      note: 'Call before coming',
    });
    expect(v.lines.map((l) => [l.code, l.qty, l.listPrice, l.unitPrice, l.lineDiscount])).toEqual([
      ['OIL001', 1000, 120000, 120000, 0],
      ['PAD001', 2000, 95000, 90000, 10000],
    ]);
    expect(v.totals).toMatchObject({ billDiscount: 5000, total: 295000 });
    expect(v.payments).toEqual([
      expect.objectContaining({ method: 'cash', amount: 295000, cashReceived: 300000, change: 5000 }),
    ]);
    expect(v.related.returns.map((r) => r.number)).toEqual([bills['r1']]);
  });

  it('says a lower price and a typed discount apart, and returns at what was paid (W2-79, D-188)', async () => {
    // Pads of Rs 950: Rs 900 typed and Rs 50 off it. Oil of Rs 1,200 at Rs 1,100. Pads with Rs 50 off the list price.
    const sold = sale(b, [
      { ...line('l1', 'PAD001', 2, 95000, 85000), rate: money(90000) },
      { ...line('l2', 'OIL001', 1, 120000, 110000), rate: money(110000) },
      line('l3', 'PAD001', 1, 95000, 90000),
    ]);
    const back = returnOf(b, sold, 1);
    await push(b, [sold, back]);
    const v = (await read(a, sold.number)).json<CounterBillView>();
    expect(v.lines.map((l) => [l.code, l.listPrice, l.rate, l.unitPrice, l.lineDiscount, l.amount])).toEqual([
      ['PAD001', 95000, 90000, 85000, 20000, 170000],
      ['OIL001', 120000, 110000, 110000, 10000, 110000],
      ['PAD001', 95000, null, 90000, 5000, 90000],
    ]);
    const r = (await read(a, back.number)).json<CounterBillView>();
    expect(r.lines.map((l) => [l.rate, l.unitPrice, l.amount])).toEqual([[null, 85000, -170000]]);
    expect(r.totals.total).toBe(-170000);
  });

  it('never carries cost, profit or margin, nor the trace link', async () => {
    const v = (await read(a, bills['a1']!)).json<CounterBillView>();
    expect(v.values).toBe(false);
    expect(v.canTrace).toBe(false);
    expect(v.cost).toBeNull();
    for (const l of v.lines) {
      expect(l.cost).toBeNull();
      expect(l.profit).toBeNull();
    }
  });

  it('names who voided a bill and why, for the VOID band on its copy', async () => {
    const v = (await read(b, bills['a2']!)).json<CounterBillView>();
    expect(v.bill.status).toBe('voided');
    expect(v.void).toMatchObject({
      reason: 'wrong_price',
      note: 'Rang up the wrong pads',
      by: 'Sara',
      approvedBy: 'Tariq',
    });
    expect(v.void!.number).toMatch(/^C\d{2}-V\d{6}$/);
  });

  it('reads a return made on another counter, and a bill no copy was printed of', async () => {
    const v = (await read(a, bills['r1']!)).json<CounterBillView>();
    expect(v.bill.kind).toBe('return');
    expect(v.related.returnOf).toBe(bills['a1']);
    expect(v.copies).toBe(0);
  });

  it('counts a copy printed in the back office too (W2-74, D-183)', async () => {
    const copies = async () => (await read(b, bills['a2']!)).json<CounterBillView>().copies;
    const before = await copies();
    const res = await app().inject({
      method: 'POST',
      url: `/api/sales/bills/${encodeURIComponent(bills['a2']!)}/copies`,
      headers: { origin: ORIGIN, host: HOST },
      cookies: { erp_session: await login('noor') },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(await copies()).toBe(before + 1);
  });

  it('is 404 for another branch, another shop, an unknown or an over-long number', async () => {
    expect((await read(a, bills['c1']!)).statusCode).toBe(404);
    expect((await read(c, bills['a1']!)).statusCode).toBe(404);
    expect((await read(c, bills['c1']!)).statusCode).toBe(200);
    expect((await read(a, bills['o3']!)).statusCode).toBe(404);
    expect((await read(o, bills['o3']!)).statusCode).toBe(200);
    expect((await read(a, 'C99-S000001')).statusCode).toBe(404);
    expect((await read(a, 'C'.repeat(41))).statusCode).toBe(404);
  });

  it('is 401 without a device token, with a bad one, and for a back-office sign-in', async () => {
    expect((await read(null, bills['a1']!)).statusCode).toBe(401);
    expect((await read(null, bills['a1']!, { authorization: 'Device not-a-token' })).statusCode).toBe(401);
    const office = await app().inject({
      method: 'GET',
      url: `/api/sync/bills/${encodeURIComponent(bills['a1']!)}`,
      headers: { origin: ORIGIN, host: HOST },
      cookies: { erp_session: await login('fahad') },
    });
    expect(office.statusCode).toBe(401);
  });
});
