import { money } from '@erp/domain';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { i18n } from '../i18n';
import { drawerSums, TodaysCash, type SessionFigures } from './TodaysCash';

// *Today's cash* (`Alt+T`, W2-66, D-174): the sums the cashier reads add up to what the drawer should hold.

const DAY: SessionFigures = {
  id: 's1',
  number: 'D01-Z000001',
  cashierId: 'ali',
  openedAt: '2026-11-02T05:02:00.000Z',
  status: 'open',
  openingFloat: money(500000),
  handedIn: money(2580000),
  paidOut: money(45000),
  collected: money(300000),
  // An expense and what went to the safe; from the safe, and what a fitter paid back, come off it.
  cashOut: money(1200000),
  fromSafe: money(200000),
  paidBack: money(30000),
  expected: money(500000 + 2580000 - 45000 + 300000 - 1200000 + 200000 + 30000),
  countedCash: null,
  variance: null,
  leftInDrawer: null,
};
const plain = (el: Element | null) => (el?.textContent ?? '').replaceAll(String.fromCharCode(160), ' ');

function show(onCount = vi.fn()) {
  render(
    <I18nextProvider i18n={i18n}>
      <TodaysCash
        session={DAY}
        money={{ locale: 'en-PK', currency: 'PKR', minorUnits: 2 }}
        since="10:02 am"
        onCount={onCount}
        onClose={() => {}}
      />
    </I18nextProvider>,
  );
  return onCount;
}

afterEach(cleanup);

describe("Today's cash", () => {
  it('five sums that add up to the drawer, whatever moved it', () => {
    const sums = drawerSums(DAY);
    expect(sums.map(([name]) => name)).toEqual(['float', 'bills', 'customers', 'refunds', 'cashOut']);
    expect(sums.reduce((a, [, amount]) => a + amount, 0)).toBe(DAY.expected);
  });

  it('shows them with the total, and Enter goes to the count', () => {
    const onCount = show();
    const dialog = screen.getByRole('dialog', { name: 'Today’s cash' });
    for (const text of ['Rs 5,000', 'Rs 25,800', 'Rs 3,000', '-Rs 450', '-Rs 9,700'])
      expect(plain(dialog).replaceAll('−', '-')).toContain(text);
    expect(plain(screen.getByTestId('desk-expected'))).toBe('Rs 23,650');
    fireEvent.submit(dialog.querySelector('form')!);
    expect(onCount).toHaveBeenCalledTimes(1);
  });
});
