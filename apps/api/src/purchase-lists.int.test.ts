import { TenantSpec } from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import { ROLE_TEMPLATES, type RoleTemplateKey } from '@erp/domain';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// The goods receipts and purchase returns lists on the report frame (W2-44 part D, D-154): one Dates range from This
// month (up to 92 days), the drafts first whatever the dates, a search on the number, the supplier's bill number and
// the supplier's name, the Supplier and Status filters, the count and total of the posted ones, and a CSV. The 200
// cap is gone: the dates bound the list.

const SHOP = 'list-shop';
const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';

let db: TestDatabase;
let pool: pg.Pool;
let tenant: string;
let item = '';
let shopLocation = '';
const cookies: Record<string, string> = {};
// Today is 6 November 2026: This month is 1 to 30 November.
const app = () => buildApp({ pool, now: () => new Date('2026-11-06T06:00:00.000Z') });

async function addUser(username: string, template: RoleTemplateKey) {
  const hash = await hashPassword(PASSWORD);
  await withTenant(pool, { tenantId: tenant }, async (_db, c) => {
    const role = await c.query<{ id: string }>(
      `INSERT INTO erp.roles (tenant_id, name, template_key, permissions, limits) VALUES ($1, $2, NULL, $3, $4)
       RETURNING id`,
      [tenant, `${username} role`, ROLE_TEMPLATES[template].permissions, ROLE_TEMPLATES[template].limits],
    );
    const user = await c.query<{ id: string }>(
      `INSERT INTO erp.users (tenant_id, username, full_name, password_hash) VALUES ($1, $2, initcap($2), $3)
       RETURNING id`,
      [tenant, username, hash],
    );
    await c.query('INSERT INTO erp.user_roles (tenant_id, user_id, role_id) VALUES ($1, $2, $3)', [
      tenant,
      user.rows[0]!.id,
      role.rows[0]!.id,
    ]);
  });
}

const send = (method: 'GET' | 'POST', url: string, who: string, payload?: unknown) =>
  app().inject({
    method,
    url,
    headers: { origin: ORIGIN, host: HOST },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    cookies: { erp_session: cookies[who]! },
  });

async function login(username: string) {
  const res = await app().inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { origin: ORIGIN, host: HOST },
    payload: { tenantCode: SHOP, username, password: PASSWORD },
  });
  const c = res.cookies.find((x) => x.name === 'erp_session')?.value;
  if (!c) throw new Error(`login failed for ${username}: ${res.body}`);
  cookies[username] = c;
}

interface Row {
  id: string;
  number: string | null;
  status: 'draft' | 'posted';
  supplierName: string | null;
  date: string;
  billNo: string | null;
  amount: number | null;
  cancelled?: boolean;
}
interface ReceiptList {
  money: { currency: string };
  from: string;
  to: string;
  receipts: Row[];
  total: { count: number; amount: number };
}
interface ReturnList {
  from: string;
  to: string;
  returns: Row[];
  total: { count: number; amount: number };
}
const receipts = async (query = '') => {
  const res = await send('GET', `/api/purchasing/receipts${query}`, 'maria');
  expect(res.statusCode).toBe(200);
  return res.json<ReceiptList>();
};
const returns = async (query = '') => {
  const res = await send('GET', `/api/purchasing/returns${query}`, 'maria');
  expect(res.statusCode).toBe(200);
  return res.json<ReturnList>();
};
const numbers = (rows: Row[]) => rows.map((r) => r.number ?? `draft ${r.billNo ?? r.date}`);

let naveed = '';
let bilal = '';
let nov3 = '';

async function receipt(supplierId: string, billNo: string, receivedOn: string, cost: number, post = true) {
  const made = await send('POST', '/api/purchasing/receipts', 'maria', {
    supplierId,
    billNo,
    billDate: receivedOn,
    receivedOn,
    locationId: shopLocation,
    paidFrom: null,
    billDiscount: 0,
    billTotal: cost * 2,
    notes: null,
    lines: [{ itemId: item, qty: 2000, unitCost: cost, lineDiscount: 0 }],
  });
  expect(made.statusCode).toBe(201);
  const { id, rowVersion } = made.json<{ id: string; rowVersion: string }>();
  if (post) {
    const posted = await send('POST', `/api/purchasing/receipts/${id}/post`, 'maria', { rowVersion });
    expect(posted.statusCode).toBe(200);
  }
  return id;
}

