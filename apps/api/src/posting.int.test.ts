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
  buildSaleDocument,
  money,
  type Bill,
  type PaymentMethodCode,
  type PaymentMethodInfo,
  type Qty,
  type SaleDocument,
} from '@erp/domain';
import { applyRebuild, checkRebuild, postDocument, postPending, RebuildRefused } from '@erp/posting';
import { readFileSync } from 'node:fs';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// Posting inside push (architecture §5.2 step 4, §7; W1-08): every accepted sale gets its journal entry, stock
// movements and balances in the same transaction (ACC-02, INV-01); a sale that can't be posted is still accepted
// and flagged (SYN-03) and posted later by the catch-up; the rebuild check replays everything and must match.
// Two tenants from the Delux spec: `post` has costs seeded by hand (receipts and opening stock come with W1-14 and
// W1-16), `rebuild` has none, so its ledgers come only from postings and a rebuild must reproduce them exactly.

type DeviceKeys = Awaited<ReturnType<typeof generateDeviceKey>>;
interface Shop {
  code: string;
  tenantId: string;
  branchId: string;
  shopLocation: string;
  seller: string;
  retail: string;
  items: Record<string, string>;
  /** Bank account ids by code (W2-23). */
  banks: Record<string, string>;
}
interface Counter {
  shop: Shop;
  token: string;
  deviceId: string;
  code: string;
  keys: DeviceKeys;
  seq: number;
}
interface Line {
  item: string;
  qty: number;
  price: number;
  /** The list price, when it isn't what was paid, and the price before a typed discount (W2-79). */
  list?: number;
  rate?: number;
}

const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';
const METHODS: PaymentMethodInfo[] = [
  { code: 'cash', isCash: true, requiresReference: false },
  { code: 'bank_transfer', isCash: false, requiresReference: true },
  { code: 'raast', isCash: false, requiresReference: true },
  { code: 'jazzcash', isCash: false, requiresReference: true },
  { code: 'on_account', isCash: false, requiresReference: false },
];
const ITEMS = [
  {
    code: 'BRPD001',
    name: 'BRAKE PADS FRONT COROLLA',
    category: 'BRPD',
    floor: 400000,
    prices: { RETAIL: 450000 },
  },
  { code: 'OIL001', name: 'ENGINE OIL 4L', category: 'OIL', floor: 100000, prices: { RETAIL: 120000 } },
  { code: 'NEW001', name: 'WIPER BLADE 18IN', category: 'WIPER', floor: 50000, prices: { RETAIL: 60000 } },
];

let db: TestDatabase;
let pool: pg.Pool;
let owner: pg.Client;
let post: Shop;
let rebuild: Shop;
const app = () => buildApp({ pool, now: () => new Date() });

const specFor = (code: string, raast: string | null) =>
  TenantSpec.parse({
    ...deluxSpec,
    code,
    name: `${code} shop`,
    paymentMethods: deluxSpec.paymentMethods.map((m) =>
      m.code === 'raast' || m.code === 'bank_transfer' ? { ...m, bankAccount: raast } : m,
    ),
  });

const setup = async (code: string, raast: string | null) =>
  setupTenant(db.ownerUrl, specFor(code, raast), {
    ownerPasswordHash: await hashPassword(PASSWORD),
    mustChangePassword: false,
  });

const q = <T extends pg.QueryResultRow>(shop: Shop, sql: string, params: unknown[] = []) =>
  withTenant(pool, { tenantId: shop.tenantId }, async (_db, c) => (await c.query<T>(sql, params)).rows);

const asOwner = async (shop: Shop, sql: string, params: unknown[] = []) => {
  await owner.query('BEGIN');
  await owner.query("SELECT set_config('app.tenant_id', $1, true)", [shop.tenantId]);
  await owner.query(sql, params);
  await owner.query('COMMIT');
};

async function makeShop(code: string, raast: string | null): Promise<Shop> {
  const { tenantId } = await setup(code, raast);
  return withTenant(pool, { tenantId }, async (_db, c) => {
    const one = async (sql: string) => (await c.query<{ id: string }>(sql)).rows[0]!.id;
    const role = await one(`SELECT id FROM erp.roles WHERE template_key = 'salesman'`);
    const seller = (
      await c.query<{ id: string }>(
        `INSERT INTO erp.users (tenant_id, username, full_name, email, password_hash)
         VALUES ($1, 'sara', 'Sara', 'sara@example.test', $2) RETURNING id`,
        [tenantId, await hashPassword(PASSWORD)],
      )
    ).rows[0]!.id;
    await c.query(
      'INSERT INTO erp.user_roles (tenant_id, user_id, role_id, branch_id) VALUES ($1, $2, $3, NULL)',
      [tenantId, seller, role],
    );
    return {
      code,
      tenantId,
      branchId: await one('SELECT id FROM erp.branches'),
      shopLocation: await one("SELECT id FROM erp.locations WHERE code = 'SHOP'"),
      seller,
      retail: await one("SELECT id FROM erp.price_tiers WHERE code = 'RETAIL'"),
      items: await seedCatalog(c, tenantId, ITEMS),
      banks: Object.fromEntries(
        (await c.query<{ code: string; id: string }>('SELECT code, id FROM erp.bank_accounts')).rows.map(
          (b) => [b.code, b.id],
        ),
      ),
    };
  });
}

const httpPost = (url: string, payload: unknown, cookie?: string) =>
  app().inject({
    method: 'POST',
    url,
    headers: { origin: ORIGIN, host: HOST },
    payload: payload as Record<string, unknown>,
    ...(cookie ? { cookies: { erp_session: cookie } } : {}),
  });

async function enroll(shop: Shop): Promise<Counter> {
  const login = await httpPost('/api/auth/login', {
    tenantCode: shop.code,
    username: 'fahad',
    password: PASSWORD,
  });
  const cookie = login.cookies.find((x) => x.name === 'erp_session')!.value;
  const code = (
    await httpPost('/api/devices/enrollment-codes', { branchId: shop.branchId, kind: 'counter' }, cookie)
  ).json<{ code: string }>().code;
  const keys = await generateDeviceKey();
  const publicKey = await exportPublicKey(keys.publicKey);
  const signature = await signCanonical(keys.privateKey, { tenantCode: shop.code, code, publicKey });
  const enrolled = (
    await httpPost('/api/devices/enroll', { tenantCode: shop.code, code, publicKey, signature })
  ).json<{
    deviceId: string;
    code: string;
  }>();
  const challenge = (
    await httpPost('/api/devices/challenge', { tenantId: shop.tenantId, deviceId: enrolled.deviceId })
  ).json<{ nonce: string }>();
  const tokenSignature = await signCanonical(keys.privateKey, {
    tenantId: shop.tenantId,
    deviceId: enrolled.deviceId,
    nonce: challenge.nonce,
  });
  const token = (
    await httpPost('/api/devices/token', {
      tenantId: shop.tenantId,
      deviceId: enrolled.deviceId,
      nonce: challenge.nonce,
      signature: tokenSignature,
    })
  ).json<{ accessToken: string }>().accessToken;
  return { shop, token, deviceId: enrolled.deviceId, code: enrolled.code, keys, seq: 0 };
}

