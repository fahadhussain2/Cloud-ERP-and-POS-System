import { readFileSync } from 'node:fs';

import { TenantSpec } from '@erp/contracts';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { MIGRATIONS_DIR } from './migrate';
import { setupTenant } from './setup/tenant';
import { createTestDatabase, type TestDatabase } from './testing/database';

// A bank on each payment (W2-23 part B, D-131). Migration 0027 adds erp.payment_method_banks (the banks a method takes
// money into, in order) and seeds one row per method that has a bank, from payment_methods.bank_account_id; it gives
// every stored sale payment and collection its method's bank of today. It runs as the migration role under forced
// RLS, so it must still reach every tenant: a tenant made before 0027 is one with neither, made here by taking them
// away as the superuser. The table itself is a tenant table with forced RLS, synced and audited.

let db: TestDatabase;
let admin: pg.Client;
const tenants: string[] = [];

const BACKFILL = /-- BEGIN payment-banks\n([\s\S]*?)-- END payment-banks/.exec(
  readFileSync(`${MIGRATIONS_DIR}/0027_payment_method_banks.sql`, 'utf8').replaceAll('\r\n', '\n'),
)![1]!;

const links = async () =>
  (
    await admin.query<{ tenant: number; method: string; bank: string; sort: number; active: boolean }>(
      `SELECT array_position($1::uuid[], l.tenant_id) AS tenant, m.code AS method, b.code AS bank, l.sort,
         l.is_active AS active
       FROM erp.payment_method_banks l JOIN erp.payment_methods m ON m.id = l.payment_method_id
       JOIN erp.bank_accounts b ON b.id = l.bank_account_id ORDER BY 1, m.code, l.sort`,
      [tenants],
    )
  ).rows;

beforeAll(async () => {
  db = await createTestDatabase();
  admin = new pg.Client({ connectionString: db.adminUrl });
  await admin.connect();
  for (const code of ['bank-a', 'bank-b'])
    tenants.push(
      (
        await setupTenant(db.ownerUrl, TenantSpec.parse({ ...deluxSpec, code, name: code }), {
          ownerPasswordHash: 'hash',
          mustChangePassword: false,
        })
      ).tenantId,
    );
});

afterAll(async () => {
  await admin?.end();
  await db?.drop();
});

// Delux's methods with a bank (infra/db/tenants/delux.json): each one its single bank, first.
const DELUX_LINKS = [
  { method: 'bank_transfer', bank: 'hbl', sort: 1, active: true },
  { method: 'card', bank: 'card', sort: 1, active: true },
  { method: 'easypaisa', bank: 'easypaisa', sort: 1, active: true },
  { method: 'jazzcash', bank: 'jazzcash', sort: 1, active: true },
  { method: 'raast', bank: 'hbl', sort: 1, active: true },
];

describe('the banks a payment method takes (W2-23)', () => {
  it('a new tenant: the setup links each method to its bank, first; cash and on account take none', async () => {
    expect(await links()).toEqual([1, 2].flatMap((tenant) => DELUX_LINKS.map((l) => ({ tenant, ...l }))));
  });

  it('is a tenant table with forced RLS, synced and audited', async () => {
    const { rows } = await admin.query<{ forced: boolean; triggers: string[] }>(
      `SELECT c.relforcerowsecurity AS forced,
         array(SELECT t.tgname::text FROM pg_trigger t WHERE t.tgrelid = c.oid AND NOT t.tgisinternal ORDER BY 1)
           AS triggers
       FROM pg_class c WHERE c.oid = 'erp.payment_method_banks'::regclass`,
    );
    expect(rows[0]!.forced).toBe(true);
    expect(rows[0]!.triggers.length).toBeGreaterThanOrEqual(3);
    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    try {
      await app.query('BEGIN');
      await app.query("SELECT set_config('app.tenant_id', $1, true)", [tenants[0]]);
      const seen = await app.query<{ tenant_id: string }>(
        'SELECT DISTINCT tenant_id FROM erp.payment_method_banks',
      );
      expect(seen.rows).toEqual([{ tenant_id: tenants[0] }]);
      await app.query('ROLLBACK');
    } finally {
      await app.end();
    }
  });

  it('one bank once per method', async () => {
    await expect(
      admin.query(
        `INSERT INTO erp.payment_method_banks (tenant_id, payment_method_id, bank_account_id, sort)
         SELECT tenant_id, payment_method_id, bank_account_id, 2 FROM erp.payment_method_banks LIMIT 1`,
      ),
    ).rejects.toThrow(/unique|duplicate/i);
  });

  it('the backfill seeds every tenant as the migration role under forced RLS, and runs again harmlessly', async () => {
    // A synced table refuses a delete (it would never reach the counters): the superuser goes round its triggers.
    await admin.query('SET session_replication_role = replica');
    await admin.query('DELETE FROM erp.payment_method_banks');
    await admin.query('SET session_replication_role = origin');
    expect(await links()).toEqual([]);
    const owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    try {
      for (let run = 0; run < 2; run += 1) {
        await owner.query('BEGIN');
        await owner.query(BACKFILL);
        await owner.query('COMMIT');
      }
    } finally {
      await owner.end();
    }
    expect(await links()).toEqual([1, 2].flatMap((tenant) => DELUX_LINKS.map((l) => ({ tenant, ...l }))));
  });
});
