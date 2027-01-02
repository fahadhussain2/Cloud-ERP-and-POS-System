import {
  ReturnCorrectionRequest,
  type ReturnCorrectionView,
  type SaleCorrectionResult,
} from '@erp/contracts';
import {
  billAmounts,
  correctedPayments,
  correctionReasonProblem,
  money,
  mulQty,
  pendingApprovals,
  perUnit,
  qty,
  refundFor,
  returnNeeds,
  returnVersionChanges,
  type BankAnswer,
  type Bill,
  type can,
  type ItemPolicy,
  type PaymentMethodCode,
  type ReturnVersion,
} from '@erp/domain';
import { postDocument } from '@erp/posting';

import { moneyOf } from '../reports/routes';
import { holdBill } from '../sync/push';
import {
  Created,
  Refusal,
  lookupsOf,
  noteAfter,
  paymentMethodsOf,
  pricesOf,
  problemsOf,
  rateOf,
  soldOf,
  withRate,
  type Client,
  type StoredBill,
} from './common';

// Correcting a return or exchange in the back office (W2-54, D-164; posting rules §4.7), as a bill (routes.ts, W2-50):
// the owner or a manager (sales.return.correct) makes a new version of a return whose refund the desk has settled:
// the pieces back (from the bill's lines, or by item without a receipt), their condition, the Labour Charges refunded,
// an exchange's sold lines, and how the refund really went. The old version is marked replaced; the new one is
// numbered with -1, -2…, posted in the same transaction as only the difference, and its cash difference waits in the
// desk's queue. A bill's later returns count the current version only. Refused while the refund waits at the desk,
// past the return window, when the bill was corrected after the return, and for the second of two saves at once.

type Permission = Parameters<typeof can>[1];

interface Context {
  tenantId: string;
  userId: string;
  requestId: string;
  now: Date;
  allowed: (permission: Permission) => boolean;
}

interface ReturnedLine {
  originalLineId: string | null;
  originalLineNo: number | null;
  itemId: string;
  code: string;
  name: string;
  allowsFraction: boolean;
  qty: number;
  unitPrice: number;
  refund: number;
  condition: 'resellable' | 'defective';
  reason: 'wrong_part' | 'unused_option' | 'defective' | 'changed_mind' | 'other';
  note: string | null;
}

/** The return's own pieces back, in its order. */
async function returnedLinesOf(c: Client, id: string): Promise<ReturnedLine[]> {
  const { rows } = await c.query<{
    original_line_id: string | null;
    original_line_no: number | null;
    item_id: string;
    code: string;
    name: string;
    allows_fraction: boolean;
    qty: string;
    unit_price: string;
    refund: string;
    return_condition: ReturnedLine['condition'];
    return_reason_code: ReturnedLine['reason'];
    return_note: string | null;
  }>(
    `SELECT l.original_line_id, ol.line_no AS original_line_no, l.item_id, i.code, i.name, u.allows_fraction,
       (-l.qty * 1000)::bigint::text AS qty, l.unit_price::text, (-l.line_total)::text AS refund, l.return_condition,
       l.return_reason_code, l.return_note
     FROM erp.sales_lines l JOIN erp.items i ON i.id = l.item_id JOIN erp.units u ON u.id = i.unit_id
     LEFT JOIN erp.sales_lines ol ON ol.id = l.original_line_id
     WHERE l.document_id = $1 AND l.qty < 0 ORDER BY l.line_no`,
    [id],
  );
  return rows.map((r) => ({
    originalLineId: r.original_line_id,
    originalLineNo: r.original_line_no,
    itemId: r.item_id,
    code: r.code,
    name: r.name,
    allowsFraction: r.allows_fraction,
    qty: Number(r.qty),
    unitPrice: Number(r.unit_price),
    refund: Number(r.refund),
    condition: r.return_condition,
    reason: r.return_reason_code,
    note: r.return_note,
  }));
}

/** The return's Labour Charges refunds (below 0), by the original bill's labour line. */
async function labourRefundsOf(c: Client, id: string) {
  return (
    await c.query<{ fitter_party_id: string; amount: string; original_line_no: number | null }>(
      `SELECT l.fitter_party_id, l.amount::text, ol.line_no AS original_line_no
       FROM erp.sales_labour_lines l LEFT JOIN erp.sales_labour_lines ol ON ol.id = l.original_labour_line_id
       WHERE l.document_id = $1 AND l.amount < 0 ORDER BY l.line_no`,
      [id],
    )
  ).rows.map((r) => ({
    fitterId: r.fitter_party_id,
    amount: Number(r.amount),
    originalLineNo: r.original_line_no,
  }));
}

