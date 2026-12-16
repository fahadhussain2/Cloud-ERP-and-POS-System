import {
  exportPublicKey,
  generateDeviceKey,
  signCanonical,
  TenantSpec,
  uuidv7,
  type PushDocument,
  type PushRequest,
  type PushResponse,
} from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import {
  addReturn,
  buildCashMovementDocument,
  buildReturnDocument,
  buildSaleDocument,
  buildSessionDocument,
  money,
  emptyBill,
  negate,
  ROLE_TEMPLATES,
  type Bill,
  type CashMovementDocument,
  type CashSessionDocument,
  type DeskSession,
  type PaymentMethodCode,
  type PaymentMethodInfo,
  type Qty,
  type RoleGrant,
  type RoleTemplateKey,
  type SaleDocument,
} from '@erp/domain';
import { checkRebuild } from '@erp/posting';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// Labour Charges (W2-39, D-149): the fitter's money on a bill. A counter's bill carries labour lines: the server stores
// them, posts them to 2150 Labour payable on each fitter's account (never to sales) and flags, never refuses, a fitter
// it doesn't know or a charge above the shop's limit with no approval (rule 7). The desk pays a fitter from the
// drawer; one paid more than he can be paid now (two desks, offline) is accepted and flagged. The back office keeps
// the fitters list (owner and manager, answer 3) and the limit (Settings › Sales settings, the owner, answer 5); both
// reach the counters by pull. Reports keep shop sales apart from Labour Charges.

type DeviceKeys = Awaited<ReturnType<typeof generateDeviceKey>>;
interface Device {
  token: string;
  deviceId: string;
  code: string;
  keys: DeviceKeys;
  seq: number;
}

const SHOP = 'labour-shop';
const OTHER = 'labour-other';
const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';
const METHODS: PaymentMethodInfo[] = [
  { code: 'cash', isCash: true, requiresReference: false },
  { code: 'raast', isCash: false, requiresReference: true },
  { code: 'on_account', isCash: false, requiresReference: false },
];
const DESK_GRANTS: RoleGrant[] = [
  {
    permissions: [
      'cash.handover.receive',
      'cash.collection.receive',
      'cash.movement.create',
      'cash.session.close',
    ],
    limits: { maxDiscountBp: 0, voidWindow: 'none' },
    branchId: null,
  },
];

let db: TestDatabase;
let pool: pg.Pool;
let tenantId: string;
let branchId: string;
let seller: string;
let manager: string;
let cashier: string;
let retail: string;
let item: string;
let counter: Device;
let desk: Device;
let session: DeskSession;
let akram = '';
let sajid = '';
const cookies: Record<string, string> = {};
const app = () => buildApp({ pool, now: () => new Date() });

const q = <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
  withTenant(pool, { tenantId }, async (_db, c) => (await c.query<T>(sql, params)).rows);

const send = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, who: string, payload?: unknown) =>
  app().inject({
    method,
    url,
    headers: { origin: ORIGIN, host: HOST },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    cookies: { erp_session: cookies[who]! },
  });

async function login(username: string, shop = SHOP, as = username) {
  const res = await app().inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { origin: ORIGIN, host: HOST },
    payload: { tenantCode: shop, username, password: PASSWORD },
  });
  const c = res.cookies.find((x) => x.name === 'erp_session')?.value;
  if (!c) throw new Error(`login failed for ${username}: ${res.body}`);
  cookies[as] = c;
}

async function addUser(username: string, template: RoleTemplateKey): Promise<string> {
  const hash = await hashPassword(PASSWORD);
  return withTenant(pool, { tenantId }, async (_db, c) => {
    const user = await c.query<{ id: string }>(
      `INSERT INTO erp.users (tenant_id, username, full_name, password_hash) VALUES ($1, $2, initcap($2), $3)
       RETURNING id`,
      [tenantId, username, hash],
    );
    await c.query(
      `INSERT INTO erp.user_roles (tenant_id, user_id, role_id)
       SELECT $1, $2, id FROM erp.roles WHERE template_key = $3`,
      [tenantId, user.rows[0]!.id, template],
    );
    return user.rows[0]!.id;
  });
}

