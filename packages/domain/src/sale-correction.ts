import type { ReturnCondition, ReturnReason } from './bill';
import type { PaymentMethodCode } from './tender';

// Correcting a bill in the back office (W2-50, D-159, posting rules §4.6). A finalized bill never changes (rule 3): the
// owner or a manager makes a new version that replaces it, and the books take only the difference. These are pure:
// the API refuses what `correctionProblems` finds, the page shows `saleVersionChanges`, and the stored payments come
// from `correctedPayments` once every bank asked about is answered. A return or exchange is corrected the same way
// (W2-54, D-164, posting rules §4.7): `returnVersionChanges` says what changed on it.

/** Why a bill was corrected; the labels are i18n keys `correction.reason.<code>`. */
export const CORRECTION_REASONS = [
  'wrong_item',
  'wrong_price',
  'wrong_payment',
  'wrong_customer',
  'wrong_labour',
  'other',
] as const;
/** Why a return or exchange was corrected (W2-54): its customer never changes, and its condition may be wrong. */
export const RETURN_CORRECTION_REASONS = [
  'wrong_item',
  'wrong_price',
  'wrong_payment',
  'wrong_labour',
  'wrong_condition',
  'other',
] as const;
export type CorrectionReason =
  (typeof CORRECTION_REASONS)[number] | (typeof RETURN_CORRECTION_REASONS)[number];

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
  | 'not_permitted'
  | 'not_current'
  | 'voided'
  | 'has_return'
  | 'cash_waiting'
  | 'too_old'
  | 'original_replaced';

export interface CorrectionCheckInput {
  /** The person holds `sales.bill.correct` for a sale, `sales.return.correct` for a return or exchange (W2-54). */
  permitted: boolean;
  /** The number of the version that already replaces it; null while it is current. */
  replacedBy: string | null;
  status: 'finalized' | 'voided';
  kind: 'sale' | 'return' | 'exchange';
  /** A return or exchange was made from it. */
  hasReturn: boolean;
  /** It has cash for the desk, or a refund, that the desk hasn't settled yet (the counter voids it instead). */
  cashWaiting: boolean;
  /** The day it was first made (its version 0), `YYYY-MM-DD`. */
  soldOn: string;
  /** The shop's business day. */
  today: string;
  /** The shop's window for a sale (`tenants.correction_window_days`). */
  windowDays: number;
  /** The return window (`tenants.return_window_days`), which a return or exchange takes instead (W2-54, answer 3). */
  returnWindowDays: number;
  /**
   * A return or exchange of a bill's replaced version: only an offline counter makes one, flagged
   * `return_of_corrected_bill` for the owner, so it is left to that review.
   */
  originalReplaced: boolean;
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
  const window = input.kind === 'sale' ? input.windowDays : input.returnWindowDays;
  if (days(input.soldOn, input.today) > window) out.push('too_old');
  if (input.originalReplaced) out.push('original_replaced');
  return out;
}

export type ReasonProblem = 'reason_invalid' | 'note_required' | 'note_too_long';

/** A reason from the list (a sale's, or a return's), and a note (at most 200 characters) for Other. */
export function correctionReasonProblem(
  reason: string,
  note: string | null,
  kind: 'sale' | 'return' = 'sale',
): ReasonProblem | null {
  const reasons: readonly string[] = kind === 'sale' ? CORRECTION_REASONS : RETURN_CORRECTION_REASONS;
  if (!reasons.includes(reason)) return 'reason_invalid';
  if (note !== null && note.length > 200) return 'note_too_long';
  if (reason === 'other' && (note === null || note.trim() === '')) return 'note_required';
  return null;
}

