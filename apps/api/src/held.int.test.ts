import {
  exportPublicKey,
  generateDeviceKey,
  signCanonical,
  TenantSpec,
  uuidv7,
  type HeldBillListView,
  type HeldBillView,
  type HeldByNumber,
  type OpenHeldResponse,
  type PullResponse,
  type PushDocument,
  type PushRequest,
  type PushResponse,
} from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import {
  buildHeldStep,
  money,
  type HeldContent,
  type HeldStepBody,
  type HeldStepDocument,
  type Qty,
} from '@erp/domain';
import { wipePilot } from '@erp/posting';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// Held bills on the server (POS-08, W2-71, D-180; sync spec §3, §6.2): the steps a counter pushes, the row every counter
// pulls, and the opening the server agrees to, for one counter at a time.

type DeviceKeys = Awaited<ReturnType<typeof generateDeviceKey>>;
interface Shop {
  code: string;
  tenantId: string;
  branchId: string;
  owner: string;
  seller: string;
  manager: string;
  item: string;
  cookie: string;
}
interface Device {
  shop: Shop;
  branchId: string;
  token: string;
  deviceId: string;
  code: string;
  keys: DeviceKeys;
  seq: number;
}

const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';
const MINUTE = 60_000;

let db: TestDatabase;
let pool: pg.Pool;
let shop: Shop;
let c1: Device;
let c2: Device;
let c3: Device;
const app = (now: () => Date = () => new Date()) => buildApp({ pool, now });

const q = <T extends pg.QueryResultRow>(sql: string, params: unknown[] = [], of = shop) =>
  withTenant(pool, { tenantId: of.tenantId }, async (_db, c) => (await c.query<T>(sql, params)).rows);

const httpPost = (url: string, payload: unknown, cookie?: string) =>
  app().inject({
    method: 'POST',
    url,
    headers: { origin: ORIGIN, host: HOST },
    payload: payload as Record<string, unknown>,
    ...(cookie ? { cookies: { erp_session: cookie } } : {}),
  });

async function makeShop(code: string): Promise<Shop> {
  const hash = await hashPassword(PASSWORD);
  const { tenantId } = await setupTenant(
    db.ownerUrl,
    TenantSpec.parse({ ...deluxSpec, code, name: `${code} shop` }),
    { ownerPasswordHash: hash, mustChangePassword: false },
  );
  const login = await httpPost('/api/auth/login', {
    tenantCode: code,
    username: 'fahad',
    password: PASSWORD,
  });
  const cookie = login.cookies.find((x) => x.name === 'erp_session')!.value;
  return withTenant(pool, { tenantId }, async (_db, c) => {
    const one = async (sql: string) => (await c.query<{ id: string }>(sql)).rows[0]!.id;
    const person = async (username: string, template: string) => {
      const id = (
        await c.query<{ id: string }>(
          `INSERT INTO erp.users (tenant_id, username, full_name, email, password_hash)
           VALUES ($1, $2, $2, $3, $4) RETURNING id`,
          [tenantId, username, `${username}@example.test`, hash],
        )
      ).rows[0]!.id;
      await c.query(
        `INSERT INTO erp.user_roles (tenant_id, user_id, role_id, branch_id)
         SELECT $1, $2, id, NULL FROM erp.roles WHERE template_key = $3`,
        [tenantId, id, template],
      );
      return id;
    };
    const items = await seedCatalog(c, tenantId, [
      { code: 'BULB', name: 'HEAD LAMP BULB', category: 'LAMP', floor: 50000, prices: { RETAIL: 65000 } },
    ]);
    return {
      code,
      tenantId,
      cookie,
      branchId: await one('SELECT id FROM erp.branches'),
      owner: await one("SELECT id FROM erp.users WHERE username = 'fahad'"),
      seller: await person('sara', 'salesman'),
      manager: await person('tariq', 'manager'),
      item: items['BULB']!,
    };
  });
}

async function enroll(of: Shop, branchId = of.branchId): Promise<Device> {
  const code = (
    await httpPost('/api/devices/enrollment-codes', { branchId, kind: 'counter' }, of.cookie)
  ).json<{ code: string }>().code;
  const keys = await generateDeviceKey();
  const publicKey = await exportPublicKey(keys.publicKey);
  const signature = await signCanonical(keys.privateKey, { tenantCode: of.code, code, publicKey });
  const enrolled = (
    await httpPost('/api/devices/enroll', { tenantCode: of.code, code, publicKey, signature })
  ).json<{ deviceId: string; code: string }>();
  const about = { tenantId: of.tenantId, deviceId: enrolled.deviceId };
  const { nonce } = (await httpPost('/api/devices/challenge', about)).json<{ nonce: string }>();
  const token = (
    await httpPost('/api/devices/token', {
      ...about,
      nonce,
      signature: await signCanonical(keys.privateKey, { ...about, nonce }),
    })
  ).json<{ accessToken: string }>().accessToken;
  return { shop: of, branchId, token, ...enrolled, keys, seq: 0 };
}

const content = (bulbs: number, of = shop): HeldContent => ({
  customerId: null,
  walkinPhone: null,
  lines: [{ itemId: of.item, qty: (bulbs * 1000) as Qty, unitPrice: money(65000) }],
  labour: [],
  total: money(bulbs * 65000),
});

const step = (d: Device, heldBillId: string, body: HeldStepBody, userId = d.shop.seller): HeldStepDocument =>
  buildHeldStep({
    heldBillId,
    userId,
    body,
    context: {
      id: uuidv7(),
      seq: ++d.seq,
      deviceId: d.deviceId,
      deviceCode: d.code,
      branchId: d.branchId,
      createdAtMs: Date.now(),
      timeZone: 'Asia/Karachi',
      cutoffHour: 4,
      clientVersion: '0.9.0',
    },
  });

