# W2-73 The pick list with prices

| | |
|---|---|
| **Module** | pos (`print/PickListPrint.tsx`, `screens/HoldDialogs.tsx`, `CounterScreen.tsx`, `bill/open-bill.ts`), one small function in `packages/domain`; the held bill's page in the back office (`reports/HeldBillScreen.tsx`) with its read in `apps/api/src/reports/held.ts` and its answer in `packages/contracts`. **Not** `packages/db`, `packages/posting`, `packages/ui`, the cash desk, or what the counters push and pull |
| **Status** | **Accepted** (owner, in chat, 2026-12-30), with the three recommendations and the back office included |
| **Refs** | POS-08; D-182 (new; amends D-140 and D-181: *no price* on the pick list); keeps D-139 (*Rate* and *Disc* on the bill) and D-149 (Labour Charges); POS spec §12, §13, §17; CLAUDE.md rules 1, 2, 10 |
| **Mockup** | [canvas, *The pick list with prices (A5)*](https://claude.ai/artifact/4TCNKN5Cu5JpYfDp6B5p5k#artboard-PickListPrices) (30 Dec) |
| **Depends on** | W2-72 (the barcode), on staging. **No migration, no change to the counters' local database or to what they push and pull** |
| **Size** | one part, one branch, one pull request; small. About an hour and a half of Claude's working time, test and CI runs included |
| **Test-first** | Yes: the tests are committed before the code |

## The problem

The client wants the pick list to show what the job will cost: prices, labour charges, discounts, subtotal and total. Today it has none, by the owner's choice (D-140, D-181), because the paper goes through many hands and must not look like a bill. The request changes that choice, so the paper has to say more clearly that nothing is paid.

## What changes on paper

- **Each part** gets *Rate*, *Disc* and *Amount*, by the bill's own rule. *Disc* shows only when a line has one.
- **Labour Charges** come after the parts, one line per charge with the fitter's name, and no box to tick.
- **At the bottom:** *Subtotal* (labour included), *Discount*, *Rounding* and **Estimated total**. *Discount* and *Rounding* show only when there is one. An exchange on hold also shows *Returned*, as on the bill.
- ***Not a bill · no payment taken*** is larger and in a box at the top, and stands again under the total. The second one is new since the mockup: a list of more than about 7 parts goes on to a second page, and the total would stand there without it.
- The rack order, the boxes to tick, the barcode and the lines to sign stay. The bill's number and a walk-in's phone still never print.

## What changes at the counter

- **Hold (`F8`):** ticking *Print a pick list* shows a second tick box, **Show prices**, ticked. `Tab` and `Space` reach and change it, and Enter holds, as today. Without the tick the list prints as it does now, for a shopkeeper who should not see prices.
- **`Alt+K` in the recall list** prints the list the way it was chosen when the bill was held. A bill held without a pick list prints with prices.
- **A price or labour charge that still needs a manager's PIN** doesn't print, because a customer would hold a price nobody has allowed. *Show prices* is then off and says *A price on this bill still needs approval, so the list prints without prices.* The bill can still be held. `Alt+K` does the same and says so.

## What changes in the back office (owner, 30 Dec)

Two things print there. Only the first changes:

- **A held bill** (*Sales → Held bills*, open one, *Print*) already shows *Rate*, *Amount*, Labour Charges, the total and *Not a bill · no payment taken*. It lacks the discounts: a part's rate is the price after its discount, and the bill's discount hides in *Discounts and returns*. It gets the counter's *Disc* column and the same *Subtotal*, *Discount*, *Rounding*, *Returned* and *Estimated total*, on the screen and on paper. It stays an office copy: no boxes to tick, no lines to sign, no barcode. A held bill that is billed or deleted keeps the word *Total*.
- **A paid bill** (*Bill details*, *Print*) shows all of this already.

## How

| Choice | Why |
|---|---|
| **One function in `packages/domain`** gives the paper its figures from the held bill, using `billAmounts` and `saleTotal` | Rule 2. It is tested against the sale document of the same bill, so the pick list and the bill can't differ |
| **The *Show prices* choice travels inside the held bill's own copy** (an optional field of `OpenBill`), which the server only passes on | Every counter then prints it the same way, with no change on the server. A counter still on the version before ignores it |
| **The back office uses the same function,** on the copy of the bill that came with the hold | The server has it already, so bills held before this version show their discounts too. When that copy can't be read, the page shows what it shows today |
| **The prices are those of the held bill,** not today's | The paper matches the bill it opens. When prices changed since, *Recall* asks, as today; that is why the total is called *estimated* |

## Scope

- **In:** the above; i18n texts (en); POS spec §13 and §17 (with the back office's page); D-182; the POS README; the rows of the ERP Test Suite sheet.
- **Out:** a PIN when parts come off a recalled bill (set aside by the owner, 30 Dec); a separate *Estimate* or quotation; printing a pick list from the back office.

## Tests written first

- **`packages/domain`** (golden): the figures of a held bill equal those of the sale made from it: plain, with a line discount, a bill discount, both, a price above list, labour from two fitters, labour only, rounding, a part sold by the metre, an exchange.
- **The print:** every figure of the mockup; no *Disc* column and no *Discount* row without one; the words *Not a bill* at the top and under the total; without prices no amount anywhere, as today; no phone and no bill number.
- **Counter:** *Show prices* appears with the first tick, ticked; Enter holds from it; a pending approval turns it off and says why; `Alt+K` follows the choice made at hold, also on another counter.
- **API (integration) and back office:** a held bill's discounts, rounding and exchange come out as on the counter's list; a hold without a readable copy shows as today; the page prints the same figures.
- **e2e:** hold with prices, compare the paper's total with the counter's, recall by its number, pay, and compare with the bill; hold again without prices and find no amount.

## Verify

1. `pnpm check`, `pnpm test:integration` and the whole `pnpm e2e`, with their output shown.
2. The real print page as a PDF, on A5 and A4: 1, 7 and 20 parts, long names, six-digit amounts. Nothing is cut, the totals stay together on one page, and the barcode still reads back.
3. **By the owner, on staging, from a shop PC:** print one with prices and one without; print the same held bill from the back office and compare; compare the total with the bill after paying. The barcode's own check (POS-240 to POS-246) can use the same papers.

## As built (30 Dec)

As planned, with these details:

- ***Show prices* stands beside *Print a pick list***, not under it: a pop-up on the counter never changes its size (W2-59, D-169), and the browser tests check it.
- **Whose limit counts for *needs approval*:** the person who held the bill, whoever prints the list again.
- **The code column is 26 mm wide** on a list with prices. On paper, codes with a dash broke in two and a job of five parts went on to a second page. A list without prices prints as before.
- **The page printed as a PDF:** 1, 5, 7 and 20 parts on A5, 1, 7 and 20 on A4, with long names and seven-digit totals. Nothing is cut, the totals stay on one page with the lines to sign, and the barcode reads back. Five parts with a Labour Charge and a discount take 139 of an A5 page's 148 mm, so one more line fits.
- **The server checks its own reading:** when the counter's copy of the bill gives other amounts than the hold itself, the back office shows the hold's, as before.

## Release

**Not before Monday 4 January, after 20:00,** together with the barcode, and only after step 3. Both are on the same paper, so one try at the shop covers them. If anything is wrong, the version before can come back: no database changes.

## Risks

| Risk | Mitigation |
|---|---|
| Someone takes the paper for a paid bill | The box at the top, the same words under the total, *Estimated total*, no bill number, no payment lines; the cash desk refuses its barcode |
| The customer pays a different amount than the paper says | The figures come from the bill's own rules, and unapproved prices don't print. A bill changed after printing differs: *Recall* opens it as it is now, and the screen is right |
| Paper with prices lies about in the shop | *Show prices* can be unticked for the shopkeeper's copy |

## What the owner decided (30 Dec, in chat)

1. The total is called *Estimated total*.
2. *Show prices* starts ticked.
3. While a price still waits for a manager's PIN, the list prints without prices and says why.

## Decision

**[D-182](../../../06-DECISION-LOG.md): the pick list shows prices and an estimated total, unless the salesman unticks them.** It says twice that it is not a bill. Amends D-140 and D-181.
