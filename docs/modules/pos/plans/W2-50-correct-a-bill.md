# W2-50 Correct a bill in the back office: a new version, the books take only the difference

| | |
|---|---|
| **Module** | sales (the back office's bills), with `packages/domain` (the correction's checks and its changes), `packages/posting` (a new posting), `packages/db` (migration 0035), `packages/contracts`, the API, the reports that read bills, the cash desk (it settles and prints the difference, and a fitter pays back) and the counters (they follow a corrected bill). **Not** `packages/ui` |
| **Status** | Accepted by the owner (2026-12-16: #341 merged, the plan as written, the credit limit as the counter's rule). Building: part A |
| **Refs** | POS-11 (void), POS-12 (returns), CSH-02 (the queue), CSH-04 (payouts), ACC-03 (customer ledger); posting rules §1, §4.1–§4.5, §5.1a; D-002 (a printed bill is never changed), D-017 (average cost), D-044 (a returned line comes back at its own cost), D-099 (void), D-100 (returns), D-111 (cash taken for a voided bill), D-124 (stock sold before it arrived), D-131 (the bank chosen per payment), D-143 and D-144 (amend a receipt or a return by a new version), D-149 (Labour Charges), D-150 (Bill details), D-158 (Find bill); CLAUDE.md rules 1–7, 10; D-159 (proposed here) |
| **Depends on** | nothing |
| **Size** | about 7 days, in three PRs: **A** the data, the rules and the books (3); **B** the back office and the reports (2½); **C** the cash desk and the counters (1½) |
| **Test-first** | Yes: golden postings (`packages/posting`), the correction's checks and changes (`packages/domain`), the API under RLS and the reports (integration), each part's tests committed before its code |
| **Mockup** | The private design canvas *Amend bill and fitter charges — mockup*, row 1 (2026-12-16): B1 the bill's page, B2 wrong item and quantity, B3 half bank to all cash, B4 wrong bank, B5 the corrected bill, B6 the cash desk, B7 the printed bill, B8 wrong customer (prices change), B9 wrong customer on a credit bill. Names and numbers on it are made up |

## The problem

Salesmen make mistakes the owner wants fixed quickly (2026-12-16, in chat):

1. a wrong item on the bill;
2. a wrong quantity;
3. half cash and half bank transfer, printed and the cash handed over, and then the customer pays all in cash;
4. the wrong bank chosen for a transfer;
5. the wrong customer, or none (walk-in) when it was a regular one.

Today a printed bill is never changed (D-002), so each one needs a detour:

- **Void (`Alt+V`)** fixes 1, 2 and 5 only on the same counter, the same day, **before the cash reaches the desk** (D-099). After that it is refused.
- **Return (`F3`)** fixes 1 and 2 after the handover, but reads as a return in the reports, though nothing came back.
- **Case 3 is stopped** at the counter (`voidOrReturn` gives `stop` when the cash arrived and a bank part didn't), or takes a return, a refund by transfer and a new bill.
- **Case 4** needs the owner or the accountant to move the money between banks with a fund transfer or a journal voucher; a manager has no accounting rights.
- **Case 5** has no fix once the cash is in: a credit bill stays on the wrong customer's account.

## What the owner agreed (16 Dec, in chat, on the mockup)

1. **One page in the back office, for the owner and managers.** The counters keep Void and Return as they are. The manager sits near the desk.
2. **The bill is never edited.** *Correct this bill* makes a new version, **C02-S000412-1** (then -2), like a goods receipt amendment (D-143). The old one stays, marked *Not current*.
3. **Everything on the bill can change:** lines (item, quantity, rate, added or removed), Labour Charges (removed, changed, moved to another fitter), the payment, and the customer.
4. **The payment opens as the old bill was paid.** The manager changes it to how the customer really paid: an amount, a bank, or a row removed.
5. **Only a bank or wallet row that was removed, lowered or moved to another bank asks one question:** *Has Meezan 1 received Rs 4,800 for this bill?* It is needed to save and is kept with the name of who answered. **No:** that money never came. **Yes:** the shop has it twice, and a *Give back* box opens (cash at the desk, or by transfer from that bank with its reference). Cash is never asked about.
6. **The difference goes to the cash desk's queue** as one row tagged *Correction*: collect it, or give it back. Nothing else changes on the desk. The desk prints the corrected bill when it settles; with nothing to settle, a copy comes from the bill's page or the counter's Find bill.
7. **A corrected bill's page is today's Bill details** (D-150) with three additions: a banner (*Correction of C02-S000412*, the reason, who and when), the printed bill's band and totals (*CORRECTED BILL · replaces C02-S000412*, *Paid on C02-S000412*, *To pay now*), and one History event. The Cash handover panel lists both handovers.
8. **Labour Charges can be removed or moved at any time.** If the fitter was already paid, the page warns and it comes off their next pay: his balance goes below zero, as a labour refund on a return already does.
9. **A new desk entry, *Fitter pays back*:** cash a fitter hands back clears what he owes. The desk and the fitter's page say *{fitter} owes the shop Rs 2,500, taken off his next pay*, never a negative amount.
10. **Wrong customer, in the first build:** the prices follow the counter's rule (lines at list move to the new customer's tier; a bargained price stays), and an amount on account moves to the right customer.
11. **Bills up to 90 days old**, a shop setting of its own (returns keep their 30).
12. **Only once the desk has the bill's cash, or when the bill has no cash part.** Before that, the counter voids it and issues it again, as today. Correcting while the cash still waits is possible later, not now.
13. **Kept as recommended (16 Dec):** the owner and managers through a new permission; the numbering -1, -2; a bill with a return can't be corrected (another return changes it); a give-back by transfer is sent by the owner from the bank app and its reference recorded; corrections listed in the *Voids and returns* report.

## What the staff see

### The back office (B1–B5, B8, B9)

- **A bill's page (B1):** *Correct this bill* next to *Trace this bill* and *Print*, for those with the permission. Greyed out, with the reason, when it can't be corrected (below).
- **The correction page (B2–B4, B8, B9):** *Correct C02-S000412 · Becomes C02-S000412-1*, then:
  - **Customer:** the bill's customer, changeable (the `F4` search), *was Walk-in* beside it.
  - **Lines:** as the counter's lines, prefilled; a changed line is tinted, with *Was …* under what changed, and *Bargained, kept* under a price that didn't follow a new tier. *Add a line*; the usual price and floor rules.
  - **Labour Charges:** the bill's labour lines, the fitter and the amount changeable (the counter's labour rules and limit); the warning when the fitter is already paid.
  - **Payment:** one row per method, prefilled; the question under a changed bank or wallet row; the *Give back* box when the answer is Yes; the result: *Collect Rs 1,250 cash at the desk*, *Give back Rs 440 at the desk*, or *Nothing*.
  - **Why:** a reason (*Wrong item or quantity*, *Wrong price*, *Wrong payment or bank*, *Wrong customer*, *Wrong Labour Charges*, *Other*) and a note (required for *Other*).
  - **The action bar:** old total, new total, what the desk does, and *Correct the bill*. Nothing changes until it is pressed.
