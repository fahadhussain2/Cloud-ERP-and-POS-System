import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { Money } from '@erp/domain';

import type { VoidListBill } from '../db/void';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { VoidDialog } from './VoidDialog';

// Void a bill (POS-11, W1-12): a scan types the bill's number and Enter in one burst. The list is filtered by a query
// on the counter's database, so Enter can come before the filtered list does. It must choose the bill scanned, never
// the first bill of the list as it was (CI on staging, 2026-12-08: a bill dated after midnight, at the top of the
// unfiltered list, was voided instead of the JazzCash bill typed).

const bill = (number: string, createdAt: string): VoidListBill => ({
  id: `id-${number}`,
  number,
  createdAt,
  sellerId: 's1',
  customerId: null,
  total: 90000 as Money,
  cashDue: 90000 as Money,
  payments: [],
});
const NEWEST = bill('C01-S000019', '2026-12-08T19:34:00Z');
const SCANNED = bill('C01-S000028', '2026-12-08T10:35:00Z');
const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };

afterEach(cleanup);

describe('VoidDialog', () => {
  it('a scan (the number and Enter at once) chooses the bill scanned, even before the filtered list is back', async () => {
    // The filtered query answers only when the test says so; the unfiltered list answers at once.
    let answer: (bills: VoidListBill[]) => void = () => undefined;
    const list = (filter: string) =>
      filter === ''
        ? Promise.resolve([NEWEST, SCANNED])
        : new Promise<VoidListBill[]>((resolve) => (answer = resolve));
    const chosen: string[] = [];
    render(
      <I18nextProvider i18n={i18n}>
        <VoidDialog
          list={list}
          money={MONEY}
          timeZone="Asia/Karachi"
          sellerName={() => 'Asif Khan'}
          onChoose={(b) => {
            chosen.push(b.number);
            return Promise.resolve();
          }}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );
    const box = screen.getByRole('combobox', { name: en.void.search });
    await screen.findByText(NEWEST.number);

    fireEvent.change(box, { target: { value: SCANNED.number } });
    fireEvent.submit(box.closest('form')!);
    expect(chosen).toEqual([]);

    await act(async () => {
      answer([SCANNED]);
      await Promise.resolve();
    });
    expect(chosen).toEqual([SCANNED.number]);
  });
});
