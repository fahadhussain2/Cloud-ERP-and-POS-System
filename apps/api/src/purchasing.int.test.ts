import { TenantSpec } from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTenant, createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import { ROLE_TEMPLATES, type RoleTemplateKey } from '@erp/domain';
import { applyRebuild, checkRebuild } from '@erp/posting';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// Purchasing in the back office (W1-16 plan; PUR-01, PUR-02, PUR-03, PUR-09): suppliers, a goods receipt typed as a
// draft and posted once its lines equal the supplier's bill, a purchase return limited by what was received, a
// supplier payment by bank, and the supplier's ledger. Under RLS, with the permissions of owner answer 2.

const SHOP = 'buy-shop';
const OTHER = 'buy-other';
const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';

let db: TestDatabase;
let pool: pg.Pool;
let admin: pg.Client;
let tenant: string;
let items: Record<string, string>;
let shopLocation: string;
let godown: string;
let hbl: string;
const cookies: Record<string, string> = {};
const app = () => buildApp({ pool, now: () => new Date('2026-11-06T06:00:00.000Z') });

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

const send = (
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  who: string,
  payload?: unknown,
) =>
  app().inject({
    method,
    url,
    headers: { origin: ORIGIN, host: HOST },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    cookies: { erp_session: cookies[who]! },
  });

async function login(username: string, shop = SHOP) {
  const res = await app().inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { origin: ORIGIN, host: HOST },
    payload: { tenantCode: shop, username, password: PASSWORD },
  });
  const c = res.cookies.find((x) => x.name === 'erp_session')?.value;
  if (!c) throw new Error(`login failed for ${username}: ${res.body}`);
  cookies[username] = c;
}

/**
 * Items whose cost price on the counter (W2-48, D-157) isn't their last purchase: it must always be none, whatever
 * posted, amended, cancelled or rebuilt it.
 */
const COST_PRICES_OFF = `SELECT coalesce(k.item_id, p.item_id) AS item_id FROM erp.item_costs k
  FULL JOIN (SELECT * FROM erp.item_cost_prices WHERE deleted_at IS NULL) p ON p.item_id = k.item_id
  WHERE k.last_cost IS DISTINCT FROM p.cost_price OR k.last_receipt_at IS DISTINCT FROM p.bought_at`;
const q = async <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
  (await admin.query<T>(sql, params)).rows;

type Ledger = {
  supplier: { id: string; code: string; name: string; termsDays: number | null; labelAbbr: string | null };
  balance: number;
  ledger: {
    kind: string;
    number: string;
    amount: number;
    balance: number;
    dueDate: string;
    place: string | null;
  }[];
};
/** The safe's balance in the books (1130, CASH_SAFE). */
const safeBalance = async () =>
  Number(
    (
      await q<{ b: string }>(
        `SELECT coalesce(sum(l.debit - l.credit), 0)::text AS b FROM erp.journal_lines l
         JOIN erp.accounts a ON a.id = l.account_id WHERE a.tenant_id = $1 AND a.system_role = 'CASH_SAFE'`,
        [tenant],
      )
    )[0]!.b,
  );
const ledgerOf = async (id: string, who = 'owner') =>
  (await send('GET', `/api/purchasing/suppliers/${id}`, who)).json<Ledger>();

let naveed = '';
let receiptId = '';

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  admin = new pg.Client({ connectionString: db.adminUrl });
  await admin.connect();
  ({ tenantId: tenant } = await setupTenant(db.ownerUrl, TenantSpec.parse({ ...deluxSpec, code: SHOP }), {
    ownerPasswordHash: 'x',
    mustChangePassword: false,
  }));
  const other = await createTenant(db.ownerUrl, 'Other Shop', OTHER);
  items = await withTenant(pool, { tenantId: tenant }, async (_db, c) => {
    const ids = await seedCatalog(c, tenant, [
      { code: 'ABEA001', name: 'ADJUSTER BEARING SALOON', category: 'ABEA', prices: { RETAIL: 160000 } },
      { code: 'ABEA002', name: 'ADJUSTER BEARING EVERY', category: 'ABEA', prices: { RETAIL: 60000 } },
      {
        code: 'OIL050',
        name: 'ENGINE OIL',
        category: 'OILS',
        unit: 'LITRE',
        fractional: true,
        prices: { RETAIL: 2500 },
      },
      // On hand (W2-74): their stock is set in those tests and taken away again.
      { code: 'ONHD001', name: 'BRAKE HOSE', category: 'ABEA', prices: { RETAIL: 90000 } },
      { code: 'ONHD002', name: 'FUEL HOSE', category: 'OILS', unit: 'LITRE', fractional: true },
    ]);
    await c.query(
      `UPDATE erp.categories SET pricing_rule = '{"floor_min_margin_bp": 500}' WHERE code = 'ABEA'`,
    );
    return ids;
  });
  [shopLocation, godown, hbl] = await withTenant(pool, { tenantId: tenant }, async (_db, c) => [
    (await c.query<{ id: string }>("SELECT id FROM erp.locations WHERE code = 'SHOP'")).rows[0]!.id,
    (await c.query<{ id: string }>("SELECT id FROM erp.locations WHERE code = 'GODOWN'")).rows[0]!.id,
    (await c.query<{ id: string }>("SELECT id FROM erp.bank_accounts WHERE code = 'hbl'")).rows[0]!.id,
  ]);
  await addUser('owner', 'owner');
  await addUser('maria', 'manager');
  await addUser('sara', 'salesman');
  await addUser('adil', 'accountant');
  await addUser('otto', 'owner', other);
  for (const u of ['owner', 'maria', 'sara', 'adil']) await login(u);
  await login('otto', OTHER);
});

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await db?.drop();
});

