import type { MoneyFormat } from '@erp/ui';
import { useTranslation } from 'react-i18next';

import type { BillReading, BillRef } from '../bill/bill-view';
import type { Counter } from '../counter';
import { methodNameIn } from '../counter/method-name';
import type { CheckoutSettings } from '../db/checkout';
import type { CounterCustomer } from '../db/customers';
import { billPrinter } from '../print/bill-printer';
import { FindBillDialog } from '../screens/FindBillDialog';
import { ViewBillDialog } from '../screens/ViewBillDialog';
import type { StaffUser } from '../unlock/unlock';
import { deskWords } from './desk-words';

export type DeskBillsCounter = Pick<
  Counter,
  | 'findBillList'
  | 'findBillRows'
  | 'findBillDetail'
  | 'serverBill'
  | 'deskBill'
  | 'billItem'
  | 'voidOf'
  | 'recordReprint'
  | 'checkout'
  | 'print'
  | 'log'
  | 'customers'
  | 'fitters'
  | 'status'
>;

/** What an invoice and its copy need besides the bill, read when one is opened. */
export interface BillBooks {
  settings: CheckoutSettings | null;
  customers: CounterCustomer[];
  /** Fitters' names by id. */
  fitters: Record<string, string>;
  /** The last sync. */
  syncedAt: string | null;
}

export async function readBooks(counter: DeskBillsCounter): Promise<BillBooks> {
  const [settings, customers, fitters, status] = await Promise.all([
    counter.checkout(),
    counter.customers(),
    counter.fitters(),
    counter.status(),
  ]);
  return {
    settings,
    customers,
    fitters: Object.fromEntries(fitters.map((f) => [f.id, f.name])),
    syncedAt: status.lastSyncAt,
  };
}

/**
 * Bills at the cash desk (W2-66 part C, D-174, cash desk spec §3a): *View bill* of the one at hand, or *Find bill* for any
 * of the branch. The counter's own sheet, list and copy, with what the desk did with the bill; no Return here.
 */
export function DeskBills({
  counter,
  books,
  view,
  waiting,
  money,
  timeZone,
  shopName,
  deviceCode,
  offline,
  user,
  nameOf,
  onMove,
  onClose,
}: {
  counter: DeskBillsCounter;
  books: BillBooks;
  /** *View bill* of this one, going along `rows`; null: *Find bill*. */
  view: { start: BillRef; rows: readonly BillRef[] } | null;
  /** The bills whose cash is still to move, by id. */
  waiting: ReadonlySet<string>;
  money: MoneyFormat;
  timeZone: string;
  shopName: string;
  deviceCode: string | null;
  offline: boolean;
  user: StaffUser;
  nameOf: (userId: string) => string;
  onMove: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { settings, syncedAt } = books;
  const { printCopy } = billPrinter({
    counter,
    settings,
    shopName,
    money,
    timeZone,
    customers: books.customers,
    fitters: books.fitters,
    deviceCode,
    user,
    nameOf,
    t,
  });
  const reading: BillReading = {
    counter,
    offline,
    head: {
      shopName,
      headerLines: settings?.receiptHeader ?? [],
      policy: settings?.printProfile?.policyText ?? null,
    },
    names: {
      method: (code) => methodNameIn(settings, code),
      person: nameOf,
      fitter: (id) => books.fitters[id] ?? null,
    },
    onPrint: printCopy,
    atDesk: async ({ number }) => {
      const bill = await counter.deskBill(number);
      return bill && deskWords(bill, { t, money, timeZone, nameOf, now: Date.now() });
    },
  };
  if (view !== null)
    return (
      <ViewBillDialog
        start={view.start}
        rows={view.rows}
        reading={reading}
        money={money}
        timeZone={timeZone}
        syncedAt={syncedAt}
        onMove={onMove}
        onClose={onClose}
      />
    );
  return (
    <FindBillDialog
      {...reading}
      counter={counter}
      money={money}
      timeZone={timeZone}
      deviceCode={deviceCode}
      syncedAt={syncedAt}
      waiting={waiting}
      onClose={onClose}
    />
  );
}
