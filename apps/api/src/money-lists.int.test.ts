import {
  exportPublicKey,
  generateDeviceKey,
  signCanonical,
  TenantSpec,
  uuidv7,
  type AccountingDocumentView,
  type DocumentFamily,
  type MoneyListView,
  type PushDocument,
  type PushRequest,
} from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTestDatabase, type TestDatabase } from '@erp/db/testing';
import {
  buildCashMovementDocument,
  buildCollectionDocument,
  buildSessionDocument,
  businessDate,
  money,
  type CashMovementDocument,
  type CashOutKind,
  type CashSessionDocument,
  type CustomerCollectionDocument,
  type DeskSession,
  type RoleGrant,
} from '@erp/domain';
import { postPending } from '@erp/posting';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// The money lists (W2-21 plan, D-129): one list per kind of money document, each with the cash desk's records of that
// kind, under RLS and the Money page's permissions. The back office records a bank receipt, two expenses (one
// reversed), a transfer, a supplier payment and a voucher draft dated long ago; a cash desk records a customer's
// collection, a petrol expense, one to a category the server doesn't know (it can't post), a supplier paid in cash, a
// bank deposit, cash to the safe and back, and cash given back for a voided bill (never a money document).

type DeviceKeys = Awaited<ReturnType<typeof generateDeviceKey>>;
interface Device {
  token: string;
  deviceId: string;
  code: string;
  keys: DeviceKeys;
  seq: Partial<Record<DocumentFamily, number>>;
}

const SHOP = 'money-shop';
const OTHER = 'money-other';
const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';
const DESK_GRANTS: RoleGrant[] = [
  {
    permissions: [
      'cash.handover.receive',
      'cash.refund.pay',
      'cash.collection.receive',
      'cash.movement.create',
      'cash.session.close',
    ],
    limits: { maxDiscountBp: 0, voidWindow: 'none' },
    branchId: null,
  },
];

