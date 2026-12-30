import {
  DeleteHeldBill,
  HELD_BILL_VIEWS,
  uuidv7,
  type DeleteHeldBillRefusal,
  type HeldBillEvent,
  type HeldBillListRow,
  type HeldBillListStatus,
  type HeldBillListView,
  type HeldBillView,
  type HeldTakenOff,
} from '@erp/contracts';
import { withTenant } from '@erp/db';
import {
  billFigures,
  businessDate,
  checkHeldDelete,
  heldState,
  mulQty,
  periodOf,
  pricesSince,
  sum,
  takenOff,
  type Bill,
  type BillFigures,
  type HeldContent,
  type Money,
  type TakenOff,
} from '@erp/domain';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type pg from 'pg';

import { requirePermission } from '../auth/routes';
import { heldSteps, lockHeld, refreshHeld, stepOf, type StepRow } from '../sync/held';
import { BadRequest, LIST_DAYS, rangeOf, shop } from './financial';
import { csv, moneyOf, sendCsv, type Cell } from './routes';
import { STOCK_ROWS } from './stock';

// Held bills in the back office (POS-08, W2-71, D-180): what waits on the counters, what was billed with what came off
// before, and what an owner deleted; one of them with its history; and the owner's delete. Read by whoever reads Bills
// (`reports.view`), deleted by an owner only (`pos.held.delete`). A held bill is not a sale: it is in no other report.

interface Deps {
  pool: pg.Pool;
  now: () => Date;
  requireAuth: preHandlerAsyncHookHandler;
}
type Client = pg.ClientBase;
type Query = Record<string, string | undefined>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (x) => `\\${x}`);
const iso = (t: Date | null) => t?.toISOString() ?? null;

function choice<T extends string>(q: Query, key: string, choices: readonly T[]): T | null {
  const v = q[key] || null;
  if (v !== null && !(choices as readonly string[]).includes(v)) throw new BadRequest('bad_request');
  return v as T | null;
}

interface Row {
  id: string;
  status: 'held' | 'open' | 'billed' | 'deleted';
  label: string | null;
  party_id: string | null;
  party_code: string | null;
  party_name: string | null;
  walkin_phone: string | null;
  held_at: Date;
  held_by: string;
  held_device_code: string;
  held_total: string;
  line_count: number;
  total: string;
  pick_list_at: Date | null;
  open_device_code: string | null;
  open_by: string | null;
  opened_at: Date | null;
  taken_off_count: number;
  taken_off_value: string;
  sale_number: string | null;
  billed_at: Date | null;
  billed_by: string | null;
  billed_device_code: string | null;
  billed_total: string | null;
  delete_at: Date | null;
  delete_by: string | null;
  delete_device_code: string | null;
  delete_reason: string | null;
  delete_note: string | null;
}
const SELECT = `SELECT h.id, h.status, h.label, p.id AS party_id, p.code AS party_code, p.name AS party_name,
    h.walkin_phone, h.held_at, hu.full_name AS held_by, h.held_device_code, h.held_total, h.line_count, h.total,
    h.pick_list_at, h.open_device_code, ou.full_name AS open_by, h.opened_at, h.taken_off_count, h.taken_off_value,
    h.sale_number, h.billed_at, bu.full_name AS billed_by, h.billed_device_code, h.billed_total, h.delete_at,
    du.full_name AS delete_by, h.delete_device_code, h.delete_reason, h.delete_note
  FROM erp.held_bills h JOIN erp.users hu ON hu.id = h.held_by_user_id
  LEFT JOIN erp.parties p ON p.id = h.customer_party_id LEFT JOIN erp.users ou ON ou.id = h.open_by_user_id
  LEFT JOIN erp.users bu ON bu.id = h.billed_by_user_id LEFT JOIN erp.users du ON du.id = h.delete_by_user_id`;

const rowOf = (r: Row): HeldBillListRow => ({
  id: r.id,
  label: r.label,
  customer:
    r.party_id === null ? null : { id: r.party_id, code: r.party_code ?? '', name: r.party_name ?? '' },
  walkinPhone: r.walkin_phone,
  heldAt: iso(r.held_at)!,
  heldBy: r.held_by,
  heldOn: r.held_device_code,
  items: r.line_count,
  total: Number(r.status === 'billed' ? r.held_total : r.total),
  pickListAt: iso(r.pick_list_at),
  open:
    r.status === 'open'
      ? { on: r.open_device_code ?? '', by: r.open_by ?? '', at: iso(r.opened_at) ?? '' }
      : null,
  billed:
    r.status === 'billed'
      ? {
          number: r.sale_number ?? '',
          at: iso(r.billed_at) ?? '',
          on: r.billed_device_code ?? '',
          by: r.billed_by ?? '',
          total: Number(r.billed_total),
          takenOff: r.taken_off_count,
          takenOffValue: Number(r.taken_off_value),
        }
      : null,
  deleted:
    r.status === 'deleted'
      ? {
          at: iso(r.delete_at) ?? '',
          on: r.delete_device_code,
          by: r.delete_by ?? '',
          reason: r.delete_reason ?? 'other',
          note: r.delete_note,
        }
      : null,
});

