# W2-54 Correct a return or exchange in the back office: a new version, the books take only the difference

| | |
|---|---|
| **Module** | sales (the back office's bills and returns), with `packages/domain` (the checks and what changed), `packages/posting` (a new posting), `packages/db` (migration 0038), `packages/contracts`, the API, the reports that read returns, the cash desk (it settles the difference) and the counters (they count only a return's current version). **Not** `packages/ui` |
| **Status** | Accepted by the owner (2026-12-21, in chat: "Accept as written"; the five answers as recommended). Part A built (2026-12-21): the data, the rules, the books and the API. Part B built (2026-12-21): Correct this return on Bill details, the return's sheet, the banners and band, the lists and reports counting current versions, the ledgers' names, the new version's own approvals (for what it adds only) and the AI connector. Part C built (2026-12-21): the counter's returned-so-far counts a corrected return's current version only (its replaced version, and the counter's own copy of it, not at all); the desk prints a corrected return in a return's words (*CORRECTED RETURN*, *Refunded on*, *Collected* or *Paid out*). The desk's queue row, Find bill and Void needed no change: W2-50's handling of any `S` document covers a return |
| **Refs** | POS-11 (void), POS-12 (returns and exchanges), CSH-02 (the queue), CSH-04 (payouts), ACC-03 (customer ledger); posting rules §1, §4.2–§4.6, §5.2a; D-002 (a printed document is never changed), D-008 (defective goes to Damaged), D-044 (a returned line comes back at its own cost), D-099 (void), D-100 (returns and exchanges), D-111 (no void once money moved), D-165 (a return is voided while its refund is at the desk), D-124 (stock sold before it arrived), D-131 (the bank per payment), D-144 (amend a purchase return by a new version), D-149 (Labour Charges), D-159 (correct a bill), D-163 (the correction sheet); CLAUDE.md rules 1–7, 10; D-164 (proposed here) |
| **Issue** | #355 |
| **Depends on** | W2-50 and W2-53 (merged): the versions, the bank question, the desk's Correction row and the sheet are reused |
| **Size** | about 5 days, in three PRs: **A** the data, the rules and the books (2); **B** the back office and the reports (2); **C** the cash desk and the counters (1) |
| **Test-first** | Yes: golden postings (`packages/posting`), the checks and changes (`packages/domain`), the API under RLS and the reports (integration), each part's tests committed before its code |
| **Mockup** | None yet. The page is the W2-53 sheet (R3 A2) with a return's columns, described below. A board can be drawn on the restyle canvas before part B if the owner wants one |

## The problem

On 2026-12-21 the owner asked whether a return can be corrected from the back office, as a bill now can (W2-50, D-159). A return or exchange is printed and refunded like a bill, and the same kinds of mistakes happen on it:

1. the wrong quantity returned (2 recorded, 1 came back, or the other way round);
2. the wrong line of the bill returned (the customer brought back a different part of the same bill);
3. the wrong condition (resellable recorded, the part is defective, or the other way round);
4. the refund given another way than recorded: cash instead of on account, the wrong bank for a transfer, or a transfer that never went out;
5. Labour Charges refunded when they shouldn't have been, or the other way round;
6. on an exchange, the wrong replacement item, quantity or price;
7. a return made against the wrong bill, or made when nothing came back.

Today a printed return is never changed (D-002), so each needs a detour:

- **Void (`Alt+V`)** fixes all of them only on the same counter, the same day, **before the refund is paid out** (D-099, D-111).
- After that: **case 1 with too few pieces** takes a second return; **too many pieces, case 2 or case 7** takes a new sale that reads as a sale; **case 3** takes a stock move between the Shop and Damaged; **case 4** takes a journal voucher, which a manager can't post; **case 5** and **case 6** have no clean fix.

Correct a bill refuses a return or exchange (`kind`), and W2-50 left it out of scope.

## Is it safe for the books?

Yes. It is the fourth use of one pattern: goods receipts (D-143), purchase returns (D-144) and bills (D-159) are already corrected this way.