/**
 * The original bill's sold lines and Labour Charges, with what its other current returns took (a replaced or voided
 * version took nothing, D-164): this return's own versions are left out, so its new version is judged as the first.
 */
async function originalOf(c: Client, ret: StoredBill) {
  if (ret.original === null) return { lines: [], labour: [] };
  const lines = await c.query<{
    id: string;
    line_no: number;
    item_id: string;
    code: string;
    name: string;
    qty: string;
    unit_price: string;
    line_total: string;
    allows_fraction: boolean;
    returned_qty: string;
    returned_refund: string;
  }>(
    `WITH others AS (
       SELECT r.original_line_id, r.qty, r.line_total FROM erp.sales_lines r
       JOIN erp.sales_documents rd ON rd.id = r.document_id
       WHERE rd.status = 'finalized' AND rd.id <> $2 AND r.original_line_id IS NOT NULL
     )
     SELECT l.id, l.line_no, l.item_id, i.code, i.name, (l.qty * 1000)::bigint::text AS qty, l.unit_price::text,
       l.line_total::text, u.allows_fraction,
       coalesce((SELECT -sum(o.qty * 1000)::bigint FROM others o WHERE o.original_line_id = l.id), 0)::text
         AS returned_qty,
       coalesce((SELECT -sum(o.line_total) FROM others o WHERE o.original_line_id = l.id), 0)::text AS returned_refund
     FROM erp.sales_lines l JOIN erp.items i ON i.id = l.item_id JOIN erp.units u ON u.id = i.unit_id
     WHERE l.document_id = $1 AND l.qty > 0 ORDER BY l.line_no`,
    [ret.original.id, ret.id],
  );
  const labour = await c.query<{
    id: string;
    line_no: number;
    fitter_party_id: string;
    name: string;
    amount: string;
    elsewhere: boolean;
  }>(
    `SELECT l.id, l.line_no, l.fitter_party_id, p.name, l.amount::text,
       EXISTS (SELECT 1 FROM erp.sales_labour_lines r JOIN erp.sales_documents rd ON rd.id = r.document_id
               WHERE r.original_labour_line_id = l.id AND rd.status = 'finalized' AND rd.id <> $2) AS elsewhere
     FROM erp.sales_labour_lines l JOIN erp.parties p ON p.id = l.fitter_party_id
     WHERE l.document_id = $1 AND l.amount > 0 ORDER BY l.line_no`,
    [ret.original.id, ret.id],
  );
  return {
    lines: lines.rows.map((l) => ({
      id: l.id,
      lineNo: l.line_no,
      itemId: l.item_id,
      code: l.code,
      name: l.name,
      qty: Number(l.qty),
      unitPrice: Number(l.unit_price),
      lineTotal: Number(l.line_total),
      allowsFraction: l.allows_fraction,
      returnedBefore: { qty: Number(l.returned_qty), refund: Number(l.returned_refund) },
    })),
    labour: labour.rows.map((l) => ({
      id: l.id,
      lineNo: l.line_no,
      fitterId: l.fitter_party_id,
      name: l.name,
      amount: Number(l.amount),
      elsewhere: l.elsewhere,
    })),
  };
}

/** A version of the return as the rules compare it: the same keys in the same order for both. */
const versionOf = (v: {
  customerId: string | null;
  returned: readonly {
    originalLineId: string | null;
    itemId: string;
    qty: number;
    condition: ReturnedLine['condition'];
    reason: ReturnedLine['reason'];
    refund: number;
  }[];
  sold: readonly { itemId: string; qty: number; unitPrice: number; rate: number }[];
  billDiscount: number;
  labour: readonly { fitterId: string; amount: number }[];
  payments: readonly { method: PaymentMethodCode; bankAccountId: string | null; amount: number }[];
  total: number;
  note: string | null;
}): ReturnVersion => ({
  customerId: v.customerId,
  returned: v.returned.map((r) => ({
    key: r.originalLineId ?? `item:${r.itemId}`,
    itemId: r.itemId,
    qty: r.qty,
    condition: r.condition,
    reason: r.reason,
    refund: r.refund,
  })),
  sold: v.sold.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice, rate: l.rate })),
  billDiscount: v.billDiscount,
  labour: v.labour.map((l) => ({ fitterId: l.fitterId, amount: l.amount })),
  payments: v.payments.map((p) => ({ method: p.method, bankAccountId: p.bankAccountId, amount: p.amount })),
  total: v.total,
  note: v.note,
});

