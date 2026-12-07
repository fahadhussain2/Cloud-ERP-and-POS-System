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

// Amending or cancelling a posted purchase return (W2-34, D-144; owner answers 1–4): a draft copy changed and posted
// with a reason replaces the version before it, and only the difference reaches stock and the books; pieces no longer
// returned come back in at the cost they went out at. A cancellation undoes it, and a receipt counts only current
// returns. Under RLS, owner and manager only.

const SHOP = 'return-amend-shop';
const OTHER = 'return-amend-other';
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
let naveed = '';
let kashif = '';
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

const q = async <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
  (await admin.query<T>(sql, params)).rows;

interface ReturnLineView {
  id: string;
  itemId: string | null;
  receiptLineId: string | null;
  qty: number;
  unitCost: number;
  returnable: number | null;
}
interface ReturnViewBody {
  purchaseReturn: {
    id: string;
    number: string | null;
    status: string;
    supplierId: string | null;
    goodsReceiptId: string | null;
    locationId: string;
    returnedOn: string;
    reason: string | null;
    note: string | null;
    total: number | null;
    rowVersion: string;
    version: number;
    cancelled: boolean;
    amendReason: string | null;
    replaces: { id: string; number: string } | null;
    replacedBy: { id: string; number: string; cancelled: boolean; reason: string | null } | null;
    openAmendment: { id: string } | null;
    createdBy: string | null;
  };
  lines: ReturnLineView[];
  check: { problems: { problem: string; row: number | null }[]; total: number | null };
  onHand: Record<string, number> | null;
  changes: { itemId: string; before: { qty: number }; after: { qty: number } }[] | null;
}
const view = async (id: string, who = 'maria') =>
  (await send('GET', `/api/purchasing/returns/${id}`, who)).json<ReturnViewBody>();

/** The draft return as the screen sends it back, with these changes. */
const asDraft = (v: ReturnViewBody, over: Record<string, unknown> = {}) => ({
  rowVersion: v.purchaseReturn.rowVersion,
  supplierId: v.purchaseReturn.supplierId,
  goodsReceiptId: v.purchaseReturn.goodsReceiptId,
  locationId: v.purchaseReturn.locationId,
  returnedOn: v.purchaseReturn.returnedOn,
  reason: v.purchaseReturn.reason,
  note: v.purchaseReturn.note,
  amendReason: v.purchaseReturn.amendReason,
  lines: v.lines.map((l) => ({
    itemId: l.itemId,
    receiptLineId: l.receiptLineId,
    qty: l.qty,
    unitCost: l.unitCost,
  })),
  ...over,
});

interface ReceiptLine {
  id: string;
  itemId: string;
  qty: number;
  unitCost: number;
  lineDiscount: number;
  returnable: number | null;
}
const receiptView = async (id: string) =>
  (await send('GET', `/api/purchasing/receipts/${id}`, 'maria')).json<{
    receipt: { id: string; number: string; rowVersion: string; billNo: string; billTotal: number };
    lines: ReceiptLine[];
  }>();

async function postReceipt(billNo: string, lines: { code: string; qty: number; cost: number }[]) {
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
  });
  expect(res.statusCode).toBe(201);
  const id = res.json<{ id: string }>().id;
  const posted = await send('POST', `/api/purchasing/receipts/${id}/post`, 'maria', {
    rowVersion: res.json<{ rowVersion: string }>().rowVersion,
  });
  expect(posted.statusCode).toBe(200);
  return { id, number: posted.json<{ number: string }>().number };
}

/** A return from the receipt `receiptId`: `qty` pieces of each item named, at the receipt's cost. */
async function postReturn(receiptId: string, take: Record<string, number>) {
  const r = await receiptView(receiptId);
  const res = await send('POST', '/api/purchasing/returns', 'maria', {
    supplierId: naveed,
    goodsReceiptId: receiptId,
    locationId: shop,
    returnedOn: DAY,
    reason: 'damaged',
    note: null,
    lines: Object.entries(take).map(([code, qty]) => {
      const line = r.lines.find((l) => l.itemId === items[code])!;
      return { itemId: line.itemId, receiptLineId: line.id, qty, unitCost: line.unitCost };
    }),
  });
  expect(res.statusCode).toBe(201);
  const id = res.json<{ id: string }>().id;
  const posted = await send('POST', `/api/purchasing/returns/${id}/post`, 'maria', {
    rowVersion: res.json<{ rowVersion: string }>().rowVersion,
  });
  expect(posted.statusCode).toBe(200);
  return { id, number: posted.json<{ number: string }>().number };
}

