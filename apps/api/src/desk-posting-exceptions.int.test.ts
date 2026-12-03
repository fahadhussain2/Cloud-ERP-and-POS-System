import {
  exportPublicKey,
  generateDeviceKey,
  signCanonical,
  TenantSpec,
  uuidv7,
  type DocumentFamily,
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
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// A desk's collection or cash movement the server can't post cleanly is still accepted (rule 7, SYN-03). Found while
// building W2-21: posting recorded the exception, then tried to count it on the document, and `erp.payments` and
// `erp.cash_movements` can't be updated (they are never changed once stored, migration 0012), so the whole push failed
// with a 500 and the desk retried it for ever. Two ways in: a cash-out to an expense category the server doesn't know
// (it can't post), and a collection and a cash-out of a day already locked (they post after the lock date).

type DeviceKeys = Awaited<ReturnType<typeof generateDeviceKey>>;
interface Device {
  token: string;
  deviceId: string;
  code: string;
  keys: DeviceKeys;
  seq: Partial<Record<DocumentFamily, number>>;
}

const SHOP = 'deskexc-shop';
const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';
const DESK_GRANTS: RoleGrant[] = [
  {
    permissions: [
      'cash.handover.receive',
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
let cashier: string;
let khan: string;
let cashMethod: string;
let desk: Device;
let session: DeskSession;
const app = () => buildApp({ pool, now: () => new Date() });
const today = () => businessDate(Date.now(), 'Asia/Karachi', 4);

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

async function enroll(): Promise<Device> {
  const login = await post('/api/auth/login', { tenantCode: SHOP, username: 'fahad', password: PASSWORD });
  expect(login.statusCode, login.body).toBe(200);
  const cookie = login.cookies.find((x) => x.name === 'erp_session')!.value;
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

const collect = (amount: number): CustomerCollectionDocument =>
  buildCollectionDocument({
    session,
    cashierId: cashier,
    grants: DESK_GRANTS,
    branchId,
    increment: money(100),
    customer: { partyId: khan, code: 'KHAN', name: 'Khan Motors', balance: money(0) },
    method: { id: cashMethod, code: 'cash', isCash: true, requiresReference: false, isActive: true },
    amount: money(amount),
    reference: null,
    note: null,
    context: context('R'),
  });

const cashOut = (kind: CashOutKind, amount: number, category: { id: string; name: string } | null) =>
  buildCashMovementDocument({
    session,
    cashierId: cashier,
    grants: DESK_GRANTS,
    branchId,
    increment: money(100),
    kind,
    amount: money(amount),
    expenseCategory: category ? { ...category, isActive: true } : null,
    supplier: null,
    bankAccount: null,
    note: 'for the test',
    reference: null,
    expected: money(100_000_000),
    overDrawerConfirmed: false,
    context: context('M'),
  });

/** Pushes and returns the HTTP status with each document's result. */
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
  return {
    status: res.statusCode,
    body: res.body,
    results: res.json<{ results?: { status: string }[] }>().results,
  };
}

const exceptionsOf = (id: string) =>
  q<{ kind: string; code: string | null }>(
    "SELECT kind, details->>'code' AS code FROM erp.exceptions WHERE document_id = $1 ORDER BY kind",
    [id],
  );
const stored = async (table: 'payments' | 'cash_movements', id: string) =>
  (await q(`SELECT 1 FROM erp.${table} WHERE id = $1`, [id])).length === 1;

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  ({ tenantId } = await setupTenant(db.ownerUrl, TenantSpec.parse({ ...deluxSpec, code: SHOP }), {
    ownerPasswordHash: await hashPassword(PASSWORD),
    mustChangePassword: false,
  }));
  await withTenant(pool, { tenantId }, async (_db, c) => {
    branchId = (await c.query<{ id: string }>('SELECT id FROM erp.branches')).rows[0]!.id;
    cashier = (
      await c.query<{ id: string }>(
        `INSERT INTO erp.users (tenant_id, username, full_name) VALUES ($1, 'nadia', 'Nadia') RETURNING id`,
        [tenantId],
      )
    ).rows[0]!.id;
    await c.query(
      `INSERT INTO erp.user_roles (tenant_id, user_id, role_id)
       SELECT $1, $2, id FROM erp.roles WHERE template_key = 'cashier'`,
      [tenantId, cashier],
    );
    const retail = (await c.query<{ id: string }>("SELECT id FROM erp.price_tiers WHERE code = 'RETAIL'"))
      .rows[0]!.id;
    khan = (
      await c.query<{ id: string }>(
        "INSERT INTO erp.parties (tenant_id, code, name, phones) VALUES ($1, 'KHAN', 'Khan Motors', '{}') RETURNING id",
        [tenantId],
      )
    ).rows[0]!.id;
    await c.query(
      `INSERT INTO erp.customer_accounts (tenant_id, party_id, price_tier_id, credit_allowed, credit_limit,
         offline_daily_cap, payment_terms_days) VALUES ($1, $2, $3, true, NULL, 0, NULL)`,
      [tenantId, khan, retail],
    );
    cashMethod = (await c.query<{ id: string }>("SELECT id FROM erp.payment_methods WHERE code = 'cash'"))
      .rows[0]!.id;
  });
  desk = await enroll();
  const opened = await push([open()]);
  expect(opened.status, opened.body).toBe(200);
}, 120_000);

afterAll(async () => {
  await pool?.end();
  await db?.drop();
});

describe("a desk document the server can't post cleanly is accepted (rule 7)", () => {
  it('a cash-out to an expense category the server does not know: stored, not posted, its exception recorded', async () => {
    const gone = cashOut('expense', 12000, { id: uuidv7(), name: 'Gone' });
    const res = await push([gone]);
    expect(res.status, res.body).toBe(200);
    expect(res.results?.map((r) => r.status)).toEqual(['accepted']);
    expect(await stored('cash_movements', gone.id)).toBe(true);
    expect(await q('SELECT 1 FROM erp.postings WHERE source_id = $1', [gone.id])).toEqual([]);
    expect((await exceptionsOf(gone.id)).map((e) => e.kind)).toEqual(['posting_failed']);
  });

  it('a collection and a cash-out of a locked day: stored, posted after the lock, each with its exception', async () => {
    await q('UPDATE erp.tenants SET lock_date = $1', [today()]);
    const paid = collect(50000);
    const toSafe = cashOut('to_safe', 15000, null);
    const res = await push([paid, toSafe]);
    expect(res.status, res.body).toBe(200);
    expect(res.results?.map((r) => r.status)).toEqual(['accepted', 'accepted']);
    expect(await stored('payments', paid.id)).toBe(true);
    expect(await stored('cash_movements', toSafe.id)).toBe(true);
    for (const id of [paid.id, toSafe.id]) {
      expect(await q('SELECT 1 FROM erp.postings WHERE source_id = $1', [id])).toHaveLength(1);
      expect((await exceptionsOf(id)).map((e) => e.kind)).toEqual(['posted_after_lock']);
    }
  });
});