const holdBody = (bulbs: number, of = shop, from?: { openingId: string; baseId: string }): HeldStepBody => ({
  kind: 'held',
  openingId: from?.openingId ?? null,
  baseId: from?.baseId ?? null,
  label: 'Bay 2',
  pickList: false,
  content: content(bulbs, of),
  bill: { version: 1, bulbs },
});
const saleOf = (d: Device, n: number) => ({ saleId: uuidv7(), saleNumber: `${d.code}-S00000${n}` });

async function send(
  d: Device,
  docs: HeldStepDocument[],
  change: (p: PushDocument) => PushDocument = (p) => p,
): Promise<{ status: number; body: PushResponse }> {
  const documents = await Promise.all(
    docs.map(async (p) =>
      change({
        id: p.id,
        family: p.family,
        seq: p.seq,
        payload: p,
        signature: await signCanonical(d.keys.privateKey, p),
      }),
    ),
  );
  const payload: PushRequest = {
    clientVersion: '0.9.0',
    schemaVersion: 21,
    deviceClock: new Date().toISOString(),
    health: {
      outboxCount: 0,
      oldestUnsyncedAt: null,
      quarantinedCount: 0,
      storagePersisted: true,
      storageUsage: null,
      storageQuota: null,
      lastPullAt: null,
    },
    documents,
    events: [],
  };
  const res = await app().inject({
    method: 'POST',
    url: '/api/sync/push',
    headers: { authorization: `Device ${d.token}` },
    payload: payload as unknown as Record<string, unknown>,
  });
  return { status: res.statusCode, body: res.json<PushResponse>() };
}
/** Pushes and expects every step accepted, with nothing said back to the counter. */
async function push(d: Device, ...docs: HeldStepDocument[]) {
  const { status, body } = await send(d, docs);
  expect(status).toBe(200);
  expect(body.results.map((r) => [r.status, r.exceptions, r.error])).toEqual(
    docs.map(() => ['accepted', [], null]),
  );
  return body;
}

/** A counter holds a bill of `bulbs`; its id and the hold's. */
async function held(d: Device, bulbs = 3) {
  const id = uuidv7();
  const s = step(d, id, holdBody(bulbs, d.shop));
  await push(d, s);
  return { id, baseId: s.id };
}

const open = async (
  d: Device,
  id: string,
  body: Partial<{ openingId: string; userId: string; approvedBy: string | null; warned: boolean }> = {},
  at?: Date,
) => {
  const openingId = body.openingId ?? uuidv7();
  const res = await app(at && (() => at)).inject({
    method: 'POST',
    url: `/api/sync/held/${id}/open`,
    headers: { authorization: `Device ${d.token}` },
    payload: { userId: d.shop.seller, approvedBy: null, warned: false, ...body, openingId },
  });
  return { status: res.statusCode, openingId, body: res.json<OpenHeldResponse & { error?: string }>() };
};

const rowOf = async (id: string) =>
  (await q<Record<string, unknown>>('SELECT * FROM erp.held_bills WHERE id = $1', [id]))[0]!;
const flagsOf = (id: string) =>
  q<{ kind: string; severity: string; details: Record<string, unknown> }>(
    "SELECT kind, severity, details FROM erp.exceptions WHERE document_type = 'held_bill' AND document_id = $1",
    [id],
  );

async function pull(d: Device, cursor?: string) {
  const res = await app().inject({
    method: 'GET',
    url: `/api/sync/pull?datasets=held_bills&limit=1000${cursor ? `&cursor=${cursor}` : ''}`,
    headers: { authorization: `Device ${d.token}` },
  });
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json<PullResponse>();
  return { rows: body.changes.held_bills!, cursor: body.cursor };
}

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 6 });
  shop = await makeShop('heldshop');
  [c1, c2, c3] = [await enroll(shop), await enroll(shop), await enroll(shop)];
}, 120_000);

afterAll(async () => {
  await pool?.end();
  await db?.drop();
});

/** Every counter is heard from at the start of each test. */
beforeEach(async () => {
  for (const d of [c1, c2, c3]) await push(d);
});