/** A bill discount and who approved it (it takes the lines below their floor, POS spec §10). */
interface Discount {
  amount: number;
  approvedBy: string;
}

/**
 * The counter's next sale (W1-06), at list price unless a line says another, less any bill discount; paid in cash
 * unless `payments` says otherwise, each row with the bank it names, if any (W2-23).
 */
function sale(
  counter: Counter,
  lines: Line[],
  payments?: [PaymentMethodCode, number, string?][],
  discount?: Discount,
): SaleDocument {
  const billLines: Bill['lines'] = lines.map((l, i) => ({
    id: `l${i + 1}`,
    itemId: counter.shop.items[l.item]!,
    qty: l.qty as Qty,
    allowsFraction: false,
    list: money(l.list ?? l.price),
    floor: l.list === undefined ? null : money(l.price),
    unitPrice: money(l.price),
    ...(l.rate === undefined ? {} : { rate: money(l.rate) }),
    approval: null,
  }));
  const bill: Bill = {
    version: 1,
    sellerId: counter.shop.seller,
    tierId: counter.shop.retail,
    lines: billLines,
    billDiscount: money(discount?.amount ?? 0),
    billApproval:
      discount === undefined
        ? null
        : {
            kind: 'below_floor',
            requestedBy: counter.shop.seller,
            approvedBy: discount.approvedBy,
            reason: 'customer_bargain',
            note: null,
            at: new Date().toISOString(),
            values: {
              billDiscount: money(discount.amount),
              lines: billLines.map(({ id, qty, unitPrice }) => ({ id, qty, unitPrice })),
            },
          },
  };
  const total = lines.reduce((t, l) => t + (l.qty / 1000) * l.price, 0) - (discount?.amount ?? 0);
  counter.seq += 1;
  return buildSaleDocument({
    bill,
    tender: {
      payments: (payments ?? [['cash', total]]).map(([method, amount, bankAccountId]) => ({
        method,
        amount: money(amount),
        reference: method === 'cash' ? null : 'REF123',
        ...(bankAccountId === undefined ? {} : { bankAccountId }),
      })),
      cashReceived: null,
    },
    methods: METHODS,
    // A lower price here is within the salesman's own limit, as the server knows it.
    sellerMaxDiscountBp: lines.some((l) => l.list !== undefined) ? 10_000 : 0,
    customer: { id: null, walkinPhone: null },
    credit: null,
    creditApproval: null,
    context: {
      id: uuidv7(),
      seq: counter.seq,
      deviceId: counter.deviceId,
      deviceCode: counter.code,
      branchId: counter.shop.branchId,
      createdAtMs: Date.now() - 1000,
      timeZone: 'Asia/Karachi',
      cutoffHour: 4,
      increment: money(100),
      clientVersion: '0.7.0',
    },
  });
}

async function push(counter: Counter, docs: SaleDocument[]): Promise<PushResponse> {
  const documents: PushDocument[] = await Promise.all(
    docs.map(async (d) => ({
      id: d.id,
      family: 'S' as const,
      seq: d.seq,
      payload: d,
      signature: await signCanonical(counter.keys.privateKey, d),
    })),
  );
  const body: PushRequest = {
    clientVersion: '0.7.0',
    schemaVersion: 6,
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
    headers: { authorization: `Device ${counter.token}` },
    payload: body as unknown as Record<string, unknown>,
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<PushResponse>();
}

const journalOf = (shop: Shop, documentId: string) =>
  q<{ number: string; code: string; debit: number; credit: number; party: string | null }>(
    shop,
    `SELECT e.number, a.code, l.debit::int AS debit, l.credit::int AS credit, p.code AS party
     FROM erp.journal_entries e JOIN erp.journal_lines l ON l.entry_id = e.id JOIN erp.accounts a ON a.id = l.account_id
     LEFT JOIN erp.parties p ON p.id = l.party_id
     WHERE e.source_type = 'sale' AND e.source_id = $1 ORDER BY l.line_no`,
    [documentId],
  );

/**
 * The banks a method takes money into, in order, the first one also its first bank (W2-23, D-131), as the Payment
 * methods page saves them; written as the owner here, since the page is tested on its own.
 */
async function linkBanks(shop: Shop, method: PaymentMethodCode, banks: string[]) {
  const ids = banks.map((b) => shop.banks[b]!);
  await asOwner(
    shop,
    `UPDATE erp.payment_method_banks SET is_active = false
     WHERE payment_method_id = (SELECT id FROM erp.payment_methods WHERE code = $1)`,
    [method],
  );
  for (const [i, id] of ids.entries())
    await asOwner(
      shop,
      `INSERT INTO erp.payment_method_banks (tenant_id, payment_method_id, bank_account_id, sort)
       SELECT tenant_id, id, $2, $3 FROM erp.payment_methods WHERE code = $1
       ON CONFLICT (tenant_id, payment_method_id, bank_account_id) DO UPDATE SET sort = excluded.sort, is_active = true`,
      [method, id, i + 1],
    );
  await asOwner(shop, 'UPDATE erp.payment_methods SET bank_account_id = $2 WHERE code = $1', [
    method,
    ids[0],
  ]);
}

const exceptionsOf = (shop: Shop, documentId: string) =>
  q<{ kind: string; status: string; details: Record<string, unknown> }>(
    shop,
    'SELECT kind, status, details FROM erp.exceptions WHERE document_id = $1 ORDER BY kind',
    [documentId],
  );

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 6 });
  owner = new pg.Client({ connectionString: db.ownerUrl });
  await owner.connect();
  post = await makeShop('post', null);
  rebuild = await makeShop('rebuild', 'hbl');
  // Costs and shelf stock for `post`, as W1-14 and W1-16 will post them: pads Rs 3,100 (5 on hand), oil Rs 800 (2).
  await withTenant(pool, { tenantId: post.tenantId }, async (_db, c) => {
    for (const [code, avg, onHand] of [
      ['BRPD001', 310000, 5],
      ['OIL001', 80000, 2],
    ] as const) {
      await c.query(
        'INSERT INTO erp.item_costs (tenant_id, item_id, avg_cost, on_hand) VALUES ($1, $2, $3, $4)',
        [post.tenantId, post.items[code], avg, onHand],
      );
      await c.query(
        'INSERT INTO erp.stock_balances (tenant_id, item_id, location_id, qty) VALUES ($1, $2, $3, $4)',
        [post.tenantId, post.items[code], post.shopLocation, onHand],
      );
    }
  });
});

