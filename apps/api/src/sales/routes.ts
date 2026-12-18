import {
  SaleCorrectionRequest,
  type CorrectionCustomer,
  type CorrectionItem,
  type CorrectionLookups,
  type CorrectionProblemCode,
  type TierPrice,
  type SaleCorrectionResult,
  type SaleCorrectionView,
} from '@erp/contracts';
import { withTenant } from '@erp/db';
import {
  billAmounts,
  can,
  correctedPayments,
  correctionProblems,
  correctionReasonProblem,
  money,
  normalizeIdentifier,
  paymentBank,
  pendingApprovals,
  qty,
  saleVersionChanges,
  type BankAnswer,
  type Bill,
  type MethodBanks,
  type PaymentMethodCode,
  type SaleVersion,
} from '@erp/domain';
import { postDocument } from '@erp/posting';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type pg from 'pg';

import { requirePermission } from '../auth/routes';
import { shopDay } from '../lock';
import { IS_CUSTOMER } from '../parties';
import { moneyOf } from '../reports/routes';
import { holdBill } from '../sync/push';

// Correcting a bill in the back office (W2-50, D-159; posting rules §4.6). The owner or a manager (sales.bill.correct)
// makes a new version of a bill: the lines, the bill discount, Labour Charges, the customer and how it was really
// paid. The old version is marked replaced, never changed otherwise (rule 3); the new one is numbered with -1, -2…,
// posted in the same transaction as only the difference, and its cash difference waits in the desk's queue like any
// bill's. Refused while the bill's cash waits for the desk (the counter voids it), after a return, past the window,
// and for the second of two saves at once. A bank or wallet amount taken off is answered: did the bank receive it?

interface Deps {
  pool: pg.Pool;
  now: () => Date;
  requireAuth: preHandlerAsyncHookHandler;
}

type Client = pg.ClientBase;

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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface StoredBill {
  id: string;
  number: string;
  rootNumber: string;
  branchId: string;
  deviceId: string;
  sellerId: string;
  kind: 'sale' | 'return' | 'exchange';
  status: 'finalized' | 'voided' | 'replaced';
  businessDate: string;
  soldOn: string;
  /** W2-53: when the first version was made on the counter, the counter's code, the price list and the salesman. */
  soldAt: string;
  counter: string | null;
  tierName: string;
  salesman: string;
  version: number;
  customerId: string | null;
  walkinPhone: string | null;
  tierId: string;
  billDiscount: number;
  total: number;
  cashDue: number;
  handoverStatus: 'not_applicable' | 'pending' | 'received' | 'paid_out';
  replacedBy: { id: string; number: string } | null;
  hasReturn: boolean;
  lines: {
    lineNo: number;
    itemId: string;
    code: string;
    name: string;
    qty: number;
    unitPrice: number;
    listPrice: number | null;
    allowsFraction: boolean;
    locationId: string | null;
  }[];
  labour: { fitterId: string; name: string; amount: number }[];
  payments: {
    method: PaymentMethodCode;
    methodName: string;
    bankAccountId: string | null;
    bankName: string | null;
    amount: number;
    reference: string | null;
  }[];
}

