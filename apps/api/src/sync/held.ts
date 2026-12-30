import {
  fromBase64Url,
  HELD_COLUMNS,
  OpenHeldRequest,
  type HeldByNumber,
  type HeldStepV1,
  type OpenHeldResponse,
  type PushDocument,
  type RecordedExceptionKind,
} from '@erp/contracts';
import { withTenant } from '@erp/db';
import {
  businessDate,
  canDeleteHeld,
  HELD_CONTACT_MS,
  heldNumber,
  heldOpenProblem,
  heldState,
  type HeldState,
  type HeldStep,
  type HeldStepDocument,
} from '@erp/domain';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type pg from 'pg';

import { grantsOf } from './grants';

// Held bills on the server (POS-08, W2-71, D-180; sync spec §6.2, POS spec §17). Every step is kept as it came, and the
// row the counters pull is written again from all of them (`heldState`), so it comes out the same in any order. A
// counter asks here before it opens one, so only one counter has it at a time. Nothing here touches a sale, the stock
// or the money.

interface Deps {
  pool: pg.Pool;
  now: () => Date;
  requireDevice: preHandlerAsyncHookHandler;
}

/** One held bill at a time: two counters asking for it, or a push and an opening, wait here for each other. */
export async function lockHeld(c: pg.ClientBase, heldBillId: string) {
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended('erp.held:' || $1::text, 0))", [heldBillId]);
}

export interface StepRow {
  id: string;
  kind: HeldStep['kind'];
  branch_id: string;
  device_id: string | null;
  device_code: string | null;
  user_id: string;
  approved_by_user_id: string | null;
  opening_id: string | null;
  base_id: string | null;
  takes_over_id: string | null;
  allowed: boolean;
  reason_code: string | null;
  note: string | null;
  sale_document_id: string | null;
  sale_number: string | null;
  at_device: Date;
  /** The counter's own document; null for a step the server made. */
  payload: HeldStepV1 | null;
}

/** A held bill's steps in the order they arrived, with each counter's code. */
export async function heldSteps(c: pg.ClientBase, heldBillId: string): Promise<StepRow[]> {
  const { rows } = await c.query<StepRow>(
    `SELECT s.id, s.kind, s.branch_id, s.device_id, d.code AS device_code, s.user_id, s.approved_by_user_id,
       s.opening_id, s.base_id, s.takes_over_id, s.allowed, s.reason_code, s.note, s.sale_document_id, s.sale_number,
       s.at_device, s.payload
     FROM erp.held_bill_steps s LEFT JOIN erp.devices d ON d.id = s.device_id
     WHERE s.held_bill_id = $1 ORDER BY s.arrival`,
    [heldBillId],
  );
  return rows;
}

/** A stored step as `heldState` reads it. The table's checks and `HeldStepV1` say which fields a kind has. */
export function stepOf(r: StepRow): HeldStep {
  const base = { id: r.id, userId: r.user_id, deviceId: r.device_id, at: r.at_device.toISOString() };
  const p = r.payload as unknown as HeldStepDocument | null;
  if (p?.kind === 'held')
    return {
      ...base,
      kind: 'held',
      openingId: p.openingId,
      baseId: p.baseId,
      label: p.label,
      pickList: p.pickList,
      content: p.content,
    };
  if (p?.kind === 'billed')
    return {
      ...base,
      kind: 'billed',
      openingId: p.openingId,
      baseId: p.baseId,
      saleId: p.saleId,
      saleNumber: p.saleNumber,
      content: p.content,
    };
  if (r.kind === 'recalled')
    return {
      ...base,
      kind: 'recalled',
      openingId: r.opening_id!,
      baseId: r.base_id!,
      takesOver: r.takes_over_id,
    };
  if (r.kind === 'put_back') return { ...base, kind: 'put_back', openingId: r.opening_id! };
  if (r.kind === 'deleted') return { ...base, kind: 'deleted', allowed: r.allowed };
  return { ...base, kind: 'pick_list' };
}

