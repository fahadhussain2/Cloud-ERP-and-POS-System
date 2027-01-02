import {
  exportPublicKey,
  generateDeviceKey,
  signCanonical,
  TenantSpec,
  uuidv7,
  type BillView,
  type DocumentFamily,
  type PushDocument,
  type PushRequest,
  type PushResponse,
  type SaleCorrectionRequest,
  type SaleCorrectionView,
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
  type Qty,
  type ReturnDocument,
  type RoleGrant,
  type SaleDocument,
  type SaleDocumentLine,
  type SaleVoidDocument,
} from '@erp/domain';
import { checkRebuild } from '@erp/posting';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// Correcting a bill in the back office (W2-50, D-159; posting rules §4.6): the owner or a manager makes a new version
// of a bill whose cash the desk has; the old one is marked replaced, the books take only the difference, and the desk
// settles it from its queue. Refused while the cash waits, for someone without the permission, and for the loser of
// two saves at once. A counter's late void of the replaced bill is kept, not posted, and flagged. The rebuild replays
// it all.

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
  customers: { credit: string; noCredit: string };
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
];
const ITEMS = [
  { code: 'OIL001', name: 'ENGINE OIL 4L', category: 'OIL', floor: 100000, prices: { RETAIL: 120000 } },
  { code: 'FLT001', name: 'OIL FILTER', category: 'FILTER', floor: 40000, prices: { RETAIL: 60000 } },
];
const MANAGER_GRANTS: RoleGrant[] = [{ ...ROLE_TEMPLATES.manager, branchId: null }];
const CASHIER_GRANTS: RoleGrant[] = [{ ...ROLE_TEMPLATES.cashier, branchId: null }];

let db: TestDatabase;
let pool: pg.Pool;
let shop: Shop;
let other: Shop;
let counter: Device;
let desk: Device;
let session: DeskSession;
const cookies: Record<string, string> = {};
const app = () => buildApp({ pool, now: () => new Date() });

const q = <T extends pg.QueryResultRow>(sql: string, params: unknown[] = [], tenantId = shop.tenantId) =>
  withTenant(pool, { tenantId }, async (_db, c) => (await c.query<T>(sql, params)).rows);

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
    const retail = await one("SELECT id FROM erp.price_tiers WHERE code = 'RETAIL'");
    const customer = async (partyCode: string, credit: boolean) => {
      const id = (
        await c.query<{ id: string }>(
          `INSERT INTO erp.parties (tenant_id, code, name) VALUES ($1, $2, $2) RETURNING id`,
          [tenantId, partyCode],
        )
      ).rows[0]!.id;
      await c.query(
        `INSERT INTO erp.customer_accounts (tenant_id, party_id, price_tier_id, credit_allowed, credit_limit,
           offline_daily_cap, payment_terms_days)
         VALUES ($1, $2, $3, $4, $5, 0, 30)`,
        [tenantId, id, retail, credit, credit ? 500000 : null],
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
      retail,
      items: await seedCatalog(c, tenantId, ITEMS),
      customers: { credit: await customer('C0042', true), noCredit: await customer('C0043', false) },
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
const httpPut = (url: string, payload: unknown, cookie: string) =>
  app().inject({
    method: 'PUT',
    url,
    headers: { origin: ORIGIN, host: HOST },
    payload: payload as Record<string, unknown>,
    cookies: { erp_session: cookie },
  });

async function signIn(tenantCode: string, username: string): Promise<string> {
  const login = await httpPost('/api/auth/login', { tenantCode, username, password: PASSWORD });
  expect(login.statusCode, login.body).toBe(200);
  return login.cookies.find((x) => x.name === 'erp_session')!.value;
}

async function enroll(kind: 'counter' | 'cash_desk'): Promise<Device> {
  const cookie = cookies['fahad']!;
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
  clientVersion: '0.9.0',
});

/** `units` cans of oil at Rs 1,200 on the counter, paid as `payments` says (all in cash by default). */
function sale(
  units: number,
  payments?: { method: 'cash' | 'raast'; amount: number; reference?: string | null }[],
): SaleDocument {
  const bill: Bill = {
    version: 1,
    sellerId: shop.seller,
    tierId: shop.retail,
    lines: [
      {
        id: 'l1',
        itemId: shop.items['OIL001']!,
        qty: (units * 1000) as Qty,
        allowsFraction: false,
        list: money(120000),
        floor: null,
        unitPrice: money(120000),
        approval: null,
      },
    ],
    billDiscount: money(0),
    billApproval: null,
  };
  return buildSaleDocument({
    bill,
    tender: {
      payments: (payments ?? [{ method: 'cash', amount: units * 120000 }]).map((p) => ({
        method: p.method,
        amount: money(p.amount),
        reference: p.reference === undefined && p.method !== 'cash' ? 'RAAST1' : (p.reference ?? null),
      })),
      cashReceived: null,
    },
    methods: METHODS,
    sellerMaxDiscountBp: 0,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    reissueOf: null,
    context: { ...context(counter, 'S', Date.now() - 120_000), increment: money(100) },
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
    context: { ...context(desk, 'Z', Date.now() - 600_000), increment: money(100) },
  });
  session = { id: z.id, cashierId: shop.cashier, openingFloat: money(0), status: 'open' };
  return z;
}

/** The desk confirms a bill from its queue: the cash in, or a refund paid out. */
const settle = (bill: { id: string; number: string; cashDue: number }): CashHandoverDocument =>
  buildHandoverDocument({
    session,
    cashierId: shop.cashier,
    grants: CASHIER_GRANTS,
    branchId: shop.branchId,
    increment: money(100),
    target: {
      number: bill.number,
      cashDue: money(bill.cashDue),
      saleDocumentId: bill.id,
      cashReceived: null,
      handoverStatus: 'pending',
    },
    cashReceived: null,
    existing: [],
    method: 'queue',
    context: context(desk, 'H'),
  });

/** A counter that didn't know the bill was corrected voids it (offline). */
const voidOf = (bill: SaleDocument): SaleVoidDocument =>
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
    deviceId: counter.deviceId,
    branchId: shop.branchId,
    deskStatus: 'pending',
    approverId: shop.manager,
    approverGrants: MANAGER_GRANTS,
    reason: 'wrong_price',
    note: null,
    userId: shop.seller,
    context: context(counter, 'V'),
  });

