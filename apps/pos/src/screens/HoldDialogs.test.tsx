import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HeldBill } from '../db/held';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { HoldDialog, PricesSinceDialog, RecallDialog, type RecallAnswer } from './HoldDialogs';

// Hold and recall (POS-08; W2-59 part D, D-169; W2-71, D-180): the branch's held bills, one Enter recalls, and what needs
// a second word is asked in the bill's own row.

const NAMES: Record<string, string> = { u1: 'Bilal', u2: 'Usman' };
const names = { person: (id: string) => NAMES[id] ?? id, phones: () => ['0300-1234567'], walkIn: 'Walk-in' };
const held = (
  id: string,
  label: string | null,
  over: Partial<HeldBill> = {},
  customer: string | null = null,
) =>
  ({
    id,
    label,
    heldAt: '2026-11-03T09:00:00.000Z',
    heldBy: 'u1',
    heldOn: 'C03',
    contentOn: 'C03',
    lineCount: 2,
    total: 450000,
    pickListAt: null,
    open: null,
    bill: { bill: { id }, customer: customer === null ? null : { id: 'k', code: 'C0042', name: customer } },
    ...over,
  }) as unknown as HeldBill;
const openOn = (on: string, by: string, here = false) => ({
  open: { by, on, at: '2026-11-03T09:10:00.000Z', here },
});