- **Rule 3:** the printed return never changes. A new version (`D05-S000007-1`) replaces it, and the old one is marked *Not current*.
- **Rule 4:** one entry for only the difference, from a new source `return_correction`, which the rebuild replays from the two versions.
- **§1.6:** it posts on the correction's own business date, so a closed day, its cash count and a locked month never change.
- **D-044:** pieces come back at the original line's cost and leave at the cost they came in at, so the average moves exactly as a return and a void already move it.
- **D-100:** the refund per line is always `refundFor`, never typed, and a bill is never refunded more than was paid for it.
- **Control:** a refund to collect back sits in the desk's queue and in `CASH_IN_TRANSIT` until the desk has it, so it can't be forgotten silently.

## What changes for the staff

### The back office

- **A return's page** (Bill details of a return or exchange) gets **Correct this return** beside *Trace* and *Print*, for those with the permission. Greyed out, with the reason, when it can't be corrected (below).
- **The correction page** (`#/sales/bills/<number>/correct`, the same address and sheet as a bill's, W2-53):
  - The heading: *Correct D05-S000007 · Becomes D05-S000007-1*, the facts in one line (returned on, counter, salesman, **from bill C04-S000021**). The original bill and the customer can't change (D-100: a return keeps its bill's customer).
  - **Returned lines:** one row per line of the original bill, with *Sold*, *Returned before* (by other returns, current versions only), and the editable *Returned*, *Condition* (Resellable or Defective) and *Reason*. *Refund* is worked out, never typed. A line not returned shows 0 and can be raised. A no-receipt line shows its price, changeable with `pos.return.no_receipt`.
  - **Labour Charges refunded:** each labour line of the original, ticked when refunded (changing it needs `pos.return.labour`).
  - **Sold lines** (an exchange only): as on Correct a bill (D-163), with *Add a line*, the Disc column and the usual price and floor rules.
  - **Refund** (or *Payment* when the exchange's customer pays more): one row per method, prefilled as it was given: *Cash at the desk*, *Credit to account*, *Transfer* (bank and reference).
  - A transfer row removed, lowered or moved asks one question, required, kept with the name: *Has Meezan 1 sent Rs 4,800 to the customer?* **No:** that money never went out. **Yes:** the customer has it; the extra is collected back (below).
  - **Why:** the same reasons and note as a bill (*Wrong item or quantity*, *Wrong price*, *Wrong payment or bank*, *Wrong Labour Charges*, *Other*), plus *Wrong condition*.
  - **The bar at the foot:** old refund, new refund, and what the desk does: *Pay out Rs 1,100*, *Collect Rs 430* or *Nothing*. Then **Correct the return**. Nothing changes until it is pressed.
  - **Cancel this return** (answer 5): a version with nothing returned and nothing sold. Everything is turned around; the refund is collected back.
- **The corrected return** shows the banner as a corrected bill does (*Correction of D05-S000007*, the reason, who and when), the band on the sheet (*CORRECTED RETURN · replaces D05-S000007*, *Refunded on D05-S000007*, *To refund now* or *To collect*), and *Corrected from* in the history. The old one shows *Not current: corrected as D05-S000007-1*.
- **The original bill's page** lists the return's current version only.

### The cash desk

- The difference arrives as one queue row tagged *Correction of D05-S000007* (as a bill's, W2-50 part C): under *Refunds to pay out* when more is refunded, under its salesman to collect when less is. Confirming it works as for any row; then the desk prints the corrected return.

### The counters

- **Return (`F3`)** of a bill counts what was returned from its returns' **current versions** only, so a corrected return frees or takes pieces correctly.
- **Find bill (`Alt+P`)** on a replaced return opens its current version, saying so (W2-50 part C already does this for any `S` document).
- **Void (`Alt+V`)** refuses a replaced return (`corrected`), as it does a replaced bill.

## Design

### When a return can be corrected (`correctionProblems`, extended)

One function for bills and returns. The document's kind picks the permission and the window:

| Problem | When |
|---|---|
| `not_permitted` | the user lacks `sales.bill.correct` (a sale) or `sales.return.correct` (a return or exchange; answer 2) |
| `not_current` | it was replaced already (it points to its current version) |
| `voided` | it is voided |
| `has_return` | an exchange whose sold lines were returned since |
| `cash_waiting` | its refund hasn't been paid out at the desk, or an exchange's cash hasn't been collected (`handover_status = 'pending'`): void it at the counter |
| `too_old` | a return's own business date is more than `return_window_days` ago (30; answer 3); a bill keeps `correction_window_days` (90) |
| `original_replaced` | its original is a replaced version of a bill: only a counter offline makes such a return (flagged `return_of_corrected_bill`, W2-50), and it is left to the owner's review of that flag. A bill with a return can't be corrected (`has_return`), so a return made from a current bill keeps its original current |

`kind` is dropped from the list: a sale and a return both have a page now.

Then, on the new version, every check the counter makes on a return and an exchange (`returnNeeds`, `refundFor`, the sale rules for the sold lines), with the counter's approvals taken from the user's own permissions instead of a PIN: a return outside the window needs `pos.return.outside_policy`, a no-receipt line `pos.return.no_receipt`, a refund by transfer `pos.override.approve`, Labour Charges `pos.return.labour`, a price below the floor `pos.price.below_floor`. And:

- **each returned line stays within what is left:** sold − returned by the other returns' current versions;
- every changed transfer row has its answer; a give-back sent by transfer has its bank and reference, owner only (`sales.bill.correct_transfer`, as D-159);
- a reason is given (a note for *Other*), and the new version isn't the same as the old.

### What changed (`returnVersionChanges`, `packages/domain`)

Pure and golden-tested, beside `saleVersionChanges` (which it uses for an exchange's sold lines). Line by line:

- **returned pieces:** more, fewer, removed, added, each with the original line and its cost; a condition change per line;
- **refund value:** the change in each returned line's refund (`refundFor`);
- **labour refunded:** per fitter, before and after;
- **sold lines** (exchange): as `saleVersionChanges`;
- **the refund's settlement:** per method and bank, before and after, with each changed transfer row's answer;
- **the difference for the desk:** new `cashDue` − old `cashDue`: below 0 a payout, above 0 to collect.

### The books (posting rules §4.7, new; D-164)

`postReturnCorrection(previous, current, changes, context, state)`, source `return_correction` (source = the new version). One balanced entry, **dated the correction's business date** (after the lock date like any document, §1.6):

| What changed | Stock | Books |
|---|---|---|
| Nothing | nothing | nothing |
| **More pieces returned** | in, at **the original line's cost** (§4.2, D-044; a corrected bill's line: `correctedLineCost`), to the Shop or Damaged by its condition | Dr INVENTORY, Cr COGS |
| **Fewer pieces returned** (or a line removed) | out, at **the cost they came in at**: the replaced version's own movements, its share (as §5.2a). Below 0 is flagged `negative_stock` and posts (D-124), as a sale | Dr COGS, Cr INVENTORY |
| **Condition changed** | Shop ↔ Damaged at the same cost, as a transfer (§5.4) | none: both are Inventory |
| **Refund value** | — | Dr or Cr **SALES_RETURNS** by the difference |
| **Labour Charges refunded** | — | Dr or Cr LABOUR_PAYABLE per fitter (refunded after the fitter was paid: his balance goes below zero, as W2-39) |
| **Sold lines** (exchange) | as §4.6 | as §4.6: SALES, SALES_DISCOUNT, COGS at today's average |
| **Settlement** | — | each version's settlement turned around, per account and party: `CASH_IN_TRANSIT`, `AR_CONTROL (customer)`, each bank |
| **A transfer refund: No, it never went out** | — | Dr that bank (the old Cr is undone) |
| **A transfer refund moved** (Meezan 1 → Meezan 2) | — | Dr Meezan 1, Cr Meezan 2 |
| **Yes, it went out, and less was due** | — | the old Cr stays (the money did go); the extra is collected back in cash (`CASH_IN_TRANSIT`) or charged on account (`AR_CONTROL`) |
| A mismatch | — | SUSPENSE and an exception, as a sale (§4.1) |

- **Balanced:** a property test checks every entry, and that a corrected return's books equal those of the return made right the first time, apart from the average's date.
- **Rebuild:** replays the correction from the two versions and gets the same rows.
- **Cash:** Dr or Cr `CASH_IN_TRANSIT` now; the desk's payout or handover of the new version clears it (§4.5), so it is 0 at the end of a synced day once the desk settles. A row left to collect shows in the day reconciliation's missing handovers.
- **A correction of a correction** posts against the version it replaces, the same way.

### "Returned so far" counts current versions only

Every place that adds up a bill's returns must skip a replaced version (its current version counts instead), or a part could be returned twice:

| Where | Today |
|---|---|
| The server's review of a pushed return (`apps/api/src/sync/push.ts`, returned qty and refund per line, Labour Charges refunded) | skips voided returns (the void-of-a-return fix, D-165) |
| The counter's `returnedByLine` and `refundedLabour` (`apps/pos/src/db/returns.ts`) | skips voided returns only |
| The finalize check on the counter, Bill details' returned figures, the correction page's lookups, the AI connector's `list_sales_returns` | to check in part A |

**Found while planning:** the counter offers **Void** on a return (§18, §19), but the server refused that void as `bad_schema` (the void's schema took no amount below zero): the counter took the return as voided, the server kept it, and its refund stayed in the desk's queue. Fixed on its own before this task (D-165, migration 0037): the server takes the void while the refund is still at the desk, posts it as any void, flags a refund paid out all the same (`refund_paid_for_void`), and its returned-so-far sums skip voided returns. Part A only adds the replaced versions to those filters.

### Data (migration 0038)

- **No new columns on `sales_documents`:** 0035 gave every `S` document `replaces_id`, `version`, `origin`, `correct_reason`, `correct_note`, `corrected_by_user_id` and the `replaced` status. A return's new version keeps `return_of_id`, its lines' `original_line_id`, the counter's `device_id`, and empty `seq`, `payload_hash` and `signature` (as a corrected bill).
- `sales_correction_payments` is reused: for a return, `received` means *the refund was sent*, and `give_back` takes `on_account` (the extra put on the customer's account). The migration says so.
- Postings' `source_type` takes `return_correction`.
- `correct_reason` takes `wrong_condition`.
- Permission `sales.return.correct`: added to the Manager template, and to the roles made from it, as 0035 did for bills. The Owner's `*` covers it.
- `schema.ts` mirrors it; the pilot wipe and the rebuild know the new source. RLS, sync and audit as for `sales_documents` (rule 5).

### The API (`apps/api/src/sales/`)

- `GET /sales/bills/:id/correction` answers a return or exchange too: its lines with each original line's *Sold* and *Returned before*, its labour, its settlement, and `correctionProblems`.
- `POST /sales/bills/:id/correct` takes a return's shape too (`ReturnCorrectionRequest`: `{ returned, labour, lines, billDiscount, payments, answers, reason, note }`; `returned` names each original line, or the item and refund per piece without a receipt; `labour` the original bill's labour lines refunded; `payments` signed; nothing returned and nothing sold cancels the return). It checks, writes the new version, marks the old one `replaced` and posts the correction, all in one transaction under **the original bill's lock** (the one returns take on push), so a counter's return of the same bill can't slip between them.
- The bill's view, the list and the device read of one bill (W2-49) treat a replaced return as they treat a replaced bill (W2-50).
- **Push** of a return of a bill whose earlier return was corrected: judged against current versions. A void of a replaced return is kept and not posted, flagged `void_of_corrected_bill` (the kind is already there: a return is an `S` document).

### The reports and other readers

Reports built from the ledgers are right by construction once they know `return_correction`. Reports that list documents count **only the current version**; a correction counts on its own date as the difference.

| Reader | Change |
|---|---|
| Sales and profit, sales over time, dashboard, discounts, item and salesman sales (`LINES`, `reports/sales.ts`) | a return correction's lines less the replaced version's, on its own day, as a bill correction's |
| Sales register, Bills list | as W2-50: the replaced return marked *Not current*, the correction with what it corrects |
| Voids and returns | returns list current versions; *Corrections* lists return corrections too, with the refund before and after and each bank answer |
| Customer and fitter ledgers, statements, stock card and ledger, day book, trace | name the rows *Return correction D05-S000007-1* and open it as a bill; `return_correction` joins the day book's sources |
| AI connector (`get_sales_bill`, `list_sales_returns`, voids and returns) | current versions, the correction in the answer |

## Parts

- **A: the data, the rules and the books** (2 days): migration 0038 (0037 is the void-of-a-return fix, D-165), contracts, `correctionProblems`, `returnVersionChanges`, `postReturnCorrection`, the rebuild, the API, "returned so far" on the server. Golden and integration tests first.
- **B: the back office and the reports** (2 days): Correct this return, the return's correction sheet, the banners and band, Voids and returns, the register and Bills, the ledgers' names. Component tests and e2e.
- **C: the cash desk and the counters** (1 day): the desk's Correction row for a return and the corrected return's print; the counters' "returned so far" and Void's refusal. Component tests and the POS e2e run. The POS look pictures change only if the printed return's band does.

## Tests (first)

- **Golden (`packages/posting`):** more pieces returned; fewer; a line swapped for another line of the bill; condition Resellable ↔ Defective; refund moved cash → account and account → cash; a transfer answered No, answered Yes (collected in cash, put on account), moved to another bank; Labour Charges refunded added and removed (fitter already paid); an exchange's sold line changed; a cancellation; a correction of a correction (-2); fewer pieces when the item is now short (D-124); posted after the lock date; every entry balanced (property test); the corrected books equal a right-first-time return's; the rebuild equals the live ledgers.
- **Golden (`packages/domain`):** `correctionProblems` for a return (each problem, in order, both windows); `returnVersionChanges` (each kind of change, the desk's difference); the checks on the new version (over what is left, a missing answer, each approval by permission).
- **Integration (`apps/api`):** a voided return not counted as returned (the bug, first); a correction end to end (new version, old replaced, posting, queue row); two saves at once (one refused); refused cases (refund waiting, too old, an original that isn't current, an exchange returned since); a counter's return of the same bill pushed after a correction (judged on current versions); a void of a replaced return pushed late (kept, flagged); the reports counting current versions (the register's return totals equal *Sales returns* in the trial balance); permissions; RLS.
- **Component:** the return's sheet (prefilled, Returned before, the refund worked out, the transfer question, Cancel this return, the bar), the banners, Voids and returns.
- **e2e:** a return refunded at the desk; the owner corrects it to fewer pieces; the desk collects the difference and prints the corrected return; a new return of the same bill on the counter can take the freed piece.

## Verify

`pnpm check`, `pnpm test:integration`, `pnpm e2e`; `posting-check` (the rebuild) on a database with return corrections finds no difference; at the end of a day with corrections, `CASH_IN_TRANSIT` is 0 once the desk has settled and the trial balance balances. On staging: cases 1–7 above, and the Voids and returns report.

## Questions for you (answered 2026-12-21: as recommended)

1. **Exchanges too, or plain returns only?** *Recommended: exchanges too.* Their sold lines reuse Correct a bill's rules, and an exchange is where a wrong replacement item happens.
2. **Who?** *Recommended: a new permission `sales.return.correct` for the owner and managers,* separate from `sales.bill.correct` so either can be given alone.
3. **How old?** *Recommended: up to 30 days from the return's own date,* the shop's existing return window, with no new setting. (Alternative: the bills' 90 days.)
4. **The customer was refunded too much and has left.** *Recommended:* for a customer allowed credit, the manager may put it **on their account**; otherwise the difference waits in the desk's queue as *Collect*, and shows in the day's missing handovers until it is collected.
5. **Cancel a whole return** (made on the wrong bill, or nothing came back)? *Recommended: yes,* as a version with nothing in it, as D-144 cancels a purchase return; the right return is then made at the counter.

## Risks

| Risk | Answer |
|---|---|
| A part is returned twice | "Returned so far" counts current versions everywhere it is summed; golden and integration tests cover the server, the counter and the page |
| A manager raises a refund and takes the cash | The payout goes through the desk's queue, confirmed by the cashier; every correction is in the owner's daily *Voids and returns* with who made it |
| A refund to collect back is never collected | It stays in the queue, in `CASH_IN_TRANSIT` and in the day's missing handovers until it is |
| A return made offline against a bill's old version | Its original isn't current, so it can't be corrected (`original_replaced`); the `return_of_corrected_bill` flag already puts it in front of the owner |
| A counter offline returns the same bill while it is corrected | Accepted (rule 7) and judged on current versions; over what is left is flagged `return_over_quantity`, as today |
| Five days of work ten days before go-live | Three parts, each useful alone in order; C can follow go-live (the back office then prints the corrected return) |

## Not in this task

- Correcting a sale bill that has a return (`has_return` stays).
- Changing a return's original bill, customer, date, counter or salesman.
- Correcting a return while its refund still waits at the desk (the counter's Void stays the way).
- Correcting on the counter.
