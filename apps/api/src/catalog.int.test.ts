import type { ItemDetail } from '@erp/contracts';
import { withTenant } from '@erp/db';
import { createTenant, createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import { money, qty, ROLE_TEMPLATES, type RoleTemplateKey } from '@erp/domain';
import { writeFloors } from '@erp/posting';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { hashPassword } from './auth/password';

// Catalog maintenance in the back office (W1-15 plan; CAT-01…CAT-05, CAT-07): search, item details, codes,
// vehicle tags, prices and floors with their history, new items, the category margin. Under RLS, with the
// permissions (only the owner prices, owner answer 3) and row versions. W2-24 (D-136): the whole item in one Save,
// every problem at its place; the status only by Deactivate, with since when; a new item with its numbers and
// vehicles.

const SHOP = 'catalog-shop';
const OTHER = 'catalog-other';
const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';

let db: TestDatabase;
let pool: pg.Pool;
let admin: pg.Client;
let tenant: string;
let other: string;
let items: Record<string, string>;
let otherItem: string;
let unitPcs: string;
let unitLitre: string;
let categoryAbea: string;
let categoryOils: string;
let toyota: string;
const cookies: Record<string, string> = {};
const app = () => buildApp({ pool, now: () => new Date() });

async function addUser(username: string, template: RoleTemplateKey, tenantId = tenant) {
  const hash = await hashPassword(PASSWORD);
  await withTenant(pool, { tenantId }, async (_db, c) => {
    const role = await c.query<{ id: string }>(
      `INSERT INTO erp.roles (tenant_id, name, template_key, permissions, limits) VALUES ($1, $2, NULL, $3, $4)
       RETURNING id`,
      [tenantId, `${username} role`, ROLE_TEMPLATES[template].permissions, ROLE_TEMPLATES[template].limits],
    );
    const user = await c.query<{ id: string }>(
      `INSERT INTO erp.users (tenant_id, username, full_name, password_hash) VALUES ($1, $2, initcap($2), $3)
       RETURNING id`,
      [tenantId, username, hash],
    );
    await c.query('INSERT INTO erp.user_roles (tenant_id, user_id, role_id) VALUES ($1, $2, $3)', [
      tenantId,
      user.rows[0]!.id,
      role.rows[0]!.id,
    ]);
  });
}

const send = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, who: string | null, payload?: unknown) =>
  app().inject({
    method,
    url,
    headers: { origin: ORIGIN, host: HOST },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    ...(who ? { cookies: { erp_session: cookies[who]! } } : {}),
  });

async function login(username: string, shop = SHOP) {
  const res = await send('POST', '/api/auth/login', null, { tenantCode: shop, username, password: PASSWORD });
  const c = res.cookies.find((x) => x.name === 'erp_session')?.value;
  if (!c) throw new Error(`login failed for ${username}: ${res.body}`);
  cookies[username] = c;
}

type Detail = {
  item: { id: string; code: string; name: string; rowVersion: string; status: string };
  identifiers: { kind: string; value: string }[];
  vehicles: { makeId: string | null; model: string | null; yearFrom: number | null; yearTo: number | null }[];
  prices: Record<string, number | null>;
  floor: { own: number | null; fromCost: number | null; effective: number | null; source: string };
  cost?: { avgCost: number | null; lastCost: number | null };
  history: { target: string; old: number | null; new: number | null; reason: string | null; by: string }[];
};
const detail = async (id: string, who = 'owner') =>
  (await send('GET', `/api/catalog/items/${id}`, who)).json<Detail>();
const full = async (id: string) =>
  (await send('GET', `/api/catalog/items/${id}`, 'owner')).json<ItemDetail>();
/** The save the form sends for the item as it is. */
const asIs = (d: ItemDetail) => {
  const { item: i } = d;
  return {
    rowVersion: i.rowVersion,
    details: {
      name: i.name,
      categoryId: i.categoryId,
      unitId: i.unitId,
      brandId: i.brandId,
      originId: i.originId,
      variant: i.variant,
      spec: i.spec,
      binLocation: i.binLocation,
      defaultSupplierId: i.defaultSupplierId,
      minQty: i.minQty,
      maxQty: i.maxQty,
      excludeFromReorder: i.excludeFromReorder,
    },
    identifiers: d.identifiers.map(({ kind, value }) => ({ kind, value })),
    vehicles: d.vehicles,
  };
};
type Category = { id: string; code: string; name: string; floorMarginBp: number | null; rowVersion: string };
const categoryOf = async (code: string) =>
  (await send('GET', '/api/catalog/lookups', 'owner'))
    .json<{ categories: Category[] }>()
    .categories.find((c) => c.code === code)!;