/** A version of a bill as the correction compares it: money in paisa, quantities in thousandths. */
export interface SaleVersion {
  customerId: string | null;
  /** `rate`: the line's price before its discount (`linePrice`, W2-79), said of both versions or of neither. */
  lines: readonly { itemId: string; qty: number; unitPrice: number; rate?: number }[];
  billDiscount: number;
  labour: readonly { fitterId: string; amount: number }[];
  /** The old version's as stored (`paidNow` leaves out what is settled); the new version's tenders as typed. */
  payments: readonly { method: PaymentMethodCode; bankAccountId: string | null; amount: number }[];
  total: number;
  /** The note printed on it (W2-75), tidied; none when left out. */
  note?: string | null;
}

export interface SaleVersionChanges {
  /**
   * Nothing on the bill differs: the lines, the bill discount, Labour Charges, the customer, the payment, the note and
   * how a line's price reads (which move no money, so nothing else here tells of them).
   */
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
  asked: AskedPayment[];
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

interface Paid {
  method: PaymentMethodCode;
  bankAccountId: string | null;
  amount: number;
}

/**
 * A version's stored payments in two parts: what it is paid by now, and what earlier corrections settled, which the
 * next correction neither shows nor asks about again. A settled pair is a bank or wallet amount that came (or a refund
 * that went out) though the bill says otherwise, and what was given (or collected) back for it: `correctedPayments`
 * stores the two one after the other, after the tenders. A sale's tenders are all above 0, so no two of them pair up;
 * on a return, a refund sent and the same amount collected back is what a settled pair means, typed or stored.
 */
export function paidNow<P extends Paid>(
  payments: readonly P[],
): { now: P[]; settled: { kept: P; back: P }[] } {
  const now = [...payments];
  const settled: { kept: P; back: P }[] = [];
  while (now.length > 1) {
    const kept = now.at(-2)!;
    const back = now.at(-1)!;
    if (NOT_ASKED.has(kept.method) || kept.amount === 0 || kept.amount + back.amount !== 0) break;
    settled.unshift({ kept, back });
    now.length -= 2;
  }
  return { now, settled };
}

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

