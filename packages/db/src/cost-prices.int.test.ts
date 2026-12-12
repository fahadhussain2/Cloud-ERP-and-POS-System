import { readFileSync } from 'node:fs';

import { TenantSpec } from '@erp/contracts';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { MIGRATIONS_DIR } from './migrate';
import { setupTenant } from './setup/tenant';
import { withTenant } from './tenant';
import { seedCatalog } from './testing/catalog';
import { createTestDatabase, type TestDatabase } from './testing/database';

// Migration 0034 (W2-48, D-157) gives every existing role of every shop `pos.cost.view`, the cost price on the counter
// (owner answer 6: every role; the Owner's `*` already covers it), and fills `item_cost_prices` from each item's last
// purchase in `item_costs`, so the counters get the cost prices of the stock already received. It runs as the
// migration role under forced RLS. A shop made before 0034 is one whose roles lack the permission and with no cost
// prices: made here by taking them away as the superuser. Running it twice changes nothing.

let db: TestDatabase;
let admin: pg.Client;
let pool: pg.Pool;
const tenants: string[] = [];
const items: Record<string, string>[] = [];
const BOUGHT = '2026-11-28T10:15:00.000Z';

const STATEMENTS = /-- BEGIN cost-prices\n([\s\S]*?)-- END cost-prices/.exec(
  readFileSync(`${MIGRATIONS_DIR}/0034_item_cost_prices.sql`, 'utf8').replaceAll('\r\n', '\n'),
)![1]!;

beforeAll(async () => {
  db = await createTestDatabase();
  admin = new pg.Client({ connectionString: db.adminUrl });
  await admin.connect();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 2 });
  for (const code of ['shop-a', 'shop-b']) {
    const { tenantId } = await setupTenant(
      db.ownerUrl,
      TenantSpec.parse({ ...deluxSpec, code, name: code }),
      {
        ownerPasswordHash: 'hash',
        mustChangePassword: false,
      },
    );
    tenants.push(tenantId);
    items.push(
      await withTenant(pool, { tenantId }, (_db, c) =>
        seedCatalog(c, tenantId, [
          { code: 'PAD001', name: 'BRAKE PADS FRONT', category: 'BRPD' },
          { code: 'NEW001', name: 'NEVER BOUGHT', category: 'BRPD' },
        ]),
      ),
    );
  }
  // A shop's own role, made in the back office: it gets the permission too (answer 6: every role).
  await admin.query(
    `INSERT INTO erp.roles (tenant_id, name, permissions, limits)
     VALUES ($1, 'Helper', ARRAY['pos.sale.create'], '{"maxDiscountBp":0,"voidWindow":"none"}')`,
    [tenants[0]],
  );
  await admin.query("UPDATE erp.roles SET permissions = array_remove(permissions, 'pos.cost.view')");
  // PAD001 was bought (a last purchase); NEW001 has an average from an opening but no purchase.
  for (const [i, t] of tenants.entries()) {
    await admin.query(
      `INSERT INTO erp.item_costs (tenant_id, item_id, avg_cost, on_hand, last_cost, last_receipt_at)
       VALUES ($1, $2, 380000, 6, $3, $4), ($1, $5, 120000, 2, NULL, NULL)`,
      [t, items[i]!['PAD001'], 385000 + i, BOUGHT, items[i]!['NEW001']],
    );
  }
  await admin.query('DELETE FROM erp.item_cost_prices');
});

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await db?.drop();
});

const run = async () => {
  const owner = new pg.Client({ connectionString: db.ownerUrl });
  await owner.connect();
  try {
    await owner.query('BEGIN');
    await owner.query(STATEMENTS);
    await owner.query('COMMIT');
  } finally {
    await owner.end();
  }
};

it("gives every role of every shop the counter's cost price, and fills the cost prices from the last purchases", async () => {
  await run();
  await run();
  const roles = await admin.query<{ name: string; star: boolean; n: number }>(
    `SELECT name, '*' = ANY (permissions) AS star,
            cardinality(array_positions(permissions, 'pos.cost.view')) AS n
     FROM erp.roles ORDER BY tenant_id, name COLLATE "C"`,
  );
  expect(roles.rows.length).toBeGreaterThan(6);
  for (const r of roles.rows)
    // The Owner's `*` covers it; every other role holds it exactly once.
    expect(r, r.name).toMatchObject(r.star ? { n: 0 } : { n: 1 });
  expect(roles.rows.some((r) => r.name === 'Helper' && r.n === 1)).toBe(true);

  const prices = await admin.query<{ tenant: string; item: string; cost: string; at: Date }>(
    `SELECT tenant_id AS tenant, item_id AS item, cost_price::text AS cost, bought_at AS at
     FROM erp.item_cost_prices WHERE deleted_at IS NULL ORDER BY cost_price`,
  );
  expect(prices.rows).toEqual(
    tenants.map((t, i) => ({
      tenant: t,
      item: items[i]!['PAD001'],
      cost: String(385000 + i),
      at: new Date(BOUGHT),
    })),
  );
  // Synced like every counter table (rule 8): each row has its change-feed position.
  const feed = await admin.query(
    'SELECT 1 FROM erp.item_cost_prices WHERE txid IS NULL OR row_version IS NULL',
  );
  expect(feed.rowCount).toBe(0);
});
