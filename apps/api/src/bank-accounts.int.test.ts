import { TenantSpec, type BankAccountRow, type PaymentMethodRow } from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTenant, createTestDatabase, type TestDatabase } from '@erp/db/testing';
import { ROLE_TEMPLATES, type RoleTemplateKey } from '@erp/domain';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';

// Bank accounts in the back office (W2-23 plan part A, D-131): whoever may edit the chart (owner answer 3) adds a bank,
// and its ledger account under Cash and bank is made in the same transaction; renames it; deactivates it only when
// nothing is left in it and no payment method takes money into it. Under RLS and permissions.

const SHOP = 'bank-shop';
const OTHER = 'bank-other';
const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const PASSWORD = 'correct horse battery';

let db: TestDatabase;
let pool: pg.Pool;
let tenant: string;
const bank: Record<string, string> = {};
const cookies: Record<string, string> = {};
// 11:00 in Karachi on Sunday 8 November 2026.
const app = () => buildApp({ pool, now: () => new Date('2026-11-08T06:00:00.000Z') });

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

const send = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, who: string, payload?: unknown) =>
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

const sql = <T extends pg.QueryResultRow>(text: string, params: unknown[] = []) =>
  withTenant(pool, { tenantId: tenant }, async (_db, c) => (await c.query<T>(text, params)).rows);

const list = async (who = 'alia') => {
  const r = await send('GET', '/api/accounting/bank-accounts', who);
  expect(r.statusCode, r.body).toBe(200);
  return r.json<BankAccountRow[]>();
};

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  ({ tenantId: tenant } = await setupTenant(db.ownerUrl, TenantSpec.parse({ ...deluxSpec, code: SHOP }), {
    ownerPasswordHash: 'x',
    mustChangePassword: false,
  }));
  const other = await createTenant(db.ownerUrl, 'Other Shop', OTHER);
  for (const r of await sql<{ id: string; code: string }>('SELECT id, code FROM erp.bank_accounts'))
    bank[r.code] = r.id;
  await addUser('owner', 'owner');
  await addUser('alia', 'accountant');
  await addUser('maria', 'manager');
  await addUser('otto', 'owner', other);
  for (const u of ['owner', 'alia', 'maria']) await login(u);
});

afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('bank accounts in the back office (W2-23)', () => {
  let meezan: string;

  it('lists every bank with its ledger account, balance and the methods that take money into it', async () => {
    const rows = await list();
    const hbl = rows.find((b) => b.code === 'hbl')!;
    expect(hbl).toMatchObject({
      name: 'Bank: HBL',
      kind: 'bank',
      accountCode: '1160',
      balance: 0,
      active: true,
      methods: ['Bank transfer', 'Raast'],
    });
    expect(rows.find((b) => b.code === 'soneri')).toMatchObject({ accountCode: '1150', methods: [] });
    expect((await send('GET', '/api/accounting/bank-accounts', 'maria')).statusCode).toBe(403);
  });

  it('adds a bank: its ledger account under Cash and bank in the same transaction, the next free code', async () => {
    const made = await send('POST', '/api/accounting/bank-accounts', 'alia', {
      name: 'Meezan · One',
      kind: 'bank',
    });
    expect(made.statusCode, made.body).toBe(201);
    meezan = made.json<{ id: string }>().id;
    const [row] = await sql<{ code: string; name: string; kind: string; account: string; parent: string }>(
      `SELECT b.code, b.name, b.kind, a.code AS account, p.code AS parent FROM erp.bank_accounts b
       JOIN erp.accounts a ON a.id = b.gl_account_id JOIN erp.accounts p ON p.id = a.parent_id WHERE b.id = $1`,
      [meezan],
    );
    expect(row).toEqual({
      code: 'meezan_one',
      name: 'Meezan · One',
      kind: 'bank',
      account: '1181',
      parent: '1100',
    });
    const [account] = await sql<{ name: string; type: string; is_postable: boolean }>(
      "SELECT name, type, is_postable FROM erp.accounts WHERE code = '1181'",
    );
    expect(account).toEqual({ name: 'Meezan · One', type: 'asset', is_postable: true });
    // Every screen that lists banks takes it from the lookups: fund transfers, expenses, receipts.
    const lookups = await send('GET', '/api/accounting/lookups', 'alia');
    expect(lookups.json<{ banks: { id: string }[] }>().banks.map((b) => b.id)).toContain(meezan);
    const audit = await sql<{ n: number }>(
      "SELECT count(*)::int AS n FROM erp.audit_log WHERE entity = 'bank_accounts' AND entity_id = $1 AND action = 'create'",
      [meezan],
    );
    expect(audit).toEqual([{ n: 1 }]);
  });

  it('a second bank of the same name is refused; another gets the next code', async () => {
    const again = await send('POST', '/api/accounting/bank-accounts', 'alia', {
      name: '  meezan · one ',
      kind: 'bank',
    });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: 'name_taken' });
    const second = await send('POST', '/api/accounting/bank-accounts', 'owner', {
      name: 'Meezan · Two',
      kind: 'bank',
    });
    expect(second.statusCode, second.body).toBe(201);
    expect((await list()).find((b) => b.name === 'Meezan · Two')).toMatchObject({
      code: 'meezan_two',
      accountCode: '1182',
      balance: 0,
      methods: [],
    });
  });

  it('refuses a bad request and anyone without the chart permission', async () => {
    expect(
      (await send('POST', '/api/accounting/bank-accounts', 'alia', { name: '', kind: 'bank' })).statusCode,
    ).toBe(400);
    expect(
      (await send('POST', '/api/accounting/bank-accounts', 'alia', { name: 'X', kind: 'safe' })).statusCode,
    ).toBe(400);
    expect(
      (await send('POST', '/api/accounting/bank-accounts', 'maria', { name: 'X', kind: 'bank' })).statusCode,
    ).toBe(403);
    expect(
      (await send('PATCH', `/api/accounting/bank-accounts/${meezan}`, 'maria', { name: 'Y' })).statusCode,
    ).toBe(403);
  });

  it('renames a bank and its ledger account together; the history keeps its lines', async () => {
    const r = await send('PATCH', `/api/accounting/bank-accounts/${meezan}`, 'alia', {
      name: 'Meezan · One (shop)',
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(
      await sql(
        'SELECT b.name AS bank, a.name AS account FROM erp.bank_accounts b JOIN erp.accounts a ON a.id = b.gl_account_id WHERE b.id = $1',
        [meezan],
      ),
    ).toEqual([{ bank: 'Meezan · One (shop)', account: 'Meezan · One (shop)' }]);
    const taken = await send('PATCH', `/api/accounting/bank-accounts/${meezan}`, 'alia', {
      name: 'Meezan · Two',
    });
    expect(taken.statusCode).toBe(409);
    expect(
      (await send('PATCH', `/api/accounting/bank-accounts/${bank['hbl']}x`, 'alia', {})).statusCode,
    ).toBe(400);
  });

  it('deactivate is refused while a method takes money into it, or while it holds money, saying which', async () => {
    const linked = await send('PATCH', `/api/accounting/bank-accounts/${bank['hbl']}`, 'alia', {
      active: false,
    });
    expect(linked.statusCode).toBe(409);
    expect(linked.json()).toEqual({ error: 'bank_in_use', methods: ['Bank transfer', 'Raast'] });

    const moved = await send('POST', '/api/accounting/transfers', 'alia', {
      from: 'safe',
      to: meezan,
      amount: 100000,
      movedOn: '2026-11-08',
      reference: null,
      note: null,
      // The safe is empty in the books here (D-160: asked once).
      allowSafeBelowZero: true,
    });
    expect(moved.statusCode, moved.body).toBe(201);
    const full = await send('PATCH', `/api/accounting/bank-accounts/${meezan}`, 'alia', { active: false });
    expect(full.statusCode).toBe(409);
    expect(full.json()).toEqual({ error: 'bank_has_balance', balance: 100000 });
    expect((await list()).find((b) => b.id === meezan)?.balance).toBe(100000);
  });

  it('an empty, unused bank is deactivated with its ledger account, leaves the lists, and comes back', async () => {
    const two = (await list()).find((b) => b.name === 'Meezan · Two')!;
    const off = await send('PATCH', `/api/accounting/bank-accounts/${two.id}`, 'alia', { active: false });
    expect(off.statusCode, off.body).toBe(200);
    expect(
      await sql(
        'SELECT b.is_active AS bank, a.is_active AS account FROM erp.bank_accounts b JOIN erp.accounts a ON a.id = b.gl_account_id WHERE b.id = $1',
        [two.id],
      ),
    ).toEqual([{ bank: false, account: false }]);
    expect((await list()).find((b) => b.id === two.id)?.active).toBe(false);
    const lookups = await send('GET', '/api/accounting/lookups', 'alia');
    expect(lookups.json<{ banks: { id: string }[] }>().banks.map((b) => b.id)).not.toContain(two.id);
    const on = await send('PATCH', `/api/accounting/bank-accounts/${two.id}`, 'alia', { active: true });
    expect(on.statusCode, on.body).toBe(200);
    expect((await list()).find((b) => b.id === two.id)?.active).toBe(true);
  });

  it('another shop sees none of them (RLS)', async () => {
    await login('otto', OTHER);
    const theirs = await send('GET', '/api/accounting/bank-accounts', 'otto');
    expect(theirs.statusCode).toBe(200);
    expect(theirs.json<BankAccountRow[]>().map((b) => b.id)).not.toContain(meezan);
    expect(
      (await send('PATCH', `/api/accounting/bank-accounts/${meezan}`, 'otto', { name: 'Mine' })).statusCode,
    ).toBe(404);
  });
});
// The Payment methods page (W2-23 part B, D-131): each non-cash method takes money into one or more banks, in the
// order the cashier sees them; the first is also the method's own bank, for documents that name none (owner answer 6).
describe('payment methods and their banks (W2-23)', () => {
  const methods = async (who = 'alia') => {
    const r = await send('GET', '/api/accounting/payment-methods', who);
    expect(r.statusCode, r.body).toBe(200);
    return r.json<PaymentMethodRow[]>();
  };
  const byCode = async (code: string) => (await methods()).find((m) => m.code === code)!;
  const put = async (code: string, banks: string[], who = 'alia') =>
    send('PUT', `/api/accounting/payment-methods/${(await byCode(code)).id}/banks`, who, { banks });

  it('lists every method with its banks in order; cash and on account take none', async () => {
    const rows = await methods();
    expect(rows.map((m) => [m.code, m.takesBanks, m.banks.map((b) => b.code)])).toEqual([
      ['cash', false, []],
      ['bank_transfer', true, ['hbl']],
      ['raast', true, ['hbl']],
      ['jazzcash', true, ['jazzcash']],
      ['easypaisa', true, ['easypaisa']],
      ['card', true, ['card']],
      ['on_account', false, []],
    ]);
    expect(rows[1]).toMatchObject({ name: 'Bank transfer', active: true });
    expect(rows[1]!.banks[0]).toEqual({
      id: bank['hbl'],
      code: 'hbl',
      name: 'Bank: HBL',
      kind: 'bank',
    });
    expect((await send('GET', '/api/accounting/payment-methods', 'maria')).statusCode).toBe(403);
  });

  it('sets a method’s banks and their order: the first becomes its own bank, audited', async () => {
    const r = await put('bank_transfer', [
      bank['meezan_1']!,
      bank['meezan_3']!,
      bank['meezan_2']!,
      bank['soneri']!,
    ]);
    expect(r.statusCode, r.body).toBe(200);
    const m = await byCode('bank_transfer');
    expect(m.banks.map((b) => b.code)).toEqual(['meezan_1', 'meezan_3', 'meezan_2', 'soneri']);
    expect(
      await sql<{ first: string }>(
        `SELECT b.code AS first FROM erp.payment_methods m JOIN erp.bank_accounts b ON b.id = m.bank_account_id
         WHERE m.code = 'bank_transfer'`,
      ),
    ).toEqual([{ first: 'meezan_1' }]);
    // HBL stays as an inactive link: which banks the method took is kept.
    expect(
      await sql(
        `SELECT b.code, l.is_active AS active FROM erp.payment_method_banks l
         JOIN erp.bank_accounts b ON b.id = l.bank_account_id
         JOIN erp.payment_methods m ON m.id = l.payment_method_id WHERE m.code = 'bank_transfer' AND b.code = 'hbl'`,
      ),
    ).toEqual([{ code: 'hbl', active: false }]);
    const audit = await sql<{ n: number }>(
      "SELECT count(*)::int AS n FROM erp.audit_log WHERE entity = 'payment_method_banks' AND action = 'create'",
    );
    expect(audit[0]!.n).toBeGreaterThanOrEqual(4);
    // The bank list says which methods take money into each bank.
    expect((await list()).find((b) => b.code === 'meezan_3')?.methods).toEqual(['Bank transfer']);
  });

  it('putting a bank back keeps one row for it, in its new place', async () => {
    const all = [bank['meezan_1']!, bank['meezan_2']!, bank['meezan_3']!, bank['soneri']!];
    expect((await put('raast', [bank['soneri']!, bank['hbl']!])).statusCode).toBe(200);
    expect((await put('raast', all)).statusCode).toBe(200);
    expect((await put('raast', all)).statusCode).toBe(200);
    expect((await byCode('raast')).banks.map((b) => b.code)).toEqual([
      'meezan_1',
      'meezan_2',
      'meezan_3',
      'soneri',
    ]);
    expect(
      await sql(
        `SELECT count(*)::int AS n FROM erp.payment_method_banks l
         JOIN erp.payment_methods m ON m.id = l.payment_method_id
         WHERE m.code = 'raast' AND l.bank_account_id = $1`,
        [bank['soneri']],
      ),
    ).toEqual([{ n: 1 }]);
  });

  it('refuses no bank, a bank twice, a stopped or unknown bank, cash, and anyone without the chart permission', async () => {
    const none = await put('jazzcash', []);
    expect([none.statusCode, none.json()]).toEqual([409, { error: 'bank_required' }]);
    expect((await put('jazzcash', [bank['jazzcash']!, bank['jazzcash']!])).statusCode).toBe(400);
    expect((await put('jazzcash', ['019a8000-0000-7000-8000-000000000000'])).statusCode).toBe(400);
    const cash = await put('cash', [bank['soneri']!]);
    expect([cash.statusCode, cash.json()]).toEqual([409, { error: 'no_banks' }]);
    expect((await put('jazzcash', [bank['jazzcash']!], 'maria')).statusCode).toBe(403);
    const two = (await list()).find((b) => b.name === 'Meezan · Two')!;
    await send('PATCH', `/api/accounting/bank-accounts/${two.id}`, 'alia', {
      active: false,
    });
    const stopped = await put('jazzcash', [two.id]);
    expect([stopped.statusCode, stopped.json()]).toEqual([409, { error: 'bank_inactive' }]);
    await send('PATCH', `/api/accounting/bank-accounts/${two.id}`, 'alia', {
      active: true,
    });
  });

  it('a bank no method takes any more can be stopped (HBL, owner answer 1)', async () => {
    expect((await list()).find((b) => b.code === 'hbl')?.methods).toEqual([]);
    const off = await send('PATCH', `/api/accounting/bank-accounts/${bank['hbl']}`, 'alia', {
      active: false,
    });
    expect(off.statusCode, off.body).toBe(200);
    // A bank in use, even as a later choice, is still refused.
    const soneri = await send('PATCH', `/api/accounting/bank-accounts/${bank['soneri']}`, 'alia', {
      active: false,
    });
    expect(soneri.json()).toEqual({
      error: 'bank_in_use',
      methods: ['Bank transfer', 'Raast'],
    });
  });

  it('another shop sees none of it (RLS)', async () => {
    const theirs = await send('GET', '/api/accounting/payment-methods', 'otto');
    expect(theirs.statusCode).toBe(200);
    expect(theirs.json<PaymentMethodRow[]>().flatMap((m) => m.banks.map((b) => b.id))).not.toContain(
      bank['meezan_1'],
    );
    const mine = await byCode('jazzcash');
    const r = await send('PUT', `/api/accounting/payment-methods/${mine.id}/banks`, 'otto', {
      banks: [bank['jazzcash']],
    });
    expect(r.statusCode).toBe(404);
  });
});

