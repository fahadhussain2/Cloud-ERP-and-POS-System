---
name: erp-prices-and-stock
description: Answer price and availability questions about a Zorbix ERP shop, such as "is DNS-123 in stock?", "what's the Mechanic price of a Civic oil filter?" or "what do we have under Rs 500 from Denso?". Use with the Zorbix ERP connector.
---

# Prices and availability

1. **One item, or a part number:** `check_price_and_stock` with the code, the part number (OEM or alternate) or a few
   words.
   - It returns up to 5 matches.
   - Each has every tier's price (`RETAIL`, `MECHANIC`, …), the floor price (the lowest the counter may sell at) and
     the stock by location.
   - If several match, list them briefly and ask which one, or answer for all if that's clearer.
2. **A range of items:** `search_items`. Filter by category or brand (ids from `get_report_choices`), by `level`, or by
   a Retail price range (`priceMin`/`priceMax`, in minor units).
   - `level`: `out`, `low` (at or under its minimum), `ok`, or `below` (negative somewhere).
   - Page through with `page` when `total` is larger than the page.
3. **Detail:** `get_item` gives identifiers, the vehicles an item fits and its prices. `get_item_stock_card` gives
   recent movements.
4. **What it sold or was bought for over time:** `get_price_and_cost_rates` with the item id.

Stock is per location (Shop, Godown, …). "In stock" normally means the Shop; mention the Godown when the Shop is out
and the Godown has it. `get_transfer_needed` lists what should be brought over.

Prices are what the shop charges today. A customer's own tier decides which price applies on a bill.