afterAll(async () => {
  await owner?.end();
  await pool?.end();
  await db?.drop();
});

describe('posting inside push (ACC-02, INV-01, INV-03)', () => {
  let c: Counter;

  beforeAll(async () => {
    c = await enroll(post);
  });

  it('posts an accepted cash sale in the same transaction: entry, movements, balances, order of record', async () => {
    const doc = sale(c, [
      { item: 'BRPD001', qty: 1000, price: 450000 },
      { item: 'OIL001', qty: 1000, price: 120000 },
    ]);
    const r = await push(c, [doc]);
    expect(r.results).toEqual([{ id: doc.id, status: 'accepted', exceptions: [], error: null }]);

    expect(await journalOf(post, doc.id)).toEqual([
      { number: 'J000001', code: '1120', debit: 570000, credit: 0, party: null },
      { number: 'J000001', code: '4100', debit: 0, credit: 570000, party: null },
      { number: 'J000001', code: '5100', debit: 390000, credit: 0, party: null },
      { number: 'J000001', code: '1300', debit: 0, credit: 390000, party: null },
    ]);
    expect(
      await q(
        post,
        `SELECT i.code, (m.qty_delta * 1000)::int AS qty, m.unit_cost::int AS unit_cost,
           m.value_delta::int AS value_delta, m.avg_cost_after::int AS avg_after, m.location_id = $2 AS in_shop,
           m.source_line_id = l.id AS from_line
         FROM erp.stock_movements m JOIN erp.items i ON i.id = m.item_id
         JOIN erp.sales_lines l ON l.document_id = $1 AND l.item_id = m.item_id
         WHERE m.source_type = 'sale' AND m.source_id = $1 ORDER BY l.line_no`,
        [doc.id, post.shopLocation],
      ),
    ).toEqual([
      {
        code: 'BRPD001',
        qty: -1000,
        unit_cost: 310000,
        value_delta: -310000,
        avg_after: 310000,
        in_shop: true,
        from_line: true,
      },
      {
        code: 'OIL001',
        qty: -1000,
        unit_cost: 80000,
        value_delta: -80000,
        avg_after: 80000,
        in_shop: true,
        from_line: true,
      },
    ]);
    expect(
      await q(
        post,
        `SELECT i.code, (b.qty * 1000)::int AS shelf, (k.on_hand * 1000)::int AS on_hand, k.avg_cost::int AS avg
         FROM erp.items i JOIN erp.stock_balances b ON b.item_id = i.id JOIN erp.item_costs k ON k.item_id = i.id
         WHERE i.code IN ('BRPD001', 'OIL001') ORDER BY i.code`,
      ),
    ).toEqual([
      { code: 'BRPD001', shelf: 4000, on_hand: 4000, avg: 310000 },
      { code: 'OIL001', shelf: 1000, on_hand: 1000, avg: 80000 },
    ]);
    const [p] = await q<{ seq: number; entry_date: string; context: { accounts: { roles: object } } }>(
      post,
      "SELECT seq::int, entry_date::text, context FROM erp.postings WHERE source_type = 'sale' AND source_id = $1",
      [doc.id],
    );
    expect(p).toMatchObject({ seq: 1, entry_date: doc.businessDate });
    expect(Object.keys(p!.context.accounts.roles)).toContain('SALES');
  });

  it('posts nothing twice when the counter pushes the same bill again', async () => {
    const doc = sale(c, [{ item: 'OIL001', qty: 1000, price: 120000 }]);
    await push(c, [doc]);
    const again = await push(c, [doc]);
    expect(again.results[0]!.status).toBe('duplicate');
    expect(await journalOf(post, doc.id)).toHaveLength(4);
    expect(
      await q(
        post,
        "SELECT count(*)::int AS n FROM erp.stock_movements WHERE source_type = 'sale' AND source_id = $1",
        [doc.id],
      ),
    ).toEqual([{ n: 1 }]);
  });

  it('flags the shelf going below zero once, and still posts the sale (INV-03)', async () => {
    // OIL001 has 0 on the shelf now.
    const first = sale(c, [{ item: 'OIL001', qty: 1000, price: 120000 }]);
    const second = sale(c, [{ item: 'OIL001', qty: 1000, price: 120000 }]);
    const r = await push(c, [first, second]);
    expect(r.results.map((x) => x.status)).toEqual(['accepted', 'accepted']);
    expect((await exceptionsOf(post, first.id)).map((e) => e.kind)).toEqual(['negative_stock']);
    expect(await exceptionsOf(post, second.id)).toEqual([]);
    expect(await journalOf(post, second.id)).toHaveLength(4);
  });

  it('posts an item with no cost yet at 0 and flags no_cost (owner answer 2)', async () => {
    const doc = sale(c, [{ item: 'NEW001', qty: 1000, price: 60000 }]);
    await push(c, [doc]);
    expect((await exceptionsOf(post, doc.id)).map((e) => e.kind)).toEqual(['negative_stock', 'no_cost']);
    expect(await q(post, 'SELECT exception_count FROM erp.sales_documents WHERE id = $1', [doc.id])).toEqual([
      { exception_count: 2 },
    ]);
    expect((await journalOf(post, doc.id)).map((l) => l.code)).toEqual(['1120', '4100']);
  });

  it('gives every line its tax code: the item’s own, or the tenant default, with no tax (ACC-09)', async () => {
    const gst = (
      await q<{ id: string }>(
        post,
        "INSERT INTO erp.tax_codes (tenant_id, code, name, rate_bp) VALUES ($1, 'GST17', 'GST 17%', 1700) RETURNING id",
        [post.tenantId],
      )
    )[0]!.id;
    await q(post, 'UPDATE erp.items SET tax_code_id = $1 WHERE id = $2', [gst, post.items['BRPD001']]);
    const doc = sale(c, [
      { item: 'BRPD001', qty: 1000, price: 450000 },
      { item: 'OIL001', qty: 1000, price: 120000 },
    ]);
    await push(c, [doc]);
    expect(
      await q(
        post,
        `SELECT t.code, l.tax_amount::int AS tax FROM erp.sales_lines l JOIN erp.tax_codes t ON t.id = l.tax_code_id
         WHERE l.document_id = $1 ORDER BY l.line_no`,
        [doc.id],
      ),
    ).toEqual([
      { code: 'GST17', tax: 0 },
      { code: 'ZERO', tax: 0 },
    ]);
  });

  it('posts a sale on account to the customer’s ledger and balance, due after their terms (ACC-03)', async () => {
    const party = (
      await q<{ id: string }>(
        post,
        "INSERT INTO erp.parties (tenant_id, code, name) VALUES ($1, 'KHAN', 'Khan Motors') RETURNING id",
        [post.tenantId],
      )
    )[0]!.id;
    await q(
      post,
      `INSERT INTO erp.customer_accounts (tenant_id, party_id, price_tier_id, credit_allowed, offline_daily_cap,
         payment_terms_days) VALUES ($1, $2, $3, true, 0, 30)`,
      [post.tenantId, party, post.retail],
    );
    // The counter sells on account from W1-09; this bill is changed by hand the way it will look then.
    const doc = {
      ...sale(c, [{ item: 'BRPD001', qty: 1000, price: 450000 }]),
      customerId: party,
      cashDue: money(0),
      handoverStatus: 'not_applicable' as const,
    };
    doc.payments = [
      { method: 'on_account', amount: money(450000), cashReceived: null, changeDue: null, reference: null },
    ];
    const r = await push(c, [doc]);
    expect(r.results[0]!.status).toBe('accepted');
    expect((await journalOf(post, doc.id)).slice(0, 2)).toEqual([
      { number: expect.any(String) as string, code: '1200', debit: 450000, credit: 0, party: 'KHAN' },
      { number: expect.any(String) as string, code: '4100', debit: 0, credit: 450000, party: null },
    ]);
    const due = new Date(`${doc.businessDate}T00:00:00Z`);
    due.setUTCDate(due.getUTCDate() + 30);
    expect(
      await q(
        post,
        `SELECT role, amount::int, entry_date::text, due_date::text FROM erp.party_ledger_entries
         WHERE source_type = 'sale' AND source_id = $1`,
        [doc.id],
      ),
    ).toEqual([
      {
        role: 'customer',
        amount: 450000,
        entry_date: doc.businessDate,
        due_date: due.toISOString().slice(0, 10),
      },
    ]);
    expect(
      await q(post, 'SELECT role, balance::int FROM erp.party_balances WHERE party_id = $1', [party]),
    ).toEqual([{ role: 'customer', balance: 450000 }]);
  });

  it('posts bills from two counters arriving together one after the other, in a recorded order', async () => {
    const c2 = await enroll(post);
    const [a, b] = [
      sale(c, [{ item: 'BRPD001', qty: 1000, price: 450000 }]),
      sale(c2, [{ item: 'BRPD001', qty: 1000, price: 450000 }]),
    ];
    const before = await q<{ on_hand: number }>(
      post,
      'SELECT (on_hand * 1000)::int AS on_hand FROM erp.item_costs WHERE item_id = $1',
      [post.items['BRPD001']],
    );
    await Promise.all([push(c, [a]), push(c2, [b])]);
    const seqs = await q<{ seq: number }>(
      post,
      'SELECT seq::int FROM erp.postings WHERE source_id = ANY ($1) ORDER BY seq',
      [[a.id, b.id]],
    );
    expect(seqs).toHaveLength(2);
    expect(seqs[1]!.seq - seqs[0]!.seq).toBe(1);
    expect(
      await q(post, 'SELECT (on_hand * 1000)::int AS on_hand FROM erp.item_costs WHERE item_id = $1', [
        post.items['BRPD001'],
      ]),
    ).toEqual([{ on_hand: before[0]!.on_hand - 2000 }]);
  });

  it('answers already_posted when asked to post a posted bill', async () => {
    const doc = sale(c, [{ item: 'OIL001', qty: 1000, price: 120000 }]);
    await push(c, [doc]);
    const outcome = await withTenant(pool, { tenantId: post.tenantId }, (_db, cl) =>
      postDocument(cl, { tenantId: post.tenantId, type: 'sale', id: doc.id, now: new Date() }),
    );
    expect(outcome).toEqual({ status: 'already_posted' });
  });

  it('keeps the line cost on the movement only: sales_lines has no unit_cost (rule 3)', async () => {
    expect(
      await q(
        post,
        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'erp' AND table_name = 'sales_lines' AND column_name = 'unit_cost'",
      ),
    ).toEqual([]);
  });

  it('credits Sales before the bill discount and debits the discount, with nothing on Suspense (posting rules §4.1)', async () => {
    // The counter stores each line after its share of the bill discount (line_total = amount − bill_share).
    const fahad = (await q<{ id: string }>(post, "SELECT id FROM erp.users WHERE username = 'fahad'"))[0]!.id;
    const doc = sale(
      c,
      [
        { item: 'BRPD001', qty: 2000, price: 450000 },
        { item: 'OIL001', qty: 1000, price: 120000 },
      ],
      undefined,
      { amount: 20000, approvedBy: fahad },
    );
    expect(doc.lines.map((l) => l.lineTotal + l.billShare)).toEqual([900000, 120000]);
    const r = await push(c, [doc]);
    expect(r.results[0]!.status).toBe('accepted');

    const lines = (await journalOf(post, doc.id)).map(({ code, debit, credit }) => ({ code, debit, credit }));
    expect(lines).toEqual([
      { code: '1120', debit: 1000000, credit: 0 },
      { code: '4100', debit: 0, credit: 1020000 },
      { code: '4120', debit: 20000, credit: 0 },
      { code: '5100', debit: 700000, credit: 0 },
      { code: '1300', debit: 0, credit: 700000 },
    ]);
    // Net sales = what the customer paid.
    const net = lines.filter((l) => l.code.startsWith('41')).reduce((n, l) => n + l.credit - l.debit, 0);
    expect(net).toBe(1000000);
  });

  it('keeps another tenant’s ledgers out (rule 5)', async () => {
    const mine = await q<{ n: number }>(post, 'SELECT count(*)::int AS n FROM erp.postings');
    expect(mine[0]!.n).toBeGreaterThan(0);
    const ids = (await q<{ source_id: string }>(post, 'SELECT source_id FROM erp.postings')).map(
      (r) => r.source_id,
    );
    expect(await q(rebuild, 'SELECT 1 FROM erp.postings WHERE source_id = ANY ($1)', [ids])).toEqual([]);
    expect(await q(rebuild, 'SELECT 1 FROM erp.journal_entries WHERE source_id = ANY ($1)', [ids])).toEqual(
      [],
    );
  });
});

