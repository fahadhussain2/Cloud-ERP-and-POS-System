import type { CounterBillView } from '@erp/contracts';
import { isReturnedLine, money, mulQty, negate, sum, type AnySaleDocument, type Money } from '@erp/domain';

import type { FindBillCustomer, FindBillDetail, FindBillStatus, PulledBill } from '../db/find-bill';

// Find bill's invoice (W2-49 plan part B, D-158, POS spec §21): one model of a bill, read only (rule 3), built three
// ways: from this counter's own document (whole, online or not), from the server's Bill details without cost (another
// counter's bill, online), and from the pulled summary (offline), where the salesman, the discounts, cash received and
// change are null: the invoice reads *When online*. A line's Rate and Disc follow the print's rule (W2-27, D-139).

export interface SheetHead {
  shopName: string;
  headerLines: string[];
  /** null: the counter's default words. */
  policy: string | null;
}

/** Names this counter knows, for the counter's document and the summary. */
export interface SheetNames {
  method: (code: string) => string;
  person: (userId: string) => string;
  /** null: a fitter this counter doesn't know. */
  fitter: (fitterId: string) => string | null;
}

export interface SheetLine {
  no: number;
  itemId: string;
  code: string;
  name: string;
  /** Under the name: the part number and the rack. */
  oem: string | null;
  rack: string | null;
  /** Thousandths: below 0 for a returned line. */
  qty: number;
  unit: string | null;
  /** The list price on a line sold below it, else the price charged (a returned line: its refund rate). */
  rate: Money;
  /** What came off the list price; null when nothing did. */
  disc: Money | null;
  /** Qty × price, signed. */
  amount: Money;
  /** A line given back on this return or exchange, with why and in what condition when known. */
  returned: { reason: string | null; condition: string | null } | null;
  /** On a sale: what came back of it since, return by return. */
  since: { qty: number; number: string; date: string }[];
}

export interface BillSheetModel {
  /** Where it was read: this counter's document, the server, or the pulled summary. */
  source: 'counter' | 'server' | 'summary';
  id: string;
  number: string;
  kind: 'sale' | 'return' | 'exchange';
  status: FindBillStatus;
  createdAt: string;
  counter: string;
  /** null: not known here (*When online*). */
  salesman: string | null;
  customer: FindBillCustomer | null;
  walkinPhone: string | null;
  /** A return's original bill. */
  returnOf: { number: string; date: string | null } | null;
  head: SheetHead;
  lines: SheetLine[];
  labour: { no: number; fitter: string | null; amount: Money }[];
  /** The Disc column shows: a line sold below its list price; null when not known here. */
  discounts: boolean | null;
  /** The sold lines and the Labour Charges charged. */
  subtotal: Money;
  /** The refunds of a return or exchange, below 0; null when there are none. */
  refunds: Money | null;
  /** The bill discount, 0 or below; null when not known here. */
  billDiscount: Money | null;
  rounding: Money;
  total: Money;
  payments: { name: string; amount: Money; reference: string | null }[];
  /** The cash part: received and change (null when not known here); null without cash. */
  cash: { received: Money | null; change: Money | null } | null;
  /** The note printed on it (W2-75, D-184); null without one, and when not known here. */
  note: string | null;
  /** The returns made against it. */
  returns: FindBillDetail['returns'];
  /** Copies printed: every counter's from the server, else this counter's own. */
  copies: number;
  void: { number: string | null; at: string | null } | null;
}

const sinceOf = (detail: FindBillDetail, lineNo: number) =>
  detail.since.filter((s) => s.lineNo === lineNo).map(({ qty, number, date }) => ({ qty, number, date }));

/** Subtotal (sold lines and Labour Charges charged) and refunds (returned lines and Labour Charges refunded). */
function figures(lines: { amount: Money }[], labour: { amount: Money }[]) {
  const all = [...lines.map((l) => l.amount), ...labour.map((l) => l.amount)];
  const back = all.filter((a) => a < 0);
  return { subtotal: sum(all.filter((a) => a > 0)), refunds: back.length === 0 ? null : sum(back) };
}

/** This counter's own document, whole (POS spec §21). */
export function sheetFromDocument(
  detail: FindBillDetail,
  d: AnySaleDocument,
  head: SheetHead,
  names: SheetNames,
): BillSheetModel {
  const lines: SheetLine[] = d.lines.map((l) => {
    const back = isReturnedLine(l);
    const disc = back || l.listPrice === null || l.lineDiscount <= 0 ? null : l.lineDiscount;
    const item = detail.items[l.itemId];
    return {
      no: l.lineNo,
      itemId: l.itemId,
      code: item?.code ?? '',
      name: item?.name ?? l.itemId,
      oem: item?.oem ?? null,
      rack: item?.rack ?? null,
      qty: l.qty,
      unit: item?.unit ?? null,
      rate: disc === null ? l.unitPrice : l.listPrice!,
      disc,
      amount: money(l.lineTotal + l.billShare),
      returned: back ? { reason: l.reason, condition: l.condition } : null,
      since: sinceOf(detail, l.lineNo),
    };
  });
  const labour = (d.labour ?? []).map((l) => ({
    no: l.lineNo,
    fitter: names.fitter(l.fitterId),
    amount: l.amount,
  }));
  const cash = d.payments.find((p) => p.changeDue !== null);
  return {
    source: 'counter',
    id: d.id,
    number: d.number,
    kind: d.kind,
    status: detail.row.status,
    createdAt: d.createdAt,
    counter: detail.row.counter,
    salesman: names.person(d.sellerId),
    customer: detail.customer,
    walkinPhone: d.walkinPhone,
    returnOf:
      d.version === 2 && d.returnOf ? { number: d.returnOf.number, date: d.returnOf.businessDate } : null,
    head,
    lines,
    labour,
    discounts: lines.some((l) => l.disc !== null),
    ...figures(lines, labour),
    billDiscount: negate(d.amounts.billDiscount),
    rounding: d.amounts.rounding,
    total: d.amounts.total,
    payments: d.payments.map((p) => ({
      name: names.method(p.method),
      amount: p.amount,
      reference: p.reference,
    })),
    cash: cash ? { received: cash.cashReceived ?? cash.amount, change: cash.changeDue ?? money(0) } : null,
    note: d.note ?? null,
    returns: detail.returns,
    copies: detail.copiesHere,
    void:
      detail.voided !== null
        ? { number: detail.voided.number, at: detail.voided.createdAt }
        : detail.row.status === 'voided'
          ? { number: null, at: null }
          : null,
  };
}

