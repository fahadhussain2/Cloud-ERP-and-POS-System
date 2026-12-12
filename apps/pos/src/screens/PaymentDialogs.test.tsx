import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { Money, Tender } from '@erp/domain';

import type { CheckoutSettings, PaymentMethodRow } from '../db/checkout';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { MethodDialog, RefundDialog, SplitDialog } from './PaymentDialogs';

// A bank on each payment (W2-23, D-131, POS spec §12): a method that takes several banks shows them as large buttons,
// none chosen, keys 1–9 pick; Finalize without one says "Choose the bank". A method with one bank looks as it did.
// Split payment gives such a row a bank list; a refund by transfer names the bank it is paid from.

const BANKS = [
  { id: 'b1', name: 'Meezan 1' },
  { id: 'b3', name: 'Meezan 3' },
  { id: 'b2', name: 'Meezan 2' },
  { id: 'b4', name: 'Soneri' },
];
const method = (
  code: PaymentMethodRow['code'],
  name: string,
  sort: number,
  bankOptions: { id: string; name: string }[] = [],
): PaymentMethodRow => ({
  id: `m-${code}`,
  code,
  name,
  isCash: code === 'cash',
  requiresReference: code !== 'cash' && code !== 'on_account',
  sort,
  banks: bankOptions.map((b) => b.id),
  bankOptions,
});
const METHODS = [
  method('cash', 'Cash', 1),
  method('bank_transfer', 'Bank transfer', 2, BANKS),
  method('jazzcash', 'JazzCash', 4, [{ id: 'bj', name: 'JazzCash wallet' }]),
];
const SETTINGS: CheckoutSettings = {
  increment: 100 as Money,
  timeZone: 'Asia/Karachi',
  cutoffHour: 4,
  labourLimit: 1000000 as Money,
  methods: METHODS,
  printProfile: null,
  receiptHeader: [],
};
const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };

function paying() {
  const paid: Tender[] = [];
  const onPay = (tender: Tender) => {
    paid.push(tender);
    return Promise.resolve(null);
  };
  return { paid, onPay };
}
const wrap = (node: React.ReactNode) => render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
const form = () => screen.getByRole('dialog').querySelector('form')!;
afterEach(cleanup);

describe('the method popup with several banks (W2-23)', () => {
  const open = () => {
    const p = paying();
    wrap(
      <MethodDialog
        method={METHODS[1]!}
        settings={SETTINGS}
        total={450000 as Money}
        money={MONEY}
        onPay={p.onPay}
        onClose={() => {}}
      />,
    );
    return p;
  };

  it('shows the banks in the owner’s order, none chosen, focused first', async () => {
    open();
    const group = await screen.findByRole('radiogroup', { name: en.pay.bank });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual(['1Meezan 1', '2Meezan 3', '3Meezan 2', '4Soneri']);
    expect(radios.every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(document.activeElement).toBe(group);
  });

  it('Finalize without a bank says to choose it; a key picks one and goes to the reference', async () => {
    const p = open();
    const group = await screen.findByRole('radiogroup', { name: en.pay.bank });
    const reference = screen.getByLabelText(en.pay.reference.bank_transfer);
    fireEvent.change(reference, { target: { value: 'TRF-1' } });
    fireEvent.submit(form());
    expect(await screen.findByText(en.tender.bank_required)).toBeTruthy();
    expect(p.paid).toEqual([]);
    fireEvent.keyDown(group, { key: '3' });
    expect(
      within(group)
        .getByRole('radio', { name: /Meezan 2/ })
        .getAttribute('aria-checked'),
    ).toBe('true');
    expect(document.activeElement).toBe(reference);
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid).toEqual([
        {
          payments: [{ method: 'bank_transfer', amount: 450000, reference: 'TRF-1', bankAccountId: 'b2' }],
          cashReceived: null,
        },
      ]),
    );
  });

  it('a click picks a bank too; a key past the last does nothing', async () => {
    open();
    const group = await screen.findByRole('radiogroup', { name: en.pay.bank });
    fireEvent.keyDown(group, { key: '9' });
    expect(within(group).queryByRole('radio', { checked: true })).toBeNull();
    fireEvent.click(within(group).getByRole('radio', { name: /Soneri/ }));
    expect(
      within(group)
        .getByRole('radio', { name: /Soneri/ })
        .getAttribute('aria-checked'),
    ).toBe('true');
  });
});