describe('credit in push (W1-09, POS-07, D-011)', () => {
  // Each case has its own customer, so balances don't mix: a Rs 10,000 limit and a Rs 5,000 offline cap.
  let c1: Counter;
  let c2: Counter;
  let manager = '';
  let n = 0;

  beforeAll(async () => {
    c1 = await enroll(post);
    c2 = await enroll(post);
    manager = await withTenant(pool, { tenantId: post.tenantId }, async (_db, c) => {
      const user = (
        await c.query<{ id: string }>(
          `INSERT INTO erp.users (tenant_id, username, full_name, email, password_hash)
           VALUES ($1, 'tariq', 'Tariq', 'tariq@example.test', 'x') RETURNING id`,
          [post.tenantId],
        )
      ).rows[0]!.id;
      await c.query(
        `INSERT INTO erp.user_roles (tenant_id, user_id, role_id, branch_id)
         SELECT $1, $2, id, NULL FROM erp.roles WHERE template_key = 'manager'`,
        [post.tenantId, user],
      );
      return user;
    });
  });

  const customer = async (limit: number | null = 1000000, cap = 500000) => {
    n += 1;
    return withTenant(pool, { tenantId: post.tenantId }, async (_db, c) => {
      const party = (
        await c.query<{ id: string }>(
          'INSERT INTO erp.parties (tenant_id, code, name) VALUES ($1, $2, $3) RETURNING id',
          [post.tenantId, `CR${n}`, `Credit customer ${n}`],
        )
      ).rows[0]!.id;
      await c.query(
        `INSERT INTO erp.customer_accounts (tenant_id, party_id, price_tier_id, credit_allowed, credit_limit,
           offline_daily_cap) VALUES ($1, $2, $3, true, $4, $5)`,
        [post.tenantId, party, post.retail, limit, cap],
      );
      return party;
    });
  };

  /** A Rs 4,500 bill on account, as the counter built it from what it saw (`seen`), with an approval if given. */
  const onAccount = (
    counter: Counter,
    party: string | null,
    seen: {
      limit?: number;
      balance?: number;
      offline?: boolean;
      offlineToday?: number;
      approvedBy?: string;
    } = {},
  ) => {
    counter.seq += 1;
    return buildSaleDocument({
      bill: {
        version: 1,
        sellerId: post.seller,
        tierId: post.retail,
        lines: [
          {
            id: 'l1',
            itemId: post.items['OIL001']!,
            qty: 1000 as Qty,
            allowsFraction: false,
            list: money(450000),
            floor: null,
            unitPrice: money(450000),
            approval: null,
          },
        ],
        billDiscount: money(0),
        billApproval: null,
      },
      tender: {
        payments: [{ method: 'on_account', amount: money(450000), reference: null }],
        cashReceived: null,
      },
      methods: METHODS,
      sellerMaxDiscountBp: 0,
      customer: { id: party, walkinPhone: null },
      credit: {
        account: {
          creditAllowed: true,
          creditLimit: money(seen.limit ?? 1000000),
          offlineDailyCap: money(500000),
        },
        balance: money(seen.balance ?? 0),
        balanceAsOf: new Date().toISOString(),
        unsynced: money(0),
        offline: seen.offline ?? false,
        offlineToday: money(seen.offlineToday ?? 0),
      },
      creditApproval: seen.approvedBy
        ? {
            requestedBy: post.seller,
            approvedBy: seen.approvedBy,
            reason: 'pay_soon',
            note: null,
            at: new Date().toISOString(),
          }
        : null,
      context: {
        id: uuidv7(),
        seq: counter.seq,
        deviceId: counter.deviceId,
        deviceCode: counter.code,
        branchId: counter.shop.branchId,
        createdAtMs: Date.now() - 1000,
        timeZone: 'Asia/Karachi',
        cutoffHour: 4,
        increment: money(100),
        clientVersion: '0.7.0',
      },
    });
  };

  const balanceOf = async (party: string) =>
    (
      await q<{ balance: number }>(
        post,
        "SELECT balance::int AS balance FROM erp.party_balances WHERE party_id = $1 AND role = 'customer'",
        [party],
      )
    )[0]?.balance ?? 0;

  it('accepts a sale within the limit without an exception, and the balance moves (W1-08 posting)', async () => {
    const party = await customer();
    const doc = onAccount(c1, party);
    const r = await push(c1, [doc]);
    expect(r.results[0]).toMatchObject({ status: 'accepted', exceptions: [] });
    expect(await balanceOf(party)).toBe(450000);
  });

  it('flags a sale the server finds over the limit, with its figures and the counter’s, and still accepts it', async () => {
    const party = await customer(800000);
    await push(c1, [onAccount(c1, party)]);
    // The counter hadn't pulled the first bill's balance: it saw room, the server sees Rs 9,000 against Rs 8,000.
    const doc = onAccount(c1, party, { balance: 0 });
    const r = await push(c1, [doc]);
    expect(r.results[0]).toMatchObject({
      status: 'accepted',
      exceptions: ['credit_limit_exceeded'],
    });
    expect(await exceptionsOf(post, doc.id)).toEqual([
      {
        kind: 'credit_limit_exceeded',
        status: 'open',
        details: {
          cause: 'no_approval',
          amount: 450000,
          balance: 450000,
          limit: 800000,
          overBy: 100000,
          counter: doc.credit,
        },
      },
    ]);
  });

  it('doesn’t flag a sale over the limit that a manager approved', async () => {
    const party = await customer(500000);
    await push(c1, [onAccount(c1, party)]);
    const doc = onAccount(c1, party, { limit: 500000, balance: 450000, approvedBy: manager });
    expect(doc.overrides.map((o) => o.kind)).toEqual(['credit_limit']);
    const r = await push(c1, [doc]);
    expect(r.results[0]).toMatchObject({ status: 'accepted', exceptions: [] });
    expect(await balanceOf(party)).toBe(900000);
  });

  it('flags the second of two counters’ bills that together pass the limit', async () => {
    const party = await customer(800000);
    const [a, b] = [onAccount(c1, party), onAccount(c2, party)];
    expect((await push(c1, [a])).results[0]!.exceptions).toEqual([]);
    expect((await push(c2, [b])).results[0]!.exceptions).toEqual(['credit_limit_exceeded']);
  });

  it('flags an offline bill that takes the counter past the day’s cap', async () => {
    const party = await customer(null, 500000);
    const first = onAccount(c1, party, { offline: true });
    const second = onAccount(c1, party, { offline: true, offlineToday: 0 });
    expect((await push(c1, [first])).results[0]!.exceptions).toEqual([]);
    expect((await push(c1, [second])).results[0]!.exceptions).toEqual(['offline_cap_exceeded']);
    expect((await exceptionsOf(post, second.id))[0]!.details).toMatchObject({
      cause: 'no_approval',
      offlineToday: 450000,
      cap: 500000,
      overBy: 400000,
    });
    // Another counter's offline sales are its own day's cap.
    const other = onAccount(c2, party, { offline: true });
    expect((await push(c2, [other])).results[0]!.exceptions).toEqual([]);
  });

  it('refuses a bill for a customer that isn’t the tenant’s (unknown_reference)', async () => {
    const doc = onAccount(c1, '019a0000-0000-7000-8000-00000000ffff');
    expect((await push(c1, [doc])).results[0]).toMatchObject({
      status: 'rejected',
      error: 'unknown_reference',
    });
  });
});
describe('a bill that can’t be posted yet (SYN-03): accepted, flagged, posted by the catch-up', () => {
  let c: Counter;
  let held: SaleDocument[];

  beforeAll(async () => {
    c = await enroll(post);
    held = [
      sale(c, [{ item: 'OIL001', qty: 1000, price: 120000 }], [['raast', 120000]]),
      sale(c, [{ item: 'BRPD001', qty: 1000, price: 450000 }], [['raast', 450000]]),
    ];
  });

  it('accepts a Raast bill while Raast has no account, with posting_failed and nothing half-posted', async () => {
    const r = await push(c, held);
    // The answer to the counter is unchanged: posting is the server's business (and old counters know no new kinds).
    expect(r.results.map((x) => [x.status, x.exceptions])).toEqual([
      ['accepted', []],
      ['accepted', []],
    ]);
    for (const d of held) {
      expect(await exceptionsOf(post, d.id)).toEqual([
        { kind: 'posting_failed', status: 'open', details: { code: 'method_unmapped' } },
      ]);
      expect(await journalOf(post, d.id)).toEqual([]);
      expect(await q(post, 'SELECT 1 FROM erp.stock_movements WHERE source_id = $1', [d.id])).toEqual([]);
      expect(await q(post, 'SELECT 1 FROM erp.postings WHERE source_id = $1', [d.id])).toEqual([]);
    }
  });

  it('keeps trying without piling up exceptions while the cause is there', async () => {
    expect(await postPending(pool, post.tenantId, { now: () => new Date() })).toEqual({
      posted: 0,
      failed: 2,
    });
    expect(await postPending(pool, post.tenantId, { now: () => new Date() })).toEqual({
      posted: 0,
      failed: 2,
    });
    for (const d of held) expect(await exceptionsOf(post, d.id)).toHaveLength(1);
  });

  it('posts them in the order they arrived once Raast is mapped to HBL, and notes it on the exception', async () => {
    await setup('post', 'hbl');
    expect(await postPending(pool, post.tenantId, { now: () => new Date() })).toEqual({
      posted: 2,
      failed: 0,
    });
    const seqs = await q<{ source_id: string }>(
      post,
      'SELECT source_id FROM erp.postings WHERE source_id = ANY ($1) ORDER BY seq',
      [held.map((d) => d.id)],
    );
    expect(seqs.map((s) => s.source_id)).toEqual(held.map((d) => d.id));
    expect((await journalOf(post, held[0]!.id))[0]).toMatchObject({ code: '1160', debit: 120000 });
    const [e] = await exceptionsOf(post, held[0]!.id);
    expect(e).toMatchObject({ kind: 'posting_failed', status: 'open', details: { code: 'method_unmapped' } });
    expect(typeof e!.details['postedAt']).toBe('string');
    expect(await postPending(pool, post.tenantId, { now: () => new Date() })).toEqual({
      posted: 0,
      failed: 0,
    });
  });
});

