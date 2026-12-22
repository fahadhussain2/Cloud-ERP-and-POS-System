# W2-56 A cost price for items not bought since July

| | |
|---|---|
| **Module** | migration (`tools/legacy-import`), with the opening's posting in `packages/posting` |
| **Status** | Accepted by the owner (2026-12-22, in chat) with both recommendations: `dcac` now with `--costs-only`, and the average cost for the 48 items with no legacy cost price (D-167) |
| **Refs** | MIG-02 (opening balances), PUR-07 (reorder list), POS-02; migration doc §3 (`CostPrice` → `item_costs.last_cost`), §4.1, §5; posting rules §7; D-103 (the opening cost), D-148 and W2-38 (cost lines), D-157 and W2-48 (the counter's cost price); D-167 (recorded here); rules 3, 4 and 8 |
| **Depends on** | nothing |
| **Size** | about 1 day: posting and migration ¼, importer ¼, tests ¼, docs and the run on `dcac` ¼ |
| **Test-first** | the golden cases and integration tests are committed first, failing |

## Why

On the counter's **Stock position** (`Alt+I`), most items show **—** for the cost price (owner, 22 Dec, shop `dcac`).

- The cost price is the **last purchase price** (D-157), a copy of `item_costs.last_cost`.
- The opening takes it only from the purchase bills in the legacy dump, and those start on **1 July 2026**. An item last bought before that gets none.
- The migration doc (§3) maps the legacy item's own `CostPrice` to `last_cost`. The importer uses it only as a fallback for the *average* cost, so this was missed.

Counted in the `dec14` dump:

| | Items |
|---|---:|
| All items | 20,252 |
| Bought since 1 July: a cost price today | 5,714 |
| Not bought since: **no cost price today** | **14,538** |
| – with a legacy `CostPrice` | 14,306 |
| – without one, but with an average cost | 48 |
| – with no cost at all | 184 |

`CostPrice` can be trusted: of the 5,714 items with a purchase, it equals the last purchase rate for 5,697. Of the 14,306 to fill, 3 are above the item's sale price *(built: 10 with the 7 whose Retail price is 0)*.

The same items also have no *Last purchase* on the back office's item page, and no last cost or order value on the reorder list. The average cost, stock value, profit and floors are right, as they come from the average.

## What changes

### 1. Which last cost the opening gives an item

The first of these that is known:

1. the last purchase in the dump, with its supplier and date (as today);
2. the legacy `CostPrice`, with **no supplier and no date**, since none is known;
3. the item's opening cost (D-103), also with no supplier or date (question 2).

It applies to stock lines and to cost lines (W2-38). The average cost rule (D-103) doesn't change.

### 2. The database

Migration **0039** relaxes one CHECK on `opening_balance_lines` (`opening_balance_lines_check1`): today a last cost must have a date. It becomes: a date needs a last cost, but a last cost may have no date. No table or column changes. `item_costs` and `item_cost_prices` already allow an empty date, and the counter already handles one.

### 3. How it posts (`postOpening`)

- **A last purchase may have no date.** The types and the loader allow it.
- **A cost line sets the last cost when the item has none**, even if it already has an average. Today it does so only when it also sets the average. A new condition, `if_none`, next to W2-31's `not_later` and `was`, is checked in the same statement that writes it.
- **A real purchase always wins.** An item received in the new system keeps that price, supplier and date, and the next receipt replaces a legacy one.
- **A cost line still sets the average only when the item has none and nothing on hand** (D-148). Nothing changes in the average, the floor, stock, the journal or any balance.
- **Rebuildable (rule 4):** the values come from the posted opening, so a rebuild in posting order gives the same last costs.
- The counter's `item_cost_prices` follows by itself (`writeCostPrices`).

### 4. `dcac` now: the existing `--costs-only`

The posted opening can't change (rule 3). `--costs-only` already writes a second opening that completes the first (W2-38). It will now cover:

- the items with no average cost and nothing on hand (as today);
- **every item with no last cost**, in stock or not.

```bash
pnpm legacy:opening --tenant dcac --label dec14 --as-of 2026-12-15 --date 2026-12-15 --costs-only --dry-run
```

- It posts as `dec14-costs`, with no stock, no money and no journal entry.
- Run again, it finds nothing left to do.
- If the pilot is wiped and opened again from a newer dump first, this run isn't needed: the new opening already has the cost prices.

### 5. Go-live

The final run (31 Dec) has them in its one opening. Nothing extra to run. **This must be released before the final run.**

### 6. The reports

- The run's output and `reconciliation.html` count the last costs by source: last purchase, legacy cost price, opening cost, none.
- `no-last-cost.csv`: the items left with none.
- `cost-price-above-retail.csv`: the items whose legacy cost price is above Retail (10 in `dec14`: 3, and 7 with no Retail price). They are loaded as they are, for the owner to check.
- A new check: every line with a last cost has one on its item once posted.

## What people will see

| Where | After |
|---|---|
| Counter, Stock position | A cost price after `C` for about 99 % of items |
| Item page and item form | *Last purchase* filled; no supplier or date for a legacy one |
| Reorder list | Last cost and order value filled |
| Goods receipt | *Last Rs …* beside the cost, and the existing "more than 10 % above / below the last purchase" warning now for these items too. A price last paid long ago will often trigger it; it is only a warning |

## What doesn't change

- **No screen changes:** nothing in `apps/pos`, `apps/backoffice` or `packages/ui`. Who may see the cost price is the same.
- The posted openings, stock, balances, the books, average costs and floors.
- What a receipt, its amendment and its cancellation do to the last cost.

## Tests (first, failing)

- **Golden cases (`packages/posting`):**
  - a stock line with a last cost and no date sets it, with no supplier;
  - a cost line on an item with an average and no last cost: the last cost is set, the average is unchanged, no movement, no journal line;
  - a cost line on an item that already has a last cost changes nothing;
  - an item sold below 0 with no average: the last cost is set, the average stays unknown.
- **Transform unit tests:** the order in §1; a `CostPrice` of 0, empty or missing; above Retail is loaded and listed.
- **Integration (`opening.int.test.ts`):**
  - the full opening gives stocked and zero-stock items their legacy cost price, and `item_cost_prices` equals `item_costs`;
  - `--costs-only` after an opening posted without them fills only what is missing, keeps the last cost of an item received since, and changes no average, floor, balance or journal; run again, nothing to do;
  - a receipt afterwards replaces the legacy price;
  - a rebuild gives the same `last_cost`, supplier and date for every item (`posting-check` doesn't compare these, so the test does).
- **The DB check:** a date without a last cost is still refused; a last cost without a date is accepted.

## Verify

- `pnpm check` and `pnpm test:integration`, output shown. The full `pnpm e2e` too, as the counter reads this data.
- **Rehearsal on this PC with the staged `dec14` dump:** the opening as posted, then `--costs-only`. Expected: about 14,350 last costs filled, 184 left, and the averages and trial balance the same before and after. ABEA001 gets Rs 4,000.
- **How long a counter takes to pull the new rows** (about 14,350, once), measured on this PC.
- **On `dcac`, after the release** (the owner runs it, from the runbook): dry run, draft, `--post`, `posting-check prod dcac`. Then `Alt+I`, `C` on a counter: ABEA001 shows Rs 4,000.

## Built (2026-12-22)

Rehearsed on this PC in a throwaway database, with the staged `dec14` dump:
- **The full opening** gives 20,068 last costs (5,714 purchases, 14,306 cost prices, 48 opening costs) and 184 none.
- **`--costs-only`** after the opening as `dcac` has it: 14,354 filled, 184 none; every average, floor, account balance and the count of stock, party and journal entries the same before and after. Run again: nothing to do. The rebuild check is clean, and an applied rebuild gives the same last costs.
- **ABEA001** gets Rs 4,000, with no date; ABEA004 keeps its purchase.
- **A counter's pull** of the 14,354 rows: 15 pages, 1.9 MB, about 1 s on the server and 0.7 s in the counter's database (91 ms for the slowest page).
- **The cutoff** of `dcac`'s `dec14` opening is 15 December: only that date gives its posted counts.

One change: a cost line's last cost is always written "only if the item has none", also when the line sets the average.

## Risks

| Risk | What we do |
|---|---|
| A legacy price is old, and a salesman bargains on it | It is the figure the legacy system holds today. The next receipt replaces it |
| The importer runs before the release | The database refuses a last cost with no date, and the run stops with nothing written |
| About 14,350 rows reach every counter at once | One time, in pages, while the counter keeps selling. Run it after closing |

## Docs

Migration doc §3, §4.1 and §5 · posting rules §7 · data model (`opening_balance_lines`) · migration README · the load-masters runbook (the `dcac` run) · go-live checklist · POS spec §20 (*— for an item with no known cost price*) · D-167.

## Order

1. Tests, committed failing.
2. Migration 0039 and `schema.ts`.
3. Posting: the loader, `postOpening`, the write condition.
4. The importer: the rule, `--costs-only`, the reports and the check.
5. The rehearsal, then docs.
6. PR to `staging`; after the merge and release, the owner runs `--costs-only` on `dcac`.

## Questions for the owner

1. **Fill `dcac` now, or only at go-live?** *Recommended: now.* The counters use this screen today, and it proves the run before 31 Dec. If you will wipe and open `dcac` again before go-live anyway, that opening fills them and this run can be skipped.
2. **The 48 items with no legacy cost price but with an average cost: show the average as their cost price?** *Recommended: yes.* It leaves 184 items blank instead of 232.