/** Saves the draft amendment `id` with these changes and posts it. */
async function amendAndPost(id: string, over: Record<string, unknown>) {
  const saved = await send('PUT', `/api/purchasing/returns/${id}`, 'maria', asDraft(await view(id), over));
  expect(saved.statusCode).toBe(200);
  return send('POST', `/api/purchasing/returns/${id}/post`, 'maria', {
    rowVersion: saved.json<{ rowVersion: string }>().rowVersion,
  });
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
const supplierOf = async (id = naveed) =>
  (await send('GET', `/api/purchasing/suppliers/${id}`, 'maria')).json<{
    balance: number;
    ledger: { kind: string; number: string; amount: number }[];
  }>();
/** The stock movements a posting of `type` for the document `id` wrote. */
const movementsOf = (type: string, id: string) =>
  q<{ item_id: string; qty: string; unit_cost: string; value: string }>(
    `SELECT item_id, qty_delta::text AS qty, unit_cost::text, value_delta::text AS value FROM erp.stock_movements
     WHERE source_type = $1 AND source_id = $2 ORDER BY item_id, qty_delta`,
    [type, id],
  );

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
      { code: 'OILF001', name: 'OIL FILTER', category: 'ABEA', prices: { RETAIL: 50000 } },
    ]),
  );
  shop = await withTenant(
    pool,
    { tenantId: tenant },
    async (_db, c) =>
      (await c.query<{ id: string }>("SELECT id FROM erp.locations WHERE code = 'SHOP'")).rows[0]!.id,
  );
  await addUser('owner', 'owner');
  await addUser('maria', 'manager');
  await addUser('pat', 'purchaser');
  await addUser('otto', 'owner', other);
  for (const u of ['owner', 'maria', 'pat']) await login(u);
  await login('otto', OTHER);
  naveed = (
    await send('POST', '/api/purchasing/suppliers', 'maria', { code: '0210', name: 'Naveed Glass' })
  ).json<{
    id: string;
  }>().id;
  kashif = (
    await send('POST', '/api/purchasing/suppliers', 'maria', { code: '0211', name: 'Kashif Traders' })
  ).json<{ id: string }>().id;
});

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await db?.drop();
});

let receipt = { id: '', number: '' };
let first = { id: '', number: '' };
let draftId = '';

