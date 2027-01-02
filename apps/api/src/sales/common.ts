import type { CorrectionLookups, CorrectionProblemCode, TierPrice } from '@erp/contracts';
import {
  billNote,
  correctionProblems,
  linePrice,
  money,
  paymentBank,
  type Bill,
  type BillLine,
  type MethodBanks,
  type PaymentMethodCode,
  type SaleVersion,
} from '@erp/domain';
import type pg from 'pg';

import { shopDay } from '../lock';

// What correcting a bill (routes.ts, W2-50) and a return or exchange (return-correction.ts, W2-54) share: the
// document as stored, why it can't be corrected, the page's choices, and the shop's payment methods with their banks.

export type Client = pg.ClientBase;

export class Created {
  constructor(readonly body: unknown) {}
}

export class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body['error']));
  }
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StoredBill {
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
  /** The note printed on it (W2-75, D-184). */
  note: string | null;
  tierId: string;
  billDiscount: number;
  total: number;
  cashDue: number;
  handoverStatus: 'not_applicable' | 'pending' | 'received' | 'paid_out';
  replacedBy: { id: string; number: string } | null;
  hasReturn: boolean;
  /** A return or exchange's bill (W2-54): its id, number and status; null without a receipt and on a sale. */
  original: {
    id: string;
    number: string;
    status: 'finalized' | 'voided' | 'replaced';
    soldOn: string;
  } | null;
  noReceipt: boolean;
  noReceiptRef: string | null;
  lines: {
    lineNo: number;
    itemId: string;
    code: string;
    name: string;
    qty: number;
    unitPrice: number;
    listPrice: number | null;
    /** As stored (W2-79): null where the list price and what was paid say it. */
    rate: number | null;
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
export async function loadBill(c: Client, id: string): Promise<StoredBill | null> {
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
    note: string | null;
    price_tier_id: string;
    bill_discount: string;
    total: string;
    cash_due: string;
    handover_status: StoredBill['handoverStatus'];
    replaced_by_id: string | null;
    replaced_by_number: string | null;
    has_return: boolean;
    return_of_id: string | null;
    return_of_number: string | null;
    original_status: StoredBill['status'] | null;
    original_sold_on: string | null;
    no_receipt: boolean;
    no_receipt_ref: string | null;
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
       d.note,
       d.price_tier_id, d.bill_discount, d.total, d.cash_due, d.handover_status,
       r.id AS replaced_by_id, r.number AS replaced_by_number,
       EXISTS (SELECT 1 FROM erp.sales_documents x WHERE x.return_of_id IN (SELECT id FROM up)) AS has_return,
       d.return_of_id, d.return_of_number, o.status AS original_status, o.business_date::text AS original_sold_on,
       d.no_receipt, d.no_receipt_ref
     FROM erp.sales_documents d
     JOIN up root ON root.replaces_id IS NULL
     JOIN erp.price_tiers tier ON tier.id = d.price_tier_id
     JOIN erp.users seller ON seller.id = d.salesperson_user_id
     LEFT JOIN erp.devices dev ON dev.id = d.device_id
     LEFT JOIN erp.sales_documents r ON r.replaces_id = d.id
     LEFT JOIN erp.sales_documents o ON o.id = d.return_of_id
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
    rate: string | null;
    allows_fraction: boolean;
    location_id: string | null;
  }>(
    `SELECT l.line_no, l.item_id, i.code, i.name, (l.qty * 1000)::bigint::text AS qty, l.unit_price, l.list_price, l.rate,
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
    note: d.note,
    tierId: d.price_tier_id,
    billDiscount: Number(d.bill_discount),
    total: Number(d.total),
    cashDue: Number(d.cash_due),
    handoverStatus: d.handover_status,
    replacedBy:
      d.replaced_by_id === null ? null : { id: d.replaced_by_id, number: d.replaced_by_number ?? '' },
    hasReturn: d.has_return,
    original:
      d.return_of_id === null
        ? null
        : {
            id: d.return_of_id,
            number: d.return_of_number ?? '',
            status: d.original_status ?? 'finalized',
            soldOn: d.original_sold_on ?? '',
          },
    noReceipt: d.no_receipt,
    noReceiptRef: d.no_receipt_ref,
    lines: lines.rows.map((l) => ({
      lineNo: l.line_no,
      itemId: l.item_id,
      code: l.code,
      name: l.name,
      qty: Number(l.qty),
      unitPrice: Number(l.unit_price),
      listPrice: l.list_price === null ? null : Number(l.list_price),
      rate: l.rate === null ? null : Number(l.rate),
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

/**
 * Why this bill, return or exchange can't be corrected now (the shop's windows and day included), in the rules' order:
 * a sale takes the correction window, a return or exchange the return window (W2-54).
 */
export async function problemsOf(c: Client, bill: StoredBill, now: Date, permitted: boolean) {
  const { today } = await shopDay(c, now);
  const shop = (
    await c.query<{ days: number; return_days: number }>(
      'SELECT correction_window_days AS days, return_window_days AS return_days FROM erp.tenants',
    )
  ).rows[0]!;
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
    windowDays: shop.days,
    returnWindowDays: shop.return_days,
    originalReplaced: bill.original?.status === 'replaced',
  });
  return {
    problems: problems as CorrectionProblemCode[],
    today,
    windowDays: bill.kind === 'sale' ? shop.days : shop.return_days,
  };
}
/**
 * The correction page's choices: the default tier, the methods with their banks (a hidden one only when the document
 * was paid by it, W2-69), the fitters (and any on the bill).
 */
export async function lookupsOf(
  c: Client,
  billFitters: readonly string[],
  paidBy: readonly PaymentMethodCode[],
): Promise<CorrectionLookups> {
  const methods = (
    await c.query<{ id: string; code: PaymentMethodCode; name: string; requires_reference: boolean }>(
      `SELECT id, code, name, requires_reference FROM erp.payment_methods
       WHERE (is_active OR code = ANY($1::text[])) AND deleted_at IS NULL ORDER BY sort, code`,
      [paidBy],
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

/** A stored line's price before its own discount (W2-79, D-188). */
export const rateOf = (l: { listPrice: number | null; unitPrice: number; rate: number | null }): number =>
  linePrice({
    list: l.listPrice === null ? null : money(l.listPrice),
    unitPrice: money(l.unitPrice),
    rate: l.rate === null ? null : money(l.rate),
  });

/**
 * A corrected line with the rate it was sent with. Left out (a page from before the update), a line of the old version
 * keeps its own. The rate is stored only where `list` and what is paid don't say it already, as on the counter.
 */
export function withRate(
  line: BillLine,
  sent: number | undefined,
  old: readonly { itemId: string; unitPrice: number; listPrice: number | null; rate: number | null }[],
): BillLine {
  const same = old.find((l) => l.itemId === line.itemId && l.unitPrice === line.unitPrice);
  const rate = sent ?? (same && rateOf(same));
  return rate === undefined || rate === linePrice(line) ? line : { ...line, rate: money(rate) };
}

/** A corrected version's sold lines, as `versionOf` takes them. */
export const soldOf = (bill: Bill) =>
  bill.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice, rate: linePrice(l) }));

/** A version as the rules compare it: the same keys in the same order for both. */
export const versionOf = (v: {
  customerId: string | null;
  lines: readonly { itemId: string; qty: number; unitPrice: number; rate: number }[];
  billDiscount: number;
  labour: readonly { fitterId: string; amount: number }[];
  payments: readonly { method: PaymentMethodCode; bankAccountId: string | null; amount: number }[];
  total: number;
  note: string | null;
}): SaleVersion => ({
  customerId: v.customerId,
  lines: v.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice, rate: l.rate })),
  billDiscount: v.billDiscount,
  labour: v.labour.map((l) => ({ fitterId: l.fitterId, amount: l.amount })),
  payments: v.payments.map((p) => ({ method: p.method, bankAccountId: p.bankAccountId, amount: p.amount })),
  total: v.total,
  note: v.note,
});

/**
 * The new version's own note (W2-75, D-184): as sent, tidied; the old version's when the request leaves it out (a page
 * opened before the update).
 */
export const noteAfter = (sent: string | null | undefined, now: string | null): string | null =>
  sent === undefined ? now : billNote(sent);

/**
 * The shop's payment methods by code, and `bankOf`: the bank a payment goes to, as the counter names it (the method's
 * own when there is one, W2-23); refused when the method or bank is unknown.
 */
export async function paymentMethodsOf(c: Client) {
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
  return { methods, bankOf };
}

/** Each item's price in every tier, by item. */
export async function pricesOf(c: Client, itemIds: readonly string[]): Promise<Map<string, TierPrice[]>> {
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
