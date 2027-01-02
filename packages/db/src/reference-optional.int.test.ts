import { readFileSync } from 'node:fs';

import { TenantSpec } from '@erp/contracts';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { MIGRATIONS_DIR } from './migrate';
import { setupTenant } from './setup/tenant';
import { createTestDatabase, type TestDatabase } from './testing/database';

// A payment's reference is optional (W2-78, D-187). Migration 0043 turns payment_methods.requires_reference off for
// every shop, as the migration role under forced RLS, and the counters must pull the change: each row it changes gets a
// new row_version and txid (rule 8). A shop made before 0043 is one whose methods ask for it, made here as the
// superuser. It also lets a correction's transfer be stored without a reference.

let db: TestDatabase;
let admin: pg.Client;
const tenants: string[] = [];

const STATEMENTS = /-- BEGIN reference-optional\n([\s\S]*?)-- END reference-optional/.exec(
  readFileSync(`${MIGRATIONS_DIR}/0043_reference_optional.sql`, 'utf8').replaceAll('\r\n', '\n'),
)![1]!;

const methods = async () =>
  (
    await admin.query<{ tenant: number; code: string; asks: boolean; version: number; txid: string }>(
      `SELECT array_position($1::uuid[], tenant_id) AS tenant, code, requires_reference AS asks,
         row_version::float8 AS version, txid::text FROM erp.payment_methods ORDER BY 1, code`,
      [tenants],
    )
  ).rows;

beforeAll(async () => {
  db = await createTestDatabase();
  admin = new pg.Client({ connectionString: db.adminUrl });
  await admin.connect();
  for (const code of ['ref-a', 'ref-b'])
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

const runAgain = async () => {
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

describe('a payment’s reference is optional (W2-78, D-187)', () => {
  it('turns it off in every shop, and every counter pulls the methods it changed', async () => {
    await admin.query(
      `UPDATE erp.payment_methods SET requires_reference = true WHERE code NOT IN ('cash', 'on_account')`,
    );
    // A method taken away while a counter was offline still has bills to come.
    await admin.query(`UPDATE erp.payment_methods SET deleted_at = now() WHERE code = 'card'`);
    const before = await methods();
    expect(before.filter((m) => m.asks)).toHaveLength(10);

    await runAgain();

    const after = await methods();
    expect(after.filter((m) => m.asks)).toEqual([]);
    const last = Math.max(...before.map((m) => m.version));
    after.forEach((m, i) => {
      const was = before[i]!;
      if (was.asks) {
        expect(m.version, m.code).toBeGreaterThan(last);
        expect(m.txid, m.code).not.toBe(was.txid);
      } else expect(m, m.code).toEqual(was);
    });
  });

  it('run again it changes nothing', async () => {
    const before = await methods();
    await runAgain();
    expect(await methods()).toEqual(before);
  });

  // The table's own rules only: its documents and people don't matter here, so the superuser leaves them out.
  const answer = async (giveBack: string | null, reference: string | null) => {
    await admin.query('BEGIN');
    try {
      await admin.query('SET LOCAL session_replication_role = replica');
      await admin.query(
        `INSERT INTO erp.sales_correction_payments (tenant_id, document_id, line_no, method_id, amount, received,
           give_back, reference, answered_by_user_id)
         VALUES ($1, erp.uuid_v7(), 1, erp.uuid_v7(), 100, $2, $3, $4, erp.uuid_v7())`,
        [tenants[0], giveBack !== null, giveBack, reference],
      );
      return 'stored';
    } catch (e) {
      return (e as pg.DatabaseError).constraint;
    } finally {
      await admin.query('ROLLBACK');
    }
  };

  it('a correction stores a transfer with or without its reference, and a reference on nothing else', async () => {
    const refused = 'sales_correction_payments_reference_of_transfer';
    expect(await answer('transfer', 'FT-1')).toBe('stored');
    expect(await answer('transfer', null)).toBe('stored');
    expect(await answer('cash', null)).toBe('stored');
    expect(await answer('cash', 'FT-1')).toBe(refused);
    expect(await answer('on_account', 'FT-1')).toBe(refused);
    expect(await answer(null, 'FT-1')).toBe(refused);
    // Its neighbour, also unnamed in 0035, is still there: an answer "no" has nothing given back.
    const { rows } = await admin.query<{ rule: string }>(
      `SELECT pg_get_constraintdef(oid) AS rule FROM pg_constraint
       WHERE conrelid = 'erp.sales_correction_payments'::regclass AND contype = 'c' AND conname LIKE '%\\_check%'`,
    );
    expect(rows.map((r) => r.rule)).toContainEqual(
      expect.stringMatching(/received = \(give_back IS NOT NULL\)/),
    );
    expect(rows.map((r) => r.rule).filter((r) => r.includes('transfer') && r.includes('reference'))).toEqual(
      [],
    );
  });
});