beforeEach(() => vi.useFakeTimers({ now: Date.parse('2026-11-03T10:00:00.000Z'), toFake: ['Date'] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const open = (
  over: Partial<Parameters<typeof RecallDialog>[0]> = {},
  bills = [held('h1', 'Blue Suzuki', {}, 'Khan Motors'), held('h2', null, { heldBy: 'u2', heldOn: 'C01' })],
) => {
  const list = vi.fn(() => Promise.resolve(bills));
  const onRecall = vi.fn(() => Promise.resolve<RecallAnswer>(null));
  const onDelete = vi.fn();
  const onPickList = vi.fn(() => Promise.resolve<string | null>(null));
  const onScan = vi.fn();
  const onClose = vi.fn();
  const ui = (more: Partial<Parameters<typeof RecallDialog>[0]> = {}) => (
    <I18nextProvider i18n={i18n}>
      <RecallDialog
        list={list}
        refresh={() => Promise.resolve()}
        tick={0}
        billOpen={false}
        current={null}
        names={names}
        locale="en-PK"
        timeZone="Asia/Karachi"
        money={(n) => `Rs ${(n / 100).toLocaleString('en')}`}
        onRecall={onRecall}
        onDelete={onDelete}
        onPickList={onPickList}
        onScan={onScan}
        onClose={onClose}
        {...over}
        {...more}
      />
    </I18nextProvider>
  );
  const { rerender } = render(ui());
  return { list, onRecall, onDelete, onPickList, onScan, onClose, again: (m = {}) => rerender(ui(m)) };
};
const rows = () => screen.findAllByRole('option');
const box = () => screen.getByRole<HTMLInputElement>('combobox', { name: en.recall.search });
const key = (k: string, extra = {}) => fireEvent.keyDown(box(), { key: k, ...extra });
const enter = () => fireEvent.submit(box().closest('form')!);
const type = (value: string) => fireEvent.change(box(), { target: { value } });

describe('RecallDialog', () => {
  it('names each bill by what it was called, else its customer, else Walk-in, with who held it and where', async () => {
    open();
    const [first, second] = await rows();
    expect(first!.textContent).toMatch(/^Blue Suzuki2:00.pm · Bilal · C03 · Khan Motors · 2 linesRs 4,500$/i);
    expect(second!.textContent).toMatch(/^Walk-in2:00.pm · Usman · C01 · 2 linesRs 4,500$/i);
  });

  it('gives the day of a bill that wasn’t held today, and tells which are open and printed', async () => {
    open({ current: 'h3' }, [
      held('h1', 'Old one', { heldAt: '2026-10-30T09:00:00.000Z', pickListAt: '2026-11-03T09:00:00.000Z' }),
      held('h2', 'Elsewhere', openOn('C02', 'u2')),
      held('h3', 'Mine', openOn('C03', 'u1', true)),
    ]);
    const [old, elsewhere, mine] = await rows();
    expect(old!.querySelector('[data-slot="time"]')!.textContent).toMatch(/30.*Oct.*2:00/i);
    expect(old!.querySelector('[data-slot="tag"]')!.textContent).toMatch(/2:00/);
    expect(elsewhere!.querySelector('[data-slot="open"]')!.textContent).toBe('Open on C02 · Usman');
    expect(mine!.querySelector('[data-slot="open"]')!.textContent).toBe(en.recall.onScreen);
  });

  it('filters while somebody types, and says when nothing matches', async () => {
    const { onRecall } = open();
    await rows();
    type('usman');
    expect((await rows()).map((r) => r.textContent.slice(0, 7))).toEqual(['Walk-in']);
    type('honda');
    expect(screen.queryAllByRole('option')).toEqual([]);
    expect(screen.getByText(en.recall.none)).toBeDefined();
    enter();
    expect(onRecall).not.toHaveBeenCalled();
  });

  it('a click or one Enter recalls; with a bill open it says that one is held first', async () => {
    const { onRecall } = open({ billOpen: true });
    await rows();
    expect(screen.getByText(en.recall.holdsFirst)).toBeDefined();
    expect(screen.getByRole('button', { name: new RegExp(en.recall.swapAction) })).toBeDefined();
    key('ArrowDown');
    enter();
    await waitFor(() => expect(onRecall).toHaveBeenCalledWith(expect.objectContaining({ id: 'h2' }), false));
    fireEvent.click((await rows())[0]!);
    await waitFor(() => expect(onRecall).toHaveBeenCalledWith(expect.objectContaining({ id: 'h1' }), false));
  });

  it('shows what is here at once, then the server’s latest; the selection stays on its bill', async () => {
    let arrived = () => {};
    const { list, onRecall, again } = open({ refresh: () => new Promise<void>((done) => (arrived = done)) });
    await rows();
    key('ArrowDown');
    list.mockResolvedValue([held('h9', 'New one'), held('h1', 'Blue Suzuki'), held('h2', null)]);
    arrived();
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3));
    enter();
    await waitFor(() => expect(onRecall).toHaveBeenCalledWith(expect.objectContaining({ id: 'h2' }), false));
    // And again on every nudge while it is open.
    list.mockResolvedValue([held('h1', 'Blue Suzuki')]);
    again({ tick: 1 });
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
  });

  it('one that somebody else has open on this counter asks in its row; Esc keeps it, Enter takes it over', async () => {
    const { onRecall, onClose } = open({}, [held('h1', 'Blue Suzuki', openOn('C03', 'u2', true))]);
    await rows();
    enter();
    const row = within((await rows())[0]!);
    expect(row.getByRole('alert').textContent).toContain('Usman');
    expect(onRecall).not.toHaveBeenCalled();
    key('Escape');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    enter();
    enter();
    await waitFor(() => expect(onRecall).toHaveBeenCalledWith(expect.objectContaining({ id: 'h1' }), false));
  });

  it('one held on a counter with no contact warns in its row, then goes on with the warning seen', async () => {
    const onRecall = vi
      .fn(() => Promise.resolve<RecallAnswer>(null))
      .mockResolvedValueOnce({ ask: 'holderOffline' });
    open({ onRecall }, [held('h1', 'Blue Suzuki', { heldOn: 'C01', contentOn: 'C02' })]);
    await rows();
    enter();
    expect((await screen.findByRole('alert')).textContent).toContain('C02');
    enter();
    await waitFor(() =>
      expect(onRecall).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'h1' }), true),
    );
  });

  it('recalling the bill on the screen just goes back to it', async () => {
    const { onRecall, onClose } = open({ current: 'h1' });
    await rows();
    enter();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRecall).not.toHaveBeenCalled();
  });

  it('Del asks an owner; in a typed word it only deletes a letter; a bill that is open stays', async () => {
    const { onDelete } = open({}, [held('h1', 'Blue Suzuki'), held('h2', 'Open one', openOn('C02', 'u2'))]);
    await rows();
    key('Delete');
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'h1' }));
    type('open');
    box().setSelectionRange(1, 1);
    key('Delete');
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    box().setSelectionRange(4, 4);
    key('Delete');
    expect(screen.getByRole('alert').textContent).toContain('C02');
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('the row’s buttons print its pick list or ask to delete it, and recall nothing', async () => {
    const { onPickList, onRecall, onDelete } = open();
    const second = within((await rows())[1]!);
    fireEvent.click(second.getByRole('button', { name: i18n.t('recall.printAgain', { name: 'Walk-in' }) }));
    await waitFor(() => expect(onPickList).toHaveBeenCalledWith(expect.objectContaining({ id: 'h2' })));
    fireEvent.click(second.getByRole('button', { name: i18n.t('recall.delete', { name: 'Walk-in' }) }));
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'h2' }));
    key('k', { altKey: true });
    await waitFor(() => expect(onPickList).toHaveBeenCalledTimes(2));
    expect(onRecall).not.toHaveBeenCalled();
  });

  it('a refusal takes the place of the help, and the list stays', async () => {
    open({ onRecall: () => Promise.resolve({ say: en.hold.error.return_open }) });
    await rows();
    enter();
    expect((await screen.findByRole('alert')).textContent).toBe(en.hold.error.return_open);
    expect(screen.queryByText(en.recall.help)).toBeNull();
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });

  it('a pick list scanned here goes to who opens it, whatever is in the list (W2-72)', async () => {
    const { onScan, onRecall } = open();
    await rows();
    type(' c03-p000128');
    enter();
    expect(onScan).toHaveBeenCalledWith('C03-P000128');
    expect(onRecall).not.toHaveBeenCalled();
  });

  it('opened by a scan it starts on that bill with its question; Enter answers it, Esc keeps it (W2-72)', async () => {
    const bills = [held('h1', 'Blue Suzuki'), held('h2', 'Asked for', { contentOn: 'C02' })];
    const { onRecall } = open({ start: { id: 'h2', ask: 'holderOffline' } }, bills);
    const [, second] = await rows();
    expect(within(second!).getByRole('alert').textContent).toContain('C02');
    enter();
    await waitFor(() => expect(onRecall).toHaveBeenCalledWith(expect.objectContaining({ id: 'h2' }), true));
    cleanup();
    open({ start: { id: 'h2', ask: 'holderOffline' } }, bills);
    await rows();
    key('Escape');
    expect(screen.queryByRole('alert')).toBeNull();
    expect((await rows())[1]!.getAttribute('aria-selected')).toBe('true');
  });

  it('a question never moves to another bill when its own is gone from the list (W2-72)', async () => {
    const { list, onRecall, again } = open({ start: { id: 'h2', ask: 'holderOffline' } }, [
      held('h1', 'Blue Suzuki'),
      held('h2', 'Asked for'),
    ]);
    await screen.findByRole('alert');
    list.mockResolvedValue([held('h1', 'Blue Suzuki')]);
    again({ tick: 1 });
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
    expect(screen.queryByRole('alert')).toBeNull();
    enter();
    await waitFor(() => expect(onRecall).toHaveBeenCalledWith(expect.objectContaining({ id: 'h1' }), false));
  });

  it('says so when nothing is held', async () => {
    open({}, []);
    expect(await screen.findByText(en.recall.empty)).toBeDefined();
  });
});

