import type {
  CorrectionCustomer,
  CorrectionItem,
  SaleCorrectionRequest,
  SaleCorrectionView,
  TierPrice,
} from '@erp/contracts';
import {
  billAmounts,
  correctedPayments,
  money,
  qty,
  saleVersionChanges,
  type BankAnswer,
  type Bill,
  type CorrectionReason,
  type PaymentMethodCode,
  type SaleVersionChanges,
} from '@erp/domain';

import { moneyValue, qtyValue } from '../catalog/data';

// The correction page's working (W2-50 part B, D-159; mockups B2–B4, B8, B9): the bill as it was, the corrector's
// changes, and what they come to, worked out with the rules the server checks with (@erp/domain: billAmounts,
// saleVersionChanges, correctedPayments), so the page shows the same total, the same bank questions and the same cash
// difference the server will take. Nothing here calls the API.

type View = SaleCorrectionView;
type Method = View['lookups']['methods'][number];

/** One line of the new version: from the old bill (`was`), or added on the page. */
export interface DraftLine {
  key: string;
  itemId: string;
  code: string;
  name: string;
  allowsFraction: boolean;
  prices: TierPrice[];
  qty: string;
  price: string;
  was: { code: string; name: string; qty: number; unitPrice: number } | null;
  /** The price was the tier's when the customer last changed: it follows a new customer's tier (the counter's rule). */
  bargained: boolean;
}

export interface DraftLabour {
  key: string;
  fitterId: string;
  amount: string;
  was: number | null;
  /** The fitter it had on the bill (W2-52: "Fitter was …"); null for a charge added here. */
  wasFitterId: string | null;
}

/** A payment row: the old bill's (with what it was; `removed` strikes it through) or one added. */
export interface DraftPayment {
  key: string;
  method: PaymentMethodCode;
  bankAccountId: string | null;
  reference: string;
  amount: string;
  was: number | null;
  removed: boolean;
}

/** The answer to "Has the bank received it?", and how it goes back when it has. */
export interface DraftAnswer {
  received: boolean | null;
  via: 'cash' | 'transfer' | null;
  reference: string;
}

export interface Draft {
  customer: { id: string; code: string; name: string; tierId: string | null } | null;
  lines: DraftLine[];
  labour: DraftLabour[];
  payments: DraftPayment[];
  /** By `payKey`. */
  answers: Record<string, DraftAnswer>;
  reason: CorrectionReason | '';
  note: string;
}

export const payKey = (p: { method: PaymentMethodCode; bankAccountId: string | null }) =>
  `${p.method} ${p.bankAccountId ?? '-'}`;

let seq = 0;
export const newKey = (prefix: string) => `${prefix}${++seq}`;

