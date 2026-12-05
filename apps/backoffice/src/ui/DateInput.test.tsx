import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { i18n } from '../i18n';
import en from '../locales/en.json';
import { DateInput, parseDay, showDay } from './DateInput';
import { FormDialog } from './FormDialog';

// Our own date box (W2-29, D-141): it shows and takes DD/MM/YYYY, day first, whatever the browser's language (the
// browser's own date box showed mm/dd/yyyy on an English (US) Chrome). What it stores stays YYYY-MM-DD. A month opens
// from its button or Alt+↓, Monday first (owner, 2026-12-05), worked from the keyboard.

const d = en.app.date;

function Box({
  start = '2026-12-05',
  onChange,
  min,
  max,
}: {
  start?: string;
  onChange?: (v: string) => void;
  min?: string;
  max?: string;
}) {
  const [value, setValue] = useState(start);
  return (
    <DateInput
      label="Date"
      value={value}
      {...(min ? { min } : {})}
      {...(max ? { max } : {})}
      onChange={(v) => {
        setValue(v);
        onChange?.(v);
      }}
    />
  );
}

const show = (ui: ReactElement) => render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
const box = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Date' });
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a date typed day first', () => {
  it('reads and writes DD/MM/YYYY; stores YYYY-MM-DD', () => {
    expect(showDay('2026-12-05')).toBe('05/12/2026');
    expect(showDay('')).toBe('');
    for (const text of ['05/12/2026', '5/12/2026', '5-12-2026', '5.12.2026', '05122026', ' 5 / 12 / 2026 '])
      expect(parseDay(text)).toBe('2026-12-05');
    expect(parseDay('5.12.26', true)).toBe('2026-12-05');
    expect(parseDay('5.12.26')).toBeNull();
    for (const text of ['31/02/2026', '13/13/2026', '00/12/2026', 'yesterday', '12/2026', ''])
      expect(parseDay(text, true)).toBeNull();
  });
});

