# W2-24 Item pages: a page to read the item, one Save, every field on a new item, Deactivate

| | |
|---|---|
| **Issue** | #256 |
| **Module** | catalog: the catalog API and the back office's item screens; **not** `apps/pos` or `packages/ui` |
| **Status** | Accepted by the owner (2026-12-03), questions 1–3 as recommended; D-136 |
| **Refs** | CAT-01…CAT-05, CAT-07; [W1-15 plan](W1-15-catalog-maintenance.md) (D-104); D-127 (the back office's own controls, owner answer 6: problems at the field, outcomes in a toast); rule 3 (nothing finalized is deleted) |
| **Mockup** | The "Item" page of the back-office canvas (approved by the owner, 2026-12-03) |
| **Depends on** | nothing |
| **Size** | about 3 days, in two parts (A: the API, about 1 day; B: the screens, about 2 days) |
| **Test-first** | Tests before the code, in each part |

## The problem

The owner's review of the item screens (2026-12-03):

1. **Too many buttons.** The item screen has four Save buttons (details, numbers, vehicles, prices) and five Add buttons (brand, origin, make, a number, a vehicle).
2. **No page to read an item.** Clicking an item opens a form. Most visits are look-ups (price, stock, vehicles), so you read through input boxes, and a stray key edits the item.
3. **No visible way to deactivate.** The status is a dropdown in the middle of the details form.
4. **New item is thin.** It asks for code, name, category, unit and prices; everything else only after saving and opening the item again. W1-15 kept it small because items were still kept in the legacy app until go-live (D-104), which is no longer the reason to keep it.
5. **The fields aren't organized.** One grid of 13 mixed fields; the vehicle rows have no column headings, only hidden labels.

**And a bug.** Every part's save moves the item's row version on (`touchItem`, [routes.ts](../../../../apps/api/src/catalog/routes.ts)), and every part of the screen is keyed by that version ([ItemScreen.tsx](../../../../apps/backoffice/src/catalog/ItemScreen.tsx)). So saving one part rebuilds the others, and what was typed in them but not saved is lost without a word. Example: change the name and the Retail price, press *Save details*: the price is back to what it was.

W1-15 chose one save per part "so a price change doesn't wait for a name check". With every problem shown at its own field (owner answer 6 to W2-12), that reason no longer holds, and the bug outweighs it.

## Design

### 1. The item page (read only)

Clicking an item in the list opens `#/catalog/items/<id>`, now a page to read:

- **Head:** the code, the name, the status chip; under them category, brand, origin, unit and *Last changed by …*. Buttons: *Print label* (the label screen with this item, W1-17), *Deactivate* (or *Make active again*), *Edit*.
- **Four boxes at the top:**
  - *Retail price*, with Mechanic and Wholesale under it (each tier the shop has);
  - *Counter floor*, with where it comes from (the item's own, cost + the category's margin, or the list price; as `floorFrom` says today);
  - *In stock*: the total in the item's unit with its Out/Low/OK level, Shop and Godown under it, and a link to the stock card (W1-18, only for those who may open it, as on the list);
  - *Average cost*, with the last purchase, the stock value and the last supplier and date. Only with `cost.view`; without it the row has three boxes.
- **Below:** *Details* (every other field, a dash when empty), *Barcodes and part numbers* (Kind, Number; the item's own code marked as such), *Fits these vehicles* (Make, Model, Years, Note), and *Price history* beside them, newest first.
- **An item that isn't active** shows a line at the top: *Dormant (or Discontinued) since 3 Dec 2026, by Owner*, what that means, and *Make active again*. The date and who come from the audit log's last status change of the item (`erp.audit_log`, no new column); for an item imported as dormant there is none, and the line leaves them out.
- Who sees the page: as today, anyone with `cat.item.edit` or `cat.price.edit`. *Edit* shows for both; *Deactivate* and *Print label* only with `cat.item.edit` and `cat.label.print`.

### 2. Edit: its own page, one Save

*Edit* opens `#/catalog/items/<id>/edit`:

- **Six sections**, each a panel with its title and one line on the start side, the fields on the other:
  - *Basics*: code (locked, "On labels and bills, so it can't change"), name, category, brand, unit;
  - *Description*: position or size, spec, origin;
  - *Stock and reorder*: bin location, default supplier, min and max quantity, *Leave out of reorder lists*;
  - *Prices and floor*: each tier and the item's own floor, with average cost, last purchase and the counter floor beside them (cost only with `cost.view`). A price that goes down asks why and for a note, as today (`priceChange`). Without `cat.price.edit` the section is read-only with "Only the owner changes prices", as today;
  - *Barcodes and part numbers*: a table with *Kind* and *Number* headings; the barcode that is the item's code stays locked;
  - *Fits these vehicles*: a table with *Make*, *Model*, *From year*, *To year*, *Note* headings.
- **Status leaves the form.** It changes only by *Deactivate* / *Make active again* on the item page.
- **One Save**, with *Cancel*, in a bar fixed to the bottom of the window (as on goods receipts, W2-16), with *Unsaved changes* once anything is changed.
  - Everything goes in one request and one transaction, with the row version read when the page opened.
  - Every problem shows at its own field at once and focus goes to the first (owner answer 6), wherever it is on the page: a missing category, a barcode another item has, a year that isn't one.
  - Saved: the toast *BPAD007 saved.* and back to the item page.
  - Stale: the toast *Changed by X at …; reload*, as today, and **nothing typed is lost**: the page keeps what you typed.
- **Leaving with unsaved changes** (Cancel, the back link, the menu, closing the tab) asks *Discard your changes?* first (question 1).
- **Brand, origin and vehicle make** are searched lists, as now. When the search finds nothing, the list's last line is *+ Add brand "VALEO"*: it adds the name and picks it. The three *Add …* buttons under the fields go.

### 3. New item: the same form, every field

*New item* (`#/catalog/new`) is the same form with the same six sections:

- *Code* can be typed: "Letters, digits and dashes. It becomes the barcode and can't change later."
- The barcode row shows the code as typed, as the item's own barcode (added by the server, as today).
- Mechanic and Wholesale are proposed from Retail, until typed over (as today, PRD Q1).
- Without `cat.price.edit` the prices section says "The owner sets the prices after you save", as today.
- Buttons: *Cancel*, *Create and add another* (saves, then an empty form with the same category, brand, unit and supplier kept), *Create item* (saves, then the item page).
- Only code, name, category and unit are needed, marked `*`.

### 4. Deactivate

*Deactivate* on the item page opens a dialog (the mockup's):

- *Deactivate BPAD007?* "Nothing is deleted: its bills, stock and price history stay. You can make it active again at any time."
- Two choices: *Dormant* ("Not selling now. We may stock it again.") or *Discontinued* ("We won't stock it again. It leaves the reorder lists.").
- "At the counter: it still shows in search, after active items, and can still be sold." **The owner decided (2026-12-03) that a deactivated item keeps selling, as today**: nothing changes at the counter.
- *Make active again* asks nothing.
- Items are still never deleted (W1-15, rule 3).

### 5. The API

- **`PUT /api/catalog/items/:id`, the whole item** in one transaction: `{ rowVersion, details, identifiers, vehicles, prices? }`.
  - `details` = today's item fields without `status`.
  - `identifiers` and `vehicles` = today's lists.
  - `prices` = today's `{ tiers, floor, reason, note }`, only with `cat.price.edit` (403 otherwise, as today). The form sends it only when a price changed, so a manager's save never touches prices.
  - The row version is checked once and moves on once.
  - The checks are today's (`itemProblems`, `catalogCodeProblems`, `barcode_taken`, `priceChange`). They run **all together**, and each problem says where it is (`{ code, at }`, e.g. `at: 'identifiers.2'`, `'vehicles.0.yearFrom'`, `'prices.RETAIL'`), so the form can mark the field.
  - A price history row per changed price, as today.
- **`PUT /api/catalog/items/:id/status`**: `{ rowVersion, status }`, with `cat.item.edit`. Recorded in the audit log as every item change is.
- **`POST /api/catalog/items`** also takes `identifiers` and `vehicles` (it already takes every other field), with the same checks, and reports problems the same way.
- **`GET /api/catalog/items/:id`** adds:
  - `stock`: per location (Shop, Godown) and total, and the level, from the same query as the list (W1-26);
  - `value` with `cost.view`;
  - `statusSince`: `{ at, by } | null` from the audit log.
- **The four part routes go** (`PATCH /items/:id`, `PUT /items/:id/identifiers`, `/vehicles`, `/prices`): only these screens call them. Their tests move to the new route, rule by rule, so no check is lost.
- **The counter is untouched.** Items still reach it through the change feed as today; the item rows and their columns don't change, so there is no migration.

## Tests

**Part A, the API (`catalog.int.test.ts`):**

- One save changes details, numbers, vehicles and prices together, with one new row version and a history row per changed price.
- A stale row version refuses the whole save and changes nothing (who and when in the answer, as today).
- Problems in several sections come back together, each with its place; nothing is saved.
- A manager's save without `prices` succeeds; with `prices` it is a 403, as today.
- Every check of the four old routes, ported:
  - `itemProblems` on the details;
  - `catalogCodeProblems`: `code_barcode_missing` (the item's own barcode stays), `duplicate`, `value_required`, `tag_empty`, `year_out_of_range`, `year_range`;
  - `barcode_taken` (another item has it);
  - `priceChange` (a price going down needs a reason).
- Status: dormant, discontinued and back to active; a stale version is refused; a salesman (no `cat.item.edit`) is refused; the audit log gives `statusSince`.
- Create with numbers and vehicles; a taken barcode among them refuses the item.
- The detail's stock per location and level match the list's for the same item; `value` only with `cost.view`.

**The bug, first (Part B, `catalog.test.tsx`):** a failing test, committed and locked (`node .claude/hooks/bugfix-lock.mjs lock …`) before any screen code: *change the name and the Retail price, press Save: one request carries both*. It fails today (no single Save; the price is lost) and must pass unchanged.

**Part B, the screens (`catalog.test.tsx`):**

- The item page:
  - shows the four boxes, the details, the numbers, the vehicles and the history, and no input box;
  - the cost box and the value only with `cost.view`; the stock card link only with its permission;
  - *Edit* opens the edit page;
  - an inactive item shows its line with since and by, and *Make active again*.
- Edit:
  - the six sections, the column headings;
  - problems from the API marked at their fields with focus on the first;
  - a stale save keeps what was typed;
  - a price going down asks why;
  - the prices section is read-only for a manager, and the request then has no `prices`.
- *Unsaved changes* appears after a change; Cancel with changes asks first; Cancel without changes doesn't.
- *+ Add brand "…"* appears only when the search finds nothing, adds it and picks it.
- New item:
  - every section;
  - Mechanic and Wholesale proposed;
  - numbers and vehicles sent with the item;
  - *Create and add another* clears the form but keeps category, brand, unit and supplier.
- Deactivate: the dialog's two choices and its counter line; sends the status with the row version; *Make active again* asks nothing.

**e2e (new, `e2e/catalog.spec.ts`):** add an item with a number and a vehicle → its page shows them → Edit, change the name and a price (with a reason) → Save → the page shows both and the price history has the change → Deactivate as dormant → the line shows → Make active again.

## Verify

- `pnpm check`;
- the integration tests;
- `pnpm e2e` (`pos-look` in CI);
- `git diff --name-only origin/staging...HEAD -- apps/pos packages/ui` shown **empty** (D-127).

## Order

**Part A (one PR):**

1. Tests.
2. The contracts (one save request, the status request, problems with their place, the detail's stock).
3. The routes; the four old ones removed once the screens no longer call them (in Part B's PR, so Part A ships alone).

**Part B (one PR):**

1. The bug test, locked.
2. The screen tests.
3. The shared item form (edit and new).
4. The item page.
5. The dialog.
6. The pickers' *+ Add*.
7. The old part routes and their screen code removed.
8. e2e.
9. Docs:
   - as-built notes under D-136;
   - the catalog README's status;
   - "as built" notes here.

Each part: one branch off `staging`.

## Questions for the owner

The owner accepted every recommendation (2026-12-03).

1. **Leaving with unsaved changes:** ask *Discard your changes?* first? **Recommended: yes**, on the edit and new item pages only.
2. **After Save:** back to the item page, or stay on the edit page? **Recommended: back to the item page**, so you see the item as saved; *Create and add another* stays on the form.
3. **The item page for people who may not edit items** (a cashier, a salesman): today they can't open an item in the back office at all. **Recommended: no change now**; if wanted, a later task, with prices and cost shown by permission.

## Out of scope

- Any change at the counter: a deactivated item keeps selling (owner, 2026-12-03).
- Deleting an item (rule 3).
- Changing an item's code (W1-15).
- Images of items, CSV import and export (CAT-09, its own task).
- The items list itself (W1-26), apart from opening the new item page.

## As built

**Part A (the API):**

- **One check, in the domain.** `itemSaveCheck` (`packages/domain`, golden file `item-save-check.json`) runs today's three checks together and gives each problem its place. The API uses it now; Part B's form can run the same check before it sends.
- **`code_taken` and `barcode_taken` are problems too**, at `code` or `identifiers.<row>` (`barcode_taken` says which item has it). They come in the same 400 `invalid` answer as the rest, not a 409 of their own. POST answers this way too. The old part routes answer as before until Part B removes them.
- **A save never fails on the item's code.** The code can't change, so a problem with an imported code is not the save's to fix.
- **The value is `cost.value`**, inside `cost`, which only comes with `cost.view`.
- **The back office's `catalogRefusal`** reads the new `{ code, at }` problems, so today's new-item screen keeps working until Part B. That is the only back-office change in Part A.

**Part B (the screens):**

- **Two files.** `catalog/ItemPage.tsx` is the page; `catalog/ItemForm.tsx` holds the one form for Edit (`#/catalog/items/<id>/edit`) and New item. The old `ItemScreen.tsx` and `NewItemScreen.tsx` are gone.
- **The form checks before it sends**, with the same `itemSaveCheck` the API runs. Each problem shows at its field, and the cursor goes to the first one. A stale save, or a problem with no field, shows in a toast and keeps what was typed.
- **Prices go only when they changed and the person may price.** A manager's save sends none (D-136's trade-off).
- **New item's first number row is the item's code**, shown as typed and locked. The form doesn't send it; the server adds it, as before. A problem with it shows at the code. The item's own floor is set on Edit only; a new item's floor comes from cost or Retail until then.
- **Leaving with unsaved changes:** a link or Cancel asks *Discard your changes?*. Closing or reloading the tab gets the browser's own leave prompt.
- **+ Add** in the brand, origin and make lists, for whoever may edit items.
- **Removed:** the four part routes (`PATCH /catalog/items/:id`, `PUT …/identifiers`, `…/vehicles`, `…/prices`), their contracts, and the words only the old screens used. Their integration tests now go through the one Save, and a test checks the routes answer 404.
- **The e2e flow is `e2e/product-pages.spec.ts`**, not `catalog.spec.ts`. The flows run in file-name order, and this one must come after `counter.spec`, which sets the owner's password, and after `pos-look.spec`, whose picture of the counter shows how many items it has. The item it adds made that 9, not 8, so the picture differed (CI, 2026-12-04). `counter.spec`'s price change and new item now go through Edit and the new form.

## Decision

[D-136](../../../06-DECISION-LOG.md) (accepted with this plan).