describe('suppliers (PUR-01)', () => {
  it('are added with terms and a label abbreviation, listed with what the shop owes, and edited', async () => {
    const res = await send('POST', '/api/purchasing/suppliers', 'maria', {
      code: '0210',
      name: 'Naveed Glass',
      contactPerson: 'Naveed',
      phones: ['0300 1234567'],
      address: 'Plaza Market',
      termsDays: 30,
      labelAbbr: 'NG',
    });
    expect(res.statusCode).toBe(201);
    naveed = res.json<{ id: string }>().id;
    const list = (await send('GET', '/api/purchasing/suppliers', 'maria')).json<{
      suppliers: { code: string; name: string; balance: number }[];
    }>();
    expect(list.suppliers).toEqual([
      expect.objectContaining({ code: '0210', name: 'Naveed Glass', balance: 0 }),
    ]);
    const s = (await send('GET', `/api/purchasing/suppliers/${naveed}`, 'maria')).json<{
      supplier: { rowVersion: string };
    }>();
    const edit = await send('PATCH', `/api/purchasing/suppliers/${naveed}`, 'maria', {
      rowVersion: s.supplier.rowVersion,
      labelAbbr: 'NGL',
    });
    expect(edit.statusCode).toBe(200);
    expect((await ledgerOf(naveed)).supplier).toMatchObject({ termsDays: 30, labelAbbr: 'NGL' });
  });

  it("refuse a salesman, and never show another shop's", async () => {
    expect((await send('GET', '/api/purchasing/suppliers', 'sara')).statusCode).toBe(403);
    expect((await send('GET', `/api/purchasing/suppliers/${naveed}`, 'otto')).statusCode).toBe(404);
  });
});

describe('items for a receipt line', () => {
  it('are found by code or name words, with their unit rule, last cost and Retail', async () => {
    const r = (await send('GET', '/api/purchasing/items?q=bearing%20every', 'maria')).json<{
      items: { code: string; allowsFraction: boolean; retail: number | null }[];
    }>();
    expect(r.items).toEqual([
      expect.objectContaining({ code: 'ABEA002', allowsFraction: false, retail: 60000 }),
    ]);
    expect((await send('GET', '/api/purchasing/items?q=oil', 'sara')).statusCode).toBe(403);
  });
});

describe('what is on hand, for a receipt line (W2-74)', () => {
  /** An item's balance in a location of a kind, set straight in the table: the reads are what is tested. */
  const put = async (code: string, kind: string, qty: string) =>
    q(
      `INSERT INTO erp.stock_balances (tenant_id, item_id, location_id, qty)
       SELECT $1, $2, id, $4 FROM erp.locations WHERE tenant_id = $1 AND kind = $3
       ON CONFLICT (tenant_id, item_id, location_id) DO UPDATE SET qty = excluded.qty`,
      [tenant, items[code], kind, qty],
    );
  const clear = async () =>
    q('UPDATE erp.stock_balances SET qty = 0 WHERE item_id = ANY($1::uuid[])', [
      [items['ONHD001'], items['ONHD002']],
    ]);
  const found = async () =>
    Object.fromEntries(
      (await send('GET', '/api/purchasing/items?q=hose', 'maria'))
        .json<{ items: { code: string; onHand: number }[] }>()
        .items.map((i) => [i.code, i.onHand]),
    );

  it('is the Shop and the Godown together, in thousandths, never damaged stock or stock on its way', async () => {
    expect(await found()).toEqual({ ONHD001: 0, ONHD002: 0 });
    try {
      await put('ONHD001', 'shop', '8');
      await put('ONHD001', 'storage', '6');
      await put('ONHD001', 'damaged', '3');
      await put('ONHD001', 'transit', '5');
      await put('ONHD002', 'shop', '-2.5');
      expect(await found()).toEqual({ ONHD001: 14000, ONHD002: -2500 });
    } finally {
      await clear();
    }
  });

  it("is on a draft's lines as it stands when the draft is opened, and not on a posted receipt's", async () => {
    type Lines = { lines: { code: string | null; onHand: number | null }[]; receipt: { rowVersion: string } };
    const id = (
      await send('POST', '/api/purchasing/receipts', 'maria', {
        supplierId: naveed,
        billNo: 'INV-ONHAND',
        billDate: '2026-11-05',
        receivedOn: '2026-11-06',
        locationId: shopLocation,
        paidFrom: null,
        billDiscount: 0,
        billTotal: 60000,
        notes: null,
        lines: [
          { itemId: items['ONHD001'], qty: 1000, unitCost: 60000, lineDiscount: 0 },
          { itemId: null, qty: 0, unitCost: 0, lineDiscount: 0 },
        ],
      })
    ).json<{ id: string }>().id;
    const lines = async () =>
      (await send('GET', `/api/purchasing/receipts/${id}`, 'maria'))
        .json<Lines>()
        .lines.map((l) => [l.code, l.onHand]);
    try {
      expect(await lines()).toEqual([
        ['ONHD001', 0],
        [null, null],
      ]);
      await put('ONHD001', 'storage', '4');
      expect((await lines())[0]).toEqual(['ONHD001', 4000]);
    } finally {
      await clear();
      expect((await send('DELETE', `/api/purchasing/receipts/${id}`, 'maria')).statusCode).toBe(200);
    }
  });
});

