import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { i18n } from '../../i18n';
import en from '../../locales/en.json';
import { chooseValue } from '../../ui/testing/choose';
import {
  ChoiceFilter,
  ListTable,
  PeriodFilter,
  PrintProvider,
  ReportPage,
  StatementTable,
  ToggleFilter,
  type Figure,
  type ListColumn,
  type PeriodValue,
  type StatementLine,
} from './ReportFrame';

// The report frame's filter row, its one search and the figures at the foot of the list (W2-42, D-152): one slim row
// of filters that say their values, one Dates button, a set filter in orange with its ×, Clear filters; one search box
// first in the row; the key figures in the list's totals row, or a bar where there is no list.

const f = en.reports.frame;
const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const plain = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');

const show = (ui: ReactElement) =>
  render(
    <I18nextProvider i18n={i18n}>
      <PrintProvider value={{ shopName: 'Delux City Auto Corner', userName: 'Alia' }}>{ui}</PrintProvider>
    </I18nextProvider>,
  );

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
});
afterEach(cleanup);

interface Row {
  id: string;
  number: string;
  items: number;
  total: number;
}
const ROWS: Row[] = [
  { id: '1', number: 'C03-S000436', items: 3, total: 1119000 },
  { id: '2', number: 'C03-S000435', items: 1, total: 85000 },
  { id: '3', number: 'C01-S000221', items: 2, total: 240000 },
];
const COLUMNS: ListColumn<Row>[] = [
  { key: 'number', label: 'Bill number', cell: (r) => r.number },
  { key: 'items', label: 'Items', end: true, cell: (r) => String(r.items) },
  { key: 'total', label: 'Total', end: true, cell: (r) => `Rs ${r.total / 100}` },
];
const FIGURES: Figure[] = [
  { key: 'count', label: 'Bills', value: '3' },
  { key: 'total', label: 'Total', value: 'Rs 14,440', column: 'total' },
];

/** A page with every kind of filter, held in the page's own state. */
function Probe({
  search,
  serverSearch,
  figures = FIGURES,
  figuresBar = false,
  ownFooter,
}: {
  search?: 'rows';
  serverSearch?: (v: string) => void;
  figures?: Figure[];
  figuresBar?: boolean;
  ownFooter?: string[];
}) {
  const [period, setPeriod] = useState<PeriodValue>({ preset: 'thisMonth' });
  const [method, setMethod] = useState('');
  const [status, setStatus] = useState('');
  const [group, setGroup] = useState('item');
  const [below, setBelow] = useState(false);
  const [q, setQ] = useState('');
  return (
    <ReportPage
      title="Bills"
      help="Sales bills."
      search={
        serverSearch
          ? {
              label: 'Bill number, customer or phone',
              value: q,
              onChange: (v) => {
                setQ(v);
                serverSearch(v);
              },
            }
          : search
      }
      filters={
        <>
          <PeriodFilter
            value={period}
            shown={{ from: '2026-12-01', to: '2026-12-11' }}
            onChange={setPeriod}
          />
          <ChoiceFilter
            label="Paid by"
            value={method}
            options={[
              { value: '', label: 'Any' },
              { value: 'cash', label: 'Cash' },
              { value: 'jazzcash', label: 'JazzCash' },
            ]}
            onChange={setMethod}
          />
          <ChoiceFilter
            label="Status"
            value={status}
            options={[
              { value: '', label: 'Any' },
              { value: 'finalized', label: 'Finalized' },
            ]}
            onChange={setStatus}
          />
          <ChoiceFilter
            label="Group by"
            value={group}
            options={[
              { value: 'item', label: 'Item' },
              { value: 'brand', label: 'Brand' },
            ]}
            onChange={setGroup}
          />
          <ToggleFilter label="Below reorder level" checked={below} onChange={setBelow} />
        </>
      }
      printFilters=""
      csv={null}
      error={null}
      loading={false}
      figures={figures}
      figuresBar={figuresBar}
    >
      <p data-testid="state">{JSON.stringify({ period, method, status, group, below })}</p>
      <ListTable
        label="Bills"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(r) => r.id}
        text={(r) => r.number}
        totals
        {...(ownFooter ? { footer: ownFooter } : {})}
      />
      <ListTable label="Second" columns={COLUMNS} rows={ROWS} rowKey={(r) => r.id} text={(r) => r.number} />
    </ReportPage>
  );
}
const state = () => JSON.parse(screen.getByTestId('state').textContent ?? '{}') as Record<string, unknown>;