  const was = paidNow(before.payments).now;
  const paidOf = (ps: SaleVersion['payments']) => summed(ps, payKey, (p) => p.amount);
  const oldPaid = paidOf(was);
  const newPaid = paidOf(after.payments);
  const rows = new Map(
    [...was, ...after.payments].map((p) => [payKey(p), { method: p.method, bankAccountId: p.bankAccountId }]),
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

  const cashOf = (ps: SaleVersion['payments']) =>
    ps.filter((p) => p.method === 'cash').reduce((t, p) => t + p.amount, 0);
  const customer =
    before.customerId === after.customerId ? null : { before: before.customerId, after: after.customerId };
  const unchanged =
    customer === null &&
    payments.length === 0 &&
    before.billDiscount === after.billDiscount &&
    sameBag(before.lines, after.lines) &&
    sameBag(before.labour, after.labour) &&
    (before.note ?? null) === (after.note ?? null);
  return {
    unchanged,
    items,
    labour,
    customer,
    payments,
    asked,
    total: { before: before.total, after: after.total },
    cash: cashOf(after.payments) - cashOf(was),
  };
}

/**
 * A version of a return or exchange as the correction compares it (W2-54): its returned pieces, by original line
 * (`key`: the original line's id, or `item:<id>` without a receipt), and what it sold, refunded and paid. Labour
 * Charges and payments as stored: a refund is negative.
 */
export interface ReturnVersion {
  customerId: string | null;
  returned: readonly {
    key: string;
    itemId: string;
    /** Pieces back, above 0. */
    qty: number;
    condition: ReturnCondition;
    reason: ReturnReason;
    /** The line's refund (refundFor), above 0. */
    refund: number;
  }[];
  sold: SaleVersion['lines'];
  billDiscount: number;
  labour: SaleVersion['labour'];
  payments: SaleVersion['payments'];
  total: number;
  /** The return's own note (W2-75), as a bill's. */
  note?: string | null;
}

type ByCondition = Record<ReturnCondition, number>;

export interface ReturnVersionChanges {
  /** Nothing on the document differs: returned pieces (their reason too), refunds, sold lines, labour, payments, note. */
  unchanged: boolean;
  /** Original lines whose pieces back changed, in either condition. */
  returned: { key: string; itemId: string; before: ByCondition; after: ByCondition }[];
  refund: { before: number; after: number };
  /** An exchange's sold items whose pieces changed, as `saleVersionChanges` has them. */
  sold: SaleVersionChanges['items'];
  labour: SaleVersionChanges['labour'];
  customer: SaleVersionChanges['customer'];
  payments: SaleVersionChanges['payments'];
  /** Money in that went down is asked as received; a refund sent by a bank or wallet that went down, as sent. */
  asked: AskedPayment[];
  total: { before: number; after: number };
  /** The new version's cash less the old one's: above 0 the desk collects it, below 0 it pays it out. */
  cash: number;
}

/**
 * What changed from `before` to `after` on a return or exchange (golden: return-version-changes.json). Its sold
 * lines, Labour Charges and payments as a bill's (`saleVersionChanges`); the returned pieces per original line and
 * condition; and each bank or wallet amount to ask about, in money in (received) or a refund (sent).
 */
export function returnVersionChanges(before: ReturnVersion, after: ReturnVersion): ReturnVersionChanges {
  const asSale = (v: ReturnVersion): SaleVersion => ({
    customerId: v.customerId,
    lines: v.sold,
    billDiscount: v.billDiscount,
    labour: v.labour,
    payments: v.payments,
    total: v.total,
    note: v.note ?? null,
  });
  const sale = saleVersionChanges(asSale(before), asSale(after));

  const piecesOf = (v: ReturnVersion) => {
    const m = new Map<string, { itemId: string; pieces: ByCondition }>();
    for (const r of v.returned) {
      const was = m.get(r.key) ?? { itemId: r.itemId, pieces: { resellable: 0, defective: 0 } };
      was.pieces[r.condition] += r.qty;
      m.set(r.key, was);
    }
    return m;
  };
  const oldPieces = piecesOf(before);
  const newPieces = piecesOf(after);
  const none: ByCondition = { resellable: 0, defective: 0 };
  const returned: ReturnVersionChanges['returned'] = [];
  for (const key of new Set([...oldPieces.keys(), ...newPieces.keys()])) {
    const b = oldPieces.get(key);
    const a = newPieces.get(key);
    const was = b?.pieces ?? none;
    const now = a?.pieces ?? none;
    if (was.resellable !== now.resellable || was.defective !== now.defective)
      returned.push({ key, itemId: (b ?? a)!.itemId, before: { ...was }, after: { ...now } });
  }
  const refundOf = (v: ReturnVersion) => v.returned.reduce((t, r) => t + r.refund, 0);

  const asked: AskedPayment[] = [];
  for (const { before: b, after: a, ...key } of sale.payments) {
    if (NOT_ASKED.has(key.method)) continue;
    if (b > 0 && a < b) asked.push({ ...key, amount: b - Math.max(a, 0), direction: 'received' });
    if (b < 0 && a > b) asked.push({ ...key, amount: Math.min(a, 0) - b, direction: 'sent' });
  }

  return {
    unchanged: sale.unchanged && sameBag(before.returned, after.returned),
    returned,
    refund: { before: refundOf(before), after: refundOf(after) },
    sold: sale.items,
    labour: sale.labour,
    customer: sale.customer,
    payments: sale.payments,
    asked,
    total: sale.total,
    cash: sale.cash,
  };
}

/**
 * A bank or wallet amount the correction asks about: money in that went down (`received`, a bill's, as W2-50 asks
 * it), or a refund sent by a bank or wallet that went down (`sent`, W2-54). Absent: received.
 */
export interface AskedPayment {
  method: PaymentMethodCode;
  bankAccountId: string | null;
  amount: number;
  direction?: 'received' | 'sent';
}

/** A payment the corrector typed: what the customer really paid, by method and bank. */
export interface CorrectionTender {
  method: PaymentMethodCode;
  bankAccountId: string | null;
  amount: number;
  reference?: string | null;
}

/**
 * The answer to "Has the bank received Rs … for this bill?" (owner, 16 Dec: required, kept with the name), or for a
 * refund (W2-54) "Has the bank sent Rs … to the customer?": `received` then means it was sent.
 */
export interface BankAnswer {
  method: PaymentMethodCode;
  bankAccountId: string | null;
  received: boolean;
  /**
   * Yes, money in: the shop has it twice, so it is given back, in cash at the desk or by transfer from that bank.
   * Yes, a refund: the customer has it, so the extra is collected back in cash at the desk or put on their account.
   * A transfer's reference may be empty (D-187).
   */
  giveBack: { via: 'cash' } | { via: 'transfer'; reference: string } | { via: 'on_account' } | null;
}

export interface StoredPayment {
  method: PaymentMethodCode;
  bankAccountId: string | null;
  /** Negative for a give-back. */
  amount: number;
  reference: string | null;
}

export type PaymentsProblem =
  'answer_missing' | 'answer_unexpected' | 'give_back_missing' | 'give_back_unexpected' | 'give_back_invalid';

/** How the extra may come back: money in by cash or transfer, a refund by cash or on account (W2-54). */
const GIVE_BACK: Record<'received' | 'sent', readonly string[]> = {
  received: ['cash', 'transfer'],
  sent: ['cash', 'on_account'],
};

/**
 * The new version's payments as stored (golden: corrected-payments.json): the tenders in their order, then for each
 * bank that received the money anyway its amount kept (it did come) and given back. So the books' difference posts
 * Cr bank for No, and for Yes given back by transfer; nothing for Yes given back in cash at the desk. A refund sent
 * anyway (W2-54) is kept as sent and the extra collected back: in cash at the desk, or on the customer's account.
 *
 * What an earlier correction settled is stored again after them, so the bank and the desk keep the same figures. When
 * the bill is now paid by more at that same bank, the bank already has that money: its give-back is undone first, and
 * the cash comes back to the desk. A give-back by transfer nets to nothing at its own bank, so it isn't repeated.
 */
export function correctedPayments(input: {
  /** The replaced version's payments, as stored. */
  before: readonly (Paid & { reference?: string | null })[];
  tenders: readonly CorrectionTender[];
  asked: readonly AskedPayment[];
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
    const direction = q.direction ?? 'received';
    if (!GIVE_BACK[direction].includes(a.giveBack.via)) return { ok: false, problem: 'give_back_invalid' };
    // Money in is kept (+) and given back (−); a refund is kept as sent (−) and collected back (+).
    const sign = direction === 'received' ? 1 : -1;
    payments.push({
      method: q.method,
      bankAccountId: q.bankAccountId,
      amount: sign * q.amount,
      reference: null,
    });
    payments.push(
      a.giveBack.via === 'transfer'
        ? {
            method: q.method,
            bankAccountId: q.bankAccountId,
            amount: -sign * q.amount,
            reference: a.giveBack.reference.trim() || null,
          }
        : { method: a.giveBack.via, bankAccountId: null, amount: -sign * q.amount, reference: null },
    );
  }

  const { now, settled } = paidNow(input.before);
  // What each bank is paid beyond what it was: the old version's taken off the tenders.
  const more = summed(
    [...input.tenders, ...now.map((p) => ({ ...p, amount: -p.amount }))],
    payKey,
    (p) => p.amount,
  );
  for (const { kept, back } of settled) {
    const key = payKey(kept);
    if (payKey(back) === key) continue;
    const sign = Math.sign(kept.amount);
    const extra = more.get(key) ?? 0;
    const undone = Math.min(sign * kept.amount, Math.max(0, sign * extra));
    more.set(key, extra - sign * undone);
    const left = kept.amount - sign * undone;
    if (left === 0) continue;
    for (const [p, amount] of [
      [kept, left],
      [back, -left],
    ] as const)
      payments.push({
        method: p.method,
        bankAccountId: p.bankAccountId,
        amount,
        reference: p.reference ?? null,
      });
  }
  return { ok: true, payments };
}