describe('bills that never post (PR #84 review)', () => {
  let c: Counter;
  const stuck: SaleDocument[] = [];

  /** A sale on account with no customer: accepted, and posting refuses it every time. */
  const onAccountWithoutCustomer = () => {
    const d = sale(c, [{ item: 'OIL001', qty: 1000, price: 120000 }]);
    return {
      ...d,
      cashDue: money(0),
      handoverStatus: 'not_applicable' as const,
      payments: [
        {
          method: 'on_account' as const,
          amount: money(120000),
          cashReceived: null,
          changeDue: null,
          reference: null,
        },
      ],
    };
  };

  beforeAll(async () => {
    c = await enroll(post);
    stuck.push(onAccountWithoutCustomer(), onAccountWithoutCustomer());
    await push(c, stuck);
  });

  it('stays accepted and flagged when the posting can’t even start (the lock times out)', async () => {
    const holder = new pg.Client({ connectionString: db.ownerUrl });
    await holder.connect();
    try {
      await holder.query('BEGIN');
      await holder.query("SELECT set_config('app.tenant_id', $1, true)", [post.tenantId]);
      await holder.query('SELECT 1 FROM erp.posting_state FOR UPDATE');
      const outcome = await withTenant(pool, { tenantId: post.tenantId }, async (_db, cl) => {
        await cl.query("SET LOCAL lock_timeout = '200ms'");
        return postDocument(cl, { tenantId: post.tenantId, type: 'sale', id: stuck[0]!.id, now: new Date() });
      });
      expect(outcome).toMatchObject({ status: 'failed', code: 'internal_error' });
    } finally {
      await holder.query('ROLLBACK');
      await holder.end();
    }
  });

  it('reaches every pending bill in one run, however many never post', async () => {
    const r = await postPending(pool, post.tenantId, { now: () => new Date(), pageSize: 1 });
    expect(r.failed).toBeGreaterThanOrEqual(2);
    expect(r.posted).toBe(0);
  });
});

