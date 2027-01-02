import type { BillView } from '@erp/contracts';
import {
  money,
  negate,
  qty,
  sum,
  type AnySaleDocument,
  type ReturnDocument,
  type ReturnDocumentLine,
  type SaleDocument,
  type SaleDocumentLine,
  type SettledPayment,
} from '@erp/domain';

import { itemName } from '../bill-text';
import type { PrintJob } from './print-job';

// A copy of another counter's bill (W2-49 plan part B, D-158): the server's Bill details made into the document today's
// print reads, so the copy is today's bill (owner answer 5) with its REPRINT band. Only the fields the print reads are
// real; ids the print never shows are empty. Built only from the server's whole bill: never from the pulled summary,
// which hasn't the discounts, the salesman or cash received. The back office prints its copies with it too (W2-74, D-183).

/** What the counter (or the back office) adds: its print profile, header, money, time zone and the band. */
export type CopyBase = Pick<
  PrintJob,
  'profile' | 'shopName' | 'headerLines' | 'money' | 'timeZone' | 'reprint'
>;

export function printJobFromBillView(
  view: BillView,
  base: CopyBase,
  /** The void's reason in words, as the counter prints its own (`override.reason.*`). */
  voidReason: (code: string) => string,
): PrintJob {
  const b = view.bill;
  const lines: (SaleDocumentLine | ReturnDocumentLine)[] = view.lines.map((l) => {
    const common = {
      lineNo: l.lineNo,
      itemId: l.itemId,
      qty: qty(l.qty),
      floorPrice: null,
      unitPrice: money(l.unitPrice),
      lineDiscount: money(l.lineDiscount),
      billShare: money(l.billShare),
      lineTotal: money(l.lineTotal),
    };
    return l.returned === null
      ? {
          ...common,
          listPrice: l.listPrice === null ? null : money(l.listPrice),
          ...((l.rate ?? null) === null ? {} : { rate: money(l.rate!) }),
        }
      : ({
          ...common,
          listPrice: null,
          returnOf:
            l.returned.billNumber === null
              ? null
              : { documentId: '', number: l.returned.billNumber, lineNo: 0 },
          reason: l.returned.reason,
          condition: l.returned.condition,
          note: l.returned.note,
        } as ReturnDocumentLine);
  });
  // Fitters and banks by made-up ids, named as the server names them.
  const labour = view.labour.map((l) => ({
    lineNo: l.lineNo,
    fitterId: `fitter-${l.lineNo}`,
    amount: money(l.amount),
  }));
  const fitters = Object.fromEntries(
    view.labour.flatMap((l) =>
      l.fitterName === null ? [] : [[`fitter-${l.lineNo}`, l.fitterName] as const],
    ),
  );
  const payments: SettledPayment[] = view.payments.map((p, i) => ({
    method: p.method as SettledPayment['method'],
    amount: money(p.amount),
    cashReceived: p.cashReceived === null ? null : money(p.cashReceived),
    changeDue: p.change === null ? null : money(p.change),
    reference: p.reference,
    ...(p.bank === null ? {} : { bankAccountId: `bank-${i}` }),
  }));
  const bankNames = Object.fromEntries(
    view.payments.flatMap((p, i) => (p.bank === null ? [] : [[`bank-${i}`, p.bank] as const])),
  );
  // The cash due is in the bill's code (D-146); with paisa there is no code, and the print draws none either.
  const unit = 10 ** view.money.minorUnits;
  const coded = b.code?.split(' ')[1];
  const cashDue = money(
    coded !== undefined
      ? Number(coded) * unit
      : sum(payments.filter((p) => p.method === 'cash').map((p) => p.amount)),
  );
  const returned = lines.filter((l) => l.qty < 0).map((l) => l.lineTotal);
  const amounts = {
    subtotal: money(view.totals.lines),
    lineDiscountTotal: sum(view.lines.map((l) => money(l.lineDiscount))),
    billDiscount: money(view.totals.billDiscount),
    rounding: money(view.totals.rounding),
    taxTotal: money(view.totals.tax),
    ...(view.labour.length > 0 ? { labourTotal: money(view.totals.labour) } : {}),
    total: money(view.totals.total),
  };
  const common = {
    id: b.id,
    family: 'S' as const,
    seq: 0,
    number: b.number,
    deviceId: '',
    branchId: '',
    createdAt: b.createdAt,
    businessDate: b.businessDate,
    sellerId: '',
    tierId: '',
    customerId: b.customer?.id ?? null,
    walkinPhone: b.walkinPhone,
    ...(labour.length > 0 ? { labour } : {}),
    payments,
    cashDue,
    handoverStatus: 'not_applicable' as const,
    overrides: [],
    ...((b.note ?? null) === null ? {} : { note: b.note! }),
    clientVersion: '',
  };
  const document: AnySaleDocument =
    b.kind === 'sale'
      ? ({
          ...common,
          version: 1,
          kind: 'sale',
          lines: lines as SaleDocumentLine[],
          amounts,
          ...(view.related.reissueOf === null
            ? {}
            : { reissueOf: { id: '', number: view.related.reissueOf } }),
        } satisfies SaleDocument)
      : ({
          ...common,
          version: 2,
          kind: b.kind,
          lines,
          amounts: { ...amounts, returnTotal: negate(sum(returned)) },
          ...(view.related.returnOf === null
            ? { noReceipt: { ref: b.noReceiptRef } }
            : {
                returnOf: {
                  id: '',
                  number: view.related.returnOf,
                  businessDate: b.returnOfDate ?? b.businessDate,
                },
              }),
        } satisfies ReturnDocument);
  const v = view.void;
  const c = view.correction ?? null;
  return {
    ...base,
    document,
    items: Object.fromEntries(
      view.lines.map((l) => [l.itemId, { code: l.code, name: itemName(l), unit: l.unit }]),
    ),
    fitters,
    sellerName: b.salesman,
    customer: b.customer === null ? null : { code: b.customer.code, name: b.customer.name },
    methodNames: Object.fromEntries(view.payments.map((p) => [p.method, p.name])),
    bankNames,
    voided:
      v === null
        ? null
        : {
            number: v.number ?? '',
            at: v.at ?? b.createdAt,
            by: v.by ?? '',
            approvedBy: v.approvedBy ?? '',
            reason: v.note ?? voidReason(v.reason ?? 'other'),
          },
    // A version the back office made (W2-50, D-159): its band, what was paid on the old one, and the difference.
    corrected:
      c === null || c.replaces === null
        ? null
        : {
            replaces: c.replaces.number,
            paidBefore: money(c.paidBefore?.total ?? 0),
            cashDue: money(c.cashDue),
            ...(b.kind !== 'sale' && { isReturn: true }),
          },
    replacedBy: c?.replacedBy?.number ?? null,
  };
}
