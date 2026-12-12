# W2-44 Loading states: grey placeholders the shape of the page, old rows dimmed while updating, a failed load that says so

| | |
|---|---|
| **Module** | platform (the back office's frame and kit), with reports (the report frame, the dashboard, Bill details) and every back-office screen that loads data. **Not** `apps/pos` or `packages/ui` (D-127): each PR shows `git diff --stat` with neither in it |
| **Status** | Accepted by the owner (2026-12-11: #318 merged, "Start plan A"). The mockup's four questions: as drawn (owner, 2026-12-11, in chat: "Yes, start the plan") |
| **Refs** | D-153 (proposed here); D-127 (the back office's own controls); D-116 and D-152 (the report frame and its filter row); W2-06 (the dashboard); W2-40 and W2-41 (the documents, D-150 and D-151); W2-17 (the button's spinner, unchanged); PLT-13 (both themes); CLAUDE.md rule 10 |
| **Depends on** | nothing: W2-42 and W2-43 are merged, so the frame is in its final form |
| **Size** | about 3 days, in three PRs: A the kit and the report frame (1); B the lists' real headings, the dashboard and the documents (1); C the other screens (1) |
| **Test-first** | Yes: each part's tests are committed before its code. The three bugs below are fixed test-first and locked (`bugfix-lock`) |
| **Mockup** | On the private design canvas: page *Loading states*, seven boards (first load, a filter changed, a failed load, the dashboard in dark, Bill details, opening the back office, and *Timing*, which can be tried) |

## Why

The owner, 11 Dec: the loading UI "does not seem perfect". What the back office does today:

- **About 40 screens show "Loading…" in grey text.** Many show it *instead of* the page: the title, the search and the filters appear only when the data does, so the page jumps.
- **A fast answer still flashes** "Loading…" for a moment.
- **Loading again shows two different things.** A report page blanks out and says "Loading…" on every filter change. Items, Customers and the other lists keep the old rows with no sign that new ones are coming, so stale rows look current.
- **Opening the back office** shows "Loading…" on a blank white page.

Three bugs found on the way:

1. **Items says "No items" when the server fails** (`catalog/ItemsScreen.tsx`: any answer other than 200 becomes an empty list).
2. **Bill details says "Bill not found" when the server fails** (`reports/BillScreen.tsx`: any answer other than 200 counts as missing).
3. **"Loading…" never ends if the connection drops.** The API client's call rejects when the network fails, and no screen catches it (`useReport` and every screen's own load).

## What changes

### 1. The first load: grey placeholders in the page's own shape

- **What doesn't need the data draws at once:** the title, the help, the filter row and the search, the column headings, the dashboard's tile names and chart titles, a document's field labels.
- **Only the data waits**, as soft grey bars where it will go: table rows (eight, with widths that vary), figures, chart bars, field values.
- *Download CSV* and *Print* are off until the data is there, and so is a document's *Return* and *Void*.
- **The grey gently pulses** (question 2, as drawn). With *reduce motion* set on the computer it stays still.
- Both themes: the grey has its own light and dark colour (`--skeleton`, `--skeleton-2` in the back office's `styles.css`).

### 2. Loading again (a filter, the dates, a search, the next page, Try again)

- **The old rows stay, dimmed**, and a thin orange bar runs along the top of the list (question 3, as drawn). *Updating…* shows next to the search.
- The dimmed rows can't be clicked while they wait. *Print* and *Download CSV* are off, so paper never shows filters that don't match its rows.
- The figures at the foot (D-152) dim with the rows.
- The report pages, which blank out today, keep the old rows too: `useReport` keeps its last answer while the next one loads.

### 3. The timing

- **Nothing grey for the first 250 ms** (question 1, as drawn). A quick answer just appears, with no flash. The same 250 ms applies to loading again: the dimming and the bar start only if the answer is slower.
- **Once shown, the grey stays at least 300 ms**, so it never blinks on and off.
- Only the newest request counts: an older answer that arrives late is dropped (today each screen has its own `live` flag; the kit keeps that in one place).

### 4. A failed load

- In the list's place: **"Bills could not be loaded."** (the page's own title), *"Check the connection and try again. If it keeps happening, tell the support team."*, and a **Try again** button that loads again with the same filters.
- **The filters stay as they were.** A list never says "No bills found" because of a failure.
- If loading again fails, the old rows go (they no longer match the filters) and the message shows.
- Not a failure, and unchanged: *the dates are too long for this report* (changing the dates fixes it, so no Try again); a document that doesn't exist (404) still says *not found*; a screen that crashes still shows the error screen (`ScreenGuard`, W2-17).
- A dropped connection counts as a failure, so it ends in the message and not in endless loading (bug 3).

### 5. Opening the back office

While the back office checks who is signed in (`App.tsx`), it draws **its own frame in grey**: the menu column, the top bar and a page with a title and a few rows, in the theme saved in this browser (question 4, as drawn). The real frame then replaces it in place.

### 6. Screen readers

- The loading area has `aria-busy="true"`. A hidden polite message says *Loading…* once the grey shows (the existing `app.loading` key, now heard and not seen).
- The grey shapes are hidden from screen readers.
- A failed load is an alert, and Try again is a normal button.

### What stays

- The buttons' own spinner while saving (W2-17) and *Load more* on the stock card.
- No data-fetching library is added. The back office keeps its plain `fetch` client, with one small hook for this.
- The POS: nothing in `apps/pos` or `packages/ui` changes.

## How it's built

### The kit (`apps/backoffice/src/ui`)

- **`useLoad(api, url, deps)`** returns `{ data, error, busy, stale, retry }`:
  - `data` keeps the last good answer while the next one loads (`stale` is true then).
  - `error` is set on a failure, a rejected call included.
  - `busy` follows the timing in point 3 (250 ms wait, 300 ms minimum), so the screens never handle timers themselves.
  - The newest request wins.
- **`useReport`** (`reports/frame/ReportFrame.tsx`) is rebuilt on `useLoad` and keeps the same use. It adds `stale` and `retry`.
- **Pieces**, all in the back office's kit and composed from `packages/ui` without editing it:
  - `Skeleton`: one bar, a line of text, a pill or a block.
  - `TableSkeleton`: grey rows under a table's real headings.
  - `TilesSkeleton`: the dashboard's figures.
  - `FieldsSkeleton`: label and value pairs, for documents and forms.
  - `BootSkeleton`: the app's frame.
  - `BusyBar`: the thin orange bar.
  - `LoadError`: the message and Try again.
- **CSS**: the two grey tokens, the pulse (off under `prefers-reduced-motion`), and the dimming. Logical properties only; the bar runs from the inline start, so it is right to left in an RTL language.
- **i18n keys**:
  - New: `app.loadFailed` (`{{what}} could not be loaded.`), `app.loadFailedHelp`, `app.tryAgain`, `app.updating`.
  - Removed: `dashboard.loading`.
  - Replaced in the report frame by the new pair: `reports.failed`.

### Part A: the kit, the report frame, opening the back office

- The kit above, with its tests.
- `ReportPage`:
  - The first load shows `TableSkeleton` in the list's place. This is a plain grey table until part B gives each list its real headings.
  - Loading again dims the page's lists and figures and shows the bar.
  - A failure shows `LoadError`.
  - *CSV* and *Print* are off while busy, stale or failed.
  - This covers every page on the report frame at once (the 40 pages of D-152).
- `App.tsx`: `BootSkeleton` in place of "Loading…".
- `e2e/phone.spec.ts` today waits until "Loading…" is gone. It now waits until nothing in `main` is `aria-busy`. The e2e flows that change a filter and then read rows wait the same way.

### Part B: the lists' real headings, the dashboard, the documents

- **`ListTable` accepts `rows: null`** (still loading) and then draws `TableSkeleton` under its real headings. The 37 lists build their columns without waiting for the answer: a cell still reads the money format from the answer, and it is only drawn when there are rows. Statements, charts and the pages without a `ListTable` keep the plain grey table.
- **Dashboard** (`dashboard/DashboardScreen.tsx`):
  - The tile names, chart titles and legends show at once; the figures and bars are grey.
  - Changing *Today / 7 days / 30 days* dims the old figures and shows the bar.
  - A failure shows `LoadError`.
- **Bill details** (`reports/BillScreen.tsx`), **the goods receipt and the purchase return** (`purchasing/PurchaseDocument.tsx`):
  - The labels and line-table headings show; the values wait.
  - *Print*, *Return*, *Void*, *Amend* and *Cancel* are off until the document is there.
  - A server failure shows `LoadError`, and only a 404 says *not found* (bug 2).

- **Added (owner, 2026-12-11, after part A on staging):** the grey frame at opening waits 250 ms like everything else. Part A drew it at once, so a quick sign-in check flashed it before the screen's own "Loading…" (a bug; fixed test-first).

### Part D: the goods receipts and purchase returns lists on the report frame (owner, 2026-12-11)

The owner found no search or filters on *Goods receipts* and *Purchase returns*. Neither list is on the report frame, so W2-42 (D-152) didn't reach them, and both show only the latest 200 documents: older ones can't be found from the list. Both move onto the report frame as Bills is (D-154), in their own PR after part B:

- **Dates:** one Dates button, from *This month*; lists up to 92 days, as the other lists.
- **Filters:** *Supplier*, and *Status*: Any, Draft, Posted, Cancelled.
- **One search, the server's:** the GR or PR number, the supplier's bill number (receipts), or the supplier's name.
- **Drafts first, whatever the dates:** unfinished work, which a date range would otherwise hide.
- **At the foot:** the number of documents and their total.
- *Download CSV*, *Print*, and the loading states of part A.
- **API:** `GET /purchasing/receipts` and `GET /purchasing/returns` take `from`, `to`, `q`, `status` and `supplier`, and `format=csv`; the 200 cap goes, as the dates bound the list.

### Part C: every other screen

These 25 screens move from their own `useEffect` and "Loading…" to `useLoad` and the pieces:

- Items (bug 1), the item page and form, Categories
- Customers and Suppliers (list and details)
- Fitters, Sales settings
- Staff and a person's page, Counters
- The stock screens, Adjustment and Transfer
- Money, Vouchers, Accounts, Bank accounts, Payment methods, Periods
- The goods receipt and return forms
- Shop settings, AI connections, the connect page

On each:

- The page's title and toolbar draw at once. A title that is the data itself (an item's name) is a grey bar until it loads.
- Lists use `TableSkeleton`.
- Forms waiting for their choices use `FieldsSkeleton`, with *Save* off.
- Loading again dims the list and shows the bar.

