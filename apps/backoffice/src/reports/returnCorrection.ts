import type { ReturnCorrectionRequest, ReturnCorrectionView } from '@erp/contracts';
import {
  billAmounts,
  billNote,
  correctedPayments,
  money,
  mulQty,
  qty,
  refundFor,
  RETURN_CORRECTION_REASONS,
  returnVersionChanges,
  type AskedPayment,
  type BankAnswer,
  type Bill,
  type CorrectionReason,
  type PaymentMethodCode,
  type ReturnCondition,
  type ReturnReason,
  type ReturnVersion,
  type ReturnVersionChanges,
} from '@erp/domain';

import { moneyValue, qtyValue } from '../catalog/data';
import { bankOf, isBlank, newKey, payKey, priceIn, type DraftLine } from './correction';

// The return correction page's working (W2-54 part B, D-164): the return or exchange as it was, the corrector's
// changes, and what they come to, worked out with the rules the server checks with (@erp/domain: refundFor,
// returnVersionChanges, correctedPayments), so the page shows the same refund, the same bank questions and the same
// cash difference the server will take. A refund is worked out from the bill's line (what is left of it), never typed;
// without a receipt, from the refund per piece. Payments are shown as amounts with their sign kept apart: a refund is
// negative in the books. Nothing here calls the API.

type View = ReturnCorrectionView;
type Doc = View['document'];

/** One row of pieces back: a line of the bill (`originalLineNo`), or an item returned without a receipt. */
export interface DraftReturned {
  key: string;
  originalLineNo: number | null;
  itemId: string;
  code: string;
  name: string;
  allowsFraction: boolean;
  /** Pieces back, as typed; 0 leaves the row out. */
  qty: string;
  /** Without a receipt: the refund per piece, as typed; '' for a bill's line (its refund is worked out). */
  price: string;
  condition: ReturnCondition;
  reason: ReturnReason;
  note: string | null;
  /** As the return had it; null for a row it didn't have. */
  was: { qty: number; condition: ReturnCondition; unitPrice: number } | null;
}

/** A refund or a payment: the amount as typed (above 0), with the sign it is stored with. */
export interface ReturnPayment {
  key: string;
  method: PaymentMethodCode;
  bankAccountId: string | null;
  reference: string;
  amount: string;
  /** −1: paid to the customer (a refund); 1: paid by the customer (an exchange's difference). */
  sign: 1 | -1;
  /** As stored, signed; null for one added. */
  was: number | null;
  removed: boolean;
}

/**
 * The answer to a bank question. Money in taken off: "Has the bank received it?", Yes giving it back in cash or by
 * transfer. A refund lowered: "Has the bank sent it?", Yes collecting the extra back in cash or on the customer's
 * account.
 */
export interface ReturnAnswer {
  received: boolean | null;
  via: 'cash' | 'transfer' | 'on_account' | null;
  reference: string;
}

export interface ReturnDraft {
  returned: DraftReturned[];
  /** The bill's Labour Charges refunded, by its labour line number. */
  labour: Record<number, boolean>;
  /** An exchange's sold lines, as a bill's. */
  sold: DraftLine[];
  billDiscount: string;
  payments: ReturnPayment[];
  /** By `payKey`. */
  answers: Record<string, ReturnAnswer>;
  reason: CorrectionReason | '';
  note: string;
  /** The return's own note, as a bill's (W2-75, D-184). */
  billNote: string | null;
}

const plain = (minor: number, minorUnits: number) => {
  const sign = minor < 0 ? '-' : '';
  const a = Math.abs(minor);
  if (minorUnits === 0) return `${sign}${a}`;
  const unit = 10 ** minorUnits;
  const rest = a % unit;
  return rest === 0
    ? `${sign}${Math.floor(a / unit)}`
    : `${sign}${Math.floor(a / unit)}.${String(rest).padStart(minorUnits, '0')}`;
};
const qtyPlain = (thousandths: number) => {
  const rest = thousandths % 1000;
  return rest === 0 ? String(thousandths / 1000) : (thousandths / 1000).toFixed(3).replace(/0+$/, '');
};
const amountOf = (thousandths: number, unitPrice: number) =>
  Number(mulQty(qty(thousandths), money(unitPrice)));

