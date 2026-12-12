import { TenantSpec } from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTenant, createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import { ROLE_TEMPLATES, type RoleTemplateKey } from '@erp/domain';
import { checkRebuild } from '@erp/posting';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// Amending or cancelling a posted goods receipt (W2-31, D-143; owner answers 1–4): a draft copy changed and posted
// with a reason replaces the version before it, and only the difference reaches stock and the books; a cancellation
// undoes it and frees its bill number. Under RLS, owner and manager only.

const SHOP = 'amend-shop';
const OTHER = 'amend-other';
const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';
const DAY = '2026-11-06';

let db: TestDatabase;
let pool: pg.Pool;
let admin: pg.Client;
let tenant: string;
let items: Record<string, string>;
let shop: string;
let hbl: string;
let naveed = '';
const cookies: Record<string, string> = {};
const app = () => buildApp({ pool, now: () => new Date('2026-11-06T06:00:00.000Z') });

async function addUser(username: string, template: RoleTemplateKey, tenantId = tenant) {
  const hash = await hashPassword(PASSWORD);
  await withTenant(pool, { tenantId }, async (_db, c) => {
    const role = await c.query<{ id: string }>(
      `INSERT INTO erp.roles (tenant_id, name, template_key, permissions, limits) VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [
        tenantId,
        `${username} role`,
        template,
        ROLE_TEMPLATES[template].permissions,
        ROLE_TEMPLATES[template].limits,
      ],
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

const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: string, payload?: unknown) =>
  app().inject({
    method,
    url,
    headers: { origin: ORIGIN, host: HOST },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    cookies: { erp_session: cookies[who]! },
  });

async function login(username: string, code = SHOP) {
  const res = await app().inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { origin: ORIGIN, host: HOST },
    payload: { tenantCode: code, username, password: PASSWORD },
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

interface Line {
  id: string;
  itemId: string | null;
  qty: number;
  unitCost: number;
  lineDiscount: number;
  returnable: number | null;
  netUnitCost: number | null;
}
interface View {
  receipt: {
    id: string;
    number: string | null;
    status: string;
    supplierId: string;
    billNo: string;
    billDate: string;
    receivedOn: string;
    locationId: string;
    paidFrom: string | null;
    billDiscount: number;
    billTotal: number;
    total: number | null;
    notes: string | null;
    rowVersion: string;
    version: number;
    cancelled: boolean;
    amendReason: string | null;
    replaces: { id: string; number: string } | null;
    replacedBy: { id: string; number: string; cancelled: boolean; reason: string | null } | null;
    openAmendment: { id: string } | null;
    createdBy: string | null;
  };
  lines: Line[];
  changes: { itemId: string; code: string | null; removed: { qty: number }; added: { qty: number } }[] | null;
}
const view = async (id: string, who = 'maria') =>
  (await send('GET', `/api/purchasing/receipts/${id}`, who)).json<View>();

/** The draft as the screen sends it back, with these changes. */
const asDraft = (v: View, over: Record<string, unknown> = {}) => ({
  rowVersion: v.receipt.rowVersion,
  supplierId: v.receipt.supplierId,
  billNo: v.receipt.billNo,
  billDate: v.receipt.billDate,
  receivedOn: v.receipt.receivedOn,
  locationId: v.receipt.locationId,
  paidFrom: v.receipt.paidFrom,
  billDiscount: v.receipt.billDiscount,
  billTotal: v.receipt.billTotal,
  notes: v.receipt.notes,
  amendReason: v.receipt.amendReason,
  lines: v.lines.map((l) => ({
    itemId: l.itemId,
    qty: l.qty,
    unitCost: l.unitCost,
    lineDiscount: l.lineDiscount,
  })),
  ...over,
});

async function postReceipt(billNo: string, lines: { code: string; qty: number; cost: number }[], over = {}) {
  const total = lines.reduce((s, l) => s + Math.round((l.qty * l.cost) / 1000), 0);
  const res = await send('POST', '/api/purchasing/receipts', 'maria', {
    supplierId: naveed,
    billNo,
    billDate: DAY,
    receivedOn: DAY,
    locationId: shop,
    paidFrom: null,
    billDiscount: 0,
    billTotal: total,
    notes: null,
    lines: lines.map((l) => ({ itemId: items[l.code], qty: l.qty, unitCost: l.cost, lineDiscount: 0 })),
    ...over,
  });
  expect(res.statusCode).toBe(201);
  const id = res.json<{ id: string }>().id;
  const posted = await send('POST', `/api/purchasing/receipts/${id}/post`, 'maria', {
    rowVersion: res.json<{ rowVersion: string }>().rowVersion,
  });
  expect(posted.statusCode).toBe(200);
  return { id, number: posted.json<{ number: string }>().number };
}

const onHand = async (code: string) =>
  Number(
    (
      await q<{ qty: string }>(
        'SELECT coalesce(sum(qty), 0)::text AS qty FROM erp.stock_balances WHERE item_id = $1 AND location_id = $2',
        [items[code], shop],
      )
    )[0]!.qty,
  );
const balanceOf = async () =>
  (await send('GET', `/api/purchasing/suppliers/${naveed}`, 'maria')).json<{
    balance: number;
    ledger: { kind: string; number: string; amount: number }[];
  }>();

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 6 });
  admin = new pg.Client({ connectionString: db.adminUrl });
  await admin.connect();
  ({ tenantId: tenant } = await setupTenant(db.ownerUrl, TenantSpec.parse({ ...deluxSpec, code: SHOP }), {
    ownerPasswordHash: 'x',
    mustChangePassword: false,
  }));
  const other = await createTenant(db.ownerUrl, 'Other Shop', OTHER);
  items = await withTenant(pool, { tenantId: tenant }, (_db, c) =>
    seedCatalog(c, tenant, [
      { code: 'ABEA001', name: 'ADJUSTER BEARING SALOON', category: 'ABEA', prices: { RETAIL: 160000 } },
      { code: 'ABEA002', name: 'ADJUSTER BEARING EVERY', category: 'ABEA', prices: { RETAIL: 60000 } },
      { code: 'AFLT001', name: 'AIR FILTER', category: 'ABEA', prices: { RETAIL: 90000 } },
    ]),
  );
  [shop, hbl] = await withTenant(pool, { tenantId: tenant }, async (_db, c) => [
    (await c.query<{ id: string }>("SELECT id FROM erp.locations WHERE code = 'SHOP'")).rows[0]!.id,
    (await c.query<{ id: string }>("SELECT id FROM erp.bank_accounts WHERE code = 'hbl'")).rows[0]!.id,
  ]);
  await addUser('owner', 'owner');
  await addUser('maria', 'manager');
  await addUser('pat', 'purchaser');
  await addUser('otto', 'owner', other);
  for (const u of ['owner', 'maria', 'pat']) await login(u);
  await login('otto', OTHER);
  const s = await send('POST', '/api/purchasing/suppliers', 'maria', { code: '0210', name: 'Naveed Glass' });
  naveed = s.json<{ id: string }>().id;
});

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await db?.drop();
});

let first = { id: '', number: '' };
let draftId = '';

describe('Amend receipt (W2-31)', () => {
  it('opens a draft copy with every line, for the owner and the manager only (owner answer 2)', async () => {
    first = await postReceipt('INV-100', [
      { code: 'ABEA001', qty: 10000, cost: 125000 },
      { code: 'ABEA002', qty: 5000, cost: 45000 },
      { code: 'AFLT001', qty: 2000, cost: 30000 },
    ]);
    expect(first.number).toBe('GR000001');
    expect((await send('POST', `/api/purchasing/receipts/${first.id}/amend`, 'pat')).statusCode).toBe(403);
    expect((await send('POST', `/api/purchasing/receipts/${first.id}/amend`, 'otto')).statusCode).toBe(404);
    const res = await send('POST', `/api/purchasing/receipts/${first.id}/amend`, 'maria');
    expect(res.statusCode).toBe(201);
    draftId = res.json<{ id: string }>().id;
    const d = await view(draftId);
    expect(d.receipt).toMatchObject({
      number: null,
      status: 'draft',
      version: 1,
      billNo: 'INV-100',
      receivedOn: DAY,
      replaces: { id: first.id, number: 'GR000001' },
      amendReason: null,
    });
    expect(d.lines.map((l) => [l.itemId, l.qty, l.unitCost])).toEqual([
      [items['ABEA001'], 10000, 125000],
      [items['ABEA002'], 5000, 45000],
      [items['AFLT001'], 2000, 30000],
    ]);
    // Amend again while the draft is open: the same draft.
    const again = await send('POST', `/api/purchasing/receipts/${first.id}/amend`, 'owner');
    expect(again.statusCode).toBe(200);
    expect(again.json<{ id: string }>().id).toBe(draftId);
    expect((await view(first.id)).receipt.openAmendment).toEqual({ id: draftId });
  });

  it("keeps the receipt's date and location, and the purchaser can't save it", async () => {
    const d = await view(draftId);
    const moved = await send(
      'PUT',
      `/api/purchasing/receipts/${draftId}`,
      'maria',
      asDraft(d, { receivedOn: '2026-11-05' }),
    );
    expect(moved.statusCode).toBe(400);
    expect(moved.json()).toEqual({ error: 'amend_keeps_date_and_location' });
    expect((await send('PUT', `/api/purchasing/receipts/${draftId}`, 'pat', asDraft(d))).statusCode).toBe(
      403,
    );
  });

  it('needs a reason (owner answer 3), then replaces the version and moves only the difference', async () => {
    let d = await view(draftId);
    const lines = asDraft(d).lines.map((l) => (l.itemId === items['ABEA002'] ? { ...l, qty: 3000 } : l));
    let saved = await send(
      'PUT',
      `/api/purchasing/receipts/${draftId}`,
      'maria',
      asDraft(d, { lines, billTotal: 1445000 }),
    );
    expect(saved.statusCode).toBe(200);
    d = await view(draftId);
    expect(d.changes).toEqual([
      expect.objectContaining({
        itemId: items['ABEA002'],
        code: 'ABEA002',
        removed: { qty: 2000, value: 90000 },
      }),
    ]);
    const noReason = await send('POST', `/api/purchasing/receipts/${draftId}/post`, 'maria', {
      rowVersion: d.receipt.rowVersion,
    });
    expect(noReason.statusCode).toBe(400);
    expect(noReason.json()).toMatchObject({ error: 'amendment', problems: [{ problem: 'reason_required' }] });
    saved = await send(
      'PUT',
      `/api/purchasing/receipts/${draftId}`,
      'maria',
      asDraft(d, { amendReason: '3 bearings came, not 5' }),
    );
    const posted = await send('POST', `/api/purchasing/receipts/${draftId}/post`, 'maria', {
      rowVersion: saved.json<{ rowVersion: string }>().rowVersion,
    });
    expect(posted.statusCode).toBe(200);
    expect(posted.json()).toEqual({ number: 'GR000001-1' });

    expect([await onHand('ABEA001'), await onHand('ABEA002'), await onHand('AFLT001')]).toEqual([10, 3, 2]);
    // Only the lowered line moved, out at its own cost.
    expect(
      await q(
        `SELECT item_id, (qty_delta * 1000)::int AS qty, value_delta::int AS value FROM erp.stock_movements
         WHERE source_type = 'receipt_amendment' AND source_id = $1`,
        [draftId],
      ),
    ).toEqual([{ item_id: items['ABEA002'], qty: -2000, value: -90000 }]);
    const old = await view(first.id);
    expect(old.receipt.replacedBy).toMatchObject({
      id: draftId,
      number: 'GR000001-1',
      cancelled: false,
      reason: '3 bearings came, not 5',
    });
    expect((await view(draftId)).receipt).toMatchObject({ status: 'posted', number: 'GR000001-1' });
    // The supplier's account: GR000001 reversed, GR000001-1 posted.
    const l = await balanceOf();
    expect(l.balance).toBe(1445000);
    expect(l.ledger.map((e) => [e.number, e.amount])).toEqual([
      ['GR000001', 1535000],
      ['GR000001', -1535000],
      ['GR000001-1', 1445000],
    ]);
  });

  it('only the current version can be amended; it can be amended again, and the last cost follows it (owner answer 4)', async () => {
    const refused = await send('POST', `/api/purchasing/receipts/${first.id}/amend`, 'maria');
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({ error: 'replaced', number: 'GR000001-1' });
    const res = await send('POST', `/api/purchasing/receipts/${draftId}/amend`, 'owner');
    expect(res.statusCode).toBe(201);
    const second = res.json<{ id: string }>().id;
    const d = await view(second, 'owner');
    expect(d.receipt.version).toBe(2);
    const lines = asDraft(d).lines.map((l) =>
      l.itemId === items['ABEA001'] ? { ...l, unitCost: 130000 } : l,
    );
    const saved = await send(
      'PUT',
      `/api/purchasing/receipts/${second}`,
      'owner',
      asDraft(d, { lines, billTotal: 1495000, amendReason: 'Rate was Rs 1,300' }),
    );
    const posted = await send('POST', `/api/purchasing/receipts/${second}/post`, 'owner', {
      rowVersion: saved.json<{ rowVersion: string }>().rowVersion,
    });
    expect(posted.json()).toEqual({ number: 'GR000001-2' });
    expect(
      await q('SELECT avg_cost::int, last_cost::int FROM erp.item_costs WHERE item_id = $1', [
        items['ABEA001'],
      ]),
    ).toEqual([{ avg_cost: 130000, last_cost: 130000 }]);
    // The counter's cost price follows the amended rate (W2-48, D-157).
    expect(
      await q('SELECT cost_price::int FROM erp.item_cost_prices WHERE item_id = $1', [items['ABEA001']]),
    ).toEqual([{ cost_price: 130000 }]);
    draftId = second;
  });

  it('is refused when the shop no longer holds the pieces to take out (owner answer 1)', async () => {
    // A stock count already took 8 out.
    const adj = await send('POST', '/api/inventory/adjustments', 'owner', {
      locationId: shop,
      adjustedOn: DAY,
      reason: 'lost',
      note: null,
      lines: [{ itemId: items['ABEA001'], qty: -8000 }],
    });
    const adjPosted = await send(
      'POST',
      `/api/inventory/adjustments/${adj.json<{ id: string }>().id}/post`,
      'owner',
      {
        rowVersion: adj.json<{ rowVersion: string }>().rowVersion,
      },
    );
    expect(adjPosted.statusCode).toBe(200);
    const third = (await send('POST', `/api/purchasing/receipts/${draftId}/amend`, 'owner')).json<{
      id: string;
    }>().id;
    const d = await view(third, 'owner');
    const lines = asDraft(d).lines.map((l) => (l.itemId === items['ABEA001'] ? { ...l, qty: 5000 } : l));
    const saved = await send(
      'PUT',
      `/api/purchasing/receipts/${third}`,
      'owner',
      asDraft(d, { lines, billTotal: 845000, amendReason: 'Only 5 came' }),
    );
    const posted = await send('POST', `/api/purchasing/receipts/${third}/post`, 'owner', {
      rowVersion: saved.json<{ rowVersion: string }>().rowVersion,
    });
    expect(posted.statusCode).toBe(400);
    expect(posted.json()).toMatchObject({
      error: 'amendment',
      problems: [{ problem: 'not_on_hand', itemId: items['ABEA001'], onHand: 2000 }],
    });
    expect(await onHand('ABEA001')).toBe(2);
    expect((await send('DELETE', `/api/purchasing/receipts/${third}`, 'owner')).statusCode).toBe(200);
  });

  it('a return counts across versions: an amendment keeps at least what was returned, and a cancel is refused', async () => {
    const current = await view(draftId);
    const line = current.lines.find((l) => l.itemId === items['AFLT001'])!;
    expect(line.returnable).toBe(2000);
    const back = await send('POST', '/api/purchasing/returns', 'maria', {
      supplierId: naveed,
      goodsReceiptId: draftId,
      locationId: shop,
      returnedOn: DAY,
      reason: 'damaged',
      note: null,
      lines: [{ itemId: line.itemId, receiptLineId: line.id, qty: 1000, unitCost: line.netUnitCost }],
    });
    const backPosted = await send(
      'POST',
      `/api/purchasing/returns/${back.json<{ id: string }>().id}/post`,
      'maria',
      {
        rowVersion: back.json<{ rowVersion: string }>().rowVersion,
      },
    );
    expect(backPosted.statusCode).toBe(200);
    expect((await view(first.id)).lines.every((l) => l.returnable === 0)).toBe(true);

    const cancel = await send('POST', `/api/purchasing/receipts/${draftId}/cancel`, 'owner', {
      reason: 'Twice',
    });
    expect(cancel.statusCode).toBe(400);
    // Earlier steps also took pieces away (the count, the return): a cancel can't take out what isn't there.
    expect(cancel.json()).toEqual({
      error: 'amendment',
      problems: [
        { problem: 'has_returns', itemId: null },
        { problem: 'not_on_hand', itemId: items['ABEA001'], onHand: 2000 },
        { problem: 'not_on_hand', itemId: items['AFLT001'], onHand: 1000 },
      ],
    });

    const next = (await send('POST', `/api/purchasing/receipts/${draftId}/amend`, 'owner')).json<{
      id: string;
    }>().id;
    const d = await view(next, 'owner');
    const lines = asDraft(d).lines.filter((l) => l.itemId !== items['AFLT001']);
    const saved = await send(
      'PUT',
      `/api/purchasing/receipts/${next}`,
      'owner',
      asDraft(d, { lines, billTotal: 1435000, amendReason: 'No filters' }),
    );
    const posted = await send('POST', `/api/purchasing/receipts/${next}/post`, 'owner', {
      rowVersion: saved.json<{ rowVersion: string }>().rowVersion,
    });
    expect(posted.statusCode).toBe(400);
    expect(posted.json()).toMatchObject({
      error: 'amendment',
      // The returned filter is gone from the shop too, so taking both away also finds only 1 there.
      problems: [
        { problem: 'below_returned', itemId: items['AFLT001'], returned: 1000 },
        { problem: 'not_on_hand', itemId: items['AFLT001'], onHand: 1000 },
      ],
    });
    expect((await send('DELETE', `/api/purchasing/receipts/${next}`, 'owner')).statusCode).toBe(200);
  });
});

describe('Cancel receipt (W2-31)', () => {
  it('undoes a receipt posted by mistake and frees its bill number', async () => {
    const before = (await balanceOf()).balance;
    const stock = await onHand('ABEA002');
    const twice = await postReceipt('INV-200', [{ code: 'ABEA002', qty: 4000, cost: 45000 }], {
      paidFrom: hbl,
    });
    const again = await send('POST', '/api/purchasing/receipts', 'maria', {
      supplierId: naveed,
      billNo: 'inv-200',
      billDate: DAY,
      receivedOn: DAY,
      locationId: shop,
      paidFrom: null,
      billDiscount: 0,
      billTotal: 180000,
      notes: null,
      lines: [{ itemId: items['ABEA002'], qty: 4000, unitCost: 45000, lineDiscount: 0 }],
    });
    const againId = again.json<{ id: string }>().id;
    const refused = await send('POST', `/api/purchasing/receipts/${againId}/post`, 'maria', {
      rowVersion: again.json<{ rowVersion: string }>().rowVersion,
    });
    expect(refused.json()).toMatchObject({ error: 'bill_no_taken', number: twice.number });

    expect(
      (await send('POST', `/api/purchasing/receipts/${twice.id}/cancel`, 'pat', { reason: 'x' })).statusCode,
    ).toBe(403);
    const noReason = await send('POST', `/api/purchasing/receipts/${twice.id}/cancel`, 'maria', {
      reason: '  ',
    });
    expect(noReason.json()).toMatchObject({ error: 'amendment', problems: [{ problem: 'reason_required' }] });
    const cancelled = await send('POST', `/api/purchasing/receipts/${twice.id}/cancel`, 'maria', {
      reason: 'Posted under the wrong bill',
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toEqual({ number: `${twice.number}-1` });
    expect(await onHand('ABEA002')).toBe(stock);
    // It was paid by bank: the payment stays, so the supplier now owes the shop for it (an advance).
    expect((await balanceOf()).balance).toBe(before - 180000);
    expect((await view(twice.id)).receipt.replacedBy).toMatchObject({
      cancelled: true,
      reason: 'Posted under the wrong bill',
    });
    // W2-32: the cancellation says who made it. W2-33: the list shows the receipt cancelled, not the cancellation.
    const cancellationId = (await view(twice.id)).receipt.replacedBy!.id;
    expect((await view(cancellationId)).receipt).toMatchObject({ cancelled: true, createdBy: 'Maria' });
    const listed = (await send('GET', '/api/purchasing/receipts', 'maria')).json<{
      receipts: { number: string | null }[];
    }>().receipts;
    expect(listed.find((x) => x.number === twice.number)).toEqual(
      expect.objectContaining({ cancelled: true, amount: 180000 }),
    );
    expect(listed.find((x) => x.number === twice.number)).not.toHaveProperty('cancelReason');
    expect(listed.find((x) => x.number === `${twice.number}-1`)).toBeUndefined();
    expect(
      (await send('POST', `/api/purchasing/receipts/${twice.id}/cancel`, 'maria', { reason: 'x' }))
        .statusCode,
    ).toBe(409);

    const rv = (await view(againId)).receipt.rowVersion;
    const now = await send('POST', `/api/purchasing/receipts/${againId}/post`, 'maria', { rowVersion: rv });
    expect(now.statusCode).toBe(200);
  });

  it('is refused while a draft amendment is open, and one of two at once wins', async () => {
    const r = await postReceipt('INV-300', [{ code: 'ABEA001', qty: 1000, cost: 125000 }]);
    const open = (await send('POST', `/api/purchasing/receipts/${r.id}/amend`, 'maria')).json<{
      id: string;
    }>().id;
    const refused = await send('POST', `/api/purchasing/receipts/${r.id}/cancel`, 'maria', {
      reason: 'Twice',
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({ error: 'draft_open', id: open });
    await send('DELETE', `/api/purchasing/receipts/${open}`, 'maria');
    const both = await Promise.all([
      send('POST', `/api/purchasing/receipts/${r.id}/cancel`, 'maria', { reason: 'Twice' }),
      send('POST', `/api/purchasing/receipts/${r.id}/amend`, 'owner'),
    ]);
    // The cancel (200) or the amendment (201) wins; the other is refused.
    const codes = both.map((x) => x.statusCode);
    expect(codes.filter((c) => c === 409)).toHaveLength(1);
    expect(codes.filter((c) => c === 200 || c === 201)).toHaveLength(1);
  });
});

describe('the reports and the books after amendments and cancellations', () => {
  it('the purchase register counts only current versions, and equals the purchases in Stock and purchases', async () => {
    const register = (
      await send('GET', `/api/reports/purchase-register?from=${DAY}&to=${DAY}`, 'owner')
    ).json<{ rows: { number: string; state: string }[]; total: { receipts: number } }>();
    expect(register.rows.filter((r) => r.number === 'GR000001')).toEqual([
      expect.objectContaining({ state: 'replaced' }),
    ]);
    const pl = (await send('GET', `/api/reports/profit-loss?from=${DAY}&to=${DAY}`, 'owner')).json<{
      stock: { purchases: number };
    }>();
    expect(register.total.receipts).toBe(pl.stock.purchases);
  });

  it('the receipts list shows each receipt once, as it stands now (W2-33)', async () => {
    const list = (await send('GET', '/api/purchasing/receipts', 'maria')).json<{
      receipts: { number: string | null; cancelled: boolean }[];
    }>().receipts;
    const numbers = list.map((r) => r.number);
    // Amended twice: only the latest version.
    expect(numbers).not.toContain('GR000001');
    expect(numbers).not.toContain('GR000001-1');
    expect(list.find((r) => r.number === 'GR000001-2')).toMatchObject({ cancelled: false });
    // Cancelled: the receipt, marked; not the cancellation.
    expect(list.find((r) => r.number === 'GR000002')).toMatchObject({ cancelled: true });
    expect(numbers).not.toContain('GR000002-1');
    expect(list.every((r) => !('replacedBy' in r))).toBe(true);
  });

  it('a rebuild from the documents finds the same ledgers', async () => {
    expect((await checkRebuild(pool, tenant)).differences).toEqual([]);
  });

  it("leaves every counter's cost price on the last purchase, after amendments and cancellations (W2-48)", async () => {
    expect(await q(COST_PRICES_OFF)).toEqual([]);
  });
});