describe('a goods receipt (PUR-02)', () => {
  const draft = (over: Record<string, unknown> = {}) => ({
    supplierId: naveed,
    billNo: 'INV-4471',
    billDate: '2026-11-05',
    receivedOn: '2026-11-06',
    locationId: shopLocation,
    paidFrom: null,
    billDiscount: 0,
    billTotal: 1340000,
    notes: null,
    lines: [
      { itemId: items['ABEA001'], qty: 10000, unitCost: 125000, lineDiscount: 0 },
      { itemId: items['ABEA002'], qty: 2000, unitCost: 45050, lineDiscount: 0 },
    ],
    ...over,
  });

  it('an empty receipt or return draft is refused (owner review of W1-19)', async () => {
    const receipt = await send('POST', '/api/purchasing/receipts', 'maria', draft({ lines: [] }));
    expect(receipt.statusCode).toBe(400);
    expect(receipt.json()).toEqual({ error: 'empty_draft' });
    const back = await send('POST', '/api/purchasing/returns', 'maria', {
      supplierId: naveed,
      locationId: shopLocation,
      returnedOn: '2026-11-06',
      reason: null,
      note: null,
      lines: [],
    });
    expect(back.statusCode).toBe(400);
    expect(back.json()).toEqual({ error: 'empty_draft' });
  });

  // W2-17 (owner answer 1): no amount on a receipt or a return over Rs 1 crore, so no draft is saved that can't be
  // opened again; the problem says which box.
  it('a draft with an amount over Rs 1 crore is refused, and nothing is saved', async () => {
    const before = await q<{ n: string }>('SELECT count(*)::text AS n FROM erp.goods_receipts');
    const receipt = await send(
      'POST',
      '/api/purchasing/receipts',
      'maria',
      draft({ lines: [{ itemId: items['ABEA001'], qty: 1000, unitCost: 1_000_000_001, lineDiscount: 0 }] }),
    );
    expect(receipt.statusCode).toBe(400);
    expect(receipt.json()).toMatchObject({
      error: 'too_large',
      problems: [{ problem: 'cost_too_large', row: 0 }],
    });
    expect(await q('SELECT count(*)::text AS n FROM erp.goods_receipts')).toEqual(before);
    const back = await send('POST', '/api/purchasing/returns', 'maria', {
      supplierId: naveed,
      locationId: shopLocation,
      returnedOn: '2026-11-06',
      reason: 'damaged',
      note: null,
      lines: [{ itemId: items['ABEA001'], qty: 2000, unitCost: 600_000_000 }],
    });
    expect(back.statusCode).toBe(400);
    expect(back.json()).toMatchObject({
      error: 'too_large',
      problems: [{ problem: 'line_too_large', row: 0 }],
    });
  });

  it('is saved as a draft without a number, and shows the difference from the bill', async () => {
    const res = await send('POST', '/api/purchasing/receipts', 'maria', draft());
    expect(res.statusCode).toBe(201);
    receiptId = res.json<{ id: string }>().id;
    const r = (await send('GET', `/api/purchasing/receipts/${receiptId}`, 'maria')).json<{
      receipt: { status: string; number: string | null };
      check: { total: number; difference: number; problems: { problem: string }[] };
    }>();
    expect(r.receipt).toMatchObject({ status: 'draft', number: null });
    expect(r.check).toMatchObject({
      total: 1340100,
      difference: -100,
      problems: [{ problem: 'total_mismatch' }],
    });
  });

  it('is refused at Post while the lines differ from the bill, then posted once they match', async () => {
    const before = (await send('GET', `/api/purchasing/receipts/${receiptId}`, 'maria')).json<{
      receipt: { rowVersion: string };
    }>();
    const refused = await send('POST', `/api/purchasing/receipts/${receiptId}/post`, 'maria', {
      rowVersion: before.receipt.rowVersion,
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ error: 'invalid', problems: [{ problem: 'total_mismatch' }] });
    const saved = await send('PUT', `/api/purchasing/receipts/${receiptId}`, 'maria', {
      rowVersion: before.receipt.rowVersion,
      ...draft({ billTotal: 1340100 }),
    });
    expect(saved.statusCode).toBe(200);
    const posted = await send('POST', `/api/purchasing/receipts/${receiptId}/post`, 'maria', {
      rowVersion: saved.json<{ rowVersion: string }>().rowVersion,
    });
    expect(posted.statusCode).toBe(200);
    expect(posted.json()).toMatchObject({ number: 'GR000001' });
  });

  it('moves the stock, the average, the last purchase and the floor, and the supplier is owed it from the due date', async () => {
    expect(
      await q<{ qty: string }>(
        'SELECT qty::text FROM erp.stock_balances WHERE item_id = $1 AND location_id = $2',
        [items['ABEA001'], shopLocation],
      ),
    ).toEqual([{ qty: '10.000' }]);
    expect(
      await q(
        'SELECT avg_cost::int, last_cost::int, last_supplier_id FROM erp.item_costs WHERE item_id = $1',
        [items['ABEA001']],
      ),
    ).toEqual([{ avg_cost: 125000, last_cost: 125000, last_supplier_id: naveed }]);
    // The counter's cost price is that last purchase (W2-48, D-157).
    expect(
      await q('SELECT cost_price::int FROM erp.item_cost_prices WHERE item_id = $1 AND deleted_at IS NULL', [
        items['ABEA001'],
      ]),
    ).toEqual([{ cost_price: 125000 }]);
    expect(await q(COST_PRICES_OFF)).toEqual([]);
    // Rs 1,250 + 5 % = Rs 1,312.50.
    expect(await q('SELECT floor::int FROM erp.item_floors WHERE item_id = $1', [items['ABEA001']])).toEqual([
      { floor: 131250 },
    ]);
    const l = await ledgerOf(naveed);
    expect(l.balance).toBe(1340100);
    expect(l.ledger).toEqual([
      expect.objectContaining({
        kind: 'goods_receipt',
        number: 'GR000001',
        amount: 1340100,
        dueDate: '2026-12-05',
        place: null,
      }),
    ]);
  });

  it('is never changed or deleted once posted', async () => {
    const r = (await send('GET', `/api/purchasing/receipts/${receiptId}`, 'owner')).json<{
      receipt: { rowVersion: string };
    }>();
    const put = await send('PUT', `/api/purchasing/receipts/${receiptId}`, 'owner', {
      rowVersion: r.receipt.rowVersion,
      ...draft({ billTotal: 1340100 }),
    });
    expect(put.statusCode).toBe(409);
    expect(put.json()).toMatchObject({ error: 'posted' });
    expect((await send('DELETE', `/api/purchasing/receipts/${receiptId}`, 'owner')).statusCode).toBe(409);
    await expect(
      withTenant(pool, { tenantId: tenant }, (_db, c) =>
        c.query('UPDATE erp.goods_receipt_lines SET qty = 1 WHERE receipt_id = $1', [receiptId]),
      ),
    ).rejects.toThrow();
  });

  it('with a bill discount into Godown: the values add up to the bill exactly; a draft can be deleted', async () => {
    const res = await send(
      'POST',
      '/api/purchasing/receipts',
      'owner',
      draft({
        billNo: 'INV-4480',
        locationId: godown,
        billDiscount: 1001,
        billTotal: 48000,
        lines: [
          { itemId: items['ABEA001'], qty: 3000, unitCost: 10000, lineDiscount: 1000 },
          { itemId: items['ABEA002'], qty: 1000, unitCost: 20001, lineDiscount: 0 },
        ],
      }),
    );
    const id = res.json<{ id: string }>().id;
    const rv = (await send('GET', `/api/purchasing/receipts/${id}`, 'owner')).json<{
      receipt: { rowVersion: string };
    }>().receipt.rowVersion;
    expect(
      (await send('POST', `/api/purchasing/receipts/${id}/post`, 'owner', { rowVersion: rv })).json(),
    ).toMatchObject({
      number: 'GR000002',
    });
    expect(
      await q<{ total: string }>(
        `SELECT sum(value_delta)::text AS total FROM erp.stock_movements WHERE source_type = 'goods_receipt' AND source_id = $1`,
        [id],
      ),
    ).toEqual([{ total: '48000' }]);
    const spare = (await send('POST', '/api/purchasing/receipts', 'owner', draft({ billNo: 'SPARE' }))).json<{
      id: string;
    }>().id;
    expect((await send('DELETE', `/api/purchasing/receipts/${spare}`, 'owner')).statusCode).toBe(200);
    expect((await send('GET', `/api/purchasing/receipts/${spare}`, 'owner')).statusCode).toBe(404);
  });

  it('paid by bank: the bill and its payment, so the supplier is owed nothing more for it', async () => {
    const before = (await ledgerOf(naveed)).balance;
    const res = await send(
      'POST',
      '/api/purchasing/receipts',
      'owner',
      draft({
        billNo: 'INV-4490',
        paidFrom: hbl,
        billTotal: 4998,
        lines: [{ itemId: items['OIL050'], qty: 2500, unitCost: 1999, lineDiscount: 0 }],
      }),
    );
    const id = res.json<{ id: string }>().id;
    const rv = (await send('GET', `/api/purchasing/receipts/${id}`, 'owner')).json<{
      receipt: { rowVersion: string };
    }>().receipt.rowVersion;
    expect(
      (await send('POST', `/api/purchasing/receipts/${id}/post`, 'owner', { rowVersion: rv })).statusCode,
    ).toBe(200);
    expect((await ledgerOf(naveed)).balance).toBe(before);
  });

  // W2-51 (D-160): a cash purchase paid from the safe in the back office; the drawer stays the desk's.
  it('paid from the safe: Post asks first while the safe would go below zero, then the safe pays the bill', async () => {
    const before = (await ledgerOf(naveed)).balance;
    const safeBefore = await safeBalance();
    const res = await send(
      'POST',
      '/api/purchasing/receipts',
      'owner',
      draft({
        billNo: 'INV-4491',
        paidFrom: 'safe',
        billTotal: 4998,
        lines: [{ itemId: items['OIL050'], qty: 2500, unitCost: 1999, lineDiscount: 0 }],
      }),
    );
    expect(res.statusCode, res.body).toBe(201);
    const id = res.json<{ id: string }>().id;
    const got = (await send('GET', `/api/purchasing/receipts/${id}`, 'owner')).json<{
      receipt: { rowVersion: string; paidFrom: string | null };
    }>().receipt;
    expect(got.paidFrom).toBe('safe');
    const warned = await send('POST', `/api/purchasing/receipts/${id}/post`, 'owner', {
      rowVersion: got.rowVersion,
    });
    expect(warned.statusCode).toBe(409);
    expect(warned.json()).toEqual({ error: 'safe_below_zero', balance: safeBefore });
    const posted = await send('POST', `/api/purchasing/receipts/${id}/post`, 'owner', {
      rowVersion: got.rowVersion,
      allowSafeBelowZero: true,
    });
    expect(posted.statusCode, posted.body).toBe(200);
    expect((await ledgerOf(naveed)).balance).toBe(before);
    expect(await safeBalance()).toBe(safeBefore - 4998);
  });

  it('paid from the safe and from a bank at once is refused by the database', async () => {
    const made = await send(
      'POST',
      '/api/purchasing/receipts',
      'owner',
      draft({ billNo: 'INV-4492', paidFrom: hbl }),
    );
    expect(made.statusCode, made.body).toBe(201);
    await expect(
      admin.query('UPDATE erp.goods_receipts SET paid_from_safe = true WHERE id = $1', [
        made.json<{ id: string }>().id,
      ]),
    ).rejects.toThrow(/goods_receipts_paid_from_one_check/);
  });
});

