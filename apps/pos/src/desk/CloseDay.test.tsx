import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import { denominations, money } from '@erp/domain';

import { i18n } from '../i18n';
import type { ApproverResult } from '../unlock/approve';
import type { StaffUser } from '../unlock/unlock';
import { CloseDay, type CloseInput } from './CloseDay';

// The day's end (W2-66 part E, D-174, CSH-07): the count with no total to aim at, then, only for a short or over drawer,
// why and who confirms it, then what stays in the drawer. The rules are checkClose's.

const person = (id: string, fullName: string, shortCode: string | null = null): StaffUser => ({
  id,
  fullName,
  shortCode,
  pinVerifier: 'v',
  pinMustChange: false,
  status: 'active',
  deletedAt: null,
});
const TARIQ = person('tariq', 'Tariq Mehmood', 'TM');
const SANA = person('sana', 'Sana Iqbal');

function show({
  approvers = [TARIQ, SANA],
  expected = 5000,
  float = 5000,
  pin = '1234',
  held = null,
  answer = () => null,
}: {
  approvers?: StaffUser[];
  expected?: number;
  float?: number;
  pin?: string;
  held?: { count: number; total: number } | null;
  answer?: (input: CloseInput) => string | null;
} = {}) {
  const closes: CloseInput[] = [];
  const asked: string[] = [];
  let closed = 0;
  render(
    <I18nextProvider i18n={i18n}>
      <CloseDay
        denominations={denominations('PKR')}
        expected={money(expected * 100)}
        float={money(float * 100)}
        held={held && { count: held.count, total: money(held.total * 100) }}
        money={{ locale: 'en-PK', currency: 'PKR', minorUnits: 2 }}
        approvers={() => Promise.resolve(approvers)}
        onConfirm={(who, typed) => {
          asked.push(`${who.id} ${typed}`);
          const result: ApproverResult = typed === pin ? 'approved' : 'wrong';
          return Promise.resolve({ result, failures: typed === pin ? 0 : 1 });
        }}
        onCloseSession={(input) => {
          closes.push(input);
          return Promise.resolve(answer(input));
        }}
        onClose={() => closed++}
      />
    </I18nextProvider>,
  );
  return { closes, asked, closed: () => closed };
}

const plain = (el: Element | null | undefined) =>
  (el?.textContent ?? '').replaceAll(String.fromCharCode(160), ' ');
const dialog = () => screen.getByRole('dialog');
const count = (note: string) => screen.getByRole<HTMLInputElement>('textbox', { name: `${note} ×` });
const reason = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Why' });
const note = () => screen.getByRole<HTMLInputElement>('textbox', { name: /^Note/ });
const stays = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Stays in the drawer' });
const pinBox = () => screen.getByLabelText<HTMLInputElement>('PIN');
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const enter = (el: HTMLElement) => {
  if (fireEvent.keyDown(el, { key: 'Enter' }) && el.tagName === 'INPUT')
    fireEvent.submit(el.closest('form')!);
};
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next' }));
const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
/** Counts one Rs 1,000 note less than the drawer should hold. */
const countShort = () => {
  type(count('1,000'), '4');
  next();
  return within(dialog());
};

afterEach(() => cleanup());

