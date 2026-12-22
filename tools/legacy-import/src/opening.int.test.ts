import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { TenantSpec } from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import { applyRebuild, checkRebuild, postDocument, wipePilot } from '@erp/posting';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import dcacSpec from '../../../infra/db/tenants/dcac.json';
import deluxSpec from '../../../infra/db/tenants/delux.json';
import mappingFile from '../golden/transform/mapping.json';
import { importOpening, type OpeningOptions, type OpeningResult } from './opening-load';
import { writeOpeningReports } from './opening-reports';
import { parseMapping } from './transform/mapping';

// The opening balances from a staged dump (W1-14, MIG-02, MIG-04): a draft, replaced on a re-run, posted once, never
// changed after, reconciled from the ledgers, rebuildable, and the cost floor for the counters. On synthetic staged
// rows: no real data in git or CI.

let app: TestDatabase;
let admin: pg.Client;
let pool: pg.Pool;
let stagingDb: string;
let stagingUrl: string;
let tenantId: string;
let outDir: string;
let items: Record<string, string>;

const mapping = parseMapping({
  ...mappingFile,
  opening: {
    docTypes: {
      '3': { name: 'Purchase', sign: 1 },
      '4': { name: 'Purchase return', sign: -1 },
      '5': { name: 'Sale', sign: -1 },
      '6': { name: 'Sale return', sign: 1 },
      '8': { name: 'Stock in', sign: 1 },
      '9': { name: 'Stock out', sign: -1 },
    },
    customerAccount: '10-03-0001',
    supplierAccount: '20-02-0001',
    itemOpeningQuantity: true,
  },
});

/** Creates a staged table: every column text, plus the stage step's `_file` and `_line`. */
async function table(
  c: pg.Client,
  schema: string,
  name: string,
  columns: string[],
  rows: (string | null)[][],
) {
  await c.query(
    `CREATE TABLE "${schema}".${name} (${[...columns, '_file', '_line'].map((col) => `${col} text`).join(', ')})`,
  );
  for (const [i, r] of rows.entries())
    await c.query(
      `INSERT INTO "${schema}".${name} VALUES (${[...r, 'f.sql', String(i + 1)].map((_, j) => `$${j + 1}`).join(', ')})`,
      [...r, 'f.sql', String(i + 1)],
    );
}

/**
 * A synthetic dump: four items, one sold out and sold recently, one negative, one with no stock and no legacy cost;
 * two customers, a supplier.
 */
