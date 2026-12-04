import type { CatalogLookups, ItemDetail } from '@erp/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, expect, it } from 'vitest';

import type { Api } from '../api';
import { App } from '../App';
import { i18n } from '../i18n';
import en from '../locales/en.json';

// The lost edit (W2-24, D-136), locked while it is fixed: each part of the item saved on its own and moved the item's
// row version on, and every part was redrawn from it, so what was typed in another part and not saved was lost
// without a word. Change the name and the Retail price, press Save: one request carries both.

const OWNER = {
  tenantId: '0190a0b0-0000-7000-8000-000000000001',
  user: { id: 'o1', username: 'owner', fullName: 'Owner' },
  permissions: ['cat.item.edit', 'cat.price.edit', 'cost.view'],
  limits: { maxDiscountBp: 10000, voidWindow: 'same_day' },
  mustChangePassword: false,
};

const LOOKUPS: CatalogLookups = {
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
  sizes: [],
  makes: [{ id: 'm1', name: 'TOYOTA' }],
  tiers: [
    { id: 't1', code: 'RETAIL', name: 'Retail' },
    { id: 't2', code: 'MECHANIC', name: 'Mechanic' },
    { id: 't3', code: 'WHOLESALE', name: 'Wholesale' },
  ],
  suppliers: [],
  live: true,
  money: { locale: 'en-PK', currency: 'PKR', minorUnits: 2 },
  can: { editItems: true, editPrices: true, viewCost: true, printLabels: true, stockCard: true },
};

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
  identifiers: [{ kind: 'barcode', value: 'ABEA001', isPrimary: true }],
  vehicles: [],
  prices: { RETAIL: 400000, MECHANIC: 380000, WHOLESALE: 360000 },
  floor: { own: null, fromCost: 315000, effective: 315000, source: 'cost' },
  stock: { locations: [{ id: 'l1', name: 'Shop', qty: 2000 }], total: 2000, level: 'ok' },
  statusSince: null,
  history: [],
};

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

it('change the name and the Retail price, press Save: one request carries both', async () => {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path.split('?')[0]}`;
    if (key === 'GET /api/auth/me') return Promise.resolve({ status: 200, body: OWNER });
    if (key === 'GET /api/catalog/lookups') return Promise.resolve({ status: 200, body: LOOKUPS });
    if (key === 'GET /api/catalog/items/i1') return Promise.resolve({ status: 200, body: DETAIL });
    if (method === 'GET') return Promise.resolve({ status: 404, body: { error: 'not_found' } });
    return Promise.resolve({ status: 200, body: { rowVersion: '42', warnings: [] } });
  };
  window.location.hash = '#/catalog/items/i1/edit';
  render(
    <I18nextProvider i18n={i18n}>
      <App api={api} />
    </I18nextProvider>,
  );

  fireEvent.change(await screen.findByLabelText(en.catalog.fields.name), {
    target: { value: 'ADJUSTER BEARING SALOON 20MM' },
  });
  fireEvent.change(screen.getByLabelText('Retail'), { target: { value: '4200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  await waitFor(() => expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(1));
  const [saved] = calls.filter((c) => c.method !== 'GET');
  expect(saved).toMatchObject({
    method: 'PUT',
    path: '/api/catalog/items/i1',
    body: {
      rowVersion: '41',
      details: { name: 'ADJUSTER BEARING SALOON 20MM' },
      prices: { tiers: { RETAIL: 420000 } },
    },
  });
});
