import { readFileSync } from 'node:fs';

import { TenantSpec } from '@erp/contracts';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { MIGRATIONS_DIR } from './migrate';
import { setupTenant } from './setup/tenant';
import { createTestDatabase, type TestDatabase } from './testing/database';

// Migration 0038 gives sales.return.correct to every existing tenant's Manager role made from the template (W2-54,
// D-164, answer 2), as the migration role under the roles' forced RLS. A tenant made before 0038 is one whose roles
// lack it: made here by taking it away as the superuser. The Purchaser, the other templates and a role made by hand
// keep what they have.

let db: TestDatabase;
let admin: pg.Client;

const STATEMENTS = /-- BEGIN return-correct\n([\s\S]*?)-- END return-correct/.exec(
  readFileSync(`${MIGRATIONS_DIR}/0038_return_correction.sql`, 'utf8').replaceAll('\r\n', '\n'),
)![1]!;

beforeAll(async () => {
  db = await createTestDatabase();
  admin = new pg.Client({ connectionString: db.adminUrl });
  await admin.connect();
  for (const code of ['shop-a', 'shop-b'])
    await setupTenant(db.ownerUrl, TenantSpec.parse({ ...deluxSpec, code, name: code }), {
      ownerPasswordHash: 'hash',
      mustChangePassword: false,
    });
  await admin.query(`UPDATE erp.roles SET permissions = array_remove(permissions, 'sales.return.correct')`);
  await admin.query(
    `INSERT INTO erp.roles (tenant_id, name, template_key, permissions, limits)
     SELECT tenant_id, 'Counter lead', NULL, ARRAY['pos.sale.create'], limits FROM erp.roles
     WHERE template_key = 'manager'`,
  );
});

afterAll(async () => {
  await admin?.end();
  await db?.drop();
});

it("gives sales.return.correct to every tenant's template Manager only, under forced RLS", async () => {
  const connecting = async () =>
    (
      await admin.query<{ template: string | null; connect: boolean }>(
        `SELECT coalesce(template_key, name) AS template, 'sales.return.correct' = ANY (permissions) AS connect
         FROM erp.roles ORDER BY tenant_id, coalesce(template_key, name) COLLATE "C"`,
      )
    ).rows;
  expect((await connecting()).every((r) => !r.connect)).toBe(true);
  const owner = new pg.Client({ connectionString: db.ownerUrl });
  await owner.connect();
  try {
    await owner.query('BEGIN');
    await owner.query(STATEMENTS);
    await owner.query('COMMIT');
  } finally {
    await owner.end();
  }
  expect(await connecting()).toEqual(
    [0, 1].flatMap(() => [
      { template: 'Counter lead', connect: false },
      { template: 'accountant', connect: false },
      { template: 'cashier', connect: false },
      { template: 'manager', connect: true },
      // The Owner's `*` already covers it.
      { template: 'owner', connect: false },
      // Only the owner and managers correct returns.
      { template: 'purchaser', connect: false },
      { template: 'salesman', connect: false },
    ]),
  );
});
