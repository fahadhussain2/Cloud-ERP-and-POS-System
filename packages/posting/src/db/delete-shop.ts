import pg from 'pg';

import { DOCUMENT_TABLES } from './wipe';

// Deleting a shop that never went live (W2-36, D-147). The pilot wipe (D-101) removes the books and the counters and
// keeps the masters, staff and settings; this removes what's left, so nothing of the shop remains and its code is free.
// As erp_owner, in one transaction. Refused once the shop is live (its books are kept whatever happens), while any
// book or counter is left (run the wipe first: it holds the guards for unsynced counters, rule 9), and unless the
// confirmation is `delete <code>`. The shop's own audit log goes with it: its rows must point at a shop that exists.

export class DeleteRefused extends Error {
  constructor(
    readonly code: 'confirm' | 'live' | 'has_documents' | 'has_counters',
    readonly detail: string[] = [],
  ) {
    super(
      {
        confirm: 'refused: type "delete <shop>" to confirm',
        live: 'refused: the shop is live',
        has_documents: `refused: documents or ledgers are left (${detail.join(', ')}); run wipe-pilot first`,
        has_counters: `refused: counters are left (${detail.join(', ')}); run wipe-pilot first`,
      }[code],
    );
  }
}

export interface DeleteReport {
  tenantId: string;
  code: string;
  /** Rows removed per table. */
  removed: Record<string, number>;
  at: Date;
}

/** posting_state is the posting lock's row, not a book: the wipe and a posting check may leave one behind. */
const BOOKS = DOCUMENT_TABLES.filter((t) => t !== 'posting_state');

interface Table {
  name: string;
  column: string;
}

/**
 * Every base table of schema erp, children first: a table comes before every table it points at, so each delete
 * leaves nothing pointing at a removed row. Tables that point at each other (a voided bill and its void) form one
 * group, removed by one statement, since foreign keys are checked at the end of a statement.
 */
async function deletionOrder(c: pg.ClientBase): Promise<Table[][]> {
  const tables = (
    await c.query<{ name: string }>(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'erp' AND table_type = 'BASE TABLE' ORDER BY 1",
    )
  ).rows.map((r) => r.name);
  const columns = new Set(
    (
      await c.query<{ name: string }>(
        "SELECT table_name AS name FROM information_schema.columns WHERE table_schema = 'erp' AND column_name = 'tenant_id'",
      )
    ).rows.map((r) => r.name),
  );
  const missing = tables.filter((t) => t !== 'tenants' && !columns.has(t));
  if (missing.length) throw new Error(`tables without tenant_id: ${missing.join(', ')}`);
  const edges = (
    await c.query<{ child: string; parent: string }>(
      `SELECT DISTINCT ch.relname AS child, pa.relname AS parent FROM pg_constraint k
       JOIN pg_class ch ON ch.oid = k.conrelid JOIN pg_class pa ON pa.oid = k.confrelid
       WHERE k.contype = 'f' AND k.connamespace = 'erp'::regnamespace
         AND pa.relnamespace = 'erp'::regnamespace AND ch.relname <> pa.relname`,
    )
  ).rows;
  const parents = new Map(tables.map((t) => [t, [] as string[]]));
  for (const e of edges) parents.get(e.child)?.push(e.parent);

  // Tarjan's strongly connected components: each component comes out after every component it points at (parents
  // first), so the reversed list is children first.
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const groups: string[][] = [];
  let next = 0;
  const visit = (t: string) => {
    index.set(t, next);
    low.set(t, next);
    next++;
    stack.push(t);
    onStack.add(t);
    for (const p of parents.get(t) ?? []) {
      if (!index.has(p)) {
        visit(p);
        low.set(t, Math.min(low.get(t)!, low.get(p)!));
      } else if (onStack.has(p)) low.set(t, Math.min(low.get(t)!, index.get(p)!));
    }
    if (low.get(t) === index.get(t)) {
      const group: string[] = [];
      let x: string;
      do {
        x = stack.pop()!;
        onStack.delete(x);
        group.push(x);
      } while (x !== t);
      groups.push(group.sort());
    }
  };
  for (const t of tables) if (!index.has(t)) visit(t);
  return groups
    .reverse()
    .map((g) => g.map((name) => ({ name, column: name === 'tenants' ? 'id' : 'tenant_id' })));
}