/** A return or exchange as its correction page opens it (`GET /sales/bills/:id/correction`). */
export async function returnCorrectionView(
  c: Client,
  ret: StoredBill,
  ctx: Pick<Context, 'now' | 'allowed'>,
): Promise<ReturnCorrectionView> {
  const returned = await returnedLinesOf(c, ret.id);
  const refunds = await labourRefundsOf(c, ret.id);
  const original = await originalOf(c, ret);
  const { problems, today, windowDays } = await problemsOf(c, ret, ctx.now, true);
  const customer = ret.customerId
    ? ((
        await c.query<{ id: string; code: string; name: string }>(
          'SELECT id, code, name FROM erp.parties WHERE id = $1',
          [ret.customerId],
        )
      ).rows[0] ?? null)
    : null;
  const refundedHere = new Set(refunds.map((l) => l.originalLineNo));
  const prices = await pricesOf(
    c,
    ret.lines.map((l) => l.itemId),
  );
  return {
    kind: 'return',
    document: {
      id: ret.id,
      number: ret.number,
      nextNumber: `${ret.rootNumber}-${ret.version + 1}`,
      kind: ret.kind === 'exchange' ? 'exchange' : 'return',
      madeOn: ret.soldOn,
      businessDate: ret.businessDate,
      version: ret.version,
      customer,
      tierId: ret.tierId,
      counter: ret.counter,
      salesman: ret.salesman,
      original:
        ret.original === null
          ? null
          : { id: ret.original.id, number: ret.original.number, soldOn: ret.original.soldOn },
      returned: returned.map((r) => ({
        originalLineNo: r.originalLineNo,
        itemId: r.itemId,
        code: r.code,
        name: r.name,
        allowsFraction: r.allowsFraction,
        qty: r.qty,
        unitPrice: r.unitPrice,
        refund: r.refund,
        condition: r.condition,
        reason: r.reason,
        note: r.note,
      })),
      originalLines: original.lines.map((l) => ({
        lineNo: l.lineNo,
        itemId: l.itemId,
        code: l.code,
        name: l.name,
        qty: l.qty,
        unitPrice: l.unitPrice,
        lineTotal: l.lineTotal,
        allowsFraction: l.allowsFraction,
        returnedBefore: l.returnedBefore,
      })),
      labour: original.labour.map((l) => ({
        lineNo: l.lineNo,
        fitterId: l.fitterId,
        name: l.name,
        amount: l.amount,
        refunded: refundedHere.has(l.lineNo),
        elsewhere: l.elsewhere,
      })),
      lines: ret.lines.map((l) => ({
        itemId: l.itemId,
        code: l.code,
        name: l.name,
        qty: l.qty,
        unitPrice: l.unitPrice,
        listPrice: l.listPrice,
        rate: l.rate,
        allowsFraction: l.allowsFraction,
        prices: prices.get(l.itemId) ?? [],
      })),
      charged: ret.labour,
      billDiscount: ret.billDiscount,
      payments: ret.payments,
      total: ret.total,
      cashDue: ret.cashDue,
      handoverStatus: ret.handoverStatus,
      replacedBy: ret.replacedBy,
      note: ret.note,
    },
    problems,
    lookups: await lookupsOf(
      c,
      [...ret.labour, ...refunds].map((l) => l.fitterId),
      ret.payments.map((p) => p.method),
    ),
    can: { correct: true, giveBackByTransfer: ctx.allowed('sales.bill.correct_transfer') },
    windowDays,
    today,
    money: await moneyOf(c),
  };
}

/** Methods a refund by them is no transfer (as the counter judges it: `refund_transfer`, D-100). */
const NOT_TRANSFER = new Set(['cash', 'on_account']);

