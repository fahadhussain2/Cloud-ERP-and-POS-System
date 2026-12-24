import { negate, sum, type AnySaleDocument, type Money } from '@erp/domain';

/** A text by its i18n key. */
export interface Text {
  key: string;
  values?: Record<string, string>;
}

/** The bill just printed, as the empty bill shows it (W2-59): its title, and a box per figure. */
export interface PrintedBill {
  title: Text;
  /** A null amount has only words (an even exchange); `back` is money that goes back to the customer. */
  figures: { label: Text; amount: Money | null; back?: true }[];
}

/**
 * What the salesman needs after Finalize & print (POS spec §12): the cash to bring to the desk and the change, or how the
 * bill was paid; for a return, how the refund goes (POS spec §19).
 */
export function printedBill(
  d: AnySaleDocument,
  names: { methodName: (code: string) => string; customerName: string | null },
): PrintedBill {
  const values = { number: d.number };
  const title: Text = {
    key:
      d.version === 2 && d.kind !== 'return'
        ? 'printed.exchange'
        : `printed.${d.version === 2 ? 'return' : 'bill'}`,
    values,
  };
  if (d.version === 2 && d.payments.length === 0)
    return { title, figures: [{ label: { key: 'printed.even' }, amount: null }] };
  const refund = d.version === 2 ? d.payments.find((p) => p.amount < 0) : undefined;
  if (refund) {
    const label: Text =
      refund.method === 'cash'
        ? { key: 'printed.refundDesk' }
        : refund.method === 'on_account'
          ? { key: 'printed.refundAccount' }
          : { key: 'printed.refundBy', values: { method: names.methodName(refund.method) } };
    return { title, figures: [{ label, amount: negate(refund.amount), back: true }] };
  }
  const cash = d.payments.find((p) => p.changeDue !== null);
  const others = d.payments.filter((p) => p !== cash);
  const figures: PrintedBill['figures'] = [];
  if (cash) figures.push({ label: { key: 'printed.bring' }, amount: d.cashDue });
  if (cash?.changeDue) figures.push({ label: { key: 'printed.change' }, amount: cash.changeDue });
  if (others.length > 0)
    figures.push({
      label:
        others.length === 1 && others[0]!.method === 'on_account' && names.customerName !== null
          ? { key: 'printed.addedTo', values: { name: names.customerName } }
          : {
              key: 'printed.paidBy',
              values: { methods: others.map((p) => names.methodName(p.method)).join(' + ') },
            },
      amount: sum(others.map((p) => p.amount)),
    });
  return { title, figures };
}