async function purchaseReturn(goodsReceiptId: string, returnedOn: string, post = true) {
  const line = (await send('GET', `/api/purchasing/receipts/${goodsReceiptId}`, 'maria')).json<{
    receipt: { supplierId: string };
    lines: { id: string; itemId: string; netUnitCost: number }[];
  }>();
  const l = line.lines[0]!;
  const made = await send('POST', '/api/purchasing/returns', 'maria', {
    supplierId: line.receipt.supplierId,
    goodsReceiptId,
    locationId: shopLocation,
    returnedOn,
    reason: 'damaged',
    note: null,
    lines: [{ itemId: l.itemId, receiptLineId: l.id, qty: 1000, unitCost: l.netUnitCost }],
  });
  expect(made.statusCode).toBe(201);
  const { id } = made.json<{ id: string }>();
  if (post) {
    const rv = (await send('GET', `/api/purchasing/returns/${id}`, 'maria')).json<{
      purchaseReturn: { rowVersion: string };
    }>().purchaseReturn.rowVersion;
    const posted = await send('POST', `/api/purchasing/returns/${id}/post`, 'maria', { rowVersion: rv });
    expect(posted.statusCode).toBe(200);
  }
  return id;
}

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  ({ tenantId: tenant } = await setupTenant(db.ownerUrl, TenantSpec.parse({ ...deluxSpec, code: SHOP }), {
    ownerPasswordHash: 'x',
    mustChangePassword: false,
  }));
  item = await withTenant(pool, { tenantId: tenant }, async (_db, c) => {
    const ids = await seedCatalog(c, tenant, [
      { code: 'ABEA001', name: 'ADJUSTER BEARING SALOON', category: 'ABEA', prices: { RETAIL: 160000 } },
    ]);
    shopLocation = (await c.query<{ id: string }>("SELECT id FROM erp.locations WHERE code = 'SHOP'"))
      .rows[0]!.id;
    return ids['ABEA001']!;
  });
  await addUser('maria', 'manager');
  await addUser('sara', 'salesman');
  for (const u of ['maria', 'sara']) await login(u);
  const supplier = async (code: string, name: string) =>
    (
      await send('POST', '/api/purchasing/suppliers', 'maria', {
        code,
        name,
        contactPerson: null,
        phones: [],
        address: null,
        termsDays: null,
        labelAbbr: null,
      })
    ).json<{ id: string }>().id;
  naveed = await supplier('0210', 'Naveed Glass');
  bilal = await supplier('0311', 'Bilal Autos');
  // In the order they are posted: GR000001 (20 Oct), GR000002 (3 Nov), GR000003 (5 Nov, then cancelled).
  await receipt(bilal, 'BA-12', '2026-10-20', 30000);
  nov3 = await receipt(naveed, 'NT-778', '2026-11-03', 125000);
  const cancelled = await receipt(bilal, 'BA-40', '2026-11-05', 10000);
  expect(
    (await send('POST', `/api/purchasing/receipts/${cancelled}/cancel`, 'maria', { reason: 'Wrong bill' }))
      .statusCode,
  ).toBe(200);
  // A draft from August: unfinished work, listed whatever the dates.
  await receipt(naveed, 'NT-990', '2026-08-01', 5000, false);
  // Returns: PR000001 on 6 Nov from GR000002; a draft from July.
  await purchaseReturn(nov3, '2026-11-06');
  await purchaseReturn(nov3, '2026-07-10', false);
});

afterAll(async () => {
  await pool?.end();
  await db?.drop();
});