let db: TestDatabase;
let pool: pg.Pool;
let tenantId: string;
let branchId: string;
let branchName: string;
let cashier: string;
let khan: string;
let oilCo: string;
let desk: Device;
let session: DeskSession;
let drawer: string;
let safe: string;
const bank: Record<string, string> = {};
const bankName: Record<string, string> = {};
const category: { id: string; name: string }[] = [];
const doc: Record<string, { id: string; number: string }> = {};
const cookies: Record<string, string> = {};
const app = () => buildApp({ pool, now: () => new Date() });
const today = () => businessDate(Date.now(), 'Asia/Karachi', 4);
const daysAgo = (n: number) =>
  new Date(Date.parse(`${today()}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
/** The last few days: the tests don't depend on the month they run in. */
const recent = () => `from=${daysAgo(5)}&to=${today()}`;

const q = <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
  withTenant(pool, { tenantId }, async (_db, c) => (await c.query<T>(sql, params)).rows);

const post = (url: string, payload: unknown, cookie?: string) =>
  app().inject({
    method: 'POST',
    url,
    headers: { origin: ORIGIN, host: HOST },
    payload: payload as Record<string, unknown>,
    ...(cookie ? { cookies: { erp_session: cookie } } : {}),
  });

async function login(username: string, shop = SHOP): Promise<string> {
  const key = `${shop}/${username}`;
  if (cookies[key]) return cookies[key];
  const res = await post('/api/auth/login', { tenantCode: shop, username, password: PASSWORD });
  expect(res.statusCode, res.body).toBe(200);
  return (cookies[key] = res.cookies.find((x) => x.name === 'erp_session')!.value);
}

const send = async (method: 'GET' | 'POST', url: string, who: string, payload?: unknown, shop?: string) =>
  app().inject({
    method,
    url,
    headers: { origin: ORIGIN, host: HOST },
    cookies: { erp_session: await login(who, shop) },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
const list = async (query: string, who = 'alia', shop?: string) => {
  const res = await send('GET', `/api/accounting/documents?${query}`, who, undefined, shop);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<MoneyListView>();
};
const created = async (url: string, payload: unknown) => {
  const res = await send('POST', url, 'alia', payload);
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ id: string; number: string }>();
};

async function person(c: pg.ClientBase, username: string, template: string) {
  const id = (
    await c.query<{ id: string }>(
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
  const role = (await c.query<{ id: string }>('SELECT id FROM erp.roles WHERE template_key = $1', [template]))
    .rows[0]!.id;
  await c.query('INSERT INTO erp.user_roles (tenant_id, user_id, role_id) VALUES ($1, $2, $3)', [
    tenantId,
    id,
    role,
  ]);
  return id;
}

async function enroll(): Promise<Device> {
  const cookie = await login('fahad');
  const code = (await post('/api/devices/enrollment-codes', { branchId, kind: 'cash_desk' }, cookie)).json<{
    code: string;
  }>().code;
  const keys = await generateDeviceKey();
  const publicKey = await exportPublicKey(keys.publicKey);
  const signature = await signCanonical(keys.privateKey, { tenantCode: SHOP, code, publicKey });
  const enrolled = (
    await post('/api/devices/enroll', { tenantCode: SHOP, code, publicKey, signature })
  ).json<{ deviceId: string; code: string }>();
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
  return { token, deviceId: enrolled.deviceId, code: enrolled.code, keys, seq: {} };
}

const context = (family: DocumentFamily) => ({
  id: uuidv7(),
  seq: (desk.seq[family] = (desk.seq[family] ?? 0) + 1),
  deviceId: desk.deviceId,
  deviceCode: desk.code,
  branchId,
  createdAtMs: Date.now() - 60_000,
  timeZone: 'Asia/Karachi',
  cutoffHour: 4,
  clientVersion: '0.9.0',
});

function open(): CashSessionDocument {
  const z = buildSessionDocument({
    event: 'open',
    current: null,
    userId: cashier,
    grants: DESK_GRANTS,
    openingFloat: money(500000),
    floatExpected: money(500000),
    handovers: [],
    context: { ...context('Z'), increment: money(100) },
  });
  session = { id: z.id, cashierId: cashier, openingFloat: money(500000), status: 'open' };
  return z;
}

function collect(amount: number, cashMethod: string): CustomerCollectionDocument {
  return buildCollectionDocument({
    session,
    cashierId: cashier,
    grants: DESK_GRANTS,
    branchId,
    increment: money(100),
    customer: { partyId: khan, code: 'KHAN', name: 'Khan Motors', balance: money(0) },
    method: { id: cashMethod, code: 'cash', isCash: true, requiresReference: false, isActive: true },
    amount: money(amount),
    reference: null,
    note: 'paid at the desk',
    context: context('R'),
  });
}

function cashOut(
  kind: CashOutKind,
  amount: number,
  over: { category?: { id: string; name: string }; note?: string } = {},
): CashMovementDocument {
  return buildCashMovementDocument({
    session,
    cashierId: cashier,
    grants: DESK_GRANTS,
    branchId,
    increment: money(100),
    kind,
    amount: money(amount),
    expenseCategory: kind === 'expense' ? { ...over.category!, isActive: true } : null,
    supplier: kind === 'supplier_payment' ? { partyId: oilCo, code: 'S1', name: 'Oil Co' } : null,
    bankAccount:
      kind === 'bank_deposit'
        ? { id: bank['hbl']!, name: bankName['hbl']!, kind: 'bank', isActive: true }
        : null,
    note: over.note ?? 'for the test',
    reference: null,
    expected: money(100_000_000),
    overDrawerConfirmed: false,
    context: context('M'),
  });
}

async function push(docs: (CashSessionDocument | CustomerCollectionDocument | CashMovementDocument)[]) {
  const documents: PushDocument[] = await Promise.all(
    docs.map(async (x) => ({
      id: x.id,
      family: x.family,
      seq: x.seq,
      payload: x,
      signature: await signCanonical(desk.keys.privateKey, x),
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
    headers: { authorization: `Device ${desk.token}` },
    payload: body as unknown as Record<string, unknown>,
  });
  expect(res.statusCode, res.body).toBe(200);
  for (const r of res.json<{ results: { status: string }[] }>().results) expect(r.status).toBe('accepted');
  for (const d of docs) doc[`${d.family}${d.seq}`] = { id: d.id, number: d.number };
}

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  const made: string[] = [];
  for (const code of [SHOP, OTHER])
    made.push(
      (
        await setupTenant(db.ownerUrl, TenantSpec.parse({ ...deluxSpec, code, name: `${code} shop` }), {
          ownerPasswordHash: await hashPassword(PASSWORD),
          mustChangePassword: false,
        })
      ).tenantId,
    );
  tenantId = made[0]!;
  await withTenant(pool, { tenantId }, async (_db, c) => {
    const b = (await c.query<{ id: string; name: string }>('SELECT id, name FROM erp.branches')).rows[0]!;
    branchId = b.id;
    branchName = b.name;
    cashier = await person(c, 'nadia', 'cashier');
    await person(c, 'alia', 'accountant');
    await person(c, 'tariq', 'manager');
    const retail = (await c.query<{ id: string }>("SELECT id FROM erp.price_tiers WHERE code = 'RETAIL'"))
      .rows[0]!.id;
    khan = (
      await c.query<{ id: string }>(
        'INSERT INTO erp.parties (tenant_id, code, name, phones) VALUES ($1, $2, $3, $4) RETURNING id',
        [tenantId, 'KHAN', 'Khan Motors', ['0300 1234567']],
      )
    ).rows[0]!.id;
    await c.query(
      `INSERT INTO erp.customer_accounts (tenant_id, party_id, price_tier_id, credit_allowed, credit_limit,
         offline_daily_cap, payment_terms_days) VALUES ($1, $2, $3, true, NULL, 0, NULL)`,
      [tenantId, khan, retail],
    );
    for (const r of (
      await c.query<{ id: string; code: string; name: string }>(
        'SELECT id, code, name FROM erp.bank_accounts',
      )
    ).rows) {
      bank[r.code] = r.id;
      bankName[r.code] = r.name;
    }
    category.push(
      ...(
        await c.query<{ id: string; name: string }>(
          'SELECT id, name FROM erp.expense_categories WHERE is_active ORDER BY code LIMIT 2',
        )
      ).rows,
    );
    drawer = (
      await c.query<{ name: string }>("SELECT name FROM erp.accounts WHERE system_role = 'CASH_DRAWER'")
    ).rows[0]!.name;
    safe = (await c.query<{ name: string }>("SELECT name FROM erp.accounts WHERE system_role = 'CASH_SAFE'"))
      .rows[0]!.name;
  });
  oilCo = (
    await send('POST', '/api/purchasing/suppliers', 'fahad', { code: 'S1', name: 'Oil Co', termsDays: 30 })
  ).json<{ id: string }>().id;

  // The back office today.
  doc['CR'] = await created('/api/accounting/receipts', {
    customerId: khan,
    bankAccountId: bank['hbl'],
    amount: 250000,
    receivedOn: today(),
    reference: 'HBL 77',
    note: null,
  });
  doc['EX'] = await created('/api/accounting/expenses', {
    categoryId: category[0]!.id,
    paidFrom: 'safe',
    amount: 18000,
    paidOn: today(),
    reference: null,
    note: 'office tea',
  });
  doc['EX2'] = await created('/api/accounting/expenses', {
    categoryId: category[1]!.id,
    paidFrom: bank['hbl'],
    amount: 9000,
    paidOn: today(),
    reference: 'typed twice',
    note: null,
  });
  doc['JV-rev'] = await created('/api/accounting/reverse', {
    type: 'expense',
    id: doc['EX2'].id,
    date: today(),
  });
  doc['FT'] = await created('/api/accounting/transfers', {
    from: bank['hbl'],
    to: bank['soneri'],
    amount: 100000,
    charges: 0,
    chargesCategoryId: null,
    movedOn: today(),
    reference: 'IBFT',
    note: null,
  });
  doc['SP'] = await created('/api/purchasing/payments', {
    supplierId: oilCo,
    bankAccountId: bank['hbl'],
    amount: 60000,
    paidOn: today(),
    reference: 'CHQ 9',
  });
  // A voucher draft dated 40 days ago: drafts are always listed.
  const drawings = (await q<{ id: string }>("SELECT id FROM erp.accounts WHERE code = '3110'"))[0]!.id;
  const draft = await send('POST', '/api/accounting/vouchers', 'alia', {
    date: daysAgo(40),
    narration: 'Half done',
    lines: [{ accountId: drawings, partyId: null, debit: 50000, credit: 0, memo: null }],
  });
  expect(draft.statusCode, draft.body).toBe(201);
  doc['JV-draft'] = { id: draft.json<{ id: string }>().id, number: '' };

  // The cash desk today.
  desk = await enroll();
  const cashMethod = (await q<{ id: string }>("SELECT id FROM erp.payment_methods WHERE code = 'cash'"))[0]!
    .id;
  await push([open()]);
  const petrol = cashOut('expense', 30000, { category: category[0]!, note: 'petrol for the Mazda' });
  // A category the server has never heard of (D-095): stored, and it can't post. Written below as the server keeps it,
  // with its exception: pushed, its failed posting can't count the exception on the movement yet (a bug of its own).
  const gone = cashOut('expense', 12000, { category: { id: uuidv7(), name: 'Gone' } });
  await push([
    collect(50000, cashMethod),
    petrol,
    cashOut('supplier_payment', 20000),
    cashOut('bank_deposit', 40000),
    cashOut('to_safe', 15000),
    cashOut('from_safe', 5000),
  ]);
  doc['M2'] = { id: gone.id, number: gone.number };
  // Cash given back for a voided bill: a cash movement that is never a money document.
  await q(
    `INSERT INTO erp.cash_movements (id, tenant_id, branch_id, device_id, number, seq, kind, amount, note, reference,
       session_id, cashier_user_id, at_device, business_date, received_at, payload, payload_hash, signature,
       client_version, exception_count, row_version, txid, created_at, created_by_user_id, updated_at,
       updated_by_user_id, bill_number, approved_by_user_id)
     SELECT $1, tenant_id, branch_id, device_id, number || 'V', 999, 'void_cash', amount, note, reference,
       session_id, cashier_user_id, at_device, business_date, received_at, payload, payload_hash, signature,
       client_version, 0, row_version, txid, created_at, created_by_user_id, updated_at, updated_by_user_id,
       'C01-S000001', cashier_user_id
     FROM erp.cash_movements WHERE kind = 'to_safe'`,
    [uuidv7()],
  );
  await postPending(pool, tenantId, { now: () => new Date() });
  await q(
    `INSERT INTO erp.cash_movements (id, tenant_id, branch_id, device_id, number, seq, kind, amount,
       expense_category_id, note, reference, session_id, cashier_user_id, at_device, business_date, received_at,
       payload, payload_hash, signature, client_version, exception_count, row_version, txid, created_at,
       created_by_user_id, updated_at, updated_by_user_id)
     SELECT $1, tenant_id, branch_id, device_id, $2, $3, 'expense', 12000, $4, 'for the test', reference, session_id,
       cashier_user_id, at_device, business_date, received_at, payload, payload_hash, signature, client_version, 1,
       row_version, txid, created_at, created_by_user_id, updated_at, updated_by_user_id
     FROM erp.cash_movements WHERE id = $5`,
    [gone.id, gone.number, gone.seq, gone.expenseCategoryId, petrol.id],
  );
  await q(
    `INSERT INTO erp.exceptions (tenant_id, kind, severity, document_type, document_id, device_id, user_id,
       business_date, details)
     SELECT tenant_id, 'posting_failed', 'high', 'cash_movement', id, device_id, cashier_user_id, business_date,
       '{"code": "unknown_category"}'::jsonb
     FROM erp.cash_movements WHERE id = $1`,
    [gone.id],
  );
}, 180_000);

afterAll(async () => {
  await pool?.end();
  await db?.drop();
});

const numbers = (v: MoneyListView) => v.rows.map((r) => r.number).sort();

describe('the money lists (W2-21, D-129)', () => {
  it('customer payments: the bank receipt and the desk collection, each from where it came', async () => {
    const v = await list(`type=customer_receipt&${recent()}`);
    expect(numbers(v)).toEqual([doc['CR']!.number, doc['R1']!.number].sort());
    const office = v.rows.find((r) => r.kind === 'customer_receipt')!;
    expect(office).toMatchObject({
      source: 'office',
      party: 'Khan Motors',
      to: bankName['hbl'],
      reference: 'HBL 77',
      by: 'Alia',
      branch: null,
      desk: null,
      status: 'posted',
    });
    const atDesk = v.rows.find((r) => r.kind === 'payment')!;
    expect(atDesk).toMatchObject({
      source: 'desk',
      party: 'Khan Motors',
      to: 'Cash',
      amount: 50000,
      note: 'paid at the desk',
      by: 'Nadia',
      branch: branchName,
      desk: desk.code,
      status: 'posted',
      reversedBy: null,
    });
    expect(v.total).toEqual({ count: 2, amount: 300000 });
  });

  it('expenses: from the safe and from the drawer; one the server could not post; the reversed one left out', async () => {
    const v = await list(`type=expense&${recent()}`);
    expect(numbers(v)).toEqual(
      [doc['EX']!.number, doc['EX2']!.number, doc['M1']!.number, doc['M2']!.number].sort(),
    );
    const byNumber = Object.fromEntries(v.rows.map((r) => [r.number ?? '', r] as const));
    expect(byNumber[doc['EX']!.number]).toMatchObject({
      source: 'office',
      from: safe,
      category: category[0]!.name,
    });
    expect(byNumber[doc['EX2']!.number]!.reversedBy?.number).toBe(doc['JV-rev']!.number);
    expect(byNumber[doc['M1']!.number]).toMatchObject({
      kind: 'cash_movement',
      source: 'desk',
      from: drawer,
      category: category[0]!.name,
      note: 'petrol for the Mazda',
      status: 'posted',
    });
    expect(byNumber[doc['M2']!.number]).toMatchObject({
      source: 'desk',
      category: null,
      status: 'not_posted',
    });
    // The reversed expense is listed and left out; the one not posted still left the drawer.
    expect(v.total).toEqual({ count: 3, amount: 18000 + 30000 + 12000 });
  });

  it('supplier payments: by bank and from the drawer', async () => {
    const v = await list(`type=supplier_payment&${recent()}`);
    expect(numbers(v)).toEqual([doc['SP']!.number, doc['M3']!.number].sort());
    expect(v.rows.find((r) => r.source === 'office')).toMatchObject({
      party: 'Oil Co',
      from: bankName['hbl'],
    });
    expect(v.rows.find((r) => r.source === 'desk')).toMatchObject({
      party: 'Oil Co',
      from: drawer,
      amount: 20000,
    });
  });

  it('transfers: between banks, the drawer to the bank, to the safe and back; never cash given back for a void', async () => {
    const v = await list(`type=fund_transfer&${recent()}`);
    expect(numbers(v)).toEqual(
      [doc['FT']!.number, doc['M4']!.number, doc['M5']!.number, doc['M6']!.number].sort(),
    );
    const route = Object.fromEntries(v.rows.map((r) => [r.number ?? '', `${r.from} → ${r.to}`] as const));
    expect(route[doc['FT']!.number]).toBe(`${bankName['hbl']} → ${bankName['soneri']}`);
    expect(route[doc['M4']!.number]).toBe(`${drawer} → ${bankName['hbl']}`);
    expect(route[doc['M5']!.number]).toBe(`${drawer} → ${safe}`);
    expect(route[doc['M6']!.number]).toBe(`${safe} → ${drawer}`);
    for (const type of ['customer_receipt', 'expense', 'supplier_payment', 'fund_transfer'])
      expect((await list(`type=${type}&${recent()}`)).rows.some((r) => r.number?.endsWith('V'))).toBe(false);
  });

  it('journal vouchers: the reversal, and the draft whatever the period', async () => {
    const v = await list(`type=journal_voucher&${recent()}`);
    expect(v.rows[0]).toMatchObject({ id: doc['JV-draft']!.id, status: 'draft', number: null });
    const reversal = v.rows.find((r) => r.number === doc['JV-rev']!.number)!;
    expect(reversal.reverses).toMatchObject({ type: 'expense', number: doc['EX2']!.number });
    expect(v.rows.every((r) => r.source === 'office')).toBe(true);
    // The draft is left out of the total.
    expect(v.total.count).toBe(1);
  });

  it('From: the back office or the cash desk alone', async () => {
    expect(numbers(await list(`type=expense&source=office&${recent()}`))).toEqual(
      [doc['EX']!.number, doc['EX2']!.number].sort(),
    );
    expect(numbers(await list(`type=expense&source=desk&${recent()}`))).toEqual(
      [doc['M1']!.number, doc['M2']!.number].sort(),
    );
    expect((await send('GET', `/api/accounting/documents?type=expense&source=both`, 'alia')).statusCode).toBe(
      400,
    );
  });

  it('the search: a number, a party, a category, a reference or a note; and the expense category', async () => {
    expect(numbers(await list(`type=expense&q=petrol&${recent()}`))).toEqual([doc['M1']!.number]);
    expect(numbers(await list(`type=supplier_payment&q=oil%20co&${recent()}`))).toHaveLength(2);
    expect(numbers(await list(`type=customer_receipt&q=HBL%2077&${recent()}`))).toEqual([doc['CR']!.number]);
    expect(
      numbers(await list(`type=fund_transfer&q=${encodeURIComponent(doc['M5']!.number)}&${recent()}`)),
    ).toEqual([doc['M5']!.number]);
    expect(numbers(await list(`type=expense&categoryId=${category[0]!.id}&${recent()}`))).toEqual(
      [doc['EX']!.number, doc['M1']!.number].sort(),
    );
  });

  it('the period: this month unless asked, never more than 92 days, and nothing outside it', async () => {
    const v = await list('type=expense');
    expect(v.from).toBe(`${today().slice(0, 8)}01`);
    expect(v.to >= today()).toBe(true);
    expect((await list(`type=expense&from=${daysAgo(30)}&to=${daysAgo(20)}`)).rows).toEqual([]);
    const long = await send(
      'GET',
      `/api/accounting/documents?type=expense&from=${daysAgo(100)}&to=${today()}`,
      'alia',
    );
    expect(long.statusCode).toBe(400);
    expect(long.json()).toMatchObject({ error: 'range_too_long' });
    expect((await send('GET', '/api/accounting/documents', 'alia')).statusCode).toBe(400);
    expect((await send('GET', '/api/accounting/documents?type=payment', 'alia')).statusCode).toBe(400);
  });

  it('a CSV of the same list', async () => {
    const res = await send('GET', `/api/accounting/documents?type=expense&${recent()}&format=csv`, 'alia');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const lines = res.body.trim().split('\n');
    expect(lines[0]).toContain('number');
    expect(lines[0]).toContain('source');
    expect(lines).toHaveLength(5);
    expect(res.body).toContain('petrol for the Mazda');
  });

  it("a desk record's details: who, where and its journal, never reversible", async () => {
    const res = await send('GET', `/api/accounting/documents/cash_movement/${doc['M1']!.id}`, 'alia');
    expect(res.statusCode, res.body).toBe(200);
    const v = res.json<AccountingDocumentView>();
    expect(v).toMatchObject({
      type: 'cash_movement',
      list: 'expense',
      number: doc['M1']!.number,
      status: 'posted',
      amount: 30000,
      note: 'petrol for the Mazda',
      source: 'desk',
      canReverse: false,
      exception: null,
      desk: {
        branch: branchName,
        desk: desk.code,
        cashier: 'Nadia',
        kind: 'expense',
        from: drawer,
        to: null,
      },
    });
    expect(v.journal.lines.map((l) => [l.debit, l.credit])).toEqual([
      [30000, 0],
      [0, 30000],
    ]);
    const collection = (
      await send('GET', `/api/accounting/documents/payment/${doc['R1']!.id}`, 'alia')
    ).json<AccountingDocumentView>();
    expect(collection).toMatchObject({ list: 'customer_receipt', desk: { kind: 'collection', to: 'Cash' } });
  });

  it('a desk record that could not post says why', async () => {
    const v = (
      await send('GET', `/api/accounting/documents/cash_movement/${doc['M2']!.id}`, 'alia')
    ).json<AccountingDocumentView>();
    expect(v).toMatchObject({
      status: 'not_posted',
      canReverse: false,
      exception: { kind: 'posting_failed', code: 'unknown_category' },
    });
    expect(v.journal.lines).toEqual([]);
  });

  it("a back-office document's details are as before, marked as the back office's", async () => {
    const v = (
      await send('GET', `/api/accounting/documents/expense/${doc['EX']!.id}`, 'alia')
    ).json<AccountingDocumentView>();
    expect(v).toMatchObject({
      type: 'expense',
      list: 'expense',
      source: 'office',
      desk: null,
      canReverse: true,
    });
  });

  it('who may see them: as the Money page; never another shop (RLS)', async () => {
    expect((await send('GET', `/api/accounting/documents?type=expense`, 'tariq')).statusCode).toBe(403);
    expect((await send('GET', `/api/accounting/documents?type=expense`, 'nadia')).statusCode).toBe(403);
    expect((await list(`type=expense&${recent()}`, 'fahad')).rows).toHaveLength(4);
    expect((await list(`type=expense&${recent()}`, 'fahad', OTHER)).rows).toEqual([]);
    expect(
      (
        await send(
          'GET',
          `/api/accounting/documents/cash_movement/${doc['M1']!.id}`,
          'fahad',
          undefined,
          OTHER,
        )
      ).statusCode,
    ).toBe(404);
  });
});