/** A row of pieces back from a stored one. */
function rowOf(r: Doc['returned'][number], units: number): DraftReturned {
  return {
    key: newKey('r'),
    originalLineNo: r.originalLineNo,
    itemId: r.itemId,
    code: r.code,
    name: r.name,
    allowsFraction: r.allowsFraction,
    qty: qtyPlain(r.qty),
    price: r.originalLineNo === null ? plain(r.unitPrice, units) : '',
    condition: r.condition,
    reason: r.reason,
    note: r.note,
    was: { qty: r.qty, condition: r.condition, unitPrice: r.unitPrice },
  };
}

/**
 * The page as it opens: a row for each line of the bill (the ones not returned at 0, a line returned in two conditions
 * as two rows), then the pieces without a receipt; the refund and any payment by method and bank, as given.
 */
export function returnDraftOf(view: View): ReturnDraft {
  const d = view.document;
  const units = view.money.minorUnits;
  const returned: DraftReturned[] = [];
  for (const l of d.originalLines) {
    const rows = d.returned.filter((r) => r.originalLineNo === l.lineNo);
    if (rows.length > 0) returned.push(...rows.map((r) => rowOf(r, units)));
    else
      returned.push({
        key: newKey('r'),
        originalLineNo: l.lineNo,
        itemId: l.itemId,
        code: l.code,
        name: l.name,
        allowsFraction: l.allowsFraction,
        qty: '0',
        price: '',
        condition: 'resellable',
        reason: 'wrong_part',
        note: null,
        was: null,
      });
  }
  const linked = new Set(d.originalLines.map((l) => l.lineNo));
  for (const r of d.returned)
    if (r.originalLineNo === null || !linked.has(r.originalLineNo)) returned.push(rowOf(r, units));

  const byKey = new Map<string, ReturnPayment>();
  for (const p of d.payments) {
    const key = payKey(p);
    const had = byKey.get(key);
    const amount = (had?.was ?? 0) + p.amount;
    byKey.set(key, {
      key: had?.key ?? newKey('p'),
      method: p.method,
      bankAccountId: p.bankAccountId,
      reference: had?.reference ?? p.reference ?? '',
      amount: plain(Math.abs(amount), units),
      sign: amount < 0 ? -1 : 1,
      was: amount,
      removed: false,
    });
  }
  // What a corrected version collected back or gave back is no payment to offer again (as on a bill's page).
  const direction = Math.sign(d.total);
  const payments = [...byKey.values()].filter((p) => p.was !== 0 && Math.sign(p.was ?? 0) === direction);

  return {
    returned,
    labour: Object.fromEntries(d.labour.map((l) => [l.lineNo, l.refunded])),
    sold: d.lines.map((l) => ({
      key: newKey('l'),
      itemId: l.itemId,
      code: l.code,
      name: l.name,
      allowsFraction: l.allowsFraction,
      prices: l.prices,
      qty: qtyPlain(l.qty),
      price: plain(l.unitPrice, units),
      list: l.listPrice,
      disc: null,
      was: {
        code: l.code,
        name: l.name,
        qty: l.qty,
        unitPrice: l.unitPrice,
        disc:
          l.listPrice === null
            ? null
            : Math.max(0, amountOf(l.qty, l.listPrice) - amountOf(l.qty, l.unitPrice)),
      },
      bargained: priceIn(l.prices, d.tierId, view.lookups.defaultTierId) !== l.unitPrice,
    })),
    billDiscount: plain(d.billDiscount, units),
    payments,
    answers: {},
    reason: '',
    note: '',
    billNote: d.note,
  };
}

/** Cancel this return: nothing back, nothing sold, no Labour Charges refunded and every payment taken off. */
export function cancelled(draft: ReturnDraft): ReturnDraft {
  return {
    ...draft,
    returned: draft.returned.map((r) => ({ ...r, qty: '0' })),
    labour: Object.fromEntries(Object.keys(draft.labour).map((k) => [k, false])),
    sold: [],
    payments: draft.payments.filter((p) => p.was !== null).map((p) => ({ ...p, removed: true })),
  };
}

export type ReturnProblem =
  | 'item'
  | 'disc'
  | 'disc_split'
  | 'disc_over'
  | 'bill_discount'
  | 'bill_discount_over'
  | 'qty'
  | 'qty_whole'
  | 'over'
  | 'price'
  | 'amount'
  | 'reference'
  | 'bank'
  | 'payments_mismatch'
  | 'answer'
  | 'give_back'
  | 'give_back_reference'
  | 'reason'
  | 'note'
  | 'unchanged'
  | 'transfer_owner';