describe('HoldDialog', () => {
  const show = (over: Partial<Parameters<typeof HoldDialog>[0]> = {}) => {
    const onHold = vi.fn(() => Promise.resolve<string | null>('hold.error.label_too_long'));
    render(
      <I18nextProvider i18n={i18n}>
        <HoldDialog
          customer="Khan Motors"
          lineCount={3}
          total="Rs 9,000"
          onHold={onHold}
          onClose={() => undefined}
          {...over}
        />
      </I18nextProvider>,
    );
    return onHold;
  };
  const name = () => screen.getByLabelText<HTMLInputElement>(en.hold.label);

  it('shows whose bill it is and its total; a refusal says why in place of the help', async () => {
    show();
    const dialog = screen.getByRole('dialog', { name: en.hold.title });
    expect(dialog.textContent).toContain('Khan Motors3 linesRs 9,000');
    expect(screen.getByText(en.hold.kept)).toBeDefined();
    fireEvent.submit(name().closest('form')!);
    expect((await screen.findByRole('alert')).textContent).toBe(en.hold.error.label_too_long);
    expect(screen.queryByText(en.hold.kept)).toBeNull();
  });

  it('a recalled bill keeps its name unless another is typed', async () => {
    const onHold = show({ name: 'Blue Suzuki' });
    expect(name().value).toBe('Blue Suzuki');
    fireEvent.submit(name().closest('form')!);
    await waitFor(() => expect(onHold).toHaveBeenCalledWith('Blue Suzuki', false, true));
  });

  // The pick list with prices (W2-73, D-182).
  const box = (label: string) => screen.queryByRole<HTMLInputElement>('checkbox', { name: label });

  it('asks about prices only once a pick list prints, and starts with them', async () => {
    const onHold = show();
    expect(box(en.hold.showPrices)).toBeNull();
    fireEvent.click(box(en.hold.pickList)!);
    expect(box(en.hold.showPrices)!.checked).toBe(true);
    fireEvent.click(box(en.hold.pickList)!);
    expect(box(en.hold.showPrices)).toBeNull();
    fireEvent.click(box(en.hold.pickList)!);
    // Enter holds from here too, as from the name and the tick box before it.
    fireEvent.keyDown(box(en.hold.showPrices)!, { key: 'Enter' });
    await waitFor(() => expect(onHold).toHaveBeenCalledWith('', true, true));
  });

  it('prints without prices once Show prices is unticked', async () => {
    const onHold = show();
    fireEvent.click(box(en.hold.pickList)!);
    fireEvent.click(box(en.hold.showPrices)!);
    expect(box(en.hold.showPrices)!.checked).toBe(false);
    fireEvent.submit(name().closest('form')!);
    await waitFor(() => expect(onHold).toHaveBeenCalledWith('', true, false));
  });

  it('while a price waits for an approval, Show prices is off and says why; the bill can be held', async () => {
    const onHold = show({ pricesWait: true });
    expect(screen.queryByText(en.hold.pricesWait)).toBeNull();
    fireEvent.click(box(en.hold.pickList)!);
    expect(box(en.hold.showPrices)!.checked).toBe(false);
    expect(box(en.hold.showPrices)!.disabled).toBe(true);
    expect(screen.getByText(en.hold.pricesWait)).toBeDefined();
    fireEvent.submit(name().closest('form')!);
    // Printed again once the price is approved, it has them: nobody unticked it.
    await waitFor(() => expect(onHold).toHaveBeenCalledWith('', true, true));
  });
});

describe('PricesSinceDialog', () => {
  it('Enter and Esc keep the held prices; today’s need their button', () => {
    const [onKeep, onToday] = [vi.fn(), vi.fn()];
    render(
      <I18nextProvider i18n={i18n}>
        <PricesSinceDialog
          since={[{ lineId: 'l1', itemId: 'i1', was: 485000, now: 510000 }] as never}
          itemName={() => 'BRAKE PADS'}
          money={(n) => `Rs ${n / 100}`}
          onKeep={onKeep}
          onToday={onToday}
        />
      </I18nextProvider>,
    );
    expect(screen.getByRole('listitem').textContent).toBe('BRAKE PADSRs 4850Rs 5100');
    const keep = screen.getByRole('button', { name: new RegExp(en.prices.keep) });
    expect(document.activeElement).toBe(keep);
    fireEvent.click(keep);
    fireEvent.click(screen.getByRole('button', { name: en.prices.today }));
    expect([onKeep.mock.calls.length, onToday.mock.calls.length]).toEqual([1, 1]);
  });
});