describe('a purchase return (PUR-03)', () => {
  it("can't return more than the receipt still has, and takes stock out and the debt down when posted", async () => {
    const lines = (await send('GET', `/api/purchasing/receipts/${receiptId}`, 'maria')).json<{
      lines: { id: string; itemId: string; qty: number; netUnitCost: number; returnable: number | null }[];
    }>().lines;
    const line = lines.find((l) => l.itemId === items['ABEA001'])!;
    // A posted receipt's line says what is left to send back (W2-16): all 10 before any return.
    expect(line.returnable).toBe(10000);
    const create = (qty: number) =>
      send('POST', '/api/purchasing/returns', 'maria', {
        supplierId: naveed,
        goodsReceiptId: receiptId,
        locationId: shopLocation,
        returnedOn: '2026-11-06',
        reason: 'damaged',
        note: null,
        lines: [{ itemId: line.itemId, receiptLineId: line.id, qty, unitCost: line.netUnitCost }],
      });
    const tooMany = (await create(11000)).json<{ id: string }>().id;
    const rvOf = async (id: string) =>
      (await send('GET', `/api/purchasing/returns/${id}`, 'maria')).json<{
        purchaseReturn: { rowVersion: string };
      }>().purchaseReturn.rowVersion;
    const refused = await send('POST', `/api/purchasing/returns/${tooMany}/post`, 'maria', {
      rowVersion: await rvOf(tooMany),
    });
    expect(refused.statusCode).toBe(400);
    // 11 is more than the receipt had, and more than the shop holds (10; D-145).
    expect(refused.json()).toMatchObject({
      problems: [
        { problem: 'more_than_received', row: 0 },
        { problem: 'not_on_hand', row: 0 },
      ],
    });
    const ok = (await create(2000)).json<{ id: string }>().id;
    const posted = await send('POST', `/api/purchasing/returns/${ok}/post`, 'maria', {
      rowVersion: await rvOf(ok),
    });
    expect(posted.json()).toMatchObject({ number: 'PR000001' });
    expect(
      await q<{ qty: string }>(
        'SELECT qty::text FROM erp.stock_balances WHERE item_id = $1 AND location_id = $2',
        [items['ABEA001'], shopLocation],
      ),
    ).toEqual([{ qty: '8.000' }]);
    const l = await ledgerOf(naveed);
    expect(l.ledger.at(-1)).toMatchObject({ kind: 'purchase_return', number: 'PR000001', amount: -250000 });
    // 2 of the 10 went back; a draft return (the refused 11) counts for nothing.
    const left = (await send('GET', `/api/purchasing/receipts/${receiptId}`, 'maria')).json<{
      lines: { itemId: string; returnable: number | null }[];
    }>().lines;
    expect(left.find((x) => x.itemId === items['ABEA001'])!.returnable).toBe(8000);
    expect(left.find((x) => x.itemId === items['ABEA002'])!.returnable).toBe(2000);
  });
});