describe('a held bill reaches the other counters', () => {
  it('as one row, with who held it, where, and the open bill', async () => {
    const h = await held(c1);
    const row = (await pull(c2)).rows.find((r) => r['id'] === h.id)!;
    expect(row).toMatchObject({
      status: 'held',
      label: 'Bay 2',
      held_by_user_id: shop.seller,
      held_device_code: c1.code,
      content_step_id: h.baseId,
      content_device_id: c1.deviceId,
      line_count: 1,
      total: '195000',
      opening_id: null,
      bill: { version: 1, bulbs: 3 },
    });
    // What came off, the sale and the delete are the back office's.
    expect(Object.keys(row).filter((k) => /taken|sale|delete_|payload/.test(k))).toEqual([]);
  });

  it('once: sent again it is a duplicate, and changes nothing', async () => {
    const s = step(c1, uuidv7(), holdBody(2));
    await push(c1, s);
    expect((await send(c1, [s])).body.results[0]!.status).toBe('duplicate');
    expect(await q('SELECT 1 FROM erp.held_bill_steps WHERE held_bill_id = $1', [s.heldBillId])).toHaveLength(
      1,
    );
  });

  it('and one that is over is sent once more, with no bill on it', async () => {
    const h = await held(c1);
    const { cursor } = await pull(c2);
    const { openingId } = await open(c1, h.id);
    await push(
      c1,
      step(c1, h.id, { kind: 'billed', openingId, baseId: h.baseId, ...saleOf(c1, 1), content: content(3) }),
    );
    const { rows } = await pull(c2, cursor);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: h.id, status: 'billed', bill: null, opening_id: null });
  });

  it('never another branch, nor another shop', async () => {
    const h = await held(c1);
    const [branch] = await q<{ id: string }>(
      "INSERT INTO erp.branches (tenant_id, code, name) VALUES ($1, 'BR2', 'Second') RETURNING id",
      [shop.tenantId],
    );
    const far = await enroll(shop, branch!.id);
    expect((await pull(far)).rows).toEqual([]);
    expect((await open(far, h.id)).status).toBe(404);
    const other = await makeShop('heldother');
    const theirs = await enroll(other);
    expect((await pull(theirs)).rows).toEqual([]);
    expect((await open(theirs, h.id)).status).toBe(404);
  });

  it('with changes on other counters under way, nothing is skipped', async () => {
    const { cursor } = await pull(c3);
    const slow = new pg.Client({ connectionString: db.appUrl });
    await slow.connect();
    try {
      const early = await held(c1);
      await slow.query('BEGIN');
      await slow.query("SELECT set_config('app.tenant_id', $1, true)", [shop.tenantId]);
      await slow.query("UPDATE erp.held_bills SET label = 'slow' WHERE id = $1", [early.id]);
      const late = await held(c2);
      const first = await pull(c3, cursor);
      // The later one waits behind the one still being written.
      expect(first.rows.map((r) => r['id'])).not.toContain(late.id);
      await slow.query('COMMIT');
      const second = await pull(c3, first.cursor);
      expect(new Set([...first.rows, ...second.rows].map((r) => r['id']))).toEqual(
        new Set([early.id, late.id]),
      );
    } finally {
      await slow.end();
    }
  });
});

describe('opening one', () => {
  it('two counters at the same moment: one gets it', async () => {
    for (let i = 0; i < 5; i++) {
      const h = await held(c1);
      const [a, b] = await Promise.all([open(c2, h.id), open(c3, h.id)]);
      expect([a.body.ok, b.body.ok].filter(Boolean)).toHaveLength(1);
      const [won, lost, winner] = a.body.ok ? [a, b, c2] : [b, a, c3];
      expect(won.body).toMatchObject({ ok: true, takesOver: null, held: { bill: { version: 1, bulbs: 3 } } });
      expect(lost.body).toMatchObject({
        ok: false,
        problem: 'open_elsewhere',
        held: { open_device_code: winner.code, open_by_user_id: shop.seller },
      });
      expect(await rowOf(h.id)).toMatchObject({ status: 'open', opening_id: won.openingId });
    }
  });

  it('the same counter asking again gets the same answer; an opening that is over is refused', async () => {
    const h = await held(c1);
    const { openingId } = await open(c2, h.id);
    expect((await open(c2, h.id, { openingId })).body).toMatchObject({ ok: true, takesOver: null });
    expect(await q('SELECT 1 FROM erp.held_bill_steps WHERE held_bill_id = $1', [h.id])).toHaveLength(2);
    expect((await open(c3, h.id, { openingId })).status).toBe(409);
    await push(c2, step(c2, h.id, { kind: 'put_back', openingId }));
    expect(await rowOf(h.id)).toMatchObject({ status: 'held', content_step_id: h.baseId });
    expect((await open(c2, h.id, { openingId })).status).toBe(409);
  });

  it('a counter that never heard the answer asks with a new opening', async () => {
    const h = await held(c1);
    const lost = await open(c2, h.id);
    const again = await open(c2, h.id);
    expect(again.body).toMatchObject({ ok: true, takesOver: lost.openingId });
    expect(await rowOf(h.id)).toMatchObject({ status: 'open', opening_id: again.openingId });
  });

  it("the counter's own step for the opening the server agreed to adds nothing", async () => {
    const h = await held(c1);
    const { openingId } = await open(c2, h.id);
    const own = { kind: 'recalled', openingId, baseId: h.baseId, takesOver: null, approvedBy: null } as const;
    await push(c2, step(c2, h.id, own));
    expect(await rowOf(h.id)).toMatchObject({ status: 'open', opening_id: openingId });
  });

  it("open on a counter with no contact: an owner's PIN, and nobody else's", async () => {
    const h = await held(c1);
    await open(c2, h.id);
    const later = new Date(Date.now() + 4 * MINUTE);
    const problem = async (approvedBy: string | null) => (await open(c3, h.id, { approvedBy }, later)).body;
    expect(await problem(null)).toMatchObject({ ok: false, problem: 'needs_owner' });
    expect(await problem(shop.manager)).toMatchObject({ ok: false, problem: 'approver_not_permitted' });
    expect(await problem(shop.owner)).toMatchObject({ ok: true });
    expect(await rowOf(h.id)).toMatchObject({ status: 'open', open_device_code: c3.code });
  });

  it('held on a counter with no contact: a warning first', async () => {
    const h = await held(c1);
    const later = new Date(Date.now() + 4 * MINUTE);
    expect((await open(c2, h.id, {}, later)).body).toMatchObject({ ok: false, problem: 'holder_offline' });
    expect((await open(c2, h.id, { warned: true }, later)).body).toMatchObject({ ok: true });
  });

  it('refuses a stranger, an unknown bill and a malformed request', async () => {
    const h = await held(c1);
    expect((await open(c2, h.id, { userId: uuidv7() })).body).toMatchObject({ problem: 'not_permitted' });
    expect((await open(c2, uuidv7())).status).toBe(404);
    expect((await open(c2, 'nothing')).status).toBe(400);
    expect((await open(c2, h.id, { openingId: 'x' })).status).toBe(400);
    const anonymous = await app().inject({ method: 'POST', url: `/api/sync/held/${h.id}/open`, payload: {} });
    expect(anonymous.statusCode).toBe(401);
  });
});