describe('the rebuild check (ACC-02, rule 4)', () => {
  let c: Counter;
  let d: Counter;
  const raastBills: SaleDocument[] = [];

  beforeAll(async () => {
    c = await enroll(rebuild);
    d = await enroll(rebuild);
    const shapes: { lines: Line[]; pay?: (total: number) => [PaymentMethodCode, number][] }[] = [
      // With a lower price and a discount on it (W2-79): the replay doesn't know how a line reads.
      { lines: [{ item: 'BRPD001', qty: 1000, price: 450000, list: 480000, rate: 460000 }] },
      { lines: [{ item: 'OIL001', qty: 2000, price: 120000 }], pay: (t) => [['raast', t]] },
      {
        lines: [
          { item: 'NEW001', qty: 1000, price: 60000 },
          { item: 'BRPD001', qty: 1000, price: 450000 },
        ],
        pay: (t) => [
          ['cash', 10000],
          ['jazzcash', t - 10000],
        ],
      },
    ];
    for (let i = 0; i < 30; i += 1) {
      const counter = i % 2 === 0 ? c : d;
      const s = shapes[i % shapes.length]!;
      const total = s.lines.reduce((t, l) => t + (l.qty / 1000) * l.price, 0);
      const doc = sale(counter, s.lines, s.pay?.(total));
      if (s.pay && s.pay(total)[0]![0] === 'raast') raastBills.push(doc);
      const r = await push(counter, [doc]);
      expect(r.results[0]!.status).toBe('accepted');
    }
  });

  it('finds no difference between the live ledgers and a replay of the documents', async () => {
    expect(await q(rebuild, 'SELECT count(*)::int AS n FROM erp.postings')).toEqual([{ n: 30 }]);
    expect(await checkRebuild(pool, rebuild.tenantId)).toEqual({ differences: [] });
  });

  it('still finds none after Raast moves to Soneri: old bills stay on HBL, new ones go to Soneri', async () => {
    // In the back office now (W2-23): the tenant setup no longer moves a method that has its banks.
    await linkBanks(rebuild, 'raast', ['soneri']);
    const doc = sale(c, [{ item: 'OIL001', qty: 1000, price: 120000 }], [['raast', 120000]]);
    await push(c, [doc]);
    expect((await journalOf(rebuild, doc.id))[0]).toMatchObject({ code: '1150', debit: 120000 });
    expect((await journalOf(rebuild, raastBills[0]!.id))[0]).toMatchObject({ code: '1160' });
    expect(await checkRebuild(pool, rebuild.tenantId)).toEqual({ differences: [] });
  });

  it('reports a ledger row changed behind the engine’s back', async () => {
    await asOwner(
      rebuild,
      `UPDATE erp.stock_movements SET unit_cost = unit_cost + 1
       WHERE id = (SELECT id FROM erp.stock_movements ORDER BY posted_at, id LIMIT 1)`,
    );
    const { differences } = await checkRebuild(pool, rebuild.tenantId);
    expect(differences.length).toBeGreaterThan(0);
    expect(differences.join('\n')).toMatch(/stock_movements/);
  });

  it('rewrites the ledgers from the replay when applied, and records it in the audit log', async () => {
    expect(await applyRebuild(db.ownerUrl, rebuild.tenantId, { userId: null, now: new Date() })).toEqual({
      postings: 31,
    });
    expect(await checkRebuild(pool, rebuild.tenantId)).toEqual({ differences: [] });
    expect(
      await q(rebuild, "SELECT count(*)::int AS n FROM erp.audit_log WHERE action = 'posting.rebuild'"),
    ).toEqual([{ n: 1 }]);
  });

  it('refuses to rewrite a locked period', async () => {
    await asOwner(rebuild, 'UPDATE erp.tenants SET lock_date = current_date + 1');
    await expect(
      applyRebuild(db.ownerUrl, rebuild.tenantId, { userId: null, now: new Date() }),
    ).rejects.toBeInstanceOf(RebuildRefused);
  });
});