## Tests (written first)

- **`ui/load.test.tsx`** (new, with fake timers):
  - An answer at 100 ms shows no grey.
  - At 300 ms the grey shows from 250 ms to 550 ms.
  - At 1500 ms it shows from 250 ms until the answer.
  - Loading again keeps the old data with `stale`.
  - A late older answer is dropped.
  - A 500 and a rejected call both end in `error`, and `retry` loads again.
- **`ui/ui.test.tsx`**: the grey pieces are hidden from screen readers; one polite *Loading…*; `LoadError` is an alert whose Try again calls back.
- **`ReportFrame.test.tsx`**:
  - First load: the title, the filter row and the search are there, the table is grey, *CSV* and *Print* are off, and the area is `aria-busy`.
  - A filter change: the old rows stay, dimmed and not clickable, with the bar and *Updating…*.
  - A failure: the message names the page, the filters stay, and Try again asks again.
  - *Too long*: no Try again.
- **`App.test.tsx`**: before `me` answers, the grey frame shows and no "Loading…" text.
- **Bugs, locked first:**
  - `catalog` test: Items on a 500 shows the message, not "No items".
  - `reports` test: Bill details on a 500 shows the message, and on a 404 still *not found*.
  - A screen whose call rejects ends in the message.
- **Part B and C**: each changed screen's test checks its own grey shape (real headings or labels present, values absent) and its failure message.
- **e2e**: `phone.spec.ts` waits on `aria-busy`. The rest run unchanged, and some can't see the grey: with the local API most answers come inside 250 ms.