describe('the date box', () => {
  it('shows the stored date day first, with DD/MM/YYYY as its placeholder', () => {
    show(<Box />);
    expect(box().value).toBe('05/12/2026');
    expect(box().placeholder).toBe(d.placeholder);
  });

  it('keeps each whole date as it is typed; a part of one changes nothing', () => {
    const onChange = vi.fn();
    show(<Box onChange={onChange} />);
    type('7/12/20');
    expect(onChange).not.toHaveBeenCalled();
    type('7/12/2026');
    expect(onChange).toHaveBeenLastCalledWith('2026-12-07');
    type('08122026');
    expect(onChange).toHaveBeenLastCalledWith('2026-12-08');
    fireEvent.blur(box());
    expect(box().value).toBe('08/12/2026');
  });

  it('takes a two-digit year when you leave the box', () => {
    const onChange = vi.fn();
    show(<Box onChange={onChange} />);
    type('9.12.26');
    fireEvent.blur(box());
    expect(onChange).toHaveBeenLastCalledWith('2026-12-09');
    expect(box().value).toBe('09/12/2026');
  });

  it('refuses a date that does not exist, says so, and keeps the last good date', () => {
    const onChange = vi.fn();
    show(<Box onChange={onChange} />);
    for (const wrong of ['31/02/2026', '13/13/2026', 'abc']) {
      type(wrong);
      fireEvent.blur(box());
      expect(onChange).not.toHaveBeenCalled();
      expect(box().value).toBe('05/12/2026');
      expect(screen.getByRole('alert').textContent).toBe(d.wrong);
      expect(box().getAttribute('aria-invalid')).toBe('true');
    }
    type('06/12/2026');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('refuses a date outside its earliest and latest, written day first', () => {
    const onChange = vi.fn();
    show(<Box onChange={onChange} min="2026-12-01" max="2026-12-05" />);
    type('06/12/2026');
    fireEvent.blur(box());
    expect(screen.getByRole('alert').textContent).toBe('Not after 05/12/2026.');
    type('30/11/2026');
    fireEvent.blur(box());
    expect(screen.getByRole('alert').textContent).toBe('Not before 01/12/2026.');
    expect(onChange).not.toHaveBeenCalled();
    expect(box().value).toBe('05/12/2026');
  });

  it('emptied, it is empty: the screen says what that means', () => {
    const onChange = vi.fn();
    show(<Box onChange={onChange} />);
    type('');
    expect(onChange).toHaveBeenLastCalledWith('');
    fireEvent.blur(box());
    expect(box().value).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the month', () => {
  const month = () => screen.getByRole('dialog', { name: d.calendar });
  const day = (n: number) =>
    within(month()).getByRole('button', { name: new RegExp(`\\b${n} December 2026`) });

  it('opens with Alt+↓ on the chosen day, Monday first; the keys move, Enter picks and closes', () => {
    const onChange = vi.fn();
    show(<Box onChange={onChange} />);
    fireEvent.keyDown(box(), { key: 'ArrowDown', altKey: true });
    expect(within(month()).getByRole('heading').textContent).toBe('December 2026');
    const heads = within(month())
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(heads[0]).toBe('Mon');
    expect(heads[6]).toBe('Sun');
    expect(document.activeElement).toBe(day(5));
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(day(6));
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(day(13));
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' });
    // 13 December 2026 is a Sunday: its week starts on Monday the 7th.
    expect(document.activeElement).toBe(day(7));
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' });
    expect(document.activeElement).toBe(day(13));
    fireEvent.click(document.activeElement as Element);
    expect(onChange).toHaveBeenLastCalledWith('2026-12-13');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(box().value).toBe('13/12/2026');
    expect(document.activeElement).toBe(box());
  });

  it('PageUp and PageDown change the month; Esc closes and changes nothing', () => {
    const onChange = vi.fn();
    show(<Box onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: d.calendar }));
    fireEvent.keyDown(document.activeElement as Element, { key: 'PageDown' });
    expect(within(month()).getByRole('heading').textContent).toBe('January 2027');
    fireEvent.keyDown(document.activeElement as Element, { key: 'PageUp' });
    fireEvent.keyDown(document.activeElement as Element, { key: 'PageUp' });
    expect(within(month()).getByRole('heading').textContent).toBe('November 2026');
    fireEvent.click(within(month()).getByRole('button', { name: d.next }));
    expect(within(month()).getByRole('heading').textContent).toBe('December 2026');
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box());
  });

  it('marks today, and days outside the earliest and latest cannot be picked', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 2 December 2026 in Karachi.
    vi.setSystemTime(new Date('2026-12-02T07:00:00.000Z'));
    show(<Box min="2026-12-01" max="2026-12-05" />);
    fireEvent.click(screen.getByRole('button', { name: d.calendar }));
    expect(day(2).getAttribute('aria-current')).toBe('date');
    expect((day(6) as HTMLButtonElement).disabled).toBe(true);
    expect((day(1) as HTMLButtonElement).disabled).toBe(false);
    expect(day(5).getAttribute('aria-pressed')).toBe('true');
  });

  it('in a dialog, opens over the dialog, is clicked, and the dialog stays open', () => {
    const onChange = vi.fn();
    show(
      <FormDialog
        open
        onOpenChange={() => undefined}
        title="Reverse"
        actionLabel="Save"
        busy={false}
        onSubmit={() => undefined}
      >
        <Box onChange={onChange} />
      </FormDialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Reverse' });
    fireEvent.click(within(dialog).getByRole('button', { name: d.calendar }));
    expect(month().parentElement).toBe(dialog);
    expect(month().closest('[data-slot="dialog-body"]')).toBeNull();
    fireEvent.click(day(3));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-03');
    expect(screen.getByRole('dialog', { name: 'Reverse' })).toBe(dialog);
  });
});