async function stage(label: string, extraSale = false) {
  const schema = `legacy_${label}`;
  const c = new pg.Client({ connectionString: stagingUrl });
  await c.connect();
  try {
    await c.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await c.query(`CREATE SCHEMA "${schema}"`);
    await table(
      c,
      schema,
      'inv_item',
      ['itemid', 'openingquantity', 'costprice', 'openingrate', 'saleprice'],
      [
        ['ABEA001', '10.00', '900.00', '0.00', '1250.00'],
        ['ABEA002', '0.00', '0.00', '0.00', '0.00'],
        ['BBCD001', '1.00', '500.00', '0.00', '450.00'],
        ['ABEA003', '0.00', '0.00', '0.00', '0.00'],
      ],
    );
    const header = [
      'companyid',
      'periodid',
      'transactionid',
      'documenttypeid',
      'documentdate',
      'bpsubaccountcode',
    ];
    const detail = ['companyid', 'periodid', 'transactionid', 'itemid', 'quantity', 'rate'];
    await table(c, schema, 'inv_purchaseheader', header, [
      ['1', '1', '1', '3', '2026-11-02 10:00:00.000', '0210'],
      ['1', '1', '2', '4', '2026-11-03 10:00:00.000', '0210'],
    ]);
    await table(c, schema, 'inv_purchasedetail', detail, [
      ['1', '1', '1', 'ABEA001', '5.00', '1000.00'],
      ['1', '1', '1', 'ABEA002', '2.00', '300.00'],
      ['1', '1', '2', 'ABEA001', '1.00', '1000.00'],
    ]);
    await table(c, schema, 'inv_saleheader', header, [
      ['1', '1', '1', '5', '2026-11-20 12:00:00.000', '0002'],
      ['1', '1', '2', '5', '2026-11-25 12:00:00.000', '0150'],
      ...(extraSale ? [['1', '1', '3', '5', '2026-11-26 12:00:00.000', '0002']] : []),
    ]);
    await table(c, schema, 'inv_saledetail', detail, [
      ['1', '1', '1', 'ABEA002', '2.00', '450.00'],
      ['1', '1', '2', 'BBCD001', '4.00', '450.00'],
      ['1', '1', '2', 'ABEA001', '1.00', '1250.00'],
      ...(extraSale ? [['1', '1', '3', 'ABEA001', '1.00', '1250.00']] : []),
    ]);
    await table(c, schema, 'inv_physicalstockheader', header.slice(0, 5), []);
    await table(c, schema, 'inv_physicalstockdetail', detail, []);
    await table(
      c,
      schema,
      'inv_stockrecordtab',
      [
        'itemid',
        'documenttypeid',
        'documentdate',
        'transactionid',
        'quantity',
        'stockquantity',
        'valuationrate',
      ],
      [
        // Every stock document has its stock record: the opening counts these (D-102).
        ['ABEA001', '3', '2026-11-02 10:00:00.000', '1', '5.00', '15.00', '933.3333'],
        ['ABEA002', '3', '2026-11-02 10:00:00.000', '1', '2.00', '2.00', '300.00'],
        ['ABEA001', '4', '2026-11-03 10:00:00.000', '2', '1.00', '14.00', '933.3333'],
        ['ABEA002', '5', '2026-11-20 12:00:00.000', '1', '2.00', '0.00', '300.00'],
        ['ABEA001', '5', '2026-11-25 12:00:00.000', '2', '1.00', '13.00', '933.3333'],
        ['BBCD001', '5', '2026-11-25 12:00:00.000', '2', '4.00', '-3.00', null],
        ...(extraSale ? [['ABEA001', '5', '2026-11-26 12:00:00.000', '3', '1.00', '12.00', '933.3333']] : []),
      ],
    );
    await table(
      c,
      schema,
      'gl_transactionheader',
      ['companyid', 'periodid', 'transactionid', 'documentdate'],
      [
        ['1', '1', '1', '2026-07-01 00:00:00.000'],
        ['1', '1', '2', '2026-11-25 12:00:00.000'],
      ],
    );
    await table(
      c,
      schema,
      'gl_transactiondetail',
      ['companyid', 'periodid', 'transactionid', 'accountcode', 'subaccountcode', 'amountdr', 'amountcr'],
      [
        ['1', '1', '1', '10-03-0001', '0150', '5000.00', '0.00'],
        ['1', '1', '1', '20-02-0001', '0210', '0.00', '12000.00'],
        ['1', '1', '1', '50-01-0001', null, '7000.00', '0.00'],
        ['1', '1', '2', '10-03-0001', '0151', '0.00', '200.00'],
        ['1', '1', '2', '10-03-0001', '0002', '300.00', '0.00'],
      ],
    );
    await table(
      c,
      schema,
      'gen_doctype',
      ['documenttypeid', 'documenttype'],
      [
        ['3', 'Purchase'],
        ['5', 'Sale'],
      ],
    );
  } finally {
    await c.end();
  }
}

const options = (over: Partial<OpeningOptions> = {}): OpeningOptions => ({
  stagingUrl,
  label: 'fixture',
  appUrl: app.appUrl,
  tenantCode: 'delux',
  mapping,
  asOf: '2026-11-30',
  businessDate: '2026-11-30',
  write: true,
  post: false,
  inputs: {},
  legacyTotals: null,
  legacyClosing: null,
  now: new Date('2026-11-30T20:00:00Z'),
  ...over,
});

const q = async <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
  (await admin.query<T>(sql, params)).rows;