describe('a lower price and a discount apart (W2-79, D-188)', () => {
  let c: Counter;
  // Pads of Rs 4,500 sold at Rs 4,300: typed as the price, Rs 100 off a typed Rs 4,400, and Rs 200 off the list price.
  const pads = (rate?: number): Line => ({
    item: 'BRPD001',
    qty: 1000,
    price: 430000,
    list: 450000,
    ...(rate === undefined ? {} : { rate }),
  });

  beforeAll(async () => {
    c = await enroll(post);
  });

  it('keeps what the line says beside what was paid, and the three post the same entries', async () => {
    const docs = [pads(430000), pads(440000), pads()].map((l) => sale(c, [l]));
    const r = await push(c, docs);
    expect(r.results.map((x) => x.status)).toEqual(['accepted', 'accepted', 'accepted']);
    for (const d of docs)
      expect((await exceptionsOf(post, d.id)).filter((e) => e.kind !== 'negative_stock')).toEqual([]);

    const stored = await q(
      post,
      `SELECT l.rate::int, l.list_price::int, l.unit_price::int, l.line_discount::int, l.line_total::int
       FROM erp.sales_lines l JOIN erp.sales_documents d ON d.id = l.document_id
       WHERE d.id = ANY ($1) ORDER BY d.seq`,
      [docs.map((d) => d.id)],
    );
    const paid = { list_price: 450000, unit_price: 430000, line_discount: 20000, line_total: 430000 };
    expect(stored).toEqual([
      { rate: 430000, ...paid },
      { rate: 440000, ...paid },
      { rate: null, ...paid },
    ]);

    const entries = await Promise.all(
      docs.map(async (d) =>
        (await journalOf(post, d.id)).map(({ code, debit, credit }) => [code, debit, credit]),
      ),
    );
    expect(entries[2]).toContainEqual(['4100', 0, 430000]);
    expect(entries[0]).toEqual(entries[2]);
    expect(entries[1]).toEqual(entries[2]);
  });

  it('is one bill when it comes twice', async () => {
    const d = sale(c, [pads(440000)]);
    expect((await push(c, [d])).results[0]!.status).toBe('accepted');
    expect((await push(c, [d])).results[0]!.status).toBe('duplicate');
  });

  it('takes a bill whose line says less than was charged, and reports it (rule 7)', async () => {
    const d = sale(c, [pads(420000)]);
    const r = await push(c, [d]);
    expect(r.results[0]!.status).toBe('accepted');
    expect((await exceptionsOf(post, d.id)).filter((e) => e.kind !== 'negative_stock')).toEqual([
      {
        kind: 'document_inconsistent',
        status: 'open',
        details: expect.objectContaining({ lineNo: 1, code: 'line_amounts' }) as Record<string, unknown>,
      },
    ]);
    expect(await q(post, 'SELECT rate::int FROM erp.sales_lines WHERE document_id = $1', [d.id])).toEqual([
      { rate: 420000 },
    ]);
  });
});