/** Another counter's bill, from the server's Bill details without cost (part A). */
export function sheetFromView(detail: FindBillDetail, view: CounterBillView): BillSheetModel {
  const lines: SheetLine[] = view.lines.map((l) => {
    const disc = l.returned !== null || l.listPrice === null || l.lineDiscount <= 0 ? null : l.lineDiscount;
    const item = detail.items[l.itemId];
    return {
      no: l.lineNo,
      itemId: l.itemId,
      code: item?.code ?? l.code,
      name: item?.name ?? l.name,
      oem: item?.oem ?? null,
      rack: item?.rack ?? null,
      qty: l.qty,
      unit: l.unit,
      rate: money(disc === null ? l.unitPrice : l.listPrice!),
      disc: disc === null ? null : money(disc),
      amount: money(l.amount),
      returned: l.returned === null ? null : { reason: l.returned.reason, condition: l.returned.condition },
      since: sinceOf(detail, l.lineNo),
    };
  });
  const labour = view.labour.map((l) => ({ no: l.lineNo, fitter: l.fitterName, amount: money(l.amount) }));
  const cash = view.payments.find((p) => p.change !== null);
  const customer = view.bill.customer;
  return {
    source: 'server',
    id: view.bill.id,
    number: view.bill.number,
    kind: view.bill.kind,
    status: view.bill.status === 'voided' ? 'voided' : detail.row.status,
    createdAt: view.bill.createdAt,
    counter: detail.row.counter,
    salesman: view.bill.salesman,
    customer:
      detail.customer ??
      (customer === null
        ? null
        : { id: customer.id, code: customer.code, name: customer.name, phone: null, balance: null }),
    walkinPhone: view.bill.walkinPhone,
    returnOf:
      view.related.returnOf === null ? null : { number: view.related.returnOf, date: view.bill.returnOfDate },
    head: view.sheet,
    lines,
    labour,
    discounts: lines.some((l) => l.disc !== null),
    ...figures(lines, labour),
    billDiscount: negate(money(view.totals.billDiscount)),
    rounding: money(view.totals.rounding),
    total: money(view.totals.total),
    payments: view.payments.map((p) => ({
      name: p.bank === null ? p.name : `${p.name} · ${p.bank}`,
      amount: money(p.amount),
      reference: p.reference,
    })),
    cash: cash
      ? { received: money(cash.cashReceived ?? cash.amount), change: money(cash.change ?? 0) }
      : null,
    note: view.bill.note ?? null,
    returns: view.related.returns.map((r) => ({
      number: r.number,
      date: r.date,
      total: money(r.total),
      voided: r.status === 'voided',
    })),
    copies: view.copies,
    void: view.void === null ? null : { number: view.void.number, at: view.void.at },
  };
}

/** Another counter's bill offline: the summary the counter keeps (sync spec §3). */
export function sheetFromSummary(
  detail: FindBillDetail,
  s: PulledBill,
  head: SheetHead,
  names: SheetNames,
): BillSheetModel {
  const lines: SheetLine[] = s.lines.map((l) => {
    const item = detail.items[l.itemId];
    return {
      no: l.lineNo,
      itemId: l.itemId,
      code: item?.code ?? '',
      name: item?.name ?? l.itemId,
      oem: item?.oem ?? null,
      rack: item?.rack ?? null,
      qty: l.qty,
      unit: item?.unit ?? null,
      rate: l.unitPrice,
      disc: null,
      amount: mulQty(l.qty, l.unitPrice),
      returned: l.qty < 0 ? { reason: null, condition: null } : null,
      since: sinceOf(detail, l.lineNo),
    };
  });
  const labour = s.labour.map((l) => ({ no: l.lineNo, fitter: names.fitter(l.fitterId), amount: l.amount }));
  return {
    source: 'summary',
    id: s.id,
    number: s.number,
    kind: s.kind,
    status: detail.row.status,
    createdAt: s.createdAt,
    counter: detail.row.counter,
    salesman: null,
    customer: detail.customer,
    walkinPhone: s.walkinPhone,
    returnOf: s.returnOf,
    head,
    lines,
    labour,
    discounts: null,
    ...figures(lines, labour),
    billDiscount: null,
    rounding: money(0),
    total: s.total,
    payments: s.payments.map((p) => ({ name: names.method(p.method), amount: p.amount, reference: null })),
    cash: s.payments.some((p) => p.method === 'cash') ? { received: null, change: null } : null,
    note: null,
    returns: detail.returns,
    copies: detail.copiesHere,
    void: detail.row.status === 'voided' ? { number: null, at: null } : null,
  };
}
