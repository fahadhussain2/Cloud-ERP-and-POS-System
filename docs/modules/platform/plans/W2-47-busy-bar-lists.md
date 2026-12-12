# W2-47: the loading bar on four lists, Items' page numbers on the right, the reports' filter fields in line

| | |
|---|---|
| **Status** | In review |
| **Area** | Back office (D-127): no change to `apps/pos` or `packages/ui` |
| **Follows** | W2-44 (D-153, the loading states), W2-46 (#328) |

## What the owner saw

On staging after W2-46, the thin orange bar no longer shows at the top of the Customers list while it loads again.
Only "Updating…" beside the filters is left.

## Why

The bar is drawn 6 px above the list it sits on (`.busy-bar`, `inset-block-start: -6px`), so it lands just above the
rows. Until W2-46 the search row was inside the table's box, so those 6 px fell inside the box, under the search. W2-46
moved the search above the box, as on Bills, so the list now starts at the very top of the box and the bar falls just
outside its top edge. These four boxes cut off whatever lies outside them (`overflow-hidden`, from W2-45), so the bar was
cut off completely. On Bills it shows, because there it sits in the gap between the filters and the box, with nothing to
cut it off. The unit tests checked only that the bar was on the page, not that it could be seen.

## Also asked (the owner, while this was built)

The page numbers under Items sit at the end of their line (the right; the left in a right-to-left language), not in
the middle.

## Change

- `TableBox` takes `busy`: when given, the box sits in a holder that draws the bar just above the box, in the gap under
  the filters, as on Bills. The box keeps cutting off what is outside it.
- `ListLoad` takes `bar={false}` when its box draws the bar, so it is drawn once.
- Customers, Fitters, Suppliers and Items pass `busy={state.updating}` to their box and `bar={false}` to their list.
- `Pagination` lines up at the end (`justify-end`) instead of the middle.

## Tests (first, failing)

- Unit: a box with `busy` draws the bar outside itself, just above; a list with `bar={false}` draws none and still
  dims its rows; Customers loading again shows the bar once, outside its box (the other three pass the same props).
- e2e (`table-view.spec`): Customers loading again (its next answer held back) shows the bar, and the point at the bar's
  middle is the bar itself (not cut off, nothing over it), above the box's top.
- Unit: the page numbers line up at the end of their line.

## Reports (the owner, while this was built, with screenshots of Stock ledger and Purchase and sale rates)

**Seen:** the fields of a report's filter row don't line up; the supplier or customer field on Purchase and sale rates
says "Pick an item".

**Why:**

- The filter row centres each field on its height (W2-42). A picker with its name above it (Item on Stock ledger and
  Purchase and sale rates, Supplier or customer on Purchase and sale rates, Customer or Supplier on Partner ledger) is
  taller than the other fields, so its box sits lower than the search and the date and location filters beside it.
- On Purchase and sale rates the item field doesn't shrink for its clear button (×): its holder has no `min-w-0`, so a
  long item name pushes the × out of the field's own space, onto the next field.
- The picker's empty text is always `purchasing.line.pick` ("Pick an item"), whatever it picks. A picked party without
  a code also showed that text instead of its name.

**Change:**

- The filter row lines its fields up at the bottom (`items-end`): every box on one line, names standing above theirs.
- The rates pickers' holder gets `min-w-0`, so the × stays inside the field's space.
- `ItemPicker` takes `placeholder`: "Pick a supplier or customer" on rates, "Pick a customer" or "Pick a supplier" on
  Partner ledger; items keep "Pick an item". A picked record with no code shows its name.

**Tests (first, failing):** unit: the filter row is `items-end`; the rates party picker says "Pick a supplier or
customer"; the Partner ledger picker says "Pick a customer"; a picked party with no code shows its name. e2e
(`table-view.spec`): on Stock ledger the item field's box and the search box end on the same line.

## Checks

`pnpm check`; the table-view and stock e2e flows; `git diff --name-only staging -- apps/pos packages/ui` empty.
