import {
  CreateFitterRequest,
  SalesSettings,
  UpdateFitterRequest,
  type FitterDetail,
  type FitterLookups,
  type FitterRow,
} from '@erp/contracts';
import { withTenant } from '@erp/db';
import { fittersToPay, money, type FitterLabour } from '@erp/domain';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type pg from 'pg';

import { requireAnyPermission, requirePermission } from '../auth/routes';
import { shopDay } from '../lock';
import { moneyOf } from '../reports/routes';

// Fitters and the Labour Charges limit in the back office (W2-39, D-149). A fitter fits a part outside the shop; his
// charge goes on the customer's bill and is his money (2150 Labour payable, kept per fitter on the party ledger), paid
// from a desk's drawer. Sales › Fitters: the owner and the manager keep the list (answer 3); each fitter's page shows
// his ledger. Settings › Sales settings: the owner sets the most Labour Charges a line takes without a manager's PIN
// (answer 5); counters get it on the shop row.

interface Deps {
  pool: pg.Pool;
  now: () => Date;
  requireAuth: preHandlerAsyncHookHandler;
}

/** A 201 answer, sent by `run` once the transaction has committed. */
class Created {
  constructor(readonly body: unknown) {}
}

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body['error']));
  }
}

type Client = pg.PoolClient;
type Row = Record<string, unknown>;

/** The shop's fitters: parties with a live fitter account. */
const FITTERS = `SELECT p.id, p.code, p.name, p.phones, p.status, p.notes, p.row_version::text AS rv
  FROM erp.parties p JOIN erp.fitter_accounts a ON a.party_id = p.id AND a.deleted_at IS NULL
  WHERE p.deleted_at IS NULL`;