/** The rows of a view: `held` has the open ones too. */
const VIEW: Record<HeldBillListStatus, string> = {
  held: "h.status IN ('held', 'open')",
  billed: "h.status = 'billed'",
  deleted: "h.status = 'deleted'",
};
/** What a view's period is about; a held bill is listed however old it is. */
const WHEN: Record<HeldBillListStatus, string | null> = {
  held: null,
  billed: 'h.billed_at',
  deleted: 'h.delete_at',
};

async function listOf(c: Client, q: Query, now: Date) {
  const s = await shop(c, now);
  const status = choice(q, 'status', HELD_BILL_VIEWS) ?? 'held';
  const at = WHEN[status];
  const p = at === null ? null : rangeOf(q, periodOf('thisMonth', s.today, s.startMonth), LIST_DAYS, s);
  const text = (q['q'] ?? '').trim();
  if (text.length > 80) throw new BadRequest('bad_request');
  const person = q['heldById'] || null;
  if (person !== null && !UUID.test(person)) throw new BadRequest('bad_request');
  const counter = q['counter'] || null;
  if (counter !== null && !/^[A-Z0-9]{1,8}$/.test(counter)) throw new BadRequest('bad_request');
  const pickList = choice(q, 'pickList', ['printed', 'none'] as const);
  const off = choice(q, 'takenOff', ['some', 'none'] as const);
  const { rows } = await c.query<Row>(
    `${SELECT} CROSS JOIN erp.tenants t
     WHERE ${VIEW[status]} AND h.deleted_at IS NULL
       AND ($1::text IS NULL OR h.label ILIKE $1 OR p.name ILIKE $1 OR p.code ILIKE $1 OR h.walkin_phone ILIKE $1
         OR h.sale_number ILIKE $1)
       AND ($2::uuid IS NULL OR h.held_by_user_id = $2) AND ($3::text IS NULL OR h.held_device_code = $3)
       AND ($4::boolean IS NULL OR (h.pick_list_at IS NOT NULL) = $4)
       AND ($5::boolean IS NULL OR (h.taken_off_count > 0) = $5)
       AND ($6::date IS NULL OR ${
         at === null
           ? '$7::date IS NULL'
           : `((${at} AT TIME ZONE t.timezone) - make_interval(hours => t.day_cutoff_hour))::date
              BETWEEN $6 AND $7::date`
       })
     ORDER BY ${at ?? 'h.held_at'} DESC, h.id`,
    [
      text === '' ? null : `%${likeEscape(text)}%`,
      person,
      counter,
      pickList === null ? null : pickList === 'printed',
      off === null ? null : off === 'some',
      p?.from ?? null,
      p?.to ?? null,
    ],
  );
  const all = rows.map(rowOf);
  const people = await c.query<{ id: string; name: string }>(
    `SELECT DISTINCT u.id, u.full_name AS name FROM erp.held_bills h JOIN erp.users u ON u.id = h.held_by_user_id
     WHERE ${VIEW[status]} ORDER BY u.full_name`,
  );
  const counters = await c.query<{ code: string }>(
    `SELECT DISTINCT h.held_device_code AS code FROM erp.held_bills h WHERE ${VIEW[status]} ORDER BY 1`,
  );
  return { status, p, all, people: people.rows, counters: counters.rows.map((r) => r.code) };
}

const add = (rows: readonly HeldBillListRow[], of: (r: HeldBillListRow) => number) =>
  rows.reduce((n, r) => n + of(r), 0);

