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
  type BillListView,
  type BillView,
  type CorrectionCustomer,
  type CorrectionItem,
  type SaleCorrectionView,
  type FitterRow,
  type SaleCorrectionRequest,
  type SalesProfitView,
  type SalesRegisterView,
  type VoidsReturnsView,
} from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import {
  buildHandoverDocument,
  buildSaleDocument,
  buildSessionDocument,
  money,
  ROLE_TEMPLATES,
  type Bill,
  type CashHandoverDocument,
  type CashSessionDocument,
  type DeskSession,
  type PaymentMethodInfo,
  type Qty,
  type RoleGrant,
  type SaleDocument,
} from '@erp/domain';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// A corrected bill in the reports and on its pages (W2-50 part B, D-159): the old version stays on its own day, the
// correction counts on its own day as the difference, so every sales figure agrees with Sales in the books for any
// dates. The bills list shows the current version (a replaced one by its number), the register lists both, Bill
// details links the two and shows both handovers, and Voids and returns lists the correction.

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
const METHODS: PaymentMethodInfo[] = [
  { code: 'cash', isCash: true, requiresReference: false },
  { code: 'raast', isCash: false, requiresReference: true },
];
const ITEMS = [
  { code: 'OIL001', name: 'ENGINE OIL 4L', category: 'OIL', floor: 100000, prices: { RETAIL: 120000 } },
  { code: 'FLT001', name: 'OIL FILTER', category: 'FILTER', floor: 40000, prices: { RETAIL: 60000 } },
];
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
  payments?: { method: 'cash' | 'raast'; amount: number }[],
  daysAgo = 0,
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
        reference: p.method === 'cash' ? null : 'RAAST1',
      })),
      cashReceived: null,
    },
    methods: METHODS,
    sellerMaxDiscountBp: 0,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    reissueOf: null,
    context: {
      ...context(counter, 'S', Date.now() - 120_000 - daysAgo * 86_400_000),
      increment: money(100),
    },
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