/**
 * The new version's own approvals, as the counter asks them (returnNeeds, D-100, W2-39), for what the correction adds
 * only: what the return already had was approved at the counter and isn't judged again (as a bill's floor, W2-50).
 * A no-receipt refund raised, more pieces back past the bill's window or of an item its category won't take back,
 * Labour Charges refunded that weren't, a refund by a transfer raised.
 */
async function approvalsOf(
  c: Client,
  ret: StoredBill,
  v: {
    storedReturned: ReturnedLine[];
    storedRefunds: { originalLineNo: number | null }[];
    returned: { originalLineNo: number | null; itemId: string; qty: number; refund: number }[];
    labourRefunds: { originalLineNo: number }[];
    tenders: { method: string; amount: number }[];
  },
  today: string,
  ctx: Context,
) {
  const needs = (permission: string) => new Refusal(403, { error: 'needs_permission', permission });
  const sum = <T>(rows: readonly T[], key: (r: T) => string | null, value: (r: T) => number) => {
    const out = new Map<string, number>();
    for (const r of rows) {
      const k = key(r);
      if (k !== null) out.set(k, (out.get(k) ?? 0) + value(r));
    }
    return out;
  };
  const raised = (before: Map<string, number>, after: Map<string, number>) =>
    [...after].filter(([k, x]) => x > (before.get(k) ?? 0)).map(([k]) => k);

  // Without a receipt: the refund of an item raised.
  const noReceipt = (r: { originalLineNo: number | null; itemId: string }) =>
    r.originalLineNo === null ? r.itemId : null;
  if (
    raised(
      sum(v.storedReturned, noReceipt, (r) => r.refund),
      sum(v.returned, noReceipt, (r) => r.refund),
    ).length > 0 &&
    !ctx.allowed('pos.return.no_receipt')
  )
    throw needs('pos.return.no_receipt');

  // Outside the policy: more pieces back, by the bill's line or by item, of an item past its window or not returnable.
  const key = (r: { originalLineNo: number | null; itemId: string }) =>
    r.originalLineNo === null ? `item ${r.itemId}` : `line ${r.originalLineNo}`;
  const more = raised(
    sum(v.storedReturned, key, (r) => r.qty),
    sum(v.returned, key, (r) => r.qty),
  );
  if (more.length > 0 && !ctx.allowed('pos.return.outside_policy')) {
    const items = [...new Set(v.returned.filter((r) => more.includes(key(r))).map((r) => r.itemId))];
    const policy = await c.query<{ policy: ItemPolicy | null; window_days: number }>(
      `SELECT c.return_policy AS policy, t.return_window_days AS window_days
       FROM erp.items i LEFT JOIN erp.categories c ON c.id = i.category_id CROSS JOIN erp.tenants t
       WHERE i.id = ANY($1::uuid[])`,
      [items],
    );
    const { outsideWindow, nonReturnable } = returnNeeds({
      sellerGrants: [],
      branchId: ret.branchId,
      original: ret.original === null ? null : { businessDate: ret.original.soldOn },
      today,
      windowDays: policy.rows[0]?.window_days ?? 0,
      items: policy.rows.map((r) => r.policy ?? {}),
    });
    if (outsideWindow || nonReturnable) throw needs('pos.return.outside_policy');
  }

  // Labour Charges refunded that weren't (W2-39).
  const refundedBefore = new Set(v.storedRefunds.map((r) => r.originalLineNo));
  if (v.labourRefunds.some((l) => !refundedBefore.has(l.originalLineNo)) && !ctx.allowed('pos.return.labour'))
    throw needs('pos.return.labour');

  // A refund by a transfer (Raast, a bank, a wallet) raised.
  const transfer = (p: { method: string; amount: number }) =>
    p.amount < 0 && !NOT_TRANSFER.has(p.method) ? p.method : null;
  if (
    raised(
      sum(ret.payments, transfer, (p) => -p.amount),
      sum(v.tenders, transfer, (p) => -p.amount),
    ).length > 0 &&
    !ctx.allowed('pos.override.approve')
  )
    throw needs('pos.override.approve');
}

