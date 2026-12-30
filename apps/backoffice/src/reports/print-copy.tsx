import type { BillView } from '@erp/contracts';
import { BillPrint, printJobFromBillView } from '@erp/print/bill';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';

import { i18n } from '../i18n';

// A copy of a bill printed in the back office (W2-74, D-183): the counter's bill, from the same code and the same answer
// that a counter prints another counter's bill from (W2-49), one copy, on the counter's paper size, marked REPRINT.

/** Prints it: alone on the page while the browser prints (`.bill-host`, styles.css), and gone after. */
export function printCopy(view: BillView, copy: { at: string; by: string; timeZone: string }): void {
  const { sheet } = view;
  const job = printJobFromBillView(
    view,
    {
      profile: { paperFormat: sheet.paperFormat, copies: 1, policyText: sheet.policy },
      shopName: sheet.shopName,
      headerLines: sheet.headerLines,
      money: view.money,
      timeZone: copy.timeZone,
      reprint: { at: copy.at, by: copy.by, counter: null },
    },
    (code) => i18n.t(`billDetails.voidReasons.${code}`),
  );
  const host = document.createElement('div');
  host.className = 'bill-host';
  document.body.append(host);
  const root = createRoot(host);
  // Rendered before print() is called: the browser prints what the page shows at that moment.
  flushSync(() =>
    root.render(
      <I18nextProvider i18n={i18n}>
        <BillPrint job={job} />
      </I18nextProvider>,
    ),
  );
  try {
    window.print();
  } finally {
    root.unmount();
    host.remove();
  }
}
