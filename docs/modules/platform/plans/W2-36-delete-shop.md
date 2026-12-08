# W2-36 Delete a shop that never went live

| | |
|---|---|
| **Module** | platform (`erp-tenant`, `apps/api/src/tenant-admin.ts`), with `packages/posting/src/db/` next to the pilot wipe |
| **Status** | Accepted by the owner (2026-12-08, in chat, PR #296), with the shop's audit log deleted along with it |
| **Refs** | D-101 and D-123 (the pilot wipe), D-083 (`erp-tenant`), D-078 (tables and RLS), rule 5; D-147 |
| **Depends on** | nothing |
| **Size** | about 1 day: the action ½, tests ¼, the command, docs and release ¼ |
| **Test-first** | new behaviour: its integration tests are committed first, failing |

## Why

The owner restarts the pilot on 9 Dec under a new shop code, `dcac` (Delux City Auto Corner). A shop's code can't change (`tenant_directory.code` is its key, and the app role can't update it). On 8 Dec the owner ran `wipe-pilot prod delux`: the bills, documents, ledgers and counters are gone, but by design (D-101) the catalog, parties, staff and settings stay. The owner wants `delux` gone completely, so nothing of it is left on production, and there is no tool for that.

## What changes

A new command, for a shop that **never went live**:

```
ssh -t admin@<server> sudo erp-tenant delete-shop <env> <shop>
```

- **Asks for `delete <shop>`** typed in full (the code is in the command too). Anything else changes nothing. *(Built: one prompt, not two: the typed phrase already repeats the code.)*
- **Refused:**
  - once the shop is live (`tenants.go_live_at`, set by `erp-tenant go-live`): a live shop's books are kept, whatever happens;
  - while the shop has **any document or ledger row** (any table the pilot wipe empties, `WIPED_TABLES`, plus a non-zero balance): run `wipe-pilot` first. That reuses the wipe's own guards (no unsynced counter, rule 9), and keeps the two steps easy to check: the wipe removes the books, this removes what's left;
  - while any of its counters is not deleted (after a wipe, none is).
- **Removes every row of the shop from every table**, as `erp_owner`, in **one transaction**: the masters (items, identifiers, vehicle tags, prices and their history, categories, brands, origins, units, parties), staff, roles, PINs, sessions, settings, branches and locations, accounts, banks and payment methods, counters (rows, tokens, codes), the AI connector's rows, the shop's audit log, its `tenant_directory` entry and its `tenants` row. Nothing of another shop is touched (every statement is `WHERE tenant_id = $1`, and the test proves it).
- **Which tables:** found at run time from the database itself: every table in schema `erp` with a `tenant_id` column, plus `tenants` by `id`. So a table added later is removed too, with no list to forget. They are deleted children first, in the order of their foreign keys (read from `pg_constraint`); tables that point at each other are removed together by one statement.
- **The triggers that refuse deletes** (`refuse_delete` on synced tables, `guard_posted`, the audit log's append-only trigger) are switched off **for this transaction only**, as the wipe does, and switched back on before the commit.
- **The code is free again** afterwards: `erp-tenant setup <env> <shop>` could create a new shop under it (not planned for `delux`).
- **The record:** the shop's own audit log goes with it (its `tenant_id` must point at a shop that exists). The command prints a report (rows removed per table, the shop's id and code, the time) in the terminal. The owner pastes the counts (no names) into the decision log's entry.
- **Backups:** the nightly backups and point-in-time recovery still hold the shop until they age out (infra README → Backups). Nothing is done about that: a deleted shop can be restored from them if it ever had to be.
- **Staging too:** the same command clears test shops there that are no longer needed.

## What doesn't change

- The pilot wipe, setup, go-live, the importer, the apps and the POS (zero UI change).
- *(Built: one small migration, 0031: forced RLS applies to the owner, and the login directory had no delete policy, so its entry could not be removed. The policy deletes only the current shop's entry; `erp_app` still has no DELETE on it.)*

## Alternatives

- **Hard-code a table list** like the wipe: a new table would be left behind unless someone remembers it. The wipe needs its list (it decides what stays); deleting a shop doesn't.
- **Delete without the wipe first:** one command, but it would need the wipe's guards copied, and a typo in the shop code would cost a shop's books in one step instead of two.
- **Keep `delux` and start the pilot on it again:** the owner wants the new code.
- **`ON DELETE CASCADE` foreign keys:** a migration on 41 foreign keys, and any delete of a `tenants` row would then cascade silently, in every environment.

## Steps

1. **Tests first, failing** (`apps/api/src/delete-shop.int.test.ts`, against the integration database):
   - two shops set up from a spec, the first with masters, staff, a role, a counter (deleted by a wipe), a price history row and audit rows; after `deleteShop` every `erp` table has **no row** of the first shop, and the second shop's row counts are **unchanged**;
   - refused, with nothing changed, when the shop is live; when it still has a document (a posted opening, a bill); when a counter isn't deleted;
   - refused when the confirmation doesn't match;
   - every refuse-delete and audit trigger is enabled again after a success and after a refusal;
   - afterwards `setup` creates a new shop with the same code;
   - the check after a delete reads every base table of `erp` from the database (the action refuses to run if a table has no `tenant_id`).
2. **The action:** `deleteShop(ownerUrl, { code, confirm, now })` in `packages/posting/src/db/delete-shop.ts`, next to the wipe, with a `DeleteRefused` error (`confirm`, `live`, `has_documents`, `has_counters`).
3. **The admin entry:** a `delete-shop` action in `apps/api/src/tenant-admin.ts` (code and confirmation in, report out).
4. **The command:** `delete-shop` in `infra/db/bin/erp-tenant`, with its two prompts on the terminal and its help line.
5. **Docs:** D-147 in the decision log; the infra README's tenant section; the go-live checklist line for the pilot restart on `dcac`.

## Release and the run on production

- The action is in the API image: it goes with the next release (`staging` → `main`, after 20:00 Karachi). The command is in `erp-tenant`, installed by `infra/db/apply.sh … prod`, run once after the release.
- Then, after a production backup:
  ```
  ssh -t admin@<server> sudo erp-tenant delete-shop prod delux
  ```
- First on staging, on a copy of a real shop, for the timing and the report.

## Risks

- **Deleting the wrong shop.** The shop code in the command and `delete <shop>` typed again, refused for a live shop and for a shop with any book left, and a production backup just before.
- **Time:** about 150,000 master rows in one transaction; a few seconds to a minute on the server. *(Built: switching the triggers off locks each table until the commit, so other shops wait for those seconds: run it after shop hours. It waits at most 10 s for a lock, then stops with nothing changed.)*

## Results

- `pnpm check` passed (format, lint, typecheck, tests with coverage, build).
- `pnpm test:integration`: 61 files, 693 tests passed, the 7 of `delete-shop.int.test.ts` included (they failed before the build, commit 48d2209).
- Departures from the plan, marked *Built* above: one prompt (`delete <shop>`), migration 0031 (the login directory's delete policy), the tables locked while the triggers are off (run after shop hours).
- Left: release, `infra/db/apply.sh … prod`, a production backup, then `delete-shop prod delux` after shop hours (go-live checklist).
