import type { CatalogLookups, ItemDetail, ItemList } from '@erp/contracts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { Api } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { CategoriesScreen } from './CategoriesScreen';
import { percentText, percentValue, qtyText, qtyValue } from './data';
import { ItemEditScreen, NewItemScreen } from './ItemForm';
import { ItemPage } from './ItemPage';
import { ItemsScreen } from './ItemsScreen';
import { useRoute } from '../router';
import { notify, Toaster } from '../ui';
import { chooseOption } from '../ui/testing/choose';

// The catalog screens (W1-15) over a fake API: the list and its search; the item page to read, its edit page with one
// Save and the new item on the same form (W2-24, D-136), prices only for the owner (owner answer 3) with a reason when
// a price goes down (owner answer 2), a stale save, Deactivate; a new item's proposed tier prices; a category's margin,
// adding and renaming one, and adding one from the item form (W2-55, D-166).

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const lookups = (over: Partial<CatalogLookups> = {}): CatalogLookups => ({
  categories: [
    {
      id: 'c1',
      code: 'ABEA',
      name: 'Adjuster bearings',
      parentId: null,
      floorMarginBp: 500,
      rowVersion: '7',
    },
  ],
  units: [{ id: 'u1', code: 'PCS', name: 'Pieces', allowsFraction: false }],
  brands: [{ id: 'b1', name: 'CHINA' }],
  origins: [],
  makes: [{ id: 'm1', name: 'TOYOTA' }],
  sizes: [],
  tiers: [
    { id: 't1', code: 'RETAIL', name: 'Retail' },
    { id: 't2', code: 'MECHANIC', name: 'Mechanic' },
    { id: 't3', code: 'WHOLESALE', name: 'Wholesale' },
  ],
  suppliers: [],
  live: false,
  money: MONEY,
  can: { editItems: true, editPrices: true, viewCost: true, printLabels: true, stockCard: true },
  ...over,
});
const DETAIL: ItemDetail = {
  item: {
    id: 'i1',
    code: 'ABEA001',
    name: 'ADJUSTER BEARING SALOON',
    categoryId: 'c1',
    unitId: 'u1',
    brandId: 'b1',
    originId: null,
    variant: null,
    spec: null,
    binLocation: null,
    defaultSupplierId: null,
    minQty: null,
    maxQty: null,
    excludeFromReorder: false,
    status: 'active',
    rowVersion: '41',
    updatedAt: '2026-11-05T10:00:00.000Z',
    updatedBy: 'Owner',
  },
  identifiers: [
    { kind: 'barcode', value: 'ABEA001', isPrimary: true },
    { kind: 'oem', value: '16620-22010', isPrimary: false },
  ],
  vehicles: [{ makeId: 'm1', model: 'COROLLA', yearFrom: 2008, yearTo: 2014, note: null }],
  prices: { RETAIL: 400000, MECHANIC: 380000, WHOLESALE: 360000 },
  floor: { own: null, fromCost: 315000, effective: 315000, source: 'cost' },
  cost: {
    avgCost: 300000,
    lastCost: 310000,
    lastSupplier: 'Naveed Glass',
    lastReceiptAt: '2026-11-03T05:00:00.000Z',
    value: 3600000,
  },
  stock: {
    locations: [
      { id: 'l-shop', name: 'Shop', qty: 8000 },
      { id: 'l-godown', name: 'Godown', qty: 4000 },
    ],
    total: 12000,
    level: 'ok',
  },
  statusSince: null,
  history: [
    {
      target: 'RETAIL',
      old: 380000,
      new: 400000,
      source: 'manual',
      reason: null,
      note: null,
      by: 'Owner',
      at: '2026-11-04T10:00:00.000Z',
    },
  ],
};

// Shop 8 and Godown 4 of the bearing at Rs 3,000; a dormant lamp with none; 4.5 m of hose, 2 m below zero in the
// godown (W1-26).
const LIST: ItemList = {
  total: 3,
  locations: [
    { id: 'l-shop', name: 'Shop' },
    { id: 'l-godown', name: 'Godown' },
  ],
  totalValue: 3_684_500,
  items: [
    {
      id: 'i1',
      code: 'ABEA001',
      name: 'ADJUSTER BEARING SALOON',
      brand: 'CHINA',
      category: 'Adjuster bearings',
      status: 'active',
      retail: 400000,
      unit: 'PCS',
      fraction: false,
      stock: { 'l-shop': 8000, 'l-godown': 4000 },
      level: 'ok',
      avgCost: 300000,
      value: 3_600_000,
    },
    {
      id: 'i2',
      code: 'HLMP007',
      name: 'HEAD LAMP CULTUS',
      brand: null,
      category: 'Lamps',
      status: 'dormant',
      retail: 950000,
      unit: 'PCS',
      fraction: false,
      stock: {},
      level: 'out',
      avgCost: null,
      value: 0,
    },
    {
      id: 'i3',
      code: 'HOSE001',
      name: 'BRAKE HOSE',
      brand: 'GENUINE',
      category: 'Hoses',
      status: 'active',
      retail: 52000,
      unit: 'METER',
      fraction: true,
      stock: { 'l-shop': 4500, 'l-godown': -2000 },
      level: 'low',
      avgCost: 33800,
      value: 84500,
    },
  ],
};