beforeAll(async () => {
  app = await createTestDatabase();
  admin = new pg.Client({ connectionString: app.adminUrl });
  await admin.connect();
  pool = new pg.Pool({ connectionString: app.appUrl, max: 2 });
  const report = await setupTenant(app.ownerUrl, TenantSpec.parse(deluxSpec), {
    ownerPasswordHash: 'x',
    mustChangePassword: true,
  });
  tenantId = report.tenantId;
  items = await withTenant(pool, { tenantId }, async (_db, c) => {
    const ids = await seedCatalog(c, tenantId, [
      { code: 'ABEA001', name: 'OIL FILTER', category: 'ABEA', prices: { RETAIL: 125000 } },
      { code: 'ABEA002', name: 'BRAKE PAD', category: 'ABEA', prices: { RETAIL: 45000 } },
      { code: 'BBCD001', name: 'FILTER', category: 'BBCD', prices: { RETAIL: 45000 }, floor: 47000 },
      { code: 'ABEA003', name: 'FAN BELT', category: 'ABEA' },
    ]);
    await c.query(
      `UPDATE erp.categories SET pricing_rule = '{"floor_min_margin_bp": 500}' WHERE code = 'ABEA'`,
    );
    for (const [code, name] of [
      ['0150', 'KHAN MECHANIC'],
      ['0151', 'ALI AUTOS'],
      ['0210', 'ADDI TRADERS'],
    ])
      await c.query('INSERT INTO erp.parties (tenant_id, code, name) VALUES ($1, $2, $3)', [
        tenantId,
        code,
        name,
      ]);
    return ids;
  });
  const base = process.env['DATABASE_URL']!;
  stagingDb = `legacy_test_${randomBytes(6).toString('hex')}`;
  const c = new pg.Client({ connectionString: base });
  await c.connect();
  await c.query(`CREATE DATABASE ${stagingDb}`);
  await c.end();
  const u = new URL(base);
  u.pathname = `/${stagingDb}`;
  stagingUrl = u.toString();
  outDir = await mkdtemp(join(tmpdir(), 'legacy-opening-'));
  await stage('fixture');
});

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await app?.drop();
  const c = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS ${stagingDb} WITH (FORCE)`);
  await c.end();
  if (outDir) await rm(outDir, { recursive: true, force: true });
});

describe('an opening from a staged dump', () => {
  let draft: OpeningResult;
  let posted: OpeningResult;

  it('stops on a document type without a sign, before writing anything', async () => {
    const m = parseMapping({
      ...mappingFile,
      opening: {
        docTypes: { '3': { name: 'Purchase', sign: 1 } },
        customerAccount: '10-03-0001',
        supplierAccount: '20-02-0001',
        itemOpeningQuantity: true,
      },
    });
    await expect(importOpening(options({ mapping: m }))).rejects.toThrow(/document types without a sign/);
    expect(await q('SELECT 1 FROM erp.opening_balances')).toEqual([]);
  });

  it('computes without writing on a dry run', async () => {
    const r = await importOpening(options({ write: false }));
    expect(r.status).toBe('computed');
    expect(await q('SELECT 1 FROM erp.opening_balances')).toEqual([]);
  });

  it('compares each item with the legacy Closing Stock report and lists the dates in the dump', async () => {
    const r = await importOpening(
      options({ write: false, legacyClosing: [{ itemId: 'ABEA001', qty: '999.00', rate: '1000.00' }] }),
    );
    expect(r.closingCompare?.counts.legacyItems).toBe(1);
    expect(r.closingCompare?.rows.find((x) => x.itemId === 'ABEA001')?.legacy).toBe(999_000);
    expect(r.checks).toContainEqual(
      expect.objectContaining({ check: 'Stock per item = legacy Closing Stock report', status: 'differs' }),
    );
    // ABEA001's cost is the valuation rate 933.33; the report's 1000 is its last purchase rate.
    expect(r.costCompare?.rows).toEqual([
      expect.objectContaining({ itemId: 'ABEA001', ours: 93333, report: 100000, kind: 'last_purchase' }),
    ]);
    const sales = r.periods.find((p) => p.source === 'inv_saleheader');
    expect(sales?.rows).toBeGreaterThan(0);
    expect(sales?.from).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(await q('SELECT 1 FROM erp.opening_balances')).toEqual([]);
  });

  // W2-23 (D-131): a bank customer's balance is not a receivable; it is carried in the bank's statement figure, and
  // the customers and the bank customers together still equal the legacy Customer Outstanding. The checks need a
  // draft; the next test replaces it.
  it('leaves a bank customer out of the customers and lists it on its own line', async () => {
    const r = await importOpening(
      options({
        mapping: { ...mapping, bankPartners: new Set(['0150']) },
        legacyTotals: { customerOutstanding: '4800.00' },
      }),
    );
    expect(r.totals).toMatchObject({
      customers: 1,
      customerTotal: -20000,
      bankCustomers: 1,
      bankCustomerTotal: 500000,
    });
    expect(r.detail.bankParties).toEqual([{ role: 'customer', code: '0150', amount: 500000 }]);
    expect(r.checks).toContainEqual(
      expect.objectContaining({ check: 'Customers = legacy Customer Outstanding', status: 'pass' }),
    );
    const lines = await q<{ kind: string; amount: string }>(
      "SELECT kind, amount::text FROM erp.opening_balance_lines WHERE kind = 'customer'",
    );
    expect(lines).toEqual([{ kind: 'customer', amount: '-20000' }]);
  });

  it('writes a draft: stock in Shop at the legacy cost, the customers and the supplier', async () => {
    draft = await importOpening(options());
    expect(draft.status).toBe('draft');
    // ABEA001: 10 + 5 − 1 (purchase return) − 1 (sale) = 13 at 933.33; ABEA002: 0 + 2 − 2 = 0 (left out, but sold
    // recently); BBCD001: 1 − 4 = −3 at the cost price 500.
    expect(draft.totals).toEqual({
      items: 4,
      stockLines: 2,
      stockQty: 10000,
      stockValue: 13 * 93333 - 3 * 50000,
      noCost: 0,
      customers: 2,
      customerTotal: 500000 - 20000,
      suppliers: 1,
      supplierTotal: 1200000,
      bankCustomers: 0,
      bankCustomerTotal: 0,
      costLines: 1,
      zeroStockNoCost: 1,
      lastCosts: 3,
      noLastCost: 1,
    });
    // W2-56 (D-167): BBCD001, not bought in the dump, gets the legacy cost price as its last cost: above Retail, so
    // listed; ABEA003 has none.
    expect(draft.detail.lastCostSources).toEqual({ last_purchase: 2, cost_price: 1 });
    expect(draft.detail.noLastCost).toEqual(['ABEA003']);
    expect(draft.detail.costPriceAboveRetail).toEqual([{ code: 'BBCD001', cost: 50000, retail: 45000 }]);
    // W2-38 (D-148): ABEA002, sold out, keeps its legacy cost (the valuation rate 300); ABEA003 has none, listed.
    expect(draft.detail.costSources).toEqual({ valuation_rate: 1 });
    expect(draft.detail.zeroStockNoCost).toEqual(['ABEA003']);
    expect(draft.detail.negative).toEqual([{ code: 'BBCD001', qty: -3000 }]);
    expect(draft.detail.zeroWithSales).toEqual([{ code: 'ABEA002', sold: 1 }]);
    expect(draft.detail.qtyMismatch).toEqual([]);
    expect(draft.detail.excluded).toEqual([{ role: 'customer', code: '0002', amount: 30000 }]);
    expect(draft.detail.costAboveRetail).toEqual([{ code: 'BBCD001', cost: 50000, retail: 45000 }]);
    const lines = await q<{
      kind: string;
      qty: string | null;
      unit_cost: string | null;
      amount: string | null;
    }>(
      'SELECT kind, qty::text, unit_cost::text, amount::text FROM erp.opening_balance_lines ORDER BY line_no',
    );
    expect(lines).toEqual([
      { kind: 'stock', qty: '13.000', unit_cost: '93333', amount: null },
      { kind: 'stock', qty: '-3.000', unit_cost: '50000', amount: null },
      { kind: 'cost', qty: null, unit_cost: '30000', amount: null },
      { kind: 'customer', qty: null, unit_cost: null, amount: '500000' },
      { kind: 'customer', qty: null, unit_cost: null, amount: '-20000' },
      { kind: 'supplier', qty: null, unit_cost: null, amount: '1200000' },
    ]);
    expect(await q('SELECT 1 FROM erp.postings')).toEqual([]);
  });

  it('replaces the draft on a re-run with changed figures', async () => {
    await stage('fixture', true);
    const again = await importOpening(options());
    expect(again.status).toBe('draft');
    expect(again.totals.stockQty).toBe(9000);
    expect(await q('SELECT count(*)::int AS n FROM erp.opening_balances')).toEqual([{ n: 1 }]);
    await stage('fixture');
    await importOpening(options());
  });

  it('posts once: the ledgers, the last purchase, the floors and the reconciliation from the ledgers', async () => {
    posted = await importOpening(
      options({
        post: true,
        inputs: { accounts: { '1110': '5000', '1160': '250000.50' } },
        legacyTotals: {
          closingStockQty: '10',
          customerOutstanding: '4800.00',
          supplierOutstanding: '12001.00',
        },
      }),
    );
    expect(posted.status).toBe('posted');
    const status = await q<{ status: string }>('SELECT status FROM erp.opening_balances');
    expect(status).toEqual([{ status: 'posted' }]);
    const costs = await q<{ code: string; avg_cost: string; on_hand: string; last_cost: string | null }>(
      `SELECT i.code, k.avg_cost::text, k.on_hand::text, k.last_cost::text FROM erp.item_costs k
       JOIN erp.items i ON i.id = k.item_id ORDER BY i.code`,
    );
    expect(costs).toEqual([
      { code: 'ABEA001', avg_cost: '93333', on_hand: '13.000', last_cost: '100000' },
      { code: 'ABEA002', avg_cost: '30000', on_hand: '0.000', last_cost: '30000' },
      { code: 'BBCD001', avg_cost: '50000', on_hand: '-3.000', last_cost: '50000' },
    ]);
    // W2-56 (D-167): the legacy cost price has no supplier and no date; the counter's copy is the same.
    expect(
      await q(
        `SELECT k.last_supplier_id, k.last_receipt_at, p.cost_price::text, p.bought_at FROM erp.item_costs k
         JOIN erp.item_cost_prices p ON p.item_id = k.item_id AND p.deleted_at IS NULL WHERE k.item_id = $1`,
        [items['BBCD001']],
      ),
    ).toEqual([{ last_supplier_id: null, last_receipt_at: null, cost_price: '50000', bought_at: null }]);
    // ABEA has a 5% margin: 93,333 × 1.05 = 97,999.65 → 98,000. BBCD has no margin: no cost floor (its explicit
    // floor stays on the item).
    // ABEA002's cost line sets a floor too: 30,000 × 1.05 = 31,500.
    const floors = await q<{ item_id: string; floor: string }>(
      'SELECT item_id, floor::text FROM erp.item_floors WHERE deleted_at IS NULL ORDER BY floor',
    );
    expect(floors).toEqual([
      { item_id: items['ABEA002'], floor: '31500' },
      { item_id: items['ABEA001'], floor: '98000' },
    ]);
    const tb = posted.detail.openingTrialBalance;
    const dr = tb.reduce((s, l) => s + l.debit, 0);
    const cr = tb.reduce((s, l) => s + l.credit, 0);
    expect(dr).toBe(cr);
    expect(tb.find((l) => l.account === '1110')).toEqual({ account: '1110', debit: 500000, credit: 0 });
    expect(tb.find((l) => l.account === '1160')).toEqual({ account: '1160', debit: 25000050, credit: 0 });
    const byCheck = Object.fromEntries(posted.checks.map((c) => [c.check, c.status]));
    expect(byCheck).toMatchObject({
      'Stock quantity (ledger) = legacy computation': 'pass',
      'Stock value (ledger) = legacy computation (Rs 1 per item)': 'pass',
      'Customers (ledger) = legacy GL': 'pass',
      'Suppliers (ledger) = legacy GL': 'pass',
      'Opening entry balances (Dr = Cr)': 'pass',
      'Stock quantity = legacy Closing Stock report': 'pass',
      'Stock value = legacy Closing Stock report (Rs 1 per item)': 'waiting',
      'Customers = legacy Customer Outstanding': 'pass',
      'Suppliers = legacy Supplier Outstanding': 'differs',
      'Items with no stock given their legacy cost (D-148)': 'pass',
      'Items given a last cost have one (D-167)': 'pass',
    });
    const audit = await q<{ action: string }>(
      "SELECT action FROM erp.audit_log WHERE action = 'opening.posted'",
    );
    expect(audit).toHaveLength(1);
  });

  it('is rebuildable: the rebuild check finds no difference', async () => {
    expect((await checkRebuild(pool, tenantId)).differences).toEqual([]);
  });

  it('changes nothing on a re-run after posting, and lists what differs', async () => {
    await stage('fixture', true);
    const again = await importOpening(options({ post: true }));
    expect(again.status).toBe('unchanged');
    expect(again.differences).toBeGreaterThan(0);
    expect(await q('SELECT count(*)::int AS n FROM erp.postings')).toEqual([{ n: 1 }]);
    await stage('fixture');
  });

  it('refuses to change or delete a posted opening as the app role, and never posts it twice', async () => {
    await expect(
      withTenant(pool, { tenantId }, (_db, c) => c.query("UPDATE erp.opening_balances SET label = 'other'")),
    ).rejects.toThrow(/is posted/);
    await expect(
      withTenant(pool, { tenantId }, (_db, c) => c.query('DELETE FROM erp.opening_balance_lines')),
    ).rejects.toThrow(/is posted/);
    const id = (await q<{ id: string }>('SELECT id FROM erp.opening_balances'))[0]!.id;
    const outcome = await withTenant(pool, { tenantId }, (_db, c) =>
      postDocument(c, { tenantId, type: 'opening', id, now: new Date() }),
    );
    expect(outcome).toEqual({ status: 'already_posted' });
  });

  it('writes the reconciliation page and the reports', async () => {
    const page = await writeOpeningReports(posted, outDir);
    const text = await readFile(page, 'utf8');
    expect(text).toContain('Opening balances: fixture (posted)');
    expect(text).toContain('differs');
    const files = await readdir(join(outDir, 'reports', 'opening'), { recursive: true });
    expect(files).toEqual(
      expect.arrayContaining([
        'doc-types.csv',
        'negative-stock.csv',
        'zero-stock-recent-sales.csv',
        'quantity-mismatch.csv',
        'periods.csv',
        'closing-compare.csv',
        'cost-compare.csv',
        'zero-stock-no-cost.csv',
        'no-last-cost.csv',
        'cost-price-above-retail.csv',
        'summary.json',
        join('parties', 'top-customers.csv'),
        join('parties', 'bank-customers.csv'),
      ]),
    );
    const summary = await readFile(join(outDir, 'reports', 'opening', 'summary.json'), 'utf8');
    expect(summary).not.toMatch(/KHAN|ALI AUTOS|ADDI/);
  });
});

// W2-38 (D-148): a shop whose opening was posted before cost lines existed (dcac, 9 Dec) gets its zero-stock items'
// costs from a second, cost-only opening, `<label>-costs`: no journal entry, no stock, no balances. W2-56 (D-167): it
// also gives a last cost to every item without one, in stock or not.
describe('a cost-only opening after a posted one', () => {
  let dcac: string;
  let dcacItems: Record<string, string>;
  const costsOnly = (over: Partial<OpeningOptions> = {}) =>
    importOpening(options({ tenantCode: 'dcac', costsOnly: true, ...over }));
  const inDcac = <T>(fn: (c: pg.PoolClient) => Promise<T>) =>
    withTenant(pool, { tenantId: dcac }, (_db, c) => fn(c));

  beforeAll(async () => {
    dcac = (
      await setupTenant(app.ownerUrl, TenantSpec.parse(dcacSpec), {
        ownerPasswordHash: 'x',
        mustChangePassword: true,
      })
    ).tenantId;
    dcacItems = await inDcac(async (c) => {
      const ids = await seedCatalog(c, dcac, [
        { code: 'ABEA001', name: 'OIL FILTER', category: 'ABEA', prices: { RETAIL: 125000 } },
        { code: 'ABEA002', name: 'BRAKE PAD', category: 'ABEA', prices: { RETAIL: 45000 } },
        { code: 'BBCD001', name: 'FILTER', category: 'BBCD', prices: { RETAIL: 45000 } },
        { code: 'ABEA003', name: 'FAN BELT', category: 'ABEA' },
      ]);
      await c.query(
        `UPDATE erp.categories SET pricing_rule = '{"floor_min_margin_bp": 500}' WHERE code = 'ABEA'`,
      );
      for (const [code, name] of [
        ['0150', 'KHAN MECHANIC'],
        ['0151', 'ALI AUTOS'],
        ['0210', 'ADDI TRADERS'],
      ])
        await c.query('INSERT INTO erp.parties (tenant_id, code, name) VALUES ($1, $2, $3)', [
          dcac,
          code,
          name,
        ]);
      return ids;
    });
  });

  it('is refused until the opening it completes is posted', async () => {
    await expect(costsOnly()).rejects.toThrow(/post the opening fixture first/);
    expect(await q('SELECT 1 FROM erp.opening_balances WHERE tenant_id = $1', [dcac])).toEqual([]);
  });

  it('finds the items without a cost or a last cost, after an opening posted without them', async () => {
    // The opening as it was posted on dcac: written by the importer, its cost lines and the last costs that aren't
    // purchases taken out before posting.
    await importOpening(options({ tenantCode: 'dcac' }));
    await admin.query("DELETE FROM erp.opening_balance_lines WHERE tenant_id = $1 AND kind = 'cost'", [dcac]);
    await admin.query(
      `UPDATE erp.opening_balance_lines SET last_cost = NULL
       WHERE tenant_id = $1 AND kind = 'stock' AND last_receipt_at IS NULL`,
      [dcac],
    );
    const id = (
      await q<{ id: string }>(
        "SELECT id FROM erp.opening_balances WHERE tenant_id = $1 AND label = 'fixture'",
        [dcac],
      )
    )[0]!.id;
    expect(
      await inDcac((c) => postDocument(c, { tenantId: dcac, type: 'opening', id, now: new Date() })),
    ).toMatchObject({
      status: 'posted',
    });
    await admin.query("UPDATE erp.opening_balances SET status = 'posted', posted_at = now() WHERE id = $1", [
      id,
    ]);
    expect(
      await q('SELECT 1 FROM erp.item_costs WHERE item_id = $1 AND avg_cost IS NOT NULL', [
        dcacItems['ABEA002'],
      ]),
    ).toEqual([]);

    const dry = await costsOnly({ write: false });
    expect(dry.status).toBe('computed');
    expect(dry.label).toBe('fixture-costs');
    expect(dry.totals).toMatchObject({
      costLines: 1,
      zeroStockNoCost: 1,
      stockLines: 0,
      customers: 0,
      suppliers: 0,
      lastCosts: 2,
      noLastCost: 1,
    });
    expect(dry.detail.lastCostSources).toEqual({ last_purchase: 1, cost_price: 1 });
    expect(dry.detail.zeroStockNoCost).toEqual(['ABEA003']);
    expect(await q("SELECT 1 FROM erp.opening_balances WHERE label = 'fixture-costs'")).toEqual([]);
  });

  /** What the cost-only opening must leave as it was. */
  const books = () =>
    q(
      `SELECT i.code, k.avg_cost::text, k.on_hand::text, f.floor::text,
         (SELECT count(*)::int FROM erp.journal_lines WHERE tenant_id = $1) AS journal_lines,
         (SELECT count(*)::int FROM erp.stock_movements WHERE tenant_id = $1) AS movements,
         (SELECT count(*)::int FROM erp.party_ledger_entries WHERE tenant_id = $1) AS party_entries
       FROM erp.items i JOIN erp.item_costs k ON k.item_id = i.id
       LEFT JOIN erp.item_floors f ON f.item_id = i.id AND f.deleted_at IS NULL
       WHERE i.tenant_id = $1 AND i.code <> 'ABEA002' ORDER BY i.code`,
      [dcac],
    );
  const lastCosts = () =>
    q<{ code: string; last_cost: string | null; supplier: string | null; at: string | null }>(
      `SELECT i.code, k.last_cost::text, s.code AS supplier, k.last_receipt_at::text AS at,
         p.cost_price::text AS counter, p.bought_at::text AS counter_at
       FROM erp.item_costs k JOIN erp.items i ON i.id = k.item_id
       LEFT JOIN erp.parties s ON s.id = k.last_supplier_id
       LEFT JOIN erp.item_cost_prices p ON p.item_id = k.item_id AND p.deleted_at IS NULL
       WHERE k.tenant_id = $1 ORDER BY i.code`,
      [dcac],
    );

  it('posts the costs: the average, last cost and floor, and no journal entry', async () => {
    const before = await books();
    const bought = (await lastCosts()).find((x) => x.code === 'ABEA001');
    const r = await costsOnly({ post: true });
    expect(r.status).toBe('posted');
    const doc = await q<{ id: string; status: string }>(
      "SELECT id, status FROM erp.opening_balances WHERE tenant_id = $1 AND label = 'fixture-costs'",
      [dcac],
    );
    expect(doc.map((d) => d.status)).toEqual(['posted']);
    const lines = await q<{ kind: string; item_id: string; unit_cost: string }>(
      'SELECT kind, item_id, unit_cost::text FROM erp.opening_balance_lines WHERE opening_id = $1 ORDER BY line_no',
      [doc[0]!.id],
    );
    expect(lines).toEqual([
      { kind: 'cost', item_id: dcacItems['ABEA002'], unit_cost: '30000' },
      { kind: 'cost', item_id: dcacItems['BBCD001'], unit_cost: '50000' },
    ]);
    // W2-56: BBCD001 has stock and an average: it gets only its last cost, with no supplier and no date. ABEA001 was
    // bought: it has no line, and keeps its purchase. No average, floor, stock or entry changes.
    expect(await books()).toEqual(before);
    const last = await lastCosts();
    expect(last.find((x) => x.code === 'ABEA001')).toEqual(bought);
    expect(last.find((x) => x.code === 'BBCD001')).toEqual({
      code: 'BBCD001',
      last_cost: '50000',
      supplier: null,
      at: null,
      counter: '50000',
      counter_at: null,
    });
    expect(
      await q<{ avg_cost: string; on_hand: string; last_cost: string }>(
        'SELECT avg_cost::text, on_hand::text, last_cost::text FROM erp.item_costs WHERE item_id = $1',
        [dcacItems['ABEA002']],
      ),
    ).toEqual([{ avg_cost: '30000', on_hand: '0.000', last_cost: '30000' }]);
    expect(
      await q<{ floor: string }>(
        'SELECT floor::text FROM erp.item_floors WHERE item_id = $1 AND deleted_at IS NULL',
        [dcacItems['ABEA002']],
      ),
    ).toEqual([{ floor: '31500' }]);
    expect(
      await q("SELECT 1 FROM erp.journal_entries WHERE source_type = 'opening' AND source_id = $1", [
        doc[0]!.id,
      ]),
    ).toEqual([]);
    expect(r.checks).toContainEqual(
      expect.objectContaining({
        check: 'Items with no stock given their legacy cost (D-148)',
        status: 'pass',
      }),
    );
    expect((await checkRebuild(pool, dcac)).differences).toEqual([]);
  });

  it('finds nothing left to do when run again', async () => {
    const again = await costsOnly({ post: true });
    expect(again.status).toBe('unchanged');
    expect(again.differences).toBe(0);
    expect(
      await q('SELECT count(*)::int AS n FROM erp.opening_balances WHERE tenant_id = $1', [dcac]),
    ).toEqual([{ n: 2 }]);
  });

  it('a receipt after it replaces the legacy price, and a rebuild gives the same last costs', async () => {
    await inDcac(async (c) => {
      const id = (
        await c.query<{ id: string }>(
          `INSERT INTO erp.goods_receipts (tenant_id, number, branch_id, supplier_party_id, supplier_bill_no,
             supplier_bill_date, business_date, location_id, bill_total, total, due_date, status, posted_at,
             created_at, updated_at)
           SELECT $1, 'GR900001', l.branch_id, p.id, '77', '2026-12-02', '2026-12-02', l.id, 520000, 520000,
             '2026-12-02', 'draft', NULL, now(), now()
           FROM erp.locations l, erp.parties p WHERE l.kind = 'shop' AND p.code = '0210' RETURNING id`,
          [dcac],
        )
      ).rows[0]!.id;
      await c.query(
        `INSERT INTO erp.goods_receipt_lines (tenant_id, receipt_id, line_no, item_id, qty, unit_cost, value)
         VALUES ($1, $2, 1, $3, 10, 52000, 520000)`,
        [dcac, id, dcacItems['BBCD001']],
      );
      await c.query("UPDATE erp.goods_receipts SET status = 'posted', posted_at = now() WHERE id = $1", [id]);
      expect(
        await postDocument(c, { tenantId: dcac, type: 'goods_receipt', id, now: new Date() }),
      ).toMatchObject({ status: 'posted' });
    });
    const live = await lastCosts();
    expect(live.find((x) => x.code === 'BBCD001')).toMatchObject({
      last_cost: '52000',
      supplier: '0210',
      counter: '52000',
    });
    // `posting-check` compares averages, not last costs, so the rebuild is applied and read back.
    await applyRebuild(app.ownerUrl, dcac, { userId: null, now: new Date() });
    expect(await lastCosts()).toEqual(live);
  });

  it('refuses a date without a last cost (the table check)', async () => {
    await expect(
      inDcac(async (c) => {
        const branch = (await c.query<{ id: string }>('SELECT id FROM erp.branches LIMIT 1')).rows[0]!.id;
        const id = (
          await c.query<{ id: string }>(
            `INSERT INTO erp.opening_balances (tenant_id, label, branch_id, as_of, business_date)
             VALUES ($1, 'check', $2, '2026-11-30', '2026-11-30') RETURNING id`,
            [dcac, branch],
          )
        ).rows[0]!.id;
        await c.query(
          `INSERT INTO erp.opening_balance_lines (tenant_id, opening_id, line_no, kind, item_id, unit_cost,
             last_receipt_at) VALUES ($1, $2, 1, 'cost', $3, 30000, now())`,
          [dcac, id, dcacItems['ABEA002']],
        );
      }),
    ).rejects.toThrow(/check constraint/);
  });

  it('refuses a cost line with a quantity or an amount (the table check)', async () => {
    await expect(
      inDcac(async (c) => {
        const branch = (await c.query<{ id: string }>('SELECT id FROM erp.branches LIMIT 1')).rows[0]!.id;
        const id = (
          await c.query<{ id: string }>(
            `INSERT INTO erp.opening_balances (tenant_id, label, branch_id, as_of, business_date)
             VALUES ($1, 'check', $2, '2026-11-30', '2026-11-30') RETURNING id`,
            [dcac, branch],
          )
        ).rows[0]!.id;
        await c.query(
          `INSERT INTO erp.opening_balance_lines (tenant_id, opening_id, line_no, kind, item_id, qty, unit_cost)
           VALUES ($1, $2, 1, 'cost', $3, 1, 30000)`,
          [dcac, id, dcacItems['ABEA002']],
        );
      }),
    ).rejects.toThrow(/check constraint/);
  });

  it('goes with the pilot wipe, like any opening', async () => {
    await wipePilot(app.ownerUrl, dcac, { userId: null, now: new Date() });
    expect(await q('SELECT 1 FROM erp.opening_balances WHERE tenant_id = $1', [dcac])).toEqual([]);
    expect(await q('SELECT 1 FROM erp.item_costs WHERE tenant_id = $1', [dcac])).toEqual([]);
  });
});