export function registerFitters(scope: FastifyInstance, { pool, now, requireAuth }: Deps) {
  const edit = requirePermission(requireAuth, 'fitters.edit');
  const settings = requirePermission(requireAuth, 'admin.settings');
  const lookup = requireAnyPermission(requireAuth, ['fitters.edit', 'admin.settings']);

  const run = async (req: FastifyRequest, reply: FastifyReply, fn: (c: Client) => Promise<unknown>) => {
    try {
      const out = await withTenant(
        pool,
        { tenantId: req.auth!.tenantId, userId: req.auth!.userId, requestId: req.id },
        (_db, c) => fn(c),
      );
      return out instanceof Created ? reply.code(201).send(out.body) : out;
    } catch (err) {
      if (err instanceof Refusal) return reply.code(err.status).send(err.body);
      const e = err as { code?: string; constraint?: string };
      if (e.code === '23505' && e.constraint === 'parties_tenant_id_code_key')
        return reply.code(409).send({ error: 'code_taken' });
      if (e.code === '23503' || e.code === '22P02') return reply.code(400).send({ error: 'invalid_request' });
      throw err;
    }
  };

  /**
   * Each fitter with what the shop owes him, what waits for a bill's cash, what can be paid now, today's jobs and
   * payments: the desk's figures (`fittersToPay`) from what the server holds, so every payment is synced.
   */
  async function rows(
    c: Client,
    only: string | null = null,
  ): Promise<(FitterRow & { notes: string | null; rv: string })[]> {
    const { today } = await shopDay(c, now());
    const fitters = (
      await c.query<Row>(`${FITTERS} AND ($1::uuid IS NULL OR p.id = $1) ORDER BY p.code`, [only])
    ).rows;
    const ids = fitters.map((f) => f['id'] as string);
    const balances = await c.query<{ party_id: string; balance: string }>(
      "SELECT party_id, balance::text FROM erp.party_balances WHERE role = 'fitter' AND party_id = ANY ($1)",
      [ids],
    );
    // Today's labour lines, and older ones whose bill's cash is still to reach a desk. A bill corrected in the back
    // office (W2-50, D-159) counts once: its correction's charge less the version it replaces, per fitter, so only
    // what the correction added waits for its cash, and a correction is no new job.
    const labour = await c.query<{
      fitter: string;
      document: string;
      amount: string;
      waiting: boolean;
      today: boolean;
      correction: boolean;
    }>(
      `WITH docs AS (
         SELECT d.id, d.replaces_id, d.status = 'finalized' AND d.handover_status = 'pending' AS waiting,
           d.business_date = $2 AS today
         FROM erp.sales_documents d
         WHERE d.business_date = $2 OR (d.status = 'finalized' AND d.handover_status = 'pending')
       ),
       lab AS (
         SELECT l.fitter_party_id AS fitter, d.id AS document, l.amount, d.waiting, d.today, d.replaces_id
         FROM erp.sales_labour_lines l JOIN docs d ON d.id = l.document_id
         WHERE l.fitter_party_id = ANY ($1)
         UNION ALL
         SELECT l.fitter_party_id, d.id, -l.amount, d.waiting, d.today, d.replaces_id
         FROM erp.sales_labour_lines l JOIN docs d ON d.replaces_id = l.document_id
         WHERE l.fitter_party_id = ANY ($1)
       )
       SELECT fitter, document, sum(amount)::text AS amount, bool_or(waiting) AS waiting, bool_or(today) AS today,
         bool_or(replaces_id IS NOT NULL) AS correction
       FROM lab GROUP BY fitter, document HAVING sum(amount) <> 0`,
      [ids, today],
    );
    // Today's payments, and what fitters paid back (W2-50), which is no payment.
    const paid = await c.query<{ fitter: string; amount: string; at: Date; back: boolean }>(
      `SELECT party_id AS fitter, amount::text, at_device AS at, kind = 'fitter_payback' AS back FROM erp.cash_movements
       WHERE kind IN ('fitter_payment', 'fitter_payback') AND duplicate_of_id IS NULL AND business_date = $2
         AND party_id = ANY ($1)`,
      [ids, today],
    );
    const lines: FitterLabour[] = labour.rows.map((l) => ({
      fitterId: l.fitter,
      documentId: l.document,
      amount: money(l.amount),
      waiting: l.waiting,
      correction: l.correction,
    }));
    const figures = new Map(
      fittersToPay({
        fitters: fitters.map((f) => ({
          partyId: f['id'] as string,
          code: f['code'] as string,
          name: f['name'] as string,
          active: f['status'] === 'active',
        })),
        balances: Object.fromEntries(balances.rows.map((b) => [b.party_id, money(b.balance)])),
        labour: lines,
        payments: paid.rows.map((p) => ({
          fitterId: p.fitter,
          amount: money(p.amount),
          at: p.at.toISOString(),
          synced: true,
          back: p.back,
        })),
      }).map((r) => [r.partyId, r]),
    );
    // Jobs are today's bills only; an older bill still waiting for its cash counts in `waiting`, not as a job.
    const jobs = new Map<string, Set<string>>();
    for (const l of labour.rows)
      if (l.today && !l.correction && Number(l.amount) > 0)
        (jobs.get(l.fitter) ?? jobs.set(l.fitter, new Set()).get(l.fitter)!).add(l.document);
    return fitters.map((f) => {
      const id = f['id'] as string;
      const r = figures.get(id);
      return {
        id,
        code: f['code'] as string,
        name: f['name'] as string,
        phones: (f['phones'] as string[] | null) ?? [],
        status: f['status'] as FitterRow['status'],
        owed: r?.owed ?? 0,
        waiting: r?.waiting ?? 0,
        payableNow: r?.payableNow ?? 0,
        jobs: jobs.get(id)?.size ?? 0,
        paidToday: r?.paidToday ?? 0,
        lastPaidAt: r?.lastPaidAt ?? null,
        notes: (f['notes'] as string | null) ?? null,
        rv: f['rv'] as string,
      };
    });
  }

  scope.get('/fitters/lookups', { preHandler: lookup }, async (req, reply) =>
    run(req, reply, async (c) => {
      const out: FitterLookups = { money: await moneyOf(c), today: (await shopDay(c, now())).today };
      return out;
    }),
  );

  scope.get('/fitters', { preHandler: edit }, async (req, reply) =>
    run(req, reply, async (c) => ({
      fitters: (await rows(c)).map((r): FitterRow => {
        const { notes, rv, ...row } = r;
        void notes;
        void rv;
        return row;
      }),
    })),
  );

  // A new fitter's code is suggested: one past the highest F number of any party, so a code is never handed out twice.
  scope.get('/fitters/next-code', { preHandler: edit }, async (req, reply) =>
    run(req, reply, async (c) => {
      const top = (
        await c.query<{ n: string | null }>(
          `SELECT max(substring(code FROM 2)::bigint)::text AS n FROM erp.parties WHERE code ~* '^F[0-9]{1,12}$'`,
        )
      ).rows[0]!.n;
      return { code: `F${String(Number(top ?? 0) + 1).padStart(2, '0')}` };
    }),
  );

  scope.get('/fitters/:id', { preHandler: edit }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return run(req, reply, async (c) => {
      const [f] = await rows(c, id);
      if (!f) throw new Refusal(404, { error: 'not_found' });
      const entries = await c.query<Row>(
        // Cash a fitter paid back (W2-50) is its own kind on the page, apart from a payment.
        `SELECT e.entry_date::text,
           CASE WHEN m.kind = 'fitter_payback' THEN 'fitter_payback' ELSE e.source_type END AS source_type,
           e.source_id, e.amount,
           coalesce(d.number, v.number, m.number, e.source_type) AS number
         FROM erp.party_ledger_entries e
         LEFT JOIN erp.sales_documents d ON e.source_type IN ('sale', 'sale_correction', 'return_correction') AND d.id = e.source_id
         LEFT JOIN erp.sales_voids v ON e.source_type = 'sales_void' AND v.id = e.source_id
         LEFT JOIN erp.cash_movements m ON e.source_type = 'cash_movement' AND m.id = e.source_id
         WHERE e.party_id = $1 AND e.role = 'fitter'
         ORDER BY e.entry_date, e.posting_seq, e.id`,
        [id],
      );
      let running = 0;
      const ledger = entries.rows.map((e) => {
        running += Number(e['amount']);
        return {
          entryDate: e['entry_date'] as string,
          kind: e['source_type'] as string,
          sourceId: e['source_id'] as string,
          number: e['number'] as string,
          amount: Number(e['amount']),
          balance: running,
        };
      });
      const { notes, rv, ...row } = f;
      const out: FitterDetail = { fitter: { ...row, notes, rowVersion: rv }, balance: running, ledger };
      return out;
    });
  });

  scope.post('/fitters', { preHandler: edit }, async (req, reply) => {
    const parsed = CreateFitterRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      if ((await c.query('SELECT 1 FROM erp.parties WHERE lower(code) = lower($1)', [b.code])).rowCount)
        throw new Refusal(409, { error: 'code_taken' });
      const { rows: made } = await c.query<{ id: string }>(
        `INSERT INTO erp.parties (tenant_id, code, name, phones, notes) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [req.auth!.tenantId, b.code, b.name, b.phones ?? [], b.notes ?? null],
      );
      const id = made[0]!.id;
      await c.query('INSERT INTO erp.fitter_accounts (tenant_id, party_id) VALUES ($1, $2)', [
        req.auth!.tenantId,
        id,
      ]);
      return new Created({ id });
    });
  });

  scope.patch('/fitters/:id', { preHandler: edit }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = UpdateFitterRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      const cur = (
        await c.query<Row>(
          `SELECT p.*, p.row_version::text AS rv, u.full_name AS by FROM erp.parties p
           LEFT JOIN erp.users u ON u.id = p.updated_by_user_id
           WHERE p.id = $1 AND p.deleted_at IS NULL
             AND EXISTS (SELECT 1 FROM erp.fitter_accounts a WHERE a.party_id = p.id AND a.deleted_at IS NULL)`,
          [id],
        )
      ).rows[0];
      if (!cur) throw new Refusal(404, { error: 'not_found' });
      if (cur['rv'] !== b.rowVersion) throw new Refusal(409, { error: 'stale', by: cur['by'] ?? null });
      // A fitter the shop still owes stays active, or his money would drop out of the desk's list.
      if (b.status === 'inactive' && cur['status'] !== 'inactive') {
        const balance = Number(
          (
            await c.query<{ b: string }>(
              `SELECT coalesce(sum(amount), 0)::text AS b FROM erp.party_ledger_entries
               WHERE party_id = $1 AND role = 'fitter'`,
              [id],
            )
          ).rows[0]!.b,
        );
        if (balance !== 0) throw new Refusal(409, { error: 'balance_open', balance });
      }
      const pick = (k: keyof typeof b, col: string) => (b[k] !== undefined ? b[k] : cur[col]);
      const { rows: done } = await c.query<{ rv: string }>(
        `UPDATE erp.parties SET name = $2, phones = $3, notes = $4, status = $5 WHERE id = $1
         RETURNING row_version::text AS rv`,
        [
          id,
          pick('name', 'name'),
          pick('phones', 'phones'),
          pick('notes', 'notes'),
          pick('status', 'status'),
        ],
      );
      return { rowVersion: done[0]!.rv };
    });
  });

  // ---- Settings › Sales settings (answer 5) ----
  scope.get('/settings/sales', { preHandler: settings }, async (req, reply) =>
    run(req, reply, async (c) => {
      const { rows: t } = await c.query<{ limit: string; window: number }>(
        'SELECT labour_approval_limit::text AS limit, correction_window_days AS window FROM erp.tenants',
      );
      const out: SalesSettings = {
        labourApprovalLimit: Number(t[0]!.limit),
        correctionWindowDays: t[0]!.window,
      };
      return out;
    }),
  );

  scope.put('/settings/sales', { preHandler: settings }, async (req, reply) => {
    const parsed = SalesSettings.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    return run(req, reply, async (c) => {
      // W2-50: the correction window, when sent; a back office from before leaves it as it is.
      const { rows } = await c.query<{ window: number }>(
        `UPDATE erp.tenants SET labour_approval_limit = $1,
           correction_window_days = coalesce($2::int, correction_window_days), updated_at = now()
         RETURNING correction_window_days AS window`,
        [parsed.data.labourApprovalLimit, parsed.data.correctionWindowDays ?? null],
      );
      const out: SalesSettings = {
        labourApprovalLimit: parsed.data.labourApprovalLimit,
        correctionWindowDays: rows[0]!.window,
      };
      return out;
    });
  });
}
