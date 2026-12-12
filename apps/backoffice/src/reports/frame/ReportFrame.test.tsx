import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Api, ApiResponse } from '../../api';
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
  useReport,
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

// W2-47 (the owner, on staging): a picker with its name above it is taller than the other filters; the row lines the
// fields up at the bottom, so every box sits on one line.
describe('the filter row, lined up (W2-47)', () => {
  it('lines its fields up at the bottom, not the middle', () => {
    show(<Probe />);
    const row = screen.getByRole('search', { name: f.filters });
    expect(row.className).toContain('items-end');
    expect(row.className).not.toContain('items-center');
  });
});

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

// Loading (W2-44 part A, D-153): what doesn't need the data draws at once and only the data waits, grey; loading
// again keeps the old rows dimmed with a bar; a failed load says so with Try again and keeps the filters.
describe('loading', () => {
  /** An API whose answers the test gives, one call at a time. */
  function deferredApi() {
    const calls: { path: string; answer: (r: ApiResponse) => void; drop: () => void }[] = [];
    const api: Api = (_method, path) =>
      new Promise<ApiResponse>((resolve, reject) => {
        calls.push({ path, answer: resolve, drop: () => reject(new TypeError('Failed to fetch')) });
      });
    return { api, calls };
  }
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const settle = (f: () => void) =>
    act(async () => {
      f();
      await Promise.resolve();
    });

  function Loader({ api, url }: { api: Api; url: string }) {
    const { report, load } = useReport<{ rows: Row[] }>(api, url);
    return (
      <ReportPage
        title="Bills"
        help="Sales bills."
        search="rows"
        filters={<ToggleFilter label="Below reorder level" checked={false} onChange={() => undefined} />}
        printFilters=""
        csv={report && `${url}&format=csv`}
        load={load}
        figures={FIGURES}
      >
        {report && (
          <ListTable
            label="Bills"
            columns={COLUMNS}
            rows={report.rows}
            rowKey={(r) => r.id}
            text={(r) => r.number}
          />
        )}
      </ReportPage>
    );
  }
  const area = () => document.querySelector('[data-slot="report-body"]');
  const csvButton = () => screen.getByRole('button', { name: en.reports.csv });
  const printButton = () => screen.getByRole('button', { name: f.print });

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('first load: the title, search and filters at once; after 250 ms a grey table, CSV and Print off', async () => {
    const { api, calls } = deferredApi();
    show(<Loader api={api} url="/api/r?x=1" />);
    expect(screen.getByRole('heading', { name: 'Bills' })).toBeTruthy();
    expect(screen.getByRole('searchbox', { name: f.search })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Below reorder level' })).toBeTruthy();
    expect(csvButton()).toHaveProperty('disabled', true);
    expect(printButton()).toHaveProperty('disabled', true);
    // Nothing grey yet: a quick answer just appears.
    expect(document.querySelector('[data-skeleton]')).toBeNull();
    await wait(250);
    expect(document.querySelector('[data-skeleton="table"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(area()?.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('status').textContent).toBe(en.app.loading);
    expect(screen.queryByText(en.app.loading, { selector: 'p' })).toBeNull();
    await wait(300);
    await settle(() => calls[0]!.answer({ status: 200, body: { rows: ROWS } }));
    expect(screen.getByRole('table', { name: 'Bills' })).toBeTruthy();
    expect(document.querySelector('[data-skeleton]')).toBeNull();
    expect(area()?.getAttribute('aria-busy')).not.toBe('true');
    expect(screen.getByRole('link', { name: en.reports.csv }).getAttribute('href')).toBe(
      '/api/r?x=1&format=csv',
    );
    expect(printButton()).toHaveProperty('disabled', false);
  });

  // W2-45 (D-156): CSV and Print are icons at the end of the search and filters row, which stays as it was.
  it('draws CSV and Print as icons named by their words, at the end of the filter row, not in the page head', async () => {
    const { api, calls } = deferredApi();
    show(<Loader api={api} url="/api/r?x=1" />);
    await settle(() => calls[0]!.answer({ status: 200, body: { rows: ROWS } }));
    const row = screen.getByRole('search', { name: f.filters });
    const csv = within(row).getByRole('link', { name: en.reports.csv });
    const print = within(row).getByRole('button', { name: f.print });
    for (const icon of [csv, print]) {
      expect(icon.textContent).toBe('');
      expect(icon.className).toContain('size-9');
    }
    // The search first and the filters after it, as before; the icons last, CSV then Print.
    const search = within(row).getByRole('searchbox', { name: f.search });
    const filter = within(row).getByRole('checkbox', { name: 'Below reorder level' });
    const follows = (a: Element, b: Element) =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(search, filter)).toBe(true);
    expect(follows(filter, csv)).toBe(true);
    expect(follows(csv, print)).toBe(true);
    expect(csv.closest('.ms-auto')).not.toBeNull();
    const head = screen.getByRole('heading', { name: 'Bills', level: 1 }).closest('header')!;
    expect(within(head).queryByRole('link', { name: en.reports.csv })).toBeNull();
    expect(within(head).queryByRole('button', { name: f.print })).toBeNull();
  });

  it('loading again: the old rows stay, dimmed, with a bar and Updating…; CSV and Print off until the answer', async () => {
    const { api, calls } = deferredApi();
    const view = show(<Loader api={api} url="/api/r?x=1" />);
    await settle(() => calls[0]!.answer({ status: 200, body: { rows: ROWS } }));
    view.rerender(
      <I18nextProvider i18n={i18n}>
        <PrintProvider value={{ shopName: 'Delux City Auto Corner', userName: 'Alia' }}>
          <Loader api={api} url="/api/r?x=2" />
        </PrintProvider>
      </I18nextProvider>,
    );
    expect(calls[1]!.path).toBe('/api/r?x=2');
    expect(screen.getByText('C03-S000436')).toBeTruthy();
    expect(csvButton()).toHaveProperty('disabled', true);
    expect(printButton()).toHaveProperty('disabled', true);
    await wait(250);
    expect(area()?.getAttribute('aria-busy')).toBe('true');
    expect(area()?.getAttribute('data-load')).toBe('stale');
    expect(area()?.querySelector('[data-slot="busy-bar"]')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Updating…');
    expect(screen.getByText('C03-S000436')).toBeTruthy();
    expect(document.querySelector('[data-skeleton]')).toBeNull();
    await wait(300);
    await settle(() => calls[1]!.answer({ status: 200, body: { rows: [ROWS[1]!] } }));
    expect(screen.queryByText('C03-S000436')).toBeNull();
    expect(screen.getByText('C03-S000435')).toBeTruthy();
    expect(area()?.getAttribute('data-load')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a failed load says so, names the page, keeps the filters, and Try again asks again', async () => {
    const { api, calls } = deferredApi();
    show(<Loader api={api} url="/api/r?x=1" />);
    await settle(() => calls[0]!.answer({ status: 500, body: { error: 'internal' } }));
    const alert = screen.getByRole('alert');
    expect(within(alert).getByRole('heading', { name: 'Bills could not be loaded.' })).toBeTruthy();
    expect(alert.textContent).toContain('Check the connection and try again.');
    expect(screen.queryByText(/no bills|nothing in these dates/i)).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Below reorder level' })).toBeTruthy();
    expect(csvButton()).toHaveProperty('disabled', true);
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(calls.map((c) => c.path)).toEqual(['/api/r?x=1', '/api/r?x=1']);
    expect(screen.queryByRole('alert')).toBeNull();
    await settle(() => calls[1]!.answer({ status: 200, body: { rows: ROWS } }));
    expect(screen.getByRole('table', { name: 'Bills' })).toBeTruthy();
  });

  it('a dropped connection ends in the message, not in endless loading', async () => {
    const { api, calls } = deferredApi();
    show(<Loader api={api} url="/api/r?x=1" />);
    await settle(() => calls[0]!.drop());
    expect(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(area()?.getAttribute('aria-busy')).not.toBe('true');
  });

  it('dates too long for the report: its own words, and no Try again (the dates fix it)', async () => {
    const { api, calls } = deferredApi();
    show(<Loader api={api} url="/api/r?x=1" />);
    await settle(() => calls[0]!.answer({ status: 400, body: { error: 'range_too_long' } }));
    expect(screen.getByText(f.tooLong)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

// While a list loads (W2-44 part B, D-153): its real headings at once, grey rows under them from 250 ms; a failure
// takes the list away.
describe('a list while it loads', () => {
  function deferredApi() {
    const calls: { path: string; answer: (r: ApiResponse) => void }[] = [];
    const api: Api = (_method, path) =>
      new Promise<ApiResponse>((resolve) => {
        calls.push({ path, answer: resolve });
      });
    return { api, calls };
  }
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const settle = (f: () => void) =>
    act(async () => {
      f();
      await Promise.resolve();
    });
  function Lister({ api }: { api: Api }) {
    const { report, load } = useReport<{ rows: Row[] }>(api, '/api/r');
    return (
      <ReportPage title="Bills" help="" filters={null} printFilters="" csv={null} load={load}>
        <ListTable
          label="Bills"
          columns={COLUMNS}
          rows={report?.rows ?? null}
          rowKey={(r) => r.id}
          text={(r) => r.number}
        />
      </ReportPage>
    );
  }
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows its real headings at once and grey rows under them from 250 ms, not the plain grey table', async () => {
    const { api, calls } = deferredApi();
    show(<Lister api={api} />);
    const table = screen.getByRole('table', { name: 'Bills' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => plain(h.textContent)),
    ).toEqual(['Bill number', 'Items', 'Total']);
    expect(table.querySelector('[data-skeleton]')).toBeNull();
    expect(within(table).queryByText(en.reports.none)).toBeNull();
    await wait(250);
    expect(table.querySelectorAll('tbody [data-skeleton]').length).toBeGreaterThan(0);
    expect(table.querySelector('tbody')?.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelector('[data-skeleton="table"]')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(en.app.loading);
    await wait(300);
    await settle(() => calls[0]!.answer({ status: 200, body: { rows: ROWS } }));
    expect(within(screen.getByRole('table', { name: 'Bills' })).getByText('C03-S000436')).toBeTruthy();
    expect(document.querySelector('[data-skeleton]')).toBeNull();
  });

  it('a failed load takes the list away and shows the message in its place', async () => {
    const { api, calls } = deferredApi();
    show(<Lister api={api} />);
    await settle(() => calls[0]!.answer({ status: 500, body: null }));
    expect(screen.queryByRole('table', { name: 'Bills' })).toBeNull();
    expect(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

// W2-45 (D-156): a page with no search or filters keeps CSV and Print at the top right; the lists sit in a box with no
// gap inside, under a filled heading row, their text where it was.
describe('the table view', () => {
  it('keeps CSV and Print, as icons, in the page head when the page has no search or filters', () => {
    show(
      <ReportPage
        title="Trial balance"
        help=""
        filters={null}
        printFilters=""
        csv="/api/tb?format=csv"
        error={null}
        loading={false}
      >
        <p>Rows</p>
      </ReportPage>,
    );
    expect(screen.queryByRole('search', { name: f.filters })).toBeNull();
    const head = screen.getByRole('heading', { name: 'Trial balance', level: 1 }).closest('header')!;
    expect(within(head).getByRole('link', { name: en.reports.csv }).textContent).toBe('');
    expect(within(head).getByRole('button', { name: f.print }).textContent).toBe('');
  });

  it('draws a list in a box with no gap inside, under a filled heading row', () => {
    show(<Probe />);
    const table = screen.getByRole('table', { name: 'Bills' });
    const box = table.closest<HTMLElement>('[data-slot="table-box"]');
    expect(box).not.toBeNull();
    expect(box!.className).not.toMatch(/(^|\s)(p|px|py)-1\.5/);
    for (const h of within(table).getAllByRole('columnheader')) expect(h.className).toContain('bg-head-tint');
    for (const c of within(table).getAllByRole('cell')) expect(c.className).toContain('first:ps-3.5');
  });

  it("draws a statement the same way, its first column's text where it was (18 px in at the top level)", () => {
    const LINES: StatementLine[] = [
      { key: 'a', kind: 'group', depth: 0, name: 'Income', cells: [100] },
      { key: 'b', kind: 'account', depth: 1, code: '4000', name: 'Sales', cells: [100] },
    ];
    show(
      <ReportPage title="P&L" help="" filters={null} printFilters="" csv={null} error={null} loading={false}>
        <StatementTable label="P&L" columns={['This month']} lines={LINES} money={MONEY} totals={false} />
      </ReportPage>,
    );
    const table = screen.getByRole('table', { name: 'P&L' });
    expect(table.closest('[data-slot="table-box"]')).not.toBeNull();
    for (const h of within(table).getAllByRole('columnheader')) expect(h.className).toContain('bg-head-tint');
    const first = (name: string) => within(table).getByText(name).closest('td')!;
    // The terms in either order (the DOM may write them back sorted).
    const inset = (name: string) =>
      first(name)
        .style.paddingInlineStart.replace(/^calc\((.*)\)$/, '$1')
        .split(' + ')
        .sort();
    expect(inset('Income')).toEqual(['0.75rem', '6px']);
    expect(inset('Sales')).toEqual(['2rem', '6px']);
  });
});