function listCsv(status: HeldBillListStatus, all: readonly HeldBillListRow[]): string {
  const who = (r: HeldBillListRow) =>
    r.customer ? `${r.customer.name} (${r.customer.code})` : (r.walkinPhone ?? '');
  const shared = (r: HeldBillListRow): Cell[] => [
    r.label,
    who(r),
    r.heldAt,
    r.heldBy,
    r.heldOn,
    r.items,
    r.total / 100,
    r.pickListAt,
  ];
  const head = ['name', 'customer', 'held_at', 'held_by', 'counter', 'items', 'total', 'pick_list_at'];
  if (status === 'held')
    return csv(
      [...head, 'open_on', 'opened_by', 'opened_at'],
      all.map((r) => [...shared(r), r.open?.on ?? null, r.open?.by ?? null, r.open?.at ?? null]),
    );
  if (status === 'deleted')
    return csv(
      [...head, 'deleted_at', 'deleted_by', 'deleted_on', 'reason', 'note'],
      all.map((r) => {
        const d = r.deleted!;
        return [...shared(r), d.at, d.by, d.on ?? 'back office', d.reason, d.note];
      }),
    );
  return csv(
    [...head, 'taken_off', 'taken_off_value', 'billed_total', 'bill', 'billed_at', 'billed_by', 'billed_on'],
    all.map((r) => {
      const b = r.billed!;
      return [...shared(r), b.takenOff, b.takenOffValue / 100, b.total / 100, b.number, b.at, b.by, b.on];
    }),
  );
}

/** The counter's own open bill as it was held; the server only passes it on, so nothing of it is certain. */
const heldBill = (step: StepRow | undefined): Bill | null => {
  const open = (step?.payload as { bill?: { bill?: Bill } } | null | undefined)?.bill;
  return open?.bill && Array.isArray(open.bill.lines) ? open.bill : null;
};

/**
 * The figures of the counter's list with prices (W2-73, D-182), from its own copy of the bill. Null when that can't be
 * read, or says another bill than the hold did: the page then shows what the hold itself said.
 */
function figuresOf(bill: Bill | null, content: HeldContent, increment: Money): BillFigures | null {
  if (bill === null) return null;
  try {
    const f = billFigures(bill, increment);
    const same =
      f.total === content.total &&
      f.lines.length === content.lines.length &&
      content.lines.every((l, i) => mulQty(l.qty, l.unitPrice) === f.lines[i]!.amount) &&
      f.labour.length === content.labour.length &&
      content.labour.every((l, i) => l.amount === f.labour[i]!.amount);
    return same ? f : null;
  } catch {
    return null;
  }
}