export interface ReturnWorked {
  /** Field problems by row key (`r1:qty`, `l2:price`, `p3:amount`…); the page shows them at their fields. */
  fields: Record<string, ReturnProblem>;
  /** Each row's refund, by its key. */
  refundOf: Record<string, number>;
  refunds: number;
  /** The Labour Charges refunded (above 0) and an exchange's own, kept as they are. */
  labourRefunds: number;
  charged: number;
  /** An exchange's sold lines after their discounts, the bill discount, and what they come to. */
  items: number;
  billDiscount: number;
  sold: number;
  /** The document's total: below 0 a refund, above 0 what the customer pays (an exchange). */
  total: number;
  oldTotal: number;
  covered: number;
  asked: AskedPayment[];
  /** What the desk collects (> 0) or pays out (< 0), once every question is answered; null before. */
  cashDue: number | null;
  changes: ReturnVersionChanges | null;
  /** The first thing stopping Correct the return, else null. */
  blocker: ReturnProblem | null;
  asks: Record<string, 'answer' | 'give_back' | 'give_back_reference'>;
  why: 'reason' | 'note' | null;
  /** The document's own problems, with no box: a toast. */
  whole: 'payments_mismatch' | 'unchanged' | 'transfer_owner' | null;
  request: ReturnCorrectionRequest | null;
}

const RETURN_REASONS = new Set<string>(RETURN_CORRECTION_REASONS);

/** The key a returned piece is compared by: its bill's line, or its item without a receipt. */
const pieceKey = (r: { originalLineNo: number | null; itemId: string }) =>
  r.originalLineNo === null ? `item:${r.itemId}` : `line:${r.originalLineNo}`;