/** Writes the held bill's row from its steps; null while its first hold hasn't arrived (after a restore, say). */
export async function refreshHeld(
  c: pg.ClientBase,
  tenantId: string,
  heldBillId: string,
): Promise<HeldState | null> {
  const rows = await heldSteps(c, heldBillId);
  const state = heldState(rows.map(stepOf));
  if (state === null) return null;
  const from = new Map(rows.map((r) => [r.id, r]));
  const { first, content, opening, sale, deletion } = state;
  const over = state.status === 'billed' || state.status === 'deleted';
  const held = from.get(content.id)!.payload as Extract<HeldStepV1, { kind: 'held' }>;
  const gone = deletion === null ? undefined : from.get(deletion.id)!;
  const row: Record<string, unknown> = {
    id: heldBillId,
    tenant_id: tenantId,
    branch_id: from.get(first.id)!.branch_id,
    status: state.status,
    held_at: first.at,
    held_by_user_id: first.userId,
    held_device_id: first.deviceId,
    held_device_code: from.get(first.id)!.device_code,
    held_total: first.content.total,
    content_step_id: content.id,
    content_device_id: content.deviceId,
    content_device_code: from.get(content.id)!.device_code,
    label: content.label,
    customer_party_id: content.content.customerId,
    walkin_phone: content.content.walkinPhone,
    line_count: content.content.lines.length + content.content.labour.length,
    total: content.content.total,
    bill: over ? null : JSON.stringify(held.bill),
    pick_list_at: state.pickListAt,
    opening_id: opening?.openingId ?? null,
    open_device_id: opening?.deviceId ?? null,
    open_device_code: opening === null ? null : from.get(opening.id)!.device_code,
    open_by_user_id: opening?.userId ?? null,
    opened_at: opening?.at ?? null,
    taken_off_count: state.off.count,
    taken_off_value: state.off.value,
    sale_document_id: sale?.saleId ?? null,
    sale_number: sale?.saleNumber ?? null,
    billed_at: sale?.at ?? null,
    billed_by_user_id: sale?.userId ?? null,
    billed_device_code: sale === null ? null : from.get(sale.id)!.device_code,
    billed_total: sale?.content.total ?? null,
    delete_at: deletion?.at ?? null,
    // Whoever's PIN it was: the owner.
    delete_by_user_id: gone?.approved_by_user_id ?? null,
    delete_device_code: gone?.device_code ?? null,
    delete_reason: gone?.reason_code ?? null,
    delete_note: gone?.note ?? null,
  };
  const names = Object.keys(row);
  await c.query(
    `INSERT INTO erp.held_bills (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})
     ON CONFLICT (id) DO UPDATE SET ${names
       .slice(3)
       .map((n) => `${n} = excluded.${n}`)
       .join(', ')}`,
    Object.values(row),
  );
  return state;
}

const approvedBy = (s: HeldStepDocument) =>
  s.kind === 'deleted' || s.kind === 'recalled' ? s.approvedBy : null;

/** Everyone a step names; push refuses one that names somebody the shop doesn't have. */
export const peopleOf = (s: HeldStepDocument): string[] => [
  ...new Set([s.userId, approvedBy(s)].filter((id) => id !== null)),
];

/**
 * Stores a counter's step and writes the held bill again. A delete by someone who may not is kept and changes nothing
 * (a changed counter can't delete), and a held bill billed twice keeps both sales: each is returned as an exception.
 */
export async function acceptHeldStep(
  c: pg.ClientBase,
  device: { tenantId: string; deviceId: string; branchId: string },
  step: HeldStepDocument,
  doc: PushDocument,
  payloadHash: Buffer,
  received: Date,
): Promise<{ kind: RecordedExceptionKind; details: object }[]> {
  await lockHeld(c, step.heldBillId);
  const approver = approvedBy(step);
  const allowed =
    step.kind !== 'deleted' ||
    canDeleteHeld((await grantsOf(c, [step.approvedBy]))[step.approvedBy] ?? [], step.branchId);
  await c.query(
    `INSERT INTO erp.held_bill_steps (id, tenant_id, branch_id, held_bill_id, kind, device_id, number, seq, user_id,
       approved_by_user_id, opening_id, base_id, takes_over_id, allowed, reason_code, note, sale_document_id,
       sale_number, at_device, business_date, received_at, payload, payload_hash, signature, client_version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23,
       $24, $25)`,
    [
      step.id,
      device.tenantId,
      step.branchId,
      step.heldBillId,
      step.kind,
      step.deviceId,
      step.number,
      step.seq,
      step.userId,
      approver,
      'openingId' in step ? step.openingId : null,
      'baseId' in step ? step.baseId : null,
      step.kind === 'recalled' ? step.takesOver : null,
      allowed,
      step.kind === 'deleted' ? step.reason : null,
      step.kind === 'deleted' ? step.note : null,
      step.kind === 'billed' ? step.saleId : null,
      step.kind === 'billed' ? step.saleNumber : null,
      step.createdAt,
      step.businessDate,
      received,
      JSON.stringify(doc.payload),
      payloadHash,
      Buffer.from(fromBase64Url(doc.signature!)),
      step.clientVersion,
    ],
  );
  const state = await refreshHeld(c, device.tenantId, step.heldBillId);
  const about = { heldBillId: step.heldBillId, stepNumber: step.number, label: state?.content.label ?? null };
  if (step.kind === 'deleted' && !allowed)
    return [
      {
        kind: 'held_delete_not_permitted',
        details: { ...about, approvedBy: step.approvedBy, reason: step.reason, note: step.note },
      },
    ];
  if (step.kind === 'billed' && state?.extraSales.some((s) => s.id === step.id))
    return [
      {
        kind: 'held_billed_twice',
        details: { ...about, saleNumber: step.saleNumber, firstSaleNumber: state.sale!.saleNumber },
      },
    ];
  return [];
}

const COLUMNS = Object.keys(HELD_COLUMNS.held_bills).join(', ');
const ROW = `SELECT ${COLUMNS} FROM erp.held_bills`;