async function push(
  device: Device,
  docs: (SaleDocument | ReturnDocument | SaleVoidDocument | CashHandoverDocument | CashSessionDocument)[],
): Promise<PushResponse> {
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

/** A cash bill sold and handed over at the desk. */
async function soldAndHandedOver(units: number, note?: string): Promise<SaleDocument> {
  const s = note === undefined ? sale(units) : { ...sale(units), note };
  expect((await push(counter, [s])).results[0]!.status).toBe('accepted');
  expect(
    (await push(desk, [settle({ id: s.id, number: s.number, cashDue: s.cashDue })])).results[0]!.status,
  ).toBe('accepted');
  return s;
}

/** A counter's return of one can from a bill (`lines` as the counter has them), refunded in cash. */
function returnOne(bill: { id: string; number: string; businessDate: string; lines: SaleDocumentLine[] }) {
  const l = bill.lines[0]!;
  const r = addReturn(emptyBill(shop.seller, shop.retail), {
    source: {
      kind: 'bill',
      id: bill.id,
      number: bill.number,
      businessDate: bill.businessDate,
      customerId: null,
    },
    lines: [
      {
        id: 'r0',
        itemId: l.itemId,
        qty: qty(1000),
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
  const refund = (r.returns?.lines ?? []).reduce((t, x) => t + x.refund, 0);
  return buildReturnDocument({
    bill: r,
    tender: { payments: [{ method: 'cash', amount: money(-refund), reference: null }], cashReceived: null },
    methods: METHODS,
    sellerMaxDiscountBp: 0,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    refundApproval: null,
    context: { ...context(counter, 'S'), increment: money(100) },
  });
}

/** The request for a corrected walk-in cash bill: these lines, paid in cash. */
const cashCorrection = (
  lines: { item: string; units: number; price?: number }[],
  extra: Partial<SaleCorrectionRequest> = {},
): SaleCorrectionRequest => {
  const rows = lines.map((l) => ({
    itemId: shop.items[l.item]!,
    qty: l.units * 1000,
    unitPrice: l.price ?? (l.item === 'OIL001' ? 120000 : 60000),
  }));
  const total = rows.reduce((t, l) => t + (l.qty / 1000) * l.unitPrice, 0);
  return {
    customerId: null,
    lines: rows,
    billDiscount: 0,
    labour: [],
    payments: [{ method: 'cash', amount: total, bankAccountId: null, reference: null }],
    answers: [],
    reason: 'wrong_item',
    note: null,
    ...extra,
  };
};

const correct = (id: string, body: SaleCorrectionRequest, who = 'fahad') =>
  httpPost(`/api/sales/bills/${id}/correct`, body, cookies[who]);

const row = async (id: string) =>
  (
    await q<{
      number: string;
      status: string;
      replaces_id: string | null;
      version: number;
      origin: string;
      device_id: string | null;
      cash_due: string;
      handover_status: string;
      total: string;
      correct_reason: string | null;
      corrected_by_user_id: string | null;
    }>(
      `SELECT number, status, replaces_id, version, origin, device_id, cash_due, handover_status, total,
         correct_reason, corrected_by_user_id FROM erp.sales_documents WHERE id = $1`,
      [id],
    )
  )[0]!;
const journalOf = (type: string, id: string) =>
  q<{ code: string; party_id: string | null; debit: number; credit: number }>(
    `SELECT a.code, l.party_id, l.debit::int AS debit, l.credit::int AS credit
     FROM erp.journal_entries e JOIN erp.journal_lines l ON l.entry_id = e.id JOIN erp.accounts a ON a.id = l.account_id
     WHERE e.source_type = $1 AND e.source_id = $2 ORDER BY l.line_no`,
    [type, id],
  );
const posted = async (type: string, id: string) =>
  (await q('SELECT 1 FROM erp.postings WHERE source_type = $1 AND source_id = $2', [type, id])).length === 1;
const balanceOf = async (code: string) =>
  Number(
    (
      await q<{ balance: string }>(
        `SELECT coalesce(sum(l.debit - l.credit), 0) AS balance
         FROM erp.journal_lines l JOIN erp.accounts a ON a.id = l.account_id WHERE a.code = $1`,
        [code],
      )
    )[0]!.balance,
  );
const shelf = async (item: string) =>
  Number(
    (
      await q<{ qty: string }>(
        'SELECT coalesce(sum(qty * 1000), 0)::bigint AS qty FROM erp.stock_balances WHERE item_id = $1',
        [shop.items[item]],
      )
    )[0]!.qty,
  );
const raastAccount = async () =>
  (
    await q<{ code: string }>(
      `SELECT a.code FROM erp.payment_methods m JOIN erp.bank_accounts b ON b.id = m.bank_account_id
       JOIN erp.accounts a ON a.id = b.gl_account_id WHERE m.code = 'raast'`,
    )
  )[0]!.code;

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 8 });
  shop = await makeShop('fixes');
  other = await makeShop('others');
  cookies['fahad'] = await signIn(shop.code, 'fahad');
  cookies['tariq'] = await signIn(shop.code, 'tariq');
  cookies['sara'] = await signIn(shop.code, 'sara');
  cookies['other'] = await signIn(other.code, 'fahad');
  counter = await enroll('counter');
  desk = await enroll('cash_desk');
  expect((await push(desk, [openSession()])).results[0]!.status).toBe('accepted');
});

afterAll(async () => {
  await pool?.end();
  await db?.drop();
});

describe('correcting a bill (W2-50, D-159, posting rules §4.6)', () => {
  it('a wrong item after the desk took the cash: a new version, the old one replaced, the difference given back', async () => {
    const transit = await balanceOf('1120');
    const oil = await shelf('OIL001');
    const filters = await shelf('FLT001');
    const s = await soldAndHandedOver(2);
    expect(await balanceOf('1120')).toBe(transit);

    const view = await httpGet(`/api/sales/bills/${s.id}/correction`, cookies['fahad']!);
    expect(view.statusCode, view.body).toBe(200);
    const v = view.json<SaleCorrectionView>();
    expect(v.problems).toEqual([]);
    expect(v.bill.nextNumber).toBe(`${s.number}-1`);
    expect(v.bill.lines.map((l) => [l.itemId, l.qty, l.unitPrice])).toEqual([
      [shop.items['OIL001'], 2000, 120000],
    ]);
    expect(v.bill.payments.map((p) => [p.method, p.amount])).toEqual([['cash', 240000]]);

    const res = await correct(
      s.id,
      cashCorrection([
        { item: 'OIL001', units: 1 },
        { item: 'FLT001', units: 1 },
      ]),
    );
    expect(res.statusCode, res.body).toBe(201);
    const made = res.json<{ id: string; number: string; cashDue: number }>();
    expect(made.number).toBe(`${s.number}-1`);
    expect(made.cashDue).toBe(-60000);

    expect((await row(s.id)).status).toBe('replaced');
    expect(await row(made.id)).toEqual({
      number: `${s.number}-1`,
      status: 'finalized',
      replaces_id: s.id,
      version: 1,
      origin: 'backoffice',
      // The counter that sold it: counters and the desk keep a device on every bill they pull.
      device_id: s.deviceId,
      cash_due: '-60000',
      handover_status: 'pending',
      total: '180000',
      correct_reason: 'wrong_item',
      corrected_by_user_id: shop.owner,
    });

    // Only the difference: Rs 600 less to cash in transit, Rs 600 less sales; one can back, one filter out.
    expect(await posted('sale_correction', made.id)).toBe(true);
    expect(await journalOf('sale_correction', made.id)).toEqual([
      { code: '1120', party_id: null, debit: 0, credit: 60000 },
      { code: '4100', party_id: null, debit: 60000, credit: 0 },
    ]);
    expect(await shelf('OIL001')).toBe(oil - 1000);
    expect(await shelf('FLT001')).toBe(filters - 1000);

    // The desk gives the Rs 600 back from its queue: cash in transit is back to 0 for the bill.
    const payout = settle({ id: made.id, number: made.number, cashDue: made.cashDue });
    expect(payout.kind).toBe('payout');
    expect((await push(desk, [payout])).results[0]!.status).toBe('accepted');
    expect((await row(made.id)).handover_status).toBe('paid_out');
    expect(await balanceOf('1120')).toBe(transit);

    const audit = await q<{ action: string; user_id: string }>(
      "SELECT action, user_id FROM erp.audit_log WHERE action = 'sale.corrected' AND entity_id = $1",
      [made.id],
    );
    expect(audit).toEqual([{ action: 'sale.corrected', user_id: shop.owner }]);
    expect((await checkRebuild(pool, shop.tenantId)).differences).toEqual([]);
  });

  it('the newest version can be corrected again (-2); a replaced one can’t', async () => {
    const s = await soldAndHandedOver(1);
    const first = await correct(
      s.id,
      cashCorrection([{ item: 'OIL001', units: 1, price: 110000 }], { reason: 'wrong_price' }),
    );
    expect(first.statusCode, first.body).toBe(201);
    const v1 = first.json<{ id: string; number: string; cashDue: number }>();
    expect(
      (await push(desk, [settle({ id: v1.id, number: v1.number, cashDue: v1.cashDue })])).results[0]!.status,
    ).toBe('accepted');

    const again = await correct(s.id, cashCorrection([{ item: 'OIL001', units: 1, price: 100000 }]));
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: 'cannot_correct', problems: ['not_current'] });

    const second = await correct(
      v1.id,
      cashCorrection([{ item: 'OIL001', units: 1, price: 100000 }], { reason: 'wrong_price' }),
    );
    expect(second.statusCode, second.body).toBe(201);
    const v2 = second.json<{ id: string; number: string; cashDue: number }>();
    expect(v2.number).toBe(`${s.number}-2`);
    expect(v2.cashDue).toBe(-10000);
    expect((await row(v2.id)).version).toBe(2);
    expect((await row(v1.id)).status).toBe('replaced');
    expect(await journalOf('sale_correction', v2.id)).toEqual([
      { code: '1120', party_id: null, debit: 0, credit: 10000 },
      { code: '4100', party_id: null, debit: 10000, credit: 0 },
    ]);
  });

  it('is refused while the bill’s cash waits for the desk: the counter voids it', async () => {
    const s = sale(1);
    expect((await push(counter, [s])).results[0]!.status).toBe('accepted');
    const view = await httpGet(`/api/sales/bills/${s.id}/correction`, cookies['fahad']!);
    expect(view.json<SaleCorrectionView>().problems).toEqual(['cash_waiting']);
    const res = await correct(s.id, cashCorrection([{ item: 'FLT001', units: 2 }]));
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'cannot_correct', problems: ['cash_waiting'] });
    expect((await row(s.id)).status).toBe('finalized');
  });

  it('two saves at once: one wins, the other is refused', async () => {
    const s = await soldAndHandedOver(1);
    const body = cashCorrection([{ item: 'FLT001', units: 2 }]);
    const both = await Promise.all([correct(s.id, body), correct(s.id, body, 'tariq')]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect((await q('SELECT 1 FROM erp.sales_documents WHERE replaces_id = $1', [s.id])).length).toBe(1);
  });

  it('needs the permission: a manager may, a salesman may not; another shop doesn’t see the bill', async () => {
    const s = await soldAndHandedOver(1);
    expect((await correct(s.id, cashCorrection([{ item: 'FLT001', units: 2 }]), 'sara')).statusCode).toBe(
      403,
    );
    expect((await httpGet(`/api/sales/bills/${s.id}/correction`, cookies['other']!)).statusCode).toBe(404);
    expect((await correct(s.id, cashCorrection([{ item: 'FLT001', units: 2 }]), 'other')).statusCode).toBe(
      404,
    );
    const res = await correct(s.id, cashCorrection([{ item: 'FLT001', units: 2 }]), 'tariq');
    expect(res.statusCode, res.body).toBe(201);
    expect((await row(res.json<{ id: string }>().id)).corrected_by_user_id).toBe(shop.manager);
  });

  it('refuses a version with nothing changed, or payments that don’t add up', async () => {
    const s = await soldAndHandedOver(1);
    const same = await correct(s.id, cashCorrection([{ item: 'OIL001', units: 1 }]));
    expect(same.statusCode).toBe(400);
    expect(same.json()).toEqual({ error: 'unchanged' });
    const short = cashCorrection([{ item: 'OIL001', units: 2 }]);
    const res = await correct(s.id, {
      ...short,
      payments: [{ method: 'cash', amount: 120000, bankAccountId: null, reference: null }],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'payments_mismatch' });
    const other = await correct(s.id, { ...short, reason: 'other', note: null });
    expect(other.statusCode).toBe(400);
    expect(other.json()).toEqual({ error: 'note_required' });
  });

  it('half by Raast, then all in cash: the bank is asked about; No moves it to cash for the desk to collect', async () => {
    const s = sale(2, [
      { method: 'cash', amount: 120000 },
      { method: 'raast', amount: 120000 },
    ]);
    expect((await push(counter, [s])).results[0]!.status).toBe('accepted');
    expect(
      (await push(desk, [settle({ id: s.id, number: s.number, cashDue: s.cashDue })])).results[0]!.status,
    ).toBe('accepted');
    const allCash = cashCorrection([{ item: 'OIL001', units: 2 }], { reason: 'wrong_payment' });

    const view = (
      await httpGet(`/api/sales/bills/${s.id}/correction`, cookies['fahad']!)
    ).json<SaleCorrectionView>();
    expect(view.bill.payments.map((p) => [p.method, p.amount])).toEqual([
      ['cash', 120000],
      ['raast', 120000],
    ]);

    const unanswered = await correct(s.id, allCash);
    expect(unanswered.statusCode).toBe(400);
    expect(unanswered.json()).toEqual({ error: 'answer_missing' });

    const res = await correct(s.id, {
      ...allCash,
      answers: [{ method: 'raast', bankAccountId: null, received: false, giveBack: null }],
    });
    expect(res.statusCode, res.body).toBe(201);
    const made = res.json<{ id: string; number: string; cashDue: number }>();
    expect(made.cashDue).toBe(120000);
    expect(await journalOf('sale_correction', made.id)).toEqual([
      { code: '1120', party_id: null, debit: 120000, credit: 0 },
      { code: await raastAccount(), party_id: null, debit: 0, credit: 120000 },
    ]);
    const answers = await q<{
      method: string;
      amount: string;
      received: boolean;
      answered_by_user_id: string;
    }>(
      `SELECT m.code AS method, a.amount, a.received, a.answered_by_user_id FROM erp.sales_correction_payments a
       JOIN erp.payment_methods m ON m.id = a.method_id WHERE a.document_id = $1`,
      [made.id],
    );
    expect(answers).toEqual([
      { method: 'raast', amount: '120000', received: false, answered_by_user_id: shop.owner },
    ]);
    expect((await push(desk, [settle(made)])).results[0]!.status).toBe('accepted');
    expect((await checkRebuild(pool, shop.tenantId)).differences).toEqual([]);
  });

  it('only the owner records a give-back by transfer', async () => {
    const s = sale(2, [
      { method: 'cash', amount: 120000 },
      { method: 'raast', amount: 120000 },
    ]);
    expect((await push(counter, [s])).results[0]!.status).toBe('accepted');
    expect(
      (await push(desk, [settle({ id: s.id, number: s.number, cashDue: s.cashDue })])).results[0]!.status,
    ).toBe('accepted');
    const body = cashCorrection([{ item: 'OIL001', units: 2 }], {
      reason: 'wrong_payment',
      answers: [
        {
          method: 'raast',
          bankAccountId: null,
          received: true,
          giveBack: { via: 'transfer', reference: 'FT-1' },
        },
      ],
    });
    const manager = await correct(s.id, body, 'tariq');
    expect(manager.statusCode).toBe(403);
    expect(manager.json()).toEqual({ error: 'needs_permission', permission: 'sales.bill.correct_transfer' });
    const owner = await correct(s.id, body);
    expect(owner.statusCode, owner.body).toBe(201);
    const made = owner.json<{ id: string; cashDue: number }>();
    expect(made.cashDue).toBe(120000);
    // Cr the bank by the refund, kept with its reference.
    expect(await journalOf('sale_correction', made.id)).toEqual([
      { code: '1120', party_id: null, debit: 120000, credit: 0 },
      { code: await raastAccount(), party_id: null, debit: 0, credit: 120000 },
    ]);
    const refund = await q<{ amount: string; reference: string }>(
      `SELECT p.amount, p.reference FROM erp.sales_payments p WHERE p.document_id = $1 AND p.amount < 0`,
      [made.id],
    );
    expect(refund).toEqual([{ amount: '-120000', reference: 'FT-1' }]);
  });

  it('corrected again after a transfer was given back in cash: that is settled, so nothing is asked or posted', async () => {
    const s = sale(1, [{ method: 'raast', amount: 120000 }]);
    expect((await push(counter, [s])).results[0]!.status).toBe('accepted');
    const byJazzCash = (extra: Partial<SaleCorrectionRequest>) =>
      cashCorrection([{ item: 'OIL001', units: 1 }], {
        reason: 'wrong_payment',
        payments: [{ method: 'jazzcash', amount: 120000, bankAccountId: null, reference: 'JZ-1' }],
        ...extra,
      });
    const made = async (id: string, body: SaleCorrectionRequest) => {
      const res = await correct(id, body);
      expect(res.statusCode, res.body).toBe(201);
      const v = res.json<{ id: string; number: string; cashDue: number }>();
      if (v.cashDue !== 0) expect((await push(desk, [settle(v)])).results[0]!.status).toBe('accepted');
      return v;
    };
    const paymentsOf = async (id: string) =>
      (await httpGet(`/api/sales/bills/${id}/correction`, cookies['fahad']!))
        .json<SaleCorrectionView>()
        .bill.payments.map((p) => [p.method, p.amount]);
    const settled = [
      ['jazzcash', 120000],
      ['raast', 120000],
      ['cash', -120000],
    ];

    const v1 = await made(
      s.id,
      byJazzCash({
        answers: [{ method: 'raast', bankAccountId: null, received: true, giveBack: { via: 'cash' } }],
      }),
    );
    expect(v1.cashDue).toBe(-120000);
    expect(await paymentsOf(v1.id)).toEqual(settled);

    // The same payment again changes nothing; only the bill's note changed, and the money stays as it was.
    expect((await correct(v1.id, byJazzCash({}))).json()).toEqual({ error: 'unchanged' });
    const v2 = await made(v1.id, byJazzCash({ billNote: 'Call before coming' }));
    expect(v2.cashDue).toBe(0);
    expect(await journalOf('sale_correction', v2.id)).toEqual([]);
    expect(await paymentsOf(v2.id)).toEqual(settled);

    // It was the transfer after all, and JazzCash never came: the cash given back is collected again.
    const jazzCash = (
      await q<{ code: string }>(
        `SELECT a.code FROM erp.payment_methods m JOIN erp.bank_accounts b ON b.id = m.bank_account_id
         JOIN erp.accounts a ON a.id = b.gl_account_id WHERE m.code = 'jazzcash'`,
      )
    )[0]!.code;
    const v3 = await made(
      v2.id,
      byJazzCash({
        payments: [{ method: 'raast', amount: 120000, bankAccountId: null, reference: 'RAAST-1' }],
        answers: [{ method: 'jazzcash', bankAccountId: null, received: false, giveBack: null }],
      }),
    );
    expect(v3.cashDue).toBe(120000);
    expect(await paymentsOf(v3.id)).toEqual([['raast', 120000]]);
    expect(
      (await journalOf('sale_correction', v3.id)).map((l) => [l.code, l.debit, l.credit]).sort(),
    ).toEqual(
      [
        ['1120', 120000, 0],
        [jazzCash, 0, 120000],
      ].sort(),
    );
    expect((await checkRebuild(pool, shop.tenantId)).differences).toEqual([]);
  });

  it('a walk-in bill moved to a customer on account: the cash given back, his account charged', async () => {
    const s = await soldAndHandedOver(1);
    const onAccount = (customerId: string) =>
      cashCorrection([{ item: 'OIL001', units: 1 }], {
        customerId,
        reason: 'wrong_customer',
        payments: [{ method: 'on_account', amount: 120000, bankAccountId: null, reference: null }],
      });
    const refused = await correct(s.id, onAccount(shop.customers.noCredit));
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toEqual({ error: 'credit_not_allowed' });

    const res = await correct(s.id, onAccount(shop.customers.credit));
    expect(res.statusCode, res.body).toBe(201);
    const made = res.json<{ id: string; cashDue: number }>();
    expect(made.cashDue).toBe(-120000);
    expect(await journalOf('sale_correction', made.id)).toEqual([
      { code: '1120', party_id: null, debit: 0, credit: 120000 },
      { code: '1200', party_id: shop.customers.credit, debit: 120000, credit: 0 },
    ]);
    const balance = await q<{ balance: string }>(
      "SELECT balance FROM erp.party_balances WHERE party_id = $1 AND role = 'customer'",
      [shop.customers.credit],
    );
    expect(balance).toEqual([{ balance: '120000' }]);
  });

  it('a counter’s late void of the replaced bill is kept, not posted, and flagged', async () => {
    const s = await soldAndHandedOver(1);
    const res = await correct(s.id, cashCorrection([{ item: 'FLT001', units: 2 }]));
    expect(res.statusCode, res.body).toBe(201);
    const v = voidOf(s);
    const pushed = await push(counter, [v]);
    expect(pushed.results[0]!.status).toBe('accepted');
    // Recorded only: a counter from before would refuse an unknown kind in its push result (RECORDED_ONLY_KINDS).
    expect(pushed.results[0]!.exceptions).not.toContain('void_of_corrected_bill');
    const flagged = await q<{ kind: string }>(
      "SELECT kind FROM erp.exceptions WHERE document_type = 'sales_void' AND document_id = $1",
      [v.id],
    );
    // The desk had taken the bill's cash too, so the void is also flagged as cash received for a voided bill.
    expect(flagged.map((f) => f.kind).sort()).toEqual(['cash_received_for_void', 'void_of_corrected_bill']);
    expect(await posted('sales_void', v.id)).toBe(false);
    expect((await row(s.id)).status).toBe('replaced');
    expect((await checkRebuild(pool, shop.tenantId)).differences).toEqual([]);
  });

  it('a return of the corrected version takes its stock back at what the versions took out; one of the old lines is flagged', async () => {
    const s = await soldAndHandedOver(2);
    const res = await correct(s.id, cashCorrection([{ item: 'OIL001', units: 3 }], { reason: 'wrong_item' }));
    expect(res.statusCode, res.body).toBe(201);
    const made = res.json<{ id: string; number: string; cashDue: number }>();
    expect((await push(desk, [settle(made)])).results[0]!.status).toBe('accepted');

    // A return of the new version (the number with -1), as a counter that has it would make it.
    const oil = await shelf('OIL001');
    const ofNew = returnOne({
      id: made.id,
      number: made.number,
      businessDate: s.businessDate,
      lines: [{ ...s.lines[0]!, qty: qty(3000), lineTotal: money(360000) }],
    });
    const pushed = await push(counter, [ofNew]);
    expect(pushed.results[0]!.status).toBe('accepted');
    expect(await posted('sale', ofNew.id)).toBe(true);
    expect(await shelf('OIL001')).toBe(oil + 1000);
    const back = await q<{ value: string }>(
      `SELECT m.value_delta AS value FROM erp.stock_movements m WHERE m.source_type = 'sale' AND m.source_id = $1`,
      [ofNew.id],
    );
    // Seeded oil has no cost, so it comes back at 0, as it went out.
    expect(back).toEqual([{ value: '0' }]);

    // A counter that didn't know returns a line of the old version: accepted, posted, flagged.
    const ofOld = returnOne(s);
    expect((await push(counter, [ofOld])).results[0]!.status).toBe('accepted');
    const flagged = await q<{ kind: string }>(
      "SELECT kind FROM erp.exceptions WHERE document_type = 'sales_document' AND document_id = $1",
      [ofOld.id],
    );
    expect(flagged.map((f) => f.kind)).toContain('return_of_corrected_bill');
    expect((await checkRebuild(pool, shop.tenantId)).differences).toEqual([]);
  });

  it('Sales settings keep the correction window, 90 days unless changed', async () => {
    const get = async () =>
      (await httpGet('/api/settings/sales', cookies['fahad']!)).json<Record<string, number>>();
    expect((await get())['correctionWindowDays']).toBe(90);
    const put = await httpPut(
      '/api/settings/sales',
      { labourApprovalLimit: 1000000, correctionWindowDays: 120 },
      cookies['fahad']!,
    );
    expect(put.statusCode, put.body).toBe(200);
    expect(await get()).toEqual({ labourApprovalLimit: 1000000, correctionWindowDays: 120 });
    // A back office from before keeps working: the window stays as it is.
    expect(
      (await httpPut('/api/settings/sales', { labourApprovalLimit: 1000000 }, cookies['fahad']!)).statusCode,
    ).toBe(200);
    expect((await get())['correctionWindowDays']).toBe(120);
  });
});