describe('Amend return (W2-34)', () => {
  it('opens a draft copy with every line, for the owner and the manager only (owner answer 1)', async () => {
    receipt = await postReceipt('INV-500', [
      { code: 'ABEA001', qty: 10000, cost: 125000 },
      { code: 'ABEA002', qty: 5000, cost: 45000 },
    ]);
    first = await postReturn(receipt.id, { ABEA001: 3000, ABEA002: 2000 });
    expect(first.number).toBe('PR000001');

    expect((await send('POST', `/api/purchasing/returns/${first.id}/amend`, 'pat')).statusCode).toBe(403);
    const made = await send('POST', `/api/purchasing/returns/${first.id}/amend`, 'maria');
    expect(made.statusCode).toBe(201);
    draftId = made.json<{ id: string }>().id;
    // Amend again opens the same draft.
    const again = await send('POST', `/api/purchasing/returns/${first.id}/amend`, 'owner');
    expect(again.json()).toMatchObject({ id: draftId });

    const draft = await view(draftId);
    expect(draft.purchaseReturn).toMatchObject({
      status: 'draft',
      number: null,
      version: 1,
      replaces: { id: first.id, number: 'PR000001' },
      goodsReceiptId: receipt.id,
      reason: 'damaged',
    });
    expect(draft.lines.map((l) => [l.itemId, l.qty, l.unitCost])).toEqual([
      [items['ABEA001'], 3000, 125000],
      [items['ABEA002'], 2000, 45000],
    ]);
    expect((await view(first.id)).purchaseReturn.openAmendment).toEqual({ id: draftId });

    const lookups = async (who: string) =>
      (await send('GET', '/api/purchasing/lookups', who)).json<{ can: Record<string, boolean> }>().can;
    expect((await lookups('maria')).amendReturn).toBe(true);
    expect((await lookups('pat')).amendReturn).toBe(false);
    // The purchaser can't open, change or delete a draft amendment either.
    expect(
      (await send('PUT', `/api/purchasing/returns/${draftId}`, 'pat', asDraft(await view(draftId))))
        .statusCode,
    ).toBe(403);
    expect((await send('DELETE', `/api/purchasing/returns/${draftId}`, 'pat')).statusCode).toBe(403);
  });

  it('keeps the date, the location and the receipt', async () => {
    const v = await view(draftId);
    for (const over of [{ returnedOn: '2026-11-05' }, { locationId: null }, { goodsReceiptId: null }]) {
      const res = await send('PUT', `/api/purchasing/returns/${draftId}`, 'maria', asDraft(v, over));
      expect(res.statusCode).toBe(400);
    }
    // Linked to a receipt: the supplier is the receipt's.
    const res = await send(
      'PUT',
      `/api/purchasing/returns/${draftId}`,
      'maria',
      asDraft(v, { supplierId: kashif }),
    );
    expect(res.json()).toEqual({ error: 'amend_keeps_date_and_location' });
  });

  it('posts only the difference: fewer pieces come back in at the cost they went out at; the other line moves nothing', async () => {
    const a1 = await onHand('ABEA001');
    const a2 = await onHand('ABEA002');
    const balance = (await supplierOf()).balance;
    const lines = (await view(draftId)).lines;
    const fewer = lines.map((l) => ({
      itemId: l.itemId,
      receiptLineId: l.receiptLineId,
      qty: l.itemId === items['ABEA001'] ? 1000 : l.qty,
      unitCost: l.unitCost,
    }));
    // No reason: refused (owner answer 3).
    const noReason = await amendAndPost(draftId, { lines: fewer, amendReason: null });
    expect(noReason.statusCode).toBe(400);
    expect(noReason.json()).toMatchObject({ error: 'amendment', problems: [{ problem: 'reason_required' }] });

    const posted = await amendAndPost(draftId, { lines: fewer, amendReason: 'Only one was damaged' });
    expect(posted.statusCode).toBe(200);
    expect(posted.json()).toEqual({ number: 'PR000001-1' });

    expect(await onHand('ABEA001')).toBe(a1 + 2);
    expect(await onHand('ABEA002')).toBe(a2);
    // Back at the cost they went out at: the original return's own movement cost.
    const out = await movementsOf('purchase_return', first.id);
    const back = await movementsOf('return_amendment', draftId);
    expect(back).toEqual([
      {
        item_id: items['ABEA001'],
        qty: '2.000',
        unit_cost: out.find((m) => m.item_id === items['ABEA001'])!.unit_cost,
        value: String((Number(out.find((m) => m.item_id === items['ABEA001'])!.value) * -2) / 3),
      },
    ]);
    // The supplier is owed Rs 2,500 more: the old debit note reversed, then the new one.
    const after = await supplierOf();
    expect(after.balance).toBe(balance + 250000);
    expect(after.ledger.slice(-2).map((e) => [e.kind, e.number, e.amount])).toEqual([
      ['return_amendment', 'PR000001', 465000],
      ['return_amendment', 'PR000001-1', -215000],
    ]);
    expect((await view(first.id)).purchaseReturn.replacedBy).toMatchObject({
      number: 'PR000001-1',
      cancelled: false,
      reason: 'Only one was damaged',
    });
    // Only current returns count against the receipt: 10 received, 1 returned now.
    const r = await receiptView(receipt.id);
    expect(r.lines.find((l) => l.itemId === items['ABEA001'])!.returnable).toBe(9000);
    // The replaced version can't be amended or cancelled again.
    expect((await send('POST', `/api/purchasing/returns/${first.id}/amend`, 'maria')).statusCode).toBe(409);
    expect(
      (await send('POST', `/api/purchasing/returns/${first.id}/cancel`, 'maria', { reason: 'x' })).statusCode,
    ).toBe(409);
  });

  it("counts the receipt line's limit without the return's own versions, and still refuses more than it has", async () => {
    const made = await send('POST', `/api/purchasing/returns/${draftId}/amend`, 'maria');
    const second = made.json<{ id: string }>().id;
    const v = await view(second);
    const take = (n: number) =>
      v.lines.map((l) => ({
        itemId: l.itemId,
        receiptLineId: l.receiptLineId,
        qty: l.itemId === items['ABEA001'] ? n : l.qty,
        unitCost: l.unitCost,
      }));
    const tooMany = await amendAndPost(second, { lines: take(11000), amendReason: 'All ten went back' });
    expect(tooMany.statusCode).toBe(400);
    // 11 is more than the receipt had (10), and more than the shop can give (9 held + the 1 this replaces; D-145).
    expect(tooMany.json()).toMatchObject({
      error: 'invalid',
      problems: [
        { problem: 'more_than_received', row: 0 },
        { problem: 'not_on_hand', row: 0 },
      ],
    });
    const all = await amendAndPost(second, { lines: take(10000), amendReason: 'All ten went back' });
    expect(all.statusCode).toBe(200);
    expect(all.json()).toEqual({ number: 'PR000001-2' });
  });

  it('on a return without a receipt, changes the supplier: the debit note moves from one to the other', async () => {
    const res = await send('POST', '/api/purchasing/returns', 'maria', {
      supplierId: naveed,
      goodsReceiptId: null,
      locationId: shop,
      returnedOn: DAY,
      reason: 'wrong_item',
      note: null,
      lines: [{ itemId: items['ABEA002'], receiptLineId: null, qty: 1000, unitCost: 45000 }],
    });
    const id = res.json<{ id: string }>().id;
    const posted = await send('POST', `/api/purchasing/returns/${id}/post`, 'maria', {
      rowVersion: res.json<{ rowVersion: string }>().rowVersion,
    });
    expect(posted.statusCode).toBe(200);
    const naveedBefore = (await supplierOf()).balance;
    const kashifBefore = (await supplierOf(kashif)).balance;
    const stock = await onHand('ABEA002');
    const amended = (await send('POST', `/api/purchasing/returns/${id}/amend`, 'maria')).json<{
      id: string;
    }>().id;
    const done = await amendAndPost(amended, { supplierId: kashif, amendReason: 'Sent back to Kashif' });
    expect(done.statusCode).toBe(200);
    expect((await supplierOf()).balance).toBe(naveedBefore + 45000);
    expect((await supplierOf(kashif)).balance).toBe(kashifBefore - 45000);
    expect(await onHand('ABEA002')).toBe(stock);
  });
});

