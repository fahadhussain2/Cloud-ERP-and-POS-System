// @vitest-environment node
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { SearchIndex } from '../search/search-index';
import { migrate } from './migrate';
import { applyPull } from './repo';
import { wrapOo1, type SqlDb } from './sql';
import { stockPosition } from './stock-position';

// The Stock position's table (D-179), on real SQLite: sorted by the stock the counter shows (the pulled balance less
// this counter's unsynced bills, W1-27) or by the cost price, over every item found, and then cut to 50.

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>;
let db: SqlDb;
let index: SearchIndex;

const row = (r: Record<string, unknown>) => ({ row_version: '1', deleted_at: null, ...r });
const id = (n: number, kind = 'b') => `019a0000-0000-7000-8000-${kind}${String(n).padStart(11, '0')}`;
const SHOP = id(1, 'c');
const GODOWN = id(2, 'c');

function load(changes: Parameters<typeof applyPull>[1]) {
  applyPull(db, changes, 'c1', true, '2026-11-15T10:00:00.000Z');
  index.apply(changes);
}
/** `count` gaskets, GSKT1 the best match; the later the number, the fewer in the Shop and the cheaper. */
const gaskets = (count: number) => {
  const n = Array.from({ length: count }, (_, i) => i + 1);
  return {
    items: n.map((i) => row({ id: id(i), code: `GSKT${i}`, name: 'GASKET', status: 'active' })),
    locations: [
      row({ id: SHOP, code: 'SHOP', name: 'Shop', kind: 'shop' }),
      row({ id: GODOWN, code: 'GODOWN', name: 'Godown', kind: 'storage' }),
    ],
    stock_balances: n.flatMap((i) => [
      row({ item_id: id(i), location_id: SHOP, qty: `${count - i}.000` }),
      row({ item_id: id(i), location_id: GODOWN, qty: `${i}.000` }),
    ]),
    item_cost_prices: n.map((i) =>
      row({ item_id: id(i), cost_price: String((count - i + 1) * 100), bought_at: null }),
    ),
  };
};
const codes = (p: { items: { code: string }[] }) => p.items.map((r) => r.code);

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});

beforeEach(() => {
  db = wrapOo1(new sqlite3.oo1.DB(':memory:'));
  migrate(db);
  index = new SearchIndex();
});

describe("the Stock position's table", () => {
  it('sorts by what the Shop has, less this counter’s unsynced bill, and shows the same number', () => {
    load(gaskets(3));
    expect(codes(stockPosition(db, index, 'gasket', { by: 'stock', up: false }))).toEqual([
      'GSKT1',
      'GSKT2',
      'GSKT3',
    ]);
    // Two of GSKT1 sold here and not sent yet: 2 in the balance, 0 on the shelf.
    const sale = id(1, 'd');
    const lines = [{ itemId: id(1), qty: 2000 }];
    db.exec(
      `INSERT INTO local_documents (id, family, seq, number, kind, business_date, payload, created_at)
       VALUES (?, 'S', 1, 'C03-S000001', 'sale', '2026-11-15', ?, '2026-11-15T11:00:00.000Z')`,
      [sale, JSON.stringify({ id: sale, lines })],
    );
    db.exec(
      `INSERT INTO outbox (id, family, seq, payload, status, attempts, created_at)
       VALUES (?, 'S', 1, '{}', 'pending', 0, '2026-11-15T11:00:00.000Z')`,
      [sale],
    );
    const sorted = stockPosition(db, index, 'gasket', { by: 'stock', up: false });
    // GSKT1 and GSKT3 have none: the best match decides between them.
    expect(codes(sorted)).toEqual(['GSKT2', 'GSKT1', 'GSKT3']);
    expect(sorted.items.map((r) => r.stock.find((s) => s.kind === 'shop')!.qty)).toEqual([1000, 0, 0]);
  });

  it('sorts by the cost price; an item never bought is last both ways', () => {
    const { item_cost_prices, ...rest } = gaskets(3);
    load({
      ...rest,
      item_cost_prices: item_cost_prices.filter((r) => (r as Record<string, unknown>)['item_id'] !== id(2)),
    });
    expect(codes(stockPosition(db, index, 'gasket', { by: 'cost', up: true }))).toEqual([
      'GSKT3',
      'GSKT1',
      'GSKT2',
    ]);
    expect(codes(stockPosition(db, index, 'gasket', { by: 'cost', up: false }))).toEqual([
      'GSKT1',
      'GSKT3',
      'GSKT2',
    ]);
  });

  it('sorts more items than one statement may name, before the cut to 50', () => {
    load(gaskets(12_000));
    const cheapest = stockPosition(db, index, 'gasket', { by: 'cost', up: true });
    expect([cheapest.items.length, cheapest.total]).toEqual([50, 12_000]);
    expect(codes(cheapest).slice(0, 2)).toEqual(['GSKT12000', 'GSKT11999']);
    expect(codes(stockPosition(db, index, 'gasket', { by: 'stock', up: true })).slice(0, 2)).toEqual([
      'GSKT12000',
      'GSKT11999',
    ]);
  }, 60_000);

  it('F/R finds the front right only, as at the counter, sorted or not', () => {
    const names = ['RADIATOR FAN F/R', 'RADIATOR FAN F/L', 'RADIATOR FAN R/R'];
    load({
      items: names.map((name, i) => row({ id: id(i + 1), code: `RDFN00${i + 1}`, name, status: 'active' })),
    });
    expect(codes(stockPosition(db, index, 'radiator fan f/r', null))).toEqual(['RDFN001']);
    expect(stockPosition(db, index, 'radiator fan f/r', { by: 'item', up: true }).total).toBe(1);
  });

  it('without a sort it is the counter’s search with its stock', () => {
    load(gaskets(3));
    const best = stockPosition(db, index, 'gskt', null);
    expect(codes(best)).toEqual(index.search('gskt').map((r) => r.code));
    expect([best.total, best.items[0]!.stock.length]).toEqual([3, 2]);
    expect(stockPosition(db, index, '', null)).toEqual({ items: [], total: 0 });
  });
});
