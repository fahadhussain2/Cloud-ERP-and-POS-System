# W2-47: the loading bar shows again on Customers, Fitters, Suppliers and Items; Items' page numbers on the right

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

## Checks

`pnpm check`; the table-view and stock e2e flows; `git diff --name-only staging -- apps/pos packages/ui` empty.