- **The corrected bill (B5):** today's Bill details with the banner, the band and totals on the bill, both handovers, and the History event *Corrected from C02-S000412*. **The old bill** shows the banner the other way (*Corrected: see C02-S000412-1*) and *Not current*, as a replaced receipt does (D-151).
- **The bills list** shows the current version; a replaced one is found by its number and marked. **Settings › Sales settings** gains *Correct bills up to … days old* (90).
- **A fitter's page** says *owes the shop Rs 2,500* when his balance is below zero.

### The cash desk (B6, B7)

- **The queue:** the corrected bill's row, tagged *Correction*, for the difference: under its salesman to collect, under *Refunds to pay out* to give back. Confirming it works as for any bill; then the desk **prints the corrected bill** (B7): the CORRECTED BILL band, *Paid on C02-S000412* and *To pay now*.
- **Fitters to pay:** a fitter who owes shows *{fitter} owes the shop Rs 2,500*; **Pays back** records the cash he hands in (a voucher prints).

### The counters

- **Find bill (`Alt+P`) and Return (`F3`)** on a replaced bill open its current version, saying so. A return is always made from the current version.
- **Void (`Alt+V`)** of a replaced bill is refused with the reason, when the counter already knows; otherwise the server records it (*Risks*).

## Design

### When a bill can be corrected (`correctionProblems`, `packages/domain`)

In order, each with its message at the button and in the API:

| Problem | When |
|---|---|
| `not_permitted` | the user lacks `sales.bill.correct` |
| `not_current` | it was replaced already (it points to its current version) |
| `voided` | it is voided |
| `has_return` | a return or exchange was made from it |
| `cash_waiting` | its cash part hasn't reached the desk (`handover_status = 'pending'`): void it at the counter |
| `too_old` | its business date is more than `correction_window_days` ago (90) |
| `kind` | it is a return or exchange document (only sales are corrected) |

Then, on the new version, every check the counter makes on a bill (`packages/domain`: prices and floors, discounts, credit, Labour Charges and its limit, tender), with the counter's approvals taken from the user's own permissions instead of a PIN: a price below the floor needs `pos.price.below_floor`, over the credit limit `pos.credit.over_limit`, labour over the limit `pos.labour.over_limit`. And:

- every changed bank or wallet row has its answer;
- a give-back by transfer has its bank and reference, and only the owner may record it (`sales.bill.correct_transfer`, in no template; the owner has every permission);
- a reason is given (a note for *Other*);
- the new version isn't the same as the old.

### What changed (`saleVersionChanges`, `packages/domain`)

Pure and golden-tested; the posting, the page's *Was …* notes and the History event all use it. Item by item and line by line:

- **pieces:** kept, removed (with the old line's own `unit_cost`), added;
- **revenue:** the change in each line's net amount (after its share of the bill discount);
- **labour:** per fitter, before and after;
- **customer:** before and after, with the amount on account for each;
- **payment:** per method and bank, before and after, with each changed bank row's answer;
- **the difference for the desk:** cash now − cash already handed over: > 0 to collect, < 0 to give back.

**Prices when the customer changes:** `changeTier` (the counter's rule, `bill.ts`): lines at list move to the new tier's price; a bargained line keeps its price and is checked again against the floor.

### The books (posting rules §4.6, new; D-159)

`postSaleCorrection(previous, current, changes, context, state)`, source `sale_correction` (source = the new version). One balanced entry, **dated the correction's business date**, never the old bill's (a closed day, its cash count and a locked month never change; posted after the lock date like any document, §1.6):

| What changed | Stock | Books |
|---|---|---|
| Nothing | nothing | nothing |
| **Pieces removed or fewer** | back at **the old line's own cost** (as a void and a returned line, §4.2, §4.4; D-124 when short) | Dr INVENTORY, Cr COGS |
| **Pieces added or more** | out at today's average (§4.1, D-124) | Dr COGS, Cr INVENTORY |
| **Revenue** (a rate, a line, a new tier) | — | Dr or Cr **SALES** by the difference: a removed line was never sold, so it is not a sales return |
| **Labour Charges** | — | Dr or Cr LABOUR_PAYABLE per fitter (a move: Dr the old fitter, Cr the new) |
| **Customer and on account** | — | the old party's AR reversed, the new party's posted, each on its own due date (ACC-03) |
| **Cash** | — | Dr CASH_IN_TRANSIT to collect, Cr to give back; the desk's handover or payout clears it (§4.5), so CASH_IN_TRANSIT is still 0 at the end of the synced day |
| **A bank or wallet row: No, it never came** | — | Cr that bank (the old Dr is undone) |
| **A bank row moved** (Meezan 1 → Meezan 2) | — | Cr Meezan 1, Dr Meezan 2 |
| **Yes, it came, given back by transfer** | — | Cr that bank, as a refund by transfer with its reference (the old Dr stays: the money did come) |
| A mismatch | — | SUSPENSE and an exception, as a sale (§4.1) |

- **The corrected version's lines carry their effective cost:** a kept line its old `unit_cost`, an added one the average at the correction. A later return of the corrected bill takes its cost from there (§4.2), so the cost always matches what really left.
- **Balanced:** new total − old total = the change in SALES + LABOUR_PAYABLE; the payment side moves by the same amount. A property test checks it, and that a corrected bill's books equal those of the bill made right the first time, apart from the average's date.
- **Rebuild:** replays the correction from the two versions and gets the same rows.
- **A cash difference** posts as a sale's cash does: Dr CASH_IN_TRANSIT now, and the desk's handover (`in` or `payout`) of the corrected version clears it (§4.5). The old bill's handover is untouched.
- **Fitter pays back:** cash movement kind `fitter_payback`, Dr CASH_DRAWER, Cr LABOUR_PAYABLE (the fitter). In the session's expected cash.

### Data (migration 0035)

- `sales_documents` gains:
  - `replaces_id` (the version this one replaces; same tenant; unique per tenant, so a bill is replaced once and two saves can't both win);
  - `version` (0, then 1, 2…), `origin` (`device` or `backoffice`);
  - `correct_reason`, `correct_note`, `corrected_by_user_id`;
  - for a back-office version, `device_id`, `seq`, `payload_hash` and `signature` are empty (a check ties them to `origin`), and `payload` holds the version as `SaleDocumentV3` (`packages/contracts`) so every reader of the payload reads one shape.
- `status` takes `replaced` (only the link fields ever change, as for `voided`, rule 3).
- **The number** is the old one's with `-1`, `-2`; the bill code (D-146) encodes it.
- A new `sales_correction_payments` table: each changed bank or wallet row's answer (`received`, `not_received`), who answered, and a give-back's method, bank and reference.
- `tenants.correction_window_days` (default 90, 0–3650).
- `cash_movements.kind` takes `fitter_payback` (a party required, like `fitter_payment`).
- Postings' `source_type` takes `sale_correction`; exceptions' `kind` takes `void_of_corrected_bill` and `return_of_corrected_bill`.
- Permissions `sales.bill.correct` (owner and manager templates) and `sales.bill.correct_transfer` (owner only).
- `schema.ts` mirrors it; the pilot wipe and the rebuild know the new source. RLS, sync and audit as for `sales_documents` (rule 5).

### The API (`apps/api/src/sales/`)

- `GET /sales/bills/:id/correction`: the bill as the page opens it, with `correctionProblems`.
- `POST /sales/bills/:id/correct` `{ version, answers, giveBack, reason, note }`: checks, writes the new version (its handover status `pending` when there is cash to settle, else `not_applicable`), marks the old one `replaced`, posts the correction, all in one transaction under the bill's lock (the one handovers and voids take). Answers the new number.
- The bill's view gains *replaces*, *replaced by*, the reason, who and when, and both handovers. The list returns current versions; a search by number finds a replaced one.
- **The desk's queue** takes the new version like any bill with cash due (`cash_queue`, `queue-changed`, sync §3): no new dataset. The old bill comes again with `replaced`, so counters update their 90-day bills.
- **A device read of one bill** (W2-49) answers the current version and says it replaced another. The desk uses it to print the corrected bill when it settles the difference (online; offline, the back office's *Print* does it).
- **Push, a void or a return of a replaced bill** (a counter offline): accepted as always (rule 7). A void of a replaced bill is kept and not posted, flagged `void_of_corrected_bill` for the owner; a return of the old bill's lines posts as usual against the old lines and is flagged `return_of_corrected_bill`. Neither happens in normal use (point 12: a bill with cash waiting can't be corrected, and the counters refuse once they know).
- `PUT /settings/sales` takes `correction_window_days`. Audited like every write.

### The reports and other readers

Reports built from the ledgers (stock movements, journal, party entries) are right by construction once they know `sale_correction`. Reports that list bills as documents count **only the current version**.

| Reader | Change |
|---|---|
| Sales register, bills list, dashboard, sales over time, salesman and item sales, profit | current versions only; a correction counts on its own date as the difference |
| Customer ledger and statements, stock card, stock ledger, day book | the correction's rows link to the new version, named *C02-S000412-1 (corrects C02-S000412)* |
| Voids and returns | gains *Corrections*: the bill, the reason, who, the difference, each bank answer and any give-back |
| Cash desk day reconciliation | a correction's handover is a handover |
| Fitters (desk and back office) | a balance below zero reads *owes the shop* |
| AI connector (`get_sales_bill`, `list_sales_bills`, voids and returns) | current versions, the correction in the bill's answer |

## Parts

- **A — the data, the rules and the books** (3 days): migration 0035, contracts, `correctionProblems`, `saleVersionChanges`, `postSaleCorrection`, the rebuild, the API, the exceptions. Golden and integration tests first.
- **B — the back office and the reports** (2½ days): the bill's page (B1, B5), the correction page (B2–B4, B8, B9), the bills list, Sales settings, the fitter's page, the report changes. Component tests and e2e.
- **C — the cash desk and the counters** (1½ days): the desk prints the corrected bill on settling, *Fitter pays back* and the *owes the shop* wording, the counters following a replaced bill. Component tests, the POS e2e run, and the POS look pictures re-taken only where the desk's fitters panel changed.

## Tests (first)

- **Golden (`packages/posting`):** each of the owner's five cases (B2, B3, B4, B8, B9); labour removed, changed and moved, with the fitter already paid (his balance below zero); a give-back by transfer; a cash give-back; a correction of a correction (-2); a removed line whose stock is now short (D-124); posted after the lock date; every entry balanced (property test); the corrected books equal a right-first-time bill's; the rebuild equals the live ledgers; *Fitter pays back*.
- **Golden (`packages/domain`):** `correctionProblems` (each problem, in order), `saleVersionChanges` (each kind of change, the desk's difference), the tier rule on a customer change, the checks on the new version (floor, credit limit, labour limit, a missing answer).
- **Integration (`apps/api`):** a correction end to end (the new version, the old one replaced, the posting, the queue row); two saves at once (one refused); a bill with cash waiting, a return, a void, too old (refused); the desk's handover of the difference; a void and a return of a replaced bill pushed late (accepted, flagged); the reports counting current versions (the register's totals equal *Sales* in the trial balance); permissions; RLS.
- **Component:** the correction page (prefilled, the question, Give back, the result), the banners, the History event, the fitter's *owes*, the desk's *Pays back*.
- **e2e:** the owner corrects a wrong item after the desk took the cash; the desk collects the difference and prints the corrected bill; a counter's Return on the old number opens the new version.

## Verify

`pnpm check`, `pnpm test:integration`, `pnpm e2e`; `posting-check` (the rebuild) on a database with corrections finds no difference; at the end of a day with corrections, CASH_IN_TRANSIT is 0 and the trial balance balances. On staging: the five cases from the owner's list, a fitter paying back, the Voids and returns report.

## Questions for you (answered 2026-12-16: the plan as written)

None left: the mockup's questions were answered on 16 Dec (above). **Over the customer's credit limit** follows the counter's rule, `pos.credit.over_limit` (owner and managers today), rather than *only the owner*, so there is one rule for both (accepted with the plan).

## Risks

| Risk | Answer |
|---|---|
| A report counts a bill twice | Every document report reads current versions; the register's totals are tested against the trial balance |
| A wrong *No, it never came* leaves a bank short | The answer is required, kept with the name, and listed daily in *Voids and returns*; bank reconciliation catches the rest |
| A manager lowers a paid bill and takes the cash | The give-back goes through the desk queue, confirmed by the cashier; every correction is in the owner's daily list with who made it |
| A counter offline voids or returns the old bill | Accepted and flagged (`void_of_corrected_bill`, `return_of_corrected_bill`); rare, since a bill with cash waiting can't be corrected |
| The average moves when pieces come back at their own cost | As a void and a return already do (§4.2, §4.4); closed months never change, since the correction posts on its own date |
| A fitter's balance stays below zero | *Fitter pays back* at the desk, or it nets against his next jobs |
| Seven days of work two weeks before go-live | Three parts, each useful alone in order; C can follow go-live if needed (the back office then prints the corrected bill) |

## As built

### Part A (data, rules, books, API)

Built as designed, except:

- **The device stays.** A back-office version keeps the counter that sold the bill as its `device_id`. The counters and the desk keep a device on every bill they pull. Only `seq`, `payload_hash` and `signature` are empty, and a check ties them to `origin`.
- **The payload** holds the correction as sent, plus the version it replaces, not a `SaleDocumentV3`. Nothing reads a sale's stored payload.
- **The request** is `{ customerId, lines, billDiscount, labour, payments, answers, reason, note }`.
  - `payments` is what the customer really paid.
  - Each bank or wallet amount taken off needs an answer: `received`, and a give-back by cash or by transfer with its reference.
  - The server works out list prices, totals and the difference. It judges again only lines and charges that changed:
    - below the floor needs `pos.price.below_floor`;
    - Labour Charges over the limit need `pos.labour.over_limit`;
    - on account needs a customer allowed credit, and going over the limit needs `pos.credit.over_limit`.
- **No rounding on a correction.** The payments must add up to the total exactly. A cash difference that isn't whole rupees is refused (`cash_not_whole`). A taxed shop is refused (`tax_not_supported`); tax is 0% everywhere for now.
- **The lines' cost.** A corrected version's lines don't store a cost. A return of one takes what the bill's versions took out of the item, value over pieces, from their stock movements (`correctedLineCost`), live and in the rebuild.
- **`sales_correction_payments`** keeps `received` (true or false), `give_back` (`cash` or `transfer`) and the reference. It has RLS but no sync or audit triggers: it is written once on the server and never pulled. The correction itself is in the audit log as `sale.corrected`.
- **The two new exception kinds are recorded only** (`RECORDED_ONLY_KINDS`), like W2-23's. A counter from before would refuse an unknown kind in its push answer.
  - A void of a replaced bill is stored and not posted.
  - A return of a replaced bill's lines posts as before.
  - The *cash received for a voided bill* flag still applies when the desk had taken the cash.
- **`fitter_payback`** is in the database (migration 0035). Its posting and the desk entry come with part C.
- **Not in part A** (parts B and C): the bill's view and list, the device read of one bill, and the counters following a replaced bill.

### Part B1 (the reports and the bill's answers, no screens)

Part B is two pull requests: B1 makes the readers count a correction right, B2 adds the screens.

- **Every sales figure counts the difference.** One set of lines feeds sales and profit, sales over time, the dashboard and Discounts (`LINES`, `reports/sales.ts`):
  - a replaced version stays on its own day, as it was sold;
  - a correction adds its lines and takes off the lines of the version it replaces, on its own day, with that version's salesman and customer;
  - a line's cost is what its stock movements name (`sale` or `sale_correction`), so the figures agree with Sales and Cost of sales in the books for any dates;
  - a correction is no new bill (`bill_id` is null on its rows).
  - Where a correction changes the customer, the old customer's lines and the new one's carry their own pieces' cost; the total is exact.
- **The stock reports** (slow movers, reorder, inventory analysis) take what was sold the same way.
- **The register** lists both versions: the replaced one as `replaced`, the correction with the number it replaces and its difference. Its totals count each correction as the difference (`registerTotals` takes the version replaced as `previous`), so the bill is counted once. The CSV gains a `corrects` column.
- **The bills list** shows the current version. A replaced one appears only when its number is searched, and a correction names the version it replaces.
- **Bill details** gains:
  - `correction`: the versions it replaces and is replaced by, the reason, the note, who and when, what the version before totalled and was paid with, and the cash due;
  - `handovers`: every cash handover of the bill's versions, in order;
  - `canCorrect`: the problems for someone with `sales.bill.correct`, null for anyone else and for a counter's Find bill (whose answer stays equal to Bill details' for the same person);
  - a corrected version's line costs: its share of what the bill's versions took out of the item.
- **Voids and returns** gains `corrections`: the bill, the version replaced, the reason, the note, who, the totals before and after, the cash due and each bank answer. The CSV lists them as `correction` rows.
- **Ledgers by name.** The customer, supplier and fitter ledgers, the statements, the stock card and the stock ledger name a correction's rows by the new number. The trace lists the correction's journal entry, and User activity puts a correction on the person who made it.
- **Fitters.** A correction's Labour Charges count less the version replaced, per fitter. Only what the correction added waits for its cash, and a correction is no new job.

### Part B2 (the screens)

- **The page's lookups** (`apps/api/src/sales/routes.ts`): `GET /sales/bills/:id/correction` takes a bill's id or number and adds when its cash reached the desk, each line's prices in every tier, and the page's choices (default tier, methods with their banks, fitters). `GET /sales/correction/items?q=` and `/sales/correction/customers?q=` search for the page, with `sales.bill.correct`.
- **Correct a bill** (`#/sales/bills/<number>/correct`, `CorrectBillScreen.tsx`), the owner's mockups B2–B4, B8, B9:
  - it opens as the bill is: the customer, the lines, Labour Charges and the payment (one row per method and bank);
  - a changed line is marked with what it was; a new customer moves list-price lines to their tier and keeps a bargained price;
  - each bank or wallet amount taken off asks "Has <bank> received <amount> for this bill?"; Yes asks how it goes back (cash at the desk, or by transfer from that bank with the reference sent, the owner only);
  - the bar at the foot shows the old and new totals and what the cash desk collects or gives back; the button says what still stops it;
  - the figures come from `correction.ts`, on `@erp/domain`'s `billAmounts`, `saleVersionChanges` and `correctedPayments`, the same rules the server checks with;
  - a bill that can't be corrected shows why and no form; the server's refusals are shown in words.
- **Bill details**: Correct this bill for those with `sales.bill.correct` (greyed with the reason while its cash waits, a return was made or it is too old; not shown on a voided or replaced bill); the amber banner (Correction of X, the reason, the note, who and when; or Not current: corrected as Y); the band on the sheet; Paid on X and To pay now (or To give back); every handover of the versions; Corrected from / Corrected as in the history.
- **Lists and reports**: the register marks a replaced version Not current and a correction with what it corrects; Bills does the same; Voids and returns lists the corrections with each bank answer. The ledgers, the stock card and the day book name a Bill correction and open it as a bill (`sale_correction` joins the day book's sources).
- **Sales settings**: Correct bills up to … days old (0 to 3650; 90 at first).
- **Fitters**: a fitter whose charge came off after they were paid shows "Owes the shop Rs …" on the list and their page.
- **No POS change**: `apps/pos` and `packages/ui` are untouched.
- **Tests**: the page's working (`correction.test.ts`, 7), the page (`CorrectBillScreen.test.tsx`, 6), Bill details (3 more), the register, Bills, Voids and returns, Fitters and Sales settings; the API's lookups (`sale-correction.int.test.ts`); the e2e flow `z-correct-a-bill.spec.ts` (named to run last: it needs a bill the desk has settled, and its correction changes the day's figures).

### Part C (the cash desk and the counters)

- **The desk's queue** tags a correction's row *Correction of C02-S000412* under its salesman: to collect, or to pay out when the difference is given back. The tag is read from the number (`replacedNumber` in `@erp/domain`), so it shows whether or not the desk has the old version.
- **The corrected bill prints** once the desk settles the difference, from the server's whole bill (`GET /api/sync/bills/:number`): the CORRECTED BILL band, *Paid on* the old number and *To pay now* or *Given back*, with no cash received or change. Offline, or with no answer, the handover is still recorded and the message says to print it from the back office.
- **Fitter pays back** (`fitter_payback`, a cash movement, version 2): cash in from a fitter who owes the shop, never more than they owe, no note needed. It posts Dr cash drawer / Cr 2150 Labour payable on the fitter. On the desk, *Fitters to pay* shows *Owes the shop Rs …* with a *pays back* button; the cash-out dialog offers *Fitter pays back* only while a fitter owes; it prints a receipt (*PAYMENT RECEIPT*, From, Received). The drawer's expected cash counts it in; the cash-out figure nets it off, as it does cash from the safe. The fitter's page lists it as *Paid back at the desk*; the day's reconciliation shows it beside the session's cash out; it is in no money list. A pay back above what is owed reaching the server (a second desk, offline) is taken: the shop then owes the fitter the extra.
- **Fitter figures**: a correction's Labour Charges count once, as the difference per fitter from the version it replaces, and a correction is no new job (the desk and the back-office list agree).
- **The counters** pull `replaces_id` with the bills (local schema 20, `ALTER TABLE` in place; a bill already on a device gets it when it next changes on the server, as a corrected one does). Return (`F3`) and Find bill (`Alt+P`) list a corrected bill as its current version, saying which number was asked for (*C02-S000412 was corrected: this is its current version*); Void (`Alt+V`) refuses a corrected bill (*corrected*) and leaves it off the list.
- **Bill codes** carry a corrected version's suffix (`C02-S000412-1 600`), so the desk scans a corrected bill's code. The code is two characters longer: the shop's scanner test (Code 128, D-146) should include a corrected bill printed on the A5 sheet.
- **Tests**: golden cases for the pay back (check, document, posting), a correction's labour, the queue tag, the corrected codes and the void refusal; the desk (`desk.test.ts`), Return, Find bill, Void and the migration; the desk screen, the Find bill and Return dialogs, the corrected print; the server's pay back push (`labour.int.test.ts`); the e2e flow continues on a second desk and the counter.


- Correcting a bill while its cash still waits for the desk (point 12; possible later: the desk collects what the latest version still owes).
- Correcting a return or an exchange document (planned as W2-54, D-164).
- Correcting on the counter (dropped on 16 Dec).
- Changing a bill's date, counter or salesman.