export function registerHeld(scope: FastifyInstance, { pool, now, requireDevice }: Deps) {
  // Which held bill is a printed pick list of (W2-72, D-181)? Its barcode has the number of the step that printed it. Only
  // the counter's own branch; looking opens nothing. The counter's code and the sequence find the step by its index.
  scope.get<{ Params: { number: string } }>(
    '/sync/held/by-number/:number',
    { preHandler: requireDevice },
    async (req, reply) => {
      const number = heldNumber(req.params.number);
      if (number === null) return reply.code(400).send({ error: 'invalid_request' });
      const d = req.device!;
      const [code, seq] = number.split('-P') as [string, string];
      const found = await withTenant(
        pool,
        { tenantId: d.tenantId, deviceId: d.deviceId, requestId: req.id },
        async (_db, c): Promise<HeldByNumber | null> => {
          const { rows } = await c.query<Record<string, unknown> & { sale_number: string | null }>(
            `SELECT ${COLUMNS}, sale_number FROM erp.held_bills WHERE branch_id = $1 AND id =
               (SELECT s.held_bill_id FROM erp.held_bill_steps s JOIN erp.devices v ON v.id = s.device_id
                WHERE v.code = $2 AND s.seq = $3 AND s.number = $4)`,
            [d.branchId, code, Number(seq), number],
          );
          if (rows[0] === undefined) return null;
          const { sale_number: saleNumber, ...held } = rows[0];
          return { held, saleNumber };
        },
      );
      return found ?? reply.code(404).send({ error: 'not_found' });
    },
  );

  // May this counter open a held bill (POS spec §17)? Agreed under the bill's lock, so of two that ask at once one gets
  // it. The opening is a step of its own, kept before the answer goes: a counter that never hears it asks again.
  scope.post<{ Params: { id: string } }>(
    '/sync/held/:id/open',
    { preHandler: requireDevice },
    async (req, reply) => {
      const body = OpenHeldRequest.safeParse(req.body);
      if (!body.success || !/^[0-9a-f-]{36}$/.test(req.params.id))
        return reply.code(400).send({ error: 'invalid_request' });
      const d = req.device!;
      const { id } = req.params;
      const { openingId, userId, approvedBy: approver, warned } = body.data;
      const t = now();
      const answer = await withTenant(
        pool,
        { tenantId: d.tenantId, deviceId: d.deviceId, requestId: req.id },
        async (_db, c): Promise<OpenHeldResponse | 'not_found' | 'opening_used'> => {
          await lockHeld(c, id);
          const mine = await c.query('SELECT 1 FROM erp.held_bills WHERE id = $1 AND branch_id = $2', [
            id,
            d.branchId,
          ]);
          if (mine.rowCount === 0) return 'not_found';
          const row = async () =>
            (await c.query<Record<string, unknown>>(`${ROW} WHERE id = $1`, [id])).rows[0]!;
          const steps = await heldSteps(c, id);
          const state = heldState(steps.map(stepOf))!;
          // The same request again: the same answer.
          if (state.opening?.openingId === openingId && state.opening.deviceId === d.deviceId)
            return { ok: true, takesOver: state.opening.takesOver, held: await row() };
          if (steps.some((s) => s.opening_id === openingId || s.id === openingId)) return 'opening_used';
          const grants = await grantsOf(c, approver === null ? [userId] : [userId, approver]);
          const heard = new Set(
            (
              await c.query<{ device_id: string }>(
                'SELECT device_id FROM erp.device_status WHERE last_seen_at > $1',
                [new Date(t.getTime() - HELD_CONTACT_MS)],
              )
            ).rows.map((r) => r.device_id),
          );
          const problem = heldOpenProblem({
            held: {
              status: state.status,
              heldOnDeviceId: state.content.deviceId,
              openOnDeviceId: state.opening?.deviceId ?? null,
            },
            deviceId: d.deviceId,
            branchId: d.branchId,
            grants: grants[userId] ?? [],
            approverGrants: approver === null ? null : (grants[approver] ?? []),
            warned,
            inContact: (device) => heard.has(device),
          });
          if (problem !== null) return { ok: false, problem, held: await row() };
          const takesOver = state.opening?.openingId ?? null;
          const zone = (
            await c.query<{ timezone: string; day_cutoff_hour: number }>(
              'SELECT timezone, day_cutoff_hour FROM erp.tenants',
            )
          ).rows[0]!;
          await c.query(
            `INSERT INTO erp.held_bill_steps (id, tenant_id, branch_id, held_bill_id, kind, device_id, user_id,
               approved_by_user_id, opening_id, base_id, takes_over_id, at_device, business_date, received_at)
             VALUES ($1, $2, $3, $4, 'recalled', $5, $6, $7, $1, $8, $9, $10, $11, $10)`,
            [
              openingId,
              d.tenantId,
              d.branchId,
              id,
              d.deviceId,
              userId,
              approver,
              state.content.id,
              takesOver,
              t,
              businessDate(t.getTime(), zone.timezone, zone.day_cutoff_hour),
            ],
          );
          await refreshHeld(c, d.tenantId, id);
          return { ok: true, takesOver, held: await row() };
        },
      );
      if (typeof answer === 'string')
        return reply.code(answer === 'not_found' ? 404 : 409).send({ error: answer });
      return answer;
    },
  );
}