async function viewOf(c: Client, id: string, now: Date): Promise<HeldBillView | null> {
  const row = (await c.query<Row>(`${SELECT} WHERE h.id = $1`, [id])).rows[0];
  if (!row) return null;
  const steps = await heldSteps(c, id);
  const state = heldState(steps.map(stepOf))!;
  const content = state.content.content;
  const bill = heldBill(steps.find((s) => s.id === state.content.id));

  const contents = new Map<string, HeldContent>(
    steps.flatMap((s) => {
      const step = stepOf(s);
      return step.kind === 'held' || step.kind === 'billed' ? [[s.id, step.content] as const] : [];
    }),
  );
  const off = new Map<string, TakenOff[]>(
    steps.flatMap((s) => {
      const [before, after] = [contents.get(s.base_id ?? ''), contents.get(s.id)];
      return before && after ? [[s.id, takenOff(before, after)] as const] : [];
    }),
  );

  const every = [...off.values()].flat();
  const itemIds = [
    ...new Set([
      ...content.lines.map((l) => l.itemId),
      ...every.flatMap((o) => (o.kind === 'item' ? [o.itemId] : [])),
    ]),
  ];
  const items = new Map(
    (
      await c.query<{ id: string; code: string; name: string; unit: string; bin: string | null }>(
        `SELECT i.id, i.code, i.name, u.code AS unit, i.bin_location AS bin
         FROM erp.items i JOIN erp.units u ON u.id = i.unit_id WHERE i.id = ANY ($1)`,
        [itemIds],
      )
    ).rows.map((i) => [i.id, i]),
  );
  const fitters = new Map(
    (
      await c.query<{ id: string; name: string }>('SELECT id, name FROM erp.parties WHERE id = ANY ($1)', [
        [
          ...new Set([
            ...content.labour.map((l) => l.fitterId),
            ...every.flatMap((o) => (o.kind === 'labour' ? [o.fitterId] : [])),
          ]),
        ],
      ])
    ).rows.map((f) => [f.id, f.name]),
  );
  const names = new Map(
    (
      await c.query<{ id: string; name: string }>(
        'SELECT id, full_name AS name FROM erp.users WHERE id = ANY ($1)',
        [[...new Set(steps.flatMap((s) => [s.user_id, s.approved_by_user_id ?? []].flat()))]],
      )
    ).rows.map((u) => [u.id, u.name]),
  );
  const tier =
    bill === null
      ? undefined
      : (
          await c.query<{ name: string }>('SELECT name FROM erp.price_tiers WHERE id::text = $1', [
            String(bill.tierId),
          ])
        ).rows[0];
  const over = state.status === 'billed' || state.status === 'deleted';
  const today: Record<string, Money> =
    bill === null || over
      ? {}
      : Object.fromEntries(
          (
            await c.query<{ item_id: string; price: string }>(
              `SELECT item_id, price FROM erp.item_prices
               WHERE tier_id::text = $1 AND item_id = ANY ($2) AND deleted_at IS NULL`,
              [String(bill.tierId), itemIds],
            )
          ).rows.map((r) => [r.item_id, Number(r.price) as Money]),
        );

  const offOf = (o: TakenOff): HeldTakenOff => {
    const { before, after, value } = o;
    if (o.kind === 'labour')
      return {
        kind: 'labour',
        code: null,
        name: fitters.get(o.fitterId) ?? '',
        unit: null,
        before,
        after,
        value,
      };
    const i = items.get(o.itemId);
    return {
      kind: 'item',
      code: i?.code ?? null,
      name: i?.name ?? '',
      unit: i?.unit ?? null,
      before,
      after,
      value,
    };
  };
  const extra = new Set(state.extraSales.map((s) => s.id));
  // The counter's own word for an opening the server agreed to says it a second time.
  const agreed = new Set(
    steps.flatMap((s) => (s.kind === 'recalled' && s.payload === null ? [s.opening_id] : [])),
  );
  const history = steps
    .filter((s) => !(s.kind === 'recalled' && s.payload !== null && agreed.has(s.opening_id)))
    .map((s): HeldBillEvent => ({
      id: s.id,
      kind: s.kind,
      at: iso(s.at_device)!,
      by: names.get(s.user_id) ?? '',
      on: s.device_code,
      again: s.kind === 'held' ? s.base_id !== null : extra.has(s.id),
      tookOver: s.takes_over_id !== null,
      approvedBy:
        s.approved_by_user_id === null || s.approved_by_user_id === s.user_id
          ? null
          : (names.get(s.approved_by_user_id) ?? ''),
      refused: s.kind === 'deleted' && !s.allowed,
      takenOff: (off.get(s.id) ?? []).map(offOf),
      number: s.sale_number,
      total: contents.get(s.id)?.total ?? null,
      reason: s.reason_code,
      note: s.note,
    }))
    // By when it happened: a counter's steps arrive after the server's word for its opening.
    .sort((a, b) => a.at.localeCompare(b.at));
  const last = history.findLast((e) => e.kind === 'recalled');

  const tenant = (
    await c.query<{ name: string; increment: string }>(
      'SELECT name, cash_rounding_increment AS increment FROM erp.tenants',
    )
  ).rows[0]!;
  const figures = figuresOf(bill, content, Number(tenant.increment) as Money);
  const lines = content.lines.map((l, n) => {
    const i = items.get(l.itemId);
    return {
      itemId: l.itemId,
      code: i?.code ?? '',
      name: i?.name ?? '',
      bin: i?.bin ?? null,
      unit: i?.unit ?? '',
      qty: l.qty,
      unitPrice: l.unitPrice,
      rate: figures?.lines[n]?.rate ?? l.unitPrice,
      discount: figures?.lines[n]?.discount ?? null,
      amount: mulQty(l.qty, l.unitPrice),
    };
  });
  const labour = content.labour.map((l) => ({ fitter: fitters.get(l.fitterId) ?? '', amount: l.amount }));
  return {
    money: await moneyOf(c),
    shopName: tenant.name,
    at: now.toISOString(),
    bill: rowOf(row),
    tier: tier?.name ?? null,
    lastRecalled: last ? { at: last.at, by: last.by, on: last.on ?? '' } : null,
    lines,
    labour,
    figures: figures && {
      subtotal: figures.subtotal,
      returned: figures.returned,
      discount: figures.discount,
      rounding: figures.rounding,
    },
    other: content.total - sum([...lines, ...labour].map((l) => l.amount)),
    total: content.total,
    prices:
      bill === null || over
        ? []
        : pricesSince(bill, today).map((p) => ({
            itemId: p.itemId,
            code: items.get(p.itemId)?.code ?? '',
            name: items.get(p.itemId)?.name ?? '',
            was: p.was,
            now: p.now,
          })),
    history,
  };
}

