import type { Position, SearchIndex } from '../search/search-index';
import type { Sort } from '../search/sort';
import { costPricesFor } from './cost-prices';
import type { SqlDb } from './sql';
import { stockFor } from './stock';

// The Stock position's table (D-179, POS spec §20): the counter's search at the default tier's price, sorted by a
// column over every item found, then cut to the rows it shows. Stock and cost live in SQLite, not in the index: they
// are read for every item found only when the table is sorted by them.

/** SQLite takes at most 32,766 values in one statement; "f" alone can find most of a catalog. */
const AT_ONCE = 5_000;

export function stockPosition(db: SqlDb, index: SearchIndex, text: string, sort: Sort | null): Position {
  const position = index.position(text, sort, (by, ids) => {
    const values = new Map<string, number>();
    for (let i = 0; i < ids.length; i += AT_ONCE) {
      const some = ids.slice(i, i + AT_ONCE);
      if (by === 'cost')
        for (const [id, { cost }] of Object.entries(costPricesFor(db, some))) values.set(id, cost);
      else
        for (const [id, stock] of stockFor(db, some)) {
          const shop = stock.find((s) => s.kind === 'shop');
          if (shop) values.set(id, shop.qty);
        }
    }
    return values;
  });
  const stock = stockFor(
    db,
    position.items.map((r) => r.id),
  );
  return { ...position, items: position.items.map((r) => ({ ...r, stock: stock.get(r.id) ?? [] })) };
}
