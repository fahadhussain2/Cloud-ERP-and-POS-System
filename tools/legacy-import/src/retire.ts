import { withTenant } from '@erp/db';
import pg from 'pg';

import type { Mapping } from './transform/mapping';

// The legacy "bank customers" on a shop that already has them (W2-23 plan part A, D-131): erp_dev, staging and the
// pilot were loaded before the mapping listed them as bankPartners. Each one still active is set inactive, so the
// counter can't sell to it on account; nothing is deleted and its history stays. Audited by the parties' own trigger,
// with this step's name as the request. Running it again changes nothing.

export interface RetireOptions {
  /** The shop's database as the app role, under RLS like the import (D-085). */
  appUrl: string;
  tenantCode: string;
  mapping: Mapping;
}

export interface RetireResult {
  /** Set inactive by this run. */
  retired: string[];
  /** Inactive already. */
  already: string[];
  /** Listed in the mapping, not in the shop. */
  missing: string[];
}

export const RETIRE_REQUEST = 'legacy-import retire-bank-parties';

export async function retireBankParties(opts: RetireOptions): Promise<RetireResult> {
  const codes = [...opts.mapping.bankPartners].sort();
  const pool = new pg.Pool({ connectionString: opts.appUrl, max: 1 });
  try {
    const dir = await pool.query<{ tenant_id: string }>(
      'SELECT tenant_id FROM erp.tenant_directory WHERE code = $1',
      [opts.tenantCode],
    );
    const tenantId = dir.rows[0]?.tenant_id;
    if (!tenantId) throw new Error(`no shop ${opts.tenantCode}`);
    return await withTenant(pool, { tenantId, requestId: RETIRE_REQUEST }, async (_db, c) => {
      const found = new Map(
        (
          await c.query<{ code: string; status: string }>(
            'SELECT code, status FROM erp.parties WHERE code = ANY($1::text[]) AND deleted_at IS NULL FOR UPDATE',
            [codes],
          )
        ).rows.map((r) => [r.code, r.status]),
      );
      const retired = codes.filter((c) => found.get(c) === 'active');
      if (retired.length > 0)
        await c.query("UPDATE erp.parties SET status = 'inactive' WHERE code = ANY($1::text[])", [retired]);
      return {
        retired,
        already: codes.filter((c) => found.has(c) && found.get(c) !== 'active'),
        missing: codes.filter((c) => !found.has(c)),
      };
    });
  } finally {
    await pool.end();
  }
}