describe('the goods receipts list (W2-44 part D, D-154)', () => {
  it('opens on This month with the drafts first, whatever their dates; the cancelled one marked', async () => {
    const list = await receipts();
    expect(list).toMatchObject({ from: '2026-11-01', to: '2026-11-30', money: { currency: 'PKR' } });
    expect(numbers(list.receipts)).toEqual(['draft NT-990', 'GR000003', 'GR000002']);
    expect(list.receipts[1]).toMatchObject({ supplierName: 'Bilal Autos', billNo: 'BA-40', cancelled: true });
    // The posted ones that stand: a draft isn't final and a cancelled one is undone.
    expect(list.total).toEqual({ count: 1, amount: 250000 });
  });

  it('takes other dates, up to 92 days', async () => {
    expect(numbers((await receipts('?from=2026-10-01&to=2026-10-31')).receipts)).toEqual([
      'draft NT-990',
      'GR000001',
    ]);
    expect(numbers((await receipts('?preset=lastMonth')).receipts)).toEqual(['draft NT-990', 'GR000001']);
    const long = await send('GET', '/api/purchasing/receipts?from=2026-07-01&to=2026-11-06', 'maria');
    expect(long.statusCode).toBe(400);
    expect(long.json()).toEqual({ error: 'range_too_long' });
  });

  it("finds by the number, the supplier's bill number or the supplier's name, in any case", async () => {
    const all = '&from=2026-09-01&to=2026-11-30';
    expect(numbers((await receipts(`?q=gr000002${all}`)).receipts)).toEqual(['GR000002']);
    expect(numbers((await receipts(`?q=nt-7${all}`)).receipts)).toEqual(['GR000002']);
    expect(numbers((await receipts(`?q=BILAL${all}`)).receipts)).toEqual(['GR000003', 'GR000001']);
    expect(numbers((await receipts(`?q=990${all}`)).receipts)).toEqual(['draft NT-990']);
    // A % or _ is itself, not a wildcard.
    expect((await receipts(`?q=%25${all}`)).receipts).toEqual([]);
  });

  it('filters by supplier and by status: draft, posted (standing) or cancelled', async () => {
    expect(numbers((await receipts(`?supplier=${naveed}`)).receipts)).toEqual(['draft NT-990', 'GR000002']);
    expect(numbers((await receipts('?status=draft')).receipts)).toEqual(['draft NT-990']);
    expect(numbers((await receipts('?status=posted')).receipts)).toEqual(['GR000002']);
    expect(numbers((await receipts('?status=cancelled')).receipts)).toEqual(['GR000003']);
    for (const bad of ['?status=void', '?supplier=nobody'])
      expect((await send('GET', `/api/purchasing/receipts${bad}`, 'maria')).statusCode).toBe(400);
  });

  it('downloads as CSV, every row the screen lists', async () => {
    const res = await send('GET', '/api/purchasing/receipts?format=csv', 'maria');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toContain('receipts-2026-11-01-2026-11-30.csv');
    const lines = res.body.trim().split(/\r?\n/);
    expect(lines[0]).toBe('number,status,supplier,date,bill_no,amount,cancelled');
    expect(lines).toHaveLength(4);
    expect(lines[2]).toContain('GR000003');
  });

  it('is not for a salesman', async () => {
    expect((await send('GET', '/api/purchasing/receipts', 'sara')).statusCode).toBe(403);
  });
});

describe('the purchase returns list (W2-44 part D, D-154)', () => {
  it('opens on This month with the drafts first, and counts the posted ones', async () => {
    const list = await returns();
    expect(list).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(list.returns.map((r) => r.number ?? 'draft')).toEqual(['draft', 'PR000001']);
    expect(list.returns[1]).toMatchObject({ supplierName: 'Naveed Glass', date: '2026-11-06' });
    expect(list.total).toEqual({ count: 1, amount: 125000 });
  });

  it('searches, filters and downloads as the receipts do', async () => {
    expect((await returns('?q=pr0000')).returns.map((r) => r.number)).toEqual(['PR000001']);
    expect((await returns('?q=naveed&status=posted')).returns.map((r) => r.number)).toEqual(['PR000001']);
    expect((await returns(`?supplier=${bilal}`)).returns).toEqual([]);
    expect((await returns('?status=draft')).returns.map((r) => r.date)).toEqual(['2026-07-10']);
    expect((await returns('?from=2026-10-01&to=2026-10-31')).returns.map((r) => r.number ?? 'draft')).toEqual(
      ['draft'],
    );
    const res = await send('GET', '/api/purchasing/returns?format=csv', 'maria');
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.body.trim().split(/\r?\n/)[0]).toBe('number,status,supplier,date,amount,cancelled');
  });
});
