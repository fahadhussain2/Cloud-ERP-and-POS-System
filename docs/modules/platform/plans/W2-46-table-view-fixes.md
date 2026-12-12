# W2-46 Table view fixes: the corners, the list pages like Bills, page numbers on Items, no menu line

| | |
|---|---|
| **Module** | platform (the back office's kit and menu), with customers, fitters, purchasing (suppliers) and catalog (items). **Not** `apps/pos` or `packages/ui` (D-127) |
| **Status** | Asked by the owner on staging after W2-45 (2026-12-12, in chat, with screenshots). A small fix: one PR with this plan as its first commit |
| **Refs** | W2-45 and D-156 (the table view); D-152 (the filter row and the totals row on Bills); W1-15 and W1-26 (the items list: 50 a page from the server, the stock value); CLAUDE.md rule 10 |
| **Size** | about half a day |
| **Test-first** | Yes: the tests are committed before the code |

## What the owner saw on staging

1. **The heading's rounded corners look wrong** on Bills and the other report lists: the box's border disappears at the top corners.
2. **Customers, Fitters and Suppliers:** the search and the filter sit inside the table's box, the count is at the top right, and the rows are taller than on Bills.
3. **Items:** the search and the filters sit inside the box too; the line "Stock value of all matches (Shop and Godown)" adds nothing; page numbers are wanted (as in the owner's picture: Previous, 1, 2, 3, …, Next), without a big change.
4. **The menu:** the vertical line under an open group (Sales, Purchasing…) should go.

## Why the corners are wrong

The report lists keep their heading row in view while the page scrolls, and give that row a white background of its own. The row is square, so its corners paint white over the box's curved border; the heading cells under it are rounded, but the white square around them is not (checked in the browser: a row's background isn't cut by its rounded cells). The totals row at the bottom does the same at the bottom corners, and so does the last row's grey while the pointer is on it.

## What changes

1. **The corners.** No row paints a background of its own (the heading row, the totals row, a row under the pointer): only cells do, and the end cells round with the box (the heading's at the top, the last row's at the bottom). The box's border shows all the way round, as on the mockup.
2. **Customers, Fitters, Suppliers: as Bills.**
   - The search and the filter move out of the box into their own row above it, in the same order and place (only the box no longer wraps them). "Updating…" shows at the end of that row, as on Bills.
   - **The count moves to the bottom**, in a totals row like Bills: "Customers 127" (small grey label, the number in semibold).
   - **Rows as tall as Bills (37 px):** the row's action icons (Edit, Deactivate, Delete) no longer make it taller; they keep their size and click area.
3. **Items.**
   - The search and the filters move out of the box, as above.
   - **The stock value line goes** (the row "Stock value of all matches"). Each item's Value column stays, so does sorting by it.
   - **The count at the bottom** in the totals row: "Items 19,552".
   - **Page numbers** under the box, centred, as in the owner's picture: ‹ Previous, the first page, the pages either side of this one, the last page, "…" for the gaps, Next ›. This page has a border; the others are plain. Still 50 a page from the server, as today: no change to the API.
4. **The menu:** the line under an open group goes; the items under it keep their indent.

A list that has a title above its table inside the box (Money, Periods, the ledgers on a customer's page) keeps square heading corners, as W2-45 drew them.

## Tests

- **Unit (ui.test):** the list toolbar is a row of its own, not part of a box; the count row shows its label and number; the page numbers (first, last, either side, the gaps, this page marked, Previous and Next off at the ends).
- **Unit (catalog.test):** no stock value line; the count in the totals row; a page number opens that page.
- **E2E (table-view.spec):** the heading and totals rows paint nothing over the box's corners (no background of their own) on Bills; Customers has its search above the box, rounded heading corners, the count at the bottom and rows as tall as a text row. `stock.spec` loses its check of the stock value line.
- `pnpm check`, the e2e flows, and `git diff --name-only staging -- apps/pos packages/ui` empty (CI's `pos-look.spec` too).
