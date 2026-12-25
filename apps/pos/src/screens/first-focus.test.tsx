import type { CreditView, Money } from '@erp/domain';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { CheckoutSettings } from '../db/checkout';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { ConfirmDialog, EntryDialog, FormDialog } from './BillDialogs';
import { OnAccountDialog, RefundDialog } from './PaymentDialogs';
import { PaymentQuestionDialog } from './PaymentQuestionDialog';

// W2-61: Enter does what a pop-up's main button says (D-053, POS spec §11). A pop-up without a field used to give the
// keys to its first button, so Enter answered No, or cancelled, although the main button carries the Enter hint.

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
  it.each([
    [
      'the payment question before a void or a return',
      'Yes, received',
      <PaymentQuestionDialog
        key="q"
        title="Void C01-S000001?"
        question="Has the account received Rs 4,500?"
        help="Look before you answer."
        facts={[['Bill', 'C01-S000001']]}
        yes="Yes, received"
        no="No, not received"
        onAnswer={none}
        onClose={none}
      />,
    ],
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
        customerName="Khan Motors"
        figures={FIGURES}
        timeZone="Asia/Karachi"
        onPay={paid}
        onClose={none}
      />,
    ],
    ...(['cash', 'account'] as const).map(
      (to) =>
        [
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
            onClose={none}
          />,
        ] as const,
    ),
  ])('%s: on its main button', async (_, label, node) => {
    const d = await open(node);
    expect(document.activeElement).toBe(d.getByRole('button', { name: label }));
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

  it('a field that doesn’t ask for the keys still comes before the main button, as before', async () => {
    const d = await open(
      <FormDialog title="Return" actionLabel="Add" onSubmit={none} onClose={none}>
        <input aria-label="Qty back" />
      </FormDialog>,
    );
    expect(document.activeElement).toBe(d.getByLabelText('Qty back'));
  });

  it('a main button that can’t be pressed yet doesn’t take the keys', async () => {
    const d = await open(
      <FormDialog title="Approval" actionLabel="Approve" busy onSubmit={none} onClose={none} />,
    );
    expect(document.activeElement).toBe(d.getByRole('button', { name: en.dialog.cancel }));
  });
});