export async function deleteShop(
  ownerUrl: string,
  opts: { code: string; confirm: string; now: Date },
): Promise<DeleteReport> {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    await c.query('BEGIN');
    // Disabling triggers locks each table; never wait long behind the apps (run it after shop hours).
    await c.query("SET LOCAL lock_timeout = '10s'");
    const found = await c.query<{ tenant_id: string }>(
      'SELECT tenant_id FROM erp.tenant_directory WHERE code = $1',
      [opts.code],
    );
    const tenantId = found.rows[0]?.tenant_id;
    if (!tenantId) throw new Error(`no shop ${opts.code}`);
    if (opts.confirm !== `delete ${opts.code}`) throw new DeleteRefused('confirm');
    await c.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', '', true)", [
      tenantId,
    ]);
    const live = await c.query(
      'SELECT 1 FROM erp.tenants WHERE id = $1 AND go_live_at IS NOT NULL FOR UPDATE',
      [tenantId],
    );
    if (live.rowCount) throw new DeleteRefused('live');

    const left: string[] = [];
    for (const table of BOOKS) {
      const r = await c.query(`SELECT 1 FROM erp.${table} WHERE tenant_id = $1 LIMIT 1`, [tenantId]);
      if (r.rowCount) left.push(table);
    }
    for (const [table, where] of [
      ['stock_balances', 'qty <> 0'],
      ['party_balances', 'balance <> 0'],
      ['item_floors', 'deleted_at IS NULL'],
      ['item_cost_prices', 'deleted_at IS NULL'],
    ] as const) {
      const r = await c.query(`SELECT 1 FROM erp.${table} WHERE tenant_id = $1 AND ${where} LIMIT 1`, [
        tenantId,
      ]);
      if (r.rowCount) left.push(table);
    }
    if (left.length) throw new DeleteRefused('has_documents', left);
    const counters = await c.query<{ code: string }>(
      'SELECT code FROM erp.devices WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY code',
      [tenantId],
    );
    if (counters.rowCount)
      throw new DeleteRefused(
        'has_counters',
        counters.rows.map((r) => r.code),
      );

    // The triggers that refuse deletes (synced tables, posted documents, the append-only audit log) and the audit
    // triggers that would log each delete are switched off for this transaction only, then on again before the commit.
    const triggers = (
      await c.query<{ table: string; name: string }>(
        `SELECT cl.relname AS table, t.tgname AS name FROM pg_trigger t
         JOIN pg_class cl ON cl.oid = t.tgrelid
         WHERE cl.relnamespace = 'erp'::regnamespace AND NOT t.tgisinternal AND t.tgenabled = 'O'
         ORDER BY 1, 2`,
      )
    ).rows;
    for (const t of triggers) await c.query(`ALTER TABLE erp.${t.table} DISABLE TRIGGER "${t.name}"`);

    const removed: Record<string, number> = {};
    for (const group of await deletionOrder(c)) {
      if (group.length === 1) {
        const { name, column } = group[0]!;
        removed[name] =
          (await c.query(`DELETE FROM erp.${name} WHERE ${column} = $1`, [tenantId])).rowCount ?? 0;
        continue;
      }
      // Tables that point at each other: one statement, the foreign keys checked at its end.
      const parts = group.map(
        (t, i) => `d${i} AS (DELETE FROM erp.${t.name} WHERE ${t.column} = $1 RETURNING 1)`,
      );
      const counts = group.map((_, i) => `(SELECT count(*) FROM d${i}) AS n${i}`);
      const r = await c.query<Record<string, string>>(
        `WITH ${parts.join(', ')} SELECT ${counts.join(', ')}`,
        [tenantId],
      );
      group.forEach((t, i) => (removed[t.name] = Number(r.rows[0]![`n${i}`])));
    }

    for (const t of triggers) await c.query(`ALTER TABLE erp.${t.table} ENABLE TRIGGER "${t.name}"`);
    await c.query('COMMIT');
    return { tenantId, code: opts.code, removed, at: opts.now };
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await c.end();
  }
}