// W2-53 (D-163): the page's line about the sale, and the bill discount changed on the page.
// W2-75 (D-184): the bill's own note, printed on it, apart from the correction's Details (`note` in the request).
describe('a payment without a reference (W2-78, D-187)', () => {
  const referencesOf = (id: string) =>
    q<{ method: string; amount: number; reference: string | null }>(
      `SELECT m.code AS method, p.amount::int, p.reference FROM erp.sales_payments p
       JOIN erp.payment_methods m ON m.id = p.method_id WHERE p.document_id = $1 ORDER BY p.line_no`,
      [id],
    );
  /** A bill of two cans, half in cash and half by Raast, its cash taken at the desk. */
  const halfByRaast = async (reference: string | null) => {
    const s = sale(2, [
      { method: 'cash', amount: 120000 },
      { method: 'raast', amount: 120000, reference },
    ]);
    expect((await push(counter, [s])).results[0]).toMatchObject({ status: 'accepted', exceptions: [] });
    expect((await push(desk, [settle(s)])).results[0]).toMatchObject({ status: 'accepted', exceptions: [] });
    return s;
  };

  it('the bill is accepted with nothing flagged, and corrected to Raast alone: the same entries as with one', async () => {
    const entries = [];
    for (const reference of ['RAAST-5', null]) {
      const s = await halfByRaast(reference);
      expect((await referencesOf(s.id))[1]).toEqual({ method: 'raast', amount: 120000, reference });
      const res = await correct(
        s.id,
        cashCorrection([{ item: 'OIL001', units: 2 }], {
          reason: 'wrong_payment',
          payments: [{ method: 'raast', amount: 240000, bankAccountId: null, reference }],
        }),
      );
      expect(res.statusCode, res.body).toBe(201);
      const made = res.json<{ id: string; number: string; cashDue: number }>();
      expect(made.cashDue).toBe(-120000);
      expect(await referencesOf(made.id)).toEqual([{ method: 'raast', amount: 240000, reference }]);
      entries.push([await journalOf('sale', s.id), await journalOf('sale_correction', made.id)]);
      expect((await push(desk, [settle(made)])).results[0]!.status).toBe('accepted');
    }
    expect(entries[0]![1]).toHaveLength(2);
    expect(entries[1]).toEqual(entries[0]);
    expect((await checkRebuild(pool, shop.tenantId)).differences).toEqual([]);
  });

  it('a give-back by transfer is stored without one; it still takes the owner', async () => {
    const entries = [];
    for (const reference of ['FT-7', '  ']) {
      const s = await halfByRaast(null);
      const body = cashCorrection([{ item: 'OIL001', units: 2 }], {
        reason: 'wrong_payment',
        answers: [
          { method: 'raast', bankAccountId: null, received: true, giveBack: { via: 'transfer', reference } },
        ],
      });
      const manager = await correct(s.id, body, 'tariq');
      expect(manager.json()).toEqual({
        error: 'needs_permission',
        permission: 'sales.bill.correct_transfer',
      });
      const owner = await correct(s.id, body);
      expect(owner.statusCode, owner.body).toBe(201);
      const made = owner.json<{ id: string; number: string; cashDue: number }>();
      const stored = reference.trim() === '' ? null : reference;
      expect(await referencesOf(made.id)).toEqual([
        { method: 'cash', amount: 240000, reference: null },
        { method: 'raast', amount: 120000, reference: null },
        { method: 'raast', amount: -120000, reference: stored },
      ]);
      expect(
        await q(
          'SELECT amount::int, received, give_back, reference FROM erp.sales_correction_payments WHERE document_id = $1',
          [made.id],
        ),
      ).toEqual([{ amount: 120000, received: true, give_back: 'transfer', reference: stored }]);
      entries.push(await journalOf('sale_correction', made.id));
      expect((await push(desk, [settle(made)])).results[0]!.status).toBe('accepted');
    }
    expect(entries[0]).toHaveLength(2);
    expect(entries[1]).toEqual(entries[0]);
    expect((await checkRebuild(pool, shop.tenantId)).differences).toEqual([]);
  });
});

