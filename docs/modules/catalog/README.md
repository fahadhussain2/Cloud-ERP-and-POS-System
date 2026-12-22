# Catalog and pricing (`CAT`)

| | |
|---|---|
| **Status** | Tables and import built (W0-13); on the counter: pull and search (W1-03, CAT-02); back-office maintenance built (W1-15, D-104): items, codes, vehicles, prices, floors, price history, the category margin; labels built (W1-17, D-106): from a posted receipt or a relabel, the owner's template; the items list shows each item's unit, average cost, Retail, Shop and Godown quantities, stock value and an Out/Low/OK level from its minimum, with a level filter, sorting and a total (W1-26). Each item has a read-only page (prices, floor, stock, cost by permission, numbers, vehicles, price history) and an edit page with one Save; New item is the same form; Deactivate (dormant or discontinued) and Make active again on the page (W2-24, D-136). The size is picked from the sizes in use, or added, and stays text on the item (W2-25, D-137). Categories are added and renamed on their screen, and added from the item form (W2-55, D-166). Only the owner prices; until go-live, items change in the legacy app |
| **Requirements** | 9 (CAT-01…CAT-09) |
| **Feature spec needed** | No: the PRD and data model are enough |

## Scope

Items, identifiers (barcode / OEM / alternate), vehicle tags, price tiers, floor prices, markup rules, price history, labels, CSV import.

## Requirements

Full wording is in [the PRD](../../01-PRD.md). Wave 1 = critical path for go-live, Wave 2 = rest of the MVP.

| ID | Summary | Wave |
|---|---|---|
| CAT-01 | Item: code (unique, scannable), name, category, brand, origin, unit, position/variant (L/R/Front/Rear/Set…), bin location, default supplier, min and max… | 1 |
| CAT-02 | Multiple identifiers per item: barcodes, OEM part numbers, alternate or supplier references. | 1 |
| CAT-03 | Optional vehicle tags per item: make, model, year range, free-text note. | 1 |
| CAT-04 | Price tiers per tenant (default Retail / Mechanic / Wholesale). | 1 |
| CAT-05 | Floor price per item, or a category rule (floor = cost × (1 + min margin)). | 1 |
| CAT-06 | Category markup rules for repricing suggestions (tier prices and floor from cost). | 2 |
| CAT-07 | Price change history (who, when, old → new, reason/source). | 1 |
| CAT-08 | Label printing in the legacy format (Code 39 item code (D-055) + supplier abbreviation), from an item list or a goods receipt. | 1 |
| CAT-09 | Bulk import and export of items and prices via CSV. | 2 |

## Related

Data model §4; D-004, D-014, D-019, D-055, D-166

## Work in this module

- `spec.md`: only if needed (see above), written before the first plan that depends on it.
- `plans/<wave>-<nn>-<slug>.md`: one accepted plan per task, before any code ([delivery process](../../07-DELIVERY-PROCESS.md) §3).
- `intent.md`: only for changes after the MVP.