async function enroll(kind: 'counter' | 'cash_desk'): Promise<Device> {
  const post = (url: string, payload: unknown, cookie?: string) =>
    app().inject({
      method: 'POST',
      url,
      headers: { origin: ORIGIN, host: HOST },
      payload: payload as Record<string, unknown>,
      ...(cookie ? { cookies: { erp_session: cookie } } : {}),
    });
  const code = (await post('/api/devices/enrollment-codes', { branchId, kind }, cookies['fahad'])).json<{
    code: string;
  }>().code;
  const keys = await generateDeviceKey();
  const publicKey = await exportPublicKey(keys.publicKey);
  const signature = await signCanonical(keys.privateKey, { tenantCode: SHOP, code, publicKey });
  const enrolled = (
    await post('/api/devices/enroll', { tenantCode: SHOP, code, publicKey, signature })
  ).json<{
    deviceId: string;
    code: string;
  }>();
  const { nonce } = (await post('/api/devices/challenge', { tenantId, deviceId: enrolled.deviceId })).json<{
    nonce: string;
  }>();
  const token = (
    await post('/api/devices/token', {
      tenantId,
      deviceId: enrolled.deviceId,
      nonce,
      signature: await signCanonical(keys.privateKey, { tenantId, deviceId: enrolled.deviceId, nonce }),
    })
  ).json<{ accessToken: string }>().accessToken;
  return { token, deviceId: enrolled.deviceId, code: enrolled.code, keys, seq: 0 };
}

const context = (device: Device) => ({
  id: uuidv7(),
  seq: (device.seq += 1),
  deviceId: device.deviceId,
  deviceCode: device.code,
  branchId,
  createdAtMs: Date.now() - 60_000,
  timeZone: 'Asia/Karachi',
  cutoffHour: 4,
  increment: money(100),
  clientVersion: '0.9.0',
});

/**
 * A bill of one brake pad set (Rs 4,350) and the given Labour Charges, paid in full by one method. Built as the
 * counter builds a bill without labour, then given its labour lines as part B's counter will (numbered after the
 * items; the labour in the total and the payment).
 */
function sale(
  labour: { fitterId: string; amount: number }[],
  method: PaymentMethodCode = 'cash',
): SaleDocument {
  const bill: Bill = {
    version: 1,
    sellerId: seller,
    tierId: retail,
    lines: [
      {
        id: 'l1',
        itemId: item,
        qty: 1000 as Qty,
        allowsFraction: false,
        list: money(435000),
        floor: null,
        unitPrice: money(435000),
        approval: null,
      },
    ],
    billDiscount: money(0),
    billApproval: null,
  };
  const d = buildSaleDocument({
    bill,
    tender: {
      payments: [{ method, amount: money(435000), reference: method === 'cash' ? null : 'RAAST-1' }],
      cashReceived: null,
    },
    methods: METHODS,
    sellerMaxDiscountBp: 0,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    context: context(counter),
  });
  const labourTotal = labour.reduce((t, l) => t + l.amount, 0);
  const total = d.amounts.total + labourTotal;
  return {
    ...d,
    labour: labour.map((l, i) => ({
      lineNo: d.lines.length + 1 + i,
      fitterId: l.fitterId,
      amount: money(l.amount),
    })),
    amounts: { ...d.amounts, labourTotal: money(labourTotal), total: money(total) },
    payments: d.payments.map((p) => ({ ...p, amount: money(total) })),
    cashDue: method === 'cash' ? money(total) : d.cashDue,
  };
}