describe('the filter row', () => {
  it('is one row with no card and no figures card; each filter says its value and keeps its label as its name', () => {
    show(<Probe />);
    const row = screen.getByRole('search', { name: f.filters });
    expect(row.className).not.toMatch(/\bborder\b|shadow/);
    expect(screen.queryByRole('region', { name: f.figures })).toBeNull();
    const paid = within(row).getByRole('combobox', { name: 'Paid by' });
    expect(plain(paid.textContent)).toContain('Paid by:');
    expect(plain(paid.textContent)).toContain('Any');
    expect(within(row).getByRole('combobox', { name: 'Group by' }).textContent).toContain('Item');
  });

  it('draws the period as one Dates button, with its preset and its dates, opening quick choices and own dates', async () => {
    show(<Probe />);
    const dates = screen.getByRole('combobox', { name: f.period });
    expect(plain(dates.textContent)).toContain(f.presets.thisMonth);
    expect(plain(dates.textContent)).toContain('01-Dec-2026');
    expect(plain(dates.textContent)).toContain('11-Dec-2026');
    // From and To live inside it, not in the row.
    expect(screen.queryByLabelText(f.from)).toBeNull();
    await chooseValue(f.period, 'lastMonth');
    expect(state()['period']).toEqual({ preset: 'lastMonth' });

    fireEvent.click(screen.getByRole('combobox', { name: f.period }));
    const panel = screen.getByRole('dialog', { name: f.period });
    expect(within(panel).getByRole('listbox', { name: f.period })).toBeTruthy();
    fireEvent.change(within(panel).getByLabelText(f.from), { target: { value: '15/10/2026' } });
    fireEvent.blur(within(panel).getByLabelText(f.from));
    fireEvent.change(within(panel).getByLabelText(f.to), { target: { value: '20/10/2026' } });
    fireEvent.blur(within(panel).getByLabelText(f.to));
    // Nothing changes until the dates are shown.
    expect(state()['period']).toEqual({ preset: 'lastMonth' });
    fireEvent.click(within(panel).getByRole('button', { name: f.showDates }));
    expect(state()['period']).toEqual({ from: '2026-10-15', to: '2026-10-20' });
    expect(screen.queryByRole('dialog', { name: f.period })).toBeNull();
  });

  it('closes the Dates panel with Esc', () => {
    show(<Probe />);
    fireEvent.click(screen.getByRole('combobox', { name: f.period }));
    fireEvent.keyDown(screen.getByRole('dialog', { name: f.period }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: f.period })).toBeNull();
  });

  /** A pill's ↕ (lucide's ChevronsUpDown). */
  const ARROWS = 'svg.lucide-chevrons-up-down';

  it('marks a set filter with an × that clears it; Clear filters clears every one but the dates', async () => {
    show(<Probe />);
    expect(screen.queryByRole('button', { name: f.clear })).toBeNull();
    // Not set: the pill shows its arrows (↕).
    expect(screen.getByRole('combobox', { name: 'Paid by' }).querySelector(ARROWS)).not.toBeNull();
    expect(
      screen.queryByRole('button', { name: i18n.t('reports.frame.clearOne', { name: 'Paid by' }) }),
    ).toBeNull();
    await chooseValue('Paid by', 'cash');
    await chooseValue('Status', 'finalized');
    await chooseValue(f.period, 'lastMonth');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Below reorder level' }));
    expect(state()).toMatchObject({ method: 'cash', status: 'finalized', below: true });
    const paid = screen.getByRole('combobox', { name: 'Paid by' });
    expect(paid.closest('[data-set]')).not.toBeNull();
    // W2-43 (owner): one × per set filter, inside its pill in place of the arrows, as the mockup drew it; Clear
    // filters is words alone, with no third ×.
    expect(paid.querySelector(ARROWS)).toBeNull();
    const clearPaid = screen.getByRole('button', {
      name: i18n.t('reports.frame.clearOne', { name: 'Paid by' }),
    });
    expect(clearPaid.closest('[data-set]')).toBe(paid.closest('[data-set]'));
    expect(screen.getByRole('button', { name: f.clear }).querySelector('svg')).toBeNull();
    // A choice without an "all" (Group by) is never set.
    await chooseValue('Group by', 'brand');
    expect(
      screen.queryByRole('button', { name: i18n.t('reports.frame.clearOne', { name: 'Group by' }) }),
    ).toBeNull();

    fireEvent.click(
      screen.getByRole('button', { name: i18n.t('reports.frame.clearOne', { name: 'Paid by' }) }),
    );
    expect(state()['method']).toBe('');
    expect(state()['status']).toBe('finalized');

    fireEvent.click(screen.getByRole('button', { name: f.clear }));
    await waitFor(() =>
      expect(state()).toMatchObject({ method: '', status: '', below: false, group: 'brand' }),
    );
    expect(state()['period']).toEqual({ preset: 'lastMonth' });
    await waitFor(() => expect(screen.queryByRole('button', { name: f.clear })).toBeNull());
  });

  it('draws a tick box among the filters as a toggle that keeps its checkbox name', () => {
    show(<Probe />);
    const toggle = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Below reorder level' });
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    expect(state()['below']).toBe(true);
    expect(toggle.closest('[data-set]')).not.toBeNull();
  });
});