describe('the note on the bill (W2-75, D-184)', () => {
  const noteOf = async (id: string) =>
    (await q<{ note: string | null }>('SELECT note FROM erp.sales_documents WHERE id = $1', [id]))[0]!.note;
  const made = async (id: string, body: SaleCorrectionRequest) => {
    const res = await correct(id, body);
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string; number: string; cashDue: number }>();
  };
  const page = async (number: string) =>
    (await httpGet(`/api/sales/bills/${number}`, cookies['fahad']!)).json<BillView>();
  const oil = (units: number, extra: Partial<SaleCorrectionRequest> = {}) =>
    cashCorrection([{ item: 'OIL001', units }], extra);

  it('is on Bill details and on the correction page; a bill without one says none', async () => {
    const s = await soldAndHandedOver(1, 'Call before coming');
    expect((await page(s.number)).bill.note).toBe('Call before coming');
    const view = await httpGet(`/api/sales/bills/${s.id}/correction`, cookies['fahad']!);
    expect(view.json<SaleCorrectionView>().bill.note).toBe('Call before coming');
    const plain = await soldAndHandedOver(1);
    expect((await page(plain.number)).bill.note).toBeNull();
    const none = await httpGet(`/api/sales/bills/${plain.id}/correction`, cookies['fahad']!);
    expect(none.json<SaleCorrectionView>().bill.note).toBeNull();
  });

  it('left out of a correction it stays, as a page from before the update sends it', async () => {
    const s = await soldAndHandedOver(1, 'Call before coming');
    const v = await made(s.id, oil(2));
    expect(await noteOf(v.id)).toBe('Call before coming');
  });

  it('changed, added or taken away on a correction, tidied; the old version keeps its own', async () => {
    const s = await soldAndHandedOver(1, 'Call before coming');
    const v1 = await made(
      s.id,
      oil(1, { billNote: '  Gate   2, not the shop ', reason: 'other', note: 'Wrong gate' }),
    );
    expect(await noteOf(v1.id)).toBe('Gate 2, not the shop');
    expect(await noteOf(s.id)).toBe('Call before coming');
    const v2 = await made(v1.id, oil(1, { billNote: null, reason: 'other', note: 'Collected after all' }));
    expect(await noteOf(v2.id)).toBeNull();
    const v3 = await made(v2.id, oil(1, { billNote: 'Gate 3', reason: 'other', note: 'Back to delivery' }));
    expect(await noteOf(v3.id)).toBe('Gate 3');
    // The two texts never mix: the correction's Details stay the correction's.
    const shown = await page(v3.number);
    expect(shown.bill.note).toBe('Gate 3');
    expect(shown.correction).toMatchObject({ reason: 'other', note: 'Back to delivery' });
  });

  it('only the note changed: a new version with nothing posted and nothing for the desk', async () => {
    const s = await soldAndHandedOver(1);
    const [transit, shelfBefore] = [await balanceOf('1120'), await shelf('OIL001')];
    const v = await made(s.id, oil(1, { billNote: 'Gate 2', reason: 'other', note: 'It was missing' }));
    expect(v.cashDue).toBe(0);
    expect((await row(v.id)).handover_status).toBe('not_applicable');
    expect(await balanceOf('1120')).toBe(transit);
    expect(await shelf('OIL001')).toBe(shelfBefore);
    const lines = await q<{ debit: number; credit: number }>(
      `SELECT l.debit::int AS debit, l.credit::int AS credit FROM erp.journal_entries e
       JOIN erp.journal_lines l ON l.entry_id = e.id WHERE e.source_id = $1`,
      [v.id],
    );
    expect(lines).toEqual([]);
    expect((await checkRebuild(pool, shop.tenantId)).differences).toEqual([]);
  });

  it('the same note is no change, and one that is too long is refused', async () => {
    const s = await soldAndHandedOver(1, 'Call before coming');
    const same = await correct(s.id, oil(1, { billNote: ' Call before coming ' }));
    expect([same.statusCode, same.json()]).toEqual([400, { error: 'unchanged' }]);
    expect((await correct(s.id, oil(1, { billNote: 'x'.repeat(201) }))).statusCode).toBe(400);
  });
});

