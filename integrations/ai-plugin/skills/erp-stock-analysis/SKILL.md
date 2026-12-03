---
name: erp-stock-analysis
description: Analyse a Zorbix ERP shop's stock — levels and value on a date, movement, reorder needs, dead stock, ABC and turnover — and purchases from suppliers. Use with the Zorbix ERP connector.
---

# Stock and purchases

| Question | Tool |
|---|---|
| What do we hold (and what is it worth) on a date, by category, brand, location or supplier? | `get_stock_levels` (`at`, `group`; `negative: true` for stock below zero) |
| What came in and went out in a period? | `get_stock_movement` |
| Every movement of one item | `get_stock_ledger` (item id, up to 92 days) |
| What should we order? | `get_reorder_list` (at or under minimum, with the quantity up to the maximum and the supplier) |
| What isn't selling? | `get_dead_stock` (`days`, default 90) |
| Which items matter most; how fast do they turn? | `get_inventory_analysis` |
| What should go from the Godown to the Shop? | `get_transfer_needed` |
| What did we buy, from whom? | `get_purchase_register` (`supplierId`, `lines: true` for lines) |

- All take the item filters: category, brand, make, supplier, item, words.
- Values need the cost permission.
- Quantities are thousandths.
- A reorder answer is a suggestion for the person: the connector can't place an order.
