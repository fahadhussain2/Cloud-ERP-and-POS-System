# Stock position: sort by a column

| | |
|---|---|
| **Issue** | none (branch `stock-position-sort`) |
| **Module** | pos (`apps/pos/src/screens/StockPositionDialog.tsx`, `apps/pos/src/search/`, `apps/pos/src/db/`) |
| **Status** | Accepted by the owner in chat (2026-12-29), from the mockup's option A. One PR, this plan its first commit |
| **Refs** | POS-02, POS-03; D-157, D-169, D-179; POS spec §9, §20 |
| **Size** | small |

## The change

A press on a heading of Stock position (`Alt+I`) sorts the table by it.

- **Presses:** the first sorts, the second reverses, the third goes back to the best match. Another heading starts afresh.
- **First order:** Stock starts with the most, the prices with the lowest, the rest A to Z. An item without the value (no price, never bought, no rack, brand or vehicle) comes last both ways. Equal values keep the order of the best match.
- **What is compared:** Item by its name, Stock by the Shop's quantity as shown, Fits by the first vehicle. Numbers inside a text count as numbers: R3-A2 comes before R3-A10.
- **Keys, in the table:** `←` `→` go through best match and the columns, `S` reverses. In the search box they stay a letter and the caret. The bar shows them.
- **On screen:** a faint mark on every heading, an orange arrow on the sorted one, and a label beside the count (*Sale price, lowest first*) whose × goes back to the best match.
- **Cost price** can be sorted only while it is shown. When it hides again the order stays.
- **A new search text goes back to the best match**, and every new order selects the first row.
- **All items found are sorted, then the first 50 are shown.** With more than 50 the count says so: *50 of 312 items*.

## How

- `search-index.ts`: what `search()` does up to its cut becomes `matches()`; `search()` keeps its answer, so the counter's search and its golden cases don't change. New `position(text, sort, stored)` sorts the matches, cuts, and gives the total.
- `db/stock-position.ts` (new): the worker's operation. Stock and cost are in SQLite, not in the index, so it reads them for every match, only when sorting by one of them.
- `StockPositionDialog.tsx` asks this operation in place of `search`. `FullPopup.tsx` gets a place for the label.

## Tests (first)

- `search-index.test.ts`: each column both ways, empty values last, ties, numbers in a text, sorting before the cut (80 items, the cheapest ranked last), the total; speed on 20,000 items.
- `db/stock-position.test.ts` on real SQLite: by stock with this counter's unsynced bill, by cost, more items than one statement may name.
- `StockPositionDialog.test.tsx`: the presses, the keys, the label, the cost price shown and hidden, a new text, the count.
- e2e, `sync.spec.ts`: a press on Sale price in the real counter. The look-pictures `stock-position` and `stock-position-dark` are taken again from the CI run.

## Out

Remembering the order for next time; sorting the counter's own results; the "Sort by" box (options B and C of the mockup).
