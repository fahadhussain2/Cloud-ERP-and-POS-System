import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Money } from '@erp/domain';

import type { VoidListBill } from '../db/void';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { ReissueDialog, VoidDialog } from './VoidDialog';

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
  lineCount: 2,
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
          customerName={() => 'Walk-in'}
          paidBy={() => 'Cash'}
          refusal={null}
          onSeen={() => undefined}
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

  it('a click chooses a bill; its row says when, whose, how many lines and how it was paid', async () => {
    const onChoose = vi.fn(() => Promise.resolve());
    render(
      <I18nextProvider i18n={i18n}>
        <VoidDialog
          list={() => Promise.resolve([NEWEST, SCANNED])}
          money={MONEY}
          timeZone="Asia/Karachi"
          customerName={() => 'Khan Motors'}
          paidBy={() => 'JazzCash'}
          refusal={null}
          onSeen={() => undefined}
          onChoose={onChoose}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );
    const row = await screen.findByRole('option', { name: /C01-S000028/ });
    expect(row.textContent).toMatch(/^C01-S0000283:35.pm · Khan Motors · 2 linesRs.900JazzCash$/i);
    fireEvent.click(row);
    await waitFor(() => expect(onChoose).toHaveBeenCalledWith(SCANNED));
  });

  it('a refusal is said over the list, which stays; typing or moving on takes it away', async () => {
    const onSeen = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <VoidDialog
          list={() => Promise.resolve([NEWEST, SCANNED])}
          money={MONEY}
          timeZone="Asia/Karachi"
          customerName={() => 'Walk-in'}
          paidBy={() => 'Cash'}
          refusal="C01-S000019 was handed over"
          onSeen={onSeen}
          onChoose={() => Promise.resolve()}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );
    await screen.findByText(NEWEST.number);
    expect(screen.getByRole('alert').textContent).toBe('C01-S000019 was handed over');
    expect(screen.queryByText(en.void.today)).toBeNull();
    const box = screen.getByRole('combobox', { name: en.void.search });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.change(box, { target: { value: '28' } });
    expect(onSeen).toHaveBeenCalledTimes(2);
  });
});

describe('ReissueDialog', () => {
  const open = (billOpen: boolean, onReissue: () => Promise<string | null>) =>
    render(
      <I18nextProvider i18n={i18n}>
        <ReissueDialog
          number="C01-S000019"
          who="Khan Motors"
          lineCount={2}
          total="Rs 900"
          billOpen={billOpen}
          onReissue={onReissue}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );

  it('asks for the same bill again; with a bill open it says that one is held first', () => {
    open(false, () => Promise.resolve(null));
    expect(screen.getByText(en.void.reissueBody)).toBeDefined();
    expect(screen.getByRole('button', { name: en.void.reissueAction })).toBeDefined();
    cleanup();
    open(true, () => Promise.resolve(null));
    expect(screen.getByText(en.recall.holdsFirst)).toBeDefined();
    expect(screen.getByRole('button', { name: en.void.holdAndReissue })).toBeDefined();
  });

  it('stays and says why when the open bill can’t be held', async () => {
    open(true, () => Promise.resolve('hold.error.return_open'));
    fireEvent.click(screen.getByRole('button', { name: en.void.holdAndReissue }));
    expect((await screen.findByRole('alert')).textContent).toBe(en.hold.error.return_open);
  });
});