/** A bill as stored, with the facts the correction rules need; null when this shop has no such bill. */
async function loadBill(c: Client, id: string): Promise<StoredBill | null> {
  const { rows } = await c.query<{
    id: string;
    number: string;
    root_number: string;
    sold_on: string;
    sold_at: Date;
    counter: string | null;
    tier_name: string;
    salesman: string;
    branch_id: string;
    device_id: string;
    salesperson_user_id: string;
    kind: StoredBill['kind'];
    status: StoredBill['status'];
    business_date: string;
    version: number;
    customer_party_id: string | null;
    walkin_phone: string | null;
    price_tier_id: string;
    bill_discount: string;
    total: string;
    cash_due: string;
    handover_status: StoredBill['handoverStatus'];
    replaced_by_id: string | null;
    replaced_by_number: string | null;
    has_return: boolean;
  }>(
    `WITH RECURSIVE up AS (
       SELECT d.id, d.replaces_id, d.number, d.business_date, d.created_at_device FROM erp.sales_documents d
       WHERE d.id = $1
       UNION ALL
       SELECT x.id, x.replaces_id, x.number, x.business_date, x.created_at_device
       FROM erp.sales_documents x JOIN up ON x.id = up.replaces_id
     )
     SELECT d.id, d.number, root.number AS root_number, root.business_date::text AS sold_on,
       root.created_at_device AS sold_at, dev.code AS counter, tier.name AS tier_name, seller.full_name AS salesman,
       d.branch_id, d.device_id,
       d.salesperson_user_id, d.kind, d.status, d.business_date::text, d.version, d.customer_party_id, d.walkin_phone,
       d.price_tier_id, d.bill_discount, d.total, d.cash_due, d.handover_status,
       r.id AS replaced_by_id, r.number AS replaced_by_number,
       EXISTS (SELECT 1 FROM erp.sales_documents x WHERE x.return_of_id IN (SELECT id FROM up)) AS has_return
     FROM erp.sales_documents d
     JOIN up root ON root.replaces_id IS NULL
     JOIN erp.price_tiers tier ON tier.id = d.price_tier_id
     JOIN erp.users seller ON seller.id = d.salesperson_user_id
     LEFT JOIN erp.devices dev ON dev.id = d.device_id
     LEFT JOIN erp.sales_documents r ON r.replaces_id = d.id
     WHERE d.id = $1`,
    [id],
  );
  const d = rows[0];
  if (!d) return null;
  const lines = await c.query<{
    line_no: number;
    item_id: string;
    code: string;
    name: string;
    qty: string;
    unit_price: string;
    list_price: string | null;
    allows_fraction: boolean;
    location_id: string | null;
  }>(
    `SELECT l.line_no, l.item_id, i.code, i.name, (l.qty * 1000)::bigint::text AS qty, l.unit_price, l.list_price,
       u.allows_fraction, l.location_id
     FROM erp.sales_lines l JOIN erp.items i ON i.id = l.item_id JOIN erp.units u ON u.id = i.unit_id
     WHERE l.document_id = $1 AND l.qty > 0 ORDER BY l.line_no`,
    [id],
  );
  const labour = await c.query<{ fitter_party_id: string; name: string; amount: string }>(
    `SELECT l.fitter_party_id, p.name, l.amount FROM erp.sales_labour_lines l
     JOIN erp.parties p ON p.id = l.fitter_party_id
     WHERE l.document_id = $1 AND l.amount > 0 ORDER BY l.line_no`,
    [id],
  );
  const payments = await c.query<{
    code: PaymentMethodCode;
    method_name: string;
    bank_account_id: string | null;
    bank_name: string | null;
    amount: string;
    reference: string | null;
  }>(
    `SELECT m.code, m.name AS method_name, p.bank_account_id, b.name AS bank_name, p.amount, p.reference
     FROM erp.sales_payments p JOIN erp.payment_methods m ON m.id = p.method_id
     LEFT JOIN erp.bank_accounts b ON b.id = p.bank_account_id
     WHERE p.document_id = $1 ORDER BY p.line_no`,
    [id],
  );
  return {
    id: d.id,
    number: d.number,
    rootNumber: d.root_number,
    branchId: d.branch_id,
    deviceId: d.device_id,
    sellerId: d.salesperson_user_id,
    kind: d.kind,
    status: d.status,
    businessDate: d.business_date,
    soldOn: d.sold_on,
    soldAt: new Date(d.sold_at).toISOString(),
    counter: d.counter,
    tierName: d.tier_name,
    salesman: d.salesman,
    version: d.version,
    customerId: d.customer_party_id,
    walkinPhone: d.walkin_phone,
    tierId: d.price_tier_id,
    billDiscount: Number(d.bill_discount),
    total: Number(d.total),
    cashDue: Number(d.cash_due),
    handoverStatus: d.handover_status,
    replacedBy:
      d.replaced_by_id === null ? null : { id: d.replaced_by_id, number: d.replaced_by_number ?? '' },
    hasReturn: d.has_return,
    lines: lines.rows.map((l) => ({
      lineNo: l.line_no,
      itemId: l.item_id,
      code: l.code,
      name: l.name,
      qty: Number(l.qty),
      unitPrice: Number(l.unit_price),
      listPrice: l.list_price === null ? null : Number(l.list_price),
      allowsFraction: l.allows_fraction,
      locationId: l.location_id,
    })),
    labour: labour.rows.map((l) => ({ fitterId: l.fitter_party_id, name: l.name, amount: Number(l.amount) })),
    payments: payments.rows.map((p) => ({
      method: p.code,
      methodName: p.method_name,
      bankAccountId: p.bank_account_id,
      bankName: p.bank_name,
      amount: Number(p.amount),
      reference: p.reference,
    })),
  };
}

/** Why this bill can't be corrected now (the shop's window and day included), in the rules' order. */
async function problemsOf(c: Client, bill: StoredBill, now: Date, permitted: boolean) {
  const { today } = await shopDay(c, now);
  const windowDays = (
    await c.query<{ days: number }>('SELECT correction_window_days AS days FROM erp.tenants')
  ).rows[0]!.days;
  const problems = correctionProblems({
    permitted,
    replacedBy: bill.replacedBy?.number ?? null,
    // A replaced version is never current, so its own status adds nothing.
    status: bill.status === 'voided' ? 'voided' : 'finalized',
    kind: bill.kind,
    hasReturn: bill.hasReturn,
    cashWaiting: bill.status === 'finalized' && bill.cashDue !== 0 && bill.handoverStatus === 'pending',
    soldOn: bill.soldOn,
    today,
    windowDays,
  });
  return { problems: problems as CorrectionProblemCode[], today, windowDays };
}