const save = (id: string, who: string, body: unknown) => send('PUT', `/api/catalog/items/${id}`, who, body);
const q = async <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
  (await admin.query<T>(sql, params)).rows;

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  admin = new pg.Client({ connectionString: db.adminUrl });
  await admin.connect();
  tenant = await createTenant(db.ownerUrl, 'Catalog Shop', SHOP);
  other = await createTenant(db.ownerUrl, 'Other Shop', OTHER);
  items = await withTenant(pool, { tenantId: tenant }, async (_db, c) => {
    const ids = await seedCatalog(c, tenant, [
      {
        code: 'ABEA001',
        name: 'ADJUSTER BEARING SALOON',
        category: 'ABEA',
        brand: 'CHINA',
        oem: ['16620-22010'],
        vehicles: [{ make: 'TOYOTA', model: 'COROLLA', from: 2008, to: 2014 }],
        prices: { RETAIL: 400000, MECHANIC: 380000, WHOLESALE: 360000 },
      },
      { code: 'ABEA002', name: 'ADJUSTER BEARING EVERY', category: 'ABEA', prices: { RETAIL: 150000 } },
      {
        code: 'OIL050',
        name: 'ENGINE OIL 4L',
        category: 'OILS',
        unit: 'LITRE',
        fractional: true,
        prices: { RETAIL: 650000 },
      },
    ]);
    await c.query(
      `UPDATE erp.categories SET pricing_rule = '{"floor_min_margin_bp": 500}' WHERE code = 'ABEA'`,
    );
    return ids;
  });
  otherItem = (
    await withTenant(pool, { tenantId: other }, (_db, c) =>
      seedCatalog(c, other, [
        { code: 'ZZZ001', name: 'OTHER SHOP ITEM', category: 'ZZZ', prices: { RETAIL: 100 } },
      ]),
    )
  )['ZZZ001']!;
  [unitPcs, unitLitre, categoryAbea, categoryOils] = await withTenant(
    pool,
    { tenantId: tenant },
    async (_db, c) => [
      (await c.query<{ id: string }>("SELECT id FROM erp.units WHERE code = 'PCS'")).rows[0]!.id,
      (await c.query<{ id: string }>("SELECT id FROM erp.units WHERE code = 'LITRE'")).rows[0]!.id,
      (await c.query<{ id: string }>("SELECT id FROM erp.categories WHERE code = 'ABEA'")).rows[0]!.id,
      (await c.query<{ id: string }>("SELECT id FROM erp.categories WHERE code = 'OILS'")).rows[0]!.id,
    ],
  );
  toyota = (
    await withTenant(pool, { tenantId: tenant }, (_db, c) =>
      c.query<{ id: string }>("SELECT id FROM erp.vehicle_makes WHERE name = 'TOYOTA'"),
    )
  ).rows[0]!.id;
  // ABEA001 has a cost: its floor from cost is 3,000 + 5 % = 3,150 (W1-14). The posting layer writes these.
  await admin.query(
    `INSERT INTO erp.item_costs (tenant_id, item_id, avg_cost, on_hand, last_cost) VALUES ($1, $2, 300000, 4, 310000)`,
    [tenant, items['ABEA001']],
  );
  await admin.query(`INSERT INTO erp.item_floors (tenant_id, item_id, floor) VALUES ($1, $2, 315000)`, [
    tenant,
    items['ABEA001'],
  ]);
  await addUser('owner', 'owner');
  await addUser('maria', 'manager');
  await addUser('pervez', 'purchaser');
  await addUser('sara', 'salesman');
  await addUser('otto', 'owner', other);
  for (const u of ['owner', 'maria', 'pervez', 'sara']) await login(u);
  await login('otto', OTHER);
});

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await db?.drop();
});

describe('the item list', () => {
  it('finds items by code, by name words in any order, and by an OEM number typed with or without dashes', async () => {
    const codes = async (text: string) =>
      (await send('GET', `/api/catalog/items?q=${encodeURIComponent(text)}`, 'owner'))
        .json<{ items: { code: string }[]; total: number }>()
        .items.map((i) => i.code);
    expect(await codes('abea001')).toEqual(['ABEA001']);
    expect(await codes('bearing saloon')).toEqual(['ABEA001']);
    expect(await codes('saloon bearing')).toEqual(['ABEA001']);
    expect(await codes('1662022010')).toEqual(['ABEA001']);
    expect(await codes('16620-22010')).toEqual(['ABEA001']);
    expect(await codes('bearing')).toEqual(['ABEA001', 'ABEA002']);
    expect(await codes('')).toEqual(['ABEA001', 'ABEA002', 'OIL050']);
  });

  it('filters by category and pages', async () => {
    const res = await send('GET', `/api/catalog/items?category=${categoryOils}`, 'owner');
    expect(res.json<{ items: { code: string }[] }>().items.map((i) => i.code)).toEqual(['OIL050']);
    const page = await send('GET', '/api/catalog/items?pageSize=2&page=2', 'owner');
    expect(page.json<{ items: { code: string }[]; total: number }>()).toMatchObject({
      total: 3,
      items: [{ code: 'OIL050' }],
    });
  });

  it("is refused without a catalog permission, and never shows another shop's items", async () => {
    expect((await send('GET', '/api/catalog/items', 'sara')).statusCode).toBe(403);
    expect((await send('GET', `/api/catalog/items/${otherItem}`, 'owner')).statusCode).toBe(404);
    const theirs = await send('GET', '/api/catalog/items', 'otto');
    expect(theirs.json<{ items: { code: string }[] }>().items.map((i) => i.code)).toEqual(['ZZZ001']);
  });
});

