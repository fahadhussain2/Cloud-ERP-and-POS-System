# W2-25 Size: picked from a list, and a list of sizes for the import cleanup

| | |
|---|---|
| **Issue** | #262 |
| **Module** | catalog: the catalog API's lookups, the back office's item form and page, and `tools/legacy-import`; **not** `apps/pos` or `packages/ui` |
| **Status** | Accepted by the owner (2026-12-04), question 1 as recommended; D-137 |
| **Refs** | D-136 (the item form), D-127 (no POS change), migration doc §3.2 (`INV_Size` → `items.variant`) and §7 (cleanup reports), D-085 (the importer reports, the owner decides) |
| **Depends on** | nothing |
| **Size** | about half a day |
| **Test-first** | Tests before the code |

## The problem

The owner, 2026-12-04:

- The item's size (R/H, L/H, FRONT, REAR, SET…) is a free text box labelled *Position or size*.
- Typed by hand, the same size can be written several ways ("R/H", "RH", "RIGHT"). Then search and reports treat them as different.
- In the legacy app, Size was picked from a list (`INV_Size`, 74 values). The real catalog uses 68 different sizes across 18,918 items (`erp_dev`, 2026-12-04).

## Design

### 1. The Size field: a dropdown that stores text (owner, option 1)

- **The label becomes *Size*** on the edit page, New item and the item page.
- **The box works like Origin:** type to search the sizes already in use, ↑ ↓ and Enter, or *+ Add size "…"* for a new one. A new size is used by this item only until it is saved; after that it is in the list for everyone.
- **It stays text in `items.variant`.** There is no sizes table, so no migration, no change to how items sync and no POS change: the counter shows the size after the name, as today (owner: no separate list, no major change).
- **Empty is allowed**, as now. The size can be cleared.
- **An item keeps its size** even if no other item uses it.

### 2. Where the list comes from

`GET /api/catalog/lookups` adds `sizes`: the distinct sizes on the shop's items (any status), trimmed, sorted, without empty ones. One query, inside `withTenant` as the rest.

### 3. The sizes list for the import cleanup

- **A new report, `catalog/sizes.csv`:** every legacy size, how many items use it, and up to five item codes as examples. It is sorted by name, so near-duplicates sit next to each other.
- **`sizeNames` in the mapping file** (like `brandNames` and `originNames`): a legacy size → the size to use, e.g. `"RH": "R/H"`. It is re-applied on every run. The importer still never merges by itself (D-085): the owner fills in `sizeNames` after reviewing the report.
- The report shows sizes **after** `sizeNames`, with the legacy spelling alongside, so a second run shows the merge took.

## Tests

**API (`catalog.int.test.ts`):** `lookups.sizes` lists each size once, sorted, without empty ones, and only the shop's own (RLS).

**Back office (`catalog.test.tsx`):**

- The field is labelled *Size*, on the form and on the item page.
- Typing "fr" offers FRONT; picking it sends `details.variant: 'FRONT'`.
- *+ Add size "UPPER"* sends `variant: 'UPPER'`.
- Clearing it sends `variant: null`.
- An item whose size is in no other item still shows it.

**Importer:**

- `sizeNames` is read from the mapping file (`mapping.test.ts`).
- A golden case: a renamed size goes to the item, and the sizes report counts per size after renames (`golden/transform/size.json`).

**e2e (`product-pages.spec.ts`):** the new item picks a size, and its page shows it.

## Verify

- `pnpm check`;
- `pnpm test:integration`;
- `pnpm e2e` (`pos-look` in CI);
- `git diff --name-only origin/staging...HEAD -- apps/pos packages/ui`: empty.

## Order

One PR:

1. Tests.
2. The lookups contract and query.
3. The form and the page.
4. The importer's `sizeNames` and report.
5. Docs:
   - D-137 as built;
   - migration doc §3.2 (`sizeNames`) and §7 (the sizes report);
   - the catalog README's status;
   - "as built" here.

## Questions for the owner

The owner accepted the recommendation (2026-12-04).

1. **Which sizes the dropdown offers:** only sizes in use, or also legacy sizes no item uses? **Recommended: only sizes in use.** The legacy list isn't imported as a table, and an unused size is one click to add.

## Out of scope

- A sizes table or screen (owner: option 1).
- Any change at the counter.
- Changing sizes already on items, other than through `sizeNames` at import.
- A Size column or filter on the items list.

## As built

- **The list is `lookups.sizes`, a list of strings.** `GET /api/catalog/lookups` reads `DISTINCT btrim(variant)` from the shop's items that aren't deleted, any status, empty ones left out, sorted. It runs inside `withTenant`, as the rest.
- **The form's Size box is the same `ListPicker` as Origin.** A size is its own id. The item's own size is added to the list when no other item has it, so it shows and saves unchanged.
- **+ Add size "…" sends nothing by itself**, unlike a brand or origin: the size goes with the item on Save. It is offered to whoever may edit items, as for Origin.
- **The label is *Size*** on the form and on the item page (`catalog.fields.variant`). The field is still `variant` in the API and the database.
- **The importer:** `sizeName` (`rules.ts`, golden file `size.json`) applies the mapping's `sizeNames`, then keeps the size as written. `sizeNames` is optional in the mapping file, and `mapping/delux.json` starts with none.
- **`catalog/sizes.csv` has one line per legacy spelling:** the size after `sizeNames`, the legacy spelling, the item count and up to five item codes. Sizes no item has are listed too, with 0; empty-like ones (`None`) aren't. Sorted by size, then spelling.
- **Nothing changed in `apps/pos` or `packages/ui`.**

## Decision

[D-137](../../../06-DECISION-LOG.md).