/** Why a bill can't be corrected now, for Bill details' Correct this bill (W2-50 part B); none for no such bill. */
export async function correctionProblemsOf(
  c: Client,
  id: string,
  now: Date,
): Promise<CorrectionProblemCode[]> {
  const bill = await loadBill(c, id);
  return bill ? (await problemsOf(c, bill, now, true)).problems : [];
}

const likeEscape = (text: string) => text.replace(/[\\%_]/g, (x) => `\\${x}`);

/** Each item's price in every tier, by item. */
async function pricesOf(c: Client, itemIds: readonly string[]): Promise<Map<string, TierPrice[]>> {
  const out = new Map<string, TierPrice[]>();
  const { rows } = await c.query<{ item_id: string; tier_id: string; price: string }>(
    `SELECT p.item_id, p.tier_id, p.price::text FROM erp.item_prices p JOIN erp.price_tiers t ON t.id = p.tier_id
     WHERE p.item_id = ANY($1::uuid[]) AND p.deleted_at IS NULL AND t.deleted_at IS NULL
     ORDER BY p.item_id, t.sort, t.name`,
    [itemIds],
  );
  for (const r of rows)
    out.set(r.item_id, [...(out.get(r.item_id) ?? []), { tierId: r.tier_id, price: Number(r.price) }]);
  return out;
}

/** The correction page's choices: the default tier, the methods with their banks, the fitters (and any on the bill). */
async function lookupsOf(c: Client, billFitters: readonly string[]): Promise<CorrectionLookups> {
  const methods = (
    await c.query<{ id: string; code: PaymentMethodCode; name: string; requires_reference: boolean }>(
      `SELECT id, code, name, requires_reference FROM erp.payment_methods
       WHERE is_active AND deleted_at IS NULL ORDER BY sort, code`,
    )
  ).rows;
  const banks = (
    await c.query<{ method: string; id: string; name: string }>(
      `SELECT mb.payment_method_id AS method, mb.bank_account_id AS id, mb.bank_name AS name
       FROM erp.payment_method_banks mb
       WHERE mb.is_active AND mb.deleted_at IS NULL ORDER BY mb.payment_method_id, mb.sort, mb.bank_name`,
    )
  ).rows;
  return {
    defaultTierId:
      (
        await c.query<{ id: string }>(
          'SELECT id FROM erp.price_tiers WHERE is_default AND deleted_at IS NULL LIMIT 1',
        )
      ).rows[0]?.id ?? null,
    methods: methods.map((m) => ({
      code: m.code,
      name: m.name,
      requiresReference: m.requires_reference,
      banks: banks.filter((b) => b.method === m.id).map((b) => ({ id: b.id, name: b.name })),
    })),
    fitters: (
      await c.query<{ id: string; code: string; name: string }>(
        `SELECT p.id, p.code, p.name FROM erp.parties p JOIN erp.fitter_accounts a ON a.party_id = p.id
         WHERE a.deleted_at IS NULL AND p.deleted_at IS NULL AND (p.status = 'active' OR p.id = ANY($1::uuid[]))
         ORDER BY p.code`,
        [billFitters],
      )
    ).rows,
  };
}

/** A version as the rules compare it: the same keys in the same order for both. */
const versionOf = (v: {
  customerId: string | null;
  lines: readonly { itemId: string; qty: number; unitPrice: number }[];
  billDiscount: number;
  labour: readonly { fitterId: string; amount: number }[];
  payments: readonly { method: PaymentMethodCode; bankAccountId: string | null; amount: number }[];
  total: number;
}): SaleVersion => ({
  customerId: v.customerId,
  lines: v.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice })),
  billDiscount: v.billDiscount,
  labour: v.labour.map((l) => ({ fitterId: l.fitterId, amount: l.amount })),
  payments: v.payments.map((p) => ({ method: p.method, bankAccountId: p.bankAccountId, amount: p.amount })),
  total: v.total,
});