describe('an item', () => {
  it('shows its details, codes, vehicles, prices, the floor it gets on the counter and, for the owner, its cost', async () => {
    const d = await detail(items['ABEA001']!);
    expect(d.item).toMatchObject({ code: 'ABEA001', name: 'ADJUSTER BEARING SALOON', status: 'active' });
    expect(d.identifiers).toEqual(
      expect.arrayContaining([
        { kind: 'barcode', value: 'ABEA001', isPrimary: expect.any(Boolean) as boolean },
        expect.objectContaining({ kind: 'oem', value: '16620-22010' }),
      ]),
    );
    expect(d.vehicles).toEqual([expect.objectContaining({ model: 'COROLLA', yearFrom: 2008, yearTo: 2014 })]);
    expect(d.prices).toEqual({ RETAIL: 400000, MECHANIC: 380000, WHOLESALE: 360000 });
    expect(d.floor).toEqual({ own: null, fromCost: 315000, effective: 315000, source: 'cost' });
    expect(d.cost).toMatchObject({ avgCost: 300000, lastCost: 310000 });
    // No cost floor: the list price is the floor (D-092).
    expect((await detail(items['ABEA002']!)).floor).toEqual({
      own: null,
      fromCost: null,
      effective: 150000,
      source: 'list',
    });
  });

  it('hides the cost from someone without cost.view', async () => {
    await withTenant(pool, { tenantId: tenant }, (_db, c) =>
      c.query(
        `UPDATE erp.roles SET permissions = array_remove(permissions, 'cost.view') WHERE name = 'maria role'`,
      ),
    );
    await login('maria');
    expect((await detail(items['ABEA001']!, 'maria')).cost).toBeUndefined();
  });

  // The checks of the part routes (W1-15), on the one Save that replaced them (W2-24, D-136).
  it('saves its details, upper-casing nothing but the code, and refuses a stale row version', async () => {
    const d = await full(items['ABEA002']!);
    const res = await save(items['ABEA002']!, 'maria', {
      ...asIs(d),
      details: {
        ...asIs(d).details,
        name: 'Adjuster bearing Every 20mm',
        binLocation: 'R3-07',
        minQty: 2000,
        maxQty: 10000,
      },
    });
    expect(res.statusCode).toBe(200);
    const after = await detail(items['ABEA002']!);
    expect(after.item).toMatchObject({ name: 'Adjuster bearing Every 20mm', binLocation: 'R3-07' });
    // The same row version again: someone saved in between.
    const stale = await save(items['ABEA002']!, 'owner', {
      ...asIs(d),
      details: { ...asIs(d).details, name: 'Something else' },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ error: 'stale', by: 'Maria' });
  });

  it('refuses details that break the rules, with the problems', async () => {
    const d = await full(items['ABEA002']!);
    const res = await save(items['ABEA002']!, 'owner', {
      ...asIs(d),
      details: { ...asIs(d).details, name: ' ', minQty: 1500 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: 'invalid',
      problems: [
        { code: 'name_required', at: 'details.name' },
        { code: 'qty_fraction', at: 'details.minQty' },
      ],
    });
  });

  it('never changes its code', async () => {
    const d = await full(items['ABEA002']!);
    const res = await save(items['ABEA002']!, 'owner', { ...asIs(d), code: 'ABEA099' });
    expect(res.statusCode).toBe(400);
    expect((await detail(items['ABEA002']!)).item.code).toBe('ABEA002');
  });

  it('replaces its codes and vehicle tags; a barcode used by another item is refused', async () => {
    let d = await full(items['ABEA002']!);
    const ok = await save(items['ABEA002']!, 'maria', {
      ...asIs(d),
      identifiers: [
        { kind: 'barcode', value: 'ABEA002' },
        { kind: 'oem', value: '17540-63R30' },
      ],
    });
    expect(ok.statusCode).toBe(200);
    d = await full(items['ABEA002']!);
    expect(d.identifiers.map((i) => `${i.kind}:${i.value}`).sort()).toEqual([
      'barcode:ABEA002',
      'oem:17540-63R30',
    ]);
    const taken = await save(items['ABEA002']!, 'maria', {
      ...asIs(d),
      identifiers: [
        { kind: 'barcode', value: 'ABEA002' },
        { kind: 'barcode', value: 'abea-001' },
      ],
    });
    expect(taken.statusCode).toBe(400);
    expect(taken.json()).toEqual({
      error: 'invalid',
      problems: [{ code: 'barcode_taken', at: 'identifiers.1', item: 'ABEA001' }],
    });
    const vehicles = await save(items['ABEA002']!, 'maria', {
      ...asIs(d),
      vehicles: [{ makeId: null, model: 'EVERY', yearFrom: 2005, yearTo: null, note: null }],
    });
    expect(vehicles.statusCode).toBe(200);
    expect((await detail(items['ABEA002']!)).vehicles).toEqual([
      expect.objectContaining({ model: 'EVERY', yearFrom: 2005, yearTo: null }),
    ]);
  });

  it('the part routes are gone: everything goes through the one Save (W2-24)', async () => {
    const d = await full(items['ABEA002']!);
    for (const [method, path] of [
      ['PATCH', ''],
      ['PUT', '/identifiers'],
      ['PUT', '/vehicles'],
      ['PUT', '/prices'],
    ] as const) {
      const res = await send(method, `/api/catalog/items/${items['ABEA002']}${path}`, 'owner', {
        rowVersion: d.item.rowVersion,
      });
      expect(res.statusCode).toBe(404);
    }
  });
});

describe('prices (only the owner, owner answer 3)', () => {
  it('a manager may not change prices', async () => {
    const d = await full(items['ABEA001']!);
    const res = await save(items['ABEA001']!, 'maria', {
      ...asIs(d),
      prices: { tiers: { RETAIL: 420000, MECHANIC: 380000, WHOLESALE: 360000 }, floor: null },
    });
    expect(res.statusCode).toBe(403);
  });

  it('the owner changes them; each changed price is kept in the history with who and why', async () => {
    let d = await full(items['ABEA001']!);
    const up = await save(items['ABEA001']!, 'owner', {
      ...asIs(d),
      prices: { tiers: { RETAIL: 420000, MECHANIC: 380000, WHOLESALE: 360000 }, floor: null },
    });
    expect(up.statusCode).toBe(200);
    d = await full(items['ABEA001']!);
    const down = await save(items['ABEA001']!, 'owner', {
      ...asIs(d),
      prices: { tiers: { RETAIL: 420000, MECHANIC: 370000, WHOLESALE: 350000 }, floor: 330000 },
    });
    expect(down.statusCode).toBe(400);
    expect(down.json()).toEqual({
      error: 'invalid',
      problems: [{ code: 'reason_required', at: 'prices.reason' }],
    });
    const withReason = await save(items['ABEA001']!, 'owner', {
      ...asIs(d),
      prices: {
        tiers: { RETAIL: 420000, MECHANIC: 370000, WHOLESALE: 350000 },
        floor: 330000,
        reason: 'market_price',
      },
    });
    expect(withReason.statusCode).toBe(200);
    const after = await detail(items['ABEA001']!);
    expect(after.prices).toEqual({ RETAIL: 420000, MECHANIC: 370000, WHOLESALE: 350000 });
    expect(after.floor).toEqual({ own: 330000, fromCost: 315000, effective: 330000, source: 'item' });
    // Newest first.
    expect(after.history).toEqual([
      expect.objectContaining({
        target: 'floor',
        old: null,
        new: 330000,
        reason: 'market_price',
        by: 'Owner',
      }),
      expect.objectContaining({ target: 'WHOLESALE', old: 360000, new: 350000, reason: 'market_price' }),
      expect.objectContaining({ target: 'MECHANIC', old: 380000, new: 370000, reason: 'market_price' }),
      expect.objectContaining({ target: 'RETAIL', old: 400000, new: 420000, reason: null }),
    ]);
    expect(await q("SELECT count(*)::int AS n FROM erp.price_history WHERE source = 'manual'")).toEqual([
      { n: 4 },
    ]);
  });

  it('the price history is append-only for the app role', async () => {
    await expect(
      withTenant(pool, { tenantId: tenant }, (_db, c) => c.query('DELETE FROM erp.price_history')),
    ).rejects.toThrow();
  });
});

describe('a new item', () => {
  it('gets its barcode = its code; the owner sets its prices; Mechanic and Wholesale are proposed', async () => {
    const res = await send('POST', '/api/catalog/items', 'owner', {
      code: ' abea050 ',
      name: 'ADJUSTER BEARING VITZ',
      categoryId: categoryAbea,
      unitId: unitPcs,
      prices: { RETAIL: 395000 },
    });
    expect(res.statusCode).toBe(201);
    const { id } = res.json<{ id: string }>();
    const d = await detail(id);
    expect(d.item.code).toBe('ABEA050');
    expect(d.identifiers).toEqual([expect.objectContaining({ kind: 'barcode', value: 'ABEA050' })]);
    expect(d.prices).toEqual({ RETAIL: 395000, MECHANIC: 375300, WHOLESALE: 355500 });
    expect(d.history.map((h) => h.target).sort()).toEqual(['MECHANIC', 'RETAIL', 'WHOLESALE']);
  });

  it('a manager adds one without prices, and may not send any', async () => {
    const priced = await send('POST', '/api/catalog/items', 'maria', {
      code: 'OIL051',
      name: 'GEAR OIL 1L',
      categoryId: categoryOils,
      unitId: unitLitre,
      prices: { RETAIL: 120000 },
    });
    expect(priced.statusCode).toBe(403);
    const res = await send('POST', '/api/catalog/items', 'maria', {
      code: 'OIL051',
      name: 'GEAR OIL 1L',
      categoryId: categoryOils,
      unitId: unitLitre,
    });
    expect(res.statusCode).toBe(201);
    expect((await detail(res.json<{ id: string }>().id)).prices).toEqual({
      RETAIL: null,
      MECHANIC: null,
      WHOLESALE: null,
    });
  });

  it('refuses a code already used, at the code (W2-24)', async () => {
    const res = await send('POST', '/api/catalog/items', 'owner', {
      code: 'abea001',
      name: 'X',
      categoryId: categoryAbea,
      unitId: unitPcs,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid', problems: [{ code: 'code_taken', at: 'code' }] });
  });

  it('takes its numbers and vehicles with it; its own barcode is added once (W2-24)', async () => {
    const res = await send('POST', '/api/catalog/items', 'maria', {
      code: 'abea060',
      name: 'ADJUSTER BEARING ALTO',
      categoryId: categoryAbea,
      unitId: unitPcs,
      identifiers: [
        { kind: 'oem', value: '16620-60010' },
        { kind: 'barcode', value: 'ABEA060' },
        { kind: 'alternate', value: 'AB-60' },
      ],
      vehicles: [{ makeId: toyota, model: 'COROLLA', yearFrom: 2015, yearTo: null, note: 'Altis' }],
    });
    expect(res.statusCode).toBe(201);
    const d = await detail(res.json<{ id: string }>().id);
    expect(d.identifiers.map((i) => `${i.kind}:${i.value}`).sort()).toEqual([
      'alternate:AB-60',
      'barcode:ABEA060',
      'oem:16620-60010',
    ]);
    expect(d.identifiers.find((i) => i.kind === 'barcode')).toMatchObject({ isPrimary: true });
    expect(d.vehicles).toEqual([
      { makeId: toyota, model: 'COROLLA', yearFrom: 2015, yearTo: null, note: 'Altis' },
    ]);
  });

  it("refuses the item when a number is another item's barcode or breaks the rules, each at its row (W2-24)", async () => {
    const res = await send('POST', '/api/catalog/items', 'owner', {
      code: 'ABEA061',
      name: ' ',
      categoryId: categoryAbea,
      unitId: unitPcs,
      identifiers: [
        { kind: 'barcode', value: 'abea-001' },
        { kind: 'oem', value: '' },
      ],
      vehicles: [{ makeId: null, model: null, yearFrom: 2014, yearTo: 2008, note: null }],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: 'invalid',
      problems: [
        { code: 'name_required', at: 'details.name' },
        { code: 'value_required', at: 'identifiers.1' },
        { code: 'year_range', at: 'vehicles.0.yearTo' },
        { code: 'barcode_taken', at: 'identifiers.0', item: 'ABEA001' },
      ],
    });
    expect(await q("SELECT 1 FROM erp.items WHERE code = 'ABEA061'")).toEqual([]);
  });
});

describe('the whole item in one Save (W2-24, D-136)', () => {
  let n = 0;
  /** A new item of the owner's, priced, with one OEM number. */
  const newItem = async () => {
    const code = `SAVE${String(++n).padStart(3, '0')}`;
    const res = await send('POST', '/api/catalog/items', 'owner', {
      code,
      name: `ITEM ${code}`,
      categoryId: categoryAbea,
      unitId: unitPcs,
      prices: { RETAIL: 200000, MECHANIC: 190000, WHOLESALE: 180000 },
      identifiers: [{ kind: 'oem', value: `OEM-${code}` }],
    });
    expect(res.statusCode).toBe(201);
    return res.json<{ id: string }>().id;
  };

  it('changes the details, numbers, vehicles and prices together, with one new row version and a history row per changed price', async () => {
    const id = await newItem();
    const d = await full(id);
    const res = await save(id, 'owner', {
      ...asIs(d),
      details: { ...asIs(d).details, name: 'Adjuster bearing Saloon 2', binLocation: 'R1-02', minQty: 2000 },
      identifiers: [...asIs(d).identifiers, { kind: 'alternate', value: 'ALT-9' }],
      vehicles: [{ makeId: toyota, model: 'VITZ', yearFrom: 2010, yearTo: 2016, note: null }],
      prices: { tiers: { RETAIL: 210000, MECHANIC: 185000 }, floor: null, reason: 'market_price' },
    });
    expect(res.statusCode).toBe(200);
    const after = await full(id);
    expect(res.json()).toEqual({ rowVersion: after.item.rowVersion, warnings: [] });
    expect(after.item).toMatchObject({
      name: 'Adjuster bearing Saloon 2',
      binLocation: 'R1-02',
      minQty: 2000,
    });
    expect(after.identifiers.map((i) => `${i.kind}:${i.value}`).sort()).toEqual([
      'alternate:ALT-9',
      `barcode:${d.item.code}`,
      `oem:OEM-${d.item.code}`,
    ]);
    expect(after.vehicles).toEqual([
      { makeId: toyota, model: 'VITZ', yearFrom: 2010, yearTo: 2016, note: null },
    ]);
    // Wholesale not sent: as it was.
    expect(after.prices).toEqual({ RETAIL: 210000, MECHANIC: 185000, WHOLESALE: 180000 });
    expect(after.history.slice(0, 2)).toEqual([
      expect.objectContaining({
        target: 'MECHANIC',
        old: 190000,
        new: 185000,
        reason: 'market_price',
        by: 'Owner',
      }),
      expect.objectContaining({ target: 'RETAIL', old: 200000, new: 210000, reason: 'market_price' }),
    ]);
    expect(after.history).toHaveLength(5); // 3 when it was made, 2 now
    // The version it was read at is now stale.
    expect((await save(id, 'owner', asIs(d))).statusCode).toBe(409);
  });

  it('refuses the whole save on a stale row version, with who and when, and changes nothing', async () => {
    const id = await newItem();
    const d = await full(id);
    expect(
      (await save(id, 'maria', { ...asIs(d), details: { ...asIs(d).details, spec: '20MM' } })).statusCode,
    ).toBe(200);
    const stale = await save(id, 'owner', {
      ...asIs(d),
      details: { ...asIs(d).details, name: 'Something else' },
      identifiers: [],
      vehicles: [{ makeId: toyota, model: null, yearFrom: null, yearTo: null, note: null }],
      prices: { tiers: { RETAIL: 1 }, floor: null },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ error: 'stale', by: 'Maria', at: expect.any(String) as string });
    const after = await full(id);
    expect(after.item).toMatchObject({ name: d.item.name, spec: '20MM' });
    expect(after.identifiers).toEqual(d.identifiers);
    expect(after.vehicles).toEqual([]);
    expect(after.prices).toEqual(d.prices);
  });

  it('gives every problem at once, each at its place, and saves nothing', async () => {
    const id = await newItem();
    const d = await full(id);
    const res = await save(id, 'owner', {
      ...asIs(d),
      details: { ...asIs(d).details, name: ' ', minQty: 1500 },
      identifiers: [
        ...asIs(d).identifiers,
        { kind: 'barcode', value: 'ABEA-002' },
        { kind: 'oem', value: `oem ${d.item.code}` },
      ],
      vehicles: [
        { makeId: toyota, model: null, yearFrom: 2014, yearTo: 2008, note: null },
        { makeId: null, model: null, yearFrom: null, yearTo: null, note: null },
      ],
      prices: { tiers: { RETAIL: 200000, MECHANIC: 150000 }, floor: null },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: 'invalid',
      problems: [
        { code: 'name_required', at: 'details.name' },
        { code: 'qty_fraction', at: 'details.minQty' },
        { code: 'duplicate', at: 'identifiers.3' },
        { code: 'year_range', at: 'vehicles.0.yearTo' },
        { code: 'tag_empty', at: 'vehicles.1' },
        { code: 'reason_required', at: 'prices.reason' },
        { code: 'barcode_taken', at: 'identifiers.2', item: 'ABEA002' },
      ],
    });
    expect(await full(id)).toEqual(d);
  });

  it("keeps the item's own barcode, and refuses a tier the shop hasn't or a field that isn't a detail", async () => {
    const id = await newItem();
    const d = await full(id);
    const own = await save(id, 'owner', { ...asIs(d), identifiers: [{ kind: 'oem', value: 'X1' }] });
    expect(own.json()).toEqual({
      error: 'invalid',
      problems: [{ code: 'code_barcode_missing', at: 'identifiers' }],
    });
    const tier = await save(id, 'owner', { ...asIs(d), prices: { tiers: { DEALER: 100 }, floor: null } });
    expect(tier.statusCode).toBe(400);
    expect(tier.json()).toEqual({ error: 'invalid_request' });
    for (const details of [
      { ...asIs(d).details, status: 'dormant' },
      { ...asIs(d).details, code: 'NEW1' },
    ])
      expect((await save(id, 'owner', { ...asIs(d), details })).statusCode).toBe(400);
    // Every detail is sent: one left out is refused, not kept.
    const noName: Record<string, unknown> = { ...asIs(d).details };
    delete noName['name'];
    expect((await save(id, 'owner', { ...asIs(d), details: noName })).statusCode).toBe(400);
    expect(await full(id)).toEqual(d);
  });

  it('a manager saves without prices; with prices it is refused, as today', async () => {
    const id = await newItem();
    const d = await full(id);
    const priced = await save(id, 'maria', { ...asIs(d), prices: { tiers: { RETAIL: 1 }, floor: null } });
    expect(priced.statusCode).toBe(403);
    expect(priced.json()).toMatchObject({ error: 'forbidden', permission: 'cat.price.edit' });
    const res = await save(id, 'maria', { ...asIs(d), details: { ...asIs(d).details, variant: 'FRONT' } });
    expect(res.statusCode).toBe(200);
    const after = await full(id);
    expect(after.item.variant).toBe('FRONT');
    expect(after.prices).toEqual(d.prices);
    expect(after.history).toHaveLength(3);
    expect((await save(id, 'sara', asIs(after))).statusCode).toBe(403);
  });

  it('saves a floor above Retail with the warning; an unchanged save adds no history', async () => {
    const id = await newItem();
    let d = await full(id);
    const res = await save(id, 'owner', { ...asIs(d), prices: { tiers: {}, floor: 250000 } });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ warnings: string[] }>().warnings).toEqual(['floor_above_retail']);
    d = await full(id);
    expect(d.floor).toMatchObject({ own: 250000, source: 'item' });
    expect(
      (await save(id, 'owner', { ...asIs(d), prices: { tiers: d.prices, floor: 250000 } })).statusCode,
    ).toBe(200);
    expect((await full(id)).history).toHaveLength(4);
  });

  it("is a 404 for another shop's item", async () => {
    const d = await full(items['ABEA001']!);
    expect((await save(otherItem, 'owner', asIs(d))).statusCode).toBe(404);
  });
});

describe('the status: Deactivate and Make active again (W2-24)', () => {
  const status = (id: string, who: string, body: unknown) =>
    send('PUT', `/api/catalog/items/${id}/status`, who, body);

  it('goes dormant, discontinued and back to active; the item page says since when and by whom', async () => {
    const id = items['OIL050']!;
    let d = await detail(id);
    expect(
      (await send('GET', `/api/catalog/items/${id}`, 'owner')).json<ItemDetail>().statusSince,
    ).toBeNull();
    for (const [who, to, by] of [
      ['maria', 'dormant', 'Maria'],
      ['owner', 'discontinued', 'Owner'],
      ['owner', 'active', 'Owner'],
    ] as const) {
      const res = await status(id, who, { rowVersion: d.item.rowVersion, status: to });
      expect(res.statusCode).toBe(200);
      const full = (await send('GET', `/api/catalog/items/${id}`, 'owner')).json<ItemDetail>();
      expect(res.json()).toEqual({ rowVersion: full.item.rowVersion });
      expect(full.item.status).toBe(to);
      expect(full.statusSince).toEqual({ at: expect.any(String) as string, by });
      d = await detail(id);
    }
  });

  it('a change of something else leaves the since as it was', async () => {
    const id = items['OIL050']!;
    const before = (await send('GET', `/api/catalog/items/${id}`, 'owner')).json<ItemDetail>();
    await admin.query("UPDATE erp.items SET spec = 'SAE 20W-50' WHERE id = $1", [id]);
    expect((await send('GET', `/api/catalog/items/${id}`, 'owner')).json<ItemDetail>().statusSince).toEqual(
      before.statusSince,
    );
  });

  it('refuses a stale version, someone without cat.item.edit, and an unknown status', async () => {
    const id = items['OIL050']!;
    const d = await detail(id);
    expect((await status(id, 'sara', { rowVersion: d.item.rowVersion, status: 'dormant' })).statusCode).toBe(
      403,
    );
    expect((await status(id, 'owner', { rowVersion: d.item.rowVersion, status: 'gone' })).statusCode).toBe(
      400,
    );
    expect((await status(id, 'owner', { rowVersion: '1', status: 'dormant' })).statusCode).toBe(409);
    expect((await detail(id)).item.status).toBe('active');
  });
});

describe('the category margin', () => {
  it("only the owner changes it; it re-writes that category's floors from cost, and only those", async () => {
    const lookups = (await send('GET', '/api/catalog/lookups', 'owner')).json<{
      categories: { id: string; code: string; floorMarginBp: number | null; rowVersion: string }[];
      live: boolean;
    }>();
    expect(lookups.live).toBe(false);
    const abea = lookups.categories.find((c) => c.code === 'ABEA')!;
    expect(abea.floorMarginBp).toBe(500);
    expect(
      (
        await send('PATCH', `/api/catalog/categories/${abea.id}`, 'maria', {
          rowVersion: abea.rowVersion,
          floorMarginBp: 1000,
        })
      ).statusCode,
    ).toBe(403);
    const res = await send('PATCH', `/api/catalog/categories/${abea.id}`, 'owner', {
      rowVersion: abea.rowVersion,
      floorMarginBp: 1000,
    });
    expect(res.statusCode).toBe(200);
    // 3,000 + 10 % = 3,300.
    expect(
      await q<{ floor: string }>(
        'SELECT floor::text FROM erp.item_floors WHERE item_id = $1 AND deleted_at IS NULL',
        [items['ABEA001']],
      ),
    ).toEqual([{ floor: '330000' }]);
    expect((await detail(items['ABEA001']!)).floor.fromCost).toBe(330000);
  });

  it('a stale version is refused, with who saved', async () => {
    const abea = await categoryOf('ABEA');
    const res = await send('PATCH', `/api/catalog/categories/${abea.id}`, 'owner', {
      rowVersion: '1',
      floorMarginBp: 500,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'stale' });
    expect((await categoryOf('ABEA')).floorMarginBp).toBe(1000);
  });

  it('says when the shop is live, so the screens stop warning that the final import overwrites them', async () => {
    await admin.query('UPDATE erp.tenants SET go_live_at = now() WHERE id = $1', [tenant]);
    expect((await send('GET', '/api/catalog/lookups', 'owner')).json<{ live: boolean }>().live).toBe(true);
  });
});

describe('adding and renaming a category (W2-55, D-166)', () => {
  const add = (who: string, body: unknown) => send('POST', '/api/catalog/categories', who, body);
  const change = (who: string, id: string, body: unknown) =>
    send('PATCH', `/api/catalog/categories/${id}`, who, body);

  it('the owner adds one with its margin; without a margin it starts at 5 %', async () => {
    const res = await add('owner', { code: ' dcam ', name: ' DASH   CAMERA ', floorMarginBp: 750 });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toEqual({ id: expect.any(String) as string, code: 'DCAM', name: 'DASH CAMERA' });
    expect(await categoryOf('DCAM')).toMatchObject({ name: 'DASH CAMERA', floorMarginBp: 750 });

    expect((await add('owner', { code: 'NOFL', name: 'NO FLOOR', floorMarginBp: null })).statusCode).toBe(
      201,
    );
    expect((await categoryOf('NOFL')).floorMarginBp).toBeNull();
  });

  it('a manager and a purchaser add one at 5 %, but not with a margin; a salesman adds none', async () => {
    expect((await add('maria', { code: 'WIPR', name: 'WIPER BLADE' })).statusCode).toBe(201);
    expect((await add('pervez', { code: 'HORN', name: 'HORN' })).statusCode).toBe(201);
    expect((await categoryOf('WIPR')).floorMarginBp).toBe(500);
    expect((await categoryOf('HORN')).floorMarginBp).toBe(500);
    expect((await add('maria', { code: 'CLUT', name: 'CLUTCH', floorMarginBp: 0 })).statusCode).toBe(403);
    expect((await add('sara', { code: 'CLUT', name: 'CLUTCH' })).statusCode).toBe(403);
    expect(await categoryOf('CLUT')).toBeUndefined();
  });

  it('refuses every problem at its field, with the category that has the code or the name', async () => {
    const empty = await add('owner', { code: '', name: ' ', floorMarginBp: 10_001 });
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toEqual({
      error: 'invalid',
      problems: [
        { code: 'code_required', at: 'code' },
        { code: 'name_required', at: 'name' },
        { code: 'margin_invalid', at: 'floorMarginBp' },
      ],
    });
    const dcam = { code: 'DCAM', name: 'DASH CAMERA' };
    const wipr = { code: 'WIPR', name: 'WIPER BLADE' };
    const taken = await add('owner', { code: 'dcam', name: 'wiper  blade' });
    expect(taken.statusCode).toBe(400);
    expect(taken.json()).toEqual({
      error: 'invalid',
      problems: [
        { code: 'category_code_taken', at: 'code', category: dcam },
        { code: 'category_name_taken', at: 'name', category: wipr },
      ],
    });
  });

  it("another shop's codes and names are free to use, and its categories can't be changed", async () => {
    expect((await add('otto', { code: 'DCAM', name: 'DASH CAMERA' })).statusCode).toBe(201);
    const { id, rowVersion } = await categoryOf('DCAM');
    expect((await change('otto', id, { rowVersion, name: 'THEIRS' })).statusCode).toBe(404);
    expect((await categoryOf('DCAM')).name).toBe('DASH CAMERA');
  });

  it('two people adding one name at the same moment: one is saved, the other told', async () => {
    const both = await Promise.all([
      add('owner', { code: 'MIRR', name: 'SIDE MIRROR' }),
      add('maria', { code: 'SMIR', name: 'Side Mirror' }),
    ]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([201, 400]);
    expect(both.find((r) => r.statusCode === 400)!.json()).toMatchObject({
      problems: [{ code: 'category_name_taken', at: 'name' }],
    });
    const same = await Promise.all([
      add('owner', { code: 'JACK', name: 'JACK' }),
      add('maria', { code: 'JACK', name: 'TROLLEY JACK' }),
    ]);
    expect(same.map((r) => r.statusCode).sort()).toEqual([201, 400]);
  });

  it('a manager renames one: its floors stay as they are, and its margin is not theirs to change', async () => {
    const floors = () =>
      q<{ floor: string; row_version: string }>(
        'SELECT floor::text, row_version::text FROM erp.item_floors WHERE item_id = $1',
        [items['ABEA001']],
      );
    const before = await floors();
    const abea = await categoryOf('ABEA');
    const both = { rowVersion: abea.rowVersion, name: 'ADJUSTER BEARINGS', floorMarginBp: 0 };
    expect((await change('maria', abea.id, both)).statusCode).toBe(403);
    const res = await change('maria', abea.id, { rowVersion: abea.rowVersion, name: 'ADJUSTER  BEARINGS ' });
    expect(res.statusCode, res.body).toBe(200);
    const after = await categoryOf('ABEA');
    expect(after).toMatchObject({ code: 'ABEA', name: 'ADJUSTER BEARINGS', floorMarginBp: 1000 });
    expect(res.json()).toEqual({ rowVersion: after.rowVersion });
    expect(await floors()).toEqual(before);
  });

  it('a rename to a name in use, to none, or of nothing at all is refused; its own name in other letters is not', async () => {
    const wipr = await categoryOf('WIPR');
    const rename = (name: string) => change('owner', wipr.id, { rowVersion: wipr.rowVersion, name });
    expect((await rename('dash camera')).json()).toEqual({
      error: 'invalid',
      problems: [
        { code: 'category_name_taken', at: 'name', category: { code: 'DCAM', name: 'DASH CAMERA' } },
      ],
    });
    expect((await rename(' ')).json()).toEqual({
      error: 'invalid',
      problems: [{ code: 'name_required', at: 'name' }],
    });
    expect((await change('owner', wipr.id, { rowVersion: wipr.rowVersion })).statusCode).toBe(400);
    expect(
      (await change('owner', wipr.id, { rowVersion: wipr.rowVersion, code: 'WIPE', name: 'X' })).statusCode,
    ).toBe(400);
    expect((await rename('Wiper Blade')).statusCode).toBe(200);
    expect((await categoryOf('WIPR')).name).toBe('Wiper Blade');
  });

  it('an item saved in a new category gets its floor from the 5 % at its first cost', async () => {
    const horn = await categoryOf('HORN');
    const res = await send('POST', '/api/catalog/items', 'maria', {
      code: 'HORN001',
      name: 'HORN 12V',
      categoryId: horn.id,
      unitId: unitPcs,
    });
    expect(res.statusCode, res.body).toBe(201);
    const { id } = res.json<{ id: string }>();
    // As a goods receipt's posting does with the item's first cost.
    await withTenant(pool, { tenantId: tenant }, (_db, c) =>
      writeFloors(c, tenant, { [id]: { avgCost: money(100000), onHand: qty(1000) } }, new Date()),
    );
    expect((await detail(id)).floor.fromCost).toBe(105000);
  });

  it('finds a name in use whatever its letters and spaces, as legacy typed them', async () => {
    await admin.query(
      "INSERT INTO erp.categories (tenant_id, code, name) VALUES ($1, 'GLAS', ' Glass  assembly parts')",
      [tenant],
    );
    const res = await add('owner', { code: 'GLSS', name: 'GLASS ASSEMBLY PARTS' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      problems: [{ code: 'category_name_taken', category: { code: 'GLAS' } }],
    });
  });

  it('who added and who renamed is in the audit log', async () => {
    const rows = await q<{ by: string }>(
      `SELECT u.username AS by FROM erp.audit_log a JOIN erp.users u ON u.id = a.user_id
       WHERE a.tenant_id = $1 AND a.entity = 'categories' AND a.entity_id = $2 ORDER BY a.at`,
      [tenant, (await categoryOf('WIPR')).id],
    );
    expect(rows.map((r) => r.by)).toEqual(['maria', 'owner']);
  });
});

describe('the sizes in use (W2-25, D-137)', () => {
  it("lists each of the shop's sizes once, trimmed and sorted, any status, without empty ones or another shop's", async () => {
    await admin.query("UPDATE erp.items SET variant = '' WHERE tenant_id = $1 AND variant IS NULL", [tenant]);
    await admin.query("UPDATE erp.items SET variant = ' R/H ' WHERE id = $1", [items['ABEA001']]);
    await admin.query("UPDATE erp.items SET variant = 'R/H' WHERE id = $1", [items['OIL050']]);
    await admin.query("UPDATE erp.items SET variant = 'FRONT', status = 'dormant' WHERE id = $1", [
      items['ABEA002'],
    ]);
    await admin.query("UPDATE erp.items SET variant = 'OTHER SIZE' WHERE id = $1", [otherItem]);
    const { sizes } = (await send('GET', '/api/catalog/lookups', 'owner')).json<{ sizes: string[] }>();
    expect(sizes).toContain('FRONT');
    expect(sizes.filter((s) => s === 'R/H')).toHaveLength(1);
    expect(sizes).not.toContain(' R/H ');
    expect(sizes).not.toContain('');
    expect(sizes).not.toContain('OTHER SIZE');
    expect(new Set(sizes).size).toBe(sizes.length);
    expect(sizes.indexOf('FRONT')).toBeLessThan(sizes.indexOf('R/H'));
  });
});