function fakeApi(l: CatalogLookups, answers: Record<string, { status: number; body: unknown }> = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path.split('?')[0]}`;
    if (answers[key]) return Promise.resolve(answers[key]);
    if (key === 'GET /api/catalog/lookups') return Promise.resolve({ status: 200, body: l });
    if (key === 'GET /api/catalog/items/i1') return Promise.resolve({ status: 200, body: DETAIL });
    if (key === 'GET /api/catalog/items') return Promise.resolve({ status: 200, body: LIST });
    return Promise.resolve({ status: 200, body: { rowVersion: '42' } });
  };
  return { api, calls };
}

// With the frame's toasts (W2-12, owner answer 6), which start empty for each test.
const show = (ui: React.ReactElement) =>
  render(
    <I18nextProvider i18n={i18n}>
      {ui}
      <Toaster />
    </I18nextProvider>,
  );
afterEach(() => {
  cleanup();
  notify.clear();
});

describe('the item list', () => {
  it('lists items with their Retail price and searches as you type, with no go-live notice (D-113)', async () => {
    const f = fakeApi(lookups());
    show(<ItemsScreen api={f.api} />);
    expect(await screen.findByRole('link', { name: 'ABEA001' })).toBeDefined();
    expect(screen.getByText(/4,000/)).toBeDefined();
    expect(screen.queryByText(/legacy app/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(en.catalog.items.search), { target: { value: '16620 22010' } });
    await waitFor(() => expect(f.calls.some((c) => c.path.includes('q=16620+22010'))).toBe(true));
  });

  it('shows no New item without cat.item.edit', async () => {
    const f = fakeApi(
      lookups({
        live: true,
        can: { editItems: false, editPrices: true, viewCost: true, printLabels: false, stockCard: true },
      }),
    );
    show(<ItemsScreen api={f.api} />);
    expect(await screen.findByRole('link', { name: 'ABEA001' })).toBeDefined();
    expect(screen.queryByRole('link', { name: en.catalog.items.add })).toBeNull();
    // Nor a relabel without cat.label.print.
    expect(screen.queryByRole('checkbox', { name: 'Label ABEA001' })).toBeNull();
  });

  it('picks items for a relabel and opens the label screen with them (W1-17)', async () => {
    show(<ItemsScreen api={fakeApi(lookups()).api} />);
    const none = await screen.findByRole('button', { name: `${en.labels.makeLabels} (0)` });
    expect((none as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Label ABEA001' }));
    const ready = screen.getByRole('link', { name: `${en.labels.makeLabels} (1)` });
    expect(ready.getAttribute('href')).toBe('#/catalog/labels/items/i1');
  });

  it('a server error is not "No items": it says the list could not be loaded, with Try again (W2-44 bug 1)', async () => {
    const f = fakeApi(lookups(), { 'GET /api/catalog/items': { status: 500, body: { error: 'internal' } } });
    show(<ItemsScreen api={f.api} />);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('heading', { name: 'Items could not be loaded.' })).toBeDefined();
    expect(screen.queryByText(en.catalog.items.empty)).toBeNull();
  });
});

describe('the item list with its stock (W1-26)', () => {
  const header = () =>
    screen
      .getAllByRole('columnheader')
      .map((h) => h.textContent ?? '')
      .filter((x) => x !== '');

  it('shows each item on one line: unit, cost, sale price, Shop, Godown, stock value and level, then the count', async () => {
    show(<ItemsScreen api={fakeApi(lookups()).api} />);
    await screen.findByRole('link', { name: 'ABEA001' });
    expect(header()).toEqual([
      en.catalog.fields.code,
      en.catalog.items.item,
      en.catalog.fields.brand,
      en.catalog.items.unit,
      en.catalog.items.cost,
      en.catalog.items.salePrice,
      'Shop',
      'Godown',
      en.catalog.items.value,
      en.catalog.items.level,
    ]);
    const bearing = screen.getByRole('row', { name: /ABEA001/ });
    const cells = within(bearing)
      .getAllByRole('cell')
      .map((c) => c.textContent);
    expect(cells).toEqual([
      // The pick-for-labels box, named for screen readers only.
      'Label ABEA001',
      'ABEA001',
      'ADJUSTER BEARING SALOON',
      'CHINA',
      'PCS',
      expect.stringMatching(/3,000/),
      expect.stringMatching(/4,000/),
      '8',
      '4',
      expect.stringMatching(/36,000/),
      en.catalog.items.levels.ok,
    ]);
    // A quantity opens the item's stock card.
    expect(within(bearing).getByRole('link', { name: '8' }).getAttribute('href')).toBe('#/stock/card/i1');
    // W2-46 (the owner): no stock value line; the count in the totals row at the bottom, as on Bills.
    expect(screen.queryByText(/36,845/)).toBeNull();
    const table = screen.getByRole('table', { name: en.catalog.items.title });
    expect(table.querySelector('tfoot')?.textContent).toBe(`${en.catalog.items.title}3`);
    expect(within(table).getAllByRole('row')).toHaveLength(5); // the heading, three items, the count
  });

  it('shows a chip only for an item that is not active, a quantity below zero in red, and decimals for a fractional unit', async () => {
    show(<ItemsScreen api={fakeApi(lookups()).api} />);
    await screen.findByRole('link', { name: 'ABEA001' });
    const table = screen.getByRole('table', { name: en.catalog.items.title });
    expect(within(table).queryByText(en.catalog.status.active)).toBeNull();
    const lamp = screen.getByRole('row', { name: /HLMP007/ });
    expect(within(lamp).getByText(en.catalog.status.dormant)).toBeDefined();
    expect(within(lamp).getByText(en.catalog.items.levels.out)).toBeDefined();
    expect(within(lamp).getByText(en.catalog.items.noCost)).toBeDefined();
    const hose = screen.getByRole('row', { name: /HOSE001/ });
    expect(within(hose).getByRole('link', { name: '4.5' })).toBeDefined();
    const below = within(hose).getByRole('link', { name: '-2' });
    expect(below.className).toMatch(/text-destructive/);
    expect(within(hose).getByText(en.catalog.items.levels.low)).toBeDefined();
  });

  it('hides the cost and the value without cost.view, and links no quantity without the stock card', async () => {
    const plain: ItemList = {
      total: LIST.total,
      locations: LIST.locations,
      items: LIST.items.map((i) => {
        const r = { ...i };
        delete r.avgCost;
        delete r.value;
        return r;
      }),
    };
    const f = fakeApi(
      lookups({
        can: { editItems: true, editPrices: false, viewCost: false, printLabels: false, stockCard: false },
      }),
      { 'GET /api/catalog/items': { status: 200, body: plain } },
    );
    show(<ItemsScreen api={f.api} />);
    await screen.findByRole('link', { name: 'ABEA001' });
    expect(header()).not.toContain(en.catalog.items.cost);
    expect(header()).not.toContain(en.catalog.items.value);
    const bearing = screen.getByRole('row', { name: /ABEA001/ });
    expect(within(bearing).queryByRole('link', { name: '8' })).toBeNull();
    expect(within(bearing).getByText('8')).toBeDefined();
  });

  // W2-46 (the owner's picture): page numbers under the list, still 50 a page from the server.
  it('opens a page by its number, and the search starts again at page 1', async () => {
    const f = fakeApi(lookups(), {
      'GET /api/catalog/items': { status: 200, body: { ...LIST, total: 19_552 } },
    });
    show(<ItemsScreen api={f.api} />);
    await screen.findByRole('link', { name: 'ABEA001' });
    const nav = screen.getByRole('navigation', { name: en.app.pages.label });
    const page = (n: number) => en.app.pages.page.replace('{{page}}', String(n));
    expect(
      within(nav)
        .getByRole('button', { name: page(1) })
        .getAttribute('aria-current'),
    ).toBe('page');
    // 19,552 items, 50 a page: 392 pages.
    fireEvent.click(within(nav).getByRole('button', { name: page(392) }));
    await waitFor(() => expect(f.calls.some((c) => c.path.includes('page=392&pageSize=50'))).toBe(true));
    expect(
      within(screen.getByRole('navigation', { name: en.app.pages.label }))
        .getByRole('button', { name: page(392) })
        .getAttribute('aria-current'),
    ).toBe('page');
    fireEvent.click(screen.getByRole('button', { name: en.app.pages.previous }));
    await waitFor(() => expect(f.calls.some((c) => c.path.includes('page=391&'))).toBe(true));
  });

  it('shows no page numbers when the list fits on one page', async () => {
    show(<ItemsScreen api={fakeApi(lookups()).api} />);
    await screen.findByRole('link', { name: 'ABEA001' });
    expect(screen.queryByRole('navigation', { name: en.app.pages.label })).toBeNull();
  });

  it('filters by level and sorts by a column, then the other way', async () => {
    const f = fakeApi(lookups());
    show(<ItemsScreen api={f.api} />);
    await screen.findByRole('link', { name: 'ABEA001' });
    await chooseOption(en.catalog.items.level, en.catalog.items.levelFilters.low);
    await waitFor(() => expect(f.calls.some((c) => c.path.includes('level=low'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: en.catalog.items.value }));
    await waitFor(() => expect(f.calls.some((c) => c.path.includes('sort=value&dir=desc'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: en.catalog.items.value }));
    await waitFor(() => expect(f.calls.some((c) => c.path.includes('sort=value&dir=asc'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Godown' }));
    await waitFor(() => expect(f.calls.some((c) => c.path.includes('sort=l-godown&dir=desc'))).toBe(true));
  });
});

const INACTIVE: ItemDetail = {
  ...DETAIL,
  item: { ...DETAIL.item, status: 'dormant' },
  statusSince: { at: '2026-12-03T09:00:00.000Z', by: 'Maria' },
};
const MANAGER = {
  editItems: true,
  editPrices: false,
  viewCost: false,
  printLabels: true,
  stockCard: true,
};
const writes = (f: ReturnType<typeof fakeApi>) => f.calls.filter((c) => c.method !== 'GET');

describe('the item page (W2-24): to read, not to type into', () => {
  it('shows the four boxes, the details, the numbers, the vehicles and the history, and no input box', async () => {
    show(<ItemPage api={fakeApi(lookups()).api} id="i1" />);
    expect(
      await screen.findByRole('heading', {
        name: /ABEA001\s*ADJUSTER BEARING SALOON/,
      }),
    ).toBeDefined();
    const box = (name: string) => screen.getByRole('region', { name });
    expect(within(box(en.catalog.page.retail)).getByText(/4,000/)).toBeDefined();
    expect(within(box(en.catalog.page.retail)).getByText('Mechanic')).toBeDefined();
    expect(within(box(en.catalog.page.floor)).getByText(/3,150/)).toBeDefined();
    expect(within(box(en.catalog.page.floor)).getByText(en.catalog.page.floorFrom.cost)).toBeDefined();
    const stock = box(en.catalog.page.stock);
    expect(within(stock).getByText('12')).toBeDefined();
    expect(within(stock).getByText('Godown')).toBeDefined();
    expect(within(stock).getByRole('link', { name: en.catalog.item.stockCard }).getAttribute('href')).toBe(
      '#/stock/card/i1',
    );
    expect(within(box(en.catalog.page.cost)).getByText(/3,000/)).toBeDefined();
    expect(within(box(en.catalog.page.cost)).getByText(/36,000/)).toBeDefined();
    expect(within(box(en.catalog.page.details)).getByText('CHINA')).toBeDefined();
    expect(within(box(en.catalog.page.numbers)).getByText('16620-22010')).toBeDefined();
    expect(within(box(en.catalog.page.vehicles)).getByText('COROLLA')).toBeDefined();
    expect(within(box(en.catalog.page.vehicles)).getByText('TOYOTA')).toBeDefined();
    expect(within(box(en.catalog.item.history)).getAllByText(/Retail/).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.getByRole('link', { name: en.catalog.page.edit }).getAttribute('href')).toBe(
      '#/catalog/items/i1/edit',
    );
    expect(screen.getByRole('link', { name: en.catalog.page.printLabel }).getAttribute('href')).toBe(
      '#/catalog/labels/items/i1',
    );
  });

  it('shows the cost box only with cost.view, the stock card link only with its permission, Deactivate only with cat.item.edit', async () => {
    const noCost: ItemDetail = { ...DETAIL };
    delete noCost.cost;
    show(
      <ItemPage
        api={
          fakeApi(
            lookups({
              can: {
                editItems: false,
                editPrices: true,
                viewCost: false,
                printLabels: false,
                stockCard: false,
              },
            }),
            { 'GET /api/catalog/items/i1': { status: 200, body: noCost } },
          ).api
        }
        id="i1"
      />,
    );
    expect(await screen.findByRole('region', { name: en.catalog.page.stock })).toBeDefined();
    expect(screen.queryByRole('region', { name: en.catalog.page.cost })).toBeNull();
    expect(screen.queryByRole('link', { name: en.catalog.item.stockCard })).toBeNull();
    expect(screen.queryByRole('button', { name: en.catalog.page.deactivate })).toBeNull();
    expect(screen.queryByRole('link', { name: en.catalog.page.printLabel })).toBeNull();
    expect(screen.getByRole('link', { name: en.catalog.page.edit })).toBeDefined();
  });

  it('Deactivate asks Dormant or Discontinued, says it still sells, and sends the status with the row version', async () => {
    const f = fakeApi(lookups());
    show(<ItemPage api={f.api} id="i1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.catalog.page.deactivate }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Deactivate ABEA001?',
    });
    expect(within(dialog).getByText(en.catalog.deactivate.counter)).toBeDefined();
    expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: /Dormant/ }).checked).toBe(true);
    fireEvent.click(within(dialog).getByRole('radio', { name: /Discontinued/ }));
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: en.catalog.deactivate.action,
      }),
    );
    await waitFor(() =>
      expect(writes(f)).toEqual([
        {
          method: 'PUT',
          path: '/api/catalog/items/i1/status',
          body: { rowVersion: '41', status: 'discontinued' },
        },
      ]),
    );
  });

  it('an item that is not active says since when and by whom; Make active again asks nothing', async () => {
    const f = fakeApi(lookups(), {
      'GET /api/catalog/items/i1': { status: 200, body: INACTIVE },
    });
    show(<ItemPage api={f.api} id="i1" />);
    expect(await screen.findByText(/Dormant since .*2026, by Maria\./)).toBeDefined();
    expect(screen.queryByRole('button', { name: en.catalog.page.deactivate })).toBeNull();
    const again = screen.getAllByRole('button', {
      name: en.catalog.page.activate,
    });
    fireEvent.click(again[0]!);
    await waitFor(() =>
      expect(writes(f)).toEqual([
        {
          method: 'PUT',
          path: '/api/catalog/items/i1/status',
          body: { rowVersion: '41', status: 'active' },
        },
      ]),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('editing an item (W2-24): six sections, one Save', () => {
  it('has the six sections and the column headings; the code is locked and the status is not here', async () => {
    show(<ItemEditScreen api={fakeApi(lookups()).api} id="i1" />);
    for (const s of ['basics', 'description', 'stock', 'prices', 'numbers', 'vehicles'] as const)
      expect(await screen.findByRole('region', { name: en.catalog.form[s] })).toBeDefined();
    const numbers = screen.getByRole('table', {
      name: en.catalog.form.numbers,
    });
    expect(
      within(numbers)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual([en.catalog.item.kind, en.catalog.item.value, '']);
    const vehicles = screen.getByRole('table', {
      name: en.catalog.form.vehicles,
    });
    expect(
      within(vehicles)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual([
      en.catalog.fields.make,
      en.catalog.fields.model,
      en.catalog.fields.yearFrom,
      en.catalog.fields.yearTo,
      en.catalog.fields.note,
      '',
    ]);
    const code = screen.getByLabelText<HTMLInputElement>(/^Code/);
    expect([code.value, code.disabled]).toEqual(['ABEA001', true]);
    expect(screen.getByLabelText<HTMLInputElement>('Number 1').disabled).toBe(true);
    expect(screen.queryByLabelText(en.catalog.fields.status)).toBeNull();
    expect(screen.queryByText(en.catalog.form.unsaved)).toBeNull();
  });

  it("marks the server's problems at their fields and puts focus on the first", async () => {
    const f = fakeApi(lookups(), {
      'PUT /api/catalog/items/i1': {
        status: 400,
        body: {
          error: 'invalid',
          problems: [
            { code: 'barcode_taken', at: 'identifiers.1', item: 'ABEA002' },
            { code: 'year_range', at: 'vehicles.0.yearTo' },
          ],
        },
      },
    });
    show(<ItemEditScreen api={f.api} id="i1" />);
    fireEvent.change(await screen.findByLabelText(en.catalog.fields.spec), {
      target: { value: '20MM' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.save }));
    const number = screen.getByLabelText('Number 2');
    await waitFor(() => expect(document.activeElement).toBe(number));
    expect(number.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Item ABEA002 has this barcode.')).toBeDefined();
    expect(screen.getByLabelText('To year of vehicle 1').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText<HTMLInputElement>(en.catalog.fields.spec).value).toBe('20MM');
  });

  it('checks before it sends: every wrong field at once, focus on the first, nothing sent', async () => {
    const f = fakeApi(lookups());
    show(<ItemEditScreen api={f.api} id="i1" />);
    fireEvent.change(await screen.findByLabelText(/^Name/), {
      target: { value: ' ' },
    });
    fireEvent.change(screen.getByLabelText(en.catalog.fields.minQty), {
      target: { value: 'two' },
    });
    fireEvent.change(screen.getByLabelText('From year of vehicle 1'), {
      target: { value: '2015' },
    });
    fireEvent.change(screen.getByLabelText('Retail'), {
      target: { value: 'x' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.save }));
    const name = screen.getByLabelText(/^Name/);
    await waitFor(() => expect(document.activeElement).toBe(name));
    for (const label of [/^Name/, en.catalog.fields.minQty, 'To year of vehicle 1', 'Retail'])
      expect(screen.getByLabelText(label).getAttribute('aria-invalid')).toBe('true');
    expect(writes(f)).toEqual([]);
  });

  it('a stale save says who saved in between, and keeps what was typed', async () => {
    const f = fakeApi(lookups(), {
      'PUT /api/catalog/items/i1': {
        status: 409,
        body: { error: 'stale', by: 'Maria', at: '2026-11-05T10:05:00.000Z' },
      },
    });
    show(<ItemEditScreen api={f.api} id="i1" />);
    fireEvent.change(await screen.findByLabelText(/^Name/), {
      target: { value: 'BEARING 20MM' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.save }));
    expect(await screen.findByText(/Maria changed this in the meantime/)).toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>(/^Name/).value).toBe('BEARING 20MM');
    expect(screen.getByText(en.catalog.form.unsaved)).toBeDefined();
  });

  it('asks why when a price goes down; saved, it says so and goes back to the item page', async () => {
    const f = fakeApi(lookups());
    show(<ItemEditScreen api={f.api} id="i1" />);
    expect(await screen.findByLabelText('Mechanic')).toBeDefined();
    expect(screen.queryByLabelText(en.catalog.item.reason)).toBeNull();
    fireEvent.change(screen.getByLabelText('Mechanic'), {
      target: { value: '3700' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.save }));
    await waitFor(() =>
      expect(screen.getByLabelText(en.catalog.item.reason).getAttribute('aria-invalid')).toBe('true'),
    );
    expect(writes(f)).toEqual([]);
    await chooseOption(en.catalog.item.reason, en.catalog.reasons.market_price);
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.save }));
    await waitFor(() => expect(window.location.hash).toBe('#/catalog/items/i1'));
    expect(writes(f)).toEqual([
      {
        method: 'PUT',
        path: '/api/catalog/items/i1',
        body: {
          rowVersion: '41',
          details: {
            name: 'ADJUSTER BEARING SALOON',
            categoryId: 'c1',
            unitId: 'u1',
            brandId: 'b1',
            originId: null,
            variant: null,
            spec: null,
            binLocation: null,
            defaultSupplierId: null,
            minQty: null,
            maxQty: null,
            excludeFromReorder: false,
          },
          identifiers: [
            { kind: 'barcode', value: 'ABEA001' },
            { kind: 'oem', value: '16620-22010' },
          ],
          vehicles: [
            {
              makeId: 'm1',
              model: 'COROLLA',
              yearFrom: 2008,
              yearTo: 2014,
              note: null,
            },
          ],
          prices: {
            tiers: { RETAIL: 400000, MECHANIC: 370000, WHOLESALE: 360000 },
            floor: null,
            reason: 'market_price',
            note: null,
          },
        },
      },
    ]);
    expect(await screen.findByText('ABEA001 saved.')).toBeDefined();
  });

  it('sends no prices when none changed, and none for a manager, whose prices section is read-only', async () => {
    const owner = fakeApi(lookups());
    show(<ItemEditScreen api={owner.api} id="i1" />);
    fireEvent.change(await screen.findByLabelText(en.catalog.fields.bin), {
      target: { value: 'R3-07' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.save }));
    await waitFor(() => expect(writes(owner)).toHaveLength(1));
    expect(writes(owner)[0]!.body).not.toHaveProperty('prices');
    cleanup();

    const manager = fakeApi(lookups({ can: MANAGER }), {
      'GET /api/catalog/items/i1': {
        status: 200,
        body: { ...DETAIL, cost: undefined },
      },
    });
    show(<ItemEditScreen api={manager.api} id="i1" />);
    expect(await screen.findByText(en.catalog.item.pricesOwnerOnly)).toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>('Retail').disabled).toBe(true);
    expect(screen.queryByText(en.catalog.cost.average)).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Name/), {
      target: { value: 'X' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.save }));
    await waitFor(() => expect(writes(manager)).toHaveLength(1));
    expect(writes(manager)[0]!.body).not.toHaveProperty('prices');
  });

  it('says Unsaved changes after a change; Cancel then asks first, and without changes it does not', async () => {
    window.location.hash = '#/catalog/items/i1/edit';
    show(<ItemEditScreen api={fakeApi(lookups()).api} id="i1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.catalog.form.cancel }));
    await waitFor(() => expect(window.location.hash).toBe('#/catalog/items/i1'));
    expect(screen.queryByRole('dialog')).toBeNull();

    window.location.hash = '#/catalog/items/i1/edit';
    fireEvent.change(screen.getByLabelText(/^Name/), {
      target: { value: 'CHANGED' },
    });
    expect(screen.getByText(en.catalog.form.unsaved)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.cancel }));
    const ask = await screen.findByRole('dialog', {
      name: en.catalog.form.discardTitle,
    });
    fireEvent.click(within(ask).getByRole('button', { name: en.catalog.form.keep }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.hash).toBe('#/catalog/items/i1/edit');
    expect(screen.getByLabelText<HTMLInputElement>(/^Name/).value).toBe('CHANGED');
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.cancel }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: en.catalog.form.discard,
      }),
    );
    await waitFor(() => expect(window.location.hash).toBe('#/catalog/items/i1'));
  });

  it('going to another address with unsaved changes asks first, and stays until Discard', async () => {
    window.location.hash = '#/catalog/items/i1/edit';
    const Where = () => <output aria-label="screen">{useRoute().screen}</output>;
    show(
      <>
        <Where />
        <ItemEditScreen api={fakeApi(lookups()).api} id="i1" />
      </>,
    );
    fireEvent.change(await screen.findByLabelText(/^Name/), {
      target: { value: 'CHANGED' },
    });
    act(() => {
      window.location.hash = '#/catalog';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    const ask = await screen.findByRole('dialog', {
      name: en.catalog.form.discardTitle,
    });
    expect(window.location.hash).toBe('#/catalog/items/i1/edit');
    expect(screen.getByLabelText('screen').textContent).toBe('itemEdit');
    fireEvent.click(within(ask).getByRole('button', { name: en.catalog.form.discard }));
    await waitFor(() => expect(screen.getByLabelText('screen').textContent).toBe('items'));
  });

  it('a brand not in the list is added from the search: + Add brand "…", then picked', async () => {
    const f = fakeApi(lookups(), {
      'POST /api/catalog/brands': {
        status: 201,
        body: { id: 'b2', name: 'VALEO' },
      },
    });
    show(<ItemEditScreen api={f.api} id="i1" />);
    const brand = await screen.findByRole('combobox', {
      name: en.catalog.fields.brand,
    });
    fireEvent.change(brand, { target: { value: 'chi' } });
    expect(screen.getByRole('option', { name: 'CHINA' })).toBeDefined();
    expect(screen.queryByRole('option', { name: /Add brand/ })).toBeNull();
    fireEvent.change(brand, { target: { value: 'VALEO' } });
    fireEvent.click(screen.getByRole('option', { name: 'Add brand "VALEO"' }));
    await waitFor(() => expect((brand as HTMLInputElement).value).toBe('VALEO'));
    expect(f.calls.find((c) => c.method === 'POST')).toMatchObject({
      path: '/api/catalog/brands',
      body: { name: 'VALEO' },
    });
    expect(screen.queryByRole('button', { name: /^Add a brand/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.save }));
    await waitFor(() => expect(writes(f).find((c) => c.method === 'PUT')).toBeDefined());
    expect(writes(f).find((c) => c.method === 'PUT')!.body).toMatchObject({
      details: { brandId: 'b2' },
    });
  });
});

describe('a new item (W2-24): the same form, every field', () => {
  const fillBasics = async () => {
    fireEvent.change(await screen.findByLabelText(/^Code/), {
      target: { value: ' abea050 ' },
    });
    fireEvent.change(screen.getByLabelText(/^Name/), {
      target: { value: 'ADJUSTER BEARING VITZ' },
    });
    // The category is searched (owner answer 3), and taken with Enter.
    const category = screen.getByRole('combobox', { name: /^Category/ });
    fireEvent.change(category, { target: { value: 'abea' } });
    fireEvent.keyDown(category, { key: 'Enter' });
    await chooseOption(/^Unit/, 'PCS');
  };

  it('has every section; proposes Mechanic and Wholesale; sends the numbers and vehicles with the item', async () => {
    const f = fakeApi(lookups(), {
      'POST /api/catalog/items': { status: 201, body: { id: 'i9' } },
    });
    show(<NewItemScreen api={f.api} />);
    for (const s of ['basics', 'description', 'stock', 'prices', 'numbers', 'vehicles'] as const)
      expect(await screen.findByRole('region', { name: en.catalog.form[s] })).toBeDefined();
    await fillBasics();
    // The item's own barcode is shown as typed, locked.
    expect(screen.getByLabelText<HTMLInputElement>('Number 1').value).toBe('ABEA050');
    fireEvent.change(screen.getByLabelText('Retail'), {
      target: { value: '3950' },
    });
    expect(screen.getByLabelText<HTMLInputElement>('Mechanic').value).toBe('3753');
    expect(screen.getByLabelText<HTMLInputElement>('Wholesale').value).toBe('3555');
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.addNumber }));
    fireEvent.change(screen.getByLabelText('Number 2'), {
      target: { value: '16620-50010' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.addVehicle }));
    const make = screen.getByRole('combobox', { name: 'Make of vehicle 1' });
    fireEvent.change(make, { target: { value: 'toy' } });
    fireEvent.keyDown(make, { key: 'Enter' });
    fireEvent.change(screen.getByLabelText('Model of vehicle 1'), {
      target: { value: 'VITZ' },
    });
    fireEvent.change(screen.getByLabelText('From year of vehicle 1'), {
      target: { value: '2010' },
    });
    fireEvent.change(screen.getByLabelText(en.catalog.fields.bin), {
      target: { value: 'R1-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.create }));
    await waitFor(() => expect(window.location.hash).toBe('#/catalog/items/i9'));
    expect(f.calls.find((c) => c.method === 'POST')!.body).toEqual({
      code: 'ABEA050',
      name: 'ADJUSTER BEARING VITZ',
      categoryId: 'c1',
      unitId: 'u1',
      brandId: null,
      originId: null,
      variant: null,
      spec: null,
      binLocation: 'R1-01',
      defaultSupplierId: null,
      minQty: null,
      maxQty: null,
      excludeFromReorder: false,
      prices: { RETAIL: 395000, MECHANIC: 375300, WHOLESALE: 355500 },
      identifiers: [{ kind: 'oem', value: '16620-50010' }],
      vehicles: [
        {
          makeId: 'm1',
          model: 'VITZ',
          yearFrom: 2010,
          yearTo: null,
          note: null,
        },
      ],
    });
    expect(await screen.findByText('ABEA050 added.')).toBeDefined();
  });

  it('Create and add another: an empty form again, with the same category, brand and unit', async () => {
    window.location.hash = '#/catalog/new';
    const f = fakeApi(lookups(), {
      'POST /api/catalog/items': { status: 201, body: { id: 'i9' } },
    });
    show(<NewItemScreen api={f.api} />);
    await fillBasics();
    const brand = screen.getByRole('combobox', {
      name: en.catalog.fields.brand,
    });
    fireEvent.change(brand, { target: { value: 'chi' } });
    fireEvent.keyDown(brand, { key: 'Enter' });
    fireEvent.change(screen.getByLabelText('Retail'), {
      target: { value: '100' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.createAnother }));
    expect(await screen.findByText('ABEA050 added.')).toBeDefined();
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>(/^Code/).value).toBe(''));
    expect(window.location.hash).toBe('#/catalog/new');
    expect(screen.getByLabelText<HTMLInputElement>(/^Name/).value).toBe('');
    expect(screen.getByLabelText<HTMLInputElement>('Retail').value).toBe('');
    expect(screen.getByRole<HTMLInputElement>('combobox', { name: /^Category/ }).value).toMatch(/ABEA/);
    expect(
      screen.getByRole<HTMLInputElement>('combobox', {
        name: en.catalog.fields.brand,
      }).value,
    ).toBe('CHINA');
    expect(screen.getByRole('combobox', { name: /^Unit/ }).textContent).toContain('PCS');
    expect(screen.queryByText(en.catalog.form.unsaved)).toBeNull();
  });

  it('marks every wrong field at once and puts focus on the first; sends nothing (owner answer 6)', async () => {
    const f = fakeApi(lookups());
    show(<NewItemScreen api={f.api} />);
    fireEvent.change(await screen.findByLabelText('Retail'), {
      target: { value: 'abc' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.create }));
    const code = screen.getByLabelText(/^Code/);
    await waitFor(() => expect(document.activeElement).toBe(code));
    for (const label of [/^Code/, /^Name/, /^Category/, /^Unit/, 'Retail'])
      expect(screen.getByLabelText(label).getAttribute('aria-invalid')).toBe('true');
    expect(writes(f)).toEqual([]);
  });

  it("puts the server's problems at their fields; one with no field is a toast", async () => {
    const f = fakeApi(lookups(), {
      'POST /api/catalog/items': {
        status: 400,
        body: {
          error: 'invalid',
          problems: [
            { code: 'code_taken', at: 'code' },
            { code: 'something_new', at: 'elsewhere' },
          ],
        },
      },
    });
    show(<NewItemScreen api={f.api} />);
    await fillBasics();
    fireEvent.change(screen.getByLabelText('Retail'), {
      target: { value: '100' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.create }));
    const code = screen.getByLabelText(/^Code/);
    await waitFor(() => expect(code.getAttribute('aria-invalid')).toBe('true'));
    expect(screen.getByText(en.catalog.errors.code_taken)).toBeDefined();
    expect(await screen.findByText('something_new')).toBeDefined();
  });

  it('a manager adds one without prices', async () => {
    show(<NewItemScreen api={fakeApi(lookups({ can: MANAGER })).api} />);
    expect(await screen.findByText(en.catalog.newItem.ownerPrices)).toBeDefined();
    expect(screen.queryByLabelText('Retail')).toBeNull();
  });
});
describe('the size (W2-25, D-137): picked from the sizes in use, kept as text', () => {
  const SIZES = { sizes: ['FRONT', 'R/H', 'REAR'] };
  const sized = (variant: string) => ({
    'GET /api/catalog/items/i1': { status: 200, body: { ...DETAIL, item: { ...DETAIL.item, variant } } },
  });
  const sentVariant = async (f: ReturnType<typeof fakeApi>) => {
    fireEvent.click(screen.getByRole('button', { name: en.catalog.form.save }));
    await waitFor(() => expect(writes(f).find((c) => c.method === 'PUT')).toBeDefined());
    return (writes(f).find((c) => c.method === 'PUT')!.body as { details: { variant: string | null } })
      .details.variant;
  };

  it('is labelled Size on the item page', async () => {
    show(<ItemPage api={fakeApi(lookups(SIZES), sized('FRONT')).api} id="i1" />);
    const details = await screen.findByRole('region', { name: en.catalog.page.details });
    const term = within(details).getByText(en.catalog.fields.variant);
    expect(en.catalog.fields.variant).toBe('Size');
    expect(term.nextElementSibling?.textContent).toBe('FRONT');
  });

  it('typing "fr" offers FRONT; picked, the item is saved with it', async () => {
    const f = fakeApi(lookups(SIZES));
    show(<ItemEditScreen api={f.api} id="i1" />);
    const size = await screen.findByRole('combobox', { name: en.catalog.fields.variant });
    fireEvent.change(size, { target: { value: 'fr' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent?.trim())).toEqual(['FRONT']);
    fireEvent.keyDown(size, { key: 'Enter' });
    await waitFor(() => expect((size as HTMLInputElement).value).toBe('FRONT'));
    expect(await sentVariant(f)).toBe('FRONT');
  });

  it('a size no item has yet is added from the search: + Add size "UPPER", with nothing else sent', async () => {
    const f = fakeApi(lookups(SIZES));
    show(<ItemEditScreen api={f.api} id="i1" />);
    const size = await screen.findByRole('combobox', { name: en.catalog.fields.variant });
    fireEvent.change(size, { target: { value: 'UPPER' } });
    fireEvent.click(screen.getByRole('option', { name: 'Add size "UPPER"' }));
    await waitFor(() => expect((size as HTMLInputElement).value).toBe('UPPER'));
    expect(writes(f)).toEqual([]);
    expect(await sentVariant(f)).toBe('UPPER');
  });

  it('can be cleared: the item is saved with no size', async () => {
    const f = fakeApi(lookups(SIZES), sized('REAR'));
    show(<ItemEditScreen api={f.api} id="i1" />);
    const size = await screen.findByRole('combobox', { name: en.catalog.fields.variant });
    await waitFor(() => expect((size as HTMLInputElement).value).toBe('REAR'));
    fireEvent.change(size, { target: { value: '' } });
    expect(await sentVariant(f)).toBeNull();
  });

  it('an item keeps a size that is not in the list, and saves it unchanged', async () => {
    const f = fakeApi(lookups(SIZES), sized('UPPER R/H'));
    show(<ItemEditScreen api={f.api} id="i1" />);
    const size = await screen.findByRole('combobox', { name: en.catalog.fields.variant });
    await waitFor(() => expect((size as HTMLInputElement).value).toBe('UPPER R/H'));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'BEARING' } });
    expect(await sentVariant(f)).toBe('UPPER R/H');
  });
});

describe('the categories (W1-15; W2-55, D-166)', () => {
  const c = en.catalog.categories;
  const TWO: Partial<CatalogLookups> = {
    categories: [
      ...lookups().categories,
      { id: 'c2', code: 'BLJT', name: 'BALL JOINT', parentId: null, floorMarginBp: null, rowVersion: '9' },
    ],
  };
  const manager = { can: { ...lookups().can, editPrices: false } };
  const box = (dialog: HTMLElement, name: string) =>
    within(dialog).getByRole<HTMLInputElement>('textbox', { name: new RegExp(`^${name}`) });
  const type = (dialog: HTMLElement, name: string, value: string) =>
    fireEvent.change(box(dialog, name), { target: { value } });
  const press = (dialog: HTMLElement, name: string) =>
    fireEvent.click(within(dialog).getByRole('button', { name }));
  const openNew = async () => {
    fireEvent.click(await screen.findByRole('button', { name: c.new }));
    return screen.findByRole('dialog', { name: c.new });
  };
  const openEdit = async (code: string) => {
    fireEvent.click(await screen.findByRole('button', { name: c.editOf.replace('{{code}}', code) }));
    return screen.findByRole('dialog', { name: c.editTitle });
  };

  it('lists code, name and margin as text, with the count; the search finds by code or name', async () => {
    show(<CategoriesScreen api={fakeApi(lookups(TWO)).api} />);
    const row = await screen.findByRole('row', { name: /ABEA/ });
    expect(
      within(row)
        .getAllByRole('cell')
        .slice(0, 3)
        .map((x) => x.textContent),
    ).toEqual(['ABEA', 'Adjuster bearings', '5 %']);
    expect(within(screen.getByRole('row', { name: /BLJT/ })).getByText('—')).toBeDefined();
    expect(within(screen.getByRole('table')).queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('row', { name: /^Categories ?2$/ })).toBeDefined();

    const search = screen.getByRole('searchbox', { name: c.search });
    fireEvent.change(search, { target: { value: 'joint ball' } });
    expect(screen.queryByRole('row', { name: /ABEA/ })).toBeNull();
    expect(screen.getByRole('row', { name: /BLJT/ })).toBeDefined();
    fireEvent.change(search, { target: { value: 'abea' } });
    expect(screen.queryByRole('row', { name: /BLJT/ })).toBeNull();
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText(c.noMatch)).toBeDefined();
  });

  it('adds one: the code upper-cased, 5 % to start with, then the list again and a toast', async () => {
    const f = fakeApi(lookups(TWO), {
      'POST /api/catalog/categories': { status: 201, body: { id: 'c3', code: 'DCAM', name: 'DASH CAMERA' } },
    });
    show(<CategoriesScreen api={f.api} />);
    const dialog = await openNew();
    expect(box(dialog, c.margin).value).toBe('5');
    type(dialog, 'Code', ' dcam ');
    type(dialog, 'Name', 'DASH  CAMERA');
    type(dialog, c.margin, '7.5');
    press(dialog, c.add);
    expect(await screen.findByText('DCAM DASH CAMERA added.')).toBeDefined();
    expect(writes(f)).toEqual([
      {
        method: 'POST',
        path: '/api/catalog/categories',
        body: { code: 'DCAM', name: 'DASH CAMERA', floorMarginBp: 750 },
      },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() =>
      expect(f.calls.filter((x) => x.path === '/api/catalog/lookups').length).toBeGreaterThan(1),
    );
  });

  it('the owner’s New window is only its fields: no explanations (owner, 2026-12-22)', async () => {
    show(<CategoriesScreen api={fakeApi(lookups(TWO)).api} />);
    expect(await screen.findByText('What kind of part an item is.')).toBeDefined();
    const dialog = await openNew();
    expect(dialog.getAttribute('aria-describedby')).toBeNull();
    for (const name of ['Code', 'Name', c.margin])
      expect(box(dialog, name).getAttribute('aria-describedby')).toBeNull();
    expect(dialog.querySelectorAll('p')).toHaveLength(0);
  });

  it('says each problem at its field before anything is sent', async () => {
    const f = fakeApi(lookups(TWO));
    show(<CategoriesScreen api={f.api} />);
    const dialog = await openNew();
    type(dialog, c.margin, '101');
    press(dialog, c.add);
    expect(within(dialog).getByText('Type a code.')).toBeDefined();
    expect(within(dialog).getByText('Type a name.')).toBeDefined();
    expect(within(dialog).getByText('Type a percentage from 0 to 100.')).toBeDefined();
    expect(document.activeElement).toBe(box(dialog, 'Code'));
    type(dialog, 'Code', 'dash cameras');
    expect(within(dialog).queryByText('Type a code.')).toBeNull();
    press(dialog, c.add);
    expect(within(dialog).getByText(en.catalog.problems.category_code_format)).toBeDefined();
    expect(writes(f)).toEqual([]);
  });

  it('a code or name already there is said at its field, from the server', async () => {
    const f = fakeApi(lookups(TWO), {
      'POST /api/catalog/categories': {
        status: 400,
        body: {
          error: 'invalid',
          problems: [
            { code: 'category_code_taken', at: 'code', category: { code: 'BLJT', name: 'BALL JOINT' } },
            { code: 'category_name_taken', at: 'name', category: { code: 'BLJT', name: 'BALL JOINT' } },
          ],
        },
      },
    });
    show(<CategoriesScreen api={f.api} />);
    const dialog = await openNew();
    type(dialog, 'Code', 'bljt');
    type(dialog, 'Name', 'Ball Joint');
    press(dialog, c.add);
    expect(await within(dialog).findByText('BLJT is already BALL JOINT.')).toBeDefined();
    expect(
      within(dialog).getByText('There is already a category with this name: BLJT BALL JOINT.'),
    ).toBeDefined();
    expect(box(dialog, 'Name').getAttribute('aria-invalid')).toBe('true');
  });

  it('edits the margin alone: the code locked, only the margin sent, and its floors follow', async () => {
    const f = fakeApi(lookups());
    show(<CategoriesScreen api={f.api} />);
    const dialog = await openEdit('ABEA');
    expect(box(dialog, 'Code').disabled).toBe(true);
    expect(box(dialog, 'Code').value).toBe('ABEA');
    type(dialog, c.margin, '7.5');
    press(dialog, c.save);
    expect(await screen.findByText('ABEA saved. Its floors follow the new margin.')).toBeDefined();
    expect(writes(f)).toEqual([
      {
        method: 'PATCH',
        path: '/api/catalog/categories/c1',
        body: { rowVersion: '7', floorMarginBp: 750 },
      },
    ]);
  });

  it('a manager renames one and adds one, with the margin greyed out and never sent', async () => {
    const f = fakeApi(lookups(manager), {
      'POST /api/catalog/categories': { status: 201, body: { id: 'c3', code: 'DCAM', name: 'DASH CAMERA' } },
    });
    show(<CategoriesScreen api={f.api} />);
    const edit = await openEdit('ABEA');
    expect(box(edit, c.margin).disabled).toBe(true);
    expect(within(edit).getByText(c.marginOwner)).toBeDefined();
    type(edit, 'Name', 'ADJUSTER BEARINGS');
    press(edit, c.save);
    expect(await screen.findByText('ABEA saved.')).toBeDefined();
    const add = await openNew();
    expect(box(add, c.margin).disabled).toBe(true);
    type(add, 'Code', 'dcam');
    type(add, 'Name', 'DASH CAMERA');
    press(add, c.add);
    expect(await screen.findByText('DCAM DASH CAMERA added.')).toBeDefined();
    expect(writes(f).map((x) => x.body)).toEqual([
      { rowVersion: '7', name: 'ADJUSTER BEARINGS' },
      { code: 'DCAM', name: 'DASH CAMERA' },
    ]);
  });

  it('a stale save keeps the window and says who changed it; a save of nothing sends nothing', async () => {
    const f = fakeApi(lookups(), {
      'PATCH /api/catalog/categories/c1': { status: 409, body: { error: 'stale', by: 'Maria' } },
    });
    show(<CategoriesScreen api={f.api} />);
    const dialog = await openEdit('ABEA');
    type(dialog, 'Name', 'BEARINGS');
    press(dialog, c.save);
    expect(await screen.findByText(/^Maria changed this/)).toBeDefined();
    expect(box(dialog, 'Name').value).toBe('BEARINGS');
    type(dialog, 'Name', 'Adjuster bearings');
    press(dialog, c.save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(f)).toHaveLength(1);
  });

  it('without cat.item.edit there is no New category, and the name is locked', async () => {
    show(<CategoriesScreen api={fakeApi(lookups({ can: { ...lookups().can, editItems: false } })).api} />);
    const dialog = await openEdit('ABEA');
    expect(box(dialog, 'Name').disabled).toBe(true);
    expect(box(dialog, c.margin).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: c.new })).toBeNull();
  });
});

describe('a category added from the item form (W2-55, D-166)', () => {
  const c = en.catalog.categories;
  const start = async (answers: Parameters<typeof fakeApi>[1] = {}) => {
    const f = fakeApi(lookups(), answers);
    show(<NewItemScreen api={f.api} />);
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: 'DASH CAMERA 1080P' } });
    const category = screen.getByRole<HTMLInputElement>('combobox', { name: /^Category/ });
    fireEvent.change(category, { target: { value: 'dash camera' } });
    fireEvent.click(screen.getByRole('option', { name: 'Add category "dash camera"' }));
    return { f, category, dialog: await screen.findByRole('dialog', { name: c.new }) };
  };
  const inDialog = (dialog: HTMLElement, name: RegExp) =>
    within(dialog).getByRole<HTMLInputElement>('textbox', { name });

  it('opens the window with the name, then picks it; the item is not saved and keeps what was typed', async () => {
    const { f, category, dialog } = await start({
      'POST /api/catalog/categories': { status: 201, body: { id: 'c3', code: 'DCAM', name: 'DASH CAMERA' } },
    });
    expect(inDialog(dialog, /^Name/).value).toBe('dash camera');
    fireEvent.change(inDialog(dialog, /^Code/), { target: { value: 'dcam' } });
    // The window's own form, submitted: the item's form around the picker must not hear it.
    fireEvent.submit(inDialog(dialog, /^Code/).closest('form')!);
    expect(await screen.findByText('DCAM DASH CAMERA added.')).toBeDefined();
    await waitFor(() => expect(category.value).toBe('DCAM · DASH CAMERA'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(f).map((x) => x.path)).toEqual(['/api/catalog/categories']);
    expect(screen.queryByText('Type a code.')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>(/^Name/).value).toBe('DASH CAMERA 1080P');
  });

  it('Cancel keeps the typed text and picks nothing', async () => {
    const { f, category, dialog } = await start();
    fireEvent.click(within(dialog).getByRole('button', { name: en.app.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(category.value).toBe('dash camera');
    expect(writes(f)).toEqual([]);
  });

  it('is not offered while the search still finds a category', async () => {
    show(<NewItemScreen api={fakeApi(lookups()).api} />);
    const category = await screen.findByRole('combobox', { name: /^Category/ });
    fireEvent.change(category, { target: { value: 'bear' } });
    expect(screen.getByRole('option', { name: /ABEA/ })).toBeDefined();
    expect(screen.queryByRole('option', { name: /Add category/ })).toBeNull();
  });
});

describe('field values', () => {
  it('quantities in thousandths and margins in basis points, exactly', () => {
    expect([qtyText(2500), qtyText(2000), qtyText(125), qtyText(null)]).toEqual(['2.5', '2', '0.125', '']);
    expect([qtyValue('2.5'), qtyValue(''), qtyValue('x')]).toEqual([2500, null, undefined]);
    expect([
      percentText(500),
      percentText(250),
      percentValue('7.5'),
      percentValue('101'),
      percentValue(''),
    ]).toEqual(['5', '2.5', 750, undefined, null]);
  });
});
