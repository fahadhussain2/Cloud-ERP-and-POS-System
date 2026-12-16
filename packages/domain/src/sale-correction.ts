import type { PaymentMethodCode } from './tender';

// Correcting a bill in the back office (W2-50, D-159, posting rules §4.6). A finalized bill never changes (rule 3): the
// owner or a manager makes a new version that replaces it, and the books take only the difference. These are pure:
// the API refuses what `correctionProblems` finds, the page shows `saleVersionChanges`, and the stored payments come
// from `correctedPayments` once every bank asked about is answered.

/** Why a bill was corrected; the labels are i18n keys `correction.reason.<code>`. */
export const CORRECTION_REASONS = [
  'wrong_item',
  'wrong_price',
  'wrong_payment',
  'wrong_customer',
  'wrong_labour',
  'other',
] as const;
export type CorrectionReason = (typeof CORRECTION_REASONS)[number];

/** Bills up to this many days old may be corrected unless the shop says otherwise (owner, 16 Dec). */
export const DEFAULT_CORRECTION_WINDOW_DAYS = 90;

/**
 * The number of the version a corrected bill replaces, read from its own number (the root, then -1, -2…): `C03-S000412-1`
 * replaces `C03-S000412`, `-2` replaces `-1`. Null for a counter's own number. The desk tags a correction's row with
 * it (part C), whether or not the old version was pulled.
 */
export function replacedNumber(number: string): string | null {
  const m = /^([A-Z]\d{2,}-[A-Z]\d{6,})-([1-9]\d{0,3})$/.exec(number);
  if (m === null) return null;
  const version = Number(m[2]);
  return version === 1 ? m[1]! : `${m[1]!}-${version - 1}`;
}

export type CorrectionProblem =
  'not_permitted' | 'not_current' | 'voided' | 'has_return' | 'cash_waiting' | 'too_old' | 'kind';

export interface CorrectionCheckInput {
  /** The person holds `sales.bill.correct`. */
  permitted: boolean;
  /** The number of the version that already replaces it; null while it is current. */
  replacedBy: string | null;
  status: 'finalized' | 'voided';
  kind: 'sale' | 'return' | 'exchange';
  /** A return or exchange was made from it. */
  hasReturn: boolean;
  /** It has cash for the desk that the desk hasn't taken yet (the counter voids it instead). */
  cashWaiting: boolean;
  /** The day the bill was first sold (its version 0), `YYYY-MM-DD`. */
  soldOn: string;
  /** The shop's business day. */
  today: string;
  /** The shop's window (`tenants.correction_window_days`). */
  windowDays: number;
}

const DAY_MS = 86_400_000;
const days = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** Why a bill can't be corrected, in a fixed order (the plan's table); empty = it may be. */
export function correctionProblems(input: CorrectionCheckInput): CorrectionProblem[] {
  const out: CorrectionProblem[] = [];
  if (!input.permitted) out.push('not_permitted');
  if (input.replacedBy !== null) out.push('not_current');
  if (input.status === 'voided') out.push('voided');
  if (input.hasReturn) out.push('has_return');
  if (input.cashWaiting) out.push('cash_waiting');
  if (days(input.soldOn, input.today) > input.windowDays) out.push('too_old');
  if (input.kind !== 'sale') out.push('kind');
  return out;
}

export type ReasonProblem = 'reason_invalid' | 'note_required' | 'note_too_long';

/** A reason from the list, and a note (at most 200 characters) for Other. */
export function correctionReasonProblem(reason: string, note: string | null): ReasonProblem | null {
  if (!(CORRECTION_REASONS as readonly string[]).includes(reason)) return 'reason_invalid';
  if (note !== null && note.length > 200) return 'note_too_long';
  if (reason === 'other' && (note === null || note.trim() === '')) return 'note_required';
  return null;
}

