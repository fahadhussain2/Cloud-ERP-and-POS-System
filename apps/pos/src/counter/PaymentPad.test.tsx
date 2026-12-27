import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { PaymentMethodRow } from '../db/checkout';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { PaymentPad, type PadMode } from './PaymentPad';

// The payment buttons (POS-17, W2-69, D-177): one row, with Split at its end; Split has a row of its own only when all
// seven methods are on. How many rows there are depends on the shop's methods, never on the bill.

const method = (code: PaymentMethodRow['code'], name: string, sort: number): PaymentMethodRow => ({
  id: `m-${code}`,
  code,
  name,
  isCash: code === 'cash',
  requiresReference: code !== 'cash' && code !== 'on_account',
  sort,
  banks: [],
  bankOptions: [],
});
const CASH = method('cash', 'Cash', 1);
const BANK = method('bank_transfer', 'Bank transfer', 2);
const RAAST = method('raast', 'Raast', 3);
const JAZZ = method('jazzcash', 'JazzCash', 4);
const EASY = method('easypaisa', 'Easypaisa', 5);
const CARD = method('card', 'Card', 6);
const ACCOUNT = method('on_account', 'On account', 7);
const SIX = [CASH, BANK, JAZZ, EASY, ACCOUNT];
const SEVEN = [CASH, BANK, JAZZ, EASY, CARD, ACCOUNT];
const ALL = [CASH, BANK, RAAST, JAZZ, EASY, CARD, ACCOUNT];

function show(methods: PaymentMethodRow[], mode: PadMode = 'pay') {
  cleanup();
  const pressed: string[] = [];
  render(
    <I18nextProvider i18n={i18n}>
      <PaymentPad
        methods={methods}
        disabled={false}
        mode={mode}
        onCash={() => pressed.push('cash')}
        onMethod={(m) => pressed.push(m.code)}
        onAccount={() => pressed.push('account')}
        onAccountBlocked={null}
        onSplit={() => pressed.push('split')}
        onBlocked={(why) => pressed.push(why)}
        onRefund={(to) => pressed.push(`refund ${to}`)}
        onEven={() => pressed.push('even')}
      />
    </I18nextProvider>,
  );
  const pad = screen.getByRole('group', { name: en.pay.pad });
  const rows = [...pad.children].map((row) =>
    within(row as HTMLElement)
      .queryAllByRole('button')
      .map((b) => b.textContent),
  );
  return { pressed, rows, pad: within(pad) };
}
afterEach(cleanup);

describe('the payment buttons (W2-69, D-177)', () => {
  it('stand in one row with Split at the end', () => {
    expect(show(SIX).rows).toEqual([['Cash F9', 'Bank', 'JazzCash', 'Easypaisa', 'On account', 'Split']]);
    expect(show(SEVEN).rows).toEqual([
      ['Cash F9', 'Bank', 'JazzCash', 'Easypaisa', 'Card', 'On account', 'Split'],
    ]);
  });

  it('give Split a row of its own only when all seven methods are on', () => {
    expect(show(ALL).rows).toEqual([
      ['Cash F9', 'Bank', 'Raast', 'JazzCash', 'Easypaisa', 'Card', 'On account'],
      ['Split payment Shift+F9'],
    ]);
  });

  it.each([
    ['one row', SIX, 1],
    ['two rows', ALL, 2],
  ])('keep the same number of rows on a sale, a return and an even exchange: %s', (_name, methods, count) => {
    for (const mode of ['pay', 'refund', 'even'] as const)
      expect(show(methods, mode).rows).toHaveLength(count);
  });

  it('on a return: cash at the desk, to the account and by transfer', () => {
    const { rows, pad, pressed } = show(SIX, 'refund');
    expect(rows).toEqual([[`${en.refund.cash} F9`, en.refund.account, en.refund.transfer]]);
    for (const name of [en.refund.account, en.refund.transfer])
      fireEvent.click(pad.getByRole('button', { name }));
    expect(pressed).toEqual(['refund account', 'refund transfer']);
  });

  it('with only Cash and On account on, a return has no transfer', () => {
    expect(show([CASH, ACCOUNT]).rows).toEqual([['Cash F9', 'On account', 'Split']]);
    expect(show([CASH, ACCOUNT], 'refund').rows).toEqual([[`${en.refund.cash} F9`, en.refund.account]]);
  });

  it('Split says its whole name and its key to whoever asks', () => {
    const { pad, pressed } = show(SIX);
    const split = pad.getByRole('button', { name: en.pay.split });
    expect(split.title).toBe('Split payment (Shift+F9)');
    expect(split.getAttribute('aria-keyshortcuts')).toBe('Shift+F9');
    fireEvent.click(split);
    expect(pressed).toEqual(['split']);
  });
});