describe('a bank on each payment (W2-23, D-131)', () => {
  let shop: Shop;
  let c: Counter;
  const bankOf = async (documentId: string) =>
    (
      await q<{ method: string; bank: string | null }>(
        shop,
        `SELECT m.code AS method, b.code AS bank FROM erp.sales_payments p
         JOIN erp.payment_methods m ON m.id = p.method_id LEFT JOIN erp.bank_accounts b ON b.id = p.bank_account_id
         WHERE p.document_id = $1 ORDER BY p.line_no`,
        [documentId],
      )
    ).map((r) => [r.method, r.bank]);
  // The new kinds only: this shop has no costs, so its sales are also flagged no_cost.
  const bankExceptions = async (documentId: string) =>
    (await exceptionsOf(shop, documentId)).filter((e) => e.kind.startsWith('bank_'));
  const pushOne = async (doc: SaleDocument) => {
    const r = (await push(c, [doc])).results[0]!;
    expect(r.status).toBe('accepted');
    // Recorded for the back office only: a counter that predates them can't read the new kinds (rule 7).
    expect(r.exceptions.filter((k) => k.startsWith('bank_'))).toEqual([]);
    return doc;
  };
  const oil = [{ item: 'OIL001', qty: 1000, price: 120000 }];

  beforeAll(async () => {
    shop = await makeShop('banks', 'hbl');
    c = await enroll(shop);
    // Bank transfer takes HBL first, then Meezan 1 and Meezan 3; Raast stays on HBL alone.
    await linkBanks(shop, 'bank_transfer', ['hbl', 'meezan_1', 'meezan_3']);
  });

  it('a transfer into Meezan 3 is stored with its bank and posts there', async () => {
    const doc = await pushOne(sale(c, oil, [['bank_transfer', 120000, shop.banks['meezan_3']!]]));
    expect(await bankOf(doc.id)).toEqual([['bank_transfer', 'meezan_3']]);
    expect((await journalOf(shop, doc.id))[0]).toMatchObject({ code: '1163', debit: 120000 });
    expect(await bankExceptions(doc.id)).toEqual([]);
  });

  it('cash and a transfer into Meezan 1 on one bill: cash names no bank', async () => {
    const doc = await pushOne(
      sale(c, oil, [
        ['cash', 20000],
        ['bank_transfer', 100000, shop.banks['meezan_1']!],
      ]),
    );
    expect(await bankOf(doc.id)).toEqual([
      ['cash', null],
      ['bank_transfer', 'meezan_1'],
    ]);
    const lines = await journalOf(shop, doc.id);
    expect(lines.slice(0, 2)).toMatchObject([
      { code: '1120', debit: 20000 },
      { code: '1161', debit: 100000 },
    ]);
  });

  it('none named on a method with several banks (an old counter): the first bank, flagged bank_missing', async () => {
    const doc = await pushOne(sale(c, oil, [['bank_transfer', 120000]]));
    expect(await bankOf(doc.id)).toEqual([['bank_transfer', 'hbl']]);
    expect((await journalOf(shop, doc.id))[0]).toMatchObject({ code: '1160', debit: 120000 });
    expect(await bankExceptions(doc.id)).toEqual([
      {
        kind: 'bank_missing',
        status: 'open',
        details: { line: 1, method: 'bank_transfer', bankAccountId: shop.banks['hbl'], bank: 'Bank: HBL' },
      },
    ]);
  });

  it('a bank the method doesn’t take: still stored and posted there, flagged bank_not_linked', async () => {
    const doc = await pushOne(sale(c, oil, [['raast', 120000, shop.banks['soneri']!]]));
    expect(await bankOf(doc.id)).toEqual([['raast', 'soneri']]);
    expect((await journalOf(shop, doc.id))[0]).toMatchObject({ code: '1150', debit: 120000 });
    expect(await bankExceptions(doc.id)).toEqual([
      {
        kind: 'bank_not_linked',
        status: 'open',
        details: { line: 1, method: 'raast', bankAccountId: shop.banks['soneri'], bank: 'Bank: Soneri' },
      },
    ]);
  });

  it('none named on a method with one bank: that bank, nothing flagged', async () => {
    const doc = await pushOne(sale(c, oil, [['jazzcash', 120000]]));
    expect(await bankOf(doc.id)).toEqual([['jazzcash', 'jazzcash']]);
    expect((await journalOf(shop, doc.id))[0]).toMatchObject({ code: '1170', debit: 120000 });
    expect(await bankExceptions(doc.id)).toEqual([]);
  });

  it('a bank that isn’t the shop’s is refused like an unknown method (unknown_reference)', async () => {
    const doc = sale(c, oil, [['bank_transfer', 120000, uuidv7()]]);
    const r = (await push(c, [doc])).results[0]!;
    expect([r.status, r.error]).toEqual(['rejected', 'unknown_reference']);
  });

  it('moving the method to other banks later changes no stored payment: the rebuild check finds no difference', async () => {
    const before = await q(shop, 'SELECT bank_account_id FROM erp.sales_payments ORDER BY id');
    await linkBanks(shop, 'bank_transfer', ['soneri']);
    await linkBanks(shop, 'jazzcash', ['soneri']);
    expect(await q(shop, 'SELECT bank_account_id FROM erp.sales_payments ORDER BY id')).toEqual(before);
    expect(await checkRebuild(pool, shop.tenantId)).toEqual({ differences: [] });
  });

  it('the migration gives a payment stored before it the bank it was posted to, not today’s; cash keeps none', async () => {
    // As before W2-23: the JazzCash and cash payments name no bank. JazzCash was posted to its wallet (1170) and has
    // since moved to Soneri (the test above).
    await asOwner(
      shop,
      `UPDATE erp.sales_payments SET bank_account_id = NULL
       WHERE method_id IN (SELECT id FROM erp.payment_methods WHERE code IN ('jazzcash', 'cash'))`,
    );
    const backfill = /-- BEGIN payment-banks\n([\s\S]*?)-- END payment-banks/.exec(
      readFileSync(
        new URL('../../../packages/db/migrations/0027_payment_method_banks.sql', import.meta.url),
        'utf8',
      ).replaceAll('\r\n', '\n'),
    )![1]!;
    await owner.query('BEGIN');
    await owner.query(backfill);
    await owner.query('COMMIT');
    const rows = await q<{ method: string; bank: string | null }>(
      shop,
      `SELECT DISTINCT m.code AS method, b.code AS bank FROM erp.sales_payments p
       JOIN erp.payment_methods m ON m.id = p.method_id LEFT JOIN erp.bank_accounts b ON b.id = p.bank_account_id
       WHERE m.code IN ('jazzcash', 'cash') ORDER BY 1, 2`,
    );
    expect(rows).toEqual([
      { method: 'cash', bank: null },
      { method: 'jazzcash', bank: 'jazzcash' },
    ]);
    expect(await checkRebuild(pool, shop.tenantId)).toEqual({ differences: [] });
  });
});