// Shown or hidden at the counters (W2-69, D-177): the method's own active flag, which the counters already obey.
describe('payment methods shown or hidden (W2-69)', () => {
  const byCode = async (code: string) =>
    (await send('GET', '/api/accounting/payment-methods', 'alia'))
      .json<PaymentMethodRow[]>()
      .find((m) => m.code === code)!;
  const set = async (code: string, body: unknown, who = 'alia') =>
    send('PUT', `/api/accounting/payment-methods/${(await byCode(code)).id}`, who, body);

  it('hides a method and shows it again, keeping its banks, audited', async () => {
    const before = await byCode('raast');
    expect(before.active).toBe(true);
    const off = await set('raast', { active: false });
    expect(off.statusCode, off.body).toBe(200);
    expect(await byCode('raast')).toEqual({ ...before, active: false });
    const audit = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM erp.audit_log
       WHERE entity = 'payment_methods' AND action = 'update' AND entity_id = $1`,
      [before.id],
    );
    expect(audit[0]!.n).toBeGreaterThanOrEqual(1);
    // Its banks can still be changed while it is hidden.
    const banks = await send('PUT', `/api/accounting/payment-methods/${before.id}/banks`, 'alia', {
      banks: before.banks.map((b) => b.id),
    });
    expect(banks.statusCode, banks.body).toBe(200);
    expect((await set('raast', { active: true })).statusCode).toBe(200);
    expect(await byCode('raast')).toEqual(before);
  });

  it('refuses to hide Cash and On account', async () => {
    for (const code of ['cash', 'on_account']) {
      const r = await set(code, { active: false });
      expect([r.statusCode, r.json()]).toEqual([409, { error: 'always_on' }]);
      expect((await byCode(code)).active).toBe(true);
    }
  });

  it('refuses to show a method that has no bank: its payments couldn’t be posted', async () => {
    expect((await set('card', { active: false })).statusCode).toBe(200);
    await sql("UPDATE erp.payment_methods SET bank_account_id = NULL WHERE code = 'card'");
    try {
      const r = await set('card', { active: true });
      expect([r.statusCode, r.json()]).toEqual([409, { error: 'method_needs_bank' }]);
      expect((await byCode('card')).active).toBe(false);
    } finally {
      await sql("UPDATE erp.payment_methods SET bank_account_id = $1 WHERE code = 'card'", [bank['card']]);
    }
    expect((await set('card', { active: true })).statusCode).toBe(200);
  });

  it('refuses another body, an unknown method, no chart permission, and another shop', async () => {
    expect((await set('raast', { active: 'no' })).statusCode).toBe(400);
    expect((await set('raast', { active: false, name: 'X' })).statusCode).toBe(400);
    const none = '019a8000-0000-7000-8000-000000000000';
    for (const id of [none, 'nothing'])
      expect(
        (await send('PUT', `/api/accounting/payment-methods/${id}`, 'alia', { active: false })).statusCode,
      ).toBe(404);
    expect((await set('raast', { active: false }, 'maria')).statusCode).toBe(403);
    expect((await set('raast', { active: false }, 'otto')).statusCode).toBe(404);
    expect((await byCode('raast')).active).toBe(true);
  });
});