/** A version of a bill as the correction compares it: money in paisa, quantities in thousandths. */
export interface SaleVersion {
  customerId: string | null;
  lines: readonly { itemId: string; qty: number; unitPrice: number }[];
  billDiscount: number;
  labour: readonly { fitterId: string; amount: number }[];
  /** The old version's as stored (a give-back is negative); the new version's tenders as typed. */
  payments: readonly { method: PaymentMethodCode; bankAccountId: string | null; amount: number }[];
  total: number;
}

export interface SaleVersionChanges {
  /** Nothing on the bill differs: the lines, the bill discount, Labour Charges, the customer and the payment. */
  unchanged: boolean;
  /** Items whose pieces changed (summed over their lines). */
  items: { itemId: string; before: number; after: number; removed: number; added: number }[];
  /** Fitters whose Labour Charges changed. */
  labour: { fitterId: string; before: number; after: number }[];
  /** Null when the customer is the same. */
  customer: { before: string | null; after: string | null } | null;
  /** Methods (and banks) whose amount changed. */
  payments: { method: PaymentMethodCode; bankAccountId: string | null; before: number; after: number }[];
  /** Bank and wallet amounts that went down: each is asked whether the bank received it anyway. */
  asked: { method: PaymentMethodCode; bankAccountId: string | null; amount: number }[];
  total: { before: number; after: number };
  /** The new version's cash less the old one's: above 0 the desk collects it, below 0 it gives it back. */
  cash: number;
}

/** Sums by key, in first-seen order. */
function summed<T>(rows: readonly T[], key: (r: T) => string, value: (r: T) => number): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) out.set(key(r), (out.get(key(r)) ?? 0) + value(r));
  return out;
}

const NOT_ASKED: ReadonlySet<PaymentMethodCode> = new Set(['cash', 'on_account']);
const payKey = (p: { method: PaymentMethodCode; bankAccountId: string | null }) =>
  `${p.method} ${p.bankAccountId ?? '-'}`;

/** A multiset of rows as sorted text, to compare two versions whatever the order of their lines. */
const bag = (rows: readonly unknown[]) => rows.map((r) => JSON.stringify(r)).sort();
const sameBag = (a: readonly unknown[], b: readonly unknown[]) =>
  JSON.stringify(bag(a)) === JSON.stringify(bag(b));

/**
 * What changed from `before` to `after` (golden: sale-version-changes.json). Items, fitters and payments are listed
 * in the old version's order, then the ones only the new version has.
 */
export function saleVersionChanges(before: SaleVersion, after: SaleVersion): SaleVersionChanges {
  const qtyOf = (v: SaleVersion) =>
    summed(
      v.lines,
      (l) => l.itemId,
      (l) => l.qty,
    );
  const oldQty = qtyOf(before);
  const newQty = qtyOf(after);
  const items: SaleVersionChanges['items'] = [];
  for (const itemId of new Set([...oldQty.keys(), ...newQty.keys()])) {
    const b = oldQty.get(itemId) ?? 0;
    const a = newQty.get(itemId) ?? 0;
    if (a !== b)
      items.push({ itemId, before: b, after: a, removed: Math.max(0, b - a), added: Math.max(0, a - b) });
  }

  const labourOf = (v: SaleVersion) =>
    summed(
      v.labour,
      (l) => l.fitterId,
      (l) => l.amount,
    );
  const oldLabour = labourOf(before);
  const newLabour = labourOf(after);
  const labour: SaleVersionChanges['labour'] = [];
  for (const fitterId of new Set([...oldLabour.keys(), ...newLabour.keys()])) {
    const b = oldLabour.get(fitterId) ?? 0;
    const a = newLabour.get(fitterId) ?? 0;
    if (a !== b) labour.push({ fitterId, before: b, after: a });
  }

  const paidOf = (v: SaleVersion) => summed(v.payments, payKey, (p) => p.amount);
  const oldPaid = paidOf(before);
  const newPaid = paidOf(after);
  const rows = new Map(
    [...before.payments, ...after.payments].map((p) => [
      payKey(p),
      { method: p.method, bankAccountId: p.bankAccountId },
    ]),
  );
  const payments: SaleVersionChanges['payments'] = [];
  const asked: SaleVersionChanges['asked'] = [];
  for (const [key, p] of rows) {
    const b = oldPaid.get(key) ?? 0;
    const a = newPaid.get(key) ?? 0;
    if (a === b) continue;
    payments.push({ ...p, before: b, after: a });
    if (a < b && !NOT_ASKED.has(p.method)) asked.push({ ...p, amount: b - a });
  }

  const cashOf = (v: SaleVersion) =>
    v.payments.filter((p) => p.method === 'cash').reduce((t, p) => t + p.amount, 0);
  const customer =
    before.customerId === after.customerId ? null : { before: before.customerId, after: after.customerId };
  const unchanged =
    customer === null &&
    payments.length === 0 &&
    before.billDiscount === after.billDiscount &&
    sameBag(before.lines, after.lines) &&
    sameBag(before.labour, after.labour);
  return {
    unchanged,
    items,
    labour,
    customer,
    payments,
    asked,
    total: { before: before.total, after: after.total },
    cash: cashOf(after) - cashOf(before),
  };
}