describe('a posted receipt and return as documents (W2-41, D-151)', () => {
  type Doc = {
    supplierCode: string | null;
    sheet: { shopName: string; headerLines: string[] };
    createdAt: string;
    postedBy: string | null;
    journal: string | null;
    account: { before: number; after: number } | null;
  };
  type ReceiptDoc = {
    receipt: { createdBy: string | null };
    lines: { code: string | null; unit: string | null; onHand: number | null }[];
    document: Doc & { returns: { number: string; date: string; total: number; cancelled: boolean }[] };
  };
  type ReturnDoc = {
    purchaseReturn: { id: string; createdBy: string | null };
    lines: { unit: string | null }[];
    document: Doc & { supplierBillNo: string | null };
  };
  const journalOf = async (id: string) =>
    (await q<{ number: string }>('SELECT number FROM erp.journal_entries WHERE source_id = $1', [id]))[0]!
      .number;
  /** The supplier's balance just after a document's entries on the ledger, and the sum of them. */
  const around = async (number: string) => {
    const mine = (await ledgerOf(naveed)).ledger.filter((e) => e.number === number);
    const sum = mine.reduce((t, e) => t + e.amount, 0);
    return { before: mine.at(-1)!.balance - sum, after: mine.at(-1)!.balance };
  };

  beforeAll(async () => {
    await q(
      `UPDATE erp.branches SET address = 'Plaza Market, Karachi', phone = '021 3456789'
       WHERE id = (SELECT branch_id FROM erp.locations WHERE id = $1)`,
      [shopLocation],
    );
  });

  it("a posted receipt: the supplier's code, each line's unit, the head, who and when, the journal and the account", async () => {
    const r = (await send('GET', `/api/purchasing/receipts/${receiptId}`, 'maria')).json<ReceiptDoc>();
    expect(r.lines.map((l) => [l.code, l.unit])).toEqual([
      ['ABEA001', 'PCS'],
      ['ABEA002', 'PCS'],
    ]);
    // On hand is for a receipt being typed (W2-74): the stock has moved on since this one.
    expect(r.lines.map((l) => l.onHand)).toEqual([null, null]);
    expect(r.document).toMatchObject({
      supplierCode: '0210',
      sheet: {
        shopName: expect.any(String) as unknown,
        headerLines: ['Plaza Market, Karachi', '021 3456789'],
      },
      createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) as unknown,
      postedBy: 'Maria',
      journal: await journalOf(receiptId),
      account: await around('GR000001'),
    });
    expect(r.document.sheet.shopName).not.toBe('');
    expect(r.receipt.createdBy).toBe('Maria');
  });

  it('a receipt lists the posted returns made from it, not a draft', async () => {
    const r = (await send('GET', `/api/purchasing/receipts/${receiptId}`, 'maria')).json<ReceiptDoc>();
    expect(r.document.returns).toEqual([
      expect.objectContaining({ number: 'PR000001', date: '2026-11-06', total: 250000, cancelled: false }),
    ]);
  });

  it("a posted return: units, the receipt's bill number, the journal and the account", async () => {
    const [ret] = await q<{ id: string }>("SELECT id FROM erp.purchase_returns WHERE number = 'PR000001'");
    const r = (await send('GET', `/api/purchasing/returns/${ret!.id}`, 'maria')).json<ReturnDoc>();
    expect(r.lines.map((l) => l.unit)).toEqual(['PCS']);
    expect(r.document).toMatchObject({
      supplierCode: '0210',
      supplierBillNo: 'INV-4471',
      postedBy: 'Maria',
      journal: await journalOf(ret!.id),
      account: await around('PR000001'),
    });
    expect(r.document.account!.after - r.document.account!.before).toBe(-250000);
  });

  it('a draft has no poster, journal or account, and no returns', async () => {
    const res = await send('POST', '/api/purchasing/receipts', 'maria', {
      supplierId: naveed,
      billNo: 'INV-DOC-1',
      billDate: '2026-11-05',
      receivedOn: '2026-11-06',
      locationId: shopLocation,
      paidFrom: null,
      billDiscount: 0,
      billTotal: 2500,
      notes: null,
      lines: [{ itemId: items['OIL050'], qty: 1000, unitCost: 2500, lineDiscount: 0 }],
    });
    const id = res.json<{ id: string }>().id;
    const r = (await send('GET', `/api/purchasing/receipts/${id}`, 'maria')).json<ReceiptDoc>();
    expect(r.lines.map((l) => l.unit)).toEqual(['LITRE']);
    expect(r.document).toMatchObject({ postedBy: null, journal: null, account: null, returns: [] });
    expect((await send('DELETE', `/api/purchasing/receipts/${id}`, 'maria')).statusCode).toBe(200);
  });
});