describe('the correction page’s facts and the bill discount (W2-53, D-163)', () => {
  const cash = (amount: number) => [
    { method: 'cash' as const, amount, bankAccountId: null, reference: null },
  ];

  it('the view says when, at which counter, at what price list and by whom the bill was first sold', async () => {
    const s = await soldAndHandedOver(1);
    const v = (
      await httpGet(`/api/sales/bills/${s.id}/correction`, cookies['fahad']!)
    ).json<SaleCorrectionView>();
    const sold = (
      await q<{ at: Date }>('SELECT created_at_device AS at FROM erp.sales_documents WHERE id = $1', [s.id])
    )[0]!.at;
    const tier = (
      await q<{ name: string }>('SELECT name FROM erp.price_tiers WHERE id = $1', [shop.retail])
    )[0]!;
    expect(v.bill.soldAt).toBe(new Date(sold).toISOString());
    expect(v.bill.counter).toBe(counter.code);
    expect(v.bill.tierName).toBe(tier.name);
    expect(v.bill.salesman).toBe('sara');

    // A corrected version still says when the bill was first sold.
    const made = await correct(s.id, cashCorrection([{ item: 'OIL001', units: 2 }]));
    expect(made.statusCode, made.body).toBe(201);
    const v1 = (
      await httpGet(`/api/sales/bills/${made.json<{ id: string }>().id}/correction`, cookies['fahad']!)
    ).json<SaleCorrectionView>();
    expect(v1.bill.soldAt).toBe(v.bill.soldAt);
    expect(v1.bill.counter).toBe(counter.code);
  });

  it('a bill discount given on the page is taken: the books move only the discount', async () => {
    const s = await soldAndHandedOver(2);
    const res = await correct(
      s.id,
      cashCorrection([{ item: 'OIL001', units: 2 }], { billDiscount: 10000, payments: cash(230000) }),
    );
    expect(res.statusCode, res.body).toBe(201);
    const made = res.json<{ id: string; cashDue: number }>();
    expect(made.cashDue).toBe(-10000);
    const journal = await journalOf('sale_correction', made.id);
    expect(journal).toHaveLength(2);
    expect(journal).toEqual(
      expect.arrayContaining([
        { code: '1120', party_id: null, debit: 0, credit: 10000 },
        { code: '4120', party_id: null, debit: 10000, credit: 0 },
      ]),
    );
    expect((await checkRebuild(pool, shop.tenantId)).differences).toEqual([]);
  });

  it('refuses a bill discount above the lines', async () => {
    const s = await soldAndHandedOver(2);
    const res = await correct(
      s.id,
      cashCorrection([{ item: 'OIL001', units: 2 }], { billDiscount: 250000, payments: cash(100) }),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'discount_too_large' });
  });

  it('a bill discount that takes a line below its floor needs the floor permission; the old discount isn’t judged again', async () => {
    // One can at Rs 1,200 with its floor at Rs 1,000: Rs 300 off takes it to Rs 900.
    const s = await soldAndHandedOver(1);
    const below = cashCorrection([{ item: 'OIL001', units: 1 }], {
      billDiscount: 30000,
      payments: cash(90000),
    });
    await q(
      "UPDATE erp.roles SET permissions = array_remove(permissions, 'pos.price.below_floor') WHERE template_key = 'manager'",
    );
    try {
      const refused = await correct(s.id, below, 'tariq');
      expect(refused.statusCode).toBe(403);
      expect(refused.json()).toEqual({ error: 'needs_permission', permission: 'pos.price.below_floor' });
    } finally {
      await q(
        "UPDATE erp.roles SET permissions = array_append(permissions, 'pos.price.below_floor') WHERE template_key = 'manager'",
      );
    }
    const res = await correct(s.id, below);
    expect(res.statusCode, res.body).toBe(201);

    // Corrected again, the same line and discount, now to a customer: the discount as it was isn't judged again.
    const made = res.json<{ id: string; number: string; cashDue: number }>();
    expect(
      (await push(desk, [settle({ id: made.id, number: made.number, cashDue: made.cashDue })])).results[0]!
        .status,
    ).toBe('accepted');
    await q(
      "UPDATE erp.roles SET permissions = array_remove(permissions, 'pos.price.below_floor') WHERE template_key = 'manager'",
    );
    try {
      const again = await correct(
        made.id,
        cashCorrection([{ item: 'OIL001', units: 1 }], {
          customerId: shop.customers.noCredit,
          billDiscount: 30000,
          payments: cash(90000),
          reason: 'wrong_customer',
        }),
        'tariq',
      );
      expect(again.statusCode, again.body).toBe(201);
    } finally {
      await q(
        "UPDATE erp.roles SET permissions = array_append(permissions, 'pos.price.below_floor') WHERE template_key = 'manager'",
      );
    }
  });
});