describe('the one search', () => {
  it("searches every list's rows shown, first in the row; the tables have no box of their own", () => {
    show(<Probe search="rows" />);
    const row = screen.getByRole('search', { name: f.filters });
    const box = within(row).getAllByRole('searchbox');
    expect(box).toHaveLength(1);
    expect(row.firstElementChild?.contains(box[0]!)).toBe(true);
    expect(screen.getAllByRole('searchbox')).toHaveLength(1);
    fireEvent.change(box[0]!, { target: { value: 's000436' } });
    for (const name of ['Bills', 'Second']) {
      const table = screen.getByRole('table', { name });
      expect(within(table).getByText('C03-S000436')).toBeTruthy();
      expect(within(table).queryByText('C03-S000435')).toBeNull();
    }
  });

  it('is the server search where the page has one, sent once typing stops', async () => {
    vi.useFakeTimers();
    try {
      const sent = vi.fn();
      show(<Probe serverSearch={sent} />);
      const box = screen.getByRole('searchbox', { name: 'Bill number, customer or phone' });
      fireEvent.change(box, { target: { value: ' C03 ' } });
      expect(sent).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(350);
      });
      expect(sent).toHaveBeenCalledWith('C03');
      // The lists don't filter the loaded rows by it again.
      expect(within(screen.getByRole('table', { name: 'Bills' })).getByText('C01-S000221')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows no box on a page without a search', () => {
    show(<Probe />);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('takes the focus on /, unless typing in a box', () => {
    show(<Probe search="rows" />);
    const box = screen.getByRole('searchbox', { name: f.search });
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: 'a' } });
    fireEvent.keyDown(box, { key: '/' });
    expect(document.activeElement).toBe(box);
  });
});

describe('the figures at the foot', () => {
  it("sit in the carrying list's totals row: one with a column under it, the rest in the first cells", () => {
    show(<Probe />);
    const table = screen.getByRole('table', { name: 'Bills' });
    const foot = within(table).getByLabelText(f.figures);
    expect(foot.tagName).toBe('TFOOT');
    const cells = within(foot).getAllByRole('cell');
    expect(plain(cells[0]!.textContent)).toBe('Bills3');
    expect(plain(cells.at(-1)!.textContent)).toBe('TotalRs 14,440');
    // The other list on the page has no totals row.
    expect(within(screen.getByRole('table', { name: 'Second' })).queryByLabelText(f.figures)).toBeNull();
  });

  it("fill a list's own footer's empty cells and keep its cells", () => {
    show(<Probe ownFooter={['Closing', '', 'Rs 99']} />);
    const foot = within(screen.getByRole('table', { name: 'Bills' })).getByLabelText(f.figures);
    const text = plain(foot.textContent);
    expect(text).toContain('Closing');
    expect(text).toContain('Bills3');
    expect(text).toContain('Rs 99');
    expect(text).not.toContain('Rs 14,440');
  });

  it('draw as a bar at the end of a page without a list to carry them', () => {
    show(<Probe figuresBar />);
    const bar = screen.getByLabelText(f.figures);
    expect(bar.tagName).toBe('SECTION');
    expect(plain(bar.textContent)).toContain('Bills3');
    expect(plain(bar.textContent)).toContain('TotalRs 14,440');
    expect(within(screen.getByRole('table', { name: 'Bills' })).queryByLabelText(f.figures)).toBeNull();
  });

  it('stay in view while scrolling, and print once at the end of the list', () => {
    show(<Probe />);
    const tfoot = within(screen.getByRole('table', { name: 'Bills' })).getByLabelText(f.figures);
    expect(tfoot.className).toMatch(/sticky/);
    expect(tfoot.className).toMatch(/print:static/);
    expect(tfoot.className).toMatch(/print:\[display:table-row-group\]/);
  });

  it("a statement's search and totals row, from the page", () => {
    const LINES: StatementLine[] = [
      { key: 'a', kind: 'account', depth: 0, code: '4000', name: 'Sales', cells: [100] },
      { key: 'b', kind: 'account', depth: 0, code: '5000', name: 'Cost of sales', cells: [60] },
    ];
    show(
      <ReportPage
        title="P&L"
        help=""
        search="rows"
        filters={null}
        printFilters=""
        csv={null}
        error={null}
        loading={false}
        figures={[{ key: 'net', label: 'Net profit', value: 'Rs 0.40', column: 0 }]}
      >
        <StatementTable label="P&L" columns={['This month']} lines={LINES} money={MONEY} totals />
      </ReportPage>,
    );
    const table = screen.getByRole('table', { name: 'P&L' });
    expect(plain(within(table).getByLabelText(f.figures).textContent)).toContain('Net profitRs 0.40');
    fireEvent.change(screen.getByRole('searchbox', { name: f.search }), { target: { value: 'cost' } });
    expect(within(table).queryByText('Sales')).toBeNull();
    expect(within(table).getByText('Cost of sales')).toBeTruthy();
  });
});
