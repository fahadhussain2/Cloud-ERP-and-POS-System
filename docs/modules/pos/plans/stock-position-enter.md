# Stock position: Enter waits for the search's answer

| | |
|---|---|
| **Issue** | none (branch `stock-position-enter`) |
| **Module** | pos (`apps/pos/src/screens/StockPositionDialog.tsx`) |
| **Status** | Accepted by the owner in chat (2026-12-29). Bug fix: one PR, the failing test first |
| **Refs** | POS-02, POS-03; D-157; POS spec §20; W2-48 |
| **Size** | very small |

## The fault

In Stock position (`Alt+I`), `Enter` adds the selected row of the list on screen. When the text has just changed, that list still belongs to the old text until the search answers. A barcode scanner types a code and `Enter` within milliseconds, so the bill can get the item of the search before. It has been so since W2-48. The counter's own search waits (`addSelected`).

## The fix

- `Enter`, and *Add to bill*, before the answer wait for it and then add the row it selects: the first, or the counter's item when the screen has just opened.
- Pressed again while it waits, it still adds one.
- Another text, another order, or closing the screen while it waits: nothing is added.
- When the answer is there, nothing changes. A double click adds the row that was clicked, as before.

## Tests (first, then locked)

`StockPositionDialog.test.tsx`, with a search that answers when the test says so: each line above.