## Risks

- **Tests and e2e that read rows straight after a filter change** could read the dimmed old rows. They wait on `aria-busy` (part A changes them all at once).
- **Pages that work something out from the answer** (Bills keeps the payment methods from its first answer) now see an older answer while loading again. Each such page is checked in part A's review; none changes a figure.
- **Size**: the 40 report pages and 25 screens. Each part is one PR with its own checks, and the pages keep working between parts (the frame's plain grey table covers them until part B).

## Part A as built

- **The kit:** `ui/load.ts` (`useLoad`, `useShown`) and `ui/Loading.tsx` (`Skeleton`, `TableSkeleton`, `LoadingNote`, `UpdatingNote`, `BusyBar`, `LoadError`). `TilesSkeleton` and `FieldsSkeleton` come with the screens that use them (parts B and C; as built, the dashboard's grey tiles stayed in `DashboardScreen.tsx`). `BootSkeleton` is in `layout/`, beside the frame it copies.
- **The report frame:** all 36 `ReportPage` uses pass `load`.
  - The six pages whose address waits for the shop's business date (Sales register, Overrides, Voids and returns, Exceptions, Ageing, Cash variance) are grey while it does, as they showed "Loading…" before.
  - *Download CSV* now shows on every report from the start, off until the rows match the filters; before, it appeared only once loaded.
- **Small departures:**
  - *Updating…* sits at the end of the filter row, not beside the search, so the filters don't move when it appears.
  - The body is `aria-busy` from the moment a request is out (screen readers and the e2e flows); the grey still waits 250 ms.
  - `reports.failed` stays: the dashboard (until part B) and Trace a bill still use it.
- **E2E:** `settled(page)` in `e2e/backoffice.ts` waits until nothing in `main` is `aria-busy`; the report filter helpers (`chooseValue`, `chooseDates`) and the phone screens call it.
- **Until part B:** the dashboard keeps its old figures without dimming when the period changes. On Sales and profit and Sales over time, a "group by" change shows the old rows under the new heading for a moment (dimmed, not clickable).

## Part B as built

- **Opening the back office:** `useHeld` in `ui/load.ts`. The grey frame shows only once the sign-in check has taken 250 ms, and then stays at least 300 ms; before that the page is blank. This fixes the flash the owner saw.
- **Lists:**
  - `columnsOf(m, build)` in the report frame builds a list's columns before its report is in.
  - `ListTable` takes `rows: null`. It draws its real headings at once and grey rows under them from 250 ms, and the frame then draws no plain grey table.
  - A waiting list is `aria-busy`. It is not drawn when the report fails (the failure stands in its place).
  - Lists that need something picked first (Customer and supplier ledgers, Stock ledger) draw nothing until it is picked.
  - Day reconciliation is grey while it finds the branch and the shop's date.
  - Lists that depend on rows inside the answer stay with the plain grey table: the cash book's accounts, Rates, and Sales over time's top and bottom items.
- **Sales and profit:** another grouping's rows go while the new grouping loads (grey under the new headings). This closes part A's known gap. On Sales over time, the top items keep their old order, dimmed, while another ranking loads: the rows are the same items.
- **Dashboard:**
  - The five tiles, the chart's title and legend and every panel's title show at once, with the figures grey from 250 ms.
  - Another period dims the old figures, with the bar and *Updating…*.
  - A failure shows `LoadError` ("The dashboard could not be loaded.").
  - `dashboard.loading` is gone.
  - The grey shows the profit tile and the donut panel even for someone without cost.view; the page is the owner's.
- **Bill details:**
  - The sheet's six labels and its line headings show at once, the values and the side panels grey.
  - *Print* is off until the bill is in.
  - Only a 404 says "No bill … in this shop"; any other failure shows `LoadError` with Try again (bug 2, test-first).
- **Goods receipt and purchase return:**
  - `FieldsSkeleton` (new in the kit) shows the form's labels at once with grey values.
  - The form and its buttons come with the document, so *Return*, *Amend* and *Cancel* are not there rather than off.
  - Only a 404 says "No such …"; any other failure shows `LoadError` (bug 2).
- **Tests:** `ui/testing/lists.ts` `findList` waits for a list's rows, since its table now shows before them. The dashboard tests wait until nothing is busy.

## Part D as built

- **API** (`apps/api/src/purchasing/lists.ts`):
  - `GET /purchasing/receipts` and `GET /purchasing/returns` take `preset` or `from`/`to` (*This month* by default, up to 92 days: more is 400 `range_too_long`), `q` (up to 80 characters; `%` and `_` are themselves), `status` (`draft`, `posted`, `cancelled`) and `supplier` (an id). A bad status or supplier is 400.
  - The answer keeps its `receipts` or `returns` and adds `money`, `from`, `to` and `total`. The 200 cap is gone.
  - *Posted* means posted and still standing. *Cancelled* means a cancellation replaced it. Each document is listed once, as it stands now (W2-33, W2-34), as before.
  - `format=csv` gives every listed row. Amounts are written from the integers, never through a float (rule 1).
- **The totals row** counts and totals the posted documents that stand. A draft isn't final, and a cancelled one is undone, so neither is in the total, though both are listed.
- **Screens** (`purchasing/PurchaseLists.tsx`):
  - One list serves both screens, on the report frame as Bills is.
  - *New goods receipt* and *New purchase return* are in the page's actions, as before.
  - The supplier choices come from the purchasing lookups. Without them, the list still works.
  - Dates are in the shop's format, day first (W2-29); before, they were the plain ISO date.
  - A failed load shows `LoadError` with Try again. Before, it showed an empty list.
  - `DocumentList` is gone.
  - The lists' filter hook (`useListFilters`) moves into the report frame, shared with Bills and Returns.
- **Tests:** `purchase-lists.int.test.ts` (API) and `PurchaseLists.test.tsx` (screens). The two `DocumentList` tests moved into the latter.

## Part C as built

- **Screens:** 32 in all, every back-office screen that still had its own fetch and "Loading…":
  - Lists: Items, Categories, Customers, Suppliers, Fitters, Staff, Counters, Adjustments, Transfers, Transfer needed, Accounts, Expense categories, Bank accounts, Payment methods, Periods, AI connections.
  - Records: an item, a customer, a supplier, a fitter, a person, an adjustment, a transfer, the stock card, a money document, a voucher.
  - Forms: a new item and an item's edit, Sales settings, Stock settings, Shop settings, the Connect page.
  - The goods receipt and return forms, which load their choices.
- **The kit** gains:
  - `loadState(...loads)`: several loads as one wait, one failure and one Try again.
  - `isMissing(failure)`: a 404, or a 400 (an id that isn't one).
  - `ListLoad`: a list's area. Grey rows, then the list, dimmed with the bar while it loads again, or the failure.
  - `RecordWait`: a record before it loads. The title is a grey bar and the labels show with grey values.
  - `FormWait`: a settings form before it loads. The labels show with grey values and there is no *Save*.
  - `TableSkeleton` and `LoadError` take `bare` (inside a panel). `FieldsSkeleton` takes `lines`.
- **Lists:** a plain grey table inside their panel, as this plan said; only the report lists draw their real headings (part B).
- **Searches and filters** keep the old rows, dimmed, with the bar and *Updating…*. This covers the Customers, Suppliers and Items search, the Transfers filter, the stock card's location and the Accounts date.
- **Not found** is only a 404 or a 400. Any other failure says *This item could not be loaded.* with Try again. Before, any failure was "not found", and Items said "No items" (bug 1).
- **The lookup hooks are loads.** The customer, fitter, purchasing, inventory and accounting lookups return a `Load`, so a failed lookup is a failure, not endless loading. The catalog's gives `{ lookups, load, reload }`. Staff gives a `state`.
- **Sales and Stock settings** start a new form from each saved state, keyed by the saved values. The old form stays while the next is read.
- **Counters** store when the devices were read with the answer (an `api` wrapper), so a draw stays pure.
- **A voucher's form** is split from its loader. A posted voucher still opens in the document view.
- **AI connections:**
  - The address shows at once.
  - The switch shows the server's answer to a change at once.
  - A failed load is the failure with Try again. Before, it was "You can't open AI connections".
- **Shop settings:** a failed load is the failure with Try again. Saving still says "only the owner" on a refusal.
- **The Connect page:** grey lines from 250 ms. A request that doesn't check out still says so.
- **Periods:** the lock dialog's checklist is grey lines while it loads.
- **Tests:** `screens.loading.test.tsx` checks the 32 screens, 3 checks each:
  - the title shows at once and turns grey from 250 ms, with no "Loading…" text;
  - a server error shows one failure, with Try again, which loads again;
  - a network error shows the failure too.

  The bug 1 test is in `catalog.test.tsx`.

## Not in this task

- Saving (buttons keep their spinner), *Load more*, and the POS.
- Caching answers between visits to a page, or a data-fetching library: not needed for one shop's back office now (D-153).
