# W2-79 A lower price is not a discount

| | |
|---|---|
| **Module** | pos (`bill/line-box.ts`, `counter/BillLines.tsx`, `counter/BillTotals.tsx`), `packages/domain` (`bill.ts`, `bill-figures.ts`, `sale-document.ts`, `review-sale.ts`, `sale-correction.ts`, `sales-reports.ts`), `packages/contracts`, the printed bill (`packages/print`), the server (`sync/push.ts`, `sales/`, `reports/`), one migration, and the back office's *Bill details*, held bill, *Correct a bill*, *Correct a return* (its replacement lines), *Sales over time* and the dashboard. **Not** `packages/posting`, `packages/ui` or the counters' local database |
| **Status** | **Waits for the owner,** with two questions at the end |
| **Refs** | POS-04, POS-09, RPT-15; D-188 (amends D-139, D-163, D-169, D-182); keeps D-004 and D-130 (limits, floor, approvals), D-056 (whole rupees), D-096 (new document fields are optional); CLAUDE.md rules 1, 2, 3, 7; POS spec §10, §13, §17 |
| **Size** | the largest of the three: two parts, two pull requests. After W2-80, which changes the keys of the same boxes |
| **Test-first** | Yes: the tests are committed before the code |

## The problem

A line keeps one price, and its discount is worked out as the list price less that price. So typing a lower price fills in a discount nobody gave, and typing a discount changes the price. The bill then prints the list price as *Rate* with a *Disc*, and the reports count it as a discount given. The owner wants a discount only where somebody typed one (2 Jan 2027).

## What changes at the counter

The list price is Rs 1,900 and the quantity 1:

| Typed | Price box | Discount box | Amount | On paper |
|---|---|---|---|---|
| Nothing | 1,900 | empty | 1,900 | Rate 1,900 |
| Price 1,700 | 1,700 | **empty** (today: 200) | 1,700 | **Rate 1,700** (today: Rate 1,900, Disc 200) |
| Discount 100 | **1,900** (today: 1,800) | 100 | 1,800 | Rate 1,900, Disc 100 (as today) |
| Price 1,700, then discount 100 | 1,700 | 100 | 1,600 | Rate 1,700, Disc 100 |
| Discount 100, then price 1,700 | 1,700 | 100 | 1,600 | Rate 1,700, Disc 100 |

