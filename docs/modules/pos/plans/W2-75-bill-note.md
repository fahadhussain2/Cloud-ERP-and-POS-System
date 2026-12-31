# W2-75 A note on the bill

| | |
|---|---|
| **Module** | pos (`counter/BillTotals.tsx`, `counter/box-keys.ts`, `CounterScreen.tsx`, `bill/`, `db/checkout.ts`), the printed bill (`packages/print/src/bill`), the sale document (`packages/domain`, `packages/contracts`), the server (`apps/api/src/sync/push.ts`, `sales/`, `reports/bill.ts`), one migration (`packages/db`), and the back office's *Bill details*, *Correct a bill* and *Correct a return*. **Not** `packages/posting`, `packages/ui`, the cash desk's own screens, or the counters' local database |
| **Status** | **Accepted** by the owner in chat, 31 Dec 2026, with the three answers as recommended. **Built** the same day; waits for the owner's check on staging |
| **Refs** | POS-04, POS-08, POS-09, POS-10, POS-11, RPT-01; D-184; keeps D-127 and D-169 (the counter's look, nothing under the lines moves), D-159 and D-163 (Correct a bill), D-180 (held bills), D-183 (one printed bill); D-096 (new document fields are optional); CLAUDE.md rules 1, 3, 5, 6, 7, 10; POS spec §10, §11, §13, §17, §18, §21 |
| **Mockup** | [canvas, page *Bill note*](https://claude.ai/artifact/MJbgyGjNYUYBhWhdRuUkTA#page-billnote) (31 Dec). Counter: *Version A*. Back office: boards 6 to 9 |
| **Depends on** | W2-74 (one printed bill for both apps), on staging |
| **Size** | one part, one branch, one pull request. About two to three hours of Claude's working time, test and CI runs included |
| **Test-first** | Yes: the tests are committed before the code |

## The problem

The salesman can't write anything on a bill: a car's number, *customer brings the old part tomorrow*, the name of the mechanic who collects it. Today that goes on the paper by hand, and is gone with the paper.

*Correct a bill* already has a box called *Note*, but it says why the bill was corrected. It is a different thing and never prints.

## What changes at the counter

**A note box, always there, on the left of the totals.** The totals move to the right of the same block. The block keeps its height, so the cart keeps every line it shows today, with or without a note, also at 1280 × 720.

| What | How it works |
|---|---|
| **Optional** | An empty box changes nothing: billing takes no extra key, and nothing extra prints |
| **To write** | Click the box, or `Alt+N`. An empty box says *Note, printed on the bill* and shows its key |
| **`Enter`** | Keeps the note, back to the search |
| **`Esc`** | Puts back what was there before, back to the search |
| **A click elsewhere, `F9`, `F8`, a lock** | Keep the note as typed |
| **Length** | Up to 200 characters, in one paragraph. From 160 on the box says how many are left |
| **A scan while the cursor is in the box** | Goes to the search and adds the item; the note stays as it was before the scan |
| **After the bill is paid, held or cleared** | The box is empty again |

**The note goes with the bill:** hold it and recall it on any counter, or void it and reissue it, and the note is there. It can still be changed until the bill is paid. After that it is part of the document (rule 3).

**A return or exchange** has the same box, for its own note. The original bill's note isn't copied into it.

**Find bill** shows the note on the bill, above *Since the sale*.

## What changes on paper

***Note:* and the text, under the lines** and above the barcode and totals: on the customer's bill, on every reprint, on the back office's print and on a corrected bill. Without a note there is no such line, and the bill prints exactly as today.

It doesn't print on the pick list, which goes to the shopkeeper before the sale.

## What changes in the back office

- **Bill details** shows the note under the lines, as on paper.
- **Correct a bill** has two boxes, with two names, so nobody mixes them up:

| Box | What it is | Where | Prints? |
|---|---|---|---|
| **Details (optional)** | Why the bill is corrected. This is today's *Note (optional)*, renamed; still required when the reason is *Other* | Beside *What was wrong* | Never |
| **Note** | The bill's own note, filled in from the bill, with *Printed on the bill* beside its name | Under the lines | Yes |

- **A bill without a note** shows only an **Add a note** button beside *Add labour charges*. An emptied box means no note.
- **The corrected bill** carries the note over. The old version keeps its own.
- **The amber line** above a corrected bill shows the *Details*, as today.
- **Correct a return** gets the same two boxes with the same names. It isn't drawn, but *Note* would otherwise mean one thing on one page and another thing on the next.

## How

| Choice | Why |
|---|---|
| **The note is an optional field of the sale document,** on a sale and on a return or exchange (`note`, 1 to 200 characters, absent when empty) | Bills made before still parse, and a counter still on the version before goes on selling (D-096). The counter's signature covers it, as everything on the bill |
| **One small function in `packages/domain` cleans it** (`billNote`): spaces trimmed, line breaks turned into spaces, control characters dropped, cut at 200 without splitting a character. It never refuses. Used when the bill is paid and when it is held | A note must never stop a sale, and a character the database can't store would stop the bill's sync (rule 7) |
| **In the open bill it is an optional field too,** saved as it is typed, like the walk-in's phone | It survives a lock or a restart, and travels inside a held bill's own copy, which the server only passes on. **No change to the counters' local database** |
| **One new column on the server,** `sales_documents.note` (migration 0041, empty for every bill until now, at most 200 characters) | *Bill details*, *Find bill* and the print read it there. It is separate from `correct_note`, which keeps its name and meaning |
| **The correction sends it as `billNote`.** Left out means *keep the bill's note*; `null` means *no note* | A page that was open during the update can't wipe a note by accident |
| **`BillView` gets the field** | Additive: a counter still on the version before ignores it |
| **A scan in the box is told by its speed:** four or more keys and the `Enter`, each less than 50 ms after the last | The other boxes tell a scan by its letters, but a note has letters too. Nobody types that fast |
| **Urdu works:** the box and the paper take the text's own direction | A note is free text |

**Offline:** a counter shows and reprints the notes of its own bills. For another counter's bill, *Offline · summary only* shows no note, as it shows no discounts or salesman; online it does.

**Privacy:** a note may hold a name or an address, so it is never written to the counter's diagnostic log.

**The books don't change:** a note is never read by posting. A correction that changes only the note posts nothing, and the desk has nothing to settle.

## Tests written first

- **`packages/domain`** (golden): `billNote` for empty, only spaces, line breaks, exactly 200, 201, an emoji at the cut, Urdu, control characters; a sale, a return and an exchange with and without a note; without one the document is the same as today, byte for byte. `saleVersionChanges`: only the note changed, added, removed.
- **`packages/contracts`:** documents with and without a note; an empty one and one of 201 characters refused; the old golden documents still parse.
- **The print:** the recordings of W2-74 stay as they are for every bill without a note; a note prints once per copy, under the lines, on a sale, return, exchange, void, reprint and corrected bill; no note on the pick list.
- **Counter:** `Alt+N`, `Enter`, `Esc`, a click elsewhere; a held bill's step carries the cleaned note; `F9` right after typing takes the note; a scan goes to the search and leaves the note; the box is empty after pay, hold and clear; hold and recall; void and reissue; a lock and a restart keep it; the note is not in the diagnostic log.
- **API (integration):** the note is stored, comes back in *Bill details* and *Find bill*, and never for another shop (rule 5); a bill without the field is accepted; a pushed copy makes no second bill; a correction that keeps, changes, adds and removes the note, and one sent without the field; only the note changed gives a new version with no stock, party or GL entry; the same for a return; the rebuild finds no difference.
- **Back office:** the two names, *Details* required for *Other*, the *Add a note* button, the note on the sheet, the banner.
- **e2e:** write a note, hold, recall on a second counter, pay, find *Note:* on the paper and in Find bill; correct the bill in the back office with another note and compare its print. The cart shows as many lines as before, measured at 1366 × 768, 1366 × 690 and 1280 × 720, with a note of 200 characters and with none.

## Verify

1. `pnpm check`, `pnpm test:integration` and the whole `pnpm e2e`, with their output shown. The counter's recorded pictures (`pos-look`, light and dark) are made again, since the totals move; each one is looked at.
2. The bill as a PDF on A5: a note of one line and one of 200 characters, on a bill of 1, 7 and 25 lines. Nothing is cut, and the barcode reads back.
3. **By the owner, on staging, from a shop PC:** sell with a note and without one, hold and recall one on another counter, print both, and correct one in the back office.

## As built (31 Dec)

As planned, with these details:

- **The box has no height of its own:** it fills the cell beside the sums (`position: absolute`), so whatever stands in it the block is as high as the sums alone. The browser test measures that against the same screen with the box taken out.
- **`Tab` goes back to the search too,** as from the walk-in's phone.
- **The back office's *Note* is a box of two lines,** not one: 200 characters don't fit on one line there. On *Correct a return* its *Add a note* button stands in the box's place, because a return without an exchange has no *Add a line* to stand beside.
- **An Urdu note prints from the right.** The word *Note:* before it has its own direction, or the browser would take the paragraph's from that word.
- **The diagnostic log:** an open bill the counter can't read is still set aside in the diagnostic log, now without its note.
- **The connector** (`get_sales_bill`) reads the same view, so it has the note as well; its description says so.
- **On paper** (PDF, 1, 7 and 25 lines, A5 and A4, notes of 19 and 200 characters and one in Urdu): the longest note takes two lines, and no bill needed a page more than without it.

## Release

**Not with the release of 4 January.** The pick list's barcode and prices and the bill print go first; the note follows in a later one, after 20:00 and only after step 3. So if the bill prints wrong, there is one possible cause and not two.

## Scope

- **In:** the above; i18n texts (en); D-184; POS-09 in the PRD; POS spec §10, §11, §13, §17, §18 and §21; the data model and the sync spec (§6.1); the READMEs of pos and reports; the rows of the ERP Test Suite sheet.
- **Out:** the note on the pick list and on the back office's page of a held bill; searching bills by their note; ready-made notes to pick from; a note per line; changing the note of a paid bill at the counter; delivery charges (set aside by the owner, 31 Dec).

## Risks

| Risk | Mitigation |
|---|---|
| The cart or the payment buttons move | The block's height is measured before and after, on the shop's three screen sizes |
| A note stays in the box and prints on the next customer's bill | Paying, holding and clearing empty it, and it is always in view beside the total |
| The scanner writes into the note | Told by its speed, with a test that sends real keys. It needs the scanner's `Enter`, which every scan at the counter relies on already |
| **Going back to the version before:** the older server refuses a bill that has a note | Such a bill stays on its counter under *Needs attention*, nothing is lost, and *Try again* sends it once the newer version is back. So a fault is repaired forward, not by going back |
| Someone writes something the customer shouldn't read | The empty box says *printed on the bill* |

## Answered by the owner (31 Dec 2026)

1. **A correction may change only the note,** with the reason *Other* and its *Details*. The bill gets a new number (*C02-S000412-1*) as with every correction.
2. **Correct a return** gets the same two names and boxes.
3. **The pick list stays without the note.**

## Decision

**D-184: a bill can carry a note, printed under its lines.** Recorded in the [decision log](../../../06-DECISION-LOG.md).