/** An item's price in a tier, else in the default tier; null when it has none. */
export function priceIn(prices: readonly TierPrice[], tierId: string | null, defaultTierId: string | null) {
  return (
    prices.find((p) => p.tierId === tierId)?.price ??
    prices.find((p) => p.tierId === defaultTierId)?.price ??
    null
  );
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

/** The page as it opens: the bill as it is now, its payments by method and bank. */
export function draftOf(view: View): Draft {
  const b = view.bill;
  const units = view.money.minorUnits;
  const tier = b.tierId;
  const byKey = new Map<string, DraftPayment>();
  for (const p of b.payments) {
    const key = payKey(p);
    const had = byKey.get(key);
    const amount = (had ? Number(had.was) : 0) + p.amount;
    byKey.set(key, {
      key: had?.key ?? newKey('p'),
      method: p.method,
      bankAccountId: p.bankAccountId,
      reference: had?.reference ?? p.reference ?? '',
      amount: plain(amount, units),
      was: amount,
      removed: false,
    });
  }
  return {
    customer: b.customer && { ...b.customer, tierId: tier },
    lines: b.lines.map((l) => ({
      key: newKey('l'),
      itemId: l.itemId,
      code: l.code,
      name: l.name,
      allowsFraction: l.allowsFraction,
      prices: l.prices,
      qty: qtyPlain(l.qty),
      price: plain(l.unitPrice, units),
      was: { code: l.code, name: l.name, qty: l.qty, unitPrice: l.unitPrice },
      bargained: priceIn(l.prices, tier, view.lookups.defaultTierId) !== l.unitPrice,
    })),
    labour: b.labour.map((l) => ({
      key: newKey('f'),
      fitterId: l.fitterId,
      amount: plain(l.amount, units),
      was: l.amount,
      wasFitterId: l.fitterId,
    })),
    // A give-back stored on a corrected version is no payment to offer again.
    payments: [...byKey.values()].filter((p) => (p.was ?? 0) > 0),
    answers: {},
    reason: '',
    note: '',
  };
}

/** The tier the new version's prices come from: the bill's for the same customer, else the new customer's. */
export function tierOf(view: View, customer: Draft['customer']): string | null {
  if ((customer?.id ?? null) === (view.bill.customer?.id ?? null)) return view.bill.tierId;
  return customer?.tierId ?? view.lookups.defaultTierId;
}

/**
 * A new customer (B8): lines at the old tier's price move to the new tier's; a bargained price stays. The line's
 * `bargained` is what the page shows: "Bargained, kept".
 */
export function withCustomer(view: View, draft: Draft, customer: CorrectionCustomer | null): Draft {
  const from = tierOf(view, draft.customer);
  const next = customer && {
    id: customer.id,
    code: customer.code,
    name: customer.name,
    tierId: customer.tierId,
  };
  const to = tierOf(view, next);
  const units = view.money.minorUnits;
  const d = view.lookups.defaultTierId;
  return {
    ...draft,
    customer: next,
    lines: draft.lines.map((l) => {
      const price = moneyValue(l.price, units);
      const atList = typeof price === 'number' && price === priceIn(l.prices, from, d);
      const listNow = priceIn(l.prices, to, d);
      if (!atList || listNow === null) return { ...l, bargained: true };
      return { ...l, price: plain(listNow, units), bargained: false };
    }),
  };
}

/** A line for an item found by the search: one piece at the tier's price. */
export function lineOf(view: View, draft: Draft, item: CorrectionItem): DraftLine {
  const price = priceIn(item.prices, tierOf(view, draft.customer), view.lookups.defaultTierId);
  return {
    key: newKey('l'),
    itemId: item.id,
    code: item.code,
    name: item.name,
    allowsFraction: item.allowsFraction,
    prices: item.prices,
    qty: '1',
    price: price === null ? '' : plain(price, view.money.minorUnits),
    was: null,
    bargained: false,
  };
}

/** A bank the method takes money into: the one named, else its first (as the server takes it). */
export function bankOf(method: Method | undefined, named: string | null): string | null {
  if (!method || method.code === 'cash' || method.code === 'on_account') return null;
  return named ?? method.banks[0]?.id ?? null;
}

export type DraftProblem =
  | 'qty'
  | 'qty_whole'
  | 'price'
  | 'labour'
  | 'fitter'
  | 'amount'
  | 'reference'
  | 'bank'
  | 'empty'
  | 'payments_mismatch'
  | 'answer'
  | 'give_back'
  | 'give_back_reference'
  | 'reason'
  | 'note'
  | 'unchanged'
  | 'transfer_owner';

export interface Worked {
  /** Field problems by row key (`l1:qty`, `p3:amount`…); the page shows them at their fields. */
  fields: Record<string, DraftProblem>;
  total: number;
  covered: number;
  oldTotal: number;
  /** Each bank or wallet amount taken off, in the old bill's order: the page asks about each. */
  asked: SaleVersionChanges['asked'];
  /** What the desk collects (> 0) or gives back (< 0), once every question is answered; null before. */
  cashDue: number | null;
  /** The old version's cash, for "Rs 6,100 already at the desk". */
  oldCash: number;
  changes: SaleVersionChanges | null;
  /** The first thing stopping Correct the bill, else null. */
  blocker: DraftProblem | null;
  /**
   * W2-52, as on goods receipt: each problem shows at its own box. These are the ones with a box outside `fields`:
   * each bank question's (by `payKey`) and the reason's or the note's. `whole` is the first of the bill's own, with no
   * box (nothing changed, the payments don't add up, no line, a transfer give-back by a manager): a toast.
   */
  asks: Record<string, 'answer' | 'give_back' | 'give_back_reference'>;
  why: 'reason' | 'note' | null;
  whole: 'empty' | 'payments_mismatch' | 'unchanged' | 'transfer_owner' | null;
  request: SaleCorrectionRequest | null;
}

/** What the draft comes to, and the request it sends when nothing stops it. */
export function work(view: View, draft: Draft, can: { giveBackByTransfer: boolean }): Worked {
  const units = view.money.minorUnits;
  const fields: Record<string, DraftProblem> = {};
  const methods = new Map(view.lookups.methods.map((m) => [m.code, m]));

  const lines = draft.lines.map((l) => {
    const q = qtyValue(l.qty);
    const p = moneyValue(l.price, units);
    if (typeof q !== 'number' || q <= 0) fields[`${l.key}:qty`] = 'qty';
    else if (!l.allowsFraction && q % 1000 !== 0) fields[`${l.key}:qty`] = 'qty_whole';
    if (typeof p !== 'number' || p < 0) fields[`${l.key}:price`] = 'price';
    return { itemId: l.itemId, qty: typeof q === 'number' ? q : 0, unitPrice: typeof p === 'number' ? p : 0 };
  });
  const labour = draft.labour.map((l) => {
    const a = moneyValue(l.amount, units);
    if (typeof a !== 'number' || a <= 0) fields[`${l.key}:amount`] = 'labour';
    if (l.fitterId === '') fields[`${l.key}:fitter`] = 'fitter';
    return { fitterId: l.fitterId, amount: typeof a === 'number' ? a : 0 };
  });
  const bill: Bill = {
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
    billDiscount: money(view.bill.billDiscount),
    billApproval: null,
  };
  const total = Number(billAmounts(bill).total) + labour.reduce((t, l) => t + l.amount, 0);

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
      amount: typeof a === 'number' ? a : 0,
      reference: p.reference.trim() === '' ? null : p.reference.trim(),
    };
  });
  const covered = tenders.reduce((t, p) => t + p.amount, 0);
  const cashOf = (ps: readonly { method: PaymentMethodCode; amount: number }[]) =>
    ps.filter((p) => p.method === 'cash').reduce((t, p) => t + p.amount, 0);
  const oldCash = cashOf(view.bill.payments);

  const b = view.bill;
  const changes = saleVersionChanges(
    {
      customerId: b.customer?.id ?? null,
      lines: b.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice })),
      billDiscount: b.billDiscount,
      labour: b.labour.map((l) => ({ fitterId: l.fitterId, amount: l.amount })),
      payments: b.payments.map((p) => ({
        method: p.method,
        bankAccountId: p.bankAccountId,
        amount: p.amount,
      })),
      total: b.total,
    },
    {
      customerId: draft.customer?.id ?? null,
      lines,
      billDiscount: b.billDiscount,
      labour,
      payments: tenders.map((p) => ({ method: p.method, bankAccountId: p.bankAccountId, amount: p.amount })),
      total,
    },
  );

  const answers: BankAnswer[] = [];
  const asks: Worked['asks'] = {};
  let answerProblem: DraftProblem | null = null;
  for (const q of changes.asked) {
    const a = draft.answers[payKey(q)];
    if (!a || a.received === null) {
      answerProblem ??= 'answer';
      asks[payKey(q)] = 'answer';
      continue;
    }
    if (!a.received) {
      answers.push({ method: q.method, bankAccountId: q.bankAccountId, received: false, giveBack: null });
      continue;
    }
    if (a.via === null) {
      answerProblem ??= 'give_back';
      asks[payKey(q)] = 'give_back';
      continue;
    }
    if (a.via === 'transfer') {
      if (!can.giveBackByTransfer) answerProblem ??= 'transfer_owner';
      else if (a.reference.trim() === '') {
        answerProblem ??= 'give_back_reference';
        asks[payKey(q)] = 'give_back_reference';
      }
      answers.push({
        method: q.method,
        bankAccountId: q.bankAccountId,
        received: true,
        giveBack: { via: 'transfer', reference: a.reference.trim() },
      });
    } else
      answers.push({
        method: q.method,
        bankAccountId: q.bankAccountId,
        received: true,
        giveBack: { via: 'cash' },
      });
  }
  const stored =
    answerProblem === null ? correctedPayments({ tenders, asked: changes.asked, answers }) : null;
  const cashDue = stored?.ok ? cashOf(stored.payments) - oldCash : null;

  const fieldProblem = Object.values(fields)[0] ?? null;
  const reasonProblem: 'reason' | 'note' | null =
    draft.reason === ''
      ? 'reason'
      : draft.reason === 'other' && draft.note.trim() === ''
        ? 'note'
        : draft.note.length > 200
          ? 'note'
          : null;
  const empty = draft.lines.length + draft.labour.length === 0;
  const mismatch = live.length === 0 || covered !== total;
  const blocker: DraftProblem | null = empty
    ? 'empty'
    : (fieldProblem ??
      (mismatch ? 'payments_mismatch' : changes.unchanged ? 'unchanged' : (answerProblem ?? reasonProblem)));
  const whole: Worked['whole'] = empty
    ? 'empty'
    : mismatch
      ? 'payments_mismatch'
      : changes.unchanged
        ? 'unchanged'
        : answerProblem === 'transfer_owner'
          ? 'transfer_owner'
          : null;
  const request: SaleCorrectionRequest | null =
    blocker === null && draft.reason !== ''
      ? {
          customerId: draft.customer?.id ?? null,
          lines,
          billDiscount: b.billDiscount,
          labour,
          payments: tenders,
          answers: answers.map((a) => ({
            method: a.method,
            bankAccountId: a.bankAccountId,
            received: a.received,
            giveBack: a.giveBack,
          })),
          reason: draft.reason,
          note: draft.note.trim() === '' ? null : draft.note.trim(),
        }
      : null;
  return {
    fields,
    total,
    covered,
    oldTotal: b.total,
    asked: changes.asked,
    cashDue,
    oldCash,
    changes,
    blocker,
    asks,
    why: reasonProblem,
    whole,
    request,
  };
}