describe('Cancel return (W2-34)', () => {
  let r2 = { id: '', number: '' };
  let back = { id: '', number: '' };

  it('undoes the return at once: the pieces back, the debit note reversed', async () => {
    r2 = await postReceipt('INV-600', [{ code: 'AFLT001', qty: 4000, cost: 30000 }]);
    const stock = await onHand('AFLT001');
    const balance = (await supplierOf()).balance;
    back = await postReturn(r2.id, { AFLT001: 1000 });
    expect(await onHand('AFLT001')).toBe(stock - 1);

    expect(
      (await send('POST', `/api/purchasing/returns/${back.id}/cancel`, 'pat', { reason: 'x' })).statusCode,
    ).toBe(403);
    const noReason = await send('POST', `/api/purchasing/returns/${back.id}/cancel`, 'maria', {
      reason: ' ',
    });
    expect(noReason.json()).toMatchObject({ error: 'amendment', problems: [{ problem: 'reason_required' }] });
    const cancelled = await send('POST', `/api/purchasing/returns/${back.id}/cancel`, 'maria', {
      reason: 'The supplier refused it',
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toEqual({ number: `${back.number}-1` });
    expect(await onHand('AFLT001')).toBe(stock);
    // As before the return: the supplier is owed the whole bill again.
    expect((await supplierOf()).balance).toBe(balance);
    expect((await view(back.id)).purchaseReturn.replacedBy).toMatchObject({
      cancelled: true,
      reason: 'The supplier refused it',
    });
    const cancellationId = (await view(back.id)).purchaseReturn.replacedBy!.id;
    expect((await view(cancellationId)).purchaseReturn).toMatchObject({
      cancelled: true,
      createdBy: 'Maria',
    });
    expect(
      (await send('POST', `/api/purchasing/returns/${back.id}/cancel`, 'maria', { reason: 'x' })).statusCode,
    ).toBe(409);
  });

  it('frees its receipt: a receipt whose only return is cancelled can be cancelled', async () => {
    const res = await send('POST', `/api/purchasing/receipts/${r2.id}/cancel`, 'maria', {
      reason: 'Typed twice',
    });
    expect(res.statusCode).toBe(200);
  });

  it('is refused while a draft amendment is open', async () => {
    const r = await postReceipt('INV-700', [{ code: 'ABEA002', qty: 3000, cost: 45000 }]);
    const ret = await postReturn(r.id, { ABEA002: 1000 });
    const open = (await send('POST', `/api/purchasing/returns/${ret.id}/amend`, 'maria')).json<{
      id: string;
    }>();
    const refused = await send('POST', `/api/purchasing/returns/${ret.id}/cancel`, 'maria', { reason: 'x' });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: 'draft_open', id: open.id });
  });

  it("is another tenant's to see as not found", async () => {
    expect(
      (await send('POST', `/api/purchasing/returns/${first.id}/cancel`, 'otto', { reason: 'x' })).statusCode,
    ).toBe(404);
    expect((await send('POST', `/api/purchasing/returns/${first.id}/amend`, 'otto')).statusCode).toBe(404);
  });
});

