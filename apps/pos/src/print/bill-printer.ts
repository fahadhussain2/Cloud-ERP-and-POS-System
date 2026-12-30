import type { AnySaleDocument, SaleVoidDocument } from '@erp/domain';
import { itemName } from '@erp/print';
import { printJobFromBillView, type PrintJob } from '@erp/print/bill';
import type { MoneyFormat } from '@erp/ui';
import type { TFunction } from 'i18next';

import type { CopyOutcome, OpenedBill } from '../bill/bill-view';
import type { Counter } from '../counter';
import type { CheckoutSettings } from '../db/checkout';
import type { CounterCustomer } from '../db/customers';
import type { StaffUser } from '../unlock/unlock';

/**
 * How this device prints a bill (POS spec §13): a new one or a void from the counter, and the marked copy from Find bill,
 * which the cash desk prints too (W2-66 part C, D-174). A print that fails changes nothing.
 */
export function billPrinter({
  counter,
  settings,
  shopName,
  money,
  timeZone,
  customers,
  fitters,
  deviceCode,
  user,
  nameOf,
  t,
  onSettings,
}: {
  counter: Pick<Counter, 'billItem' | 'voidOf' | 'recordReprint' | 'checkout' | 'print' | 'log'>;
  settings: CheckoutSettings | null;
  shopName: string;
  money: MoneyFormat;
  /** Until the settings say it. */
  timeZone: string;
  customers: readonly CounterCustomer[];
  /** Fitters' names by id. */
  fitters: Record<string, string>;
  deviceCode: string | null;
  user: StaffUser;
  nameOf: (userId: string) => string;
  t: TFunction;
  /** A copy reads the settings fresh. */
  onSettings?: (settings: CheckoutSettings | null) => void;
}) {
  /** Sends a bill to the printer; a print that fails changes nothing, and Alt+P prints it again (POS spec §13). */
  const printDocument = (
    document: AnySaleDocument,
    items: PrintJob['items'],
    reprint: PrintJob['reprint'],
    voided: SaleVoidDocument | null = null,
    // A reprint reads them fresh: the owner may have changed the bill header since (W1-25, D-112).
    using: CheckoutSettings | null = settings,
  ) => {
    const c = document.customerId === null ? undefined : customers.find((x) => x.id === document.customerId);
    try {
      counter.print({
        document,
        customer:
          document.customerId === null ? null : { code: c?.code ?? '', name: c?.name ?? document.customerId },
        profile: using?.printProfile ?? null,
        shopName,
        headerLines: using?.receiptHeader ?? [],
        items,
        fitters,
        sellerName: nameOf(document.sellerId),
        methodNames: Object.fromEntries((using?.known ?? []).map((x) => [x.code, x.name])),
        // Only where the cashier chose the bank (W2-23): a method with one bank prints as before, also when another
        // method takes money into that bank too (W2-74: the back office's copy says the same).
        bankNames: Object.fromEntries(
          document.payments.flatMap((p) => {
            const options = (using?.known ?? []).find((x) => x.code === p.method)?.bankOptions ?? [];
            return options.length > 1
              ? options.filter((b) => b.id === p.bankAccountId).map((b) => [b.id, b.name])
              : [];
          }),
        ),
        money,
        timeZone: using?.timeZone ?? timeZone,
        reprint,
        voided: voided && {
          number: voided.number,
          at: voided.createdAt,
          by: nameOf(voided.userId),
          approvedBy: nameOf(voided.approvedBy),
          reason: voided.note ?? t(`override.reason.${voided.reason}`),
        },
      });
    } catch (err) {
      void counter.log('bill.print_failed', { number: document.number, error: String(err) });
    }
  };

  /** The code and name of each item on a stored bill, from the local catalog (an item gone from it shows its id). */
  const itemsOf = async (document: AnySaleDocument) => {
    const ids = [...new Set(document.lines.map((l) => l.itemId))];
    const found = await Promise.all(ids.map((id) => counter.billItem(id, null)));
    return {
      found: Object.fromEntries(ids.map((id, i) => [id, found[i] ?? null])),
      items: Object.fromEntries(
        ids.flatMap((id, i) => {
          const item = found[i];
          return item
            ? [[id, { code: item.code, name: itemName(item), unit: item.unit ?? null }] as const]
            : [];
        }),
      ),
    };
  };

  /**
   * A marked copy from Find bill (POS spec §13, §21): REPRINT with when, who and this counter (question 3), kept for the
   * audit log whichever counter made the bill; a voided bill as VOID. This counter's own bill prints from its document,
   * online or not; another counter's only from the server's whole bill (owner answer 4).
   */
  const printCopy = async ({ detail, view }: OpenedBill): Promise<CopyOutcome> => {
    const document = detail.document;
    if (document === null && view === null) return 'needs_connection';
    const at = new Date().toISOString();
    const reprint = { at, by: user.fullName, counter: deviceCode ?? '' };
    const number = document?.number ?? view!.bill.number;
    await counter.recordReprint({ documentId: detail.row.id, number, userId: user.id, at });
    // A reprint reads the settings fresh: the owner may have changed the bill header since (W1-25, D-112).
    const fresh = await counter.checkout();
    onSettings?.(fresh);
    if (document !== null) {
      const [{ items }, voided] = await Promise.all([itemsOf(document), counter.voidOf(document.id)]);
      printDocument(document, items, reprint, voided, fresh);
      return 'printed';
    }
    const job = printJobFromBillView(
      view!,
      {
        profile: fresh?.printProfile ?? null,
        shopName,
        headerLines: fresh?.receiptHeader ?? [],
        money,
        timeZone: fresh?.timeZone ?? timeZone,
        reprint,
      },
      (code) => t(`override.reason.${code}`),
    );
    // The items as this counter names them on its own bills, where it has them.
    const { items } = await itemsOf(job.document);
    try {
      counter.print({ ...job, items: { ...job.items, ...items } });
    } catch (err) {
      void counter.log('bill.print_failed', { number, error: String(err) });
    }
    return 'printed';
  };

  return { itemsOf, printDocument, printCopy };
}