// W2-69 (D-177): hiding a method is for new payments only.
describe('a payment method hidden in the back office (W2-69)', () => {
  const hidden = async (codes: string[], work: () => Promise<void>) => {
    await q('UPDATE erp.payment_methods SET is_active = false WHERE code = ANY($1)', [codes]);
    try {
      await work();
    } finally {
      await q('UPDATE erp.payment_methods SET is_active = true WHERE code = ANY($1)', [codes]);
    }
  };
  const choices = async (id: string) =>
    (await httpGet(`/api/sales/bills/${id}/correction`, cookies['fahad']!))
      .json<SaleCorrectionView>()
      .lookups.methods.map((m) => m.code);

  const kinds = async (id: string) =>
    (
      await q<{ kind: string }>('SELECT kind FROM erp.exceptions WHERE document_id = $1 ORDER BY kind', [id])
    ).map((x) => x.kind);

  it('a counter’s late bill paid by it is accepted and posted, with no exception of its own', async () => {
    const s = sale(1, [{ method: 'raast', amount: 120000 }]);
    await hidden(['raast'], async () => {
      expect((await push(counter, [s])).results[0]!.status).toBe('accepted');
    });
    // Only what this shop's stock brings (no cost, below zero): nothing about how it was paid.
    const stock = ['negative_stock', 'no_cost'];
    expect((await kinds(s.id)).filter((k) => !stock.includes(k))).toEqual([]);
    expect((await journalOf('sale', s.id)).map((l) => l.code)).toContain(await raastAccount());
  });

  it('Correct a bill offers it only on a bill paid by it', async () => {
    const byRaast = sale(1, [{ method: 'raast', amount: 120000 }]);
    const byCash = sale(1);
    expect((await push(counter, [byRaast, byCash])).results.map((r) => r.status)).toEqual([
      'accepted',
      'accepted',
    ]);
    await hidden(['raast', 'card'], async () => {
      const paid = await choices(byRaast.id);
      expect(paid).toContain('raast');
      expect(paid).not.toContain('card');
      expect(await choices(byCash.id)).not.toContain('raast');
    });
  });

  it('the Bills list still filters by it once a bill was paid by it, and not by one never used', async () => {
    await hidden(['raast', 'card'], async () => {
      const res = await httpGet('/api/sales/bills?method=raast', cookies['fahad']!);
      expect(res.statusCode, res.body).toBe(200);
      const list = res.json<{ methods: { code: string }[]; rows: unknown[] }>();
      expect(list.rows.length).toBeGreaterThan(0);
      const codes = list.methods.map((m) => m.code);
      expect(codes).toContain('raast');
      expect(codes).not.toContain('card');
    });
  });
});