describe('a receipt amended after its return (W2-34)', () => {
  it("the return's amendment follows the receipt's current version", async () => {
    const r = await postReceipt('INV-800', [{ code: 'ABEA002', qty: 6000, cost: 45000 }]);
    const ret = await postReturn(r.id, { ABEA002: 2000 });
    // The receipt was 8, not 6.
    const ra = (await send('POST', `/api/purchasing/receipts/${r.id}/amend`, 'maria')).json<{ id: string }>()
      .id;
    const rv = await receiptView(ra);
    const saved = await send('PUT', `/api/purchasing/receipts/${ra}`, 'maria', {
      rowVersion: rv.receipt.rowVersion,
      supplierId: naveed,
      billNo: 'INV-800',
      billDate: DAY,
      receivedOn: DAY,
      locationId: shop,
      paidFrom: null,
      billDiscount: 0,
      billTotal: 360000,
      notes: null,
      amendReason: 'Eight came',
      lines: [{ itemId: items['ABEA002'], qty: 8000, unitCost: 45000, lineDiscount: 0 }],
    });
    expect(
      (
        await send('POST', `/api/purchasing/receipts/${ra}/post`, 'maria', {
          rowVersion: saved.json<{ rowVersion: string }>().rowVersion,
        })
      ).statusCode,
    ).toBe(200);

    const amended = (await send('POST', `/api/purchasing/returns/${ret.id}/amend`, 'maria')).json<{
      id: string;
    }>().id;
    const copy = await view(amended);
    const current = await receiptView(ra);
    expect(copy.purchaseReturn.goodsReceiptId).toBe(ra);
    expect(copy.lines[0]!.receiptLineId).toBe(current.lines[0]!.id);
    const done = await amendAndPost(amended, {
      lines: [{ itemId: items['ABEA002'], receiptLineId: current.lines[0]!.id, qty: 3000, unitCost: 45000 }],
      amendReason: 'Three went back',
    });
    expect(done.statusCode).toBe(200);
    expect((await receiptView(ra)).lines[0]!.returnable).toBe(5000);
  });
});

describe('the lists, the reports and the books after return amendments (W2-34)', () => {
  it('the returns list shows each return once, as it stands now', async () => {
    const list = (await send('GET', '/api/purchasing/returns', 'maria')).json<{
      returns: { number: string | null; cancelled?: boolean }[];
    }>().returns;
    const numbers = list.map((r) => r.number);
    expect(numbers).toContain('PR000001-2');
    expect(numbers).not.toContain('PR000001');
    expect(numbers).not.toContain('PR000001-1');
    // The cancelled one is listed, marked; its cancellation isn't.
    const cancelled = (
      await q<{ number: string }>('SELECT number FROM erp.purchase_returns WHERE cancelled')
    )[0]!;
    expect(numbers).not.toContain(cancelled.number);
    expect(list.find((r) => r.number === cancelled.number.replace(/-\d+$/, ''))).toMatchObject({
      cancelled: true,
    });
  });

  it('the purchase register lists every return version and totals only the current ones', async () => {
    const register = (
      await send('GET', `/api/reports/purchase-register?from=${DAY}&to=${DAY}`, 'owner')
    ).json<{
      rows: { kind: string; number: string; state: string; total: number }[];
      total: { returns: number };
    }>();
    const returns = register.rows.filter((r) => r.kind === 'return');
    expect(returns.find((r) => r.number === 'PR000001')).toMatchObject({ state: 'replaced' });
    expect(returns.find((r) => r.number === 'PR000001-2')).toMatchObject({ state: 'current' });
    expect(register.total.returns).toBe(
      returns.filter((r) => r.state === 'current').reduce((s, r) => s + r.total, 0),
    );
  });

  it('a rebuild from the documents finds the same ledgers', async () => {
    expect((await checkRebuild(pool, tenant)).differences).toEqual([]);
  });
});

