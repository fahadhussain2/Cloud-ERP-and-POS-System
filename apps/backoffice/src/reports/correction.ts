import type {
  CorrectionCustomer,
  CorrectionItem,
  SaleCorrectionRequest,
  SaleCorrectionView,
  TierPrice,
} from '@erp/contracts';
import {
  billAmounts,
  billNote,
  correctedPayments,
  linePrice,
  money,
  mulQty,
  paidNow,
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
// difference the server will take. Nothing here calls the API. W2-53 (D-163): a line's discount; the bill
// discount; an empty line from Add a line, left out until it has an item. W2-79 (D-188): the rate and the discount stand
// apart, as on the counter: each is typed in its own box and leaves the other.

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
  /**
   * The line's own discount, a piece (W2-79, D-188): what is paid is the rate in the box less this. A new rate or
   * quantity leaves it.
   */
  off: number;
  /** The discount as typed, until the quantity is typed again; null = worked out from `off`. */
  disc: string | null;
  was: { code: string; name: string; qty: number; rate: number; disc: number } | null;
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
  /** Details: what was wrong. Never printed. */
  note: string;
  /** W2-75 (D-184): the bill's own note, printed on it; null while it has no box, on a bill without one. */
  billNote: string | null;
  /** W2-53: the bill discount, in the totals. */
  billDiscount: string;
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
/** Qty × rate, as the domain rounds it. */
const amountOf = (thousandths: number, unitPrice: number) =>
  Number(mulQty(qty(thousandths), money(unitPrice)));

const qtyPlain = (thousandths: number) => {
  const rest = thousandths % 1000;
  return rest === 0 ? String(thousandths / 1000) : (thousandths / 1000).toFixed(3).replace(/0+$/, '');
};

type SoldView = View['bill']['lines'][number];

/** A stored line as the rules compare it, with its price before its own discount (W2-79, D-188). */
export const soldBefore = (l: Omit<SoldView, 'lineNo'>) => ({
  itemId: l.itemId,
  qty: l.qty,
  rate: Number(
    linePrice({
      list: l.listPrice === null ? null : money(l.listPrice),
      unitPrice: money(l.unitPrice),
      rate: l.rate == null ? null : money(l.rate),
    }),
  ),
  unitPrice: l.unitPrice,
});

/** A sold line as the page opens it, a bill's or an exchange's; `tierPrice` is the item's in the bill's price list. */
export function soldLine(
  l: Omit<SoldView, 'lineNo'>,
  minorUnits: number,
  tierPrice: number | null,
): DraftLine {
  const { rate } = soldBefore(l);
  return {
    key: newKey('l'),
    itemId: l.itemId,
    code: l.code,
    name: l.name,
    allowsFraction: l.allowsFraction,
    prices: l.prices,
    qty: qtyPlain(l.qty),
    price: plain(rate, minorUnits),
    off: rate - l.unitPrice,
    disc: null,
    was: {
      code: l.code,
      name: l.name,
      qty: l.qty,
      rate,
      disc: amountOf(l.qty, rate) - amountOf(l.qty, l.unitPrice),
    },
    bargained: tierPrice !== rate || rate !== l.unitPrice,
  };
}

/** The page as it opens: the bill as it is now, what it is paid by now by method and bank. */
export function draftOf(view: View): Draft {
  const b = view.bill;
  const units = view.money.minorUnits;
  const tier = b.tierId;
  const byKey = new Map<string, DraftPayment>();
  for (const p of paidNow(b.payments).now) {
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
    lines: b.lines.map((l) => soldLine(l, units, priceIn(l.prices, tier, view.lookups.defaultTierId))),
    labour: b.labour.map((l) => ({
      key: newKey('f'),
      fitterId: l.fitterId,
      amount: plain(l.amount, units),
      was: l.amount,
      wasFitterId: l.fitterId,
    })),
    payments: [...byKey.values()].filter((p) => (p.was ?? 0) > 0),
    answers: {},
    reason: '',
    note: '',
    billNote: b.note,
    billDiscount: plain(b.billDiscount, units),
  };
}

/** The tier the new version's prices come from: the bill's for the same customer, else the new customer's. */
export function tierOf(view: View, customer: Draft['customer']): string | null {
  if ((customer?.id ?? null) === (view.bill.customer?.id ?? null)) return view.bill.tierId;
  return customer?.tierId ?? view.lookups.defaultTierId;
}

/**
 * A new customer (B8): lines at the old tier's price with no discount move to the new tier's; the others keep their
 * rate and their discount. The line's `bargained` is what the page shows: "Bargained, kept".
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
      if (l.itemId === '') return l;
      const price = moneyValue(l.price, units);
      const atList = typeof price === 'number' && price === priceIn(l.prices, from, d) && l.off === 0;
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
    off: 0,
    disc: null,
    was: null,
    bargained: false,
  };
}

/** W2-53, as on goods receipt: the empty line Add a line adds, its item to be picked. */
export function blankLine(): DraftLine {
  return {
    key: newKey('l'),
    itemId: '',
    code: '',
    name: '',
    allowsFraction: false,
    prices: [],
    qty: '1',
    price: '',
    off: 0,
    disc: null,
    was: null,
    bargained: false,
  };
}

/** A line not filled in yet (no item, nothing typed): not checked, counted, totalled or sent. */
export const isBlank = (l: DraftLine) =>
  l.itemId === '' &&
  l.price.trim() === '' &&
  (l.disc ?? '').trim() === '' &&
  (l.qty.trim() === '' || l.qty.trim() === '1');

/** A line's own discount over its quantity; null without a valid quantity. */
export function lineDiscount(l: DraftLine, minorUnits: number): number | null {
  const q = qtyValue(l.qty);
  const p = moneyValue(l.price, minorUnits);
  if (typeof q !== 'number' || q <= 0) return null;
  // As the bill prints it: the line at its rate less the line at what is paid.
  return typeof p === 'number' ? amountOf(q, p) - amountOf(q, p - l.off) : amountOf(q, l.off);
}

/** What is paid for a piece: the rate less the discount; null without a valid rate. */
export function paidPrice(l: DraftLine, minorUnits: number): number | null {
  const p = moneyValue(l.price, minorUnits);
  return typeof p === 'number' ? Math.max(0, p - l.off) : null;
}

/** What a line's Disc box shows: the discount as typed, else the line's own (empty for none). */
export function discountText(l: DraftLine, minorUnits: number): string {
  if (l.disc !== null) return l.disc;
  const d = lineDiscount(l, minorUnits);
  return d === null || d === 0 ? '' : plain(d, minorUnits);
}

/** Why a discount can't come off the rate in the box, else null with what it takes off a piece. */
function discountOff(
  l: DraftLine,
  text: string,
  minorUnits: number,
): { problem: 'disc' | 'disc_split' | 'disc_over' } | { problem: null; off: number } {
  const q = qtyValue(l.qty);
  const p = moneyValue(l.price, minorUnits);
  const typed = moneyValue(text, minorUnits);
  const d = typed === null ? 0 : typed;
  if (typeof d !== 'number' || d < 0) return { problem: 'disc' };
  // No discount leaves the rate alone, whatever it is.
  if (d === 0) return { problem: null, off: 0 };
  // The quantity's and the rate's own problems show at their boxes.
  if (typeof q !== 'number' || q <= 0 || typeof p !== 'number') return { problem: null, off: l.off };
  if (d > amountOf(q, p)) return { problem: 'disc_over' };
  // Whole rupees are paid for a piece: the discount must split evenly over the quantity, never rounded.
  const off = (d * 1000) / q;
  if (!Number.isInteger(off) || (p - off) % 10 ** minorUnits !== 0) return { problem: 'disc_split' };
  return { problem: null, off };
}

/** A discount typed on a line: it comes off the rate when it can; else the box keeps it, and its problem shows. */
export function withDiscount(l: DraftLine, text: string, minorUnits: number): DraftLine {
  const r = discountOff(l, text, minorUnits);
  return { ...l, disc: text, ...(r.problem === null && { off: r.off }) };
}

/** A rate typed on a line: the discount stays as it is, and one still in its box is read again against the new rate. */
export const withRate = (l: DraftLine, price: string, minorUnits: number): DraftLine =>
  l.disc === null ? { ...l, price } : withDiscount({ ...l, price }, l.disc, minorUnits);

type LineProblem = 'item' | 'qty' | 'qty_whole' | 'price' | 'disc' | 'disc_split' | 'disc_over';

/** A sold line as it is sent, a bill's or an exchange's; `put` takes each problem with the key of its box. */
export function sentLine(l: DraftLine, minorUnits: number, put: (box: string, p: LineProblem) => void) {
  const q = qtyValue(l.qty);
  const p = moneyValue(l.price, minorUnits);
  if (l.itemId === '') put(`${l.key}:item`, 'item');
  if (typeof q !== 'number' || q <= 0) put(`${l.key}:qty`, 'qty');
  else if (!l.allowsFraction && q % 1000 !== 0) put(`${l.key}:qty`, 'qty_whole');
  const typed = l.disc === null ? null : discountOff(l, l.disc, minorUnits).problem;
  if (typed !== null) put(`${l.key}:disc`, typed);
  else if (typeof p === 'number' && l.off > p) put(`${l.key}:disc`, 'disc_over');
  if (typeof p !== 'number' || p < 0) put(`${l.key}:price`, 'price');
  return {
    itemId: l.itemId,
    qty: typeof q === 'number' ? q : 0,
    rate: typeof p === 'number' ? p : 0,
    unitPrice: paidPrice(l, minorUnits) ?? 0,
  };
}

/** A bank the method takes money into: the one named, else its first (as the server takes it). */
export function bankOf(method: Method | undefined, named: string | null): string | null {
  if (!method || method.code === 'cash' || method.code === 'on_account') return null;
  return named ?? method.banks[0]?.id ?? null;
}

export type DraftProblem =
  | 'item'
  | 'disc'
  | 'disc_split'
  | 'disc_over'
  | 'bill_discount'
  | 'bill_discount_over'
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
  | 'reason'
  | 'note'
  | 'unchanged'
  | 'transfer_owner';

export interface Worked {
  /** Field problems by row key (`l1:qty`, `p3:amount`…); the page shows them at their fields. */
  fields: Record<string, DraftProblem>;
  total: number;
  /** W2-53, the totals: the lines after their discounts, the Labour Charges, the bill discount. */
  items: number;
  labourTotal: number;
  billDiscount: number;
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
  asks: Record<string, 'answer' | 'give_back'>;
  why: 'reason' | 'note' | null;
  whole: 'empty' | 'payments_mismatch' | 'unchanged' | 'transfer_owner' | null;
  request: SaleCorrectionRequest | null;
}

/** What the draft comes to, and the request it sends when nothing stops it. */
export function work(view: View, draft: Draft, can: { giveBackByTransfer: boolean }): Worked {
  const units = view.money.minorUnits;
  const fields: Record<string, DraftProblem> = {};
  const methods = new Map(view.lookups.methods.map((m) => [m.code, m]));

  const lines = draft.lines
    .filter((l) => !isBlank(l))
    .map((l) => sentLine(l, units, (box, p) => (fields[box] = p)));
  const labour = draft.labour.map((l) => {
    const a = moneyValue(l.amount, units);
    if (typeof a !== 'number' || a <= 0) fields[`${l.key}:amount`] = 'labour';
    if (l.fitterId === '') fields[`${l.key}:fitter`] = 'fitter';
    return { fitterId: l.fitterId, amount: typeof a === 'number' ? a : 0 };
  });
  const b = view.bill;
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
  // The bill discount (W2-53): whole rupees (unless kept as it was), never more than the lines.
  const typedDiscount = moneyValue(draft.billDiscount, units);
  let billDiscount = typedDiscount === null ? 0 : typedDiscount;
  if (
    typeof billDiscount !== 'number' ||
    billDiscount < 0 ||
    (billDiscount !== b.billDiscount && billDiscount % 10 ** units !== 0)
  ) {
    fields['bill:discount'] = 'bill_discount';
    billDiscount = 0;
  } else if (billDiscount > items) {
    fields['bill:discount'] = 'bill_discount_over';
    billDiscount = 0;
  }
  const labourTotal = labour.reduce((t, l) => t + l.amount, 0);
  const total = Number(billAmounts(billOf(billDiscount)).total) + labourTotal;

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

  const ownNote = billNote(draft.billNote);
  const changes = saleVersionChanges(
    {
      customerId: b.customer?.id ?? null,
      lines: b.lines.map(soldBefore),
      billDiscount: b.billDiscount,
      labour: b.labour.map((l) => ({ fitterId: l.fitterId, amount: l.amount })),
      payments: b.payments.map((p) => ({
        method: p.method,
        bankAccountId: p.bankAccountId,
        amount: p.amount,
      })),
      total: b.total,
      note: b.note,
    },
    {
      customerId: draft.customer?.id ?? null,
      lines,
      billDiscount,
      labour,
      payments: tenders.map((p) => ({ method: p.method, bankAccountId: p.bankAccountId, amount: p.amount })),
      total,
      note: ownNote,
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
    answerProblem === null
      ? correctedPayments({ before: b.payments, tenders, asked: changes.asked, answers })
      : null;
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
  const empty = lines.length + draft.labour.length === 0;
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
          billDiscount,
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
          billNote: ownNote,
        }
      : null;
  return {
    fields,
    total,
    items,
    labourTotal,
    billDiscount,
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