// W2-79 (D-188): a correction says a line's rate beside what is paid; the server keeps it where it says more than the
// list price does, as the counter does.
describe('a rate and a discount apart on a correction (W2-79, D-188)', () => {
  const made = async (id: string, body: SaleCorrectionRequest) => {
    const res = await correct(id, body);
    expect(res.statusCode, res.body).toBe(201);
    const v = res.json<{ id: string; number: string; cashDue: number }>();
    if (v.cashDue !== 0)
      expect(
        (await push(desk, [settle({ id: v.id, number: v.number, cashDue: v.cashDue })])).results[0]!.status,
      ).toBe('accepted');
    return v;
  };
  /** One can of oil, listed at Rs 1,200, at Rs 1,100. */
  const oil = (rate?: number, extra: Partial<SaleCorrectionRequest> = {}) => {
    const body = cashCorrection([{ item: 'OIL001', units: 1, price: 110000 }], {
      reason: 'wrong_price',
      ...extra,
    });
    return rate === undefined ? body : { ...body, lines: body.lines.map((l) => ({ ...l, rate })) };
  };
  const stored = async (id: string) =>
    (
      await q<{ rate: number | null; unit_price: number }>(
        'SELECT rate::int AS rate, unit_price::int AS unit_price FROM erp.sales_lines WHERE document_id = $1',
        [id],
      )
    )[0]!;
  const opened = async (id: string) =>
    (await httpGet(`/api/sales/bills/${id}/correction`, cookies['fahad']!)).json<SaleCorrectionView>().bill
      .lines[0]!;

  it('a lower rate is stored and shown as one; a discount off the list price needs no more than before', async () => {
    const lower = await made((await soldAndHandedOver(1)).id, oil(110000));
    expect(await stored(lower.id)).toEqual({ rate: 110000, unit_price: 110000 });
    expect(await opened(lower.id)).toMatchObject({ rate: 110000, unitPrice: 110000, listPrice: 120000 });
    const page = await httpGet(`/api/sales/bills/${lower.number}`, cookies['fahad']!);
    expect(page.json<BillView>().lines[0]).toMatchObject({ rate: 110000, unitPrice: 110000 });

    const discount = await made((await soldAndHandedOver(1)).id, oil(120000));
    expect(await stored(discount.id)).toEqual({ rate: null, unit_price: 110000 });
    // The books took the same Rs 100 off both.
    expect(await journalOf('sale_correction', lower.id)).toEqual(
      await journalOf('sale_correction', discount.id),
    );
  });

  it('only how the line reads: a new version with nothing posted and nothing for the desk', async () => {
    const first = await made((await soldAndHandedOver(1)).id, oil(120000));
    const same = await correct(first.id, oil(120000));
    expect([same.statusCode, same.json()]).toEqual([400, { error: 'unchanged' }]);
    const second = await made(first.id, oil(110000));
    expect(second.cashDue).toBe(0);
    expect(await journalOf('sale_correction', second.id)).toEqual([]);
    expect(await stored(second.id)).toEqual({ rate: 110000, unit_price: 110000 });
    expect((await checkRebuild(pool, shop.tenantId)).differences).toEqual([]);
  });

  it('left out, as a page from before the update sends it, a line keeps the rate it had', async () => {
    const first = await made((await soldAndHandedOver(1)).id, oil(110000));
    const same = await correct(first.id, oil());
    expect([same.statusCode, same.json()]).toEqual([400, { error: 'unchanged' }]);
    const noted = await made(
      first.id,
      oil(undefined, { billNote: 'Gate 2', reason: 'other', note: 'Missing' }),
    );
    expect(await stored(noted.id)).toEqual({ rate: 110000, unit_price: 110000 });
  });

  it('refuses a rate below what is paid', async () => {
    expect((await correct((await soldAndHandedOver(1)).id, oil(100000))).statusCode).toBe(400);
  });
});
