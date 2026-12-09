# W2-38 A cost for items with no stock at the opening

| | |
|---|---|
| **Module** | migration (`tools/legacy-import`), with the opening's posting in `packages/posting` |
| **Status** | Accepted by the owner (2026-12-09, in chat, PR #302) with the three recommendations: average and last cost, `dcac` now with `--costs-only`, the items with no legacy cost left without and listed (D-148) |
| **Refs** | MIG-02 (opening balances), INV-02 (average cost), CAT-06 (the cost floor); migration doc §3 (`CostPrice` → `item_costs.last_cost`), §4.1, §5 (last supplier and cost per item); posting rules §7; D-101, D-103, D-124; rules 3 and 4 |
| **Depends on** | nothing |
| **Size** | about 1 day: posting and migration ¼, importer ¼, tests ¼, docs and the run on `dcac` ¼ |
| **Test-first** | new behaviour: the golden cases and the integration test are committed first, failing |

## Why

The owner found items on the production items page with no cost, e.g. ABEA004, ABEA008, ACCE005 (9 Dec, shop `dcac`, opening `dec08`).

- An item's cost in the new system is its **average cost**, set by the opening (for its stock) or by a goods receipt.
- The opening has a line only for items **in stock**: 16,098 of 20,227. The **4,129 items at 0** on the legacy Closing Stock report got no line, so they have no average cost, no last cost and no last supplier.
- The migration doc says otherwise: every item keeps its legacy cost as a fallback (§3, `CostPrice` → `item_costs.last_cost`), and its last supplier and cost for reorder suggestions (§5). The importer only applied this to the items in stock.

What that does today, for those items:

| Where | Effect |
|---|---|
| Items page and item page | No cost shown |
| A sale at 0 stock | Posts at cost 0, flagged `no_cost`, so its profit is overstated |
| The POS minimum price (cost floor, CAT-06) | None: the floor comes from the average cost |
| Reorder suggestions | No last supplier or cost, for exactly the items that are out of stock |

In the `dec08` dump, of the 4,129: about 3,900 have a legacy cost (548 with a 2026 purchase; nearly all the rest with `CostPrice`), and about 230 have none at all.

## What changes

### 1. The opening gets cost lines

A new kind of opening line, **`cost`**: an item, a unit cost, and, when known, the last purchase (cost, supplier, date). It has **no quantity and no value**.

- The importer writes one for **each item with no stock line** whose legacy cost is known, chosen by the same rule as the stock lines (D-103, `openingCost`): the latest valuation rate up to the cutoff, else the last purchase in the period, else the opening rate unless above Retail, else the cost price.
- An item with no legacy cost at all gets no line and is listed in a new report, `reports/opening/zero-stock-no-cost.csv`.

### 2. How it posts (`postOpening`)

- A cost line **sets the item's average cost only when it has none yet**. On-hand doesn't change, and there is no stock movement and no journal line. The entry's totals are the same as without it.
- *(Built: only when the item also has **nothing on hand**. An item already sold below 0 at no cost keeps no average: the next receipt's correction (D-124) charges those units their real cost, and an average set now would understate it. Cost lines are applied after the stock lines, so a stock line for the same item wins.)*
- Its last purchase is written to `item_costs.last_cost`, `last_supplier_id` and `last_receipt_at`, as a stock line's is.
- The cost floor follows, as for any average the posting sets (CAT-06, D-092).
- **Later receipts are unaffected:** with nothing on hand, a receipt's cost becomes the average, as today (`averageAfterReceipt`).
- **A sale below 0** posts at this average instead of 0, and the next receipt settles the difference by the existing correction (D-124).
- **Rebuildable (rule 4):** the lines are part of the posted document, so a rebuild sets the same costs, and `posting-check` compares them as it does today.

### 3. The database

Migration **0032** widens the line's `kind` CHECK to allow `cost`: `item_id` and `unit_cost` required; `qty`, `location_id`, `party_id`, `account_id` and `amount` empty. `schema.ts` mirrors it. Nothing else changes in the tables.

### 4. `dcac` now: a cost-only opening

The `dec08` opening is posted and can't change (rule 3). For the pilot, the opening step gets **`--costs-only`**:

```bash
pnpm legacy:opening --tenant dcac --label dec08 --as-of 2026-12-09 --date 2026-12-09 --costs-only --dry-run
```

- It reads the staged `dec08` dump and writes a **second opening document**, labelled `dec08-costs` (one opening per label), holding only cost lines for the items that still have **no average cost in the shop**.
- It posts no journal entry, no stock and no balances, so the books don't change. Dry run, draft and `--post` work as for the opening.
- Run again, it finds nothing left to do.
- The pilot wipe removes it like any opening.
- **Pilot sales made before it:** a zero-stock item already sold at cost 0 keeps that cost (the bill is posted; rule 3). *(Built: the cost-only run leaves such an item out, as it has something on hand, below 0. Its first receipt gives it a cost and corrects those sales (D-124).)* A rebuild replays in posting order and gives the same result.
- *(Built: refused until the opening `<label>` is posted. Its reports go to `out/<label>-costs/`, so the opening's own reconciliation stays as it was. A re-run of an opening posted before cost lines existed compares it without them.)*

### 5. Go-live

The final run (`final`, from the 31 Dec dump) writes the cost lines in its one opening. No `--costs-only` is needed there.

### 6. The reconciliation

New lines on `reconciliation.html` and in the run's output:
- the zero-stock items given a cost, by source (valuation rate, last purchase, opening rate, cost price);
- the zero-stock items with no cost, with the CSV.

The stock value checks don't change: cost lines carry no value.

## What doesn't change

- The stock, party, cash and bank lines of the opening, and their checks.
- The posted `dec08` opening (rule 3).
- The apps, the API and the POS: no UI change. The items page already shows the average cost when there is one.
- Sale and receipt posting. The rules they use are unchanged; they just find a cost where there was none.

## Tests (first, failing)

- **Golden cases (`packages/posting`):**
  - a cost line on an item with no cost sets the average, last cost and supplier, with no movement and no journal line;
  - a cost line on an item that already has a cost changes nothing;
  - a stock line and a cost line for the same item: the stock line wins;
  - an opening with only cost lines posts no journal entry;
  - a sale below 0 after a cost line posts at that cost, and the next receipt's correction (D-124).
- **Transform unit tests:** zero-stock items get the D-103 cost and source; an item with no legacy cost is reported, not given a line.
- **Integration (`opening.int.test.ts`):**
  - the opening with cost lines: averages, last costs and floors set;
  - `posting-check` clean, and a rebuild gives the same `item_costs` and `item_floors`;
  - `--costs-only` after a posted opening covers only items without a cost; run again, nothing to do;
  - the pilot wipe removes it.
- The DB check: a `cost` line with a quantity or an amount is refused.

## Verify

- `pnpm check`, `pnpm test:integration`, output shown.
- **Rehearsal on this PC (`erp_dev`, the `dec08` dump):**
  - the opening then `--costs-only`: about 3,900 items get a cost, about 230 are listed without;
  - ABEA004, ABEA008 and ACCE005 show a cost on the items page;
  - `posting-check` clean.
- **On production for `dcac`** (the owner runs it, from the runbook):
  - `--costs-only` dry run, then draft, then `--post`;
  - `posting-check prod dcac`;
  - the three items show a cost.

## Docs

- Migration doc §4.1 and §5: the cost lines for zero-stock items.
- Posting rules §7: the `cost` line.
- Data model: the new line kind.
- Migration README: `--costs-only`.
- `docs/runbooks/load-masters-production.md` and the go-live checklist: the `dcac` cost-only run.
- The decision: D-148.

## Order

1. Tests (golden, transform, integration), committed failing.
2. Migration 0032 and `schema.ts`.
3. `postOpening` and its write path.
4. The importer: cost lines, `--costs-only`, the report and reconciliation lines.
5. Docs.
6. PR to `staging`; after the merge and release, the owner runs `--costs-only` on `dcac`.

## Questions for the owner

1. **Set the average cost too, or only the last cost?**
   - Recommended: **both.** The average gives the items page a cost, the POS a minimum price, and a sale below 0 a real cost.
   - Last cost only would fill reorder suggestions and the item page's "last cost", and nothing else.
2. **`dcac` now, or wait for go-live?**
   - Recommended: **now, with `--costs-only`.** The pilot then sells these items with a cost and a floor.
   - Waiting means the pilot runs without them, and go-live gets them anyway.
3. **The ~230 items with no legacy cost:**
   - Recommended: **leave them without a cost and listed in the CSV**, to be fixed by hand or at their first receipt.