describe('a supplier payment by bank (PUR-09)', () => {
  it('is for the owner and the accountant only, and shows on the ledger with the running balance', async () => {
    const pay = (who: string) =>
      send('POST', '/api/purchasing/payments', who, {
        supplierId: naveed,
        paidFrom: hbl,
        amount: 500000,
        paidOn: '2026-11-06',
        reference: 'CHQ 1001',
      });
    expect((await pay('maria')).statusCode).toBe(403);
    const before = (await ledgerOf(naveed)).balance;
    const res = await pay('adil');
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ number: 'SP000001' });
    const l = await ledgerOf(naveed);
    expect(l.balance).toBe(before - 500000);
    expect(l.ledger.at(-1)).toMatchObject({
      kind: 'supplier_payment',
      number: 'SP000001',
      amount: -500000,
      balance: l.balance,
      // Where the money went from, by its name (W2-58).
      place: 'Bank: HBL',
    });
  });

  // W2-51 (D-160)
  it('from the safe: asks first while the safe would go below zero, then Cash in safe pays and the list says so', async () => {
    const pay = (over: Record<string, unknown> = {}) =>
      send('POST', '/api/purchasing/payments', 'owner', {
        supplierId: naveed,
        paidFrom: 'safe',
        amount: 250000,
        paidOn: '2026-11-06',
        reference: null,
        ...over,
      });
    const safeBefore = await safeBalance();
    const warned = await pay();
    expect(warned.statusCode).toBe(409);
    expect(warned.json()).toEqual({ error: 'safe_below_zero', balance: safeBefore });
    const before = (await ledgerOf(naveed)).balance;
    const res = await pay({ allowSafeBelowZero: true });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ number: 'SP000002' });
    expect((await ledgerOf(naveed)).balance).toBe(before - 250000);
    expect(await safeBalance()).toBe(safeBefore - 250000);
    const rows = (
      await send(
        'GET',
        '/api/accounting/documents?type=supplier_payment&from=2026-11-06&to=2026-11-06',
        'owner',
      )
    ).json<{ rows: { number: string | null; from: string | null }[] }>().rows;
    expect(rows.find((r) => r.number === 'SP000002')?.from).toBe('Cash in safe');
  });

  // W2-58 (the owner, on staging): it read "Paid by bank", and its reversal "Entry journal_voucher".
  it('the ledger says it was paid from the safe, and names the voucher that reverses a payment', async () => {
    expect((await ledgerOf(naveed)).ledger.find((e) => e.number === 'SP000002')?.place).toBe('Cash in safe');
    const report = (
      await send(
        'GET',
        `/api/reports/partner-ledger?role=supplier&partyId=${naveed}&from=2026-11-06&to=2026-11-06`,
        'owner',
      )
    ).json<{ lines: { kind: string; number: string; place: string | null }[] }>().lines;
    expect(report.filter((l) => l.kind === 'supplier_payment').map((l) => [l.number, l.place])).toEqual([
      ['SP000001', 'Bank: HBL'],
      ['SP000002', 'Cash in safe'],
    ]);
    expect(report.find((l) => l.kind === 'goods_receipt')?.place).toBeNull();

    const before = (await ledgerOf(naveed)).balance;
    const wrong = await send('POST', '/api/purchasing/payments', 'owner', {
      supplierId: naveed,
      paidFrom: hbl,
      amount: 100000,
      paidOn: '2026-11-06',
      reference: null,
    });
    expect(wrong.statusCode, wrong.body).toBe(201);
    const reversal = await send('POST', '/api/accounting/reverse', 'owner', {
      type: 'supplier_payment',
      id: wrong.json<{ id: string }>().id,
      date: '2026-11-06',
    });
    expect(reversal.statusCode, reversal.body).toBe(201);
    const l = await ledgerOf(naveed);
    expect(l.balance).toBe(before);
    expect(l.ledger.at(-1)).toMatchObject({
      kind: 'journal_voucher',
      number: reversal.json<{ number: string }>().number,
      amount: 100000,
      place: null,
    });
  });
});

