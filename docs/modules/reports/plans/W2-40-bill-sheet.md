# W2-40 Bill details shown as the bill: the printed sheet, with the back office's facts beside it

| | |
|---|---|
| **Module** | reports (the Bill details screen and its API, read only) |
| **Status** | Accepted by the owner (2026-12-10, in chat, #311), both questions as recommended. Built (2026-12-11) on branch `w2-40-bill-sheet`, waiting for review |
| **Refs** | RPT-01 (the sales register), PLT-12 (Trace a bill), POS-09 (the printed bill); D-125 (Bill details, W2-10), D-139 (Rate and Disc, W2-27), D-146 (the bill code, W2-35), D-149 (Labour Charges, W2-39), W2-23 (the bank on a bank payment); D-096 (additive contract fields), D-127 (the back office's own controls, the POS untouched); CLAUDE.md rules 1, 3, 5, 10; D-150 (proposed here) |
| **Depends on** | nothing: W2-10 and W2-11 are built |
| **Size** | about 2 days: the API's additions with their integration tests ½; the screen 1; component tests, e2e and docs ½ |
| **Test-first** | Yes: the API's additions (integration) and the screen (component), written and committed before the code |
| **Mockup** | [Bill details](https://claude.ai/artifact/4TCNKN5Cu5JpYfDp6B5p5k#page-bill) on the private design canvas: *BillDetails* (light; the switch *As printed / With cost and profit* works) and *BillVoided* (dark) |

## Why

The owner, 10 Dec: the back office's bill page should look like a real bill. Today it shows the bill as cards (W2-10): facts in one card, the items in a table, totals in another card. Someone answering a customer's question wants to see what the customer is holding: the same sheet, in the same order and words. The back-office facts (cost and profit, the cash handover, approvals, what happened since) go beside the sheet, not mixed into it.

Only the page changes. **Print stays as D-125 decided:** the page on A4, headed *Printed {date} by {user}*. Printing the counter's own bill from the back office would be a separate task.

## What the page shows

Top to bottom, as in the mockup:

| Part | What it shows | Data |
|---|---|---|
| **Head** | ← Bills (or ← Returns); *Bill C03-S000431* with its status (*Finalized*, *Voided*) and kind (*Sale*, *Return*, *Exchange*); *Trace this bill* (with `support.trace`) and *Print* | as today |
| **Voided banner** | The void's number, when, the reason, who approved it, and the reissue (a link) | as today |
| **The switch** | Above the sheet, only with `cost.view`: *As printed* / *With cost and profit*, starting at *As printed*. Beside it: *Sold at the counter · {date and time}* | as today |
| **The sheet: head** | The shop's name; the header lines (the branch's address, phone and extra lines, then the counter's print profile's lines, by `billHeaderLines`); *SALE BILL*, *RETURN* or *EXCHANGE*; on a return, *Returned from {number} ({date})*, or *No receipt*, or *No receipt · old bill {ref}*; on a reissue, *Reissue of {number}* | new: `sheet`, `bill.returnOfDate`, `bill.noReceiptRef` |
| **The sheet: facts** | Bill no., Date (the counter's clock), Counter · price tier, Customer (opens the customer; a walk-in with the phone, if given), Salesman, Business date | as today |
| **The sheet: lines** | # · Code (opens the item) · Description · Qty · Unit · Rate · Disc · Amount, as the counter prints them (D-139): a line sold below its list price shows the list price as Rate and what came off as Disc, and the Disc column appears only on a bill with such a line. A returned line shows its refund rate, a minus Qty and Amount, and its reason and condition after the description. Labour Charges rows come after the items (*Labour Charges · {fitter}*, *refunded*) | new: `lines[].unit` |
| **The sheet: foot** | On one side, the bill code's bars and text, then the policy line (question 1). On the other: Subtotal, Returned, Discount, Rounding, Tax (only when not 0), **Total**. Then each payment (*Bank transfer · {bank}* and its reference), the refund (*Refund due {amount}, collect at the cash desk*, *Credited to account*, *Refunded by {method}*), Cash received and Change | new: `bill.code`, `payments[].bank` |
| **The sheet: stamp** | *VOID* across a voided bill | as today |
| **With cost and profit** | Two shaded columns, Cost and Profit, after Amount. A line that left with no cost shows *No cost yet* as its cost. Under the totals, a strip: cost, gross profit and margin, and *Line profit is after its share of the bill discount* | as today |
| **Beside the sheet** | **Cost and profit** (`cost.view`): sales, cost, gross profit with its margin, and the no-cost note. **Cash handover**: the handover's number, desk and cashier, and when; or *Paid without cash*, *Waiting at the desk*, *Refund paid out*. **Approvals**: each line's and the bill discount's, then the others (credit limit, no-receipt return, void, reprint), each with its reason, who approved it and when. **History**: sold at the counter (when, salesman); cash received at the desk; posted to the books (the journal's number) or *not posted yet*; each return made against it (a link, its date and refund, *Voided* if so); the bill it returns or reissues; *Voided* and *Reissued as* (a link) | as today |
| **Foot** | *Read only: a finalized bill is never changed. Corrections are a void and reissue, or a return, on the counter.* | as today |

Leaving the page:

- the approval chips under the lines (owner, 10 Dec: approvals only beside the sheet);
- the List price column, which the sheet shows as Rate only when a line had a discount, as the counter's print does;
- each line's location (question 2).

## Design

| Choice | Why |
|---|---|
| **New fields in `BillView`, added only** (D-096):<br>• `bill.code`: the bill code's text, `billCode(number, cash_due)`; null when the cash due isn't whole rupees;<br>• `bill.returnOfDate` and `bill.noReceiptRef`;<br>• `sheet: { shopName, headerLines, policy }`;<br>• `lines[].unit`: the unit's code;<br>• `payments[].bank`: the bank account's name.<br>All read in the same `withTenant` transaction as today | The sheet needs what the counter printed from, and the screen still makes one request |
| **Header lines and policy as set now**: from the branch of the bill's counter, and from the counter's print profile, or else the shop's default profile (D-055). `policy` is null when none is set; the screen then shows the counter's default words (*Exchange or return within 30 days with this bill.*) | The bill doesn't keep a copy of the header it was printed with, and the header rarely changes. Shop settings is owner only, so the bill's API carries these for anyone who may open a bill |
| **The sheet's rules copy BillPrint's** (`apps/pos/src/print/BillPrint.tsx`) into one pure back-office module, `apps/backoffice/src/reports/bill-sheet.ts`: the rows, Rate and Disc, Subtotal and Returned, the refund's words. Its tests are BillPrint's cases | No change to the counter (D-127). Joining the two copies into one is for the task that prints the counter's bill from the back office |
| **The bars are the counter's own**, drawn with `code128Svg` (`packages/print`, D-146). They show **on screen only**: the print style leaves them out | D-125 holds: an A4 copy carries no code that the cash desk could scan (question 1) |
| **Paper colours in both themes**: a white sheet, a slightly dimmed one in dark mode. New colour tokens in `apps/backoffice/src/styles.css`; Tailwind with logical properties; the switch built from the back office's own controls | It reads as paper. Back office only: `packages/ui` and `apps/pos` are untouched |
| **Print as today (D-125)**: the page on A4 with the print header. Buttons, the switch and the bars are left out, the side panels print under the sheet, and Cost and Profit print only when they are on screen | The decision doesn't change |
| On a narrow window the side panels go under the sheet, and a long bill's table scrolls sideways inside the sheet | The page stays usable on a small laptop |
| **Every word is an i18n key** (`billDetails.sheet.*`), with the shop's money and date formats | Rule 10 |

## Questions for the owner

1. **The barcode on the sheet.** *Answer (owner, 2026-12-10): as recommended.* *Recommended:* drawn on screen as on the bill, and left out when the page is printed. *Alternative:* no bars on screen, only the bill code's text.
2. **Each line's location** (SHOP, GODOWN), shown today under each item but not on the paper bill. *Answer (owner, 2026-12-10): as recommended.* *Recommended:* leave it off the sheet; the stock card and the stock ledger still show where each line left from. *Alternative:* a small grey line under the description, on screen only.

## Tests (first, failing)

- **Integration** (`apps/api/src/reports-sales.int.test.ts`, on its seeded bills):
  - each line's unit;
  - the bill code's text (the number and the cash due in rupees), and null when the cash due has paisa;
  - the header lines from the branch and the counter's print profile, and from the default profile when the counter has none;
  - the policy, or null when none is set;
  - a bank transfer's bank name;
  - a return's original date, and a no-receipt return's ref.
- **Component** (`bill-sheet.test.ts`, `BillScreen.test.tsx`):
  - the sheet's rows and totals in the print's order;
  - Disc only on a bill with a line below its list price, with Rate as the list price then;
  - returned lines and the Returned row; Labour Charges rows; each refund's words;
  - the switch only with `cost.view`, and its columns and strip;
  - the side panels for each handover state;
  - the voided banner and stamp;
  - no bars when `code` is null;
  - every string translated.
- **E2E:** the existing flows from Bills and Returns to a bill and back, and Print, moved to the new page.

## Risks

| Risk | Mitigation |
|---|---|
| The sheet drifts from what the counter prints | `bill-sheet.ts` is tested on BillPrint's cases, and a comment in each file names the other; joining them is the print task's job |
| A screenshot or printout of the page is taken for a bill | No bars in print, and the print header names who printed it and when |
| A bill of many lines on a narrow screen | The table scrolls inside the sheet, and the side panels drop under it |

## Docs

- The decision log: **D-150** (proposed here).
- The reports README: Bill details' line.
- The W2-10 plan's results: a pointer to this plan.

## Results

Built as planned, with these details settled while building:

- **The API** reads the new fields in the same query set as before (`apps/api/src/reports/bill.ts`):
  - the head's lines come from `billHeaderLines` in `@erp/print`, which `apps/api` now depends on (bundled like the other `@erp/*` packages);
  - the bank's name is the bank account's, shown only while its method has more than one active bank link, as the counter prints it.
- **The sheet's rules** are `apps/backoffice/src/reports/bill-sheet.ts`, whose comment names `BillPrint.tsx`. `BillPrint.tsx` has no comment back: `apps/pos` is left untouched (D-127), so this plan's two-way pointer is one-way, and this plan names both files.
- **The page** follows the mockup:
  - the sheet is an `article` named *SALE BILL C03-S000415*;
  - the switch is the back office's segmented control;
  - the paper colours are `--paper*` in `styles.css`, used as Tailwind colours (`bg-paper`, `text-paper-ink`…);
  - the History panel lists each return's total as stored, so a refund shows with its minus;
  - the Approvals panel appears only when the bill has an approval.
- **Strings:** the old card layout's `billDetails.*` strings are removed; the new ones are `billDetails.sheet.*`.
- **E2E:** five flows find the bill's table as `billDetails.sheet.lines`. *Print* is matched exactly, because *As printed* also contains the word.

Checks (2026-12-11, local, Node 24):

- `pnpm check`: format, lint, typecheck, 3,352 tests in 164 files with coverage, builds: all passed.
- `pnpm test:integration` (PostgreSQL 17.9): 722 tests in 63 files passed, the four new bill-sheet cases among them.
- `pnpm e2e` (Edge): 90 passed, 1 skipped (the POS look check, which runs on CI's Linux only).
  - The first run had 4 failures. *Print* matched the new *As printed* button (fixed in the flow).
  - The counter's sync and till flows stopped at the counter's set-up screen, the flake seen in W2-10. The ledger flow failed only because it needs the till flow's payment.
  - The rerun passed with no other change.
- On the run's data, in a browser at 1440 px, dark and light: a sale with a line discount, its cost switch, an exchange, and a voided bill all match the mockup. The console has no errors.
- `apps/pos` and `packages/ui`: no change against `staging`.
