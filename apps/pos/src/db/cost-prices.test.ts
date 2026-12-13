// @vitest-environment node
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { costPricesFor } from './cost-prices';
import { migrate } from './migrate';
import { applyPull } from './repo';
import { wrapOo1, type SqlDb } from './sql';

// The cost price on the counter (W2-48, D-157), on real SQLite: each item's last purchase price and when it was bought,
// pulled as `item_cost_prices` (sync spec §3) and kept by item, so the Stock position shows it offline.

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>;
let db: SqlDb;

const ID = (n: string) => `019a0000-0000-7000-8000-0000000000${n}`;
const PAD = ID('b1');
const HOSE = ID('b2');
const NEVER = ID('b3');
const BOUGHT = '2026-11-28T10:15:00.000Z';
const row = (r: Record<string, unknown>) => ({ row_version: '1', deleted_at: null, ...r });

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});

beforeEach(() => {
  db = wrapOo1(new sqlite3.oo1.DB(':memory:'));
  migrate(db);
  applyPull(
    db,
    {
      item_cost_prices: [
        row({ item_id: PAD, cost_price: '385000', bought_at: BOUGHT }),
        row({ item_id: HOSE, cost_price: '12000', bought_at: null }),
      ],
    },
    'c1',
  );
});

describe("the counter's cost prices", () => {
  it('gives each bought item its cost price and date; an item never bought has none', () => {
    expect(costPricesFor(db, [PAD, HOSE, NEVER])).toEqual({
      [PAD]: { cost: 385000, boughtAt: BOUGHT },
      [HOSE]: { cost: 12000, boughtAt: null },
    });
    expect(costPricesFor(db, [])).toEqual({});
  });

  it('a later pull replaces a cost price by item, and a removed one goes', () => {
    applyPull(
      db,
      {
        item_cost_prices: [
          row({
            item_id: PAD,
            cost_price: '390000',
            bought_at: '2026-12-10T08:00:00.000Z',
            row_version: '2',
          }),
          row({
            item_id: HOSE,
            cost_price: '12000',
            bought_at: null,
            deleted_at: '2026-12-10T08:00:00.000Z',
          }),
        ],
      },
      'c2',
    );
    expect(costPricesFor(db, [PAD, HOSE])).toEqual({
      [PAD]: { cost: 390000, boughtAt: '2026-12-10T08:00:00.000Z' },
    });
    expect(db.selectValue('SELECT count(*) FROM item_cost_prices')).toBe(1);
  });
});
