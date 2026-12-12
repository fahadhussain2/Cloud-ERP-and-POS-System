# W2-45 Table view: a tinted heading row, lines to the edges, CSV and Print as icons, a white page

| | |
|---|---|
| **Module** | platform (the back office's kit and frame), with reports (the report frame) and every back-office screen that has a table. **Not** `apps/pos` or `packages/ui` (D-127): each PR shows `git diff --stat` with neither in it |
| **Status** | Accepted by the owner (2026-12-12: #325 merged, "start implementing"); done: part A #326, part B #327 (merged 2026-12-12); the owner's staging fixes in W2-46. Chosen on the mockup (owner, 2026-12-12, in chat): a white page; the search and the filters stay where they are; CSV and Print as icons at the end of that row; no pages, the list keeps scrolling. The four open points as recommended (owner, in chat: "Write the plan with the recommended answers") |
| **Refs** | D-156 (proposed here); D-127 (the back office's own controls); D-152 (the filter row and the totals row); D-153 (CSV and Print off while loading); D-120 and PLT-13 (both themes, paper always light); W2-11 (a list loads its whole period, the first 2,000 rows); D-150 and D-151 (the documents drawn as paper); CLAUDE.md rule 10 |
| **Depends on** | nothing: W2-44 is merged, so the report frame and the screens are in their final form |
| **Size** | about 1.5 days, in two PRs: A the kit, the report frame and the page (1); B every other screen's tables (0.5) |
| **Test-first** | Yes: each part's tests are committed before its code |
| **Mockup** | On the private design canvas: page *Table view*, three boards (*Today*, *Proposed*, *Proposed, dark*), with the choices on its notes |

## Why

The owner, 12 Dec, on the table view in the back office: the heading should stand out, the row lines should run to the table's edges, Download CSV and Print should be icons, and the page could be white rather than grey. What the back office does today:

- **The heading row is white, like the rows** (`TableHead`: no fill, medium weight), so it doesn't stand out.
- **Every table sits in a box with a 6 px gap inside it** (`px-1.5` on the `Panel` or the wrapper around the table), so the row lines stop 6 px short of the box's sides.
- **Download CSV and Print are word buttons at the top right of the page head** (`ReportPage`).
- **The page behind everything is grey** (`bg-bg` in `layout/Shell.tsx`).

## What changes

### 1. The heading row

- **A light fill**, grey (answer B): a new token `--head-tint`, `#eef2f5` in light and `#222d38` in dark. Blue and warm were drawn too; warm sits too close to the orange of a set filter.
- **The column names in semibold**, with the line under the heading a step stronger (`--field-line` in light, `--line` in dark).
- It stays at the top while the list scrolls, as today.
- **On paper nothing changes:** the fill is for the screen only, and print stays light (D-120).

### 2. The lines run to the edges

- **The gap inside the box goes.** The heading's fill and every row line run from the box's border to its border.
- **The text stays exactly where it is:** the first and last columns get 14 px inside (the 6 px gap plus the cell's 8 px).
- **The corners:** the heading's first and last cells round with the box. The box itself doesn't clip what's inside it, because clipping would cut off a list that opens inside a table (the item picker on a receipt's lines).
- A title, a help line or an empty message inside the box (Money, Periods, Stock settings, "No customers") keeps its place, 14 px in.

### 3. Download CSV and Print as icons

- **Icon only**, 36 px square with a border (the filters' height), **at the right end of the search and filters row**. The name shows on hover and on focus, and screen readers read it.
- **The search and the filters don't move** (owner). They start the row as today, and the icons sit at its end.
- **A page with no search or filters row** (answer E): the two icons stay at the top right of the page head, where the buttons are today.
- A page's other actions stay in the page head, with their words.
- Off while loading, updating or failed, as today (D-153). *Updating…* sits just before the icons.
- On a narrow screen the row wraps, and the icons stay at the end of its last line.
- Only the list and report pages' CSV and Print change. The Print buttons on a bill, a goods receipt, a purchase return, the item page and Labels stay as they are: they aren't tables.

### 4. A white page

- **The page is white instead of grey** in the back office's frame and in the grey frame drawn while it opens (W2-44). In dark, the page takes the panel colour (answer D).
- **Every box keeps its border**, so it still reads as a box: the tables, the dashboard's cards, the bill and document sheets (border and shadow), the dialogs, the bottom bar of a receipt.
- The sign-in and connect pages, a single card in the middle, stay as they are.

### 5. Where: every table in the back office (answer C)

- **The 40 list and report pages** on the report frame (D-152), at once.
- **The 25 other screens with tables:** the lists (Items, Customers, Suppliers, Fitters, Staff, Counters, Categories, Labels), the documents' lines being typed (goods receipt, purchase return, adjustment, transfer, voucher), the money and accounting screens, the stock screens, the item page and form, AI connections.
- **Not:** the documents drawn as paper (Bill details, a posted goods receipt or purchase return; D-150, D-151), the stock box in Profit and loss, the chart grid, and the date picker's calendar. None of them is a list.

### What stays

- **The list keeps scrolling, with no pages** (owner, 12 Dec). As built in W2-11: a list loads its whole period, shows the first 2,000 rows with a note past that, its count, totals and CSV count every row, and the search looks through the whole period.
- Row heights, type sizes, column widths, sorting, the row hover and the totals row at the foot (D-152).
- The print layout.
- The POS: nothing in `apps/pos` or `packages/ui` changes.

## How it's built

### The kit (`apps/backoffice/src/ui`)

- **`ui/Table.tsx`**: the back office's own table pieces, composed from `packages/ui`'s without editing them, as the controls were in W2-12:
  - `Table`, `TableHeader`, `TableBody`, `TableFooter`, `TableRow`, `TableCell`: today's, with 14 px inside the first and last cells.
  - `TableHead`: the heading fill (`bg-head-tint`, screen only), semibold, the stronger line, the rounded first and last cells.
  - **`TableBox`**: the box (border, rounded corners, panel colour) with no gap inside. It takes an optional title and help above the table, 14 px in.
- **`IconButton`** gains `variant="outline"` (36 px, a border) and `href` (a link, for Download CSV, which is a download). The tooltip works as today.
- **`styles.css`**: `--head-tint` in light, its dark value under `@media screen` (as the other back-office tokens), and `--color-head-tint` for Tailwind.
- **The lint rule** that steers screens to the kit (W2-12) also refuses the table pieces from `@erp/ui`, so no table can keep the old look. Part A turns it on with a list of the screens part B moves; part B empties the list.
- No new i18n keys: the icons use `reports.csv` and `reports.frame.print`, as the buttons do.

### Part A: the kit, the report frame, the page

- The kit above, with its tests.
- **`ReportPage`:** Download CSV and Print become outline icon buttons at the end of the filter row (`ms-auto`), or in the page head on a page without the row. The page's own `actions` stay in the head.
- **`ListTable` and the statements' table** use `TableBox` and the kit's pieces. This covers the 40 pages of D-152.
- **`layout/Shell.tsx` and `layout/BootSkeleton.tsx`:** `bg-surface` in place of `bg-bg`.

### Part B: every other screen's tables

Each of the 25 screens imports its table pieces from the kit and wraps its table in `TableBox`. The `px-1.5` and `pb-1.5`/`pb-2.5` around the table go. A title, a help line or an empty message inside the box moves to 14 px in, so it stays where it is on screen. The screens:

- Items, the item page and form, Categories, Labels
- Customers, Suppliers, Fitters (lists and ledgers)
- Staff, Counters, AI connections
- Stock screens, Adjustment, Transfer
- Goods receipt and purchase return lines
- Money, Vouchers, Accounts, Bank accounts, Payment methods, Periods
- The partner reports, the report views and the reports screens that draw their own `Table`

## Tests (written first)

- **`ui/ui.test.tsx`:**
  - `TableHead` carries the heading fill, semibold and the stronger line. The first and last cells carry the 14 px.
  - `TableBox` has no inner padding, and its title sits above the table.
  - `IconButton` with `href` is a link named by its label, and shows the label as a tooltip on focus.
- **`ReportFrame.test.tsx`:**
  - Download CSV is a link and Print a button, both named by their words, inside the search row and after the filters.
  - On a page with no search or filters, both are in the page head.
  - Both are off while loading (today's test, kept).
- **Tests that find CSV by its name keep passing unchanged,** because the name doesn't change: `ReportFrame`, `PurchaseLists`, `StockReportScreens` and `ReportsScreens` tests, and the e2e `sales-reports`, `stock-reports` and `user-and-partner-reports` flows.
- **e2e, new `e2e/table-view.spec.ts`**, on Bills, Customers and a new goods receipt's lines, in light and dark:
  - The heading cells' background is the heading fill.
  - The first heading cell's start edge and the last one's end edge meet the box's inner edges, measured by their boxes to the pixel.
  - The page's background is the panel colour.
  - On Bills, Download CSV and Print are on the filter row's line, after the Status filter, with the row's end.
- **`e2e/pos-look.spec.ts`** passes with its current pictures: the POS is unchanged.
- **`pnpm lint`** fails on a screen that imports a table piece from `@erp/ui` (the rule, checked by running it on a scratch file once).

## Risks

| Risk | Answer |
|---|---|
| A list opening inside a table (the item picker on a receipt's lines) gets cut off at the box's edge | The box doesn't clip. The heading's first and last cells round with the box instead |
| Something stood out only against the grey page | Checked: every box has its own border (Panel, the dashboard's cards, the sheets, the dialogs, the bottom bar). The menu's current page keeps its grey on the white menu, as today |
| An icon that is off (while loading) shows no tooltip on hover, since a disabled button gets no mouse events | Its name is still read out, and it is off only while the list loads |
| A screen keeps the old table look | The lint rule refuses `packages/ui`'s table pieces outside the kit |
| The fill shows on paper | It is for the screen only, and print stays as today |

## Not in this task

- Pages or *Show more* on a list (owner, 12 Dec: keep scrolling).
- Moving the search or the filters.
- The tables of the paper documents, and the documents' own Print buttons.
- Column widths, row heights or type sizes.
- The POS.
