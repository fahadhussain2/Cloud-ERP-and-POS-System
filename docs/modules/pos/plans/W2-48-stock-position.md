# W2-48 Stock position on the counter: one search, a table, and the cost price behind a key

| | |
|---|---|
| **Module** | pos (the counter), with sync (one new dataset), posting (keeps it), `packages/domain` (one permission), `packages/db` (migration 0034), the API (the sync source). **Not** the back office's screens, and the cash desk's own screen doesn't change |
| **Status** | Accepted by the owner (2026-12-12: #331 merged, "start implementation"), the three questions as recommended. Chosen on the mockup (2026-12-12, in chat): the screen, its columns and the answers under *What the owner agreed*. Part A merged (#332); part B in review, with the owner's layout changes of 2026-12-13 (below) |
| **Refs** | POS-02 (search), POS-03 (keyboard first); D-157 (proposed here); W1-27 and its owner answer of 2026-11-15 (*"no cost and no floor on the counter"*), which D-157 changes for the cost price; W1-15 (the back office's `cost.view`, unchanged); D-017 (the average cost), D-092 and W1-14 (`item_floors`, the pattern this follows), D-096 (additive contract fields), D-127 (the POS keeps its own big controls); CLAUDE.md rules 4, 5, 8, 9, 10 |
| **Depends on** | nothing |
| **Size** | about 2 days, in two PRs: **A** the server (the permission, the table kept by posting, the dataset: 1); **B** the counter (the local table, the screen, the e2e run: 1) |
| **Test-first** | Yes: each part's tests are committed before its code |
| **Mockup** | The private design canvas *POS stock position — mockup*: S1 the key on the counter, S3 the cost price hidden, S4 shown, S7 the fixed size with two results, S8 several vehicles (13 Dec). S2 (no cost column) and S6 (a letter code) were not chosen; S5 (offline) changes with this plan: the cost price works offline too |

## The problem

In the legacy system a salesman opens **Stock position**, searches an item and reads its stock, price and **cost price**, mostly to know how far they can bargain. The counter today shows the Shop and Godown stock and the price in the search results (W1-27), but never a cost: on 2026-11-15 the owner said *no cost on the counter*, and the cost never leaves the server.

The owner now wants the legacy screen back, with the cost price, for every salesman.

## What the owner agreed (12 Dec, in chat, on the mockup)

1. **One screen with its own search box and a table**, opened by a key from the counter. The salesman searches; the table filters.
2. **Columns:** Code · Item (the OEM number and the vehicle under the name) · Rack · **Stock in hand** · **Sale price** · **Cost price**. No Godown, Mechanic, Wholesale or Floor columns.
3. **Stock in hand is the Shop's quantity only**, not the Shop and the Godown together.
4. **Sale price is always the Retail price**, whatever tier the bill is on.
5. **Cost price is the last purchase price**, not the average cost.
6. **Every role sees the cost price**, every salesman included.
7. **The cost price is hidden until `C` is pressed.**

## The owner's changes on 13 Dec (in chat, on the mockup)

Asked after seeing part B's first build; the mockup was redrawn first (S3, S4, S5, S7, S8) and these replace the matching points below.

1. **The screen fills the window less a small margin**, as the mockup.
2. **Its size is fixed:** it never grows or shrinks with the results; only the table scrolls.
3. **No line under the table:** no *Last bought* date and no *Not bought yet* (so question 2 falls away).
4. **No buttons** (no *Add to bill*, *Cancel* or *Close*): the bottom is a key bar in the counter's style, in this order: **STOCK POSITION · `F2` Search · `↑ ↓` Select · `Enter` Add to bill · `C` Show cost (Hide cost while shown) · `Esc` Close**. No help line under the title.
5. **Seven more columns**, all from the counter's own copy of the catalog: **Part number** (the first OEM number, the primary one if marked) · **Brand** · **Category** · **Size** (the item's size, `items.variant`, D-137) · **Unit** (its code) · **Origin** · **Vehicle fitment**. The columns are now: Code · Item · Part number · Brand · Category · Size · Unit · Origin · Vehicle fitment · Rack · Stock in hand · Sale price · Cost price. The Item cell is the name only. Long text is cut with … on one line, so every row has the same height.
6. **Several vehicles:** a row shows the first vehicle and a **+N** chip for the others; the selected row lists every vehicle, one per line (only that row grows).
7. **The count of items found**, as plain text, right of the search box: *8 items found*.
8. **The table is framed:** a border with rounded corners, the header on a grey band, a line between rows.

## What the staff see

- **`Alt+I` opens Stock position** from the search or the bill lines (question 1: `Alt+S` already opens the counter's health page everywhere, POS spec §11). It nearly fills the screen, over the counter, at the counter's own sizes (D-127).
- **It opens with the counter's search text** already in its box and the counter's selected item highlighted; from a bill line it opens on that line's item. The salesman types to change the search; the table follows, as the counter's results do.
- **The same search as the counter:** words in any order, code, OEM number, vehicle and year, at most 50 results, the same order. An empty box shows the hint, as the counter does.
- **The table:** Code · Item · Rack · Stock in hand · Sale price · Cost price.
  - **Stock in hand** is the number the counter's search shows for the Shop today (the pulled balance less this counter's own bills not yet in it, W1-27). **0 is grey, below zero red.** Fractions only for units that allow them.
  - **Sale price** is the price in the shop's **default tier** (Retail at Delux). *No price* when the item has none.
  - **Cost price** shows `•••` until **`C`** is pressed in the table (after `↑ ↓`; in the search box `C` is a letter). `C` shows the whole column; it **hides again after 10 seconds**, on `C` again, or when the screen closes. An item never bought shows **—**.
- **Under the table:** nothing (13 Dec, change 3). The average cost and the supplier stay in the back office.
- **Keys:** `↑ ↓` select · `Enter` adds the selected item to the bill (at the bill's tier, as from the counter's search) and closes · `C` show or hide the cost price · `F2` back to the search box · `Esc` closes. The key bar shows them.
- **A person without the permission** (a custom role it is taken from later) sees no Cost price column, and `C` does nothing.
- **Offline, everything works:** stock, prices and the cost price all come from the counter's own copy.
- **Information only:** nothing here changes a price, the floor or any approval.

## Where the cost price comes from

| Choice | Why |
|---|---|
| **A new synced table `erp.item_cost_prices`**: `tenant_id, item_id, cost_price, bought_at, updated_at` plus the sync columns (`bought_at` a timestamp, shown on the counter as its date in the shop's time zone). One row per item with a known last purchase price. `erp.enable_tenant_rls` and `erp.enable_sync`, as `item_floors` | The counter needs the cost price offline (answer 6 makes it everyone's anyway). `item_costs` stays off the counter: it holds the average, which only the back office shows. The existing test that `item_costs` is an *unknown dataset* stays |
| **Kept by posting, right after the statement that keeps `item_costs.last_cost`, copied from it** (`packages/posting/src/db/write.ts`): written when the last purchase changes, so an amended or cancelled receipt (W2-31) and the opening's last purchase (D-103, W2-38) give it the same value as `last_cost` | One source of truth: the counter's cost price always equals the back office's last purchase price |
| **Rebuild, wipe and delete-shop treat it as `item_floors`** (mark all deleted, write again from the replay; rule 4) | It is derived and rebuildable like every ledger-kept table |
| **A new pulled dataset `item_cost_prices`**: `item_id, cost_price, bought_at, row_version, deleted_at`, by `xid8` cursor (rule 8), to every enrolled counter. Its own group (`COST_DATASETS`): served from part A, added to what counters pull with part B's local table, since a counter ignores a dataset it has no table for while its cursor moves on | The same path as `item_floors`; a test fails on any other column |
| **The counter's local schema 19** adds one table (rule 9: tables added only, the database never dropped) | The dataset starts from the beginning on the next pull: about 16,000 small rows for Delux, a few seconds |

## Who may see it

| Choice | Why |
|---|---|
| **A new permission `pos.cost.view`**, *See the cost price on the counter*, in **every role template**; migration 0034 adds it to every existing role of every shop (the owner's `*` already covers it) | Answer 6. A counter-only switch: the owner can later take it from one role without touching the back office |
| **The back office's `cost.view` doesn't change** (costs, profit and stock value in the back office and its reports: owner, manager, purchaser, accountant) | Salesmen and cashiers still don't see the average, profit or stock value |
| **The counter checks the person who unlocked it** (their role's permissions, already on the counter for approvals) | Per person, offline |

## Scope

- **In:**
  - **Part A, the server:** `packages/domain` (`pos.cost.view`, every template); migration 0034 (the table, RLS, sync, the permission on every role); `packages/db/src/schema.ts`; `packages/posting` (write, rebuild, wipe, delete-shop); `packages/contracts` (the dataset's columns); `apps/api` (the sync source). The back office's role editor lists no permission names, so it doesn't change.
  - **Part B, the counter:** local schema 19; the pull; the screen (`apps/pos/src/screens/StockPositionDialog.tsx`) reusing the counter's search; `Alt+I` on the counter and in its key bar; i18n keys (en); logical CSS.
  - **Docs:** POS spec §11 (the key) and a new §20 (the screen); sync spec §3 (the dataset); data model (the table); PRD §4 roles (*the cost price on the counter*); D-157; the W2-48 status in the POS README.
- **Out:**
  - Godown, Mechanic, Wholesale and Floor columns (answers 2, 3).
  - The average cost, margin or supplier on the counter.
  - A letter code for the cost (mockup S6, not chosen).
  - The cash desk's own screen (its selling screen is the counter's, so it gets the key there).
  - Printing or exporting the table.

## Tests written first

- **Part A:**
  - **Unit** (`packages/domain`): `pos.cost.view` is in every role template, `cost.view` unchanged; the reviewed role matrix updated.
  - **Integration:**
    - posting a goods receipt writes the item's cost price; after amendments and cancellations, the opening and a rebuild, every item's cost price equals `item_costs.last_cost` and `last_receipt_at` (none missing, none extra);
    - the wipe marks them deleted; delete-shop counts them as books left;
    - the `item_cost_prices` dataset gives exactly `item_id, cost_price, bought_at, row_version, deleted_at`, only this shop's rows (RLS), and a changed price in the next pull from the old cursor;
    - `item_costs` is still an unknown dataset;
    - after migration 0034 every existing role has `pos.cost.view`.
  - **Schema test:** `schema.ts` matches the migration.
- **Part B:**
  - **Unit** (`apps/pos`):
    - the pull stores and replaces cost prices by item;
    - the screen opens with the counter's search text and selected item;
    - its results equal the counter's search for the same text;
    - Stock in hand equals the counter's Shop number, own unsynced bills included;
    - Sale price is the default tier's on a Mechanic bill;
    - the cost price is hidden, `C` shows it, it hides after 10 s and on close;
    - without the permission there is no column and `C` does nothing;
    - — for an item never bought;
    - (13 Dec) the seven new columns from the catalog; the first vehicle and +N, every vehicle on the selected row; the count beside the search box; no *Last bought* line, no help line and no buttons, but the key bar in the agreed order;
    - `Enter` adds the item at the bill's tier and closes; `Esc` closes.
  - **e2e** (`e2e/sync.spec.ts`, the first counter flow after `purchasing.spec`'s receipts): a salesman presses `Alt+I`, presses `C` and reads the cost price of an item received in an earlier flow, then `Enter` adds it to the bill.

## Verify

1. `pnpm check`, `pnpm test:integration` and `pnpm e2e`, with their output shown, for each part.
2. **On staging, by the owner:**
   - on a counter in the `demo` shop, open Stock position and search;
   - compare Stock in hand and the cost price with the item in the back office (Shop quantity, last purchase price);
   - press `C`, wait 10 s;
   - receive the item at a new price in the back office and see the counter's cost price change after its next pull;
   - unplug the network and open it again.

## Questions for you

1. **The key is `Alt+I`?** `Alt+S` already opens the counter's health page on every screen (W1-07). *Recommended: `Alt+I` (item); free on the counter and in the browser.*
2. **Under the table, only the selected item's *Last bought* date?** *Recommended: yes. The average cost and the supplier stay in the back office.*
3. **The cost price is kept on every counter PC** so it works offline. Anyone who can open the browser's tools on a counter can read all of them, whatever their role. *Recommended: yes, since every role sees it (answer 6).* If you later take the permission from a role, the numbers still sit on the PC: only the screen hides them.

## Risks

| Risk | Mitigation |
|---|---|
| Costs on every shop PC | Answer 6 and question 3; the average, profit and stock value never leave the server |
| The cost price and the back office's last purchase price disagree | Written by the same posting statement; an integration test compares them after amend and cancel |
| `C` is typed into the search box | `C` reveals only while the table has the focus (after `↑ ↓`); in the search box it types. The key bar says so |
| A new dataset on every counter on the release day | About 16,000 small rows, paged and resumable; no snapshot needed |
| This reverses the owner's 15 Nov answer to W1-27 | D-157 records it, and W1-27's plan and the POS spec point to it |