describe('a method with one bank (W2-23): as before', () => {
  it('no bank buttons; the reference has the focus; its bank is filled in when the bill is finalized', async () => {
    const p = paying();
    wrap(
      <MethodDialog
        method={METHODS[2]!}
        settings={SETTINGS}
        total={450000 as Money}
        money={MONEY}
        onPay={p.onPay}
        onClose={() => {}}
      />,
    );
    const reference = await screen.findByLabelText(en.pay.reference.jazzcash);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(document.activeElement).toBe(reference);
    fireEvent.change(reference, { target: { value: 'JZ-1' } });
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid).toEqual([
        { payments: [{ method: 'jazzcash', amount: 450000, reference: 'JZ-1' }], cashReceived: null },
      ]),
    );
  });
});

describe('split payment (W2-23)', () => {
  it('a row with several banks gets a bank list, required once it has an amount', async () => {
    const p = paying();
    wrap(
      <SplitDialog
        settings={SETTINGS}
        total={450000 as Money}
        money={MONEY}
        onPay={p.onPay}
        onClose={() => {}}
      />,
    );
    const d = within(await screen.findByRole('dialog'));
    expect(d.queryByRole('combobox', { name: 'JazzCash bank' })).toBeNull();
    fireEvent.change(d.getByLabelText('Cash amount'), { target: { value: '500' } });
    fireEvent.change(d.getByLabelText('Bank transfer amount'), { target: { value: '4000' } });
    fireEvent.change(d.getByLabelText(`Bank transfer: ${en.pay.reference.bank_transfer}`), {
      target: { value: 'TRF-2' },
    });
    fireEvent.submit(form());
    expect(await d.findByText(en.tender.bank_required)).toBeTruthy();
    const bank = d.getByRole('combobox', { name: 'Bank transfer bank' });
    expect([...(bank as HTMLSelectElement).options].map((o) => o.textContent)).toEqual([
      en.pay.chooseBank,
      'Meezan 1',
      'Meezan 3',
      'Meezan 2',
      'Soneri',
    ]);
    fireEvent.change(bank, { target: { value: 'b3' } });
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid).toEqual([
        {
          payments: [
            { method: 'cash', amount: 50000, reference: null },
            { method: 'bank_transfer', amount: 400000, reference: 'TRF-2', bankAccountId: 'b3' },
          ],
          cashReceived: null,
        },
      ]),
    );
  });
});

describe('a refund by transfer (W2-23)', () => {
  it('names the bank it is paid from, as a sale does', async () => {
    const p = paying();
    wrap(
      <RefundDialog
        to="transfer"
        settings={SETTINGS}
        total={-435000 as Money}
        money={MONEY}
        customerName={null}
        onPay={p.onPay}
        onClose={() => {}}
      />,
    );
    const d = within(await screen.findByRole('dialog'));
    fireEvent.click(d.getByRole('radio', { name: 'Bank transfer' }));
    const banks = d.getByRole('radiogroup', { name: en.pay.bank });
    fireEvent.change(d.getByLabelText(en.pay.reference.bank_transfer), { target: { value: 'TRF-9' } });
    fireEvent.submit(form());
    expect(await d.findByText(en.tender.bank_required)).toBeTruthy();
    fireEvent.click(within(banks).getByRole('radio', { name: /Meezan 1/ }));
    fireEvent.submit(form());
    await waitFor(() =>
      expect(p.paid).toEqual([
        {
          payments: [{ method: 'bank_transfer', amount: -435000, reference: 'TRF-9', bankAccountId: 'b1' }],
          cashReceived: null,
        },
      ]),
    );
  });
});