function open(): CashSessionDocument {
  const z = buildSessionDocument({
    event: 'open',
    current: null,
    userId: cashier,
    grants: DESK_GRANTS,
    openingFloat: money(500000),
    floatExpected: money(500000),
    handovers: [],
    context: context(desk),
  });
  session = { id: z.id, cashierId: cashier, openingFloat: money(500000), status: 'open' };
  return z;
}

/** The desk pays a fitter what it believes he can be paid now (`payableNow`, from its own pulled data). */
const payFitter = (fitterId: string, amount: number, payableNow: number): CashMovementDocument =>
  buildCashMovementDocument({
    session,
    cashierId: cashier,
    grants: DESK_GRANTS,
    branchId,
    increment: money(100),
    kind: 'fitter_payment',
    amount: money(amount),
    expenseCategory: null,
    supplier: null,
    fitter: { partyId: fitterId, code: 'F01', name: 'Akram', payableNow: money(payableNow) },
    bankAccount: null,
    note: null,
    reference: null,
    expected: money(100_000_000),
    overDrawerConfirmed: false,
    context: context(desk),
  });

/** The desk takes back cash a fitter owes the shop (W2-50, D-159), as far as it believes they owe it. */
const payBack = (fitterId: string, amount: number, owes: number): CashMovementDocument =>
  buildCashMovementDocument({
    session,
    cashierId: cashier,
    grants: DESK_GRANTS,
    branchId,
    increment: money(100),
    kind: 'fitter_payback',
    amount: money(amount),
    expenseCategory: null,
    supplier: null,
    fitter: { partyId: fitterId, code: 'F01', name: 'Akram', payableNow: money(0), owesShop: money(owes) },
    bankAccount: null,
    note: null,
    reference: null,
    expected: money(100_000_000),
    overDrawerConfirmed: false,
    context: context(desk),
  });