describe('The count (W2-66 part E)', () => {
  it('Enter walks down the notes and coins, and the last one goes on', () => {
    show();
    expect(document.activeElement).toBe(count('5,000'));
    for (const n of ['5,000', '1,000', '500', '100', '50', '20', '10', '5', '2']) {
      expect(document.activeElement).toBe(count(n));
      enter(count(n));
    }
    expect(document.activeElement).toBe(count('1'));
    type(count('1'), '7');
    enter(count('1'));
    expect(plain(dialog())).toContain('Short Rs 4,993');
  });

  it('↑ and ↓ move between the boxes, and only digits go in', () => {
    show();
    fireEvent.keyDown(count('5,000'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(count('1,000'));
    fireEvent.keyDown(count('1,000'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(count('5,000'));
    type(count('5,000'), '1a2');
    expect(count('5,000').value).toBe('12');
  });

  it('says nowhere what the drawer should hold while it is counted', () => {
    show({ expected: 7777 });
    type(count('5,000'), '1');
    type(count('100'), '3');
    expect(plain(dialog())).toContain('CountedRs 5,300');
    expect(plain(dialog())).not.toMatch(/7,777|short|over|should/i);
  });

  it('an exact count asks no reason: on to what stays, which starts with the float', async () => {
    const f = show({ expected: 15000, float: 5000 });
    type(count('5,000'), '3');
    next();
    expect(screen.getByRole('dialog', { name: 'Close the session' })).toBeTruthy();
    expect(plain(dialog())).toContain('Counted Rs 15,000, exact');
    expect(document.activeElement).toBe(stays());
    expect(stays().value).toBe('5,000');
    expect(plain(dialog())).toContain('Goes to the safeRs 10,000');
    enter(stays());
    await waitFor(() =>
      expect(f.closes).toEqual([
        { counts: { '500000': 3 }, reason: null, note: null, acknowledgerId: null, leftInDrawer: 500000 },
      ]),
    );
    expect(f.asked).toEqual([]);
  });

  it('warns of held bills with a pick list that are not billed, and closes all the same (W2-71)', async () => {
    const f = show({ held: { count: 3, total: 31000 } });
    type(count('5,000'), '1');
    next();
    expect(plain(within(dialog()).getByRole('note'))).toBe(
      '3 held bills with a pick list are not billed, Rs 31,000.',
    );
    expect(document.activeElement).toBe(stays());
    enter(stays());
    await waitFor(() => expect(f.closes).toHaveLength(1));
  });

  it('says one held bill as one, and nothing when there is none', () => {
    show({ held: { count: 1, total: 4500 } });
    type(count('5,000'), '1');
    next();
    expect(plain(within(dialog()).getByRole('note'))).toBe(
      '1 held bill with a pick list is not billed, Rs 4,500.',
    );
    cleanup();
    show();
    type(count('5,000'), '1');
    next();
    expect(within(dialog()).queryByRole('note')).toBeNull();
  });

  it('Esc leaves the count without closing anything', () => {
    const f = show();
    escape();
    expect(f.closed()).toBe(1);
    expect(f.closes).toEqual([]);
  });
});

describe('A short or over drawer (W2-66 part E)', () => {
  it('says by how much, asks why and who confirms it with their PIN, then closes', async () => {
    const f = show();
    const d = countShort();
    expect(screen.getByRole('dialog', { name: /^Short Rs\s1,000$/ })).toBeTruthy();
    expect(plain(dialog())).toContain('Counted Rs 4,000, should be Rs 5,000');
    expect(document.activeElement).toBe(reason());
    const tariq = await d.findByRole('button', { name: /Tariq Mehmood/ });
    fireEvent.keyDown(reason(), { key: 'ArrowDown' });
    type(reason(), 'change_error');
    enter(reason());
    expect(document.activeElement).toBe(tariq);
    fireEvent.click(tariq);
    type(pinBox(), '1234');
    enter(pinBox());
    await screen.findByRole('dialog', { name: 'Close the session' });
    expect(plain(dialog())).toContain('Counted Rs 4,000, short Rs 1,000 · confirmed by Tariq Mehmood');
    // Less was counted than the float: all of it stays unless somebody says otherwise.
    expect(stays().value).toBe('4,000');
    enter(stays());
    await waitFor(() =>
      expect(f.closes).toEqual([
        {
          counts: { '100000': 4 },
          reason: 'change_error',
          note: null,
          acknowledgerId: 'tariq',
          leftInDrawer: 400000,
        },
      ]),
    );
    expect(f.asked).toEqual(['tariq 1234']);
  });

  it('over says so too', () => {
    show();
    type(count('5,000'), '1');
    type(count('50'), '1');
    next();
    expect(screen.getByRole('dialog', { name: /^Over Rs\s50$/ })).toBeTruthy();
  });

  it('nothing goes on without a reason; Other needs a note', async () => {
    const f = show();
    const d = countShort();
    fireEvent.click(await d.findByRole('button', { name: 'Later' }));
    next();
    expect(d.getByText('Choose the reason.')).toBeTruthy();
    expect(document.activeElement).toBe(reason());
    type(reason(), 'other');
    next();
    expect(d.getByText('Say what happened in the note.')).toBeTruthy();
    expect(document.activeElement).toBe(note());
    type(note(), 'a torn note went to the bank');
    next();
    await screen.findByRole('dialog', { name: 'Close the session' });
    expect(plain(dialog())).toContain('short Rs 1,000 · to be confirmed in the back office');
    enter(stays());
    await waitFor(() =>
      expect(f.closes[0]).toMatchObject({
        reason: 'other',
        note: 'a torn note went to the bank',
        acknowledgerId: null,
      }),
    );
  });

  it('Later needs no PIN, and picking somebody after it takes it back', async () => {
    show();
    const d = countShort();
    const later = await d.findByRole('button', { name: 'Later' });
    expect(later.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(later);
    expect(later.getAttribute('aria-pressed')).toBe('true');
    expect(pinBox().disabled).toBe(true);
    // Enter now goes on.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(d.getByRole('button', { name: /Sana Iqbal/ }));
    expect(later.getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(pinBox());
  });

  it('Enter before the names are read never lands on Later', () => {
    show();
    countShort();
    type(reason(), 'unknown');
    enter(reason());
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('dialog', { name: 'Close the session' })).toBeNull();
  });

  it('with nobody here who may confirm it, Later is chosen already (W2-22)', async () => {
    show({ approvers: [] });
    const d = countShort();
    expect(await d.findByText('Nobody here can confirm it.')).toBeTruthy();
    expect(d.getByRole('button', { name: 'Later' }).getAttribute('aria-pressed')).toBe('true');
    type(reason(), 'unknown');
    next();
    await screen.findByRole('dialog', { name: 'Close the session' });
  });

  it('a wrong PIN says how many tries are left and stays', async () => {
    const f = show();
    const d = countShort();
    type(reason(), 'unknown');
    fireEvent.click(await d.findByRole('button', { name: /Tariq/ }));
    type(pinBox(), '9999');
    enter(pinBox());
    expect(await d.findByText(/Wrong PIN\. \d tries left before Tariq Mehmood is locked/)).toBeTruthy();
    expect(pinBox().value).toBe('');
    expect(f.closes).toEqual([]);
    expect(screen.queryByRole('dialog', { name: 'Close the session' })).toBeNull();
  });

  it('Count again goes back with every number; the new count is confirmed anew', async () => {
    const f = show();
    const d = countShort();
    type(reason(), 'unknown');
    fireEvent.click(await d.findByRole('button', { name: /Tariq/ }));
    type(pinBox(), '1234');
    enter(pinBox());
    await screen.findByRole('dialog', { name: 'Close the session' });
    fireEvent.click(screen.getByRole('button', { name: 'Count again' }));
    expect(screen.getByRole('dialog', { name: 'Count the drawer' })).toBeTruthy();
    expect(count('1,000').value).toBe('4');
    expect(f.closed()).toBe(0);
    type(count('1,000'), '3');
    next();
    expect(screen.getByRole('dialog', { name: /^Short Rs\s2,000$/ })).toBeTruthy();
    // The reason stays; who confirmed Rs 1,000 hasn't confirmed Rs 2,000.
    expect(reason().value).toBe('unknown');
    expect(pinBox().disabled).toBe(true);
    escape();
    expect(count('1,000').value).toBe('3');
    type(count('1,000'), '5');
    next();
    expect(plain(screen.getByRole('dialog', { name: 'Close the session' }))).toContain(
      'Counted Rs 5,000, exact',
    );
    enter(stays());
    await waitFor(() => expect(f.closes[0]).toMatchObject({ reason: null, acknowledgerId: null }));
  });
});

describe('What stays in the drawer (W2-66 part E)', () => {
  const exact = (o: Parameters<typeof show>[0] = {}) => {
    const f = show({ expected: 15000, ...o });
    type(count('5,000'), '3');
    next();
    return f;
  };

  it('the rest goes to the safe, and follows what is typed', async () => {
    const f = exact();
    type(stays(), '2000');
    expect(plain(dialog())).toContain('Goes to the safeRs 13,000');
    enter(stays());
    await waitFor(() => expect(f.closes[0]?.leftInDrawer).toBe(200000));
  });

  it('never more than was counted', () => {
    const f = exact();
    type(stays(), '16000');
    enter(stays());
    expect(within(dialog()).getByText('What stays is whole rupees, from 0 to the count.')).toBeTruthy();
    expect(f.closes).toEqual([]);
    type(stays(), '');
    enter(stays());
    expect(f.closes).toEqual([]);
  });

  it('a refusal is said here, and nothing is lost', async () => {
    exact({ answer: () => 'close.not_permitted' });
    enter(stays());
    expect(await within(dialog()).findByText('Your role can’t close a session.')).toBeTruthy();
    expect(stays().value).toBe('5,000');
  });
});