/** A payment the corrector typed: what the customer really paid, by method and bank. */
export interface CorrectionTender {
  method: PaymentMethodCode;
  bankAccountId: string | null;
  amount: number;
  reference?: string | null;
}

/** The answer to "Has the bank received Rs … for this bill?" (owner, 16 Dec: required, kept with the name). */
export interface BankAnswer {
  method: PaymentMethodCode;
  bankAccountId: string | null;
  received: boolean;
  /** Yes: the shop has it twice, so it is given back, in cash at the desk or by transfer from that bank. */
  giveBack: { via: 'cash' } | { via: 'transfer'; reference: string } | null;
}

export interface StoredPayment {
  method: PaymentMethodCode;
  bankAccountId: string | null;
  /** Negative for a give-back. */
  amount: number;
  reference: string | null;
}

export type PaymentsProblem =
  'answer_missing' | 'answer_unexpected' | 'give_back_missing' | 'give_back_unexpected' | 'reference_missing';

/**
 * The new version's payments as stored (golden: corrected-payments.json): the tenders in their order, then for each
 * bank that received the money anyway its amount kept (it did come) and given back. So the books' difference posts
 * Cr bank for No, and for Yes given back by transfer; nothing for Yes given back in cash at the desk.
 */
export function correctedPayments(input: {
  tenders: readonly CorrectionTender[];
  asked: SaleVersionChanges['asked'];
  answers: readonly BankAnswer[];
}): { ok: true; payments: StoredPayment[] } | { ok: false; problem: PaymentsProblem } {
  const answerOf = new Map<string, BankAnswer>();
  for (const a of input.answers) {
    const key = payKey(a);
    if (!input.asked.some((q) => payKey(q) === key) || answerOf.has(key))
      return { ok: false, problem: 'answer_unexpected' };
    answerOf.set(key, a);
  }
  const payments: StoredPayment[] = input.tenders.map((t) => ({
    method: t.method,
    bankAccountId: t.bankAccountId,
    amount: t.amount,
    reference: t.reference ?? null,
  }));
  for (const q of input.asked) {
    const a = answerOf.get(payKey(q));
    if (a === undefined) return { ok: false, problem: 'answer_missing' };
    if (!a.received) {
      if (a.giveBack !== null) return { ok: false, problem: 'give_back_unexpected' };
      continue;
    }
    if (a.giveBack === null) return { ok: false, problem: 'give_back_missing' };
    if (a.giveBack.via === 'transfer' && a.giveBack.reference.trim() === '')
      return { ok: false, problem: 'reference_missing' };
    payments.push({ method: q.method, bankAccountId: q.bankAccountId, amount: q.amount, reference: null });
    payments.push(
      a.giveBack.via === 'cash'
        ? { method: 'cash', bankAccountId: null, amount: -q.amount, reference: null }
        : {
            method: q.method,
            bankAccountId: q.bankAccountId,
            amount: -q.amount,
            reference: a.giveBack.reference.trim(),
          },
    );
  }
  return { ok: true, payments };
}
