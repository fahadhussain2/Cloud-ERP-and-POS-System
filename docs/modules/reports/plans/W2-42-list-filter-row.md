# W2-42 Every list and report page: one filter row, one search, the figures at the foot

| | |
|---|---|
| **Module** | reports (the shared report frame), with accounting (the money lists and the account ledger) and the day-end reports |
| **Status** | Accepted by the owner (2026-12-11, in chat, #315), both questions as recommended |
| **Refs** | D-116 (the report frame), W2-01 (built it), W2-11 (Bills and Returns, D-126), D-127 (the back office's own controls, the POS untouched); CLAUDE.md rule 10; D-152 (proposed here) |
| **Depends on** | nothing: every page is built and on the frame |
| **Size** | about 3 days: the frame (filter row, search, foot) 1½; the 40 pages' wiring 1; tests, e2e and docs ½ |
| **Test-first** | Yes: the frame's parts (component), then every page's own tests updated to the new layout, written and committed before the code |
| **Mockup** | On the private design canvas: page *Bills list* (*BillsList*, *BillsListDates*, the Dates button open) and page *All list pages* (one board per page, 36 in five groups). Approved by the owner, 11 Dec: "Apply it to all pages" |

## Why

The owner, 11 Dec, on the Bills list:

- **The Bills and Total card in the middle adds little.** The figures belong at the bottom of the list.
- **The filters take a lot of space.** Today they are a card of labelled fields that wraps to two rows (Period, From, To, Search, Salesman, Paid by, Status on Bills).
- **The search box needs a better place.** Today Bills has two: one among the filters (it asks the server), and one on the table (it only searches the rows already loaded).

All of this comes from the shared report frame (`apps/backoffice/src/reports/frame/ReportFrame.tsx`), so it changes every page built on it. The owner chose all pages, after seeing them drawn.

## What changes

On every page drawn with `ReportPage`, 40 in all: the 12 sales reports, 7 accounting reports and the 5 money lists, 8 customer and supplier reports, 6 stock reports, and the 2 day-end reports. The mockup draws 36 boards, as the five money lists look alike:

| Part | Today | New |
|---|---|---|
| **Filters** | A card of labelled fields, wrapping | One slim row, no card. Each filter is a button that shows its value: *Paid by: Any*, *Status: Finalized*. It opens the same choices as today, in the back office's own dropdown |
| **Dates** | *Period*, *From* and *To*: three fields | One *Dates* button: *This month · 1 – 11 Dec 2026*. It opens the quick choices on one side and your own From and To on the other (*Show these dates*). The day reports (`DaysFilter`) use the same button. A single date (*As of*, *On*, *Day*) is a button with the date |
| **A tick box** among the filters | A labelled checkbox | A toggle button (*Below reorder level*), ticked when on |
| **A filter that is set** | Looks like the others | Orange, with an × that clears it. *Clear filters* appears and clears them all; the dates stay |
| **Search** | On some pages a server search among the filters, and a second box on every table | **One box, first in the row**, then a gap, then the filters. Press **/** to jump to it. Where the server searches today (Bills, Returns, the 5 money lists, Stock and value) it is that search, across the whole period. Elsewhere it searches the rows shown, as the table's box does now, across every list on the page. The boxes on the tables go |
| **Key figures** | A card between the filters and the list | Gone. The figures move to a **totals row at the foot of the list**, which stays in view while you scroll: a figure that has its own column (Total, Value, Balance) sits under it, the rest (*125 bills*, *voided ones listed, not counted*) in the first cells. A page whose list already ends in a totals or closing row keeps it, and the figures fill its empty cells |
| **A page with no list to carry them** (the 84 statements, the cash flow) | The card | The same row, as a bar at the end of the page |
| **Print** | The card prints above the list | The totals row prints once, at the end of the list. The printed header (shop, title, filters in words, who printed) is unchanged |

**Only on Bills:** the *Salesman* filter is removed (owner, "for now"). The API keeps `salesmanId`, so a saved link or the CSV still works. Returns keeps its Salesman filter.

**Unchanged:** every report's figures, columns, sorting, rows, CSV, links and permissions; the breakdowns, charts and second lists under a page's main list; the POS.

## Design

| Choice | Why |
|---|---|
| **The change is made once, in the frame.** `ReportPage` draws the row; `ChoiceFilter`, `DateFilter`, `PeriodFilter`, `DaysFilter` and a new `ToggleFilter` (for the tick boxes) become the row's buttons. Each keeps its props, so a page changes only where it passes a tick box or chooses its search | 40 pages stay alike, and the page code barely moves |
| **Each filter's accessible name stays its label** (*Paid by*, *Status*, *Dates*), and the button's text adds the value | Screen readers, and the tests that find filters by label, keep working |
| **A set filter knows its default.** A filter registers with the row (a small context) whether it is set and how to clear it; *Clear filters* calls each one. The dates are never "set" | *Clear filters* needs no wiring on each page |
| **Search.** `ReportPage` takes `search`: the server search's value and change (as `SearchFilter` today), or `'rows'`, which gives `ListTable` and `StatementTable` the text through context instead of their own boxes. A page with neither shows no box | One box, wherever the search happens |
| **Figures at the foot.** `Figure` gains an optional `column`: the key of the main list's column it sits under. `ReportPage` passes the figures to the page's first `ListTable` or `StatementTable` through context, which draws them in its footer row; with no such table they draw as a bar after the page's content | The pages only add a column key to a figure |
| **The totals row is sticky** (`position: sticky` at the bottom of the window), like the heading row at the top; on paper it is an ordinary last row | Always in view, printed once |
| **Built from the back office's own controls** (`apps/backoffice/src/ui`: `Select`'s list, `DateInput`, `Button`); nothing in `packages/ui` or `apps/pos` changes | D-127. The PR shows both untouched |
| **Every word an i18n key** (*Dates*, *Clear filters*, *Show these dates*, *Search: …*), logical properties for right-to-left | Rule 10 |

## Questions for the owner

1. **The statement pages' search.** *Answer (owner, 2026-12-11): as recommended.* Trial balance, Profit and loss, Balance sheet, Expenses by month, Stock at a date and Stock movement each have a search box on their table today (it finds an account or an item). The mockup drew them without one. *Recommended:* keep it, as the one box at the start of the row, like every other page. *Alternative:* drop it on those six, as drawn.
2. **Pages whose lists are short summaries.** *Answer (owner, 2026-12-11): as recommended.* Sales over time (its trend, top, bottom and discount tables) and Day reconciliation (a day's few cash sessions) have a box on each table today. *Recommended:* no search on these two, as drawn; their tables are a page or less. *Alternative:* one box that searches all of their tables.

## Tests (first, failing)

- **Component, the frame** (`reports/frame/ReportFrame.test.tsx`, new, beside `filters.test.tsx`):
  - the filter row has no card and no *Key figures* region; each filter is a button named by its label and showing its value;
  - *Dates* opens the quick choices and From/To; a quick choice or *Show these dates* sets the period;
  - a set filter shows its ×, which clears it; *Clear filters* shows only while one is set, clears them all, and leaves the dates;
  - a toggle filter's pressed state;
  - one search box, first: the server search calls its handler after the pause, as today; `'rows'` filters every list on the page; no box on a page with neither; **/** focuses it;
  - figures with a column sit under it in the totals row, the others in the first cells; a list's own footer keeps its cells; with no list, the bar; the totals row is in the table's footer, so it prints once.
- **Component, the pages:** every page's existing tests updated to the new layout (the figures read from the totals row, no table search box); Bills has no Salesman filter; Returns still has it.
- **E2E** (`reports.spec.ts`, `sales-reports.spec.ts`, `stock-reports.spec.ts`, `statements.spec.ts`, `user-and-partner-reports.spec.ts`, `ledger.spec.ts`): the flows that choose dates or filters do it through the new buttons and keep checking the same figures. Bills: set a filter, see it orange, *Clear filters*, and the totals row's count and total.

## Risks

| Risk | Mitigation |
|---|---|
| A figure is lost or wrongly placed on one of 40 pages | Each page's tests check its figures in the foot, and the mockup shows where each goes |
| The From/To fields, now inside the Dates button, are a click further for custom dates | The quick choices cover most uses; a custom range is one click to open and *Show these dates* |
| A sticky totals row covers the last row while scrolling | It has the page's background and the list scrolls under it, as the sticky heading does; the last row shows at the end |
| The search box on a page that searches the rows shown can be mistaken for a full search | Its placeholder says what it searches (*Search: item code or name*); on the four server-search pages it searches the whole period, as today |

## Docs

- The decision log: **D-152** (accepted with this plan).
- The reports README: the frame's layout; the W2-01 and W2-11 plans' results: a pointer to this plan.

## Results

Built as planned, with these details settled while building:

- **The frame** (`apps/backoffice/src/reports/frame/ReportFrame.tsx`): `ReportPage` draws the row (`role="search"`, named *Filters*) with the search first and *Clear filters* last; a small context carries which filters are set, the rows search's text and the figures. `ChoiceFilter`, `DateFilter`, `PeriodFilter` (so `DaysFilter` too) and the new `ToggleFilter` are the row's controls; the back office's `Select` gained a `prefix` (*Paid by:*) for it, and nothing in `packages/ui` or `apps/pos` changed.
- **A choice is set** only when it has an "all" option and another is chosen; a choice with no "all" (*Group by*, *Show*) is never set. A tick box that only shows the same rows another way (*As a statement*, *With items*, the purchase register's lines) is a toggle that *Clear filters* leaves alone (`clears={false}`).
- **The figures** go to the first `ListTable` or `StatementTable` drawn. A list's own totals row keeps its cells: a figure whose column already has one there is not drawn twice, and the figures without a column share the first empty cells. The totals row is labelled *Key figures*, so the pages' tests and e2e read it as they read the card. Four pages draw the figures as the bar instead, as their lists are one per account or per kind: the cash book, Statements, Voids and returns, and Day reconciliation; the cash flow has no list, so it gets the bar on its own.
- **The partner ledger's closing figure** keeps its words (*owes you*) in the first cells, beside the list's own *Closing* cell.
- **Bills** no longer sends a `salesmanId` that a remembered or shared address still holds. The old `SearchFilter` is gone; its pause-then-search is the frame's.

Checks (2026-12-11, local, Node 24):

- `pnpm check`: format, lint, typecheck, 3,384 tests in 166 files with coverage, builds: all passed. The frame's 14 new tests failed first (commit cdddf9f), with the page tests moved to the new row.
- `pnpm e2e` (Edge): 90 passed, 1 skipped. The first run failed four: the sales report step read the bill count from the old card, now from the list's own totals row; till and sync were the flaky counter flows seen before, and the partner ledger needs till's payment. All passed on the rerun.
- `pnpm test:integration` (PostgreSQL 17.9): 729 of 731 passed; the two *a year of …* tests failed between 00:00 and 05:00 Karachi time, when the shop's date and UTC's differ by a day (their generated year ends a day off), and passed when run again after 05:00. Nothing under `apps/api` or `packages` changed.
- In the browser (local, the e2e shop, 1366 px): Bills shows the row on one line, *Paid by: Cash* in the accent with its ×, *Clear filters*, the Dates panel with the quick choices beside your own dates, and the totals row (*Bills 33 · Total Rs 69,300*) held at the foot of the window while the list scrolls; the trial balance's totals row says *Balanced* with the closing debit and credit under their columns. The Dates panel first wrapped to the button's width, fixed (`w-max`).
- `git diff origin/staging -- apps/pos packages/ui`: empty (D-127).