// The barcode of a printed pick list (W2-72, D-181): it holds the number of the step that printed it.
describe('finding one by the number on its pick list', () => {
  const find = async (d: Device, number: string) => {
    const res = await app().inject({
      method: 'GET',
      url: `/api/sync/held/by-number/${encodeURIComponent(number)}`,
      headers: { authorization: `Device ${d.token}` },
    });
    return { status: res.statusCode, body: res.json<HeldByNumber & { error?: string }>() };
  };
  /** A bill held on C01 with its pick list, and the list printed again on C02: the numbers of both papers. */
  const printed = async () => {
    const id = uuidv7();
    const hold = step(c1, id, { ...holdBody(3), pickList: true } as HeldStepBody);
    await push(c1, hold);
    const again = step(c2, id, { kind: 'pick_list' });
    await push(c2, again);
    return { id, baseId: hold.id, numbers: [hold.number, again.number] };
  };

  it('every paper of it gives the same bill, as it is now', async () => {
    const h = await printed();
    for (const number of h.numbers)
      expect(await find(c3, number)).toMatchObject({
        status: 200,
        body: { saleNumber: null, held: { id: h.id, status: 'held', bill: { version: 1, bulbs: 3 } } },
      });
    // The row the counters pull, and nothing the back office alone sees.
    const { held: row } = (await find(c3, h.numbers[0]!)).body;
    expect(Object.keys(row).sort()).toEqual(
      Object.keys((await pull(c3)).rows[0]!)
        .filter((k) => k !== 'row_version' && k !== 'deleted_at')
        .sort(),
    );
    const { openingId } = await open(c2, h.id);
    await push(c2, step(c2, h.id, holdBody(1, shop, { openingId, baseId: h.baseId })));
    expect((await find(c3, h.numbers[0]!)).body.held).toMatchObject({ bill: { bulbs: 1 } });
    // Looking opens nothing.
    expect(await rowOf(h.id)).toMatchObject({ status: 'held' });
  });

  it('billed, it says on which bill; deleted, that it is over', async () => {
    const h = await printed();
    const { openingId } = await open(c2, h.id);
    const sale = saleOf(c2, 9);
    await push(
      c2,
      step(c2, h.id, { kind: 'billed', openingId, baseId: h.baseId, ...sale, content: content(3) }),
    );
    expect((await find(c1, h.numbers[1]!)).body).toMatchObject({
      saleNumber: sale.saleNumber,
      held: { status: 'billed', bill: null },
    });
    const gone = await printed();
    const body = { kind: 'deleted', approvedBy: shop.owner, reason: 'held_by_mistake', note: null } as const;
    await push(c1, step(c1, gone.id, body));
    expect((await find(c2, gone.numbers[0]!)).body).toMatchObject({
      saleNumber: null,
      held: { status: 'deleted' },
    });
  });

  it('not a number it never had, a hold still on its way, another branch’s, nor another shop’s', async () => {
    const h = await printed();
    for (const wrong of [`${c1.code}-P999999`, 'C99-P000001'])
      expect(await find(c1, wrong), wrong).toMatchObject({ status: 404, body: { error: 'not_found' } });
    for (const wrong of ['nothing', `${c1.code}-S000001`, `${c1.code}-P99999999999999999999`])
      expect((await find(c1, wrong)).status, wrong).toBe(400);
    // Its list was printed again and sent, but not the hold it belongs to.
    const early = step(c2, uuidv7(), { kind: 'pick_list' });
    await push(c2, early);
    expect((await find(c1, early.number)).status).toBe(404);
    const [branch] = await q<{ id: string }>(
      "INSERT INTO erp.branches (tenant_id, code, name) VALUES ($1, 'BR3', 'Third') RETURNING id",
      [shop.tenantId],
    );
    expect((await find(await enroll(shop, branch!.id), h.numbers[0]!)).status).toBe(404);
    // Another shop has a counter of the same code, and a number of its own.
    const theirs = await enroll(await makeShop('heldpaper'));
    expect(theirs.code).toBe(c1.code);
    expect((await find(theirs, h.numbers[0]!)).status).toBe(404);
    const own = await held(theirs);
    expect((await find(theirs, `${theirs.code}-P000001`)).body.held).toMatchObject({ id: own.id });
  });

  it('only with a counter’s token, and never a revoked one’s', async () => {
    const h = await printed();
    const url = `/api/sync/held/by-number/${h.numbers[0]}`;
    expect((await app().inject({ method: 'GET', url })).statusCode).toBe(401);
    const d = await enroll(shop);
    await httpPost(`/api/devices/${d.deviceId}/revoke`, {}, shop.cookie);
    expect((await find(d, h.numbers[0]!)).status).toBe(401);
  });
});

