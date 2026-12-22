# W2-55 Categories: add, rename, and add from the item form

| | |
|---|---|
| **Issue** | [#361](https://github.com/fahadhussain2/Cloud-ERP-and-POS-System/issues/361) |
| **Module** | catalog (`apps/backoffice/src/catalog`, `apps/api/src/catalog/routes.ts`, `packages/contracts/src/catalog.ts`, `packages/domain/src/catalog.ts`). **Not** `apps/pos` or `packages/ui` |
| **Status** | Accepted by the owner in chat (2026-12-22), with the mockup, its four choices and the answer below. D-166 |
| **Refs** | CAT-01, CAT-05; D-104 (amended here), D-127, D-136, D-153, D-156; W1-15 plan |
| **Mockup** | [Restyle canvas, page "Categories"](https://claude.ai/artifact/4TCNKN5Cu5JpYfDp6B5p5k#page-categories) (private to the owner) |
| **Size** | Small: one PR, this plan its first commit. No migration |

## The problem

The back office can't add a category, or correct a category's name. This was missed, not decided:

- The W1-15 plan gave the Categories screen "name, parent and the floor margin". Only the margin was built; adding was never mentioned, and never put out of scope.
- It didn't show, because every category came from the legacy import.

An item can't be saved without a category. After go-live (1 Jan 2027) nothing is imported from legacy any more, so a new kind of product would have to go into a wrong category.

## Design

### 1. The Categories screen

- **New category** (＋) at the top right, for whoever has `cat.item.edit`: the owner, managers and purchasers, who add items and brands today (owner answer 1).
- **A search** by code or name above the table (269 categories today), on the list already loaded.
- **The table:** Code, Name, Floor margin (text, no longer a box) and a pencil; the count as the totals row (`TableCount`), as on Customers.
- After a save the list loads again in place (D-153) and a toast says what happened.

### 2. One window for New and Edit

`CategoryDialog`, on the kit's `FormDialog`:

| Field | New | Edit |
|---|---|---|
| **Code** \* | Upper case; letters, digits and dashes, up to 10; not used by another category | Locked |
| **Name** \* | Up to 60; not another category's name | The same |
| **Floor margin** | 5 %; 0–100 with up to 2 decimals, or empty (no floor from cost) | The same |

- **The code never changes.** Item codes start with it (`ABEA` → `ABEA001`; so in all 14 categories checked), and the window says so.
- **Names are compared** without regard to upper and lower case or extra spaces. The shop's 269 names are all different today. The name is checked only when it changes, so a margin can always be saved.
- **The margin is the owner's** (`cat.price.edit`, D-104). Anyone else sees it greyed out, with "Only the owner changes the floor margin"; a category they add starts at 5 %.
- Problems show at their own field (D-127): "BLJT is already BALL JOINT."
- **No delete.** A wrong name is corrected with Edit.

### 3. Adding from the item form

- When the category search finds nothing, its list offers **＋ Add category "DASH CAMERA"**, as brands do.
- A category also needs a code, so this opens the same window with the name filled in. Once added, the category is picked. On Cancel, the typed text stays.
- `ListPicker` doesn't change: its `add` already returns a promise, which the window settles when it closes.
- **The window is rendered beside the item's `<form>`, not inside it.** React passes a submit up through portals, so inside the form, *Add category* would also save the item.

### 4. API

| Route | Change |
|---|---|
| `POST /api/catalog/categories` | **New.** `{ code, name, floorMarginBp? }`, needs `cat.item.edit`; answers 201 with `{ id, code, name }`. Sending a margin also needs `cat.price.edit` (403, as for a new item's prices); left out, it is 500 (5 %) |
| `PATCH /api/catalog/categories/:id` | Takes `name` and `floorMarginBp`, each optional, at least one. `name` needs `cat.item.edit`, the margin `cat.price.edit`. The row version is checked as today (409 `stale`) |

- **The rules live in `packages/domain`:** `categoryProblems` (code, name, margin) and the 5 % default as one constant. The window and the API use the same ones.
- **A refusal** is the item form's shape (400 `invalid`): every problem at its field, with the category that already has the code or name.
- **Two people at once:** adding and renaming take a per-shop advisory lock, so two categories can't get the same name. The code has its unique constraint too (`categories (tenant_id, code)`).
- **Floors are re-written only when the margin changes** (`writeFloors`, same transaction, as today). A rename touches no floor.
- **The return policy starts empty** (`{}`), so the shop's own return window applies.

### 5. What doesn't change

- **No migration.** `erp.categories` already has every column, forced RLS, sync and the audit log, so who added or renamed what is recorded.
- **No counter change.** Categories already sync to the counters. The item search there also matches a category's name, so it follows a new name after the next pull.
- **Reports** read the name through the category's id, so a new name shows in past periods too.

## Before go-live: the legacy import

The importer matches categories by code and is not changed. If it runs again before go-live:

- a category **that is also in legacy** gets its legacy name and the 5 % margin back;
- a category **added only here** stays;
- if the same code is later added in legacy, the import takes that category over, with legacy's name.

So before go-live, correct names in legacy too. The go-live checklist gets a line for this.

## Out of scope

Parent categories (the shop's list is flat, migration doc §3.2), deleting or merging categories, moving many items to another category at once, a category's own return policy, markup rules (CAT-06), and adding units.

## Tests (first)

- **Domain (`categoryProblems`):** no code, a bad code, an 11-character code, no name, a name over 60, a margin below 0, above 100 % and empty; the code comes back trimmed and upper case, the name trimmed with single spaces.
- **Integration (`catalog.int.test.ts`):**
  - the owner adds a category with a margin; a manager adds one without and it gets 5 %; a manager who sends a margin is refused (403), and so is someone without `cat.item.edit`;
  - a code or name already used is refused at its field, also in other letter case; another shop's code is free to use;
  - two adds at the same moment with one name: one is saved, the other refused;
  - a manager renames but can't change the margin; a stale row version is refused;
  - a rename leaves the floors as they were; the owner's margin change re-writes them (the test there today);
  - an item is saved in the new category; its first cost gives a floor of cost + 5 %;
  - a new and a renamed category both reach a counter's next pull.
- **Back office:** the search; New and Edit; the code locked; the margin greyed out for a manager; only what changed is sent; each refusal at its field. The test that types a margin into the row changes to the Edit window.
- **Item form:** nothing found → Add → the window has the name → the category is picked, **the item is not saved**, and what was typed is still there; Cancel keeps the typed text.
- **e2e (`product-pages.spec.ts`):** add a category from the item form, save the item in it, rename the category on its screen, and see the new name on the item's page.

## Verify

- `pnpm check`, `pnpm test:integration` and the full `pnpm e2e` locally before pushing.
- Screenshots of both screens (light, dark, phone width) beside the mockup.
- An empty diff for `apps/pos` and `packages/ui`.
- On staging, the owner adds a category, renames it, and adds one from a new item.

## Order

Failing tests → domain → contracts and API → window and Categories screen → item form → e2e → docs, all in one PR: D-166, the catalog README status, and the go-live checklist line.

## Risks

| Risk | Mitigation |
|---|---|
| *Add category* also saves the half-filled item | The window sits outside the item's form; a test checks that no item is sent |
| Near-duplicates, such as BRAKE PAD beside BRAKE PADS | The item form offers Add only when the search finds nothing; the Categories screen has a search |
| Many hands adding categories | Only the owner, managers and purchasers have `cat.item.edit`; the audit log records each one |
| A name corrected before go-live is lost at the next import | The checklist line: correct it in legacy too |

## Owner answer (2026-12-22)

1. **A purchaser may add and rename categories too**, as with items and brands: `cat.item.edit`, no new permission.

## As built

- **`categoryProblems` checks only the fields it is given**, so an edit never fails on what it leaves alone (a legacy code, for example).
- **A code or name in use is answered with the category that has it**: "BLJT is already BALL JOINT."
- **Every category save takes the shop's lock**, a margin change too, so two saves of one category can't both pass the row-version check.
- **Saving with nothing changed** closes the window and sends nothing.

## After the merge (owner, 2026-12-22, with a new mockup first)

- **The list is no wider than it needs:** the heading, the search, *New category* and the table share one 600 px column (option A, with the Name column made narrower). Not chosen: the full width in two columns.
- **Fewer explanations.** Gone from the window: "It can be picked for items…", "Short, as item codes start with it…" and "The counter's floor is the item's cost…". Gone from the page's heading: "The floor margin sets the counter's floor…".
- **A long name wraps on a phone**, so the margin and the pencil stay in sight.
- **Kept:** on Edit, why the code is locked and what a new name does; for anyone but the owner, that only the owner changes the margin.

## Differences from the mockup

- A code has up to **10** characters; the mockup's message said 20, which would leave no room for the item's number.