- **A discount comes off the price in the price box,** in rupees off the whole line or as a percent of that price.
- **An emptied discount** brings back the price in the price box, not the list price.
- **Under the boxes:** the list price, crossed out, under a price that isn't the list price, as today. The percent stands under the discount only when one was typed.
- **Totals:** *Line discounts* adds only typed discounts.
- **Rs 100 off 3 pieces** still takes Rs 102, because each piece keeps a whole-rupee price (the owner's answer 3 to D-169).

## What stays linked: the approval

**The PIN still depends on what the customer pays,** after both the price and the discount, against the list price, the seller's limit and the floor. Nothing in `priceNeed` changes. Otherwise a salesman could go below his limit by calling it a price and not a discount.

## Everywhere else

- **The printed bill, reprints, *Bill details*, Find bill, the pick list and the held bill** follow the table above: *Disc* only for a typed discount.
- **Correct a bill:** *Price* and *Disc* stand on their own in the same way. A discount that doesn't split into whole rupees is still refused there (D-163).
- **Bills made before the update stay as they are** (rule 3) and print as they printed. So does a bill held before it, until its price or discount is typed again.
- **Returns:** the refund is what the customer paid, as today.
- **The books:** sales are posted at what was paid. No entry changes.

## The reports

*Discounts given* is today the list price less what was paid. Recommended (question 1): it counts only typed discounts and the bill discount, and a new figure beside it, **Lower prices**, counts what was sold below the list price without a discount. The two add up to today's figure, so nothing is hidden. This is in *Sales over time* (by salesman, by day, CSV), the dashboard's card and the *Discount given* column of *Sales and profit*. For bills from before the update all of it counts as a discount, as they print it. The list of price approvals doesn't change.

## How

| Choice | Why |
|---|---|
| **`unitPrice` keeps its meaning: what is paid for one piece.** A line gets one optional field, `rate`: its price before the typed discount | Amounts, rounding, approvals, returns, posting and the server's re-check all use `unitPrice`, and none of them changes. Money is at stake in those, not in how a line reads |
| **The discount shown is quantity × (`rate` − `unitPrice`)** | One number is stored, not two that could disagree |
| **`rate` is written only when it says more than today's rule:** a lower price without a discount, or a discount off a changed price. Otherwise it is absent, and today's rule holds | A bill at list price, or with a discount off the list price, stays the same byte for byte. Bills from before need no conversion |
| **One function in `packages/domain` says what a line shows** (rate, discount); the counter, the print, the pick list, the back office and the reports use it | Today four places work it out, each for itself |
| **`lineDiscount` in the document stays list amount − amount** | The server's check and every stored figure keep their meaning |
| **A new column `sales_lines.rate`** (migration 0044, empty for every line until now) and the field in `BillView` | Additive. A counter on the version before ignores it |
| **The server reviews it:** a `rate` below `unitPrice` is a finding, never a refusal | Rule 7 |
| **Correct a bill sends `rate` beside `unitPrice`** and may leave it out | A page open during the update still saves. A correction that changes only how a line reads posts nothing |

## Parts

- **A. The document, the server and the paper:** the field from `packages/domain` to `BillView`, the migration, the print, the pick list, *Bill details*. Nothing writes the field yet, so nothing looks different.
- **B. The counter, the corrections and the reports.** This is where it is switched on.

Part A goes to production no later than B, in the same release or the one before. The server is updated before the counters, as always.

## Tests written first

- **`packages/domain`** (golden): the table above, each row; with quantity 3 and 1.5; percent of a changed price; a discount emptied; a price above list, with and without a discount; an item without a list price; a discount larger than the line; a scan of the same item after each (a line with a typed discount never merges); a price tier change; hold and recall, void and reissue. For each: the document, and that `rate` is absent where it should be. **The approval needed is the same as today for the same amount paid** (property test, over random prices, discounts, limits and floors).
- **`packages/contracts`:** every document made before still parses; `rate` on a returned line is refused.
- **Posting:** two bills with the same amounts, one with `rate` and one without, post the same entries.
- **The print:** today's recordings stay for bills without the field; new ones for each row of the table; the pick list agrees with the bill.
- **API** (integration): stored, shown, re-checked, corrected, returned; the same bill pushed twice is one bill; the rebuild finds no difference; the reports' two figures add up to the one of before, for a period with bills from both sides of the update.
- **Counter and back office:** typing in both boxes in both orders, `F9` right after typing, `Esc`, a lock, a recalled bill from before the update.
- **e2e:** a lower price and a discount on one bill: the counter, the paper, *Bill details*, *Correct a bill* and *Sales over time*.

## Verify

1. `pnpm check`, `pnpm test:integration` and the whole `pnpm e2e`, with their output shown, for each part.
2. The A5 bill as a PDF with each row of the table on it.
3. **By the owner, on staging:** the table above at the counter, one bill printed, one corrected, and *Sales over time* for the day.

## Scope

- **In:** the above; i18n texts (en); D-188; POS spec §10, §13, §17, the sync spec (§6.1), the data model, the reports README; the rows of the ERP Test Suite sheet.
- **Out:** the bill discount (`Shift+D` since W2-80), which is always typed already; purchase receipts; who may give discounts, and limits for prices and discounts apart; changing past bills or their reports.

## Risks

| Risk | Mitigation |
|---|---|
| A salesman avoids the PIN by typing a price | The approval looks at what is paid, with a property test that says so |
| The amount shown, printed and posted differ | All three come from `unitPrice`, which doesn't change; the print and the counter share one function |
| A salesman types a discount, then a price, and expects the discount to go | The discount stays in its box, and the amount beside it follows while typing |
| **Going back to the version before:** the older server refuses a bill with `rate` | Only bills with a changed price have it. They wait on their counter under *Needs attention*, and *Try again* sends them later. A fault is repaired forward |

## Questions for the owner

1. **Reports:** *Lower prices* and *Discounts given* as two figures? **Recommended.** Otherwise a lowered price shows in no total, and only those that needed a PIN are listed.
2. **The quantity changes after a discount is typed:** Rs 100 off 2 pieces, then the customer takes 3. **Recommended: as today,** the price of a piece stays and the discount becomes Rs 150. The other way is that Rs 100 stays and each piece costs a little more.

## Decision

**D-188: a discount is only what somebody typed as one; the approval still looks at what is paid.** Recorded as proposed in the [decision log](../../../06-DECISION-LOG.md).
