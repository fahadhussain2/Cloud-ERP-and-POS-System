import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Download, Plus, Save } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { i18n } from '../i18n';
import en from '../locales/en.json';
import {
  ActionBar,
  Button,
  buttonClass,
  Checkbox,
  ConfirmDialog,
  FIELD_BOX,
  FormDialog,
  IconButton,
  ListToolbar,
  ListLoad,
  LoadError,
  LoadingNote,
  pageList,
  Pagination,
  Skeleton,
  TableSkeleton,
  notify,
  ScreenGuard,
  SearchBox,
  Select,
  Table,
  TableBody,
  TableActions,
  TableBox,
  TableCell,
  TableCount,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  TextInput,
  Toaster,
  useOneAtATime,
} from './index';

// The back office's own controls (W2-12 plan, "Back-office kit"): composed from packages/ui, never editing it, so the
// POS keeps its look. These tests pin what the screens rely on: names for screen readers, the keyboard, where
// problems show (answer 6), the dialog's parts and its focus (D-053).

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const show = (ui: ReactElement) => render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);

describe('Button', () => {
  it('puts its icon before the word, hidden from screen readers, so its name is the word', () => {
    show(<Button icon={Plus}>Add customer</Button>);
    const button = screen.getByRole('button', { name: 'Add customer' });
    const icon = button.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(button.firstElementChild).toBe(icon);
  });

  it('has no fill when quiet (ghost, link), only the primary is orange', () => {
    show(
      <>
        <Button>Save</Button>
        <Button variant="ghost">Add a brand</Button>
        <Button variant="link">More</Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Save' }).className).toContain('bg-primary');
    for (const name of ['Add a brand', 'More'])
      expect(screen.getByRole('button', { name }).className).not.toContain('bg-primary');
  });

  it('gives a link that looks like a button the same layout: its icon beside the word', () => {
    const cls = buttonClass('outline');
    for (const c of ['inline-flex', 'items-center', 'whitespace-nowrap', 'h-9']) expect(cls).toContain(c);
  });

  it('is 36px tall, or 32px when small', () => {
    show(
      <>
        <Button>Save</Button>
        <Button size="sm">Show</Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Save' }).className).toContain('h-9');
    expect(screen.getByRole('button', { name: 'Show' }).className).toContain('h-8');
  });
});

describe('IconButton', () => {
  it('is named by its label and shows it as a tooltip on focus', async () => {
    show(<IconButton icon={Save} label="Edit Khan Motors" />);
    const button = screen.getByRole('button', { name: 'Edit Khan Motors' });
    expect(button.textContent).toBe('');
    act(() => {
      button.focus();
    });
    expect(await screen.findByRole('tooltip')).toHaveProperty('textContent', 'Edit Khan Motors');
    // It never takes a click meant for what is under it (a row's icon above).
    expect(document.querySelector('[data-slot="tooltip-content"]')?.className).toContain(
      'pointer-events-none',
    );
  });
});

describe('TextInput', () => {
  it('wires the label above, the hint, and the error that replaces it', () => {
    const { rerender } = show(<TextInput label="Name" hint="As on the bill" />);
    const input = screen.getByLabelText('Name');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(screen.getByText('As on the bill')).toBeTruthy();
    expect(input.getAttribute('aria-describedby')).toBe(screen.getByText('As on the bill').id);

    rerender(
      <I18nextProvider i18n={i18n}>
        <TextInput label="Name" hint="As on the bill" error="Enter a name" />
      </I18nextProvider>,
    );
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByText('As on the bill')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBe(screen.getByText('Enter a name').id);
  });

  it('is 36px tall with a sentence-case label', () => {
    show(<TextInput label="Phone" />);
    expect(screen.getByLabelText('Phone').className).toContain('h-9');
    expect(screen.getByText('Phone').className).not.toContain('uppercase');
  });
});

describe('Select', () => {
  const OPTIONS = [
    { value: 'active', label: 'Active' },
    { value: 'inactive', label: 'Inactive' },
    { value: 'all', label: 'All' },
  ];
  function Picker({ onChange }: { onChange: (v: string) => void }) {
    const [value, setValue] = useState('active');
    return (
      <Select
        label="Show"
        value={value}
        options={OPTIONS}
        onValueChange={(v) => {
          setValue(v);
          onChange(v);
        }}
      />
    );
  }

  it('is a combobox named by its label, showing the chosen option', () => {
    show(<Picker onChange={() => undefined} />);
    const box = screen.getByRole('combobox', { name: 'Show' });
    expect(box.textContent).toContain('Active');
  });

  it('opens with ↓, moves with ↓, picks with Enter and reports the value', async () => {
    const onChange = vi.fn();
    show(<Picker onChange={onChange} />);
    const box = screen.getByRole('combobox', { name: 'Show' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    const list = await screen.findByRole('listbox');
    const active = within(list).getByRole('option', { name: 'Active' });
    expect(active.getAttribute('aria-selected')).toBe('true');
    // Radix moves the highlight on the next tick.
    await waitFor(() => expect(document.activeElement).toBe(active));
    fireEvent.keyDown(active, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Inactive'));
    fireEvent.keyDown(document.activeElement as Element, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('inactive');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(box.textContent).toContain('Inactive');
  });

  it('closes on Esc without changing the value', async () => {
    const onChange = vi.fn();
    show(<Picker onChange={onChange} />);
    const box = screen.getByRole('combobox', { name: 'Show' });
    fireEvent.keyDown(box, { key: 'Enter' });
    const list = await screen.findByRole('listbox');
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});

// Bug (owner's review of New goods receipt, 2026-11-28; W2-16 point 3): the item list always opened under its field and
// ran past the bottom of the window when the field was near it.
describe('SearchBox near the bottom of the window', () => {
  const HITS = ['AFLT001', 'AFLT002', 'AFLT003'];
  /** The box with its field's edges at `top`–`top + 36` in a 768px window; the list it draws over the page. */
  const listAt = (top: number) => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(768);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      top,
      bottom: top + 36,
      left: 20,
      right: 320,
      width: 300,
      height: 36,
      x: 20,
      y: top,
      toJSON: () => ({}),
    });
    show(
      <SearchBox
        label="Item of line 4"
        listLabel="Items found"
        text="a"
        onText={() => undefined}
        hits={HITS}
        hitKey={(h) => h}
        onPick={() => undefined}
        onEscape={() => undefined}
      >
        {(h) => h}
      </SearchBox>,
    );
    return screen.getByRole('listbox');
  };
  afterEach(() => vi.restoreAllMocks());

  it('opens above its field when there is no room under it', () => {
    // The field ends 100px above the window's bottom.
    const list = listAt(632);
    expect(list.style.top).toBe('');
    expect(list.style.bottom).toBe(`${768 - 632 + 4}px`);
  });

  it('stays under its field when there is some room, no taller than that room', () => {
    // The field ends 180px above the window's bottom.
    const list = listAt(552);
    expect(list.style.top).toBe(`${552 + 36 + 4}px`);
    expect(parseFloat(list.style.maxHeight)).toBeLessThanOrEqual(180 - 4);
  });

  it('opens under its field, at its full height, when there is room', () => {
    const list = listAt(200);
    expect(list.style.top).toBe(`${200 + 36 + 4}px`);
    expect(list.style.maxHeight).toBe('256px');
  });
});

// Bug (owner, 2026-12-05, W2-29): a list drawn inside its box's container was cut off by a dialog's scrolling middle, a
// table or a panel that hides what overflows. Every list is drawn outside it now, by itself: over the dialog in a
// dialog (still clickable), over the page elsewhere.
describe('a SearchBox list is never cut off by its container (W2-29)', () => {
  function Picker({ onPick }: { onPick: (hit: string) => void }) {
    const [text, setText] = useState('');
    return (
      <SearchBox
        label="Account"
        listLabel="Accounts found"
        text={text}
        onText={setText}
        hits={text ? ['6210 Utilities', '6300 Rent'] : []}
        hitKey={(h) => h}
        onPick={onPick}
        onEscape={() => setText('')}
      >
        {(h) => h}
      </SearchBox>
    );
  }

  it('in a dialog, hangs from the dialog, outside its scrolling middle; a click picks and the dialog stays open', () => {
    const onPick = vi.fn();
    show(
      <FormDialog
        open
        onOpenChange={() => undefined}
        title="New category"
        actionLabel="Save"
        busy={false}
        onSubmit={() => undefined}
      >
        <TextInput label="Code" />
        <Picker onPick={onPick} />
      </FormDialog>,
    );
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Account' }), { target: { value: '6' } });
    const list = screen.getByRole('listbox', { name: 'Accounts found' });
    expect(list.parentElement).toBe(dialog);
    expect(list.closest('[data-slot="dialog-body"]')).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: '6300 Rent' }));
    expect(onPick).toHaveBeenCalledWith('6300 Rent');
    expect(screen.getByRole('dialog')).toBe(dialog);
  });

  it('in a table or a panel that hides what overflows, is drawn over the page; a click picks', () => {
    const onPick = vi.fn();
    show(
      <div className="overflow-hidden">
        <div data-slot="table-container" className="overflow-x-auto">
          <Picker onPick={onPick} />
        </div>
      </div>,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Account' }), { target: { value: '6' } });
    const list = screen.getByRole('listbox', { name: 'Accounts found' });
    expect(list.parentElement).toBe(document.body);
    expect(list.style.position).toBe('fixed');
    fireEvent.click(screen.getByRole('option', { name: '6210 Utilities' }));
    expect(onPick).toHaveBeenCalledWith('6210 Utilities');
  });
});

describe('Checkbox', () => {
  it('is named by its label and toggles', () => {
    const onChange = vi.fn();
    show(<Checkbox label="Credit allowed" checked={false} onCheckedChange={onChange} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Credit allowed' }));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('FormDialog', () => {
  function Form({
    onSubmit,
    errors = {},
  }: {
    onSubmit: () => void;
    errors?: Record<string, string | undefined>;
  }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Add customer</Button>
        <FormDialog
          open={open}
          onOpenChange={setOpen}
          title="Add customer"
          actionLabel="Save"
          actionIcon={Save}
          busy={false}
          onSubmit={onSubmit}
          errors={errors}
        >
          <TextInput label="Code" />
          <TextInput label="Name" error={errors['name']} />
          <TextInput label="Credit limit" error={errors['limit']} />
        </FormDialog>
      </>
    );
  }

  it('has a header, a body that scrolls, and a footer with Cancel then the main button, each with its icon', () => {
    show(<Form onSubmit={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add customer' }));
    const dialog = screen.getByRole('dialog', { name: 'Add customer' });
    const body = dialog.querySelector('[data-slot="dialog-body"]');
    expect(body?.className).toContain('overflow-y-auto');
    expect(body?.contains(screen.getByLabelText('Name'))).toBe(true);
    const footer = dialog.querySelector('[data-slot="dialog-footer"]');
    const buttons = within(footer as HTMLElement).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual([en.app.cancel, 'Save']);
    for (const b of buttons) expect(b.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    // No visible key hints in the back office (answer 1); the shortcuts stay for screen readers.
    expect(buttons[0]?.getAttribute('aria-keyshortcuts')).toBe('Escape');
    expect(buttons[1]?.getAttribute('aria-keyshortcuts')).toBe('Enter');
    expect(dialog.textContent).not.toContain('Esc');
  });

  it('submits on Enter, closes on Esc and gives focus back to the opener', async () => {
    const onSubmit = vi.fn();
    show(<Form onSubmit={onSubmit} />);
    const opener = screen.getByRole('button', { name: 'Add customer' });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.submit(screen.getByLabelText('Name').closest('form') as HTMLFormElement);
    expect(onSubmit).toHaveBeenCalledOnce();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    // Radix gives focus back on the next tick.
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('with problems, marks every wrong field and puts focus on the first', () => {
    const { rerender } = show(<Form onSubmit={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add customer' }));
    fireEvent.submit(screen.getByLabelText('Name').closest('form') as HTMLFormElement);
    rerender(
      <I18nextProvider i18n={i18n}>
        <Form onSubmit={() => undefined} errors={{ name: 'Enter a name', limit: 'Enter a credit limit' }} />
      </I18nextProvider>,
    );
    expect(screen.getByLabelText('Name').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('Credit limit').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
  });
});

describe('ConfirmDialog', () => {
  it('asks, with Cancel and a red main button', () => {
    const onConfirm = vi.fn();
    show(
      <ConfirmDialog
        open
        onOpenChange={() => undefined}
        title="Delete Khan Motors?"
        actionLabel="Delete"
        tone="danger"
        busy={false}
        onConfirm={onConfirm}
      >
        It has no bills and no balance.
      </ConfirmDialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Delete Khan Motors?' });
    expect(dialog.textContent).toContain('It has no bills and no balance.');
    const del = within(dialog).getByRole('button', { name: 'Delete' });
    expect(del.className).toContain('bg-bad');
    fireEvent.click(del);
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});

describe('ListToolbar', () => {
  // W2-46: a row of its own above the table's box, as on Bills (the owner, on staging); "Updating…" at its end.
  it('holds the search, the filters and what goes at its end, outside any box', () => {
    const onSearch = vi.fn();
    show(
      <ListToolbar search={{ label: 'Search customers', value: '', onChange: onSearch }} end="Updating…">
        <span>filters</span>
      </ListToolbar>,
    );
    const search = screen.getByRole('searchbox', { name: 'Search customers' });
    fireEvent.change(search, { target: { value: 'khan' } });
    expect(onSearch).toHaveBeenCalledWith('khan');
    expect(screen.getByText('filters')).toBeTruthy();
    expect(screen.getByText('Updating…').className).toContain('ms-auto');
    const row = search.closest('[data-slot="list-toolbar"]')!;
    expect(row.getAttribute('data-slot')).not.toBe('box-top');
    expect(row.className).not.toMatch(/\bborder/);
  });
});

describe('notify', () => {
  it('shows a result as a status that fades, and a problem as an alert that stays until closed', () => {
    vi.useFakeTimers();
    show(<Toaster />);
    act(() => {
      notify.done('Khan Motors saved.');
    });
    expect(screen.getByRole('status').textContent).toContain('Khan Motors saved.');
    act(() => {
      notify.problem('No connection. Your entries are kept.');
    });
    expect(screen.getByRole('alert').textContent).toContain('No connection.');

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.queryByRole('status')).toBeNull();
    const alert = screen.getByRole('alert');
    fireEvent.click(within(alert).getByRole('button', { name: en.app.close }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a problem asked to fade goes by itself after a few seconds', () => {
    // Correct a bill (owner, 18 Dec): its red toasts go by themselves; the rest stay until closed (answer 6, D-127).
    vi.useFakeTimers();
    show(<Toaster />);
    act(() => {
      notify.problem('Nothing has changed yet.', { fades: true });
    });
    expect(screen.getByRole('alert').textContent).toContain('Nothing has changed yet.');
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(screen.getByRole('alert')).toBeDefined();
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

// W2-16 (the goods receipt layout, owner 2026-11-28): a bar kept at the bottom of the window, a red bin on a line, a
// note under a dropdown's options, and the faint fill dark-mode fields keep.
describe('ActionBar', () => {
  it('is a named region kept at the bottom of the window', () => {
    show(
      <ActionBar label="Save or post">
        <Button>Post</Button>
      </ActionBar>,
    );
    const bar = screen.getByRole('region', { name: 'Save or post' });
    expect(bar.className).toContain('sticky');
    expect(bar.className).toContain('bottom-0');
    expect(within(bar).getByRole('button', { name: 'Post' })).toBeDefined();
  });
});

describe('IconButton, red', () => {
  it('is red at rest with tone="bad", grey with tone="danger"', () => {
    show(
      <>
        <IconButton icon={Save} tone="bad" label="Remove line 1" />
        <IconButton icon={Save} tone="danger" label="Delete Khan Motors" />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Remove line 1' }).className).toContain('text-bad');
    expect(screen.getByRole('button', { name: 'Delete Khan Motors' }).className).not.toMatch(
      /(^|\s)text-bad(\s|$)/,
    );
  });
});

describe('Select with a note', () => {
  it('shows the note under the options, not as an option', async () => {
    show(
      <Select
        label="Paid"
        value="account"
        onValueChange={() => undefined}
        options={[{ value: 'account', label: "On the supplier's account" }]}
        note="Paid in cash? Pay it at the desk."
      />,
    );
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Paid' }), { key: 'ArrowDown' });
    const list = await screen.findByRole('listbox');
    expect(within(list).getByText('Paid in cash? Pay it at the desk.')).toBeDefined();
    expect(within(list).getAllByRole('option')).toHaveLength(1);
  });
});

describe('fields in dark mode', () => {
  it('keep a faint fill of their own, on boxes and on the controls drawn as a field', () => {
    expect(FIELD_BOX).toContain('dark:bg-input/30');
  });
});

// W2-17 (owner's staging test, 2026-11-28): one save at a time, and an error screen in place of a blank page.
describe('one action at a time', () => {
  function Saver({ action }: { action: () => Promise<boolean> }) {
    const act = useOneAtATime<'save' | 'post'>();
    return (
      <>
        <Button
          icon={Save}
          busy={act.busy === 'save'}
          disabled={act.busy !== null}
          onClick={() => void act.run('save', action)()}
        >
          Save draft
        </Button>
        <Button disabled={act.busy !== null}>Post</Button>
      </>
    );
  }

  it('a busy button is disabled and shows a spinner in place of its icon; its name stays', () => {
    show(
      <Button icon={Save} busy>
        Save draft
      </Button>,
    );
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Save draft' });
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.querySelector('svg')?.getAttribute('class')).toContain('animate-spin');
  });

  it('runs once for two quick clicks, and keeps the buttons busy after a save that replaces the form', async () => {
    const action = vi.fn(() => Promise.resolve(true));
    show(<Saver action={action} />);
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save draft' });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(save.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Post' }).disabled).toBe(true);
  });

  it('gives the buttons back when the action is refused', async () => {
    const action = vi.fn(() => Promise.resolve(false));
    show(<Saver action={action} />);
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save draft' });
    fireEvent.click(save);
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
  });
});

describe('ScreenGuard', () => {
  function Boom(): never {
    throw new Error('a screen that fails');
  }

  it('shows the error screen with Reload where a failed screen was, and tries again at another address', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rerender } = show(
      <ScreenGuard at="receipt">
        <Boom />
      </ScreenGuard>,
    );
    expect(screen.getByRole('heading', { name: en.app.failed.title })).toBeDefined();
    expect(screen.getByRole('button', { name: en.app.failed.reload })).toBeDefined();
    rerender(
      <I18nextProvider i18n={i18n}>
        <ScreenGuard at="receipts">
          <p>The list</p>
        </ScreenGuard>
      </I18nextProvider>,
    );
    expect(screen.getByText('The list')).toBeDefined();
    quiet.mockRestore();
  });
});

// The loading pieces (W2-44, D-153): grey shapes hidden from screen readers, one polite "Loading…" for them instead, and
// a failed load as an alert whose Try again asks again.
describe('loading pieces', () => {
  it('a grey shape is hidden from screen readers; the note says Loading… to them alone', () => {
    show(
      <>
        <Skeleton className="w-24" />
        <TableSkeleton />
        <LoadingNote />
      </>,
    );
    for (const grey of document.querySelectorAll('[data-skeleton]'))
      expect(grey.closest('[aria-hidden="true"]')).not.toBeNull();
    const note = screen.getByRole('status');
    expect(note.textContent).toBe(en.app.loading);
    expect(note.className).toMatch(/sr-only/);
  });

  it('a failed load is an alert naming what failed, with Try again', () => {
    const retry = vi.fn();
    show(<LoadError what="Bills" onRetry={retry} />);
    const alert = screen.getByRole('alert');
    expect(within(alert).getByRole('heading', { name: 'Bills could not be loaded.' })).toBeDefined();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

// W2-45 (D-156): the back office's tables. The heading row has a light fill (screen only) and semibold names over a
// stronger line; the box has no gap inside, so the heading and the row lines run to its border, and the first and last
// columns keep their text 14 px in. CSV and Print are outline icon buttons; Download CSV is a link.
describe('tables', () => {
  function Bills() {
    return (
      <TableBox title="Bills">
        <Table aria-label="Bills">
          <TableHeader>
            <TableRow>
              <TableHead>Bill number</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead className="text-end">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>C03-S000436</TableCell>
              <TableCell>Khan Motors</TableCell>
              <TableCell className="text-end">Rs 11,190</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </TableBox>
    );
  }

  it('fills the heading row, its names semibold over a stronger line', () => {
    show(<Bills />);
    const heads = screen.getAllByRole('columnheader');
    for (const h of heads) {
      expect(h.className).toContain('bg-head-tint');
      expect(h.className).toContain('font-semibold');
      expect(h.className).not.toMatch(/(^|\s)font-medium(\s|$)/);
    }
    // A heading keeps its own classes (a money column on the end side).
    expect(heads[2]!.className).toContain('text-end');
    expect(screen.getByRole('table', { name: 'Bills' }).querySelector('thead')?.className).toContain(
      'border-head-line',
    );
  });

  it('keeps the first and last columns 14 px in, and rounds the heading with the box', () => {
    show(<Bills />);
    for (const cell of [...screen.getAllByRole('columnheader'), ...screen.getAllByRole('cell')]) {
      expect(cell.className).toContain('first:ps-3.5');
      expect(cell.className).toContain('last:pe-3.5');
    }
    expect(screen.getAllByRole('columnheader')[0]!.className).toContain('clip-path');
  });

  // Part B: a table under a title or a search bar keeps square heading corners; the corners come from CSS that looks
  // for what sits above the table (a box top), measured in e2e/table-view.spec.ts.
  it('marks what sits above the table: a title, a help line', () => {
    show(
      <>
        <TableBox aria-label="titled" title="Lines" help="What came in.">
          <p>table</p>
        </TableBox>
        <TableBox aria-label="bare">
          <p>table</p>
        </TableBox>
      </>,
    );
    const top = (name: string) => screen.getByRole('region', { name }).querySelector('[data-slot="box-top"]');
    expect(top('titled')?.textContent).toBe('LinesWhat came in.');
    expect(top('bare')).toBeNull();
  });

  it('draws the box with no gap inside, its title above the table', () => {
    show(<Bills />);
    const box = screen.getByRole('table', { name: 'Bills' }).closest('[data-slot="table-box"]');
    expect(box).not.toBeNull();
    expect(box!.className).toMatch(/\bborder\b/);
    expect(box!.className).not.toMatch(/(^|\s)(p|px|py|pb|pt)-/);
    expect(within(box as HTMLElement).getByText('Bills')).toBeDefined();
  });
});

describe('tables, W2-46', () => {
  // The owner, on staging: the box's border vanished at the corners. A row's own background isn't cut by its rounded
  // cells (checked in the browser), so no row paints one: only cells, and the corner cells round with the box.
  it('paints no background on a row, not even under the pointer: its cells take it', () => {
    show(
      <Table aria-label="Bills">
        <TableHeader>
          <TableRow>
            <TableHead>Bill</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>C03-S000436</TableCell>
          </TableRow>
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>Total</TableCell>
          </TableRow>
        </TableFooter>
      </Table>,
    );
    for (const row of screen.getAllByRole('row')) {
      expect(row.className).toContain('hover:bg-transparent');
      expect(row.className).toContain('[tbody>&:hover>td]:bg-muted/50');
    }
    const table = screen.getByRole('table', { name: 'Bills' });
    expect(table.querySelector('tfoot')!.className).toContain('bg-transparent');
    // The last row's end cells round with the box's bottom corners, whichever side the line starts.
    expect(table.className).toContain('[&>:last-child>tr:last-child>td:first-child]:rounded-es-[9px]');
    expect(table.className).toContain('[&>:last-child>tr:last-child>td:last-child]:rounded-ee-[9px]');
  });

  it('a row of icons keeps a row as tall as a line of text', () => {
    show(
      <Table aria-label="Customers">
        <TableBody>
          <TableRow>
            <TableActions>
              <IconButton icon={Save} label="Edit" />
            </TableActions>
          </TableRow>
        </TableBody>
      </Table>,
    );
    const cell = screen.getByRole('cell');
    expect(cell.className).toContain('py-0.5');
    expect(cell.className).toContain('w-0');
    expect(cell.className).toContain('text-end');
  });

  it("counts the list at the bottom, as Bills' totals row: a small label, then the number", () => {
    show(
      <Table aria-label="Customers">
        <TableBody>
          <TableRow>
            <TableCell>Khan Motors</TableCell>
            <TableCell>Rs 0</TableCell>
          </TableRow>
        </TableBody>
        <TableCount columns={2} label="Customers" count="127" />
      </Table>,
    );
    const foot = screen.getByRole('table', { name: 'Customers' }).querySelector('tfoot')!;
    const cell = within(foot).getByRole('cell');
    expect(cell.getAttribute('colspan')).toBe('2');
    expect(cell.textContent).toBe('Customers127');
    expect(within(cell).getByText('Customers').className).toContain('text-muted-foreground');
    expect(within(cell).getByText('127').className).toContain('tabular-nums');
  });
});

describe('page numbers (W2-46)', () => {
  it('lists the first and last pages, the ones either side of this one, and a gap for the rest', () => {
    expect(pageList(1, 1)).toEqual([1]);
    expect(pageList(1, 3)).toEqual([1, 2, 3]);
    expect(pageList(1, 392)).toEqual([1, 2, 'gap', 392]);
    expect(pageList(2, 392)).toEqual([1, 2, 3, 'gap', 392]);
    expect(pageList(5, 392)).toEqual([1, 'gap', 4, 5, 6, 'gap', 392]);
    expect(pageList(392, 392)).toEqual([1, 'gap', 391, 392]);
    // A gap of one page shows that page instead.
    expect(pageList(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('marks this page, opens another, and turns Previous and Next off at the ends', () => {
    const onPage = vi.fn();
    const { rerender } = show(<Pagination page={1} pages={392} onPage={onPage} />);
    const nav = screen.getByRole('navigation', { name: en.app.pages.label });
    const here = within(nav).getByRole('button', { name: en.app.pages.page.replace('{{page}}', '1') });
    expect(here.getAttribute('aria-current')).toBe('page');
    expect(here.className).toContain('border');
    expect(within(nav).getByRole('button', { name: en.app.pages.previous })).toHaveProperty('disabled', true);
    fireEvent.click(within(nav).getByRole('button', { name: en.app.pages.page.replace('{{page}}', '392') }));
    expect(onPage).toHaveBeenLastCalledWith(392);
    fireEvent.click(within(nav).getByRole('button', { name: en.app.pages.next }));
    expect(onPage).toHaveBeenLastCalledWith(2);
    rerender(
      <I18nextProvider i18n={i18n}>
        <Pagination page={392} pages={392} onPage={onPage} />
      </I18nextProvider>,
    );
    expect(screen.getByRole('button', { name: en.app.pages.next })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: en.app.pages.previous })).toHaveProperty('disabled', false);
  });
});

// W2-47 (the owner, on staging): the bar along the top of a list loading again was cut off by its box once the search
// moved above it (W2-46). A list's box draws it just above itself, in the gap under the filters, as on Bills.
describe('the loading bar over a list in its box (W2-47)', () => {
  const updating = { waiting: false, grey: false, updating: true, failure: null, retry: () => {} };

  it('draws the bar just above the box, outside it, so the box cannot cut it off', () => {
    show(
      <TableBox busy>
        <p>rows</p>
      </TableBox>,
    );
    const bars = document.querySelectorAll('[data-slot="busy-bar"]');
    expect(bars).toHaveLength(1);
    const box = document.querySelector('[data-slot="table-box"]')!;
    expect(box.contains(bars[0]!)).toBe(false);
    expect(bars[0]!.parentElement!.contains(box)).toBe(true);
    expect(bars[0]!.parentElement!.className).toContain('relative');
  });

  it('draws no bar while the list is not loading again', () => {
    show(
      <TableBox busy={false}>
        <p>rows</p>
      </TableBox>,
    );
    expect(document.querySelector('[data-slot="busy-bar"]')).toBeNull();
  });

  it('leaves the bar to the box when told, and still dims the old rows', () => {
    show(
      <ListLoad state={updating} what="Customers" bar={false}>
        <p>rows</p>
      </ListLoad>,
    );
    expect(document.querySelector('[data-slot="busy-bar"]')).toBeNull();
    expect(document.querySelector('[data-load="stale"]')).not.toBeNull();
  });
});

// W2-47 (the owner, on staging): the page numbers at the end of the line, under the list's end, not in the middle.
describe('page numbers, placed (W2-47)', () => {
  it('sit at the end of their line', () => {
    show(<Pagination page={2} pages={3} onPage={() => {}} />);
    const nav = screen.getByRole('navigation', { name: en.app.pages.label });
    expect(nav.className).toContain('justify-end');
    expect(nav.className).not.toContain('justify-center');
  });
});

describe('IconButton, outline', () => {
  it("is 36 px with a border, the filters' height", () => {
    show(<IconButton variant="outline" icon={Save} label="Print" />);
    const button = screen.getByRole('button', { name: 'Print' });
    expect(button.className).toContain('size-9');
    expect(button.className).toContain('border-field-line');
    expect(button.textContent).toBe('');
  });

  it('with an address is a link, named by its label, with the label as a tooltip on focus', async () => {
    show(<IconButton variant="outline" icon={Download} label="Download CSV" href="/api/r?format=csv" />);
    const link = screen.getByRole('link', { name: 'Download CSV' });
    expect(link.getAttribute('href')).toBe('/api/r?format=csv');
    expect(link.textContent).toBe('');
    expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    act(() => {
      link.focus();
    });
    expect(await screen.findByRole('tooltip')).toHaveProperty('textContent', 'Download CSV');
  });
});

describe('the grey table while a page loads', () => {
  it('has the heading fill and no gap inside its box, as the table that replaces it', () => {
    show(<TableSkeleton />);
    const grey = document.querySelector<HTMLElement>('[data-skeleton="table"]')!;
    expect(grey.className).not.toMatch(/(^|\s)(p|px|py)-1\.5/);
    expect(grey.firstElementChild?.className).toContain('bg-head-tint');
  });
});