async function push(
  device: Device,
  docs: (SaleDocument | CashHandoverDocument | CashSessionDocument)[],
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
async function soldAndHandedOver(units: number): Promise<SaleDocument> {
  const s = sale(units);
  expect((await push(counter, [s])).results[0]!.status).toBe('accepted');
  expect(
    (await push(desk, [settle({ id: s.id, number: s.number, cashDue: s.cashDue })])).results[0]!.status,
  ).toBe('accepted');
  return s;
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

let sold: SaleDocument;
let made: { id: string; number: string; cashDue: number };
let plain: SaleDocument;
let today: string;

/** Sales in the books between two days: credits less debits on 4100 Sales, less 4120 Sales discounts. */
const bookSales = async (from: string, to: string) =>
  Number(
    (
      await q<{ sales: string }>(
        `SELECT coalesce(sum(l.credit - l.debit), 0) AS sales
         FROM erp.journal_lines l JOIN erp.journal_entries e ON e.id = l.entry_id
         JOIN erp.accounts a ON a.id = l.account_id
         WHERE a.code IN ('4100', '4120') AND e.entry_date BETWEEN $1 AND $2`,
        [from, to],
      )
    )[0]!.sales,
  );
const salesOn = async (from: string, to: string) => {
  const res = await httpGet(`/api/reports/sales-profit?from=${from}&to=${to}`, cookies['fahad']!);
  expect(res.statusCode, res.body).toBe(200);
  const cells = res.json<SalesProfitView>().total.cells;
  return { sales: cells.sales, bills: cells.bills, qty: cells.qty };
};

describe('a corrected bill in the reports and on its pages (W2-50 part B, D-159)', () => {
  beforeAll(async () => {
    // Two cans sold three days ago, the cash at the desk; corrected today to one can and a filter: Rs 600 given back.
    sold = sale(2, undefined, 3);
    expect((await push(counter, [sold])).results[0]!.status).toBe('accepted');
    expect(
      (await push(desk, [settle({ id: sold.id, number: sold.number, cashDue: sold.cashDue })])).results[0]!
        .status,
    ).toBe('accepted');
    const res = await correct(
      sold.id,
      cashCorrection(
        [
          { item: 'OIL001', units: 1 },
          { item: 'FLT001', units: 1 },
        ],
        { note: 'Corolla, not Cultus' },
      ),
    );
    expect(res.statusCode, res.body).toBe(201);
    made = res.json<{ id: string; number: string; cashDue: number }>();
    expect((await push(desk, [settle(made)])).results[0]!.status).toBe('accepted');
    // A bill of today nobody corrected.
    plain = await soldAndHandedOver(1);
    today = plain.businessDate;
    expect(sold.businessDate < today).toBe(true);
  });

  it('sales take the difference on the correction’s day and agree with the books for any dates', async () => {
    const then = sold.businessDate;
    expect(await salesOn(then, then)).toEqual({ sales: 240000, bills: 1, qty: 2000 });
    // Today: the plain bill sold today, and the correction's −Rs 600 (a can back, a filter out); a correction is no new bill.
    expect(await salesOn(today, today)).toEqual({ sales: 60000, bills: 1, qty: 1000 });
    expect(await salesOn(then, today)).toEqual({ sales: 300000, bills: 2, qty: 3000 });
    for (const [from, to] of [
      [then, then],
      [today, today],
      [then, today],
    ] as const)
      expect((await salesOn(from, to)).sales).toBe(await bookSales(from, to));
  });

  it('the register lists both versions; its totals take the difference', async () => {
    const res = await httpGet(
      `/api/reports/sales-register?from=${sold.businessDate}&to=${today}`,
      cookies['fahad']!,
    );
    expect(res.statusCode, res.body).toBe(200);
    const v = res.json<SalesRegisterView>();
    const byNumber = new Map(v.bills.map((b) => [b.number, b]));
    expect(byNumber.get(sold.number)).toMatchObject({ status: 'replaced', total: 240000, correction: null });
    expect(byNumber.get(made.number)).toMatchObject({
      status: 'finalized',
      total: 180000,
      correction: { replacesNumber: sold.number, difference: -60000 },
    });
    expect(v.totals).toMatchObject({ bills: 2, voided: 0, total: 300000 });
    expect(v.totals.byTender).toEqual([{ code: 'cash', name: expect.any(String) as string, amount: 300000 }]);
  });

  it('the bills list shows the current version; the replaced one only when its number is searched', async () => {
    const list = async (extra = '') => {
      const res = await httpGet(
        `/api/sales/bills?from=${sold.businessDate}&to=${today}${extra}`,
        cookies['fahad']!,
      );
      expect(res.statusCode, res.body).toBe(200);
      return res.json<BillListView>();
    };
    const all = await list();
    expect(all.rows.map((r) => r.number).sort()).toEqual([made.number, plain.number].sort());
    expect(all.rows.find((r) => r.number === made.number)).toMatchObject({ replacesNumber: sold.number });
    expect(all.total).toEqual({ count: 2, amount: 300000 });
    const found = await list(`&q=${sold.number}`);
    expect(found.rows.map((r) => [r.number, r.status])).toEqual([
      [made.number, 'finalized'],
      [sold.number, 'replaced'],
    ]);
  });

  it('Bill details links the two versions, with both handovers and the correction', async () => {
    const owner = (
      await q<{ name: string }>('SELECT full_name AS name FROM erp.users WHERE id = $1', [shop.owner])
    )[0]!.name;
    const now = (await httpGet(`/api/sales/bills/${made.number}`, cookies['fahad']!)).json<BillView>();
    expect(now.bill.status).toBe('finalized');
    expect(now.correction).toMatchObject({
      replaces: { id: sold.id, number: sold.number },
      replacedBy: null,
      reason: 'wrong_item',
      note: 'Corolla, not Cultus',
      by: owner,
      paidBefore: { number: sold.number, total: 240000 },
      cashDue: -60000,
    });
    expect(now.handovers!.map((h) => [h.billNumber, h.kind, h.amount])).toEqual([
      [sold.number, 'in', 240000],
      [made.number, 'payout', 60000],
    ]);
    expect(now.related.journal).not.toBeNull();
    expect(now.canCorrect).toEqual({ problems: [] });
    expect(now.lines.map((l) => [l.code, l.qty])).toEqual([
      ['OIL001', 1000],
      ['FLT001', 1000],
    ]);

    const before = (await httpGet(`/api/sales/bills/${sold.number}`, cookies['fahad']!)).json<BillView>();
    expect(before.bill.status).toBe('replaced');
    expect(before.correction).toMatchObject({
      replaces: null,
      replacedBy: { id: made.id, number: made.number },
    });
    expect(before.canCorrect).toEqual({ problems: ['not_current'] });
  });

  it('Voids and returns lists the correction, with who, why and the difference', async () => {
    const res = await httpGet(`/api/reports/voids-returns?from=${today}&to=${today}`, cookies['fahad']!);
    expect(res.statusCode, res.body).toBe(200);
    const v = res.json<VoidsReturnsView>();
    expect(v.corrections).toEqual([
      expect.objectContaining({
        number: made.number,
        replacesNumber: sold.number,
        businessDate: today,
        reasonCode: 'wrong_item',
        note: 'Corolla, not Cultus',
        before: 240000,
        after: 180000,
        cashDue: -60000,
        answers: [],
      }),
    ]);
  });

  it('a fitter’s charge added by a correction waits for its cash once, and is no new job', async () => {
    const add = await httpPost('/api/fitters', { code: 'F01', name: 'Fitter one' }, cookies['fahad']);
    expect(add.statusCode, add.body).toBe(201);
    const fitterId = add.json<{ id: string }>().id;
    const bill = await soldAndHandedOver(1);
    const body = cashCorrection([{ item: 'OIL001', units: 1 }], {
      reason: 'wrong_labour',
      labour: [{ fitterId, amount: 50000 }],
    });
    body.payments = [{ method: 'cash', amount: 170000, bankAccountId: null, reference: null }];
    const res = await correct(bill.id, body);
    expect(res.statusCode, res.body).toBe(201);
    const list = await httpGet('/api/fitters', cookies['fahad']!);
    expect(list.statusCode, list.body).toBe(200);
    const row = list.json<{ fitters: FitterRow[] }>().fitters.find((f) => f.id === fitterId);
    expect(row).toMatchObject({ owed: 50000, waiting: 50000, payableNow: 0, jobs: 0 });
  });

  it('the correction page opens a bill by its number, with its choices and the item and customer search', async () => {
    const bill = await soldAndHandedOver(1);
    const res = await httpGet(`/api/sales/bills/${bill.number}/correction`, cookies['fahad']!);
    expect(res.statusCode, res.body).toBe(200);
    const v = res.json<SaleCorrectionView>();
    expect(v.bill.id).toBe(bill.id);
    expect(v.bill.handoverAt).not.toBeNull();
    expect(v.bill.lines[0]!.prices).toEqual([{ tierId: shop.retail, price: 120000 }]);
    expect(v.lookups.defaultTierId).toBe(shop.retail);
    expect(v.lookups.methods.map((m) => m.code)).toContain('cash');
    expect(v.lookups.fitters.map((f) => f.code)).toContain('F01');
    // The same page by the bill's id.
    expect((await httpGet(`/api/sales/bills/${bill.id}/correction`, cookies['fahad']!)).statusCode).toBe(200);
    expect((await httpGet('/api/sales/bills/C99-S999999/correction', cookies['fahad']!)).statusCode).toBe(
      404,
    );

    const items = await httpGet('/api/sales/correction/items?q=filter', cookies['fahad']!);
    expect(items.statusCode, items.body).toBe(200);
    expect(items.json<{ items: CorrectionItem[] }>().items).toEqual([
      {
        id: shop.items['FLT001'],
        code: 'FLT001',
        name: 'OIL FILTER',
        allowsFraction: false,
        prices: [{ tierId: shop.retail, price: 60000 }],
      },
    ]);
    const people = await httpGet('/api/sales/correction/customers?q=c0042', cookies['fahad']!);
    expect(people.statusCode, people.body).toBe(200);
    expect(people.json<{ items: CorrectionCustomer[] }>().items).toEqual([
      { id: shop.customers.credit, code: 'C0042', name: 'C0042', tierId: shop.retail },
    ]);
    // A fitter or a supplier is no customer.
    expect(
      (await httpGet('/api/sales/correction/customers?q=F01', cookies['fahad']!)).json<{ items: unknown[] }>()
        .items,
    ).toEqual([]);
    // Only for those who may correct a bill.
    expect((await httpGet('/api/sales/correction/items?q=oil', cookies['tariq']!)).statusCode).toBe(200);
    expect((await httpGet('/api/sales/correction/items?q=oil', cookies['sara']!)).statusCode).toBe(403);
  });

  it('the stock ledger names the correction’s movements by the new number', async () => {
    const rows = await q<{ number: string }>(
      `SELECT d.number FROM erp.stock_movements m JOIN erp.sales_documents d ON d.id = m.source_id
       WHERE m.source_type = 'sale_correction' AND m.source_id = $1`,
      [made.id],
    );
    expect(rows.length).toBe(2);
    const res = await httpGet(
      `/api/reports/stock-ledger?itemId=${shop.items['FLT001']}&from=${sold.businessDate}&to=${today}`,
      cookies['fahad']!,
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.body).toContain(made.number);
  });
});
