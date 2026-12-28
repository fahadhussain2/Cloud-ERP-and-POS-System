# Stock position: stock and prices next to the item

| | |
|---|---|
| **Issue** | none (branch `stock-position-order`) |
| **Module** | pos (`apps/pos/src/screens/StockPositionDialog.tsx`) |
| **Status** | Asked for by the owner in chat (2026-12-29). Small fix: one PR, this plan its first commit |
| **Refs** | POS-02; D-157, D-169; POS spec §20; W2-48, W2-59 part F |
| **Size** | very small |

## The change

The columns of Stock position (`Alt+I`) in a new order, so what a salesman reads most stands beside the item's name:

| | Order |
|---|---|
| Before | Item · Brand · Category · Fits · Rack · Stock · Sale price · Cost price |
| After | **Item · Stock · Cost price · Sale price · Rack · Brand · Category · Fits** |

- Only the order changes. The headings (the owner's "place" is *Rack*, "model" is *Fits*), widths, what stands under each value, keys and the line of vehicles under the table stay.
- The cost price is still `•••` until `C`, for 10 seconds. Who may not see it has the same order without that column.

## Tests

- `StockPositionDialog.test.tsx`: the headings in the new order, with and without the cost price; the cells of a row in the same order as the headings.
- The look-picture `stock-position` is taken again from the CI run.

## Out

The transfer reference stays required (the owner, 2026-12-29).
