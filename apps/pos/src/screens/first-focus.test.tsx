import type { CreditView, Money } from '@erp/domain';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { CheckoutSettings } from '../db/checkout';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { Popup } from '../popup/Popup';
import { ConfirmDialog, EntryDialog } from './BillDialogs';
import { OnAccountDialog, RefundDialog } from './PaymentDialogs';

// W2-61: Enter does what a pop-up's main button says (D-053, POS spec §11). A pop-up without a field used to give the
// keys to its first button, so Enter answered No, or cancelled, although the main button carries the Enter hint. The
// frame's own cases are in Popup.test.tsx, the payment question before a void in PaymentQuestionDialog.test.tsx.

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const SETTINGS: CheckoutSettings = {
  increment: 100 as Money,
  timeZone: 'Asia/Karachi',
  cutoffHour: 4,
  labourLimit: 0 as Money,
  methods: [
    {
      id: 'm-cash',
      code: 'cash',
      name: 'Cash',
      isCash: true,
      requiresReference: false,
      sort: 1,
      banks: [],
      bankOptions: [],
    },
  ],
  printProfile: null,
  receiptHeader: [],
};
const FIGURES: CreditView = {
  account: { creditAllowed: true, creditLimit: 5000000 as Money, offlineDailyCap: 0 as Money },
  balance: 0 as Money,
  balanceAsOf: '2026-11-02T09:00:00.000Z',
  unsynced: 0 as Money,
  offline: false,
  offlineToday: 0 as Money,
};
const none = () => {};
const paid = () => Promise.resolve(null);

const open = async (node: ReactNode) => {
  render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
  return within(await screen.findByRole('dialog'));
};
afterEach(cleanup);

describe('where a pop-up starts (W2-61)', () => {
  it.each<[string, string, ReactNode]>([
    [
      'a question with one answer (clear the bill, reissue, …)',
      en.clear.action,
      <ConfirmDialog
        key="c"
        title={en.clear.title}
        body={en.clear.body}
        actionLabel={en.clear.action}
        onConfirm={none}
        onClose={none}
      />,
    ],
    [
      'On account',
      en.pay.finalize,
      <OnAccountDialog
        key="a"
        total={450000 as Money}
        money={MONEY}
        customer={{ name: 'Khan Motors', details: 'C0042' }}
        figures={FIGURES}
        timeZone="Asia/Karachi"
        onPay={paid}
        onProblem={none}
        onClose={none}
      />,
    ],
    ...(['cash', 'account'] as const).map((to): [string, string, ReactNode] => [
      `a refund (${to})`,
      en.pay.finalize,
      <RefundDialog
        key={to}
        to={to}
        settings={SETTINGS}
        total={-435000 as Money}
        money={MONEY}
        customerName="Khan Motors"
        onPay={paid}
        onProblem={none}
        onClose={none}
      />,
    ]),
  ])('%s: on its main button', async (_, label, node) => {
    const d = await open(node);
    expect(document.activeElement).toBe(d.getByRole('button', { name: new RegExp(`^${label}`) }));
  });

  it('a pop-up with a field: on the field, as before', async () => {
    const d = await open(
      <EntryDialog
        title="Discount"
        label="Amount"
        initial=""
        actionLabel="Set"
        onSubmit={() => null}
        onClose={none}
      />,
    );
    expect(document.activeElement).toBe(d.getByLabelText('Amount'));
  });

  it('a main button that is saving doesn’t take the keys', async () => {
    const d = await open(
      <Popup title="Approval" actionLabel="Approve" busy onSubmit={none} onClose={none} />,
    );
    expect(document.activeElement).toBe(d.getByRole('button', { name: new RegExp(`^${en.dialog.cancel}`) }));
  });
});
