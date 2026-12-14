import { exportPublicKey, generateDeviceKey, signCanonical } from '@erp/contracts';
import { withTenant } from '@erp/db';
import { createTenant, createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import { ROLE_TEMPLATES } from '@erp/domain';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { hashPassword } from './auth/password';

// The cost price on the counter (W2-48 plan, D-157; sync spec §3): the `item_cost_prices` dataset, one row per item
// with a last purchase, with exactly its listed columns (never the average, the supplier or the stock value), under
// RLS, and by the change-feed cursor like every other dataset (rule 8). `item_costs` itself never leaves the server.

const SHOP = 'cost-shop';
const OTHER = 'cost-other';
const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';

let db: TestDatabase;
let pool: pg.Pool;
let tenant: string;
let other: string;
let token: string;
let otherToken: string;
const item: Record<string, string> = {};
const app = () => buildApp({ pool, now: () => new Date() });

const post = (url: string, payload: unknown, cookie?: string) =>
  app().inject({
    method: 'POST',
    url,
    headers: { origin: ORIGIN, host: HOST },
    payload: payload as Record<string, unknown>,
    ...(cookie ? { cookies: { erp_session: cookie } } : {}),
  });

async function owner(tenantId: string, shop: string) {
  const hash = await hashPassword(PASSWORD);
  await withTenant(pool, { tenantId }, async (_db, c) => {
    const u = await c.query<{ id: string }>(
      `INSERT INTO erp.users (tenant_id, username, full_name, email, password_hash)
       VALUES ($1, 'owner', 'Owner', 'owner@example.test', $2) RETURNING id`,
      [tenantId, hash],
    );
    const r = await c.query<{ id: string }>(
      `INSERT INTO erp.roles (tenant_id, name, template_key, permissions, limits)
       VALUES ($1, 'owner', 'owner', $2, $3) RETURNING id`,
      [tenantId, ROLE_TEMPLATES.owner.permissions, ROLE_TEMPLATES.owner.limits],
    );
    await c.query('INSERT INTO erp.user_roles (tenant_id, user_id, role_id) VALUES ($1, $2, $3)', [
      tenantId,
      u.rows[0]!.id,
      r.rows[0]!.id,
    ]);
  });
  const res = await post('/api/auth/login', { tenantCode: shop, username: 'owner', password: PASSWORD });
  const cookie = res.cookies.find((x) => x.name === 'erp_session')?.value;
  if (!cookie) throw new Error(`login failed: ${res.body}`);
  return cookie;
}

/** Enrolls a counter for `branchId` and returns its device token (W0-10 flow). */
async function counterToken(cookie: string, branchId: string, shop: string, tenantId: string) {
  const { code } = (await post('/api/devices/enrollment-codes', { branchId, kind: 'counter' }, cookie)).json<{
    code: string;
  }>();
  const keys = await generateDeviceKey();
  const publicKey = await exportPublicKey(keys.publicKey);
  const signature = await signCanonical(keys.privateKey, { tenantCode: shop, code, publicKey });
  const { deviceId } = (
    await post('/api/devices/enroll', { tenantCode: shop, code, publicKey, signature })
  ).json<{ deviceId: string }>();
  const { nonce } = (await post('/api/devices/challenge', { tenantId, deviceId })).json<{ nonce: string }>();
  const sig = await signCanonical(keys.privateKey, { tenantId, deviceId, nonce });
  const res = await post('/api/devices/token', { tenantId, deviceId, nonce, signature: sig });
  return res.json<{ accessToken: string }>().accessToken;
}

type PullBody = { changes: Record<string, Record<string, unknown>[]>; cursor: string; hasMore: boolean };
const request = (deviceToken: string, datasets: string, cursor?: string) =>
  app().inject({
    method: 'GET',
    url: `/api/sync/pull?datasets=${datasets}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    headers: { authorization: `Device ${deviceToken}` },
  });
const pull = async (deviceToken: string, datasets: string, cursor?: string) => {
  const res = await request(deviceToken, datasets, cursor);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<PullBody>();
};

const BOUGHT = '2026-11-28T10:15:00.000Z';

/** As posting does after a goods receipt (tests may set up ledger rows on purpose). */
const costPrice = (c: pg.ClientBase, tenantId: string, itemId: string, cost: number) =>
  c.query(
    `INSERT INTO erp.item_cost_prices (tenant_id, item_id, cost_price, bought_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (tenant_id, item_id) DO UPDATE SET cost_price = EXCLUDED.cost_price`,
    [tenantId, itemId, cost, BOUGHT],
  );

const branch = async (c: pg.ClientBase, tenantId: string) =>
  (
    await c.query<{ id: string }>(
      "INSERT INTO erp.branches (tenant_id, code, name) VALUES ($1, 'MAIN', 'Main') RETURNING id",
      [tenantId],
    )
  ).rows[0]!.id;

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  tenant = await createTenant(db.ownerUrl, 'Cost Shop', SHOP);
  other = await createTenant(db.ownerUrl, 'Other Shop', OTHER);
  const [main, otherMain] = await Promise.all([
    withTenant(pool, { tenantId: tenant }, async (_db, c) => {
      const b = await branch(c, tenant);
      Object.assign(
        item,
        await seedCatalog(c, tenant, [
          { code: 'PAD001', name: 'BRAKE PADS FRONT', category: 'BRPD', prices: { RETAIL: 450000 } },
          { code: 'NEW001', name: 'NEVER BOUGHT', category: 'BRPD', prices: { RETAIL: 100000 } },
        ]),
      );
      await costPrice(c, tenant, item['PAD001']!, 385000);
      // The average and the stock value stay on the server.
      await c.query(
        `INSERT INTO erp.item_costs (tenant_id, item_id, avg_cost, on_hand, last_cost, last_receipt_at)
         VALUES ($1, $2, 380000, 18, 385000, $3)`,
        [tenant, item['PAD001'], BOUGHT],
      );
      return b;
    }),
    withTenant(pool, { tenantId: other }, async (_db, c) => {
      const b = await branch(c, other);
      const ids = await seedCatalog(c, other, [
        { code: 'ZZZ001', name: 'OTHER SHOP ITEM', category: 'ZZZ', prices: { RETAIL: 100 } },
      ]);
      await costPrice(c, other, ids['ZZZ001']!, 70);
      return b;
    }),
  ]);
  token = await counterToken(await owner(tenant, SHOP), main, SHOP, tenant);
  otherToken = await counterToken(await owner(other, OTHER), otherMain, OTHER, other);
});

afterAll(async () => {
  await pool?.end();
  await db?.drop();
});

describe('the cost price on the counter (W2-48)', () => {
  it('sends each bought item’s cost price and date, with only the listed columns', async () => {
    const rows = (await pull(token, 'item_cost_prices')).changes['item_cost_prices']!;
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!).sort()).toEqual([
      'bought_at',
      'cost_price',
      'deleted_at',
      'item_id',
      'row_version',
    ]);
    expect(rows[0]).toMatchObject({ item_id: item['PAD001'], cost_price: '385000', deleted_at: null });
    expect(Date.parse(String(rows[0]!['bought_at']))).toBe(Date.parse(BOUGHT));
  });

  it('brings a changed cost price in the next pull from the last cursor, and nothing else', async () => {
    const first = await pull(token, 'item_cost_prices');
    // As posting a later receipt at a new price does, in its own transaction.
    await withTenant(pool, { tenantId: tenant }, (_db, c) => costPrice(c, tenant, item['PAD001']!, 390000));
    const next = await pull(token, 'item_cost_prices', first.cursor);
    expect(next.changes['item_cost_prices']).toEqual([
      expect.objectContaining({ item_id: item['PAD001'], cost_price: '390000' }),
    ]);
  });

  it("never sends another shop's cost prices", async () => {
    const theirs = (await pull(otherToken, 'item_cost_prices')).changes['item_cost_prices']!;
    expect(theirs.map((r) => r['cost_price'])).toEqual(['70']);
  });

  it('still never sends `item_costs`: the average, on-hand and supplier stay on the server', async () => {
    const res = await request(token, 'item_costs');
    expect(res.json()).toEqual({ error: 'unknown_dataset' });
  });
});