/** What the draft comes to, and the request it sends when nothing stops it. */
export function workReturn(
  view: View,
  draft: ReturnDraft,
  can: { giveBackByTransfer: boolean },
): ReturnWorked {
  const d = view.document;
  const units = view.money.minorUnits;
  const fields: Record<string, ReturnProblem> = {};
  const methods = new Map(view.lookups.methods.map((m) => [m.code, m]));

  // The pieces back, in the page's order, each line's refund out of what is left of it (as the server takes them).
  const refundOf: Record<string, number> = {};
  const taken = new Map(d.originalLines.map((l) => [l.lineNo, { ...l.returnedBefore }]));
  const returned: (ReturnCorrectionRequest['returned'][number] & { itemKey: string; refund: number })[] = [];
  for (const r of draft.returned) {
    const q = qtyValue(r.qty);
    if (typeof q !== 'number' || q < 0) {
      fields[`${r.key}:qty`] = 'qty';
      continue;
    }
    if (q === 0) continue;
    if (!r.allowsFraction && q % 1000 !== 0) {
      fields[`${r.key}:qty`] = 'qty_whole';
      continue;
    }
    const o =
      r.originalLineNo === null ? undefined : d.originalLines.find((l) => l.lineNo === r.originalLineNo);
    let refund: number;
    let unitPrice: number | null = null;
    if (o) {
      const before = taken.get(o.lineNo)!;
      if (q > o.qty - before.qty) {
        fields[`${r.key}:qty`] = 'over';
        continue;
      }
      refund = Number(
        refundFor(
          { lineNo: o.lineNo, itemId: o.itemId, qty: qty(o.qty), lineTotal: money(o.lineTotal) },
          { qty: qty(before.qty), refund: money(before.refund) },
          qty(q),
        ),
      );
      taken.set(o.lineNo, { qty: before.qty + q, refund: before.refund + refund });
    } else {
      const p = moneyValue(r.price, units);
      if (typeof p !== 'number' || p <= 0) {
        fields[`${r.key}:price`] = 'price';
        continue;
      }
      unitPrice = p;
      refund = amountOf(q, p);
    }
    refundOf[r.key] = refund;
    returned.push({
      originalLineNo: o ? o.lineNo : null,
      itemId: o ? null : r.itemId,
      qty: q,
      unitPrice,
      condition: r.condition,
      reason: r.reason,
      note: r.note,
      itemKey: r.itemId,
      refund,
    });
  }
  const refunds = returned.reduce((t, r) => t + r.refund, 0);

  // Labour Charges refunded: whole lines of the bill, once (W2-39); an exchange's own stay as they are.
  const labourLines = d.labour.filter((l) => draft.labour[l.lineNo] === true && !l.elsewhere);
  const labourRefunds = labourLines.reduce((t, l) => t + l.amount, 0);
  const charged = d.charged.reduce((t, l) => t + l.amount, 0);

  // An exchange's sold lines, as on a bill's page.
  const lines = draft.sold
    .filter((l) => !isBlank(l))
    .map((l) => {
      const q = qtyValue(l.qty);
      const p = moneyValue(l.price, units);
      if (l.itemId === '') fields[`${l.key}:item`] = 'item';
      if (typeof q !== 'number' || q <= 0) fields[`${l.key}:qty`] = 'qty';
      else if (!l.allowsFraction && q % 1000 !== 0) fields[`${l.key}:qty`] = 'qty_whole';
      if (typeof p !== 'number' || p < 0) fields[`${l.key}:price`] = 'price';
      return {
        itemId: l.itemId,
        qty: typeof q === 'number' ? q : 0,
        unitPrice: typeof p === 'number' ? p : 0,
      };
    });
  const billOf = (discount: number): Bill => ({
    version: 1,
    sellerId: '',
    tierId: '',
    lines: lines.map((l, i) => ({
      id: String(i + 1),
      itemId: l.itemId,
      qty: qty(l.qty),
      allowsFraction: true,
      list: null,
      floor: null,
      unitPrice: money(l.unitPrice),
      approval: null,
    })),
    billDiscount: money(discount),
    billApproval: null,
  });
  const items = Number(billAmounts(billOf(0)).total);
  const typedDiscount = moneyValue(draft.billDiscount, units);
  let billDiscount = typedDiscount === null ? 0 : typedDiscount;
  if (
    typeof billDiscount !== 'number' ||
    billDiscount < 0 ||
    (billDiscount !== d.billDiscount && billDiscount % 10 ** units !== 0)
  ) {
    fields['bill:discount'] = 'bill_discount';
    billDiscount = 0;
  } else if (billDiscount > items) {
    fields['bill:discount'] = 'bill_discount_over';
    billDiscount = 0;
  }
  const sold = Number(billAmounts(billOf(billDiscount)).total);
  const total = sold - refunds - labourRefunds + charged;

  // The refund and any payment, signed as stored.
  const live = draft.payments.filter((p) => !p.removed);
  const tenders = live.map((p) => {
    const a = moneyValue(p.amount, units);
    if (typeof a !== 'number' || a <= 0) fields[`${p.key}:amount`] = 'amount';
    const m = methods.get(p.method);
    if (m?.requiresReference && p.reference.trim() === '') fields[`${p.key}:reference`] = 'reference';
    if (m && m.banks.length > 1 && p.bankAccountId === null) fields[`${p.key}:bank`] = 'bank';
    return {
      method: p.method,
      bankAccountId: bankOf(m, p.bankAccountId),
      amount: typeof a === 'number' ? p.sign * a : 0,
      reference: p.reference.trim() === '' ? null : p.reference.trim(),
    };
  });
  const covered = tenders.reduce((t, p) => t + p.amount, 0);
  const cashOf = (ps: readonly { method: PaymentMethodCode; amount: number }[]) =>
    ps.filter((p) => p.method === 'cash').reduce((t, p) => t + p.amount, 0);

  const before: ReturnVersion = {
    customerId: d.customer?.id ?? null,
    returned: d.returned.map((r) => ({
      key: pieceKey(r),
      itemId: r.itemId,
      qty: r.qty,
      condition: r.condition,
      reason: r.reason,
      refund: r.refund,
    })),
    sold: d.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice })),
    billDiscount: d.billDiscount,
    labour: [
      ...d.labour.filter((l) => l.refunded).map((l) => ({ fitterId: l.fitterId, amount: -l.amount })),
      ...d.charged.map((l) => ({ fitterId: l.fitterId, amount: l.amount })),
    ],
    payments: d.payments.map((p) => ({ method: p.method, bankAccountId: p.bankAccountId, amount: p.amount })),
    total: d.total,
    note: d.note,
  };
  const ownNote = billNote(draft.billNote);
  const after: ReturnVersion = {
    customerId: d.customer?.id ?? null,
    returned: returned.map((r) => ({
      key: pieceKey({ originalLineNo: r.originalLineNo, itemId: r.itemKey }),
      itemId: r.itemKey,
      qty: r.qty,
      condition: r.condition,
      reason: r.reason,
      refund: r.refund,
    })),
    sold: lines,
    billDiscount,
    labour: [
      ...labourLines.map((l) => ({ fitterId: l.fitterId, amount: -l.amount })),
      ...d.charged.map((l) => ({ fitterId: l.fitterId, amount: l.amount })),
    ],
    payments: tenders.map((p) => ({ method: p.method, bankAccountId: p.bankAccountId, amount: p.amount })),
    total,
    note: ownNote,
  };
  const changes = returnVersionChanges(before, after);

  const answers: BankAnswer[] = [];
  const asks: ReturnWorked['asks'] = {};
  let answerProblem: ReturnProblem | null = null;
  for (const q of changes.asked) {
    const key = payKey(q);
    const a = draft.answers[key];
    const sent = q.direction === 'sent';
    if (!a || a.received === null) {
      answerProblem ??= 'answer';
      asks[key] = 'answer';
      continue;
    }
    if (!a.received) {
      answers.push({ method: q.method, bankAccountId: q.bankAccountId, received: false, giveBack: null });
      continue;
    }
    const via = a.via;
    if (via === null || (sent ? via === 'transfer' : via === 'on_account')) {
      answerProblem ??= 'give_back';
      asks[key] = 'give_back';
      continue;
    }
    if (via === 'transfer') {
      if (!can.giveBackByTransfer) answerProblem ??= 'transfer_owner';
      else if (a.reference.trim() === '') {
        answerProblem ??= 'give_back_reference';
        asks[key] = 'give_back_reference';
      }
      answers.push({
        method: q.method,
        bankAccountId: q.bankAccountId,
        received: true,
        giveBack: { via: 'transfer', reference: a.reference.trim() },
      });
    } else
      answers.push({ method: q.method, bankAccountId: q.bankAccountId, received: true, giveBack: { via } });
  }
  const stored =
    answerProblem === null ? correctedPayments({ tenders, asked: changes.asked, answers }) : null;
  const cashDue = stored?.ok ? cashOf(stored.payments) - cashOf(d.payments) : null;

  const fieldProblem = Object.values(fields)[0] ?? null;
  const reasonProblem: 'reason' | 'note' | null =
    draft.reason === '' || !RETURN_REASONS.has(draft.reason)
      ? 'reason'
      : (draft.reason === 'other' && draft.note.trim() === '') || draft.note.length > 200
        ? 'note'
        : null;
  const mismatch = covered !== total;
  const blocker: ReturnProblem | null =
    fieldProblem ??
    (mismatch ? 'payments_mismatch' : changes.unchanged ? 'unchanged' : (answerProblem ?? reasonProblem));
  const whole: ReturnWorked['whole'] = mismatch
    ? 'payments_mismatch'
    : changes.unchanged
      ? 'unchanged'
      : answerProblem === 'transfer_owner'
        ? 'transfer_owner'
        : null;
  const request: ReturnCorrectionRequest | null =
    blocker === null && draft.reason !== ''
      ? {
          returned: returned.map((r) => ({
            originalLineNo: r.originalLineNo,
            itemId: r.itemId,
            qty: r.qty,
            unitPrice: r.unitPrice,
            condition: r.condition,
            reason: r.reason,
            note: r.note,
          })),
          labour: labourLines.map((l) => l.lineNo),
          lines,
          billDiscount,
          payments: tenders,
          answers: answers.map((a) => ({
            method: a.method,
            bankAccountId: a.bankAccountId,
            received: a.received,
            giveBack: a.giveBack,
          })),
          reason: draft.reason,
          note: draft.note.trim() === '' ? null : draft.note.trim(),
          billNote: ownNote,
        }
      : null;
  return {
    fields,
    refundOf,
    refunds,
    labourRefunds,
    charged,
    items,
    billDiscount,
    sold,
    total,
    oldTotal: d.total,
    covered,
    asked: changes.asked,
    cashDue,
    changes,
    blocker,
    asks,
    why: reasonProblem,
    whole,
    request,
  };
}