export function registerSales(scope: FastifyInstance, { pool, now, requireAuth }: Deps) {
  const correct = requirePermission(requireAuth, 'sales.bill.correct');

  const run = async <T>(req: FastifyRequest, reply: FastifyReply, fn: (c: Client) => Promise<T>) => {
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
      // Two people correcting one version at once: the second is refused.
      if (e.code === '23505' && e.constraint === 'sales_documents_replaces_key')
        return reply.code(409).send({ error: 'replaced' });
      if (e.code === '23503' || e.code === '22P02') return reply.code(400).send({ error: 'invalid_request' });
      throw err;
    }
  };

  // By the bill's id or its number (the page's address carries the number, W2-50 part B).
  scope.get<{ Params: { id: string } }>(
    '/sales/bills/:id/correction',
    { preHandler: correct },
    async (req, reply) => {
      const ref = req.params.id.trim();
      if (ref === '' || ref.length > 40) return reply.code(404).send({ error: 'not_found' });
      return run(req, reply, async (c) => {
        const id = UUID.test(ref)
          ? ref
          : (
              await c.query<{ id: string }>(
                `SELECT id FROM erp.sales_documents WHERE number = $1 AND deleted_at IS NULL
                 ORDER BY received_at LIMIT 1`,
                [ref],
              )
            ).rows[0]?.id;
        const bill = id === undefined ? null : await loadBill(c, id);
        if (!bill) throw new Refusal(404, { error: 'not_found' });
        const prices = await pricesOf(
          c,
          bill.lines.map((l) => l.itemId),
        );
        const handoverAt =
          (
            await c.query<{ at: Date }>(
              `SELECT at_device AS at FROM erp.cash_handovers
               WHERE sales_document_id = $1 AND duplicate_of_id IS NULL ORDER BY at_device LIMIT 1`,
              [bill.id],
            )
          ).rows[0]?.at.toISOString() ?? null;
        const { problems, today, windowDays } = await problemsOf(c, bill, now(), true);
        const customer = bill.customerId
          ? ((
              await c.query<{ id: string; code: string; name: string }>(
                'SELECT id, code, name FROM erp.parties WHERE id = $1',
                [bill.customerId],
              )
            ).rows[0] ?? null)
          : null;
        const out: SaleCorrectionView = {
          bill: {
            id: bill.id,
            number: bill.number,
            nextNumber: `${bill.rootNumber}-${bill.version + 1}`,
            soldOn: bill.soldOn,
            soldAt: bill.soldAt,
            businessDate: bill.businessDate,
            counter: bill.counter,
            tierName: bill.tierName,
            salesman: bill.salesman,
            version: bill.version,
            customer,
            tierId: bill.tierId,
            lines: bill.lines.map((l) => ({
              lineNo: l.lineNo,
              itemId: l.itemId,
              code: l.code,
              name: l.name,
              qty: l.qty,
              unitPrice: l.unitPrice,
              listPrice: l.listPrice,
              allowsFraction: l.allowsFraction,
              prices: prices.get(l.itemId) ?? [],
            })),
            billDiscount: bill.billDiscount,
            labour: bill.labour,
            payments: bill.payments,
            total: bill.total,
            cashDue: bill.cashDue,
            handoverStatus: bill.handoverStatus,
            handoverAt,
            replacedBy: bill.replacedBy,
          },
          problems,
          lookups: await lookupsOf(
            c,
            bill.labour.map((l) => l.fitterId),
          ),
          can: {
            correct: true,
            giveBackByTransfer: can(req.auth!.grants, 'sales.bill.correct_transfer', null),
          },
          windowDays,
          today,
          money: await moneyOf(c),
        };
        return out;
      });
    },
  );

  // An item for a new line: a code, name words, a barcode or an OEM number, as the purchasing search finds it.
  scope.get('/sales/correction/items', { preHandler: correct }, async (req, reply) => {
    const text = ((req.query as Record<string, string | undefined>)['q'] ?? '').trim();
    if (text === '' || text.length > 80) return { items: [] };
    const words = text.split(/\s+/).map((w) => `%${likeEscape(w)}%`);
    const normalized = likeEscape(normalizeIdentifier(text));
    return run(req, reply, async (c) => {
      const { rows } = await c.query<{ id: string; code: string; name: string; allows_fraction: boolean }>(
        `SELECT i.id, i.code, i.name, u.allows_fraction FROM erp.items i JOIN erp.units u ON u.id = i.unit_id
         WHERE i.deleted_at IS NULL AND i.status <> 'discontinued'
           AND (NOT EXISTS (SELECT 1 FROM unnest($1::text[]) w WHERE NOT (i.code ILIKE w OR i.name ILIKE w))
             OR EXISTS (SELECT 1 FROM erp.item_identifiers x WHERE x.item_id = i.id AND x.deleted_at IS NULL
                        AND x.normalized_value LIKE $2 || '%'))
         ORDER BY i.code LIMIT 20`,
        [words, normalized],
      );
      const prices = await pricesOf(
        c,
        rows.map((r) => r.id),
      );
      const items: CorrectionItem[] = rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        allowsFraction: r.allows_fraction,
        prices: prices.get(r.id) ?? [],
      }));
      return { items };
    });
  });

  // A customer for the bill: by code, name or phone, with the tier his prices come from.
  scope.get('/sales/correction/customers', { preHandler: correct }, async (req, reply) => {
    const text = ((req.query as Record<string, string | undefined>)['q'] ?? '').trim();
    if (text === '' || text.length > 80) return { items: [] };
    return run(req, reply, async (c) => {
      const like = `%${likeEscape(text)}%`;
      const { rows } = await c.query<{ id: string; code: string; name: string; tier: string | null }>(
        `SELECT p.id, p.code, p.name,
           (SELECT a.price_tier_id FROM erp.customer_accounts a WHERE a.party_id = p.id AND a.deleted_at IS NULL)
             AS tier
         FROM erp.parties p
         WHERE p.deleted_at IS NULL AND p.status = 'active' AND ${IS_CUSTOMER}
           AND (p.code ILIKE $1 OR p.name ILIKE $1 OR array_to_string(p.phones, ' ') ILIKE $1)
         ORDER BY lower(p.name), p.code LIMIT 20`,
        [like],
      );
      const items: CorrectionCustomer[] = rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        tierId: r.tier,
      }));
      return { items };
    });
  });

  scope.post<{ Params: { id: string } }>(
    '/sales/bills/:id/correct',
    { preHandler: correct },
    async (req, reply) => {
      if (!UUID.test(req.params.id)) return reply.code(404).send({ error: 'not_found' });
      const parsed = SaleCorrectionRequest.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
      const body = parsed.data;
      const grants = req.auth!.grants;
      const allowed = (p: Parameters<typeof can>[1]) => can(grants, p, null);
      const needs = (permission: string) => new Refusal(403, { error: 'needs_permission', permission });

      return run(req, reply, async (c) => {
        const found = (
          await c.query<{ number: string }>('SELECT number FROM erp.sales_documents WHERE id = $1', [
            req.params.id,
          ])
        ).rows[0];
        if (!found) throw new Refusal(404, { error: 'not_found' });
        // The same lock as the desk's handover and a counter's void of this bill: judged one at a time.
        await holdBill(c, found.number);
        const bill = (await loadBill(c, req.params.id))!;
        if (bill.rootNumber !== bill.number) await holdBill(c, bill.rootNumber);
        const { problems, today } = await problemsOf(c, bill, now(), true);
        if (problems.length > 0) throw new Refusal(409, { error: 'cannot_correct', problems });
        const reasonProblem = correctionReasonProblem(body.reason, body.note);
        if (reasonProblem) throw new Refusal(400, { error: reasonProblem });

        const shop = (
          await c.query<{
            tax_mode: string;
            lock_date: string | null;
            increment: string;
            labour_limit: string;
          }>(
            `SELECT tax_mode, lock_date::text AS lock_date, cash_rounding_increment::text AS increment,
               labour_approval_limit::text AS labour_limit FROM erp.tenants`,
          )
        ).rows[0]!;
        // Tax is 0% everywhere for now (ACC-09); a taxed shop's correction would need the tax worked out again.
        if (shop.tax_mode !== 'none') throw new Refusal(409, { error: 'tax_not_supported' });
        if (shop.lock_date !== null && today <= shop.lock_date)
          throw new Refusal(409, { error: 'date_locked', lockDate: shop.lock_date });

        // The customer and the price tier: the same customer keeps the bill's tier, a new one brings his own.
        let tierId = bill.tierId;
        let credit: { allowed: boolean; limit: number | null } | null = null;
        let customerTier: string | null = null;
        if (body.customerId !== null) {
          const account = (
            await c.query<{ tier: string | null; allowed: boolean; credit_limit: string | null }>(
              `SELECT a.price_tier_id AS tier, a.credit_allowed AS allowed, a.credit_limit::text
               FROM erp.customer_accounts a JOIN erp.parties p ON p.id = a.party_id
               WHERE a.party_id = $1 AND a.deleted_at IS NULL AND p.deleted_at IS NULL`,
              [body.customerId],
            )
          ).rows[0];
          if (!account) throw new Refusal(400, { error: 'invalid_customer' });
          credit = {
            allowed: account.allowed,
            limit: account.credit_limit === null ? null : Number(account.credit_limit),
          };
          customerTier = account.tier;
        }
        if (body.customerId !== bill.customerId) {
          const fallback = (
            await c.query<{ id: string }>(
              'SELECT id FROM erp.price_tiers WHERE is_default AND deleted_at IS NULL LIMIT 1',
            )
          ).rows[0];
          tierId = customerTier ?? fallback?.id ?? bill.tierId;
        }

        // Items: the tier's price as the list price, the floor, and whether a piece may be split.
        const itemIds = [...new Set(body.lines.map((l) => l.itemId))];
        const items = new Map(
          (
            await c.query<{
              id: string;
              floor: string | null;
              allows_fraction: boolean;
              tax_code_id: string | null;
              list: string | null;
            }>(
              `SELECT i.id, i.floor_price::text AS floor, u.allows_fraction, i.tax_code_id,
                 coalesce(
                   (SELECT p.price FROM erp.item_prices p WHERE p.item_id = i.id AND p.tier_id = $2
                      AND p.deleted_at IS NULL),
                   (SELECT p.price FROM erp.item_prices p JOIN erp.price_tiers t ON t.id = p.tier_id
                    WHERE p.item_id = i.id AND t.is_default AND p.deleted_at IS NULL))::text AS list
               FROM erp.items i JOIN erp.units u ON u.id = i.unit_id WHERE i.id = ANY($1::uuid[])`,
              [itemIds, tierId],
            )
          ).rows.map((r) => [r.id, r]),
        );
        const oldPrices = new Set(bill.lines.map((l) => `${l.itemId} ${l.unitPrice}`));
        for (const l of body.lines) {
          const item = items.get(l.itemId);
          if (!item) throw new Refusal(400, { error: 'invalid_request' });
          if (!item.allows_fraction && l.qty % 1000 !== 0) throw new Refusal(400, { error: 'qty_not_whole' });
          // Below the floor needs the permission the counter's approval needs; a line as it was isn't judged again.
          const floor = item.floor !== null ? Number(item.floor) : item.list !== null ? Number(item.list) : 0;
          if (
            l.unitPrice < floor &&
            !oldPrices.has(`${l.itemId} ${l.unitPrice}`) &&
            !allowed('pos.price.below_floor')
          )
            throw needs('pos.price.below_floor');
        }

        // Labour Charges: fitters on the list; above the shop's limit needs the counter's approval permission.
        const fitterIds = [...new Set(body.labour.map((l) => l.fitterId))];
        const fitters = new Set(
          (
            await c.query<{ id: string }>(
              `SELECT p.id FROM erp.parties p JOIN erp.fitter_accounts a ON a.party_id = p.id
               WHERE p.id = ANY($1::uuid[]) AND a.deleted_at IS NULL AND p.deleted_at IS NULL`,
              [fitterIds],
            )
          ).rows.map((r) => r.id),
        );
        const oldLabour = new Set(bill.labour.map((l) => `${l.fitterId} ${l.amount}`));
        const labourLimit = Number(shop.labour_limit);
        for (const l of body.labour) {
          if (!fitters.has(l.fitterId)) throw new Refusal(400, { error: 'unknown_fitter' });
          if (
            labourLimit > 0 &&
            l.amount > labourLimit &&
            !oldLabour.has(`${l.fitterId} ${l.amount}`) &&
            !allowed('pos.labour.over_limit')
          )
            throw needs('pos.labour.over_limit');
        }

        // The bill's figures, as the counter works them out (rounding none: the payments are typed exactly).
        const draft: Bill = {
          version: 1,
          sellerId: bill.sellerId,
          tierId,
          lines: body.lines.map((l, i) => {
            const item = items.get(l.itemId)!;
            return {
              id: String(i + 1),
              itemId: l.itemId,
              qty: qty(l.qty),
              allowsFraction: item.allows_fraction,
              list: item.list === null ? null : money(Number(item.list)),
              floor: item.floor === null ? null : money(Number(item.floor)),
              unitPrice: money(l.unitPrice),
              approval: null,
            };
          }),
          billDiscount: money(body.billDiscount),
          billApproval: null,
        };
        // The bill discount is typed on the page (W2-53, D-163). Never above the lines…
        if (body.billDiscount > billAmounts({ ...draft, billDiscount: money(0) }).total)
          throw new Refusal(400, { error: 'discount_too_large' });
        // …and one whose share takes a line below its floor needs the floor permission, as a price does. The discount
        // as it was isn't judged again, as an unchanged price isn't. No discount limit here, as for prices (W2-50).
        if (
          body.billDiscount !== bill.billDiscount &&
          !allowed('pos.price.below_floor') &&
          pendingApprovals(draft, 10_000).some((p) => p.target === 'bill' && p.need === 'below_floor')
        )
          throw needs('pos.price.below_floor');
        const amounts = billAmounts(draft);
        if (amounts.total < 0) throw new Refusal(400, { error: 'invalid_request' });
        const labourTotal = body.labour.reduce((t, l) => t + l.amount, 0);
        const total = amounts.total + labourTotal;

        // How it was paid: each bank as the counter names it (the method's own when there is one).
        const methods = new Map(
          (
            await c.query<{
              id: string;
              code: PaymentMethodCode;
              requires_reference: boolean;
              bank_account_id: string | null;
            }>('SELECT id, code, requires_reference, bank_account_id FROM erp.payment_methods')
          ).rows.map((r) => [r.code, r]),
        );
        const links = (
          await c.query<{ method: string; bank: string }>(
            `SELECT payment_method_id AS method, bank_account_id AS bank FROM erp.payment_method_banks
             WHERE is_active AND deleted_at IS NULL ORDER BY payment_method_id, sort, bank_account_id`,
          )
        ).rows;
        const bankOf = (method: PaymentMethodCode, named: string | null) => {
          const m = methods.get(method);
          if (!m) throw new Refusal(400, { error: 'invalid_request' });
          const banks: MethodBanks = {
            code: method,
            first: m.bank_account_id,
            active: links.filter((l) => l.method === m.id).map((l) => l.bank),
          };
          const chosen = paymentBank(banks, named);
          if (chosen.exception !== null) throw new Refusal(400, { error: chosen.exception });
          return chosen.bankAccountId;
        };
        const tenders = body.payments.map((p) => {
          if (methods.get(p.method)?.requires_reference && p.reference === null)
            throw new Refusal(400, { error: 'reference_missing' });
          return {
            method: p.method,
            bankAccountId: bankOf(p.method, p.bankAccountId),
            amount: p.amount,
            reference: p.reference,
          };
        });
        if (tenders.reduce((t, p) => t + p.amount, 0) !== total)
          throw new Refusal(400, { error: 'payments_mismatch' });

        const before = versionOf(bill);
        const after = versionOf({
          customerId: body.customerId,
          lines: body.lines,
          billDiscount: body.billDiscount,
          labour: body.labour,
          payments: tenders,
          total,
        });
        const changes = saleVersionChanges(before, after);
        if (changes.unchanged) throw new Refusal(400, { error: 'unchanged' });

        // Each bank amount taken off is answered; an answer naming no bank is the one asked about for its method.
        const answers: BankAnswer[] = body.answers.map((a) => {
          const asked = changes.asked.filter((q) => q.method === a.method);
          const bankAccountId =
            a.bankAccountId === null && asked.length === 1 ? asked[0]!.bankAccountId : a.bankAccountId;
          return { ...a, bankAccountId };
        });
        const stored = correctedPayments({ tenders, asked: changes.asked, answers });
        if (!stored.ok) throw new Refusal(400, { error: stored.problem });
        if (answers.some((a) => a.giveBack?.via === 'transfer') && !allowed('sales.bill.correct_transfer'))
          throw needs('sales.bill.correct_transfer');

        // On account: a customer allowed credit; over his limit needs the counter's approval permission.
        const onAccount = stored.payments
          .filter((p) => p.method === 'on_account')
          .reduce((t, p) => t + p.amount, 0);
        if (onAccount > 0) {
          if (credit === null || !credit.allowed) throw new Refusal(400, { error: 'credit_not_allowed' });
          const balance = Number(
            (
              await c.query<{ balance: string }>(
                `SELECT coalesce((SELECT balance FROM erp.party_balances
                                  WHERE party_id = $1 AND role = 'customer'), 0)::text AS balance`,
                [body.customerId],
              )
            ).rows[0]!.balance,
          );
          const already =
            bill.customerId === body.customerId
              ? bill.payments.filter((p) => p.method === 'on_account').reduce((t, p) => t + p.amount, 0)
              : 0;
          if (
            credit.limit !== null &&
            balance - already + onAccount > credit.limit &&
            !allowed('pos.credit.over_limit')
          )
            throw needs('pos.credit.over_limit');
        }

        const cashOf = (ps: readonly { method: PaymentMethodCode; amount: number }[]) =>
          ps.filter((p) => p.method === 'cash').reduce((t, p) => t + p.amount, 0);
        const cashDue = cashOf(stored.payments) - cashOf(bill.payments);
        const increment = Number(shop.increment);
        if (increment > 0 && cashDue % increment !== 0) throw new Refusal(400, { error: 'cash_not_whole' });

        const version = bill.version + 1;
        const number = `${bill.rootNumber}-${version}`;
        const at = now();
        const userId = req.auth!.userId;
        const id = (await c.query<{ id: string }>('SELECT erp.uuid_v7() AS id')).rows[0]!.id;
        const location =
          bill.lines.find((l) => l.locationId !== null)?.locationId ??
          (
            await c.query<{ id: string }>(
              `SELECT id FROM erp.locations WHERE branch_id = $1 AND kind = 'shop' AND deleted_at IS NULL
               ORDER BY code LIMIT 1`,
              [bill.branchId],
            )
          ).rows[0]?.id ??
          null;
        const defaultTax =
          (
            await c.query<{ id: string }>(
              'SELECT id FROM erp.tax_codes WHERE is_default AND deleted_at IS NULL LIMIT 1',
            )
          ).rows[0]?.id ?? null;

        await c.query(
          `INSERT INTO erp.sales_documents (id, tenant_id, branch_id, device_id, number, seq, kind, business_date,
             created_at_device, received_at, salesperson_user_id, customer_party_id, walkin_phone, price_tier_id,
             subtotal, line_discount_total, bill_discount, rounding, tax_total, total, cash_due, handover_status, payload,
             payload_hash, signature, client_version, exception_count, no_receipt, labour_total, replaces_id, version,
             origin, correct_reason, correct_note, corrected_by_user_id)
           VALUES ($1, $2, $3, $4, $5, NULL, 'sale', $6, $7, $7, $8, $9, $10, $11, $12, $13, $14, 0, 0, $15, $16, $17,
             $18, NULL, NULL, 'backoffice', 0, false, $19, $20, $21, 'backoffice', $22, $23, $24)`,
          [
            id,
            req.auth!.tenantId,
            bill.branchId,
            bill.deviceId,
            number,
            today,
            at,
            bill.sellerId,
            body.customerId,
            // A walk-in's phone stays with the walk-in bill it came on.
            body.customerId === null ? bill.walkinPhone : null,
            tierId,
            amounts.subtotal,
            amounts.lineDiscountTotal,
            amounts.billDiscount,
            total,
            cashDue,
            cashDue !== 0 ? 'pending' : 'not_applicable',
            JSON.stringify({ correction: body, replaces: { id: bill.id, number: bill.number } }),
            labourTotal,
            bill.id,
            version,
            body.reason,
            body.note,
            userId,
          ],
        );
        for (const [i, l] of draft.lines.entries()) {
          const a = amounts.lines[i]!;
          const item = items.get(l.itemId)!;
          await c.query(
            `INSERT INTO erp.sales_lines (tenant_id, document_id, line_no, item_id, qty, list_price, unit_price,
               line_discount, bill_share, line_total, floor_price_at_sale, location_id, tax_code_id)
             VALUES ($1, $2, $3, $4, $5::numeric / 1000, $6, $7, $8, $9, $10, $11, $12, $13)`,
            [
              req.auth!.tenantId,
              id,
              i + 1,
              l.itemId,
              l.qty,
              l.list,
              l.unitPrice,
              a.listAmount - a.amount,
              a.billShare,
              a.net,
              l.floor,
              location,
              item.tax_code_id ?? defaultTax,
            ],
          );
        }
        for (const [i, l] of body.labour.entries())
          await c.query(
            `INSERT INTO erp.sales_labour_lines (tenant_id, document_id, line_no, fitter_party_id, amount)
             VALUES ($1, $2, $3, $4, $5)`,
            [req.auth!.tenantId, id, draft.lines.length + i + 1, l.fitterId, l.amount],
          );
        for (const [i, p] of stored.payments.entries())
          await c.query(
            `INSERT INTO erp.sales_payments (tenant_id, document_id, line_no, method_id, amount, reference,
               bank_account_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              req.auth!.tenantId,
              id,
              i + 1,
              methods.get(p.method)!.id,
              p.amount,
              p.reference,
              p.bankAccountId,
            ],
          );
        for (const [i, a] of answers.entries()) {
          const asked = changes.asked.find(
            (q) => q.method === a.method && q.bankAccountId === a.bankAccountId,
          )!;
          await c.query(
            `INSERT INTO erp.sales_correction_payments (tenant_id, document_id, line_no, method_id, bank_account_id,
               amount, received, give_back, reference, answered_by_user_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              req.auth!.tenantId,
              id,
              i + 1,
              methods.get(a.method)!.id,
              a.bankAccountId,
              asked.amount,
              a.received,
              a.giveBack?.via ?? null,
              a.giveBack?.via === 'transfer' ? a.giveBack.reference.trim() : null,
              userId,
            ],
          );
        }
        const replaced = await c.query(
          `UPDATE erp.sales_documents SET status = 'replaced' WHERE id = $1 AND status = 'finalized'`,
          [bill.id],
        );
        if (replaced.rowCount !== 1) throw new Refusal(409, { error: 'replaced' });

        const outcome = await postDocument(c, {
          tenantId: req.auth!.tenantId,
          type: 'sale_correction',
          id,
          now: at,
        });
        if (outcome.status === 'failed')
          throw new Refusal(400, { error: 'posting_failed', code: outcome.code });

        await c.query(
          `INSERT INTO erp.audit_log (tenant_id, at, user_id, request_id, action, entity, entity_id, before, after)
           VALUES ($1, $2, $3, $4, 'sale.corrected', 'sales_documents', $5, $6, $7)`,
          [
            req.auth!.tenantId,
            at,
            userId,
            req.id,
            id,
            JSON.stringify({ id: bill.id, number: bill.number, total: bill.total }),
            JSON.stringify({ number, total, cashDue, reason: body.reason, note: body.note }),
          ],
        );
        const out: SaleCorrectionResult = { id, number, cashDue };
        return new Created(out);
      });
    },
  );
}
