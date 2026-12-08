import { exportPublicKey, generateDeviceKey, signCanonical, TenantSpec } from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import { DeleteRefused, deleteShop, markLive, wipePilot } from '@erp/posting';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import dcacSpec from '../../../infra/db/tenants/dcac.json';
import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// Deleting a shop that never went live (W2-36, D-147): after the pilot wipe, every row of the shop goes, in every
// table, with its code; another shop is untouched. Refused once live, while any book or counter is left, and when the
// confirmation doesn't match.

const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';

let db: TestDatabase;
let pool: pg.Pool;
let admin: pg.Client;
let delux: string;
let dcac: string;
let branchId: string;

const httpPost = (url: string, payload: unknown, cookie?: string) =>
  buildApp({ pool, now: () => new Date() }).inject({
    method: 'POST',
    url,
    headers: { origin: ORIGIN, host: HOST },
    payload: payload as Record<string, unknown>,
    ...(cookie ? { cookies: { erp_session: cookie } } : {}),
  });

/** A counter of delux, enrolled through the API (devices, keys, enrolment codes, sessions and audit rows). */
async function enroll() {
  const login = await httpPost('/api/auth/login', {
    tenantCode: 'delux',
    username: 'fahad',
    password: PASSWORD,
  });
  expect(login.statusCode, login.body).toBe(200);
  const cookie = login.cookies.find((x) => x.name === 'erp_session')!.value;
  const code = (await httpPost('/api/devices/enrollment-codes', { branchId, kind: 'counter' }, cookie)).json<{
    code: string;
  }>().code;
  const keys = await generateDeviceKey();
  const publicKey = await exportPublicKey(keys.publicKey);
  const signature = await signCanonical(keys.privateKey, { tenantCode: 'delux', code, publicKey });
  const enrolled = await httpPost('/api/devices/enroll', { tenantCode: 'delux', code, publicKey, signature });
  expect(enrolled.statusCode, enrolled.body).toBe(201);
}

/** Every base table of schema erp, with the column that names its shop. */
async function shopTables() {
  const { rows } = await admin.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'erp' AND table_type = 'BASE TABLE'",
  );
  return rows.map((r) => ({ table: r.table_name, column: r.table_name === 'tenants' ? 'id' : 'tenant_id' }));
}

/** Rows of one shop per table (the superuser sees every shop). */
async function rowsOf(tenantId: string) {
  const counts: Record<string, number> = {};
  for (const { table, column } of await shopTables())
    counts[table] = Number(
      (
        await admin.query<{ n: string }>(`SELECT count(*) AS n FROM erp.${table} WHERE ${column} = $1`, [
          tenantId,
        ])
      ).rows[0]!.n,
    );
  return counts;
}

/** User triggers of schema erp that are not enabled: none, before and after every run. */
async function disabledTriggers() {
  const { rows } = await admin.query<{ name: string }>(
    `SELECT c.relname || '.' || t.tgname AS name FROM pg_trigger t
     JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'erp' AND NOT t.tgisinternal AND t.tgenabled <> 'O'`,
  );
  return rows.map((r) => r.name);
}

const remove = (code: string, confirm = `delete ${code}`) =>
  deleteShop(db.ownerUrl, { code, confirm, now: new Date() });

const items = async (tenantId: string) =>
  Number(
    (await admin.query<{ n: string }>('SELECT count(*) AS n FROM erp.items WHERE tenant_id = $1', [tenantId]))
      .rows[0]!.n,
  );

let dcacBefore: Record<string, number>;

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  admin = new pg.Client({ connectionString: db.adminUrl });
  await admin.connect();
  const opts = { ownerPasswordHash: await hashPassword(PASSWORD), mustChangePassword: false };
  ({ tenantId: delux } = await setupTenant(db.ownerUrl, TenantSpec.parse(deluxSpec), opts));
  ({ tenantId: dcac } = await setupTenant(db.ownerUrl, TenantSpec.parse(dcacSpec), opts));
  for (const tenantId of [delux, dcac])
    await withTenant(pool, { tenantId }, async (_db, c) => {
      await seedCatalog(c, tenantId, [
        { code: 'BRPD001', name: 'BRAKE PADS', category: 'BRPD', prices: { RETAIL: 450000 } },
        { code: 'OILF001', name: 'OIL FILTER', category: 'OILF', prices: { RETAIL: 90000 } },
      ]);
      if (tenantId === delux)
        branchId = (await c.query<{ id: string }>('SELECT id FROM erp.branches')).rows[0]!.id;
    });
  dcacBefore = await rowsOf(dcac);
});

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await db?.drop();
});

describe('deleting a shop', () => {
  it('is refused for a shop that does not exist', async () => {
    await expect(remove('nosuch')).rejects.toThrow('no shop nosuch');
  });

  it('is refused when the confirmation does not match, and changes nothing', async () => {
    for (const confirm of ['', 'delux', 'delete dcac', 'DELETE delux'])
      await expect(remove('delux', confirm)).rejects.toThrow(DeleteRefused);
    expect(await items(delux)).toBe(2);
  });

  it('is refused while a counter is enrolled, and changes nothing', async () => {
    await enroll();
    await expect(remove('delux')).rejects.toMatchObject({ code: 'has_counters' });
    expect(await items(delux)).toBe(2);
    expect(await disabledTriggers()).toEqual([]);
  });

  it('is refused while a document or ledger row is left, and changes nothing', async () => {
    await wipePilot(db.ownerUrl, delux, { userId: null, now: new Date() });
    await admin.query("INSERT INTO erp.document_counters (tenant_id, family, last_no) VALUES ($1, 'GR', 1)", [
      delux,
    ]);
    await expect(remove('delux')).rejects.toMatchObject({ code: 'has_documents' });
    expect(await items(delux)).toBe(2);
    expect(await disabledTriggers()).toEqual([]);
  });

  it('after the pilot wipe, removes every row of the shop and its code; another shop is untouched', async () => {
    await wipePilot(db.ownerUrl, delux, { userId: null, now: new Date() });
    const before = await rowsOf(delux);
    for (const table of [
      'tenants',
      'items',
      'item_prices',
      'users',
      'roles',
      'devices',
      'audit_log',
      'accounts',
    ])
      expect(before[table], table).toBeGreaterThan(0);

    const report = await remove('delux');

    expect(report.tenantId).toBe(delux);
    expect(report.removed['items']).toBe(2);
    expect(report.removed['tenants']).toBe(1);
    const after = await rowsOf(delux);
    expect(Object.entries(after).filter(([, n]) => n > 0)).toEqual([]);
    expect((await admin.query("SELECT 1 FROM erp.tenant_directory WHERE code = 'delux'")).rowCount).toBe(0);
    expect(await rowsOf(dcac)).toEqual(dcacBefore);
    expect(await disabledTriggers()).toEqual([]);
  });

  it('frees the code: a new shop can be set up under it', async () => {
    const { tenantId } = await setupTenant(db.ownerUrl, TenantSpec.parse(deluxSpec), {
      ownerPasswordHash: await hashPassword(PASSWORD),
      mustChangePassword: false,
    });
    expect(tenantId).not.toBe(delux);
  });

  it('is refused once the shop is live', async () => {
    await markLive(db.ownerUrl, dcac, { userId: null, lockDate: '2026-12-31', now: new Date() });
    await expect(remove('dcac')).rejects.toMatchObject({ code: 'live' });
    expect(await items(dcac)).toBe(2);
    expect(await disabledTriggers()).toEqual([]);
  });
});