/** Makes the new version of the return `ret` (`POST /sales/bills/:id/correct`), posts it, and answers it. */
export async function correctReturn(c: Client, ret: StoredBill, payload: unknown, ctx: Context) {
  const parsed = ReturnCorrectionRequest.safeParse(payload);
  if (!parsed.success) throw new Refusal(400, { error: 'invalid_request' });
  const body = parsed.data;
  const needs = (permission: string) => new Refusal(403, { error: 'needs_permission', permission });

  // A counter's return of the same bill is judged one at a time with this.
  if (ret.original !== null) await holdBill(c, ret.original.number);
  const { problems, today } = await problemsOf(c, ret, ctx.now, true);
  if (problems.length > 0) throw new Refusal(409, { error: 'cannot_correct', problems });
  const reasonProblem = correctionReasonProblem(body.reason, body.note, 'return');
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
  // Tax is 0% everywhere for now (ACC-09), as for a bill.
  if (shop.tax_mode !== 'none') throw new Refusal(409, { error: 'tax_not_supported' });
  if (shop.lock_date !== null && today <= shop.lock_date)
    throw new Refusal(409, { error: 'date_locked', lockDate: shop.lock_date });

  const storedReturned = await returnedLinesOf(c, ret.id);
  const storedRefunds = await labourRefundsOf(c, ret.id);
  const original = await originalOf(c, ret);

  // The pieces back: from the bill's line at its refund (what is left of it, as the counter works it out), or by item
  // at a refund per piece (no receipt, or a line the counter couldn't link).
  const byItem = new Map(
    (
      await c.query<{ id: string; allows_fraction: boolean }>(
        `SELECT i.id, u.allows_fraction FROM erp.items i JOIN erp.units u ON u.id = i.unit_id
         WHERE i.id = ANY($1::uuid[])`,
        [body.returned.flatMap((r) => (r.itemId === null ? [] : [r.itemId]))],
      )
    ).rows.map((r) => [r.id, r.allows_fraction]),
  );
  const taken = new Map(original.lines.map((l) => [l.lineNo, { ...l.returnedBefore }]));
  const returned = body.returned.map((r) => {
    if (r.originalLineNo !== null) {
      const o = original.lines.find((l) => l.lineNo === r.originalLineNo);
      if (!o) throw new Refusal(400, { error: 'invalid_request' });
      if (!o.allowsFraction && r.qty % 1000 !== 0) throw new Refusal(400, { error: 'qty_not_whole' });
      const before = taken.get(o.lineNo)!;
      if (r.qty > o.qty - before.qty) throw new Refusal(400, { error: 'return_over_quantity' });
      const refund = refundFor(
        { lineNo: o.lineNo, itemId: o.itemId, qty: qty(o.qty), lineTotal: money(o.lineTotal) },
        { qty: qty(before.qty), refund: money(before.refund) },
        qty(r.qty),
      );
      taken.set(o.lineNo, { qty: before.qty + r.qty, refund: before.refund + refund });
      return { ...r, originalLineId: o.id, itemId: o.itemId, refund: Number(refund) };
    }
    const fraction = r.itemId === null ? undefined : byItem.get(r.itemId);
    if (fraction === undefined) throw new Refusal(400, { error: 'invalid_request' });
    if (!fraction && r.qty % 1000 !== 0) throw new Refusal(400, { error: 'qty_not_whole' });
    return {
      ...r,
      originalLineId: null,
      itemId: r.itemId!,
      refund: Number(mulQty(qty(r.qty), money(r.unitPrice!))),
    };
  });

  // Labour Charges refunded: whole lines of the bill, once (W2-39); an exchange's own Labour Charges stay as they are.
  if (new Set(body.labour).size !== body.labour.length) throw new Refusal(400, { error: 'invalid_request' });
  const labourRefunds = body.labour.map((lineNo) => {
    const l = original.labour.find((x) => x.lineNo === lineNo);
    if (!l) throw new Refusal(400, { error: 'invalid_request' });
    if (l.elsewhere) throw new Refusal(400, { error: 'labour_refunded' });
    return { originalLabourLineId: l.id, originalLineNo: l.lineNo, fitterId: l.fitterId, amount: -l.amount };
  });

  // An exchange's sold lines, as a bill's: the tier's price as the list price, the floor, the bill discount.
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
        [[...new Set([...body.lines.map((l) => l.itemId), ...returned.map((r) => r.itemId)])], ret.tierId],
      )
    ).rows.map((r) => [r.id, r]),
  );
  const oldPrices = new Set(ret.lines.map((l) => `${l.itemId} ${l.unitPrice}`));
  for (const l of body.lines) {
    const item = items.get(l.itemId);
    if (!item) throw new Refusal(400, { error: 'invalid_request' });
    if (!item.allows_fraction && l.qty % 1000 !== 0) throw new Refusal(400, { error: 'qty_not_whole' });
    const floor = item.floor !== null ? Number(item.floor) : item.list !== null ? Number(item.list) : 0;
    if (
      l.unitPrice < floor &&
      !oldPrices.has(`${l.itemId} ${l.unitPrice}`) &&
      !ctx.allowed('pos.price.below_floor')
    )
      throw needs('pos.price.below_floor');
  }
  const draft: Bill = {
    version: 1,
    sellerId: ret.sellerId,
    tierId: ret.tierId,
    lines: body.lines.map((l, i) => {
      const item = items.get(l.itemId)!;
      const line = {
        id: String(i + 1),
        itemId: l.itemId,
        qty: qty(l.qty),
        allowsFraction: item.allows_fraction,
        list: item.list === null ? null : money(Number(item.list)),
        floor: item.floor === null ? null : money(Number(item.floor)),
        unitPrice: money(l.unitPrice),
        approval: null,
      };
      return withRate(line, l.rate, ret.lines);
    }),
    billDiscount: money(body.billDiscount),
    billApproval: null,
  };
  if (body.billDiscount > billAmounts({ ...draft, billDiscount: money(0) }).total)
    throw new Refusal(400, { error: 'discount_too_large' });
  if (
    body.billDiscount !== ret.billDiscount &&
    !ctx.allowed('pos.price.below_floor') &&
    pendingApprovals(draft, 10_000).some((p) => p.target === 'bill' && p.need === 'below_floor')
  )
    throw needs('pos.price.below_floor');
  const amounts = billAmounts(draft);
  const soldLabour = ret.labour;
  const labour = [...labourRefunds, ...soldLabour];
  const labourTotal = labour.reduce((t, l) => t + l.amount, 0);
  const total = amounts.total - returned.reduce((t, r) => t + r.refund, 0) + labourTotal;

  // How the refund went, signed: each bank as the counter names it.
  const { methods, bankOf } = await paymentMethodsOf(c);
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
  await approvalsOf(c, ret, { storedReturned, storedRefunds, returned, labourRefunds, tenders }, today, ctx);

  const note = noteAfter(body.billNote, ret.note);
  const before = versionOf({
    customerId: ret.customerId,
    returned: storedReturned,
    sold: ret.lines.map((l) => ({ ...l, rate: rateOf(l) })),
    billDiscount: ret.billDiscount,
    labour: [...storedRefunds, ...ret.labour],
    payments: ret.payments,
    total: ret.total,
    note: ret.note,
  });
  const after = versionOf({
    customerId: ret.customerId,
    returned,
    sold: soldOf(draft),
    billDiscount: body.billDiscount,
    labour,
    payments: tenders,
    total,
    note,
  });
  const changes = returnVersionChanges(before, after);
  if (changes.unchanged) throw new Refusal(400, { error: 'unchanged' });

  // Each bank amount taken off is answered (received, or for a refund sent); an answer naming no bank is the one
  // asked about for its method.
  const answers: BankAnswer[] = body.answers.map((a) => {
    const asked = changes.asked.filter((q) => q.method === a.method);
    const bankAccountId =
      a.bankAccountId === null && asked.length === 1 ? asked[0]!.bankAccountId : a.bankAccountId;
    return { ...a, bankAccountId };
  });
  const stored = correctedPayments({
    before: ret.payments,
    tenders,
    asked: changes.asked,
    answers,
  });
  if (!stored.ok) throw new Refusal(400, { error: stored.problem });
  if (answers.some((a) => a.giveBack?.via === 'transfer') && !ctx.allowed('sales.bill.correct_transfer'))
    throw needs('sales.bill.correct_transfer');

  // On account, either way, needs the customer's account; owing more needs credit, over the limit the permission.
  const onAccount = stored.payments
    .filter((p) => p.method === 'on_account')
    .reduce((t, p) => t + p.amount, 0);
  if (stored.payments.some((p) => p.method === 'on_account')) {
    const account = (
      await c.query<{ allowed: boolean; credit_limit: string | null; balance: string }>(
        `SELECT a.credit_allowed AS allowed, a.credit_limit::text,
           coalesce((SELECT balance FROM erp.party_balances WHERE party_id = a.party_id AND role = 'customer'), 0)::text
             AS balance
         FROM erp.customer_accounts a WHERE a.party_id = $1 AND a.deleted_at IS NULL`,
        [ret.customerId],
      )
    ).rows[0];
    if (!account) throw new Refusal(400, { error: 'credit_not_allowed' });
    const already = ret.payments.filter((p) => p.method === 'on_account').reduce((t, p) => t + p.amount, 0);
    if (onAccount > already) {
      if (!account.allowed) throw new Refusal(400, { error: 'credit_not_allowed' });
      if (
        account.credit_limit !== null &&
        Number(account.balance) - already + onAccount > Number(account.credit_limit) &&
        !ctx.allowed('pos.credit.over_limit')
      )
        throw needs('pos.credit.over_limit');
    }
  }

  const cashOf = (ps: readonly { method: PaymentMethodCode; amount: number }[]) =>
    ps.filter((p) => p.method === 'cash').reduce((t, p) => t + p.amount, 0);
  const cashDue = cashOf(stored.payments) - cashOf(ret.payments);
  const increment = Number(shop.increment);
  if (increment > 0 && cashDue % increment !== 0) throw new Refusal(400, { error: 'cash_not_whole' });

  const version = ret.version + 1;
  const number = `${ret.rootNumber}-${version}`;
  const kind = body.lines.length + soldLabour.length > 0 ? 'exchange' : 'return';
  const id = (await c.query<{ id: string }>('SELECT erp.uuid_v7() AS id')).rows[0]!.id;
  const locations = (
    await c.query<{ shop: string | null; damaged: string | null }>(
      `SELECT
         (SELECT id FROM erp.locations WHERE branch_id = $1 AND kind = 'shop' AND deleted_at IS NULL
          ORDER BY code LIMIT 1) AS shop,
         (SELECT id FROM erp.locations WHERE branch_id = $1 AND kind = 'damaged' AND deleted_at IS NULL
          ORDER BY code LIMIT 1) AS damaged`,
      [ret.branchId],
    )
  ).rows[0]!;
  const shopLocation = ret.lines.find((l) => l.locationId !== null)?.locationId ?? locations.shop;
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
       origin, correct_reason, correct_note, corrected_by_user_id, return_of_id, return_of_number, no_receipt_ref,
       note)
     VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, $8, $9, $10, $11, $12, $13, $14, $15, 0, 0, $16, $17, $18,
       $19, NULL, NULL, 'backoffice', 0, $20, $21, $22, $23, 'backoffice', $24, $25, $26, $27, $28, $29, $30)`,
    [
      id,
      ctx.tenantId,
      ret.branchId,
      ret.deviceId,
      number,
      kind,
      today,
      ctx.now,
      ret.sellerId,
      ret.customerId,
      ret.walkinPhone,
      ret.tierId,
      amounts.subtotal,
      amounts.lineDiscountTotal,
      amounts.billDiscount,
      total,
      cashDue,
      cashDue !== 0 ? 'pending' : 'not_applicable',
      JSON.stringify({
        correction: { ...body, billNote: note },
        replaces: { id: ret.id, number: ret.number },
      }),
      ret.noReceipt,
      labourTotal,
      ret.id,
      version,
      body.reason,
      body.note,
      ctx.userId,
      ret.original?.id ?? null,
      ret.original?.number ?? null,
      ret.noReceiptRef,
      note,
    ],
  );
  // The returned lines first, as the counter writes them: the refund per piece, a defective piece in Damaged (D-008).
  for (const [i, r] of returned.entries()) {
    const item = items.get(r.itemId);
    await c.query(
      `INSERT INTO erp.sales_lines (tenant_id, document_id, line_no, item_id, qty, list_price, unit_price,
         line_discount, bill_share, line_total, floor_price_at_sale, location_id, tax_code_id, original_line_id,
         return_reason_code, return_condition, return_note)
       VALUES ($1, $2, $3, $4, -($5::numeric / 1000), NULL, $6, 0, 0, $7, NULL, $8, $9, $10, $11, $12, $13)`,
      [
        ctx.tenantId,
        id,
        i + 1,
        r.itemId,
        r.qty,
        perUnit(money(r.refund), qty(r.qty)),
        -r.refund,
        r.condition === 'defective' ? (locations.damaged ?? shopLocation) : shopLocation,
        item?.tax_code_id ?? defaultTax,
        r.originalLineId,
        r.reason,
        r.condition,
        r.note,
      ],
    );
  }
  for (const [i, l] of draft.lines.entries()) {
    const a = amounts.lines[i]!;
    const item = items.get(l.itemId)!;
    await c.query(
      `INSERT INTO erp.sales_lines (tenant_id, document_id, line_no, item_id, qty, list_price, unit_price,
         line_discount, bill_share, line_total, floor_price_at_sale, location_id, tax_code_id, rate)
       VALUES ($1, $2, $3, $4, $5::numeric / 1000, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        ctx.tenantId,
        id,
        returned.length + i + 1,
        l.itemId,
        l.qty,
        l.list,
        l.unitPrice,
        a.listAmount - a.amount,
        a.billShare,
        a.net,
        l.floor,
        shopLocation,
        item.tax_code_id ?? defaultTax,
        l.rate ?? null,
      ],
    );
  }
  const itemLines = returned.length + draft.lines.length;
  for (const [i, l] of labourRefunds.entries())
    await c.query(
      `INSERT INTO erp.sales_labour_lines (tenant_id, document_id, line_no, fitter_party_id, amount,
         original_labour_line_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [ctx.tenantId, id, itemLines + i + 1, l.fitterId, l.amount, l.originalLabourLineId],
    );
  for (const [i, l] of soldLabour.entries())
    await c.query(
      `INSERT INTO erp.sales_labour_lines (tenant_id, document_id, line_no, fitter_party_id, amount)
       VALUES ($1, $2, $3, $4, $5)`,
      [ctx.tenantId, id, itemLines + labourRefunds.length + i + 1, l.fitterId, l.amount],
    );
  for (const [i, p] of stored.payments.entries())
    await c.query(
      `INSERT INTO erp.sales_payments (tenant_id, document_id, line_no, method_id, amount, reference, bank_account_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [ctx.tenantId, id, i + 1, methods.get(p.method)!.id, p.amount, p.reference, p.bankAccountId],
    );
  for (const [i, a] of answers.entries()) {
    const asked = changes.asked.find((q) => q.method === a.method && q.bankAccountId === a.bankAccountId)!;
    await c.query(
      `INSERT INTO erp.sales_correction_payments (tenant_id, document_id, line_no, method_id, bank_account_id,
         amount, received, give_back, reference, answered_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        ctx.tenantId,
        id,
        i + 1,
        methods.get(a.method)!.id,
        a.bankAccountId,
        asked.amount,
        a.received,
        a.giveBack?.via ?? null,
        a.giveBack?.via === 'transfer' ? a.giveBack.reference.trim() || null : null,
        ctx.userId,
      ],
    );
  }
  const replaced = await c.query(
    `UPDATE erp.sales_documents SET status = 'replaced' WHERE id = $1 AND status = 'finalized'`,
    [ret.id],
  );
  if (replaced.rowCount !== 1) throw new Refusal(409, { error: 'replaced' });

  const outcome = await postDocument(c, {
    tenantId: ctx.tenantId,
    type: 'return_correction',
    id,
    now: ctx.now,
  });
  if (outcome.status === 'failed') throw new Refusal(400, { error: 'posting_failed', code: outcome.code });

  await c.query(
    `INSERT INTO erp.audit_log (tenant_id, at, user_id, request_id, action, entity, entity_id, before, after)
     VALUES ($1, $2, $3, $4, 'return.corrected', 'sales_documents', $5, $6, $7)`,
    [
      ctx.tenantId,
      ctx.now,
      ctx.userId,
      ctx.requestId,
      id,
      JSON.stringify({ id: ret.id, number: ret.number, total: ret.total }),
      JSON.stringify({ number, total, cashDue, reason: body.reason, note: body.note }),
    ],
  );
  const out: SaleCorrectionResult = { id, number, cashDue };
  return new Created(out);
}
