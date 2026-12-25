import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HeldBill } from '../db/held';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { HoldDialog, RecallDialog } from './HoldDialogs';

// Hold and recall (POS-08; W2-59 part D, D-169): one Enter recalls; a delete is asked in the bill's own row.

const held = (id: string, label: string | null, customer: string | null = null): HeldBill =>
  ({
    id,
    userId: 'u1',
    heldAt: '2026-11-03T09:00:00.000Z',
    businessDate: '2026-11-03',
    label,
    bill: { bill: { id }, customer: customer === null ? null : { id: 'k', code: 'C0042', name: customer } },
    pickListPrintedAt: null,
  }) as unknown as HeldBill;

afterEach(cleanup);

const open = (over: Partial<Parameters<typeof RecallDialog>[0]> = {}) => {
  let bills = [held('h1', 'Blue Suzuki', 'Khan Motors'), held('h2', null)];
  const onRecall = vi.fn(() => Promise.resolve<string | null>(null));
  const onClear = vi.fn((b: HeldBill) => {
    bills = bills.filter((x) => x.id !== b.id);
    return Promise.resolve<string | null>(null);
  });
  const onPickList = vi.fn(() => Promise.resolve<string | null>(null));
  const onClose = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <RecallDialog
        list={() => Promise.resolve(bills)}
        billOpen={false}
        locale="en-PK"
        timeZone="Asia/Karachi"
        linesOf={() => 2}
        totalOf={() => 'Rs 4,500'}
        onRecall={onRecall}
        onClear={onClear}
        onPickList={onPickList}
        onClose={onClose}
        {...over}
      />
    </I18nextProvider>,
  );
  return { onRecall, onClear, onPickList, onClose };
};
const rows = () => screen.findAllByRole('option');
const list = () => screen.getByRole('listbox', { name: en.recall.title });
const key = (k: string, extra = {}) => fireEvent.keyDown(list(), { key: k, ...extra });

describe('RecallDialog', () => {
  it('names each bill by what it was called, else its customer, else Walk-in; the customer stays readable', async () => {
    open();
    const [first, second] = await rows();
    expect(first!.textContent).toMatch(/^Blue Suzuki2:00.pm · Khan Motors · 2 linesRs 4,500$/i);
    expect(second!.textContent).toMatch(/^Walk-in2:00.pm · 2 linesRs 4,500$/i);
  });

  it('a click or one Enter recalls; with a bill open it says that one is held first', async () => {
    const { onRecall } = open({ billOpen: true });
    await rows();
    expect(screen.getByText(en.recall.holdsFirst)).toBeDefined();
    expect(screen.getByRole('button', { name: en.recall.swapAction })).toBeDefined();
    key('ArrowDown');
    key('Enter');
    await waitFor(() => expect(onRecall).toHaveBeenCalledWith(expect.objectContaining({ id: 'h2' })));
    fireEvent.click((await rows())[0]!);
    await waitFor(() => expect(onRecall).toHaveBeenCalledWith(expect.objectContaining({ id: 'h1' })));
  });

  it('Del asks in the row; Esc keeps the bill and the pop-up, Enter deletes', async () => {
    const { onClear, onRecall, onClose } = open();
    await rows();
    key('Delete');
    const row = within((await rows())[0]!);
    expect(row.getByRole('alert').textContent).toBe(
      i18n.t('recall.confirmClear', { name: 'Blue Suzuki' }) + en.recall.goneForGood,
    );
    // The main button rests meanwhile: Enter belongs to the question.
    expect(screen.getByRole('button', { name: en.recall.action }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(list(), { key: 'Escape' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    key('Delete');
    key('Enter');
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onRecall).not.toHaveBeenCalled();
    // The last one gone, it says so.
    key('Delete');
    key('Delete');
    expect(await screen.findByText(en.recall.empty)).toBeDefined();
  });

  it('the row’s buttons print its pick list or ask to delete it, and recall nothing', async () => {
    const { onPickList, onRecall } = open();
    const second = within((await rows())[1]!);
    fireEvent.click(second.getByRole('button', { name: i18n.t('recall.printAgain', { name: 'Walk-in' }) }));
    await waitFor(() => expect(onPickList).toHaveBeenCalledWith(expect.objectContaining({ id: 'h2' })));
    fireEvent.click(second.getByRole('button', { name: i18n.t('recall.delete', { name: 'Walk-in' }) }));
    expect(screen.getByRole('alert').textContent).toContain('Walk-in');
    expect(onRecall).not.toHaveBeenCalled();
  });

  it('a refusal takes the place of the help, and the list stays', async () => {
    open({ onRecall: () => Promise.resolve('hold.error.return_open') });
    await rows();
    key('Enter');
    expect((await screen.findByRole('alert')).textContent).toBe(en.hold.error.return_open);
    expect(screen.queryByText(en.recall.help)).toBeNull();
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });
});

describe('HoldDialog', () => {
  it('shows whose bill it is and its total; a refusal says why in place of the help', async () => {
    const onHold = vi.fn(() => Promise.resolve<string | null>('hold.error.too_many'));
    render(
      <I18nextProvider i18n={i18n}>
        <HoldDialog
          customer="Khan Motors"
          lineCount={3}
          total="Rs 9,000"
          onHold={onHold}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );
    const dialog = screen.getByRole('dialog', { name: en.hold.title });
    expect(dialog.textContent).toContain('Khan Motors3 linesRs 9,000');
    expect(screen.getByText(en.hold.kept)).toBeDefined();
    fireEvent.submit(screen.getByLabelText(en.hold.label).closest('form')!);
    expect((await screen.findByRole('alert')).textContent).toBe(en.hold.error.too_many);
    expect(screen.queryByText(en.hold.kept)).toBeNull();
  });
});