describe('deactivating and deleting a supplier', () => {
  const add = async (code: string) =>
    (await send('POST', '/api/purchasing/suppliers', 'maria', { code, name: `Supplier ${code}` })).json<{
      id: string;
    }>().id;
  const rowVersion = async (id: string) =>
    (await send('GET', `/api/purchasing/suppliers/${id}`, 'maria')).json<{
      supplier: { rowVersion: string };
    }>().supplier.rowVersion;
  const status = (id: string, value: 'active' | 'inactive') =>
    rowVersion(id).then((rv) =>
      send('PATCH', `/api/purchasing/suppliers/${id}`, 'maria', { rowVersion: rv, status: value }),
    );

  it('is refused while the shop owes the supplier anything', async () => {
    const res = await status(naveed, 'inactive');
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'balance_open' });
  });

  it('a supplier owed nothing is deactivated, left out of the pickers, and active again', async () => {
    const id = await add('0300');
    expect((await status(id, 'inactive')).statusCode).toBe(200);
    const pickers = (await send('GET', '/api/purchasing/lookups', 'maria')).json<{
      suppliers: { id: string }[];
    }>();
    expect(pickers.suppliers.map((x) => x.id)).not.toContain(id);
    const list = (await send('GET', '/api/purchasing/suppliers', 'maria')).json<{
      suppliers: { id: string; status: string }[];
    }>();
    expect(list.suppliers.find((x) => x.id === id)).toMatchObject({ status: 'inactive' });
    expect((await status(id, 'active')).statusCode).toBe(200);
  });

  it('only a supplier never used can be deleted; the list says which can', async () => {
    const unused = await add('0301');
    const list = (await send('GET', '/api/purchasing/suppliers', 'maria')).json<{
      suppliers: { id: string; deletable: boolean }[];
    }>();
    expect(list.suppliers.find((x) => x.id === unused)?.deletable).toBe(true);
    expect(list.suppliers.find((x) => x.id === naveed)?.deletable).toBe(false);
    const used = await send('DELETE', `/api/purchasing/suppliers/${naveed}`, 'maria');
    expect(used.statusCode).toBe(409);
    expect(used.json()).toMatchObject({ error: 'in_use' });
    expect((await send('DELETE', `/api/purchasing/suppliers/${unused}`, 'maria')).statusCode).toBe(200);
    expect((await send('GET', `/api/purchasing/suppliers/${unused}`, 'maria')).statusCode).toBe(404);
    // Kept in the database, marked deleted (parties are synced: never removed, rule 8).
    expect(await q('SELECT deleted_at IS NOT NULL AS gone FROM erp.parties WHERE id = $1', [unused])).toEqual(
      [{ gone: true }],
    );
  });

  it("a supplier that is some item's default supplier can't be deleted", async () => {
    const id = await add('0302');
    await withTenant(pool, { tenantId: tenant }, (_db, c) =>
      c.query('UPDATE erp.items SET default_supplier_id = $1 WHERE id = $2', [id, items['OIL050']]),
    );
    expect((await send('DELETE', `/api/purchasing/suppliers/${id}`, 'maria')).statusCode).toBe(409);
  });

  it('a salesman may do neither', async () => {
    const id = await add('0303');
    expect((await send('DELETE', `/api/purchasing/suppliers/${id}`, 'sara')).statusCode).toBe(403);
  });
});