describe('what the counters send about it', () => {
  it('held again with a bulb off: the new content, and what came off', async () => {
    const h = await held(c1);
    const { openingId } = await open(c2, h.id);
    const again = step(c2, h.id, holdBody(2, shop, { openingId, baseId: h.baseId }), shop.manager);
    await push(c2, again);
    expect(await rowOf(h.id)).toMatchObject({
      status: 'held',
      // Still the first person's: the sale will count for them.
      held_by_user_id: shop.seller,
      held_device_code: c1.code,
      content_step_id: again.id,
      content_device_code: c2.code,
      held_total: '195000',
      total: '130000',
      taken_off_count: 1,
      taken_off_value: '65000',
      bill: { version: 1, bulbs: 2 },
    });
  });

  it('billed: the sale by its number, whether it has arrived or not', async () => {
    const h = await held(c1);
    const { openingId } = await open(c2, h.id);
    const sale = saleOf(c2, 7);
    await push(
      c2,
      step(c2, h.id, { kind: 'billed', openingId, baseId: h.baseId, ...sale, content: content(1) }),
    );
    expect(await rowOf(h.id)).toMatchObject({
      status: 'billed',
      sale_document_id: sale.saleId,
      sale_number: sale.saleNumber,
      billed_device_code: c2.code,
      billed_total: '65000',
      taken_off_value: '130000',
    });
    expect((await open(c3, h.id)).body).toMatchObject({ ok: false, problem: 'billed' });
  });

  it('billed on two counters: both kept, the second flagged', async () => {
    const h = await held(c1);
    // C01 opened its own offline, while C02 asked the server.
    const mine = uuidv7();
    const { openingId } = await open(c2, h.id);
    const recalled = { kind: 'recalled', openingId: mine, baseId: h.baseId } as const;
    const [first, second] = [saleOf(c2, 8), saleOf(c1, 8)];
    const bill = { kind: 'billed', baseId: h.baseId, content: content(3) } as const;
    await push(c2, step(c2, h.id, { ...bill, openingId, ...first }));
    await push(
      c1,
      step(c1, h.id, { ...recalled, takesOver: null, approvedBy: null }),
      step(c1, h.id, { ...bill, openingId: mine, ...second }),
    );
    expect(await rowOf(h.id)).toMatchObject({ status: 'billed', sale_number: first.saleNumber });
    expect(await flagsOf(h.id)).toMatchObject([
      {
        kind: 'held_billed_twice',
        severity: 'high',
        details: { saleNumber: second.saleNumber, firstSaleNumber: first.saleNumber, label: 'Bay 2' },
      },
    ]);
  });

  it("deleted with an owner's PIN: gone from every counter", async () => {
    const h = await held(c1);
    const { cursor } = await pull(c2);
    const body = { kind: 'deleted', approvedBy: shop.owner, reason: 'held_by_mistake', note: null } as const;
    await push(c1, step(c1, h.id, body));
    expect(await rowOf(h.id)).toMatchObject({
      status: 'deleted',
      delete_by_user_id: shop.owner,
      delete_reason: 'held_by_mistake',
      delete_device_code: c1.code,
    });
    expect((await pull(c2, cursor)).rows).toMatchObject([{ id: h.id, status: 'deleted', bill: null }]);
    expect(await flagsOf(h.id)).toEqual([]);
  });

  it("deleted with a manager's PIN: it stays held, and is flagged", async () => {
    const h = await held(c1);
    const body = { kind: 'deleted', approvedBy: shop.manager, reason: 'other', note: 'x' } as const;
    await push(c1, step(c1, h.id, body));
    expect(await rowOf(h.id)).toMatchObject({ status: 'held', delete_at: null });
    expect(await flagsOf(h.id)).toMatchObject([
      { kind: 'held_delete_not_permitted', severity: 'medium', details: { approvedBy: shop.manager } },
    ]);
  });

  it('the pick list printed again', async () => {
    const h = await held(c1);
    const s = step(c1, h.id, { kind: 'pick_list' });
    await push(c1, s);
    expect((await rowOf(h.id))['pick_list_at']).toEqual(new Date(s.createdAt));
  });

  it('in any order: the steps after a hold wait for it', async () => {
    const id = uuidv7();
    const first = step(c1, id, holdBody(3));
    const openingId = uuidv7();
    await push(c2, step(c2, id, { kind: 'put_back', openingId }));
    expect(await rowOf(id)).toBeUndefined();
    await push(c1, first);
    expect(await rowOf(id)).toMatchObject({ status: 'held' });
    // The opening that put back ended arrives last.
    const late = {
      kind: 'recalled',
      openingId,
      baseId: first.id,
      takesOver: null,
      approvedBy: null,
    } as const;
    await push(c3, step(c3, id, late));
    expect(await rowOf(id)).toMatchObject({ status: 'held' });
  });

  it('a gap in the numbers is asked for again', async () => {
    const d = await enroll(shop);
    const [a, , b] = [1, 2, 3].map(() => step(d, uuidv7(), holdBody(1)));
    await push(d, a!);
    expect((await push(d, b!)).series).toEqual([{ family: 'P', through: 1, missing: [[2, 2]] }]);
  });
});

describe('what the server refuses', () => {
  const refused = async (d: Device, s: HeldStepDocument, change?: (p: PushDocument) => PushDocument) =>
    (await send(d, [s], change)).body.results[0]!.error;

  it('a bad signature, another counter, a stranger, a sale of another counter, a broken step', async () => {
    const h = await held(c1);
    const d = await enroll(shop);
    const fresh = () => step(d, h.id, { kind: 'pick_list' });
    expect(await refused(d, fresh(), (p) => ({ ...p, signature: null }))).toBe('unsigned');
    expect(
      await refused(d, fresh(), (p) => ({
        ...p,
        payload: { ...(p.payload as object), heldBillId: uuidv7() },
      })),
    ).toBe('bad_signature');
    const [theirs] = [step(c1, h.id, { kind: 'pick_list' })];
    expect(await refused(d, theirs)).toBe('bad_signature');
    c1.seq -= 1;
    expect(await refused(d, step(d, h.id, { kind: 'pick_list' }, uuidv7()))).toBe('unknown_reference');
    const billed = { kind: 'billed', openingId: uuidv7(), baseId: h.baseId, content: content(1) } as const;
    expect(await refused(d, step(d, h.id, { ...billed, ...saleOf(c1, 9) }))).toBe('wrong_device');
    expect(await refused(d, { ...fresh(), kind: 'expired' } as unknown as HeldStepDocument)).toBe(
      'bad_schema',
    );
    expect(await rowOf(h.id)).toMatchObject({ status: 'held' });
  });

  it('a revoked counter', async () => {
    const d = await enroll(shop);
    const h = await held(c1);
    const revoked = await httpPost(`/api/devices/${d.deviceId}/revoke`, {}, shop.cookie);
    expect(revoked.statusCode).toBeLessThan(300);
    expect((await open(d, h.id)).status).toBe(401);
  });

  it('changing or removing a step, even its own', async () => {
    const h = await held(c1);
    const change = (sql: string) => q(sql, [h.id]);
    await expect(
      change("UPDATE erp.held_bill_steps SET note = 'x' WHERE held_bill_id = $1"),
    ).rejects.toThrow();
    await expect(change('DELETE FROM erp.held_bill_steps WHERE held_bill_id = $1')).rejects.toThrow();
    await expect(change('DELETE FROM erp.held_bills WHERE id = $1')).rejects.toThrow();
  });
});