// Owner review of W2-34 (D-145): a return never sends back more than its location holds, new or amended. The owner
// had 15 in stock, returned 15, then amended the return to 20: stock went to -5. Now refused; the stock is corrected
// first (an adjustment).
describe('more than the location holds (D-145)', () => {
  let oil = { id: '', number: '' };
  const free = (qty: number) =>
    send('POST', '/api/purchasing/returns', 'maria', {
      supplierId: naveed,
      goodsReceiptId: null,
      locationId: shop,
      returnedOn: DAY,
      reason: 'damaged',
      note: null,
      lines: [{ itemId: items['OILF001'], receiptLineId: null, qty, unitCost: 30000 }],
    });

  it('refuses a new return of more than the location holds; the draft says how many it holds', async () => {
    oil = await postReceipt('OIL-30', [{ code: 'OILF001', qty: 30000, cost: 30000 }]);
    const made = await free(31000);
    expect(made.statusCode).toBe(201);
    const id = made.json<{ id: string }>().id;
    const v = await view(id);
    expect(v.onHand).toEqual({ [items['OILF001']!]: 30000 });
    expect(v.check.problems).toEqual([{ problem: 'not_on_hand', row: 0 }]);
    const posted = await send('POST', `/api/purchasing/returns/${id}/post`, 'maria', {
      rowVersion: v.purchaseReturn.rowVersion,
    });
    expect(posted.statusCode).toBe(400);
    expect(posted.json()).toEqual({ error: 'invalid', problems: [{ problem: 'not_on_hand', row: 0 }] });
    expect(await onHand('OILF001')).toBe(30);
    expect((await send('DELETE', `/api/purchasing/returns/${id}`, 'maria')).statusCode).toBe(200);
  });

  it("the owner's case: 15 held, all 15 returned, the amendment to 20 is refused; to 12 it posts", async () => {
    // 15 go back without the receipt, so the shop holds 15 and the receipt still has 30 to send back.
    const other = await free(15000);
    expect(
      (
        await send('POST', `/api/purchasing/returns/${other.json<{ id: string }>().id}/post`, 'maria', {
          rowVersion: other.json<{ rowVersion: string }>().rowVersion,
        })
      ).statusCode,
    ).toBe(200);
    expect(await onHand('OILF001')).toBe(15);
    const all = await postReturn(oil.id, { OILF001: 15000 });
    expect(await onHand('OILF001')).toBe(0);

    const amended = (await send('POST', `/api/purchasing/returns/${all.id}/amend`, 'maria')).json<{
      id: string;
    }>().id;
    // What it can give: the 0 held now, plus the 15 the version it replaces sent back.
    expect((await view(amended)).onHand).toEqual({ [items['OILF001']!]: 15000 });
    const take = async (n: number) =>
      (await view(amended)).lines.map((l) => ({
        itemId: l.itemId,
        receiptLineId: l.receiptLineId,
        qty: n,
        unitCost: l.unitCost,
      }));
    const twenty = await amendAndPost(amended, { lines: await take(20000), amendReason: '20 went back' });
    expect(twenty.statusCode).toBe(400);
    expect(twenty.json()).toEqual({ error: 'invalid', problems: [{ problem: 'not_on_hand', row: 0 }] });
    expect(await onHand('OILF001')).toBe(0);

    const twelve = await amendAndPost(amended, {
      lines: await take(12000),
      amendReason: 'Only 12 went back',
    });
    expect(twelve.statusCode).toBe(200);
    expect(await onHand('OILF001')).toBe(3);
    // Posted, it checks nothing more: the stock it left is not a problem of its own.
    const done = await view(amended);
    expect(done.onHand).toBeNull();
    expect(done.check.problems).toEqual([]);
    expect((await checkRebuild(pool, tenant)).differences).toEqual([]);
  });
});