describe('the books', () => {
  it('rebuild from the documents without a difference', async () => {
    expect((await checkRebuild(pool, tenant)).differences).toEqual([]);
  });

  it("a rebuild writes the counter's cost prices again, the same as the last purchases (W2-48)", async () => {
    const before = await q(
      'SELECT item_id, cost_price::int FROM erp.item_cost_prices WHERE deleted_at IS NULL',
    );
    expect(before.length).toBeGreaterThan(0);
    await applyRebuild(db.ownerUrl, tenant, { userId: null, now: new Date() });
    expect(
      await q('SELECT item_id, cost_price::int FROM erp.item_cost_prices WHERE deleted_at IS NULL'),
    ).toEqual(expect.arrayContaining(before));
    expect(await q(COST_PRICES_OFF)).toEqual([]);
  });

  it('the lookups say the shop is not live yet, with its locations and banks', async () => {
    const l = (await send('GET', '/api/purchasing/lookups', 'maria')).json<{
      live: boolean;
      locations: { code: string }[];
      bankAccounts: { id: string }[];
      can: { receive: boolean; payByBank: boolean; amend: boolean };
    }>();
    expect(l.live).toBe(false);
    expect(l.locations.map((x) => x.code)).toEqual(expect.arrayContaining(['SHOP', 'GODOWN']));
    expect(l.bankAccounts.map((b) => b.id)).toContain(hbl);
    // A manager may amend or cancel a posted receipt (W2-31, owner answer 2) and a posted return (W2-34, answer 1).
    expect(l.can).toEqual({ receive: true, payByBank: false, amend: true, amendReturn: true });
  });

  it('the lookups carry the lock date, so the screen greys out Post for a locked date (D-108)', async () => {
    const lockDate = async () =>
      (await send('GET', '/api/purchasing/lookups', 'maria')).json<{ lockDate: string | null }>().lockDate;
    expect(await lockDate()).toBeNull();
    await q('UPDATE erp.tenants SET lock_date = $2 WHERE id = $1', [tenant, '2026-10-31']);
    try {
      expect(await lockDate()).toBe('2026-10-31');
    } finally {
      await q('UPDATE erp.tenants SET lock_date = NULL WHERE id = $1', [tenant]);
    }
  });
});

// W2-18 (owner, 2026-11-28): one supplier's bill is posted once. Two numbers are the same bill when they match after
// ignoring case and spaces; another supplier may use the same number; drafts with it still save.
describe("a supplier's bill, posted once (W2-18)", () => {
  const bill = (supplierId: string, billNo: string) => ({
    supplierId,
    billNo,
    billDate: '2026-11-05',
    receivedOn: '2026-11-06',
    locationId: shopLocation,
    paidFrom: null,
    billDiscount: 0,
    billTotal: 1999,
    notes: null,
    lines: [{ itemId: items['OIL050'], qty: 1000, unitCost: 1999, lineDiscount: 0 }],
  });
  const create = async (body: ReturnType<typeof bill>) => {
    const res = await send('POST', '/api/purchasing/receipts', 'maria', body);
    expect(res.statusCode).toBe(201);
    return res.json<{ id: string; rowVersion: string }>();
  };
  const post = (r: { id: string; rowVersion: string }) =>
    send('POST', `/api/purchasing/receipts/${r.id}/post`, 'maria', { rowVersion: r.rowVersion });
  const supplier = async (code: string) =>
    (await send('POST', '/api/purchasing/suppliers', 'maria', { code, name: `Supplier ${code}` })).json<{
      id: string;
    }>().id;
  const lookup = async (supplierId: string, billNo: string, except: string) =>
    (
      await send(
        'GET',
        `/api/purchasing/receipts/bill-no?supplier=${supplierId}&billNo=${encodeURIComponent(billNo)}&except=${except}`,
        'maria',
      )
    ).json<{ posted: { id: string; number: string } | null; drafts: number }>();

  it('a second receipt with a posted bill, in another case and spacing, saves as a draft but is refused at Post', async () => {
    const again = await create(bill(naveed, 'inv -4471 '));
    const view = (await send('GET', `/api/purchasing/receipts/${again.id}`, 'maria')).json<{
      check: { problems: { problem: string; row: number | null }[] };
    }>();
    expect(view.check.problems).toContainEqual({ problem: 'bill_no_taken', row: null });
    expect(await lookup(naveed, 'INV-4471', again.id)).toMatchObject({
      posted: { number: 'GR000001' },
      drafts: 0,
    });
    const refused = await post(again);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: 'bill_no_taken', number: 'GR000001' });
  });

  it('the same number from another supplier posts', async () => {
    const other = await supplier('0310');
    expect((await post(await create(bill(other, 'INV-4471')))).statusCode).toBe(200);
  });

  it('two drafts with the same bill both save, and each is told of the other', async () => {
    const s = await supplier('0311');
    const a = await create(bill(s, 'D-1'));
    await create(bill(s, 'd-1'));
    expect(await lookup(s, 'D-1', a.id)).toEqual({ posted: null, drafts: 1 });
  });

  it('two Posts of the same bill at the same moment: one posts, the other is refused', async () => {
    const s = await supplier('0312');
    const [a, b] = [await create(bill(s, 'RACE-1')), await create(bill(s, 'race-1'))];
    const codes = (await Promise.all([post(a), post(b)])).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 409]);
  });
});

// W2-20 (owner, 2026-11-29): a new supplier's code is suggested, as a new customer's is (owner answer 4 to W1-22),
// with an S: one past the highest S number of any party, deleted and typed ones too.
describe("a new supplier's code (W2-20)", () => {
  const next = async (who = 'maria') => send('GET', '/api/purchasing/suppliers/next-code', who);
  const add = async (code: string) =>
    (await send('POST', '/api/purchasing/suppliers', 'maria', { code, name: `Supplier ${code}` })).json<{
      id: string;
    }>().id;

  it('is S0001 while no party has an S code', async () => {
    const res = await next();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ code: 'S0001' });
  });

  it('is one past the highest S number, even once that supplier is deleted, and counts a typed one', async () => {
    const id = await add('s0041');
    expect((await next()).json()).toEqual({ code: 'S0042' });
    expect((await send('DELETE', `/api/purchasing/suppliers/${id}`, 'maria')).statusCode).toBe(200);
    expect((await next()).json()).toEqual({ code: 'S0042' });
    await add('S900');
    expect((await next()).json()).toEqual({ code: 'S0901' });
  });

  it('is for those who may add a supplier', async () => {
    expect((await next('sara')).statusCode).toBe(403);
  });
});
