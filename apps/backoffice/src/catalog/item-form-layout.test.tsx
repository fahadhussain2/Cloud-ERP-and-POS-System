import type { CatalogLookups, ItemDetail } from '@erp/contracts';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, expect, it } from 'vitest';

import type { Api } from '../api';
import { App } from '../App';
import { i18n } from '../i18n';
import en from '../locales/en.json';

// Two layout bugs on the item form (W2-24), found by the owner on staging, 2026-12-04:
// - the make list cut off: the vehicles table scrolls sideways on a narrow window, and a box that scrolls cuts off
//   whatever sticks out of it, so the list of makes drawn inside it showed only a sliver. It is drawn over the page
//   instead, as the item lines of a receipt are (SearchBox `floating="page"`);
// - the fields of a line out of step: the shared table cell centres its content (`align-middle`), which beats the
//   line's `align-top`, so a note under one field (the item's own barcode, a year's problem) pushed the others down.

const OWNER = {
  tenantId: '0190a0b0-0000-7000-8000-000000000001',
  user: { id: 'o1', username: 'owner', fullName: 'Owner' },
  permissions: ['cat.item.edit', 'cat.price.edit', 'cost.view'],
  limits: { maxDiscountBp: 10000, voidWindow: 'same_day' },
  mustChangePassword: false,
};

const LOOKUPS: CatalogLookups = {
  categories: [
    { id: 'c1', code: 'AFLT', name: 'Air filters', parentId: null, floorMarginBp: 500, rowVersion: '7' },
  ],
  units: [{ id: 'u1', code: 'PCS', name: 'Pieces', allowsFraction: false }],
  brands: [],
  origins: [],
  sizes: [],
  makes: [
    { id: 'm1', name: 'TOYOTA' },
    { id: 'm2', name: 'SUZUKI' },
  ],
  tiers: [{ id: 't1', code: 'RETAIL', name: 'Retail' }],
  suppliers: [],
  live: true,
  money: { locale: 'en-PK', currency: 'PKR', minorUnits: 2 },
  can: { editItems: true, editPrices: true, viewCost: true, printLabels: true, stockCard: true },
};

const DETAIL: ItemDetail = {
  item: {
    id: 'i1',
    code: 'AFLT001',
    name: 'AIR FILTER COROLLA',
    categoryId: 'c1',
    unitId: 'u1',
    brandId: null,
    originId: null,
    variant: null,
    spec: null,
    binLocation: null,
    defaultSupplierId: null,
    minQty: null,
    maxQty: null,
    excludeFromReorder: false,
    status: 'active',
    rowVersion: '9',
    updatedAt: '2026-11-05T10:00:00.000Z',
    updatedBy: 'Owner',
  },
  identifiers: [{ kind: 'barcode', value: 'AFLT001', isPrimary: true }],
  vehicles: [],
  prices: { RETAIL: 140000 },
  floor: { own: null, fromCost: null, effective: 140000, source: 'list' },
  stock: { locations: [], total: 0, level: 'out' },
  statusSince: null,
  history: [],
};

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

const api: Api = (method, path) => {
  const key = `${method} ${path.split('?')[0]}`;
  if (key === 'GET /api/auth/me') return Promise.resolve({ status: 200, body: OWNER });
  if (key === 'GET /api/catalog/lookups') return Promise.resolve({ status: 200, body: LOOKUPS });
  if (key === 'GET /api/catalog/items/i1') return Promise.resolve({ status: 200, body: DETAIL });
  return Promise.resolve({ status: 404, body: { error: 'not_found' } });
};

const openEdit = async () => {
  window.location.hash = '#/catalog/items/i1/edit';
  render(
    <I18nextProvider i18n={i18n}>
      <App api={api} />
    </I18nextProvider>,
  );
  await screen.findByRole('button', { name: en.catalog.form.addVehicle });
};

it('the list of makes is drawn over the page, not inside the vehicles table that scrolls', async () => {
  await openEdit();
  fireEvent.click(screen.getByRole('button', { name: en.catalog.form.addVehicle }));
  const make = en.catalog.form.makeOf.replace('{{n}}', '1');
  fireEvent.change(screen.getByRole('combobox', { name: make }), { target: { value: 't' } });

  const list = await screen.findByRole('listbox', { name: make });
  expect(within(list).getByRole('option', { name: 'TOYOTA' })).toBeDefined();
  const vehicles = screen.getByRole('region', { name: en.catalog.form.vehicles });
  expect(vehicles.contains(list)).toBe(false);
});

it('every field of a number or vehicle line starts at the top, so a note under one does not push the others down', async () => {
  await openEdit();
  fireEvent.click(screen.getByRole('button', { name: en.catalog.form.addVehicle }));
  for (const name of [en.catalog.form.numbers, en.catalog.form.vehicles]) {
    const lines = within(screen.getByRole('table', { name })).getAllByRole('row').slice(1);
    expect(lines.length).toBeGreaterThan(0);
    for (const cell of lines.flatMap((l) => within(l).getAllByRole('cell'))) {
      expect(cell.className).toContain('align-top');
      expect(cell.className).not.toContain('align-middle');
    }
  }
});
