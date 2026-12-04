# W2-27 The printed bill: Unit and Discount columns

| | |
|---|---|
| **Issue** | #266 |
| **Module** | pos (printing: `apps/pos/src/print/BillPrint.tsx`, the print rules in `apps/pos/src/styles.css`, the print job built in `screens/CounterScreen.tsx`, the unit from `search/search-index.ts`). **The counter's screens don't change**; `packages/ui`, sync and the server don't change |
| **Status** | Accepted by the owner (2026-12-04), questions 1–3 as recommended; D-139 |
| **Refs** | POS spec §13 (what the bill shows); POS-09; D-055 (A5 landscape); W2-19 (the bill's margins and barcode); D-127 (the POS keeps its look); D-139 (proposed here) |
| **Depends on** | nothing |
| **Size** | about half a day, plus a print check at the shop |
| **Test-first** | Tests before the code |

## The problem

The owner, 2026-12-04: the printed bill has no Unit and no Discount column.

Today each line prints **#, Code, Description, Qty, Rate, Amount** (POS spec §13):

- **Rate is the price charged.** When the cashier sells below the list price (a line discount; below the floor it needs approval), the customer sees only the lower rate. The discount is hidden inside it.
- **Only a discount on the whole bill shows**, as a *Discount* line in the totals.
- **The unit isn't printed.** "2" could be 2 pieces, 2 sets or 2 metres.

## What the counter already has

- **The unit:** every item has a unit (PCS, SET, METER…), and the counter keeps the units table (`units`, `items.unit_id`). `billItem` already reads it, for whether the unit allows fractions.
- **The line discount:** each sold line in the sale document carries its `listPrice`, `unitPrice` and `lineDiscount` (list amount − amount; negative above list).

So nothing new needs to sync, and the server doesn't change.

## Design

### 1. A Unit column

- **After Qty, every bill:** the unit's code, e.g. *2 · PCS*, *1.5 · METER*. Its own column, so the quantities stay lined up.
- **Where it comes from:** the print job's items gain `unit` (the unit's code) next to `code` and `name`, from `billItem` for a new bill and for a reprint.
- **A bill held from before this change** has no unit stored: its Unit cells print empty rather than wrong.

### 2. A Discount column, only on bills that have a line discount

- **A bill with no line discount prints as today**, plus the Unit column: Rate is the price charged.
- **A bill with at least one line discount** gets a **Disc** column between Rate and Amount:
  - **a discounted line:** Rate is the **list price**, Disc is the **discount on the line** (list amount − amount, in rupees), and Amount is what the customer pays for it. So the line checks: Qty × Rate − Disc = Amount;
  - **any other line on that bill:** Rate is the price charged, Disc is empty;
  - **a line sold above its list price:** Rate is the price charged, Disc is empty. A negative discount is never printed;
  - **a returned line** (a return or exchange bill): Rate is the refund per unit, Disc is empty, as now.
- **The totals don't change:** Subtotal is the sum of the Amounts; a bill discount still prints as *Discount* in the totals, then rounding, then **TOTAL**.

### What it looks like (A5 landscape, a bill with one discounted line)

| # | Code | Description | Qty | Unit | Rate | Disc | Amount |
|---|---|---|---|---|---|---|---|
| 1 | ABEA001 | BEARING FRONT WHEEL COROLLA | 2 | PCS | 2,400 | 400 | 4,400 |
| 2 | OIL050 | ENGINE OIL 5W-30 4L | 1 | PCS | 6,500 | | 6,500 |

Line 1 is sold at 2,200 a piece against a list price of 2,400: 2 × 2,400 − 400 = 4,400.

### Fits on the page

- The A5 landscape page has 194 mm between margins (W2-19), and so does A4 portrait.
- Unit takes about 12 mm and Disc about 20 mm, so the description keeps about 95 mm. Long descriptions wrap as they do now.
- Thermal formats still print the A4 layout (POS spec §13), so they get the same columns.

### What doesn't change

- **The counter's screens:** only the printed bill changes. `e2e/pos-look.spec.ts` must pass unchanged, with no new screenshots.
- The bill's header, totals, payments, barcode and its text, margins, page sizes and silent printing.
- The cash desk's slips.
- How discounts are given, approved or recorded.

## Tests

**`apps/pos/src/print/BillPrint.test.tsx`**, written first:

- every bill has a Unit column, after Qty, with the item's unit code; a held bill with no unit prints an empty cell;
- a bill with no line discount has no Disc column, and Rate is the price charged;
- a bill with a line discount has the Disc column: the discounted line shows the list price, its discount and its amount; another line on it shows its price and an empty Disc;
- on every line printed with a discount, Qty × Rate − Disc = Amount;
- a line above its list price shows the price charged and no discount;
- a return or exchange: returned lines show the refund rate, no discount;
- the bill discount still prints in the totals, and Subtotal is the sum of the Amounts;
- every heading through i18n (`print.head.unit`, `print.head.discount`).

**`search-index` test:** `billItem` gives the unit's code.

**e2e (`counter.spec.ts`, its print recorder):** a bill with a line sold below its list price prints the unit, the list rate and the discount.

## Verify

- `pnpm check`;
- `pnpm e2e`, `pos-look` unchanged (in CI);
- **at the shop:** print a bill with a discounted line and a long description on the HP LaserJet P1005 from a staging counter; check that every column fits and nothing wraps badly.

## Order

1. Tests.
2. `billItem` and the print job's `unit`.
3. The bill's columns and their print rules.
4. Docs: POS spec §13 (*what the bill shows*); D-139 as built; "as built" here.

## Questions for the owner

The owner accepted the recommendations (2026-12-04): Disc only when used, in rupees, and no "You saved" line.

1. **The Discount column: only on bills that have a line discount, or on every bill?** **Recommended: only when used.** Most bills have none, and their layout stays as customers know it.
2. **The discount in rupees or as a percentage?** **Recommended: rupees.** Discounts are given as a lower price, so a percentage would often be an odd number (7.3%).
3. **A "You saved Rs X" line under the total** (line discounts plus the bill discount)? **Recommended: no.** The Disc column and the *Discount* line already show it.

## Out of scope

- The back office's bill page and the reports (they already show discounts).
- The counter's screens (D-127).
- Thermal bill templates.

## Decision

[D-139](../../../06-DECISION-LOG.md).