describe('the pilot wipe', () => {
  it('removes held bills and their steps, of that shop only', async () => {
    const pilot = await makeShop('heldpilot');
    const d = await enroll(pilot);
    await push(d, step(d, uuidv7(), holdBody(1, pilot)));
    const mine = await held(c1);
    const count = (of: Shop) =>
      q<{ bills: number; steps: number }>(
        `SELECT (SELECT count(*)::int FROM erp.held_bills) AS bills,
                (SELECT count(*)::int FROM erp.held_bill_steps) AS steps`,
        [],
        of,
      );
    expect(await count(pilot)).toEqual([{ bills: 1, steps: 1 }]);
    const { removed } = await wipePilot(db.ownerUrl, pilot.tenantId, { userId: null, now: new Date() });
    expect(removed).toMatchObject({ held_bills: 1, held_bill_steps: 1 });
    expect(await count(pilot)).toEqual([{ bills: 0, steps: 0 }]);
    expect(await rowOf(mine.id)).toMatchObject({ status: 'held' });
  });
});

describe('in the back office (W2-71 part C)', () => {
  type HoldBody = Extract<HeldStepBody, { kind: 'held' }>;
  const NAME = () => `Job ${uuidv7().slice(-6)}`;
  let manager: string;
  let seller: string;
  const signIn = async (username: string) =>
    (await httpPost('/api/auth/login', { tenantCode: shop.code, username, password: PASSWORD })).cookies.find(
      (x) => x.name === 'erp_session',
    )!.value;
  beforeAll(async () => {
    [manager, seller] = [await signIn('tariq'), await signIn('sara')];
  });
  const get = async <T>(url: string, cookie = shop.cookie, at?: Date) => {
    const res = await app(at && (() => at)).inject({
      method: 'GET',
      url: `/api/reports/held-bills${url}`,
      headers: { host: HOST },
      cookies: { erp_session: cookie },
    });
    return { status: res.statusCode, text: res.body, body: (url.includes('csv') ? null : res.json()) as T };
  };
  const list = async (query = '') => (await get<HeldBillListView>(query)).body;
  const remove = (
    id: string,
    body: object = { reason: 'held_by_mistake', note: null },
    cookie = shop.cookie,
  ) => httpPost(`/api/held-bills/${id}/delete`, body, cookie);
  /** Held on C01 under a name of its own, so a search finds only it. */
  const named = async (d = c1, bulbs = 3, over: Partial<HoldBody> = {}) => {
    const [id, label] = [uuidv7(), NAME()];
    const s = step(d, id, {
      ...(holdBody(bulbs) as HoldBody),
      label,
      ...over,
    });
    await push(d, s);
    return { id, label, baseId: s.id };
  };
  const find = async (label: string, query = '') => list(`?q=${encodeURIComponent(label)}${query}`);

  it('the held ones, the open one saying where, with who held it and when it was read', async () => {
    const [waits, taken] = [await named(c1, 3, { pickList: true }), await named(c1, 1)];
    await open(c2, taken.id, { userId: shop.manager });
    const all = await list();
    expect(all).toMatchObject({ status: 'held', from: null, to: null, truncated: false });
    expect(Math.abs(Date.parse(all.at) - Date.now())).toBeLessThan(MINUTE);
    expect(all.people).toContainEqual({ id: shop.seller, name: 'sara' });
    expect(all.counters).toContain(c1.code);
    const row = (id: string) => all.rows.find((r) => r.id === id);
    expect(row(waits.id)).toMatchObject({
      label: waits.label,
      customer: null,
      heldBy: 'sara',
      heldOn: c1.code,
      items: 1,
      total: 195000,
      pickListAt: expect.any(String) as string,
      open: null,
      billed: null,
      deleted: null,
    });
    expect(row(taken.id)).toMatchObject({ open: { on: c2.code, by: 'tariq' }, pickListAt: null });
    expect(all.totals.count).toBe(all.rows.length);
    expect(all.totals.total).toBe(all.rows.reduce((n, r) => n + r.total, 0));
  });

  it('filters by words, counter, person and pick list, and refuses a filter that is none', async () => {
    const a = await named(c1, 3, { pickList: true });
    const b = await named(c2, 2);
    const ids = async (query: string) => (await list(query)).rows.map((r) => r.id);
    expect(await ids(`?q=${encodeURIComponent(a.label)}`)).toEqual([a.id]);
    const onC2 = await ids(`?counter=${c2.code}`);
    expect([onC2.includes(b.id), onC2.includes(a.id)]).toEqual([true, false]);
    const printed = await ids('?pickList=printed');
    expect([printed.includes(a.id), printed.includes(b.id)]).toEqual([true, false]);
    expect(await ids(`?heldById=${shop.manager}`)).toEqual([]);
    expect(await ids('?q=%25')).toEqual([]);
    for (const bad of [
      '?status=gone',
      '?heldById=x',
      '?pickList=maybe',
      "?counter='",
      `?q=${'x'.repeat(81)}`,
    ])
      expect((await get(bad)).status, bad).toBe(400);
  });

  it('a billed one: what it was held at, what came off, and what was paid, in its period', async () => {
    const h = await named(c1);
    const { openingId } = await open(c2, h.id, { userId: shop.manager });
    const sale = saleOf(c2, 4);
    await push(
      c2,
      step(
        c2,
        h.id,
        { kind: 'billed', openingId, baseId: h.baseId, ...sale, content: content(1) },
        shop.manager,
      ),
    );
    const { rows, totals, from, to } = await find(h.label, '&status=billed');
    expect(rows).toMatchObject([
      {
        total: 195000,
        billed: {
          number: sale.saleNumber,
          on: c2.code,
          by: 'tariq',
          total: 65000,
          takenOff: 1,
          takenOffValue: 130000,
        },
      },
    ]);
    expect(totals).toEqual({ count: 1, total: 195000, takenOffValue: 130000, billed: 65000 });
    expect([from, to].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? ''))).toBe(true);
    expect((await find(h.label)).rows).toEqual([]);
    expect((await find(h.label, '&status=billed&takenOff=some')).rows).toHaveLength(1);
    expect((await find(h.label, '&status=billed&takenOff=none')).rows).toEqual([]);
    expect((await find(h.label, '&status=billed&from=2026-01-01&to=2026-01-31')).rows).toEqual([]);
  });

  // The figures of the counter's list with prices (W2-73, D-182): Rs 700 list at Rs 650, Labour Charges, Rs 25.50 off
  // the bill and a part back.
  it('one of them: each discount, the rounding and what comes back, as on its pick list', async () => {
    const tier = (await q<{ id: string }>("SELECT id FROM erp.price_tiers WHERE code = 'RETAIL'"))[0]!.id;
    const fitterId = uuidv7();
    const line = { id: 'l1', itemId: shop.item, qty: 2000, allowsFraction: false, floor: 0, approval: null };
    const back = { id: 'r1', itemId: shop.item, qty: 1000, refund: 65000, unitPrice: 65000 };
    const bill = {
      version: 1,
      bill: {
        version: 1,
        sellerId: shop.seller,
        tierId: tier,
        lines: [{ ...line, list: 70000, unitPrice: 65000 }],
        labour: [{ id: 'k1', fitterId, amount: 50000, approval: null }],
        billDiscount: 2550,
        billApproval: null,
        returns: { source: { kind: 'none', ref: null }, lines: [back], approval: null },
      },
      items: {},
    };
    const held: HeldContent = {
      ...content(2),
      labour: [{ fitterId, amount: money(50000) }],
      // 130,000 + 50,000 − 2,550 − 65,000 = 112,450, rounded to a whole rupee.
      total: money(112500),
    };
    const h = await named(c1, 2, { bill, content: held });
    const { body } = await get<HeldBillView>(`/${h.id}`);
    expect(body).toMatchObject({
      lines: [{ unitPrice: 65000, rate: 70000, discount: 10000, amount: 130000 }],
      labour: [{ amount: 50000 }],
      figures: { subtotal: 180000, returned: -65000, discount: -2550, rounding: 50 },
      total: 112500,
    });

    // A lower price, and a discount off it, read as the counter's paper has them (W2-79, D-188).
    for (const [rate, discount] of [
      [65000, null],
      [68000, 6000],
    ] as const) {
      const lines = [{ ...bill.bill.lines[0]!, rate }];
      const apart = await named(c1, 2, { bill: { ...bill, bill: { ...bill.bill, lines } }, content: held });
      expect((await get<HeldBillView>(`/${apart.id}`)).body).toMatchObject({
        lines: [{ unitPrice: 65000, rate, discount, amount: 130000 }],
        figures: { subtotal: 180000 },
      });
    }

    // A copy this server can't read, or one that says something else than its hold, shows as before: one line for all.
    const old = await named(c1, 2, { content: held });
    const odd = await named(c1, 2, { bill, content: { ...held, total: money(99900) } });
    for (const [id, total] of [
      [old.id, 112500],
      [odd.id, 99900],
    ] as const)
      expect((await get<HeldBillView>(`/${id}`)).body).toMatchObject({
        lines: [{ unitPrice: 65000, rate: 65000, discount: null, amount: 130000 }],
        figures: null,
        other: total - 180000,
        total,
      });
  });

  it('one of them: its lines, its price now, and its story with what came off and by whom', async () => {
    const line = { id: 'l', list: 60000, unitPrice: 60000, itemId: shop.item, qty: 3000 };
    const tier = (await q<{ id: string }>("SELECT id FROM erp.price_tiers WHERE code = 'RETAIL'"))[0]!.id;
    const bill = { version: 1, bill: { tierId: tier, lines: [line], labour: [] } };
    const h = await named(c1, 3, { bill, pickList: true });
    const { openingId } = await open(c2, h.id, { userId: shop.manager });
    // The counter's own word for that opening adds nothing to the story.
    await push(
      c2,
      step(c2, h.id, { kind: 'recalled', openingId, baseId: h.baseId, takesOver: null, approvedBy: null }),
      step(
        c2,
        h.id,
        { ...(holdBody(2, shop, { openingId, baseId: h.baseId }) as HoldBody), label: h.label, bill },
        shop.manager,
      ),
    );
    const { status, body } = await get<HeldBillView>(`/${h.id}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      bill: { id: h.id, label: h.label, heldBy: 'sara', open: null },
      tier: 'Retail',
      lastRecalled: { by: 'tariq', on: c2.code },
      lines: [{ code: 'BULB', name: 'HEAD LAMP BULB', qty: 2000, unitPrice: 65000, amount: 130000 }],
      labour: [],
      other: 0,
      total: 130000,
      prices: [{ code: 'BULB', was: 60000, now: 65000 }],
    });
    expect(body.history.map((e) => [e.kind, e.by, e.on, e.again])).toEqual([
      ['held', 'sara', c1.code, false],
      ['recalled', 'tariq', c2.code, false],
      ['held', 'tariq', c2.code, true],
    ]);
    expect(body.history[2]!.takenOff).toEqual([
      {
        kind: 'item',
        code: 'BULB',
        name: 'HEAD LAMP BULB',
        unit: expect.any(String) as string,
        before: 3000,
        after: 2000,
        value: 65000,
      },
    ]);
    expect((await get(`/${uuidv7()}`)).status).toBe(404);
    expect((await get('/x')).status).toBe(404);
  });

  it('an owner deletes one: gone from the counters, kept under Deleted with who and why', async () => {
    const h = await named();
    const { cursor } = await pull(c2);
    const res = await remove(h.id, { reason: 'other', note: '  Asked by phone  ' });
    expect(res.statusCode, res.body).toBe(200);
    expect((await pull(c2, cursor)).rows).toMatchObject([{ id: h.id, status: 'deleted', bill: null }]);
    expect((await find(h.label, '&status=deleted')).rows).toMatchObject([
      {
        id: h.id,
        deleted: { on: null, by: expect.any(String) as string, reason: 'other', note: 'Asked by phone' },
      },
    ]);
    expect((await get<HeldBillView>(`/${h.id}`)).body.history.at(-1)).toMatchObject({
      kind: 'deleted',
      on: null,
      refused: false,
      reason: 'other',
      note: 'Asked by phone',
    });
    expect((await open(c2, h.id)).body).toMatchObject({ ok: false, problem: 'deleted' });
    const again = await remove(h.id);
    expect([again.statusCode, again.json()]).toEqual([409, { error: 'held_deleted' }]);
  });

  it('never one a counter has open, nor one billed meanwhile: it says why', async () => {
    const h = await named();
    const { openingId } = await open(c2, h.id, { userId: shop.manager });
    const refused = await remove(h.id);
    expect([refused.statusCode, refused.json()]).toEqual([
      409,
      { error: 'held_open', on: c2.code, by: 'tariq' },
    ]);
    const sale = saleOf(c2, 5);
    await push(
      c2,
      step(c2, h.id, { kind: 'billed', openingId, baseId: h.baseId, ...sale, content: content(3) }),
    );
    expect((await remove(h.id)).json()).toEqual({ error: 'held_billed', number: sale.saleNumber });
    expect(await rowOf(h.id)).toMatchObject({ status: 'billed', delete_at: null });
  });

  it('a counter opening it and an owner deleting it at the same moment: one of them', async () => {
    for (let i = 0; i < 5; i++) {
      const h = await named(c1, 1);
      const [opened, deleted] = await Promise.all([open(c2, h.id), remove(h.id)]);
      expect([opened.body.ok, deleted.statusCode === 200].filter(Boolean)).toHaveLength(1);
    }
  });

  it('needs a reason, and a note for Other; a manager reads and may not delete, a salesman does neither', async () => {
    const h = await named();
    const code = async (body: object, cookie?: string) => (await remove(h.id, body, cookie)).statusCode;
    expect(await code({})).toBe(400);
    expect(await code({ reason: 'bored', note: null })).toBe(400);
    expect(await code({ reason: 'other', note: '  ' })).toBe(400);
    expect(await code({ reason: 'other', note: 'x'.repeat(201) })).toBe(400);
    expect(await code({ reason: 'held_by_mistake', note: null }, manager)).toBe(403);
    expect(await code({ reason: 'held_by_mistake', note: null }, seller)).toBe(403);
    expect((await remove(uuidv7())).statusCode).toBe(404);
    expect((await remove('x')).statusCode).toBe(404);
    expect((await get('', manager)).status).toBe(200);
    expect((await get('', seller)).status).toBe(403);
    expect((await rowOf(h.id))['status']).toBe('held');
  });

  it('another shop sees and deletes nothing of it', async () => {
    const h = await named();
    const other = await makeShop('heldthird');
    expect((await get(`/${h.id}`, other.cookie)).status).toBe(404);
    expect((await get<HeldBillListView>('', other.cookie)).body.rows).toEqual([]);
    expect((await remove(h.id, undefined, other.cookie)).statusCode).toBe(404);
  }, 60_000);

  it('downloads each view as CSV', async () => {
    const h = await named();
    const csvOf = async (query: string) =>
      (await get(`?format=csv&q=${encodeURIComponent(h.label)}${query}`)).text;
    const [head, first] = (await csvOf('')).split('\r\n');
    expect(head).toBe(
      'name,customer,held_at,held_by,counter,items,total,pick_list_at,open_on,opened_by,opened_at',
    );
    expect(first).toMatch(new RegExp(`^${h.label},,[^,]+,sara,${c1.code},1,1950,,,,$`));
    await remove(h.id);
    expect(await csvOf('&status=deleted')).toMatch(/,back office,held_by_mistake,\r\n$/);
    expect((await csvOf('&status=billed')).split('\r\n')[0]).toContain('taken_off_value,billed_total,bill');
  });
});