async function push(
  device: Device,
  docs: { id: string; family: string; seq: number }[],
): Promise<PushResponse> {
  const documents = (await Promise.all(
    docs.map(async (d) => ({
      id: d.id,
      family: d.family,
      seq: d.seq,
      payload: d,
      signature: await signCanonical(device.keys.privateKey, d),
    })),
  )) as PushDocument[];
  const body: PushRequest = {
    clientVersion: '0.9.0',
    schemaVersion: 10,
    deviceClock: new Date().toISOString(),
    health: {
      outboxCount: documents.length,
      oldestUnsyncedAt: null,
      quarantinedCount: 0,
      storagePersisted: true,
      storageUsage: 1,
      storageQuota: 2,
      lastPullAt: null,
    },
    documents,
    events: [],
  };
  const res = await app().inject({
    method: 'POST',
    url: '/api/sync/push',
    headers: { authorization: `Device ${device.token}` },
    payload: body as unknown as Record<string, unknown>,
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<PushResponse>();
}

const pull = async (device: Device, datasets: string) => {
  const res = await app().inject({
    method: 'GET',
    url: `/api/sync/pull?datasets=${datasets}&limit=1000`,
    headers: { authorization: `Device ${device.token}` },
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<{ changes: Record<string, Record<string, unknown>[]> }>().changes;
};

const exceptionsOf = (id: string) =>
  q<{ kind: string; details: Record<string, unknown> }>(
    `SELECT kind, details FROM erp.exceptions WHERE document_id = $1 AND kind NOT IN ('no_cost', 'negative_stock')
     ORDER BY kind`,
    [id],
  );
const labourJournal = (sourceId: string) =>
  q<{ code: string; debit: number; credit: number; party: string | null }>(
    `SELECT a.code, l.debit::int AS debit, l.credit::int AS credit, p.code AS party
     FROM erp.journal_entries e JOIN erp.journal_lines l ON l.entry_id = e.id JOIN erp.accounts a ON a.id = l.account_id
     LEFT JOIN erp.parties p ON p.id = l.party_id
     WHERE e.source_id = $1 AND a.code IN ('1110', '1120', '1160', '2150', '4100') ORDER BY l.line_no`,
    [sourceId],
  );
const balanceOf = async (fitter: string) =>
  Number(
    (
      await q<{ b: string | null }>(
        "SELECT balance::text AS b FROM erp.party_balances WHERE party_id = $1 AND role = 'fitter'",
        [fitter],
      )
    )[0]?.b ?? 0,
  );

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  const hash = await hashPassword(PASSWORD);
  ({ tenantId } = await setupTenant(db.ownerUrl, TenantSpec.parse({ ...deluxSpec, code: SHOP }), {
    ownerPasswordHash: hash,
    mustChangePassword: false,
  }));
  await setupTenant(db.ownerUrl, TenantSpec.parse({ ...deluxSpec, code: OTHER, name: OTHER }), {
    ownerPasswordHash: hash,
    mustChangePassword: false,
  });
  ({ branchId, retail, item } = await withTenant(pool, { tenantId }, async (_db, c) => ({
    branchId: (await c.query<{ id: string }>('SELECT id FROM erp.branches')).rows[0]!.id,
    retail: (await c.query<{ id: string }>("SELECT id FROM erp.price_tiers WHERE code = 'RETAIL'")).rows[0]!
      .id,
    item: (
      await seedCatalog(c, tenantId, [
        { code: 'BRPD001', name: 'BRAKE PADS FRONT COROLLA', category: 'BRPD', prices: { RETAIL: 435000 } },
      ])
    )['BRPD001']!,
  })));
  seller = await addUser('sara', 'salesman');
  manager = await addUser('maria', 'manager');
  cashier = await addUser('nadia', 'cashier');
  for (const u of ['fahad', 'maria', 'sara']) await login(u);
  await login('fahad', OTHER, 'otto');
  counter = await enroll('counter');
  desk = await enroll('cash_desk');
  await push(desk, [open()]);
  expect(ROLE_TEMPLATES.salesman.permissions).not.toContain('fitters.edit');
}, 120_000);

afterAll(async () => {
  await pool?.end();
  await db?.drop();
});

describe('the books (D-149)', () => {
  it('a new shop has 2150 Labour payable (fitters) with the LABOUR_PAYABLE role', async () => {
    expect(
      await q(
        "SELECT code, name, system_role AS role FROM erp.accounts WHERE system_role = 'LABOUR_PAYABLE'",
      ),
    ).toEqual([{ code: '2150', name: 'Labour payable (fitters)', role: 'LABOUR_PAYABLE' }]);
  });
});

describe('Sales › Fitters (answer 3)', () => {
  it('suggests F01, adds fitters and lists them, owner and manager only', async () => {
    expect((await send('GET', '/api/fitters/next-code', 'fahad')).json()).toEqual({ code: 'F01' });
    const add = await send('POST', '/api/fitters', 'fahad', {
      code: 'F01',
      name: 'Akram',
      phones: ['03001234567'],
    });
    expect(add.statusCode, add.body).toBe(201);
    akram = add.json<{ id: string }>().id;
    expect((await send('GET', '/api/fitters/next-code', 'maria')).json()).toEqual({ code: 'F02' });
    const second = await send('POST', '/api/fitters', 'maria', {
      code: 'F02',
      name: 'Sajid',
      notes: 'Shop 14',
    });
    expect(second.statusCode, second.body).toBe(201);
    sajid = second.json<{ id: string }>().id;
    expect((await send('POST', '/api/fitters', 'maria', { code: 'f01', name: 'Again' })).json()).toEqual({
      error: 'code_taken',
    });
    expect((await send('POST', '/api/fitters', 'fahad', { code: 'F03', name: '' })).statusCode).toBe(400);
    const list = (await send('GET', '/api/fitters', 'maria')).json<{ fitters: Record<string, unknown>[] }>();
    expect(list.fitters.map((f) => [f['code'], f['name'], f['status'], f['owed']])).toEqual([
      ['F01', 'Akram', 'active', 0],
      ['F02', 'Sajid', 'active', 0],
    ]);
  });

  it('refuses a salesman, and another shop never sees them (RLS)', async () => {
    expect((await send('GET', '/api/fitters', 'sara')).statusCode).toBe(403);
    expect((await send('POST', '/api/fitters', 'sara', { code: 'F09', name: 'X' })).statusCode).toBe(403);
    expect((await send('GET', `/api/fitters/${akram}`, 'otto')).statusCode).toBe(404);
    expect((await send('GET', '/api/fitters', 'otto')).json()).toEqual({ fitters: [] });
  });

  it('a fitter is not a customer or a supplier', async () => {
    const customers = await pull(counter, 'customers');
    expect((customers['customers'] ?? []).map((c) => c['id'])).not.toContain(akram);
    const suppliers = (await send('GET', '/api/purchasing/suppliers', 'fahad')).json<{
      suppliers: { id: string }[];
    }>();
    expect(suppliers.suppliers.map((s) => s.id)).not.toContain(akram);
  });
});

describe('Settings › Sales settings (answer 5)', () => {
  it('starts at Rs 10,000; only the owner changes it; counters get it on the shop row', async () => {
    // W2-50 added the correction window (90 days unless changed).
    expect((await send('GET', '/api/settings/sales', 'fahad')).json()).toEqual({
      labourApprovalLimit: 1000000,
      correctionWindowDays: 90,
    });
    expect(
      (await send('PUT', '/api/settings/sales', 'maria', { labourApprovalLimit: 500000 })).statusCode,
    ).toBe(403);
    for (const bad of [-1, 1.5, '500000', null])
      expect(
        (await send('PUT', '/api/settings/sales', 'fahad', { labourApprovalLimit: bad })).statusCode,
      ).toBe(400);
    const put = await send('PUT', '/api/settings/sales', 'fahad', { labourApprovalLimit: 500000 });
    expect(put.statusCode, put.body).toBe(200);
    expect((await send('GET', '/api/settings/sales', 'fahad')).json()).toEqual({
      labourApprovalLimit: 500000,
      correctionWindowDays: 90,
    });
    const tenant = (await pull(counter, 'tenant'))['tenant']!;
    expect(tenant[0]!['labour_approval_limit']).toBe('500000');
  });
});

describe('a bill with Labour Charges', () => {
  let cashBill: SaleDocument;
  let raastBill: SaleDocument;

  it('is stored with its labour lines and posted to 2150 on the fitter, never to sales', async () => {
    cashBill = sale([{ fitterId: akram, amount: 250000 }]);
    const res = await push(counter, [cashBill]);
    expect(res.results.map((r) => r.status)).toEqual(['accepted']);
    expect(
      await q('SELECT total::int, labour_total::int, cash_due::int FROM erp.sales_documents WHERE id = $1', [
        cashBill.id,
      ]),
    ).toEqual([{ total: 685000, labour_total: 250000, cash_due: 685000 }]);
    expect(
      await q(
        `SELECT line_no, fitter_party_id AS fitter, amount::int, original_labour_line_id AS original
         FROM erp.sales_labour_lines WHERE document_id = $1`,
        [cashBill.id],
      ),
    ).toEqual([{ line_no: 2, fitter: akram, amount: 250000, original: null }]);
    expect(await labourJournal(cashBill.id)).toEqual([
      { code: '1120', debit: 685000, credit: 0, party: null },
      { code: '4100', debit: 0, credit: 435000, party: null },
      { code: '2150', debit: 0, credit: 250000, party: 'F01' },
    ]);
    expect(await balanceOf(akram)).toBe(250000);
    expect(await exceptionsOf(cashBill.id)).toEqual([]);
  });

  it('pushed again is a duplicate: one set of labour lines, one ledger entry', async () => {
    const res = await push(counter, [cashBill]);
    expect(res.results.map((r) => r.status)).toEqual(['duplicate']);
    expect(
      await q('SELECT 1 FROM erp.sales_labour_lines WHERE document_id = $1', [cashBill.id]),
    ).toHaveLength(1);
    expect(await balanceOf(akram)).toBe(250000);
  });

  it('paid by Raast, its labour is payable at once; the list shows owed, waiting and payable now', async () => {
    raastBill = sale([{ fitterId: akram, amount: 150000 }], 'raast');
    expect((await push(counter, [raastBill])).results.map((r) => r.status)).toEqual(['accepted']);
    const list = (await send('GET', '/api/fitters', 'fahad')).json<{ fitters: Record<string, unknown>[] }>();
    expect(list.fitters.find((f) => f['id'] === akram)).toMatchObject({
      owed: 400000,
      // The cash bill's cash hasn't reached the desk yet.
      waiting: 250000,
      payableNow: 150000,
      jobs: 2,
      paidToday: 0,
    });
  });

  it("a fitter the server doesn't know, or a charge above the limit with no approval: accepted and flagged", async () => {
    const unknown = sale([{ fitterId: uuidv7(), amount: 100000 }]);
    const over = sale([{ fitterId: sajid, amount: 600000 }]);
    const res = await push(counter, [unknown, over]);
    expect(res.results.map((r) => r.status)).toEqual(['accepted', 'accepted']);
    expect((await exceptionsOf(unknown.id)).map((e) => e.kind)).toEqual(['unknown_fitter']);
    expect(await labourJournal(unknown.id)).toContainEqual({
      code: '2150',
      debit: 0,
      credit: 100000,
      party: null,
    });
    expect(await exceptionsOf(over.id)).toEqual([
      {
        kind: 'labour_over_limit',
        details: expect.objectContaining({ amount: 600000, limit: 500000 }) as object,
      },
    ]);
    expect(await balanceOf(sajid)).toBe(600000);
  });

  it('counters and desks pull the fitters, their balances and the bills’ labour lines, nothing more', async () => {
    const changes = await pull(desk, 'fitters,fitter_balances,bill_labour');
    expect(changes['fitters']!.map((f) => Object.keys(f).sort())).toEqual(
      [0, 1].map(() => ['code', 'deleted_at', 'id', 'name', 'row_version', 'status']),
    );
    expect(changes['fitter_balances']!.find((b) => b['party_id'] === akram)?.['balance']).toBe('400000');
    expect(changes['bill_labour']!.find((l) => l['document_id'] === cashBill.id)).toMatchObject({
      line_no: 2,
      fitter_party_id: akram,
      amount: '250000',
    });
    const counterChanges = await pull(counter, 'fitters,bill_labour');
    expect(counterChanges['fitters']).toHaveLength(2);
  });

  it('shows on the sales register and the bill page apart from the items', async () => {
    const register = (await send('GET', '/api/reports/sales-register', 'fahad')).json<{
      bills: { id: string; total: number; labour: number }[];
    }>();
    expect(register.bills.find((b) => b.id === cashBill.id)).toMatchObject({ total: 685000, labour: 250000 });
    const page = (await send('GET', `/api/sales/bills/${cashBill.number}`, 'fahad')).json<{
      labour: { lineNo: number; fitterCode: string; fitterName: string; amount: number }[];
      totals: { lines: number; labour: number; total: number };
    }>();
    expect(page.labour).toEqual([{ lineNo: 2, fitterCode: 'F01', fitterName: 'Akram', amount: 250000 }]);
    expect(page.totals).toMatchObject({ lines: 435000, labour: 250000, total: 685000 });
  });
});

describe('the desk pays a fitter (answer 1)', () => {
  let paid: CashMovementDocument;

  it('a fitter payment posts Dr 2150 on the fitter / Cr cash drawer', async () => {
    paid = payFitter(akram, 150000, 150000);
    expect((await push(desk, [paid])).results.map((r) => r.status)).toEqual(['accepted']);
    expect(await labourJournal(paid.id)).toEqual([
      { code: '2150', debit: 150000, credit: 0, party: 'F01' },
      { code: '1110', debit: 0, credit: 150000, party: null },
    ]);
    expect(await balanceOf(akram)).toBe(250000);
    expect(await exceptionsOf(paid.id)).toEqual([]);
  });

  it('one more than he can be paid now (a second desk, offline) is accepted and flagged', async () => {
    const twice = payFitter(akram, 100000, 150000);
    expect((await push(desk, [twice])).results.map((r) => r.status)).toEqual(['accepted']);
    expect(await exceptionsOf(twice.id)).toEqual([
      { kind: 'fitter_overpaid', details: expect.objectContaining({ amount: 100000, payable: 0 }) as object },
    ]);
    expect(await balanceOf(akram)).toBe(150000);
  });

  it("the fitter's page shows his ledger: the bills he worked on and what he was paid", async () => {
    const page = (await send('GET', `/api/fitters/${akram}`, 'maria')).json<{
      fitter: { code: string; name: string; phones: string[] };
      balance: number;
      ledger: { kind: string; number: string; amount: number; balance: number }[];
    }>();
    expect(page.fitter).toMatchObject({ code: 'F01', name: 'Akram', phones: ['03001234567'] });
    expect(page.ledger.map((e) => [e.kind, e.number, e.amount, e.balance])).toEqual([
      ['sale', expect.stringMatching(/-S\d{6}$/), 250000, 250000],
      ['sale', expect.stringMatching(/-S\d{6}$/), 150000, 400000],
      ['cash_movement', paid.number, -150000, 250000],
      ['cash_movement', expect.stringMatching(/-M\d{6}$/), -100000, 150000],
    ]);
    expect(page.balance).toBe(150000);
  });

  it('a fitter still owed money stays active', async () => {
    const rv = (await send('GET', `/api/fitters/${akram}`, 'maria')).json<{
      fitter: { rowVersion: string };
    }>().fitter.rowVersion;
    const res = await send('PATCH', `/api/fitters/${akram}`, 'maria', { rowVersion: rv, status: 'inactive' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'balance_open', balance: 150000 });
    const renamed = await send('PATCH', `/api/fitters/${akram}`, 'maria', {
      rowVersion: rv,
      name: 'Akram Bhai',
    });
    expect(renamed.statusCode, renamed.body).toBe(200);
  });
});

describe('a return refunds Labour Charges (W2-39 part B, owner rule 7)', () => {
  let rafiq = '';
  let bill: SaleDocument;

  /** A return of the bill's Labour Charges only, approved by `approvedBy` (null: none), paid out in cash. */
  const refundOf = (approvedBy: string | null) => {
    const l = bill.labour![0]!;
    const returned = addReturn(emptyBill(seller, retail), {
      source: {
        kind: 'bill',
        id: bill.id,
        number: bill.number,
        businessDate: bill.businessDate,
        customerId: null,
      },
      lines: [],
      labour: [{ lineNo: l.lineNo, fitterId: l.fitterId, amount: l.amount, refunded: false }],
      needs: approvedBy === null ? [] : ['labour_refund'],
      approval:
        approvedBy === null
          ? null
          : { approvedBy, reason: 'regular_customer', note: null, at: new Date().toISOString() },
    });
    return buildReturnDocument({
      bill: returned,
      tender: {
        payments: [{ method: 'cash', amount: negate(l.amount), reference: null }],
        cashReceived: null,
      },
      methods: METHODS,
      sellerMaxDiscountBp: 0,
      customer: { id: null, walkinPhone: null },
      credit: null,
      creditApproval: null,
      refundApproval: null,
      labourLimit: money(500000),
      context: context(counter),
    });
  };

  it('approved by a manager: names the original line, Dr 2150 on the fitter, nothing flagged', async () => {
    const add = await send('POST', '/api/fitters', 'fahad', { code: 'F03', name: 'Rafiq' });
    expect(add.statusCode, add.body).toBe(201);
    rafiq = add.json<{ id: string }>().id;
    bill = sale([{ fitterId: rafiq, amount: 120000 }]);
    expect((await push(counter, [bill])).results.map((r) => r.status)).toEqual(['accepted']);
    const refund = refundOf(manager);
    expect((await push(counter, [refund])).results.map((r) => r.status)).toEqual(['accepted']);
    expect(
      await q(
        `SELECT r.line_no, r.amount::int, o.line_no AS original_line
         FROM erp.sales_labour_lines r JOIN erp.sales_labour_lines o ON o.id = r.original_labour_line_id
         WHERE r.document_id = $1`,
        [refund.id],
      ),
    ).toEqual([{ line_no: 1, amount: -120000, original_line: 2 }]);
    expect(await labourJournal(refund.id)).toContainEqual({
      code: '2150',
      debit: 120000,
      credit: 0,
      party: 'F03',
    });
    expect(await balanceOf(rafiq)).toBe(0);
    expect(await exceptionsOf(refund.id)).toEqual([]);
  });

  it('again, by a salesman with no approval: accepted and flagged', async () => {
    const again = refundOf(null);
    expect((await push(counter, [again])).results.map((r) => r.status)).toEqual(['accepted']);
    expect(await exceptionsOf(again.id)).toEqual([
      {
        kind: 'return_not_permitted',
        details: expect.objectContaining({ cause: 'labour', approval: 'missing' }) as object,
      },
      {
        kind: 'return_price_mismatch',
        details: expect.objectContaining({ cause: 'labour', expected: 0, refund: 120000 }) as object,
      },
    ]);
  });
});

// W2-50 (D-159): a charge taken off a corrected bill after the fitter was paid leaves the fitter owing the shop.
describe('a fitter pays back (W2-50)', () => {
  it('paid more than owed, then pays back: Dr cash drawer / Cr 2150 on the fitter, owing nothing', async () => {
    const owed = await balanceOf(akram);
    const over = payFitter(akram, owed + 50000, owed + 50000);
    expect((await push(desk, [over])).results.map((r) => r.status)).toEqual(['accepted']);
    expect(await balanceOf(akram)).toBe(-50000);
    const back = payBack(akram, 50000, 50000);
    expect((await push(desk, [back])).results.map((r) => r.status)).toEqual(['accepted']);
    expect(await labourJournal(back.id)).toEqual([
      { code: '1110', debit: 50000, credit: 0, party: null },
      { code: '2150', debit: 0, credit: 50000, party: 'F01' },
    ]);
    expect(await balanceOf(akram)).toBe(0);
    expect(await exceptionsOf(back.id)).toEqual([]);
    const page = (await send('GET', `/api/fitters/${akram}`, 'maria')).json<{
      ledger: { kind: string; number: string; amount: number; balance: number }[];
    }>();
    expect(page.ledger.at(-1)).toMatchObject({
      kind: 'fitter_payback',
      number: back.number,
      amount: 50000,
      balance: 0,
    });
  });

  it('pushed again is a duplicate; one above what is owed (a second desk, offline) is still taken', async () => {
    const back = payBack(akram, 10000, 10000);
    expect((await push(desk, [back])).results.map((r) => r.status)).toEqual(['accepted']);
    expect((await push(desk, [back])).results.map((r) => r.status)).toEqual(['duplicate']);
    // More than owed (a second desk, offline) is still taken: the shop then owes the fitter the extra.
    expect(await balanceOf(akram)).toBe(10000);
  });
});

describe('the rebuild (rule 4)', () => {
  it('replays the labour lines and fitter payments to the same ledgers', async () => {
    expect(await checkRebuild(pool, tenantId)).toEqual({ differences: [] });
  });
});
