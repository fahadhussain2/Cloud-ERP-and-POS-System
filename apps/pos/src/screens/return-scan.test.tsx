import { money } from '@erp/domain';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { FoundBill, ReturnableBill } from '../db/returns';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import type { BillItem, SearchResult } from '../search/search-index';
import { ReturnDialog } from './ReturnDialog';

// W2-62: a scan types the whole text and Enter at once, before the answer for it is back. The list on the screen is
// still the one for a part of the text: "C01-S00001", on the way to bill 14, finds bill 1.

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const found = (number: string): FoundBill => ({
  id: `id-${number}`,
  number,
  businessDate: '2026-12-24',
  createdAt: '2026-12-24T09:00:00.000Z',
  total: money(450000),
  customerId: null,
  kind: 'sale',
  replacedNumber: null,
});
const bill = (id: string): ReturnableBill => ({
  id,
  number: id.replace('id-', ''),
  businessDate: '2026-12-24',
  createdAt: '2026-12-24T09:00:00.000Z',
  total: money(450000),
  customerId: null,
  lines: [],
  labour: [],
  paidOnAccount: false,
});
const result = (code: string) => ({ id: `id-${code}`, code, name: `PART ${code}` }) as SearchResult;
const item = (id: string): BillItem => ({
  itemId: id,
  code: id.replace('id-', ''),
  name: `PART ${id.replace('id-', '')}`,
  variant: null,
  spec: null,
  unit: 'PCS',
  list: money(450000),
  floor: null,
  allowsFraction: false,
});

/** The dialog over a counter whose searches answer only when the test says so. */
function open() {
  const answers = new Map<string, (list: never[]) => void>();
  const later = <T,>(text: string) =>
    new Promise<T[]>((resolve) => answers.set(text, resolve as (list: never[]) => void));
  const opened: string[] = [];
  render(
    <I18nextProvider i18n={i18n}>
      <ReturnDialog
        counter={{
          findBills: (text) => later<FoundBill>(text),
          returnableBill: (id) => {
            opened.push(id);
            return Promise.resolve(bill(id));
          },
          billItem: (id) => Promise.resolve(item(id)),
          search: (text) => later<SearchResult>(text),
          noReceiptPrice: () => Promise.resolve(null),
          fitters: () => Promise.resolve([]),
        }}
        money={MONEY}
        timeZone="Asia/Karachi"
        windowDays={30}
        today="2026-12-25"
        onChoose={() => Promise.resolve(null)}
        onClose={() => undefined}
      />
    </I18nextProvider>,
  );
  const answer = (text: string, list: unknown[]) =>
    act(async () => {
      answers.get(text)!(list as never[]);
      await Promise.resolve();
    });
  return { answer, opened };
}
const type = (box: HTMLElement, text: string) => fireEvent.change(box, { target: { value: text } });
const enter = (box: HTMLElement) => fireEvent.keyDown(box, { key: 'Enter' });
const billBox = () => screen.getByLabelText(en.return.search);

afterEach(cleanup);

describe('a scan in the return dialog (W2-62)', () => {
  it('opens the bill scanned, never one found for a part of its number', async () => {
    const { answer, opened } = open();
    type(billBox(), 'C01-S00001');
    await answer('C01-S00001', [found('C01-S000001')]);
    type(billBox(), 'C01-S000014');
    enter(billBox());
    expect(opened).toEqual([]);
    await answer('C01-S000014', [found('C01-S000014')]);
    await screen.findByRole('dialog', { name: /Return from C01-S000014/ });
    expect(opened).toEqual(['id-C01-S000014']);
  });

  it('the Open bill button waits the same way', async () => {
    const { answer, opened } = open();
    type(billBox(), 'C01-S00001');
    await answer('C01-S00001', [found('C01-S000001')]);
    type(billBox(), 'C01-S000014');
    fireEvent.submit(billBox().closest('form')!);
    expect(opened).toEqual([]);
    await answer('C01-S000014', [found('C01-S000014')]);
    await waitFor(() => expect(opened).toEqual(['id-C01-S000014']));
  });

  it('opens nothing when the bill scanned is not found, nor when the text changed after Enter', async () => {
    const { answer, opened } = open();
    type(billBox(), 'C01-S000099');
    enter(billBox());
    await answer('C01-S000099', []);
    expect(screen.getByText(en.return.none)).toBeDefined();
    type(billBox(), 'C01-S000014');
    enter(billBox());
    type(billBox(), 'C01-S0000145');
    await answer('C01-S0000145', [found('C01-S000145')]);
    expect(opened).toEqual([]);
    // The list is for what the box says: Enter opens it at once.
    enter(billBox());
    await waitFor(() => expect(opened).toEqual(['id-C01-S000145']));
  });

  it('without a receipt, adds the item scanned, never one found for a part of its code', async () => {
    const { answer } = open();
    fireEvent.click(screen.getByRole('button', { name: en.return.noReceipt }));
    const dialog = within(await screen.findByRole('dialog', { name: en.return.noReceiptTitle }));
    const box = dialog.getByLabelText(en.return.itemSearch);
    type(box, 'BRPD');
    await answer('BRPD', [result('BRPD001'), result('BRPD003')]);
    type(box, 'BRPD003');
    enter(box);
    await answer('BRPD003', [result('BRPD003')]);
    expect(await dialog.findByLabelText(`${en.return.qtyBack} · PART BRPD003`)).toBeDefined();
    expect(dialog.queryByLabelText(`${en.return.qtyBack} · PART BRPD001`)).toBeNull();
  });
});
