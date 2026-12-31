# W2-74 On hand on the goods receipt, and the back office prints the counter's bill

| | |
|---|---|
| **Module** | **Part A:** purchasing (`apps/backoffice/src/purchasing/`, `apps/api/src/purchasing/routes.ts`). **Part B:** reports (*Bill details*: `apps/backoffice/src/reports/BillScreen.tsx`, `apps/api/src/reports/bill.ts`) and the counter's bill print, which moves from `apps/pos/src/print/` to `packages/print`. **Not** `packages/domain`, `packages/posting`, `packages/db`, `packages/ui` or the cash desk's slips |
| **Status** | **Accepted** (owner, in chat, 2026-12-31), with the three points confirmed as recommended. **Built** the same day; part A in [PR 413](https://github.com/fahadhussain2/Cloud-ERP-and-POS-System/pull/413) |
| **Refs** | PUR-02, POS-09, RPT-01; D-183 (new; amends D-125 and D-150: *Print prints the page on A4*); follows D-093 and D-158 (a copy is marked REPRINT and logged), D-146 (the barcode); D-127 (the counter keeps its look); CLAUDE.md rules 1, 3, 5, 10 |
| **Mockup** | The column: [light](https://claude.ai/artifact/4TCNKN5Cu5JpYfDp6B5p5k#artboard-GoodsReceiptOnHand) and [dark](https://claude.ai/artifact/4TCNKN5Cu5JpYfDp6B5p5k#artboard-GoodsReceiptOnHandDark) (30 Dec). The bill needs none: it is the bill the counter prints today |
| **Depends on** | nothing. **No migration, no change to the counters' local database or to what they push and pull** |
| **Size** | two parts, two branches, two pull requests. About three hours of Claude's working time together, test and CI runs included: A under one, B about two |
| **Test-first** | Yes: the tests are committed before the code |

## The problem

1. **Goods receipt:** whoever types the supplier's bill can't see how many of an item the shop already has.
2. **Bill details, *Print*:** it prints the whole page on A4, with *Cost and profit*, the cash handover and the history. The owner wants the bill alone, the same as the counter prints.

The third point of 30 December, the wide margin around the counter's bill, needs no code: see *Paper* below.

## Part A: the On hand column

**A new column *On hand*, after *Item*,** with one number per line, not a box to type in.

| What | How it works |
|---|---|
| **The number** | The Shop's and the Godown's stock together, as the reorder list counts it. Damaged stock, and stock on its way between the two, is left out |
| **When it shows** | As soon as the item is picked. *—* before that, `0` in grey, a number below zero in red |
| **While typing** | It is the stock **before** this receipt: the quantity typed beside it isn't added. An item on two lines shows the same number on both |
| **A draft opened again** | The stock at that moment, not on the day the draft was saved |
| **An amendment** | The stock now, which already includes what the receipt being amended brought in |
| **A posted receipt** | No column: it is a document, and the stock has moved on since |

Purchase returns, transfers and adjustments stay as they are. They already show what the location has.

**How:** the item search of receipts (`/api/purchasing/items`) and the lines of a draft (`ReceiptLineView`) get one new field, `onHand`, in thousandths, read from the stock balances in the same query. Nobody sees a cost or price they don't see today. *Item* gives up part of its width, so the table still fits a 1366-pixel screen without scrolling.

## Part B: *Print* prints the bill

**What comes out:** the counter's bill, from the same code: the same layout, words, barcode, policy line and paper size (A5 landscape at Delux). One copy.

| Case | What prints |
|---|---|
| **Every copy** | A line under the heading: *REPRINT · 04-Jan-2027, 3:20 pm · Fahad · printed in the back office*. A copy printed on a counter has the same line, with its counter |
| **A voided bill** | The *VOID* line, as on the counter |
| **A corrected bill** | *CORRECTED BILL · replaces …*, as on the counter |
| **The old version of a corrected bill** | New: *NOT CURRENT · replaced by C02-S000412-1*, and no barcode. Only the back office can open an old version |
| **Returns and exchanges** | As on the counter |

- **Cost and profit never print with the bill,** whichever view is chosen on the screen. They stay on the page.
- **`Ctrl+P` on a bill** does the same as the button. The browser's own menu (*⋮ → Print*) still prints the whole page, for the rare case that somebody wants it.
- **Each copy is written to the audit log** with who and when, as the counter's are. *Find bill* counts it on every other counter's bill; for its own bills a counter shows only the copies it printed itself, as today. If the log can't be written, nothing prints and a message says so.
- **The item's size is missing in the back office today.** The counter prints the name with its size; Bill details shows only the name. The size is added on the paper and on the screen, or the two bills would differ.

The printed pages of held bills, goods receipts, purchase returns and reports don't change.

### How

| Choice | Why |
|---|---|
| **One bill, used by both apps:** `BillPrint`, its page style, its CSS, its words and `printJobFromBillView` move to `packages/print`, under their own entry `@erp/print/bill` | Two copies would drift apart. The counter already prints another counter's bill from the very answer that Bill details reads, so the back office has all it needs. The separate entry keeps React out of the API, which uses this package too |
| **The counter's code changes only in where it imports from.** The pick list and the desk's slips stay in the POS | This prints every bill in the shop, so it must not change by a dot (D-127) |
| **`BillView` gets two fields,** `sheet.paperFormat` and each line's `variant` (the size) | Additive: a counter still on the version before ignores them |
| **A small new call, `POST /api/sales/bills/:number/copies`,** for whoever may open the bill (`reports.view`). It writes `bill.reprinted` to the audit log and answers with the time that prints | The same entry a counter sends, so all copies of a bill are in one place |
| **The back office's print rules for reports** (A4, 12 mm margin, 9 pt tables) don't reach the bill, and the bill's page is removed after printing | Otherwise the table prints smaller than on the counter, and the next report prints blank |
| **The bill on the screen keeps its own code** (`bill-sheet.ts`). W2-40 meant to join the two here; a test compares them instead | Joining them means rewriting the counter's print in its opening week. The test gives the same safety |

## Paper

On 30 December the counter's bill came out with about 35 mm of empty paper on each side, because the printer was set to US Letter and the browser centres the A5 bill on it. The back office will print the same bill, so the same applies there:

- Set the printer's paper to **A5 landscape** ([counter-setup.md](../../../../infra/counter-setup.md), step 2). This plan adds a few lines there for a back-office PC, with *Headers and footers* off.
- *Save as PDF* should give a page of the bill's own size. Verify checks it.
- **If the shop's printer is loaded with A4 sheets,** tell me: the bill's A4 layout is built, and the shop's print setting decides which one prints.

## Tests written first

**Part A**

- **API (integration):** the Shop's 8 and the Godown's 6 come back as 14; damaged stock and stock on its way don't count; an item that never moved is 0; below zero; half a metre; another shop's stock never counts (rule 5); a draft's lines have the number, a posted receipt's don't.
- **Screen:** the column's place and heading; *—* before a pick; red below zero; another item changes the number; what is saved and posted is the same as today.
- **e2e:** post a receipt of an item, start another one with it, and find the number risen by that quantity.

**Part B**

- **The counter's bill, before anything moves:** its printed page is recorded for every kind (sale, discount, Labour Charges, return, exchange, void, corrected, reprint, A4, two copies). After the move the recordings must match without a change.
- **Back office:** the button and `Ctrl+P` log a copy, then print; a failed log prints nothing; no cost or profit on the paper even while they are on the screen; each line of the table above; a report printed afterwards isn't blank.
- **Screen and paper:** the same rows and amounts for every kind of bill.
- **API (integration):** the copy is in the audit log with its user, and another counter's *Find bill* counts it; refused without `reports.view`; not found for an unknown bill or another shop's; the size and the paper format come back.
- **e2e:** sell on the counter, print the same bill from the back office, and compare the two texts: only the REPRINT line differs.

## Verify

1. `pnpm check`, `pnpm test:integration` and the whole `pnpm e2e`, with their output shown, for each part.
2. Both bills as PDFs, one from the counter and one from the back office, laid over each other: a plain sale, one with discounts and Labour Charges, a return, and one of 25 lines. Only the REPRINT line may differ, and the barcode must read back.
3. **By the owner, on staging:** type a receipt with an item that has stock in both places, and check that the number is the Shop's and the Godown's on the item's page added together; print one bill from the counter and from the back office and lay them together.

## Release

**Not before Monday 4 January, after 20:00,** with the pick list's barcode and prices, and only after step 3. Part B moves the code that prints every bill, so the release also waits for **one normal counter bill printed from staging on the shop's printer**. If anything is wrong, the version before can come back: no database changes. A repair needed earlier takes its own branch from `main` (D-080).

## Scope

- **In:** the above; i18n texts (en); D-183; the READMEs of purchasing, reports and pos; POS spec §13; `counter-setup.md`; the rows of the ERP Test Suite sheet.
- **Out:** stock per location in the receipt (owner, 30 Dec); the stock in the item search's list; a screen for the paper size; sending the bill by WhatsApp or email; purchase documents and held bills.

## Risks

| Risk | Mitigation |
|---|---|
| The counter's bill changes by accident | The recordings made before the move, the PDFs laid over each other, one real print at the shop before the release |
| Someone uses a back-office copy as the original | It says REPRINT, with who and when; every copy is in the audit log; the desk takes a bill's cash only once (D-093) |
| A print that is cancelled in the print window still counts as a copy | Accepted: a web page can't see the cancel |
| *On hand* is behind while a counter is offline | As everywhere in the back office: its bills count when they arrive |

## What the owner decided (31 Dec, in chat)

1. **A back-office copy says REPRINT,** with the name and time, as every copy from a counter does. It is the only difference from the customer's bill.
2. **Cost and profit don't print any more** with the button: the paper may reach the customer.
3. **Each copy is logged,** as on the counter.

## Decision

**[D-183](../../../06-DECISION-LOG.md): the back office prints the counter's bill.** *Print* on Bill details gives the same A5 bill from the same code, marked REPRINT and logged; cost, profit and history stay on the screen. Amends D-125 and D-150. Part A needs no decision: it follows the mockup of 30 December.

## As built (31 Dec)

**Part A** is as planned.

**Part B** is as planned, with these differences:

- **The counter's own code changed in one more place than its imports.** Printing the same bill from both apps showed that the counter named the bank on a payment whose method has only one bank, once another method took money into that bank too (*Raast · Bank: HBL*, after *Bank transfer* got three banks). W2-23's rule is that the bill names the bank only where the cashier chose it, and the back office kept to it. The counter now does too (`bill-printer.ts`), with its test first.
- **A copy of another counter's bill now shows the item's size** on the counter too: it is made from the server's answer, which had no size until now.
- **`Ctrl+P` goes by the letter,** and by the key's place on a keyboard set to a script without a P, such as Urdu.
- **The flow that compares the two apps** (`e2e/z-print-a-bill.spec.ts`) takes one of each kind of bill the counter has made, among them returns, an exchange, Labour Charges and corrected bills, and compares the whole page, not only its text.

**The papers (Verify, 2):** the same bill as a PDF from the counter and from the back office, laid over each other: a plain sale, a discount paid by Raast, Labour Charges, a return, an exchange, a voided bill and a corrected one. Each pair is A5 and differs only in the *REPRINT* line, and the barcodes read back. A bill of 25 lines takes two pages in both, a dark back office prints the same paper, and a page of the back office printed afterwards is A4 and not blank. The shop's own printer is still to be tried (Verify, 3).
