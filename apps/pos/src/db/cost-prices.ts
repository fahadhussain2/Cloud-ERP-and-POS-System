import { money, type Money } from '@erp/domain';

import type { SqlDb } from './sql';

// The cost price on the counter (W2-48, D-157): each item's last purchase price and when it was bought, as pulled
// (`item_cost_prices`, sync spec §3). The Stock position (`Alt+I`) reads it for the results it shows; every role sees
// it behind C (owner answer 6). Information only: no price, floor or approval reads it.

export interface CostPrice {
  cost: Money;
  /** When it was bought (ISO); null for a last purchase with no date, such as an opening's. */
  boughtAt: string | null;
}

/** The cost prices of these items; an item never bought has none. */
export function costPricesFor(db: SqlDb, itemIds: readonly string[]): Record<string, CostPrice> {
  const unique = [...new Set(itemIds)];
  if (unique.length === 0) return {};
  const rows = db.selectObjects(
    `SELECT item_id, cost_price, bought_at FROM item_cost_prices
     WHERE deleted_at IS NULL AND item_id IN (${unique.map(() => '?').join(', ')})`,
    unique,
  );
  return Object.fromEntries(
    rows.map((r) => [
      String(r['item_id']),
      {
        cost: money(r['cost_price'] as number),
        boughtAt: typeof r['bought_at'] === 'string' ? r['bought_at'] : null,
      },
    ]),
  );
}