export function registerHeldBills(scope: FastifyInstance, { pool, now, requireAuth }: Deps) {
  const view = requirePermission(requireAuth, 'reports.view');
  const tenant = (req: FastifyRequest) => ({
    tenantId: req.auth!.tenantId,
    userId: req.auth!.userId,
    requestId: req.id,
  });
  const run = async <T>(
    req: FastifyRequest,
    reply: FastifyReply,
    fn: (c: Client) => Promise<T>,
  ): Promise<T | FastifyReply> => {
    try {
      return await withTenant(pool, tenant(req), async (_db, c) => fn(c));
    } catch (err) {
      if (err instanceof BadRequest) return reply.code(400).send({ error: err.error });
      throw err;
    }
  };

  scope.get<{ Querystring: Query }>('/reports/held-bills', { preHandler: view }, async (req, reply) =>
    run(req, reply, async (c) => {
      const t = now();
      const { status, p, all, people, counters } = await listOf(c, req.query, t);
      if (req.query['format'] === 'csv')
        return sendCsv(
          reply,
          `held-bills-${status}${p === null ? '' : `-${p.from}-${p.to}`}.csv`,
          listCsv(status, all),
        );
      const out: HeldBillListView = {
        money: await moneyOf(c),
        status,
        from: p?.from ?? null,
        to: p?.to ?? null,
        at: t.toISOString(),
        counters,
        people,
        rows: all.slice(0, STOCK_ROWS),
        truncated: all.length > STOCK_ROWS,
        totals: {
          count: all.length,
          total: add(all, (r) => r.total),
          takenOffValue: add(all, (r) => r.billed?.takenOffValue ?? 0),
          billed: add(all, (r) => r.billed?.total ?? 0),
        },
      };
      return out;
    }),
  );

  scope.get<{ Params: { id: string } }>(
    '/reports/held-bills/:id',
    { preHandler: view },
    async (req, reply) => {
      if (!UUID.test(req.params.id)) return reply.code(404).send({ error: 'not_found' });
      const bill = await withTenant(pool, tenant(req), (_db, c) => viewOf(c, req.params.id, now()));
      return bill ?? reply.code(404).send({ error: 'not_found' });
    },
  );

  // An owner deletes one from the back office: a step the server makes itself, under the bill's lock, so a counter that
  // asks for it at the same moment gets it or hears that it is gone, never both.
  scope.post<{ Params: { id: string } }>(
    '/held-bills/:id/delete',
    { preHandler: requirePermission(requireAuth, 'pos.held.delete') },
    async (req, reply) => {
      const body = DeleteHeldBill.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'invalid_request' });
      const { id } = req.params;
      if (!UUID.test(id)) return reply.code(404).send({ error: 'not_found' });
      const t = now();
      const answer = await withTenant(
        pool,
        tenant(req),
        async (_db, c): Promise<{ code: number; body: object }> => {
          await lockHeld(c, id);
          const row = (await c.query<Row>(`${SELECT} WHERE h.id = $1`, [id])).rows[0];
          if (!row) return { code: 404, body: { error: 'not_found' } };
          const refuse = (why: DeleteHeldBillRefusal) => ({ code: 409, body: why });
          const { open, billed, deleted } = rowOf(row);
          if (open) return refuse({ error: 'held_open', on: open.on, by: open.by });
          if (billed) return refuse({ error: 'held_billed', number: billed.number });
          if (deleted) return refuse({ error: 'held_deleted' });
          const {
            branch_id: branchId,
            timezone,
            day_cutoff_hour: cutoff,
          } = (
            await c.query<{ branch_id: string; timezone: string; day_cutoff_hour: number }>(
              'SELECT h.branch_id, t.timezone, t.day_cutoff_hour FROM erp.held_bills h, erp.tenants t WHERE h.id = $1',
              [id],
            )
          ).rows[0]!;
          const check = checkHeldDelete({ approverGrants: req.auth!.grants, branchId, ...body.data });
          if (!check.ok)
            return check.problem === 'not_permitted'
              ? { code: 403, body: { error: 'forbidden' } }
              : { code: 400, body: { error: check.problem } };
          await c.query(
            `INSERT INTO erp.held_bill_steps (id, tenant_id, branch_id, held_bill_id, kind, user_id,
               approved_by_user_id, reason_code, note, at_device, business_date, received_at)
             VALUES ($1, $2, $3, $4, 'deleted', $5, $5, $6, $7, $8, $9, $8)`,
            [
              uuidv7(t.getTime()),
              req.auth!.tenantId,
              branchId,
              id,
              req.auth!.userId,
              check.reason,
              check.note,
              t,
              businessDate(t.getTime(), timezone, cutoff),
            ],
          );
          await refreshHeld(c, req.auth!.tenantId, id);
          return { code: 200, body: { id } };
        },
      );
      return reply.code(answer.code).send(answer.body);
    },
  );
}
