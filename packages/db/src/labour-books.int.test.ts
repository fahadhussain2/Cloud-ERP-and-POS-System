import { readFileSync } from 'node:fs';

import { TenantSpec } from '@erp/contracts';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { MIGRATIONS_DIR } from './migrate';
import { setupTenant } from './setup/tenant';
import { createTestDatabase, type TestDatabase } from './testing/database';

// Migration 0033 (W2-39, D-149) gives every existing tenant 2150 Labour payable (fitters) under 2000 Liabilities, with
// the LABOUR_PAYABLE role, and gives the template Manager the three labour permissions (owner answer 3; the Owner's
// `*` covers them). It runs as the migration role under forced RLS. A tenant made before 0033 is one without 2150 and
// without the permissions: made here by taking them away as the superuser. Running it twice changes nothing.

let db: TestDatabase;
let admin: pg.Client;

const STATEMENTS = /-- BEGIN labour-books\n([\s\S]*?)-- END labour-books/.exec(
  readFileSync(`${MIGRATIONS_DIR}/0033_labour_charges.sql`, 'utf8').replaceAll('\r\n', '\n'),
)![1]!;
const LABOUR = ['pos.labour.over_limit', 'pos.return.labour', 'fitters.edit'];

beforeAll(async () => {
  db = await createTestDatabase();
  admin = new pg.Client({ connectionString: db.adminUrl });
  await admin.connect();
  for (const code of ['shop-a', 'shop-b'])
    await setupTenant(db.ownerUrl, TenantSpec.parse({ ...deluxSpec, code, name: code }), {
      ownerPasswordHash: 'hash',
      mustChangePassword: false,
    });
  // Accounts are never deleted: the shop's 2150 moved out of the way, with no role, as if it had never been made.
  await admin.query(
    "UPDATE erp.accounts SET code = '2199', name = 'Old', system_role = NULL WHERE code = '2150'",
  );
  for (const p of LABOUR)
    await admin.query('UPDATE erp.roles SET permissions = array_remove(permissions, $1)', [p]);
});

afterAll(async () => {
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

it('gives every tenant 2150 Labour payable with its role, and the template Manager the labour permissions', async () => {
  await run();
  await run();
  const accounts = await admin.query(
    `SELECT a.code, a.name, a.type, p.code AS parent, a.is_postable AS postable, a.system_role AS role
     FROM erp.accounts a JOIN erp.accounts p ON p.tenant_id = a.tenant_id AND p.id = a.parent_id
     WHERE a.code = '2150' ORDER BY a.tenant_id`,
  );
  expect(accounts.rows).toEqual(
    [0, 1].map(() => ({
      code: '2150',
      name: 'Labour payable (fitters)',
      type: 'liability',
      parent: '2000',
      postable: true,
      role: 'LABOUR_PAYABLE',
    })),
  );
  const roles = await admin.query<{ template: string; labour: string[] }>(
    `SELECT template_key AS template,
            array(SELECT p FROM unnest(permissions) p WHERE p = ANY ($1::text[]) ORDER BY p) AS labour
     FROM erp.roles WHERE template_key IS NOT NULL ORDER BY tenant_id, template_key COLLATE "C"`,
    [LABOUR],
  );
  expect(roles.rows).toEqual(
    [0, 1].flatMap(() => [
      { template: 'accountant', labour: [] },
      { template: 'cashier', labour: [] },
      { template: 'manager', labour: ['fitters.edit', 'pos.labour.over_limit', 'pos.return.labour'] },
      { template: 'owner', labour: [] },
      { template: 'purchaser', labour: [] },
      // Owner answer 2: every salesman adds Labour Charges with pos.sale.create; only the limit and refunds need more.
      { template: 'salesman', labour: [] },
    ]),
  );
});
